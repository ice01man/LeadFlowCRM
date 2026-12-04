// Google Calendar y Google Tasks de tu cuenta personal, manejados desde la PC.
// La autorización (un "refresh token") queda en esta PC, en google-token.json (solo lo lee tu usuario).
// Permisos: crear/editar eventos del calendario y tareas. No ve mails ni nada más de la cuenta.
//
// Autorizar (una sola vez, en la PC, con el navegador):   node google.mjs autorizar
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const carpeta = path.dirname(fileURLToPath(import.meta.url));
const ARCHIVO_TOKEN = process.env.GOOGLE_TOKEN || path.join(carpeta, 'google-token.json');
const ZONA = 'America/Argentina/Buenos_Aires';
const PERMISOS = ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/tasks'];
const MARCA = { leti: '1' }; // los eventos que crea Leti llevan esta marca (así no los mezcla con los tuyos)

// Lee trabajador.env si se corre suelto ("node google.mjs autorizar")
function cargarEnv() {
  try {
    for (const l of fs.readFileSync(path.join(carpeta, 'trabajador.env'), 'utf8').split('\n')) {
      const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/.exec(l);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch { /* lo carga el trabajador */ }
}
const cliente = () => ({ id: process.env.GOOGLE_CLIENT_ID || '', secreto: process.env.GOOGLE_CLIENT_SECRET || '' });
export const configurado = () => { const c = cliente(); return Boolean(c.id && c.secreto); };
const leerToken = () => { try { return JSON.parse(fs.readFileSync(ARCHIVO_TOKEN, 'utf8')); } catch { return null; } };
export const conectado = () => configurado() && Boolean(leerToken()?.refresh);

let acceso = null; // { token, vence }
async function token() {
  if (acceso && acceso.vence > Date.now() + 60e3) return acceso.token;
  const t = leerToken();
  if (!t?.refresh) throw new Error('Google no está autorizado en la PC (node google.mjs autorizar).');
  const c = cliente();
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: c.id, client_secret: c.secreto, refresh_token: t.refresh, grant_type: 'refresh_token' }),
    signal: AbortSignal.timeout(30e3),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error === 'invalid_grant' ? 'Google revocó o venció la autorización: volvé a correr "node google.mjs autorizar".' : `Google respondió ${r.status}: ${j.error_description || j.error || ''}`);
  acceso = { token: j.access_token, vence: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  return acceso.token;
}

async function api(metodo, url, cuerpo) {
  const r = await fetch(url, {
    method: metodo,
    headers: { authorization: `Bearer ${await token()}`, ...(cuerpo ? { 'content-type': 'application/json' } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    signal: AbortSignal.timeout(30e3),
  });
  if (r.status === 204 || (metodo === 'DELETE' && r.status === 410)) return {};
  const j = await r.json().catch(() => ({}));
  if (r.status === 404 && metodo !== 'POST') return { noExiste: true };
  if (!r.ok) throw new Error(`Google respondió ${r.status}: ${j.error?.message || ''}`);
  return j;
}
const CAL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const TAREAS = 'https://tasks.googleapis.com/tasks/v1/lists/@default/tasks';

function cuerpoEvento({ titulo, inicio, minutos = 60, aviso = 30 }) {
  const desde = new Date(inicio);
  const hasta = new Date(desde.getTime() + minutos * 60e3);
  return {
    summary: titulo,
    description: 'Agendado por Leti (LeadFlow).',
    start: { dateTime: desde.toISOString(), timeZone: ZONA },
    end: { dateTime: hasta.toISOString(), timeZone: ZONA },
    reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: aviso }] },
    extendedProperties: { private: MARCA },
  };
}
const dueDe = (dia) => (dia ? `${dia}T00:00:00.000Z` : undefined); // Google Tasks guarda solo el día

/** Lo que pide LeadFlow: crear, mover, terminar o borrar un evento o una tarea. */
export async function accion({ accion: que, tipo, id, titulo, inicio, dia }) {
  if (!conectado()) throw new Error('Google Calendar no está conectado en la PC.');
  if (tipo === 'evento') {
    if (que === 'crear') { const e = await api('POST', CAL, cuerpoEvento({ titulo, inicio })); return { ok: true, tipo, id: e.id, link: e.htmlLink || '' }; }
    if (que === 'mover') { const e = await api('PATCH', `${CAL}/${encodeURIComponent(id)}`, (({ start, end }) => ({ start, end }))(cuerpoEvento({ titulo, inicio }))); return { ok: true, tipo, id, noExiste: !!e.noExiste }; }
    if (que === 'borrar' || que === 'hecha') { await api('DELETE', `${CAL}/${encodeURIComponent(id)}`); return { ok: true, tipo, id }; }
  }
  if (tipo === 'tarea') {
    if (que === 'crear') { const t = await api('POST', TAREAS, { title: titulo, notes: 'Agendada por Leti (LeadFlow).', ...(dia ? { due: dueDe(dia) } : {}) }); return { ok: true, tipo, id: t.id }; }
    if (que === 'mover') { const t = await api('PATCH', `${TAREAS}/${encodeURIComponent(id)}`, { due: dueDe(dia) || null }); return { ok: true, tipo, id, noExiste: !!t.noExiste }; }
    if (que === 'hecha') { await api('PATCH', `${TAREAS}/${encodeURIComponent(id)}`, { status: 'completed' }); return { ok: true, tipo, id }; }
    if (que === 'borrar') { await api('DELETE', `${TAREAS}/${encodeURIComponent(id)}`); return { ok: true, tipo, id }; }
  }
  throw new Error('Pedido de Google inválido.');
}

// Tus próximos eventos (los que no creó Leti), para "¿qué tengo mañana?". Se refrescan cada 10 minutos.
let cache = { cuando: 0, eventos: [], error: '' };
export async function proximos(dias = 14) {
  if (!conectado()) return [];
  if (Date.now() - cache.cuando < 10 * 60e3) return cache.eventos;
  try {
    const ahora = new Date();
    const q = new URLSearchParams({ timeMin: new Date(ahora.getTime() - 864e5).toISOString(), timeMax: new Date(ahora.getTime() + dias * 864e5).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '100' });
    const j = await api('GET', `${CAL}?${q}`);
    cache = {
      cuando: Date.now(),
      error: '',
      eventos: (j.items || []).filter((e) => e.status !== 'cancelled' && e.extendedProperties?.private?.leti !== '1').map((e) => ({
        id: e.id,
        titulo: String(e.summary || '(sin título)').slice(0, 150),
        inicio: e.start?.dateTime || e.start?.date || null,
        todoElDia: !e.start?.dateTime,
      })),
    };
  } catch (e) { cache = { ...cache, cuando: Date.now(), error: e.message }; }
  return cache.eventos;
}
export const estado = () => ({ conectado: conectado(), configurado: configurado(), cuenta: leerToken()?.cuenta || '', eventos: cache.eventos, error: cache.error });

/** Autorización en el navegador de esta PC (una sola vez). */
async function autorizar() {
  cargarEnv();
  const c = cliente();
  if (!c.id || !c.secreto) { console.error('Falta GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET en trabajador.env.'); process.exit(1); }
  const verificador = crypto.randomBytes(32).toString('base64url');
  const desafio = crypto.createHash('sha256').update(verificador).digest('base64url');
  const estadoOAuth = crypto.randomBytes(16).toString('hex');
  const servidor = http.createServer();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  const redireccion = `http://127.0.0.1:${servidor.address().port}`;
  const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: c.id, redirect_uri: redireccion, response_type: 'code', scope: PERMISOS.join(' '),
    access_type: 'offline', prompt: 'consent', code_challenge: desafio, code_challenge_method: 'S256', state: estadoOAuth,
  })}`;
  console.log('\nAbrí esta dirección en el navegador de esta PC y aceptá con tu cuenta personal:\n');
  console.log(url, '\n');
  const codigo = await new Promise((ok, mal) => {
    servidor.on('request', (req, res) => {
      const q = new URL(req.url, redireccion).searchParams;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      if (q.get('state') !== estadoOAuth || !q.get('code')) { res.end('<p>No se pudo autorizar. Volvé a la terminal.</p>'); return mal(new Error(q.get('error') || 'respuesta inválida')); }
      res.end('<p>Listo: Leti ya puede usar tu Google Calendar. Podés cerrar esta pestaña.</p>');
      ok(q.get('code'));
    });
  });
  servidor.close();
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: c.id, client_secret: c.secreto, code: codigo, code_verifier: verificador, redirect_uri: redireccion, grant_type: 'authorization_code' }),
  });
  const j = await r.json();
  if (!r.ok || !j.refresh_token) { console.error('Google no devolvió la autorización:', j.error_description || j.error || r.status); process.exit(1); }
  let cuenta = '';
  try { cuenta = JSON.parse(Buffer.from(String(j.id_token).split('.')[1], 'base64url').toString()).email || ''; } catch { /* sin mail */ }
  fs.writeFileSync(ARCHIVO_TOKEN, JSON.stringify({ refresh: j.refresh_token, cuenta, fecha: new Date().toISOString() }), { mode: 0o600 });
  console.log(`Autorizado${cuenta ? ` con ${cuenta}` : ''}. Reiniciá el trabajador: sudo systemctl restart leadflow-trabajador`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]) && process.argv[2] === 'autorizar') {
  autorizar().catch((e) => { console.error(e.message); process.exit(1); });
}
