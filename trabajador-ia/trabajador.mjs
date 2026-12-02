#!/usr/bin/env node
// Trabajador de IA de LeadFlow (Revoluxia). Corre en la PC con Ollama.
// No abre puertos. Hace dos cosas a la vez:
//  1. Agentes del CRM: dentro del horario consulta a LeadFlow cada N minutos, toma los trabajos,
//     los resuelve con Ollama en la misma PC y devuelve el resultado.
//  2. Leti: todo el día queda "escuchando" (una consulta que LeadFlow mantiene abierta hasta 25 s
//     y devuelve apenas llega un mensaje), así responde enseguida.
// Cada consulta es también el "latido" que mantiene el semáforo en verde.
//
// Uso:  node trabajador.mjs            (servicio)
//       node trabajador.mjs --una-vez  (prueba: una consulta de los agentes y una escucha de Leti)
// Requiere Node 18 o superior. Sin dependencias.
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crearBiblioteca } from './biblioteca.mjs';
import { execFile } from 'node:child_process';

const VERSION = '1.5.1';
const carpeta = path.dirname(fileURLToPath(import.meta.url));

// Configuración: variables de entorno o el archivo trabajador.env de la misma carpeta.
const archivo = path.join(carpeta, 'trabajador.env');
if (fs.existsSync(archivo)) {
  for (const linea of fs.readFileSync(archivo, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*)\s*$/.exec(linea);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const CONF = {
  leadflow: (process.env.LEADFLOW_URL || '').replace(/\/+$/, ''),
  clave: process.env.LEADFLOW_CLAVE || '',
  ollama: (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, ''),
  modelo: process.env.OLLAMA_MODELO || '',
};
const unaVez = process.argv.includes('--una-vez');
// Biblioteca de Leti: PDF, TXT y MD por materia en la carpeta compartida; índice SQLite junto al trabajador.
const BIBLIOTECA_DIR = process.env.BIBLIOTECA_DIR || '/srv/compartido/Biblioteca';
const BIBLIOTECA_DB = process.env.BIBLIOTECA_DB || path.join(carpeta, 'biblioteca.db');

const log = (...m) => console.log(new Date().toISOString(), ...m);
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));

if (!CONF.leadflow || !CONF.clave || !CONF.modelo) {
  console.error('Faltan datos: completá LEADFLOW_URL, LEADFLOW_CLAVE y OLLAMA_MODELO en trabajador.env');
  process.exit(1);
}

// Horario que manda LeadFlow (se actualiza en cada consulta). Hora argentina.
let horario = { horaInicio: 6, horaFin: 20, cadaMinutos: 10 };
const horaArgentina = () => { const d = new Date(Date.now() - 3 * 3600e3); return d.getUTCHours() + d.getUTCMinutes() / 60; };
const enHorario = () => { const h = horaArgentina(); return h >= horario.horaInicio && h < horario.horaFin; };

// Si Ollama responde se revisa cada tanto, no en cada escucha de Leti.
let ollamaCache = { ok: false, cuando: 0 };
async function ollamaListo() {
  if (Date.now() - ollamaCache.cuando > 5 * 60e3 || !ollamaCache.ok) ollamaCache = { ok: await ollamaDisponible(), cuando: Date.now() };
  return ollamaCache.ok;
}
/** Memoria y carga de la PC, para verlas en LeadFlow (Plataforma → Agente IA). */
function recursos() {
  const r = { carga: os.loadavg()[0], nucleos: os.cpus().length, memTotalMB: os.totalmem() / 2 ** 20, memDisponibleMB: os.freemem() / 2 ** 20, swapUsadoMB: null };
  try {
    const mi = Object.fromEntries(fs.readFileSync('/proc/meminfo', 'utf8').split('\n').map((l) => /^(\w+):\s+(\d+)/.exec(l)).filter(Boolean).map((m) => [m[1], Number(m[2]) / 1024]));
    if (mi.MemAvailable) r.memDisponibleMB = mi.MemAvailable;
    if (mi.SwapTotal != null) r.swapUsadoMB = mi.SwapTotal - (mi.SwapFree || 0);
  } catch { /* no es Linux */ }
  return r;
}
const biblioteca = crearBiblioteca({ carpeta: BIBLIOTECA_DIR, archivoDb: BIBLIOTECA_DB, log });
const info = (ollama) => ({ version: VERSION, modelo: CONF.modelo, ollama, maquina: os.hostname(), recursos: recursos(), biblioteca: biblioteca.resumen() });

async function ollamaDisponible() {
  try {
    const r = await fetch(`${CONF.ollama}/api/tags`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return false;
    const j = await r.json();
    const nombres = (j.models || []).map((m) => m.name);
    const ok = nombres.some((n) => n === CONF.modelo || n === `${CONF.modelo}:latest`);
    if (!ok) log(`Ollama responde, pero no tiene el modelo "${CONF.modelo}". Bajalo con: ollama pull ${CONF.modelo}`);
    return ok;
  } catch {
    return false;
  }
}

/** Le pide a Ollama la respuesta. Sin placa de video puede tardar: se espera hasta 5 minutos. */
async function redactar({ sistema, usuario, maxTokens }) {
  const r = await fetch(`${CONF.ollama}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: CONF.modelo,
      stream: false,
      keep_alive: -1, // el modelo queda cargado: no se relee del disco en cada mensaje
      messages: [{ role: 'system', content: sistema || '' }, { role: 'user', content: usuario || '' }],
      options: { temperature: 0.4, num_predict: Math.min(Number(maxTokens) || 400, 1500) },
    }),
    signal: AbortSignal.timeout(5 * 60e3),
  });
  if (!r.ok) throw new Error(`Ollama respondió ${r.status}`);
  const j = await r.json();
  return String(j.message?.content || '')
    .replace(/<think>[\s\S]*?<\/think>/g, '') // algunos modelos "piensan en voz alta"
    .trim()
    .replace(/^["“](.*)["”]$/s, '$1')
    .trim();
}

/**
 * Respuesta de Leti: instrucciones + historial. Si la pregunta tiene que ver con algo de la biblioteca,
 * se suman los fragmentos encontrados (con archivo y página) y se devuelven como fuentes.
 * Con "formato", el modelo está obligado a responder JSON con ese esquema (para interpretar pedidos).
 */
async function responderLeti({ sistema, mensajes, maxTokens, formato, biblioteca: modoBiblio = 'no', pregunta = '' }) {
  let instrucciones = sistema || '';
  let fuentes = [];
  let historial = Array.isArray(mensajes) ? [...mensajes] : [];
  if (!formato && modoBiblio !== 'no' && pregunta) {
    let encontrados = [];
    try { encontrados = biblioteca.buscar(pregunta, modoBiblio === 'auto' ? null : modoBiblio); } catch (e) { log(`Biblioteca: no se pudo buscar: ${e.message}`); }
    if (encontrados.length) {
      instrucciones += `\n\nFragmentos de la biblioteca de estudio (usalos si sirven para responder; cuando uses uno, citá la fuente entre corchetes así: [archivo, p. N]; si no alcanzan para responder, decilo):\n${
        encontrados.map((f, i) => `[${i + 1}] ${f.archivo}, p. ${f.pagina} (${f.materia}):\n${f.texto}`).join('\n\n')}`;
      fuentes = encontrados.map((f) => ({ archivo: f.archivo, materia: f.materia, pagina: f.pagina }));
      // Lugar para los fragmentos: se acorta el historial si hace falta.
      let total = historial.reduce((n, m) => n + String(m.content || '').length, 0);
      while (historial.length > 1 && total > 6000) total -= String(historial.shift().content || '').length;
      while (historial.length && historial[0].role !== 'user') historial.shift();
    } else if (modoBiblio !== 'auto') {
      instrucciones += `\n\nNo encontraste nada sobre esto en la biblioteca de ${modoBiblio}: decilo al principio y respondé con lo que sabés en general.`;
    }
  }
  const r = await fetch(`${CONF.ollama}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: CONF.modelo,
      stream: false,
      keep_alive: -1, // el modelo queda cargado: no se relee del disco en cada mensaje
      messages: [{ role: 'system', content: instrucciones }, ...historial],
      ...(formato ? { format: formato } : {}),
      options: { temperature: formato ? 0 : 0.6, num_predict: Math.min(Number(maxTokens) || 700, 1500), num_ctx: 4096 },
    }),
    signal: AbortSignal.timeout(5 * 60e3),
  });
  if (!r.ok) throw new Error(`Ollama respondió ${r.status}`);
  const j = await r.json();
  return { texto: String(j.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim(), fuentes };
}

/**
 * Acciones en la PC (música): las ejecuta el ayudante del escritorio (leti-escritorio.mjs), que corre
 * dentro de la sesión del usuario, donde están Firefox y el audio. Hablan por un socket privado.
 */
function accionEnEscritorio(entrada) {
  const socketPath = `${process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid()}`}/leti-escritorio.sock`;
  const cuerpo = JSON.stringify(entrada || {});
  return new Promise((ok, mal) => {
    const req = http.request({ socketPath, path: '/accion', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(cuerpo) }, timeout: 60e3 }, (res) => {
      let datos = '';
      res.on('data', (d) => { datos += d; });
      res.on('end', () => {
        let j = {};
        try { j = JSON.parse(datos); } catch { /* respuesta inválida */ }
        if (res.statusCode === 200 && j.texto) ok(j.texto);
        else mal(new Error(j.error || `El ayudante del escritorio respondió ${res.statusCode}`));
      });
    });
    req.on('timeout', () => req.destroy(new Error('El ayudante del escritorio no respondió a tiempo')));
    req.on('error', (e) => mal(new Error(e.code === 'ENOENT' || e.code === 'ECONNREFUSED'
      ? 'El ayudante del escritorio no está corriendo (¿la sesión de Ubuntu está iniciada?)' : e.message)));
    req.end(cuerpo);
  });
}

/**
 * Resumen de tarjeta: lee el PDF con pdftotext (manteniendo las columnas) y tapa los números de tarjeta,
 * de cuenta, CUIT y DNI antes de devolver el texto. El PDF se escribe en un archivo temporal privado y se borra.
 */
export function taparDatos(texto) {
  return String(texto)
    .replace(/\b(?:\d[ -]?){12,15}(\d{4})\b/g, 'XXXX XXXX XXXX $1')          // tarjetas
    .replace(/\b\d{2}-?\d{8}-?\d\b/g, 'XX-XXXXXXXX-X')                       // CUIT / CUIL
    .replace(/(DNI|D\.N\.I\.?|DOCUMENTO)(\s*(?:N[°ºo.]*)?\s*:?\s*)[\d.]{7,10}/gi, '$1$2XXXXXXXX')
    .replace(/((?:CUENTA|CTA\.?|SOCIO)\s*(?:N[°ºo.]*)?\s*:?\s*)\d{6,}/gi, '$1XXXXXXXX');
}
async function leerResumenTarjeta({ pdf, clave }) {
  if (!pdf) throw new Error('No llegó el PDF');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leti-tarjeta-'));
  const archivo = path.join(dir, 'resumen.pdf');
  try {
    fs.writeFileSync(archivo, Buffer.from(pdf, 'base64'), { mode: 0o600 });
    const args = ['-layout', '-enc', 'UTF-8', ...(clave ? ['-upw', String(clave)] : []), archivo, '-'];
    const texto = await new Promise((ok, mal) => execFile('pdftotext', args, { maxBuffer: 50 * 2 ** 20, timeout: 2 * 60e3 }, (error, stdout, stderr) => {
      if (error) return mal(new Error(error.code === 'ENOENT' ? 'Falta pdftotext (sudo apt install poppler-utils)' : /password|Incorrect/i.test(`${stderr}`) ? 'El PDF tiene contraseña (password)' : `${stderr || error.message}`.split('\n')[0]));
      ok(stdout);
    }));
    if (!texto.trim()) throw new Error('El PDF no tiene texto (puede ser una imagen escaneada)');
    return taparDatos(texto).slice(0, 190000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Resuelve un trabajo según su tipo y devuelve el resultado a LeadFlow. */
async function resolver(t) {
  try {
    const inicio = Date.now();
    let texto;
    let fuentes = [];
    if (t.tipo === 'redactar_mensaje') texto = await redactar(t.entrada || {});
    else if (t.tipo === 'leti_chat' || t.tipo === 'leti_intencion') ({ texto, fuentes } = await responderLeti(t.entrada || {}));
    else if (t.tipo === 'pc_accion') texto = await accionEnEscritorio(t.entrada || {});
    else if (t.tipo === 'tarjeta_resumen') texto = await leerResumenTarjeta(t.entrada || {});
    else throw new Error(`Tipo de trabajo desconocido: ${t.tipo}`);
    if (!texto) throw new Error('El modelo devolvió un texto vacío');
    await leadflow(`/trabajos/${t.id}`, { texto, ...(fuentes.length ? { fuentes } : {}) });
    const que = { leti_chat: `Leti respondió${fuentes.length ? ` (con ${fuentes.length} fragmento/s de la biblioteca)` : ''}`, leti_intencion: `Pedido interpretado (${texto.slice(0, 80)})`, pc_accion: `Acción "${t.entrada?.accion}" hecha:`, tarjeta_resumen: 'Resumen de tarjeta leído' }[t.tipo] || 'Trabajo';
    log(`${que} ${t.id} en ${Math.round((Date.now() - inicio) / 1000)} s.`);
  } catch (e) {
    ollamaCache.cuando = 0; // por si se cayó Ollama, se vuelve a revisar
    log(`Trabajo ${t.id} con error: ${e.message}`);
    await leadflow(`/trabajos/${t.id}`, { error: e.message }).catch(() => null);
  }
}

async function leadflow(ruta, cuerpo, { timeout = 60e3 } = {}) {
  const r = await fetch(`${CONF.leadflow}/api/ia/trabajador${ruta}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${CONF.clave}` },
    body: JSON.stringify(cuerpo || {}),
    signal: AbortSignal.timeout(timeout), // Render gratis puede tardar en despertar
  });
  if (r.status === 401) throw new Error('LeadFlow rechazó la clave: generá una nueva en Plataforma → Agente IA y cargala en trabajador.env');
  if (!r.ok) throw new Error(`LeadFlow respondió ${r.status}`);
  return r.json();
}

async function ciclo() {
  const ollama = await ollamaDisponible();
  ollamaCache = { ok: ollama, cuando: Date.now() };
  const r = await leadflow('/pedir', { info: info(ollama) });
  if (r.configuracion) horario = r.configuracion;
  if (!r.trabajos.length) { log(`Consulta OK, sin trabajos.${ollama ? '' : ' Ojo: Ollama no está disponible.'}`); return; }
  log(`${r.trabajos.length} trabajo(s) para hacer.`);
  if (!ollama) { log('Ollama no está disponible: los trabajos vuelven a la cola y se reintentan más tarde.'); return; }
  for (const t of r.trabajos) await resolver(t);
}

/** Una escucha de Leti: LeadFlow la tiene abierta hasta 25 s y devuelve los mensajes que lleguen. */
async function escucha() {
  const ollama = await ollamaListo();
  const r = await leadflow('/escuchar', { info: info(ollama) }, { timeout: 90e3 });
  for (const t of r.trabajos) {
    if (!ollama && t.tipo !== 'pc_accion') { await leadflow(`/trabajos/${t.id}`, { error: 'Ollama no está disponible en la PC.' }).catch(() => null); continue; }
    log({ pc_accion: `Acción para la PC: ${t.entrada?.accion}.`, leti_intencion: 'Interpretando un pedido para Leti.' }[t.tipo] || 'Mensaje para Leti.');
    await resolver(t);
  }
}

/** Carga el modelo en memoria al arrancar, para que el primer mensaje no espere la lectura del disco. */
async function precargar() {
  try {
    const r = await fetch(`${CONF.ollama}/api/generate`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: CONF.modelo, keep_alive: -1 }), signal: AbortSignal.timeout(5 * 60e3),
    });
    if (r.ok) log(`Modelo ${CONF.modelo} cargado en memoria.`);
  } catch (e) { log(`No se pudo precargar el modelo: ${e.message}`); }
}

async function escucharLeti() {
  await precargar();
  let espera = 0;
  for (;;) {
    try {
      await escucha();
      espera = 0;
    } catch (e) {
      espera = Math.min(espera ? espera * 2 : 5e3, 60e3); // sin red o LeadFlow caído: espera creciente
      log(`Leti: ${e.message}. Reintento en ${Math.round(espera / 1000)} s.`);
      await dormir(espera);
    }
  }
}

process.on('SIGTERM', () => { log('Trabajador detenido.'); process.exit(0); });
log(`Trabajador de IA ${VERSION} · LeadFlow: ${CONF.leadflow} · Ollama: ${CONF.ollama} · modelo: ${CONF.modelo}`);

if (unaVez) {
  try {
    await ciclo();
    await biblioteca.revisar();
    const b = biblioteca.resumen();
    log(`Biblioteca (${BIBLIOTECA_DIR}): ${b.documentos} documento/s en ${b.materias.length} materia/s${b.conError ? `, ${b.conError} con problemas` : ''}.`);
    log('Escuchando a Leti (hasta 25 s)…');
    await escucha();
    log('Escucha de Leti OK.');
    process.exit(0);
  } catch (e) { log(`Error: ${e.message}`); process.exit(1); }
}

escucharLeti(); // corre en paralelo, todo el día
// La biblioteca se revisa al arrancar y cada 10 minutos (indexa lo nuevo, quita lo borrado).
const revisarBiblioteca = () => biblioteca.revisar().catch((e) => log(`Biblioteca: ${e.message}`));
setTimeout(revisarBiblioteca, 15e3);
setInterval(revisarBiblioteca, 10 * 60e3);
for (;;) {
  if (enHorario()) {
    try { await ciclo(); } catch (e) { log(`Error: ${e.message}`); }
  }
  await dormir(Math.max(1, Number(horario.cadaMinutos) || 10) * 60e3);
}
