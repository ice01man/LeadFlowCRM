// Google Calendar y Google Tasks de tu cuenta personal, manejados desde la PC.
// La autorización (un "refresh token") queda en esta PC, en google-token.json (solo lo lee tu usuario).
// Permisos: crear/editar eventos del calendario y tareas; Gmail para LEER y DEJAR BORRADORES.
// Leti nunca envía mails: este archivo no llama a "enviar" en ningún lado (vos revisás y mandás desde Gmail).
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
const PERMISOS_GMAIL = ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.compose'];
const PERMISOS = ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/tasks', ...PERMISOS_GMAIL];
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
export const gmailAutorizado = () => { const p = leerToken()?.permisos; return Array.isArray(p) && PERMISOS_GMAIL.every((x) => p.includes(x)); };
export const estado = () => ({ conectado: conectado(), configurado: configurado(), cuenta: leerToken()?.cuenta || '', gmail: conectado() && gmailAutorizado(), eventos: cache.eventos, error: cache.error });

// ---------- Gmail: leer y dejar borradores (nunca enviar) ----------
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const cabecera = (m, nombre) => (m.payload?.headers || []).find((h) => h.name.toLowerCase() === nombre.toLowerCase())?.value || '';
const b64 = (s) => Buffer.from(String(s || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
const sinHtml = (h) => String(h).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

/** El texto del mail: la parte de texto plano (o el HTML limpio), sin lo citado de mails anteriores. */
export function cuerpoDe(payload) {
  const partes = [];
  const recorrer = (p) => { if (!p) return; if (p.parts) p.parts.forEach(recorrer); else if (p.body?.data) partes.push({ tipo: p.mimeType, texto: b64(p.body.data) }); };
  recorrer(payload);
  const plano = partes.find((p) => p.tipo === 'text/plain');
  const html = partes.find((p) => p.tipo === 'text/html');
  let t = plano ? plano.texto : html ? sinHtml(html.texto) : '';
  t = t.split(/\n(?:El .{5,80} escribió:|On .{5,120} wrote:|-{2,}\s*(?:Mensaje original|Original Message)|De: .+\nEnviado)/)[0];
  return t.split('\n').filter((l) => !/^\s*>/.test(l)).join('\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}
const resumenMail = (m) => ({
  id: m.id, hilo: m.threadId, de: cabecera(m, 'From').slice(0, 150), asunto: (cabecera(m, 'Subject') || '(sin asunto)').slice(0, 200),
  fecha: m.internalDate ? new Date(Number(m.internalDate)).toISOString() : '', vista: String(m.snippet || '').slice(0, 200),
  noLeido: (m.labelIds || []).includes('UNREAD'),
});

// RFC 2047 para asuntos con acentos
const asuntoMime = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);

export async function gmail({ accion: que, consulta = '', max = 8, id = '', para = '', asunto = '', cuerpo = '', hilo = '', mensajeId = '' }) {
  if (!conectado()) throw new Error('Google no está conectado en la PC.');
  if (!gmailAutorizado()) throw new Error('Falta darle permiso a Gmail: en la PC corré "node google.mjs autorizar" de nuevo.');
  if (que === 'listar') {
    const q = new URLSearchParams({ q: String(consulta || 'in:inbox newer_than:3d').slice(0, 200), maxResults: String(Math.min(Number(max) || 8, 15)) });
    const j = await api('GET', `${GMAIL}/messages?${q}`);
    const mails = [];
    for (const m of j.messages || []) {
      const d = await api('GET', `${GMAIL}/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`);
      mails.push(resumenMail(d));
    }
    return { ok: true, mails };
  }
  if (que === 'leer') {
    const m = await api('GET', `${GMAIL}/messages/${encodeURIComponent(id)}?format=full`);
    if (m.noExiste) return { ok: false, noExiste: true };
    return { ok: true, ...resumenMail(m), para: cabecera(m, 'To').slice(0, 300), mensajeId: cabecera(m, 'Message-ID'), texto: cuerpoDe(m.payload).slice(0, 8000) };
  }
  if (que === 'borrador') {
    // Solo crea el borrador. Enviar lo hacés vos desde Gmail.
    const lineas = [
      `To: ${para}`, `Subject: ${asuntoMime(asunto)}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: 8bit',
      ...(mensajeId ? [`In-Reply-To: ${mensajeId}`, `References: ${mensajeId}`] : []), '', cuerpo,
    ];
    const raw = Buffer.from(lineas.join('\r\n')).toString('base64url');
    const d = await api('POST', `${GMAIL}/drafts`, { message: { raw, ...(hilo ? { threadId: hilo } : {}) } });
    return { ok: true, borrador: d.id };
  }
  throw new Error('Pedido de Gmail inválido.');
}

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
      res.end('<p>Listo: Leti ya puede usar tu Google Calendar y leer tu Gmail (sin enviar). Podés cerrar esta pestaña.</p>');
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
  fs.writeFileSync(ARCHIVO_TOKEN, JSON.stringify({ refresh: j.refresh_token, cuenta, permisos: String(j.scope || '').split(' ').filter(Boolean), fecha: new Date().toISOString() }), { mode: 0o600 });
  console.log(`Autorizado${cuenta ? ` con ${cuenta}` : ''}. Reiniciá el trabajador: sudo systemctl restart leadflow-trabajador`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]) && process.argv[2] === 'autorizar') {
  autorizar().catch((e) => { console.error(e.message); process.exit(1); });
}
