// WhatsApp de cada empresa, atendido por Leti.
//  - Los clientes de la empresa escriben; Leti responde al instante con los datos del catálogo que la
//    empresa subió (se guarda en la PC de IA) y los datos del negocio. Nunca inventa: si la respuesta no
//    está en los datos, deriva a una persona del equipo (queda una tarea y la conversación marcada).
//  - Modo "borrador": Leti prepara la respuesta y alguien del equipo la aprueba antes de enviarla.
//  - Conexión oficial (WhatsApp Business Platform de Meta) o no oficial (riesgo aceptado por la empresa).
//  - Sin conexión cargada, funciona en modo prueba: nada sale por WhatsApp.
import crypto from 'node:crypto';
import { db } from '../store/index.js';
import * as nodo from './nodoIA.js';
import { cifrar, descifrar } from '../utils/secretos.js';
import { badRequest, conflicto, noEncontrado } from '../utils/errores.js';
import { ROL } from '../config/roles.js';

const VENTANA = 24 * 3600e3;            // WhatsApp deja responder libremente hasta 24 h después del último mensaje del cliente
const ESPERA_PC = 90e3;                 // si la PC no respondió en este tiempo, sale el mensaje de "te respondemos a la brevedad"
const GRAPH = process.env.WHATSAPP_GRAPH_URL || 'https://graph.facebook.com/v23.0';
const MAX_ARCHIVO = 10 * 2 ** 20;
const EXTENSIONES = ['.pdf', '.docx', '.doc', '.odt', '.pptx', '.txt', '.md', '.csv', '.xlsx'];

const soloDigitos = (t) => String(t || '').replace(/\D/g, '');
const mesActual = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 7);

// ---------- Configuración ----------

const DEFECTO = {
  activo: false,
  proveedor: 'oficial',
  modo: 'automatico',
  datos: '',
  fueraDeServicio: 'Recibimos tu mensaje. En este momento no podemos responderte; te contestamos a la brevedad. ¡Gracias!',
  derivacion: 'Gracias por tu consulta. Te paso con alguien del equipo que te va a responder en breve.',
  costoMensaje: 0,
  moneda: 'USD',
  gratisPorMes: 1000,
};

export function configEfectiva(org) {
  const w = { ...DEFECTO, ...(org?.whatsapp || {}) };
  return w;
}

/** Lo que ve la pantalla: sin secretos (solo si están cargados). */
export async function obtenerConfig(ctx) {
  const org = await ctx.organizacion();
  const w = configEfectiva(org);
  const { tokenCifrado, appSecretCifrado, ...visible } = w;
  return {
    ...visible,
    tieneToken: Boolean(tokenCifrado),
    tieneAppSecret: Boolean(appSecretCifrado),
    webhook: `/api/whatsapp/webhook/${org._id}`,
    conectado: estaConectado(w),
    uso: await uso(ctx, w),
  };
}

const estaConectado = (w) => w.activo && (w.proveedor === 'oficial' ? Boolean(w.tokenCifrado && w.phoneNumberId) : Boolean(w.riesgoAceptado));

async function uso(ctx, w) {
  const desde = new Date(`${mesActual()}-01T03:00:00Z`);
  const enviados = await ctx.db.waMensajes.count({ direccion: 'saliente', estado: 'enviado', createdAt: { $gte: desde }, enviadoPor: { $ne: 'prueba' } });
  const cobrables = Math.max(0, enviados - (Number(w.gratisPorMes) || 0));
  return { mes: mesActual(), enviados, cobrables, costo: Math.round(cobrables * (Number(w.costoMensaje) || 0) * 100) / 100, moneda: w.moneda };
}

export async function guardarConfig(ctx, body = {}) {
  const org = await ctx.organizacion();
  const actual = org.whatsapp || {};
  const nuevo = { ...actual };
  const texto = (v, max) => String(v ?? '').trim().slice(0, max);
  if (body.activo !== undefined) nuevo.activo = Boolean(body.activo);
  if (body.proveedor !== undefined) {
    if (!['oficial', 'no_oficial'].includes(body.proveedor)) throw badRequest('Proveedor inválido.');
    nuevo.proveedor = body.proveedor;
  }
  if (nuevo.proveedor === 'no_oficial' && !actual.riesgoAceptado) {
    // La conexión no oficial va contra las condiciones de WhatsApp: la empresa tiene que aceptar el riesgo.
    if (body.aceptoRiesgo !== true) throw badRequest('Para usar la conexión no oficial hay que aceptar el riesgo de bloqueo del número.');
    nuevo.riesgoAceptado = { por: ctx.usuario.nombre || ctx.usuario.email || ctx.usuario.id, fecha: new Date() };
  }
  if (body.modo !== undefined) {
    if (!['automatico', 'borrador'].includes(body.modo)) throw badRequest('Modo inválido.');
    nuevo.modo = body.modo;
  }
  if (body.datos !== undefined) nuevo.datos = texto(body.datos, 6000);
  if (body.fueraDeServicio !== undefined) nuevo.fueraDeServicio = texto(body.fueraDeServicio, 500) || DEFECTO.fueraDeServicio;
  if (body.derivacion !== undefined) nuevo.derivacion = texto(body.derivacion, 500) || DEFECTO.derivacion;
  if (body.phoneNumberId !== undefined) nuevo.phoneNumberId = soloDigitos(body.phoneNumberId).slice(0, 30);
  if (body.token) nuevo.tokenCifrado = cifrar(texto(body.token, 1000));
  if (body.appSecret) nuevo.appSecretCifrado = cifrar(texto(body.appSecret, 200));
  if (body.costoMensaje !== undefined) {
    const n = Number(body.costoMensaje);
    if (!Number.isFinite(n) || n < 0 || n > 1000) throw badRequest('Costo por mensaje inválido.');
    nuevo.costoMensaje = n;
  }
  if (body.moneda !== undefined) nuevo.moneda = ['USD', 'ARS'].includes(body.moneda) ? body.moneda : 'USD';
  if (body.gratisPorMes !== undefined) {
    const n = Number(body.gratisPorMes);
    if (!Number.isInteger(n) || n < 0 || n > 1e6) throw badRequest('Mensajes gratis por mes inválido.');
    nuevo.gratisPorMes = n;
  }
  if (!nuevo.verifyToken) nuevo.verifyToken = crypto.randomBytes(16).toString('hex');
  await db.plataforma.organizaciones.update(org._id, { whatsapp: nuevo });
  return obtenerConfig({ ...ctx, organizacion: async () => db.plataforma.organizaciones.get(org._id) });
}

// ---------- Contexto de la empresa (para lo que pasa sin nadie logueado) ----------

async function ctxEmpresa(org) {
  const repos = db.org(String(org._id));
  const admin = (await repos.usuarios.list({ rol: ROL.ADMIN }, { limit: 5 })).find((u) => u.activo !== false);
  return {
    db: repos,
    usuario: { id: admin ? String(admin._id) : null, rol: ROL.ADMIN, nombre: 'Leti (WhatsApp)', organizacionId: String(org._id) },
    organizacion: async () => db.plataforma.organizaciones.get(org._id),
  };
}

// ---------- Entrada de mensajes ----------

/**
 * Llega un mensaje de un cliente (por el webhook oficial, la conexión no oficial o la prueba de la pantalla).
 * Devuelve la conversación. La respuesta sale después (cuando la PC contesta).
 */
export async function recibir(org, { telefono, nombre = '', texto, waId = '' }, { ahora = new Date() } = {}) {
  const ctx = await ctxEmpresa(org);
  const tel = soloDigitos(telefono);
  if (!tel || !String(texto || '').trim()) throw badRequest('Mensaje vacío.');
  if (waId && (await ctx.db.waMensajes.count({ waId }))) return null; // WhatsApp reintenta: no duplicar
  let conv = await ctx.db.waConversaciones.findOne({ telefono: tel });
  if (!conv) {
    // Si ya es contacto de la empresa, se vincula; si no, se crea como lead que llegó por WhatsApp.
    const contacto = await vincularContacto(ctx, tel, nombre);
    conv = await ctx.db.waConversaciones.create({ organizacionId: org._id, telefono: tel, nombre: nombre || contacto?.nombre || '', contactoId: contacto?._id || null, modo: 'leti', ultimaActividad: ahora });
  }
  await ctx.db.waMensajes.create({ organizacionId: org._id, conversacionId: conv._id, direccion: 'entrante', autor: 'cliente', texto: String(texto).slice(0, 4000), estado: 'recibido', waId });
  conv = await ctx.db.waConversaciones.update(conv._id, { ultimaEntrante: ahora, ultimaActividad: ahora, sinLeer: (conv.sinLeer || 0) + 1, ...(nombre && !conv.nombre ? { nombre } : {}) });
  if (conv.contactoId) await ctx.db.contactos.update(conv.contactoId, { fechaUltimaInteraccion: ahora }).catch(() => null);

  const w = configEfectiva(org);
  if (!w.activo || conv.modo === 'persona') return conv; // apagado, o la tomó alguien del equipo
  await responderConLeti(org, ctx, conv, String(texto));
  return conv;
}

async function vincularContacto(ctx, tel, nombre) {
  const sufijo = tel.slice(-8);
  const candidatos = await ctx.db.contactos.list({ telefonoNormalizado: { $ne: '' } }, { limit: 50000 });
  const existente = candidatos.find((c) => c.telefonoNormalizado && c.telefonoNormalizado.slice(-8) === sufijo);
  if (existente) return existente;
  return ctx.db.contactos.create({
    organizacionId: ctx.usuario.organizacionId, nombre: nombre || `WhatsApp ${tel.slice(-4)}`, apellido: '', telefono: `+${tel}`, telefonoNormalizado: tel,
    lifecycleStage: 'lead', origen: 'whatsapp', activo: true, fechaUltimaInteraccion: new Date(),
  }).catch(() => null);
}

/** Le pide a la PC la respuesta; si la PC no está, sale el mensaje de "te respondemos a la brevedad". */
async function responderConLeti(org, ctx, conv, pregunta) {
  const w = configEfectiva(org);
  const historial = (await ctx.db.waMensajes.list({ conversacionId: conv._id, estado: { $in: ['recibido', 'enviado'] } }, { sort: { createdAt: -1 }, limit: 8 }))
    .reverse().map((m) => ({ role: m.direccion === 'entrante' ? 'user' : 'assistant', content: m.texto.slice(0, 600) }));
  const respuesta = await ctx.db.waMensajes.create({ organizacionId: org._id, conversacionId: conv._id, direccion: 'saliente', autor: 'leti', texto: '', estado: 'pensando' });
  if (!(await nodo.enLinea())) {
    await sinPC(org, ctx, conv, respuesta, pregunta);
    return;
  }
  const t = await nodo.encolar({
    organizacionId: org._id,
    tipo: nodo.TIPO_WA_RESPONDER,
    entrada: { empresa: org.nombre, catalogo: String(org._id), datos: w.datos || '', mensajes: historial, pregunta: pregunta.slice(0, 1000) },
    ref: { conversacionId: String(conv._id), mensajeId: String(respuesta._id), pregunta: pregunta.slice(0, 300) },
  });
  await ctx.db.waMensajes.update(respuesta._id, { trabajoId: String(t._id) });
  // Si la PC no contesta a tiempo, el cliente no queda esperando.
  setTimeout(async () => {
    try {
      const m = await ctx.db.waMensajes.get(respuesta._id);
      if (m?.estado === 'pensando') await sinPC(org, ctx, await ctx.db.waConversaciones.get(conv._id), m, pregunta);
    } catch { /* se intenta en la próxima */ }
  }, ESPERA_PC).unref?.();
}

async function sinPC(org, ctx, conv, mensaje, pregunta) {
  const w = configEfectiva(org);
  await ctx.db.waMensajes.update(mensaje._id, { texto: w.fueraDeServicio, autor: 'sistema' });
  await salir(org, ctx, conv, mensaje._id, { forzarEnvio: true });
  await derivar(ctx, conv, pregunta, 'Leti no estaba disponible (la PC de IA no respondió).');
}

/** Marca la conversación para que la responda una persona y le deja una tarea al equipo. */
async function derivar(ctx, conv, pregunta, motivo) {
  await ctx.db.waConversaciones.update(conv._id, { pendiente: true });
  if (!ctx.usuario.id) return;
  const abiertas = await ctx.db.tareas.list({ estado: { $in: ['pendiente', 'en_progreso'] } }, { limit: 5000 }).catch(() => []);
  if (abiertas.some((x) => String(x.contactoId || '') === String(conv.contactoId || '') && /^Responder WhatsApp/.test(x.titulo))) return;
  await ctx.db.tareas.create({
    organizacionId: ctx.usuario.organizacionId, owner: ctx.usuario.id, creadaPor: ctx.usuario.id,
    contactoId: conv.contactoId || null, contactoNombre: conv.nombre || '',
    titulo: `Responder WhatsApp de ${conv.nombre || `+${conv.telefono}`}`.slice(0, 150),
    descripcion: `Consulta: "${pregunta.slice(0, 500)}"\n${motivo}`, fechaVencimiento: new Date(), prioridad: 'alta', estado: 'pendiente',
  }).catch(() => null);
}

// La PC devolvió la respuesta (JSON: { respuesta, derivar, motivo, fuentes }).
nodo.alResolver(nodo.TIPO_WA_RESPONDER, async (t, texto) => {
  const org = await db.plataforma.organizaciones.get(t.organizacionId);
  if (!org) return;
  const ctx = await ctxEmpresa(org);
  const m = await ctx.db.waMensajes.get(t.ref?.mensajeId);
  if (!m || m.estado !== 'pensando') return; // ya salió el mensaje de "no disponible"
  const conv = await ctx.db.waConversaciones.get(m.conversacionId);
  let r;
  try { r = JSON.parse(texto); } catch { r = { derivar: true, motivo: 'La respuesta de la PC no vino en el formato esperado.' }; }
  const w = configEfectiva(org);
  if (r.derivar || !String(r.respuesta || '').trim()) {
    await ctx.db.waMensajes.update(m._id, { texto: w.derivacion, autor: 'sistema' });
    await salir(org, ctx, conv, m._id, { forzarEnvio: true });
    await derivar(ctx, conv, t.ref?.pregunta || '', r.motivo || 'La respuesta no estaba en el catálogo.');
    return;
  }
  await ctx.db.waMensajes.update(m._id, { texto: String(r.respuesta).slice(0, 4000), fuentes: (r.fuentes || []).slice(0, 8).map(String) });
  await salir(org, ctx, conv, m._id);
});
nodo.alFallar(nodo.TIPO_WA_RESPONDER, async (t, error) => {
  const org = await db.plataforma.organizaciones.get(t.organizacionId);
  if (!org) return;
  const ctx = await ctxEmpresa(org);
  const m = await ctx.db.waMensajes.get(t.ref?.mensajeId);
  if (m?.estado === 'pensando') await sinPC(org, ctx, await ctx.db.waConversaciones.get(m.conversacionId), m, t.ref?.pregunta || '');
  void error;
});

// ---------- Salida de mensajes ----------

/**
 * Decide qué hacer con una respuesta lista: en modo borrador queda para aprobar (salvo los avisos
 * automáticos, forzarEnvio); si no, se envía.
 */
async function salir(org, ctx, conv, mensajeId, { forzarEnvio = false } = {}) {
  const w = configEfectiva(org);
  if (w.modo === 'borrador' && !forzarEnvio) {
    await ctx.db.waMensajes.update(mensajeId, { estado: 'borrador' });
    await ctx.db.waConversaciones.update(conv._id, { pendiente: true });
    return;
  }
  await enviar(org, ctx, conv, mensajeId, 'leti');
}

async function enviar(org, ctx, conv, mensajeId, quien) {
  const w = configEfectiva(org);
  const m = await ctx.db.waMensajes.get(mensajeId);
  if (!m?.texto) throw badRequest('El mensaje está vacío.');
  const ahora = new Date();
  if (!estaConectado(w)) {
    // Modo prueba: queda registrado como enviado, pero no sale por WhatsApp.
    await ctx.db.waMensajes.update(m._id, { estado: 'enviado', enviadoPor: 'prueba' });
  } else if (conv.ultimaEntrante && ahora - new Date(conv.ultimaEntrante) > VENTANA) {
    await ctx.db.waMensajes.update(m._id, { estado: 'error', error: 'Pasaron más de 24 h desde el último mensaje del cliente: WhatsApp no deja responder libremente.' });
    return;
  } else if (w.proveedor === 'oficial') {
    try {
      const r = await fetch(`${GRAPH}/${w.phoneNumberId}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${descifrar(w.tokenCifrado)}` },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: conv.telefono, type: 'text', text: { body: m.texto, preview_url: false } }),
        signal: AbortSignal.timeout(20e3),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.error?.message || `WhatsApp respondió ${r.status}`);
      await ctx.db.waMensajes.update(m._id, { estado: 'enviado', waId: j?.messages?.[0]?.id || '', enviadoPor: quien, error: '' });
    } catch (e) {
      await ctx.db.waMensajes.update(m._id, { estado: 'error', error: e.message.slice(0, 300) });
      return;
    }
  } else {
    // Conexión no oficial: la manda la PC (se habilita en la versión del trabajador que la incluya).
    await ctx.db.waMensajes.update(m._id, { estado: 'error', error: 'La conexión no oficial todavía no está instalada en la PC.' });
    return;
  }
  await ctx.db.waConversaciones.update(conv._id, { ultimaActividad: ahora });
}

// ---------- Pantalla de la empresa: conversaciones ----------

export async function listarConversaciones(ctx) {
  const convs = await ctx.db.waConversaciones.list({}, { sort: { ultimaActividad: -1 }, limit: 200 });
  return convs;
}

export async function obtenerConversacion(ctx, id) {
  const conv = await ctx.db.waConversaciones.get(id);
  if (!conv) throw noEncontrado('Conversación no encontrada.');
  const mensajes = await ctx.db.waMensajes.list({ conversacionId: conv._id }, { sort: { createdAt: 1 }, limit: 500 });
  if (conv.sinLeer) await ctx.db.waConversaciones.update(conv._id, { sinLeer: 0 });
  return { conversacion: { ...conv, sinLeer: 0 }, mensajes };
}

/** Alguien del equipo responde a mano (la conversación queda atendida por una persona). */
export async function responder(ctx, id, { texto } = {}) {
  const org = await ctx.organizacion();
  const conv = await ctx.db.waConversaciones.get(id);
  if (!conv) throw noEncontrado('Conversación no encontrada.');
  const t = String(texto || '').trim();
  if (!t) throw badRequest('Escribí la respuesta.');
  const m = await ctx.db.waMensajes.create({ organizacionId: org._id, conversacionId: conv._id, direccion: 'saliente', autor: 'persona', texto: t.slice(0, 4000), estado: 'pendiente' });
  await enviar(org, ctx, conv, m._id, ctx.usuario.nombre || 'equipo');
  await ctx.db.waConversaciones.update(conv._id, { pendiente: false });
  return obtenerConversacion(ctx, id);
}

/** Aprobar (con o sin cambios) o descartar un borrador de Leti. */
export async function resolverBorrador(ctx, convId, mensajeId, { accion, texto } = {}) {
  const org = await ctx.organizacion();
  const conv = await ctx.db.waConversaciones.get(convId);
  const m = await ctx.db.waMensajes.get(mensajeId);
  if (!conv || !m || String(m.conversacionId) !== String(conv._id)) throw noEncontrado('Mensaje no encontrado.');
  if (m.estado !== 'borrador') throw conflicto('Ese mensaje ya no es un borrador.');
  if (accion === 'descartar') await ctx.db.waMensajes.update(m._id, { estado: 'descartado' });
  else if (accion === 'enviar') {
    if (texto !== undefined && String(texto).trim()) await ctx.db.waMensajes.update(m._id, { texto: String(texto).trim().slice(0, 4000) });
    await enviar(org, ctx, conv, m._id, ctx.usuario.nombre || 'equipo');
  } else throw badRequest('Acción inválida.');
  const quedan = await ctx.db.waMensajes.count({ conversacionId: conv._id, estado: 'borrador' });
  if (!quedan) await ctx.db.waConversaciones.update(conv._id, { pendiente: false });
  return obtenerConversacion(ctx, convId);
}

/** Quién atiende: Leti o una persona del equipo. */
export async function cambiarModo(ctx, id, { modo } = {}) {
  if (!['leti', 'persona'].includes(modo)) throw badRequest('Modo inválido.');
  const conv = await ctx.db.waConversaciones.get(id);
  if (!conv) throw noEncontrado('Conversación no encontrada.');
  await ctx.db.waConversaciones.update(id, { modo, ...(modo === 'leti' ? { pendiente: false } : {}) });
  return obtenerConversacion(ctx, id);
}

/** Probar a Leti desde la pantalla, como si escribiera un cliente (no sale nada por WhatsApp). */
export async function probar(ctx, { texto } = {}) {
  const org = await ctx.organizacion();
  if (!configEfectiva(org).activo) throw conflicto('Activá WhatsApp para probar a Leti.');
  const conv = await recibir(org, { telefono: '5490000000000', nombre: 'Prueba', texto });
  return obtenerConversacion(ctx, conv._id);
}

// ---------- Webhook oficial (Meta) ----------

export async function verificarWebhook(orgId, q = {}) {
  const org = await db.plataforma.organizaciones.get(orgId).catch(() => null);
  const w = configEfectiva(org);
  if (!org || q['hub.mode'] !== 'subscribe' || !w.verifyToken || q['hub.verify_token'] !== w.verifyToken) return null;
  return String(q['hub.challenge'] || '');
}

export async function webhook(orgId, rawBody, firma) {
  const org = await db.plataforma.organizaciones.get(orgId).catch(() => null);
  if (!org) return { ok: false, status: 404 };
  const w = configEfectiva(org);
  const secreto = descifrar(w.appSecretCifrado);
  if (!secreto) return { ok: false, status: 403 }; // sin el App Secret no se puede verificar que venga de Meta
  const esperada = `sha256=${crypto.createHmac('sha256', secreto).update(rawBody || '').digest('hex')}`;
  const a = Buffer.from(String(firma || ''));
  const b = Buffer.from(esperada);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, status: 403 };
  let cuerpo;
  try { cuerpo = JSON.parse(rawBody.toString('utf8')); } catch { return { ok: false, status: 400 }; }
  const entrantes = [];
  for (const e of cuerpo.entry || []) {
    for (const c of e.changes || []) {
      const v = c.value || {};
      const nombres = new Map((v.contacts || []).map((x) => [x.wa_id, x.profile?.name || '']));
      for (const msg of v.messages || []) {
        const texto = msg.type === 'text' ? msg.text?.body : msg.type === 'button' ? msg.button?.text : msg.type === 'interactive' ? (msg.interactive?.button_reply?.title || msg.interactive?.list_reply?.title) : null;
        entrantes.push({ telefono: msg.from, nombre: nombres.get(msg.from) || '', texto: texto || '(El cliente mandó un archivo, audio o imagen: revisalo en WhatsApp.)', waId: msg.id, soloRegistrar: !texto });
      }
    }
  }
  for (const x of entrantes) {
    if (x.soloRegistrar) {
      // Audios, fotos o archivos: Leti no los entiende; queda para una persona.
      const ctx = await ctxEmpresa(org);
      const conv = await recibir({ ...org, whatsapp: { ...w, activo: false } }, x);
      if (conv) await derivar(ctx, conv, x.texto, 'El cliente mandó algo que no es texto.');
    } else {
      await recibir(org, x).catch((e) => console.error('WhatsApp:', e.message));
    }
  }
  return { ok: true, status: 200 };
}

// ---------- Catálogo (los archivos quedan en la PC) ----------

export const listarCatalogo = (ctx) => ctx.db.catalogo.list({}, { sort: { nombre: 1 }, limit: 500 });

export async function subirArchivo(ctx, { nombre, contenido } = {}) {
  const org = await ctx.organizacion();
  const n = String(nombre || '').trim().replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120);
  const ext = n.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] || '';
  if (!n || !EXTENSIONES.includes(ext)) throw badRequest(`Formato no admitido. Se aceptan: ${EXTENSIONES.join(', ')}.`);
  const b64 = String(contenido || '').replace(/^data:[^,]*,/, '');
  if (!/^[A-Za-z0-9+/=\s]+$/.test(b64)) throw badRequest('El archivo no es válido.');
  const tamano = Buffer.from(b64, 'base64').length;
  if (!tamano || tamano > MAX_ARCHIVO) throw badRequest('El archivo está vacío o pasa los 10 MB.');
  if (!(await nodo.nodoDisponible())) throw conflicto('La PC de IA no está configurada: el catálogo se guarda en ella.');
  const previo = await ctx.db.catalogo.findOne({ nombre: n });
  const a = previo ? await ctx.db.catalogo.update(previo._id, { estado: 'subiendo', tamano, detalle: '' }) : await ctx.db.catalogo.create({ organizacionId: org._id, nombre: n, tamano, estado: 'subiendo' });
  const t = await nodo.encolar({ organizacionId: org._id, tipo: nodo.TIPO_CATALOGO, entrada: { accion: 'guardar', catalogo: String(org._id), nombre: n, contenido: b64 }, ref: { archivoId: String(a._id) } });
  return ctx.db.catalogo.update(a._id, { trabajoId: String(t._id) });
}

export async function borrarArchivo(ctx, id) {
  const org = await ctx.organizacion();
  const a = await ctx.db.catalogo.get(id);
  if (!a) throw noEncontrado('Archivo no encontrado.');
  if (await nodo.nodoDisponible()) {
    await ctx.db.catalogo.update(a._id, { estado: 'borrando' });
    await nodo.encolar({ organizacionId: org._id, tipo: nodo.TIPO_CATALOGO, entrada: { accion: 'borrar', catalogo: String(org._id), nombre: a.nombre }, ref: { archivoId: String(a._id), borrar: true } });
  } else {
    await ctx.db.catalogo.remove(a._id);
  }
  return { ok: true };
}

nodo.alResolver(nodo.TIPO_CATALOGO, async (t, texto) => {
  const repos = db.org(String(t.organizacionId));
  if (t.ref?.borrar) { await repos.catalogo.remove(t.ref.archivoId).catch(() => null); return; }
  await repos.catalogo.update(t.ref?.archivoId, { estado: 'guardado', detalle: String(texto).slice(0, 200) }).catch(() => null);
});
nodo.alFallar(nodo.TIPO_CATALOGO, async (t, error) => {
  const repos = db.org(String(t.organizacionId));
  await repos.catalogo.update(t.ref?.archivoId, { estado: 'error', detalle: String(error).slice(0, 200) }).catch(() => null);
});
