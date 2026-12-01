#!/usr/bin/env node
// Trabajador de IA de LeadFlow (Revoluxia). Corre en la PC con Ollama.
// No abre puertos: dentro del horario consulta a LeadFlow cada N minutos, toma los trabajos,
// los resuelve con Ollama en la misma PC y devuelve el resultado. Cada consulta es también
// el "latido" que mantiene el semáforo en verde.
//
// Uso:  node trabajador.mjs            (servicio: consulta según el horario)
//       node trabajador.mjs --una-vez  (prueba: una consulta ahora, aunque esté fuera de horario)
// Requiere Node 18 o superior. Sin dependencias.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '1.0.0';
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

async function leadflow(ruta, cuerpo) {
  const r = await fetch(`${CONF.leadflow}/api/ia/trabajador${ruta}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${CONF.clave}` },
    body: JSON.stringify(cuerpo || {}),
    signal: AbortSignal.timeout(60e3), // Render gratis puede tardar en despertar
  });
  if (r.status === 401) throw new Error('LeadFlow rechazó la clave: generá una nueva en Plataforma → Agente IA y cargala en trabajador.env');
  if (!r.ok) throw new Error(`LeadFlow respondió ${r.status}`);
  return r.json();
}

async function ciclo() {
  const ollama = await ollamaDisponible();
  const r = await leadflow('/pedir', { info: { version: VERSION, modelo: CONF.modelo, ollama, maquina: os.hostname() } });
  if (r.configuracion) horario = r.configuracion;
  if (!r.trabajos.length) { log(`Consulta OK, sin trabajos.${ollama ? '' : ' Ojo: Ollama no está disponible.'}`); return; }
  log(`${r.trabajos.length} trabajo(s) para hacer.`);
  if (!ollama) { log('Ollama no está disponible: los trabajos vuelven a la cola y se reintentan más tarde.'); return; }
  for (const t of r.trabajos) {
    try {
      if (t.tipo !== 'redactar_mensaje') throw new Error(`Tipo de trabajo desconocido: ${t.tipo}`);
      const inicio = Date.now();
      const texto = await redactar(t.entrada || {});
      if (!texto) throw new Error('El modelo devolvió un texto vacío');
      await leadflow(`/trabajos/${t.id}`, { texto });
      log(`Trabajo ${t.id} listo en ${Math.round((Date.now() - inicio) / 1000)} s.`);
    } catch (e) {
      log(`Trabajo ${t.id} con error: ${e.message}`);
      await leadflow(`/trabajos/${t.id}`, { error: e.message }).catch(() => null);
    }
  }
}

process.on('SIGTERM', () => { log('Trabajador detenido.'); process.exit(0); });
log(`Trabajador de IA ${VERSION} · LeadFlow: ${CONF.leadflow} · Ollama: ${CONF.ollama} · modelo: ${CONF.modelo}`);

if (unaVez) {
  try { await ciclo(); process.exit(0); } catch (e) { log(`Error: ${e.message}`); process.exit(1); }
}

for (;;) {
  if (enHorario()) {
    try { await ciclo(); } catch (e) { log(`Error: ${e.message}`); }
  }
  await dormir(Math.max(1, Number(horario.cadaMinutos) || 10) * 60e3);
}
