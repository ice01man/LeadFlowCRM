// PC de IA (nodo): estado con semáforo, clave del trabajador y cola de trabajos.
// La PC no recibe conexiones: consulta cada `cadaMinutos` dentro del horario, toma trabajos y devuelve resultados.
import crypto from 'node:crypto';
import { db } from '../store/index.js';
import { badRequest, noEncontrado, noAutorizado } from '../utils/errores.js';

const CODIGO = 'principal';
const MIN = 60e3;
const RESERVA_MINUTOS = 15;      // si la PC tomó un trabajo y no respondió en este tiempo, se vuelve a ofrecer
const MAX_INTENTOS = 3;
const MAX_POR_CONSULTA = 20;
const hash = (clave) => crypto.createHash('sha256').update(String(clave)).digest('hex');

export async function obtenerNodo() {
  return db.plataforma.nodosIA.findOne({ codigo: CODIGO });
}

/** Hora argentina (UTC−3, sin horario de verano) como número decimal: 14:30 → 14.5. */
export function horaArgentina(ahora = new Date()) {
  const d = new Date(ahora.getTime() - 3 * 3600e3);
  return d.getUTCHours() + d.getUTCMinutes() / 60;
}
/** Inicio del horario de hoy (en hora argentina) como fecha real. */
function inicioHorarioHoy(nodo, ahora) {
  const d = new Date(ahora.getTime() - 3 * 3600e3);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), nodo.horaInicio + 3));
}
export const enHorario = (nodo, ahora = new Date()) => {
  const h = horaArgentina(ahora);
  return h >= nodo.horaInicio && h < nodo.horaFin;
};

/**
 * Semáforo:
 *  conectado (verde): consultó dentro de lo esperado.
 *  demorado (amarillo): se pasó una consulta.
 *  sin_conexion (rojo): dentro del horario y sin noticias hace rato → hay que revisar la PC.
 *  fuera_de_horario (gris): fuera de 6 a 20 h no se espera que consulte.
 *  sin_configurar (gris): todavía no se generó la clave.
 * Al empezar el horario se cuenta desde la hora de inicio, para no marcar rojo a las 6:01.
 */
export function estadoNodo(nodo, ahora = new Date()) {
  if (!nodo || !nodo.claveHash) return { estado: 'sin_configurar', texto: 'Sin configurar', minutos: null };
  const ultimo = nodo.ultimoLatido ? new Date(nodo.ultimoLatido) : null;
  const minutosReales = ultimo ? Math.floor((ahora - ultimo) / MIN) : null;
  const cada = nodo.cadaMinutos;
  if (!enHorario(nodo, ahora)) {
    const reciente = minutosReales !== null && minutosReales <= cada + 5;
    return { estado: reciente ? 'conectado' : 'fuera_de_horario', texto: reciente ? 'Conectado' : `Fuera de horario (trabaja de ${nodo.horaInicio} a ${nodo.horaFin} h)`, minutos: minutosReales };
  }
  const desde = new Date(Math.max(ultimo ? ultimo.getTime() : 0, inicioHorarioHoy(nodo, ahora).getTime()));
  const minutos = Math.floor((ahora - desde) / MIN);
  if (minutos <= cada + 5) return { estado: 'conectado', texto: 'Conectado', minutos: minutosReales };
  if (minutos <= 2 * cada + 10) return { estado: 'demorado', texto: 'Demorado', minutos: minutosReales };
  return { estado: 'sin_conexion', texto: ultimo ? 'Sin conexión' : 'Nunca se conectó', minutos: minutosReales };
}

/** Resumen para el consultor: estado, datos de la PC y la cola. */
export async function resumen(ahora = new Date()) {
  const nodo = await obtenerNodo();
  const [pendientes, tomados, hechos24, errores24] = await Promise.all([
    db.plataforma.trabajosIA.count({ estado: 'pendiente' }),
    db.plataforma.trabajosIA.count({ estado: 'tomado' }),
    db.plataforma.trabajosIA.count({ estado: 'hecho', terminadoEn: { $gte: new Date(ahora - 24 * 60 * MIN) } }),
    db.plataforma.trabajosIA.count({ estado: 'error', terminadoEn: { $gte: new Date(ahora - 24 * 60 * MIN) } }),
  ]);
  return {
    ...estadoNodo(nodo, ahora),
    configurado: Boolean(nodo?.claveHash),
    activo: nodo ? nodo.activo !== false : false,
    nombre: nodo?.nombre || 'PC de IA',
    horaInicio: nodo?.horaInicio ?? 6,
    horaFin: nodo?.horaFin ?? 20,
    cadaMinutos: nodo?.cadaMinutos ?? 10,
    ultimoLatido: nodo?.ultimoLatido || null,
    claveCreada: nodo?.claveCreada || null,
    info: nodo?.info || {},
    cola: { pendientes, tomados, hechos24, errores24 },
  };
}

/** Genera una clave nueva para el trabajador (la anterior deja de valer). Se muestra una sola vez. */
export async function generarClave() {
  const clave = `lfia_${crypto.randomBytes(24).toString('base64url')}`;
  const nodo = await obtenerNodo();
  const cambios = { claveHash: hash(clave), claveCreada: new Date() };
  if (nodo) await db.plataforma.nodosIA.update(nodo._id, cambios);
  else await db.plataforma.nodosIA.create({ codigo: CODIGO, ...cambios });
  return { clave };
}

export async function configurar(body = {}) {
  const nodo = await obtenerNodo();
  if (!nodo) throw badRequest('Primero generá la clave del trabajador.');
  const cambios = {};
  if (body.activo !== undefined) {
    if (typeof body.activo !== 'boolean') throw badRequest('activo tiene que ser verdadero o falso.');
    cambios.activo = body.activo;
  }
  const hora = (v, campo) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 24) throw badRequest(`${campo}: una hora entre 0 y 24.`);
    return n;
  };
  if (body.horaInicio !== undefined) cambios.horaInicio = hora(body.horaInicio, 'Hora de inicio');
  if (body.horaFin !== undefined) cambios.horaFin = hora(body.horaFin, 'Hora de fin');
  if ((cambios.horaInicio ?? nodo.horaInicio) >= (cambios.horaFin ?? nodo.horaFin)) throw badRequest('La hora de inicio tiene que ser anterior a la de fin.');
  if (body.cadaMinutos !== undefined) {
    const n = Number(body.cadaMinutos);
    if (!Number.isInteger(n) || n < 1 || n > 120) throw badRequest('Cada cuántos minutos: entre 1 y 120.');
    cambios.cadaMinutos = n;
  }
  if (body.nombre !== undefined) cambios.nombre = String(body.nombre).trim().slice(0, 60) || 'PC de IA';
  await db.plataforma.nodosIA.update(nodo._id, cambios);
  return resumen();
}

/** ¿Los agentes le mandan trabajo a la PC? */
export async function nodoDisponible() {
  const nodo = await obtenerNodo();
  return Boolean(nodo?.claveHash && nodo.activo !== false);
}

export async function encolar({ organizacionId, tipo, entrada, ref }) {
  return db.plataforma.trabajosIA.create({ organizacionId, tipo, entrada, ref, estado: 'pendiente' });
}

// ---------- Lado del trabajador (la PC) ----------

/** Valida la clave del encabezado Authorization: Bearer … */
export async function autenticarTrabajador(req) {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
  const nodo = await obtenerNodo();
  if (!m || !nodo?.claveHash) throw noAutorizado('Clave del trabajador inválida.');
  const a = Buffer.from(hash(m[1].trim()));
  const b = Buffer.from(nodo.claveHash);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw noAutorizado('Clave del trabajador inválida.');
  return nodo;
}

const limpiarInfo = (info = {}) => ({
  version: String(info.version || '').slice(0, 20),
  modelo: String(info.modelo || '').slice(0, 80),
  ollama: info.ollama === true,
  maquina: String(info.maquina || '').slice(0, 80),
});

/**
 * La PC consulta: queda registrado el latido y se le entregan los trabajos pendientes
 * (o los que tomó antes y no respondió). Le devuelve también su horario y cada cuánto consultar.
 */
export async function pedir(nodo, info, ahora = new Date()) {
  await db.plataforma.nodosIA.update(nodo._id, { ultimoLatido: ahora, ...(info && typeof info === 'object' ? { info: limpiarInfo(info) } : {}) });
  const configuracion = { horaInicio: nodo.horaInicio, horaFin: nodo.horaFin, cadaMinutos: nodo.cadaMinutos };
  if (nodo.activo === false) return { trabajos: [], configuracion };
  const vencido = new Date(ahora - RESERVA_MINUTOS * MIN);
  const candidatos = await db.plataforma.trabajosIA.list({ $or: [{ estado: 'pendiente' }, { estado: 'tomado', tomadoEn: { $lt: vencido } }] }, { sort: { createdAt: 1 }, limit: MAX_POR_CONSULTA });
  const trabajos = [];
  for (const t of candidatos) {
    if (t.intentos >= MAX_INTENTOS) {
      await db.plataforma.trabajosIA.update(t._id, { estado: 'error', error: 'Sin respuesta de la PC después de varios intentos.', terminadoEn: ahora });
      continue;
    }
    await db.plataforma.trabajosIA.update(t._id, { estado: 'tomado', tomadoEn: ahora, intentos: t.intentos + 1 });
    trabajos.push({ id: String(t._id), tipo: t.tipo, entrada: t.entrada });
  }
  return { trabajos, configuracion };
}

const RESOLVEDORES = new Map(); // tipo → función(trabajo, texto) que aplica el resultado
export const alResolver = (tipo, fn) => RESOLVEDORES.set(tipo, fn);

export async function resultado(id, { texto, error } = {}, ahora = new Date()) {
  const t = await db.plataforma.trabajosIA.get(id);
  if (!t) throw noEncontrado('Trabajo no encontrado.');
  if (t.estado === 'hecho' || t.estado === 'error') return { ok: true, repetido: true };
  if (error) {
    await db.plataforma.trabajosIA.update(id, { estado: 'error', error: String(error).slice(0, 300), terminadoEn: ahora });
    return { ok: true };
  }
  const limpio = String(texto ?? '').trim().slice(0, 4000);
  if (!limpio) throw badRequest('El resultado está vacío.');
  await db.plataforma.trabajosIA.update(id, { estado: 'hecho', resultado: limpio, terminadoEn: ahora });
  const fn = RESOLVEDORES.get(t.tipo);
  if (fn) await fn(t, limpio);
  return { ok: true };
}
