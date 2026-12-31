// PC de IA (nodo): estado con semáforo, clave del trabajador y cola de trabajos.
// La PC no recibe conexiones: consulta cada `cadaMinutos` dentro del horario, toma trabajos y devuelve resultados.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { db } from '../store/index.js';
import { badRequest, noEncontrado, noAutorizado } from '../utils/errores.js';

const CODIGO = 'principal';
const MIN = 60e3;
const RESERVA_MINUTOS = 15;      // si la PC tomó un trabajo y no respondió en este tiempo, se vuelve a ofrecer
const MAX_INTENTOS = 3;
const VERSION_APP = (() => { try { return JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version; } catch { return ''; } })();
const MAX_POR_CONSULTA = 20;
export const TIPO_LETI = 'leti_chat';
export const TIPO_ACCION_PC = 'pc_accion';               // música y otras acciones de Leti en la PC
export const TIPO_INTENCION = 'leti_intencion';          // "¿esto es un pedido de música?" (respuesta en JSON)
export const TIPO_TARJETA = 'tarjeta_resumen';         // leer el PDF de un resumen de tarjeta (pdftotext en la PC)
export const TIPO_WA_RESPONDER = 'whatsapp_responder'; // responder una consulta de WhatsApp con el catálogo de la empresa
export const TIPO_CATALOGO = 'catalogo';               // guardar o borrar un archivo del catálogo en la PC
export const TIPO_SISTEMA = 'pc_sistema';             // revisiones y mantenimiento de la PC
export const TIPO_GOOGLE = 'google';                  // crear/mover/borrar eventos y tareas en tu Google (lo hace la PC)
export const TIPO_DOCUMENTO = 'leti_documento';       // un archivo adjunto en el chat: la PC lo guarda en su biblioteca
const TIPOS_ESCUCHA = [TIPO_LETI, TIPO_ACCION_PC, TIPO_INTENCION, TIPO_TARJETA, TIPO_WA_RESPONDER, TIPO_CATALOGO, TIPO_SISTEMA, TIPO_DOCUMENTO, TIPO_GOOGLE]; // viajan por la escucha (al instante, sin horario)
const RESERVA_LETI_MINUTOS = 5;  // una respuesta de Leti que la PC tomó y no devolvió se vuelve a ofrecer antes
const ESPERA_ESCUCHA_MS = 25e3;  // cuánto queda abierta la consulta de la PC esperando un mensaje para Leti
const LETI_DISPONIBLE_SEG = 90;  // si la PC escuchó hace menos que esto, Leti está disponible

// Aviso interno: cuando entra un mensaje para Leti, se despierta a la PC que está escuchando.
// Render corre una sola instancia; igual, si se pierde un aviso, la próxima escucha lo encuentra en la base.
const avisos = new EventEmitter();
avisos.setMaxListeners(20);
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
    leti: estadoLeti(nodo, ahora),
    cola: { pendientes, tomados, hechos24, errores24 },
    versionLeadflow: VERSION_APP,
  };
}

/** Leti está disponible si la PC quedó escuchando hace muy poco (lo hace todo el tiempo, sin horario). */
export function estadoLeti(nodo, ahora = new Date()) {
  if (!nodo?.claveHash) return { estado: 'sin_configurar', texto: 'Leti necesita la PC de IA configurada', segundos: null };
  const ultima = nodo.ultimaEscucha ? new Date(nodo.ultimaEscucha) : null;
  const segundos = ultima ? Math.max(0, Math.round((ahora - ultima) / 1000)) : null;
  if (segundos !== null && segundos <= LETI_DISPONIBLE_SEG) return { estado: 'disponible', texto: 'Leti está disponible', segundos };
  return { estado: 'no_disponible', texto: ultima ? 'Leti no está conectada' : 'La PC todavía no escuchó a Leti (actualizá el trabajador)', segundos };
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
/** ¿La PC está escuchando ahora mismo? (para responder WhatsApp al instante o avisar que no) */
export async function enLinea(ahora = new Date()) {
  return estadoLeti(await obtenerNodo(), ahora).estado === 'disponible';
}

export async function nodoDisponible() {
  const nodo = await obtenerNodo();
  return Boolean(nodo?.claveHash && nodo.activo !== false);
}

export async function encolar({ organizacionId = null, tipo, entrada, ref }) {
  const t = await db.plataforma.trabajosIA.create({ organizacionId, tipo, entrada, ref, estado: 'pendiente' });
  avisos.emit('trabajo', tipo);
  return t;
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

const numero = (v, max) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(max, Math.round(Number(v) * 100) / 100)) : null);
const limpiarInfo = (info = {}) => ({
  version: String(info.version || '').slice(0, 20),
  modelo: String(info.modelo || '').slice(0, 80),
  modelos: Array.isArray(info.modelos) ? info.modelos.slice(0, 20).map((m) => String(m).slice(0, 80)) : [],
  ollama: info.ollama === true,
  maquina: String(info.maquina || '').slice(0, 80),
  // Recursos de la PC (solo números): memoria disponible y total, swap usado, carga del último minuto, núcleos.
  ...(info.recursos && typeof info.recursos === 'object' ? {
    recursos: {
      memDisponibleMB: numero(info.recursos.memDisponibleMB, 1e7),
      memTotalMB: numero(info.recursos.memTotalMB, 1e7),
      swapUsadoMB: numero(info.recursos.swapUsadoMB, 1e7),
      carga: numero(info.recursos.carga, 1000),
      nucleos: numero(info.recursos.nucleos, 1024),
      cuidado: info.recursos.cuidado && typeof info.recursos.cuidado === 'object'
        ? { texto: String(info.recursos.cuidado.texto || '').slice(0, 200), cuando: String(info.recursos.cuidado.cuando || '').slice(0, 40) } : null,
    },
  } : {}),
  // Avisos de la PC para el chat (memoria cuidada, reinicio por actualizaciones) y si Ubuntu pide reiniciar
  avisos: (Array.isArray(info.avisos) ? info.avisos : []).slice(-10).filter((a) => a && a.id && a.texto)
    .map((a) => ({ id: String(a.id).slice(0, 40), texto: String(a.texto).slice(0, 500), cuando: String(a.cuando || '').slice(0, 40) })),
  reinicio: info.reinicio && typeof info.reinicio === 'object' ? { paquetes: (Array.isArray(info.reinicio.paquetes) ? info.reinicio.paquetes : []).slice(0, 8).map((p) => String(p).slice(0, 60)) } : null,
  // Google Calendar: si está conectado en la PC, y tus próximos eventos (para "¿qué tengo mañana?").
  ...(info.google && typeof info.google === 'object' ? {
    google: {
      conectado: info.google.conectado === true,
      configurado: info.google.configurado === true,
      gmail: info.google.gmail === true,
      cuenta: String(info.google.cuenta || '').slice(0, 120),
      error: String(info.google.error || '').slice(0, 200),
      eventos: (Array.isArray(info.google.eventos) ? info.google.eventos : []).slice(0, 100).map((e) => ({
        id: String(e?.id || '').slice(0, 200),
        titulo: String(e?.titulo || '').slice(0, 150),
        inicio: e?.inicio && !Number.isNaN(new Date(e.inicio).getTime()) ? String(e.inicio).slice(0, 40) : null,
        todoElDia: e?.todoElDia === true,
      })).filter((e) => e.id && e.inicio),
    },
  } : {}),
  // Cómo va el estudio de la biblioteca (sin contenido: porcentaje y nombres de archivos).
  ...(info.estudio && typeof info.estudio === 'object' ? {
    estudio: {
      pausado: info.estudio.pausado === true,
      porcentaje: Math.min(100, numero(info.estudio.porcentaje, 100) || 0),
      documentos: numero(info.estudio.documentos, 1e6),
      terminados: numero(info.estudio.terminados, 1e6),
      estudiando: info.estudio.estudiando && typeof info.estudio.estudiando === 'object'
        ? { archivo: String(info.estudio.estudiando.archivo || '').slice(0, 120), materia: String(info.estudio.estudiando.materia || '').slice(0, 80), repaso: info.estudio.estudiando.repaso === true } : null,
      repaso: info.estudio.repaso && typeof info.estudio.repaso === 'object'
        ? { modelo: String(info.estudio.repaso.modelo || '').slice(0, 80), hechos: numero(info.estudio.repaso.hechos, 1e6) || 0, total: numero(info.estudio.repaso.total, 1e6) || 0 } : null,
      hoy: (Array.isArray(info.estudio.hoy) ? info.estudio.hoy : []).slice(0, 20)
        .map((x) => ({ archivo: String(x?.archivo || '').slice(0, 120), materia: String(x?.materia || '').slice(0, 80) })).filter((x) => x.archivo),
      motivo: String(info.estudio.motivo || '').slice(0, 80),
    },
  } : {}),
  // Resumen de la biblioteca de Leti en la PC (sin contenido: solo nombres de materias y cantidades).
  ...(info.biblioteca && typeof info.biblioteca === 'object' ? {
    biblioteca: {
      documentos: numero(info.biblioteca.documentos, 1e6),
      fragmentos: numero(info.biblioteca.fragmentos, 1e8),
      conError: numero(info.biblioteca.conError, 1e6),
      indexando: info.biblioteca.indexando === true,
      materias: (Array.isArray(info.biblioteca.materias) ? info.biblioteca.materias : []).slice(0, 50)
        .map((m) => ({ nombre: String(m?.nombre || '').slice(0, 80), documentos: numero(m?.documentos, 1e6) }))
        .filter((m) => m.nombre),
    },
  } : {}),
});

/**
 * La PC consulta: queda registrado el latido y se le entregan los trabajos pendientes
 * (o los que tomó antes y no respondió). Le devuelve también su horario y cada cuánto consultar.
 */
export async function pedir(nodo, info, ahora = new Date()) {
  await db.plataforma.nodosIA.update(nodo._id, { ultimoLatido: ahora, ...(info && typeof info === 'object' ? { info: limpiarInfo(info) } : {}) });
  const configuracion = { horaInicio: nodo.horaInicio, horaFin: nodo.horaFin, cadaMinutos: nodo.cadaMinutos };
  if (nodo.activo === false) return { trabajos: [], configuracion };
  // Los mensajes para Leti van por la escucha, no por acá.
  const trabajos = await tomarTrabajos({ tipo: { $nin: TIPOS_ESCUCHA } }, RESERVA_MINUTOS, ahora);
  return { trabajos, configuracion };
}

/** Toma los trabajos disponibles que cumplen el filtro. Cada uno se toma "si sigue como estaba", para no darlo dos veces. */
async function tomarTrabajos(filtro, reservaMinutos, ahora) {
  const vencido = new Date(ahora - reservaMinutos * MIN);
  const candidatos = await db.plataforma.trabajosIA.list({ ...filtro, $or: [{ estado: 'pendiente' }, { estado: 'tomado', tomadoEn: { $lt: vencido } }] }, { sort: { createdAt: 1 }, limit: MAX_POR_CONSULTA });
  const trabajos = [];
  for (const t of candidatos) {
    if (t.intentos >= MAX_INTENTOS) {
      await marcarError(t, 'Sin respuesta de la PC después de varios intentos.', ahora);
      continue;
    }
    const tomado = await db.plataforma.trabajosIA.updateOne({ _id: t._id, estado: t.estado, intentos: t.intentos }, { estado: 'tomado', tomadoEn: ahora, intentos: t.intentos + 1 });
    if (tomado) trabajos.push({ id: String(t._id), tipo: t.tipo, entrada: t.entrada });
  }
  return trabajos;
}

/**
 * La PC avisa que sigue con un trabajo largo (renueva la reserva para que no se le vuelva a ofrecer)
 * y, si manda un texto, cómo viene ("Instalando 40 de 121…").
 */
// Quien quiera enterarse de lo que informa la PC (avisos para el chat de Leti)
let alInfoFn = null;
export function alInfo(fn) { alInfoFn = fn; }
const alAvanzar = new Map();
export function alAvanzarTipo(tipo, fn) { alAvanzar.set(tipo, fn); }
export async function avance(id, { texto, parcial } = {}, ahora = new Date()) {
  const t = await db.plataforma.trabajosIA.get(id).catch(() => null);
  if (!t) return { seguir: false };
  if (t.estado !== 'tomado') return { seguir: false }; // cancelado ("Detener") o ya resuelto
  await db.plataforma.trabajosIA.update(t._id, { tomadoEn: ahora });
  const fn = alAvanzar.get(t.tipo);
  if (fn && (texto || parcial)) await fn(t, texto ? String(texto).slice(0, 200) : '', { parcial: typeof parcial === 'string' ? parcial.slice(0, 8000) : '' }).catch(() => null);
  return { seguir: true };
}

/**
 * La PC queda escuchando a Leti: la consulta se mantiene abierta hasta 25 segundos y vuelve apenas
 * hay un mensaje. Es también un latido (Leti funciona a toda hora, sin el horario de los agentes).
 */
/** Ajustes que la PC aplica sola (se eligen en LeadFlow → Agente IA). */
// Horario del CRM de clientes: por defecto de 7 a 20 todos los días; false = no despertarlo
export const CRM_HORARIO_DEFECTO = Object.freeze({ desde: 7, hasta: 20, dias: [0, 1, 2, 3, 4, 5, 6] });
export const crmHorarioDe = (n) => (n?.leti?.crmHorario === false ? null : n?.leti?.crmHorario || CRM_HORARIO_DEFECTO);
const configPC = (n) => ({ estudioHorario: n?.leti?.estudioHorario || null, crmHorario: crmHorarioDe(n) });

export async function escuchar(nodo, info, { esperaMs = ESPERA_ESCUCHA_MS } = {}) {
  const ahora = () => new Date();
  await db.plataforma.nodosIA.update(nodo._id, { ultimoLatido: ahora(), ultimaEscucha: ahora(), ...(info && typeof info === 'object' ? { info: limpiarInfo(info) } : {}) });
  if (info && typeof info === 'object' && alInfoFn) await alInfoFn(nodo, limpiarInfo(info)).catch(() => null);
  const filtro = { tipo: { $in: TIPOS_ESCUCHA } };
  let trabajos = await tomarTrabajos(filtro, RESERVA_LETI_MINUTOS, ahora());
  if (trabajos.length || esperaMs <= 0) return { trabajos, config: configPC(nodo) };
  await new Promise((listo) => {
    const fin = () => { clearTimeout(reloj); clearInterval(mirar); avisos.off('trabajo', alAviso); listo(); };
    const alAviso = (tipo) => { if (TIPOS_ESCUCHA.includes(tipo)) fin(); };
    const reloj = setTimeout(fin, esperaMs);
    // Con dos copias de LeadFlow (la PC y Render) usando la misma base, un pedido hecho en la otra copia
    // no avisa por memoria: se mira la base cada 4 s para no esperar la consulta entera.
    const mirar = setInterval(async () => {
      const hay = await db.plataforma.trabajosIA.list({ ...filtro, estado: 'pendiente' }, { limit: 1 }).catch(() => []);
      if (hay.length) fin();
    }, 4000);
    avisos.on('trabajo', alAviso);
  });
  trabajos = await tomarTrabajos(filtro, RESERVA_LETI_MINUTOS, ahora());
  await db.plataforma.nodosIA.update(nodo._id, { ultimaEscucha: ahora() });
  return { trabajos, config: configPC(nodo) };
}

const RESOLVEDORES = new Map(); // tipo → función(trabajo, texto) que aplica el resultado
const AL_FALLAR = new Map();    // tipo → función(trabajo, error) para avisar que no se pudo
export const alResolver = (tipo, fn) => RESOLVEDORES.set(tipo, fn);
export const alFallar = (tipo, fn) => AL_FALLAR.set(tipo, fn);

async function marcarError(t, mensaje, ahora = new Date()) {
  const error = String(mensaje).slice(0, 300);
  await db.plataforma.trabajosIA.update(t._id, { estado: 'error', error, terminadoEn: ahora, ...([TIPO_TARJETA, TIPO_CATALOGO].includes(t.tipo) ? { entrada: {} } : {}) });
  const fn = AL_FALLAR.get(t.tipo);
  if (fn) await fn(t, error);
}

/** Fuentes de la biblioteca que usó la PC para responder: solo nombre de archivo, materia y página. */
function limpiarFuentes(fuentes) {
  if (!Array.isArray(fuentes)) return [];
  return fuentes.slice(0, 8).map((f) => ({
    archivo: String(f?.archivo || '').slice(0, 160),
    materia: String(f?.materia || '').slice(0, 80),
    pagina: Number.isInteger(f?.pagina) && f.pagina > 0 && f.pagina < 100000 ? f.pagina : null,
  })).filter((f) => f.archivo);
}

export async function resultado(id, { texto, error, fuentes } = {}, ahora = new Date()) {
  const t = await db.plataforma.trabajosIA.get(id);
  if (!t) throw noEncontrado('Trabajo no encontrado.');
  if (t.estado === 'hecho' || t.estado === 'error') return { ok: true, repetido: true };
  if (error) {
    await marcarError(t, error, ahora);
    return { ok: true };
  }
  // El texto de un resumen de tarjeta es largo y personal: se procesa y no se guarda (ni el PDF que vino de entrada).
  const privado = t.tipo === TIPO_TARJETA;
  const conArchivo = privado || t.tipo === TIPO_CATALOGO || t.tipo === TIPO_DOCUMENTO; // el archivo no queda guardado en LeadFlow
  // El texto completo de un documento (para armar un plan) también es largo: antes se cortaba en 8000 caracteres
  // y el JSON quedaba roto, así que el plan "no tenía cronograma". Se procesa entero y no se guarda.
  const textoDoc = t.tipo === TIPO_DOCUMENTO && t.entrada?.accion === 'texto';
  // Un archivo de la PC que Leti leyó (o la lista de una búsqueda): se procesa y no se guarda
  const archivoPC = t.tipo === TIPO_ACCION_PC && ['leer_archivo', 'buscar_archivos', 'navegar'].includes(t.entrada?.accion);
  const limpio = String(texto ?? '').trim().slice(0, privado || textoDoc ? 200000 : archivoPC ? 60000 : t.tipo === TIPO_SISTEMA ? 20000 : 8000);
  if (!limpio) throw badRequest('El resultado está vacío.');
  await db.plataforma.trabajosIA.update(id, { estado: 'hecho', resultado: privado ? '(procesado, no se guarda)' : textoDoc ? '(texto del documento, no se guarda)' : archivoPC ? '(archivo de la PC, no se guarda)' : limpio, terminadoEn: ahora, ...(conArchivo ? { entrada: {} } : {}) });
  const fn = RESOLVEDORES.get(t.tipo);
  if (fn) await fn(t, limpio, { fuentes: limpiarFuentes(fuentes) });
  return { ok: true };
}
