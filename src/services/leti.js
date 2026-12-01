// Leti: la asistente personal del consultor. Es un agente de la plataforma (no de un cliente):
// los mensajes se guardan acá y los responde la PC de IA, que queda escuchando todo el tiempo.
import { db } from '../store/index.js';
import { badRequest, noEncontrado, texto as validarTexto } from '../utils/errores.js';
import * as nodo from './nodoIA.js';
import * as musica from './musica.js';

const MAX_HISTORIAL = 16;          // mensajes anteriores que se le mandan a la PC como contexto
const MAX_CARACTERES_MENSAJE = 2000;
const MAX_CARACTERES_CONTEXTO = 12000;
const MAX_TOKENS_RESPUESTA = 700;
const MAX_INSTRUCCIONES = 2000;

const fechaLarga = (d) => new Intl.DateTimeFormat('es-AR', { dateStyle: 'full', timeStyle: 'short', timeZone: 'America/Argentina/Buenos_Aires' }).format(d);

/** Personalidad de Leti. Las indicaciones del consultor se suman al final. */
export function instruccionesSistema(usuario, extra = '', ahora = new Date()) {
  const nombre = (usuario?.nombre || '').split(/\s+/)[0] || 'el consultor';
  return [
    `Sos Leti, la asistente personal de ${nombre}, consultor de Revoluxia (soluciones tecnológicas).`,
    'Respondés en español rioplatense (voseo), con calidez y sin vueltas: párrafos cortos y listas solo cuando ayudan.',
    'Si no sabés algo o no estás segura, lo decís claramente en lugar de inventar. No inventes cifras, fechas ni citas.',
    'Para cuentas importantes, mostrá el cálculo paso a paso para que se pueda revisar.',
    'Por ahora solo tenés esta conversación: NO tenés acceso a la agenda, el calendario, el correo, internet ni los datos de LeadFlow (clientes, tareas, ventas), y no controlás la PC ni la música desde la charla: si te hablan de música, no digas que la pusiste ni que hiciste nada; sugerí pedirla empezando con "poné" y el nombre del artista. Si te piden algo de eso, decí que todavía no podés verlo y ofrecé ayudar con lo que te cuenten en el chat. Nunca inventes datos de la agenda ni de los clientes, y nunca digas que hiciste algo que no podés hacer.',
    `Hoy es ${fechaLarga(ahora)} (hora de Argentina).`,
    extra ? `Indicaciones de ${nombre}:\n${extra}` : '',
  ].filter(Boolean).join('\n');
}

async function propia(usuario, id) {
  const c = await db.plataforma.letiConversaciones.get(id);
  if (!c || String(c.usuarioId) !== String(usuario.id)) throw noEncontrado('Conversación no encontrada.');
  return c;
}

/** Si la PC no pudo responder, el mensaje de Leti queda con el error (para reintentar). */
async function mensajeFallido(trabajo, error) {
  const id = trabajo.ref?.mensajeId;
  if (!id) return;
  const m = await db.plataforma.letiMensajes.get(id);
  if (m && m.estado === 'pendiente') await db.plataforma.letiMensajes.update(id, { estado: 'error', error: String(error).slice(0, 300) });
}

nodo.alResolver(nodo.TIPO_LETI, async (trabajo, respuesta) => {
  const id = trabajo.ref?.mensajeId;
  if (!id) return;
  const m = await db.plataforma.letiMensajes.get(id);
  if (!m || m.estado !== 'pendiente') return;
  const segundos = trabajo.createdAt ? Math.round((Date.now() - new Date(trabajo.createdAt)) / 1000) : null;
  await db.plataforma.letiMensajes.update(id, { estado: 'listo', texto: respuesta, segundos });
  await db.plataforma.letiConversaciones.update(m.conversacionId, { ultimaActividad: new Date() });
});
nodo.alFallar(nodo.TIPO_LETI, mensajeFallido);

// Acciones en la PC (música): la respuesta es el texto que devuelve la PC ("Listo, está sonando…").
nodo.alResolver(nodo.TIPO_ACCION_PC, async (trabajo, respuesta) => {
  const id = trabajo.ref?.mensajeId;
  if (!id) return;
  const m = await db.plataforma.letiMensajes.get(id);
  if (m && m.estado === 'pendiente') await db.plataforma.letiMensajes.update(id, { estado: 'listo', texto: respuesta });
});
nodo.alFallar(nodo.TIPO_ACCION_PC, mensajeFallido);

/** Pedido de música: se resuelve por código y lo ejecuta la PC. Devuelve true si el mensaje era eso. */
async function atenderAccion(c, pedido) {
  let preparado;
  try { preparado = await musica.prepararAccion(pedido); } catch (e) { preparado = { respuesta: e.message }; }
  if (preparado.respuesta) {
    await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: preparado.respuesta, estado: 'listo', accion: pedido.accion });
    return;
  }
  const m = await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: '', estado: 'pendiente', accion: pedido.accion });
  const trabajo = await nodo.encolar({ tipo: nodo.TIPO_ACCION_PC, entrada: preparado.entrada, ref: { mensajeId: String(m._id), conversacionId: String(c._id) } });
  await db.plataforma.letiMensajes.update(m._id, { trabajoId: String(trabajo._id) });
}

export async function estado(usuario) {
  const n = await nodo.obtenerNodo();
  const conversaciones = await db.plataforma.letiConversaciones.list({ usuarioId: usuario.id }, { sort: { ultimaActividad: -1 }, limit: 50 });
  return {
    leti: nodo.estadoLeti(n),
    modelo: n?.info?.modelo || '',
    instrucciones: n?.leti?.instrucciones || '',
    conversaciones: conversaciones.map((c) => ({ _id: c._id, titulo: c.titulo, ultimaActividad: c.ultimaActividad })),
  };
}

export async function conversacion(usuario, id) {
  const c = await propia(usuario, id);
  const mensajes = await db.plataforma.letiMensajes.list({ conversacionId: c._id }, { sort: { createdAt: 1 }, limit: 400 });
  // Un mensaje que quedó esperando con su trabajo ya terminado en error se marca como fallido.
  for (const m of mensajes.filter((x) => x.estado === 'pendiente' && x.trabajoId)) {
    const t = await db.plataforma.trabajosIA.get(m.trabajoId);
    if (!t || t.estado === 'error') {
      const error = t?.error || 'La PC no respondió.';
      await db.plataforma.letiMensajes.update(m._id, { estado: 'error', error });
      Object.assign(m, { estado: 'error', error });
    }
  }
  return { conversacion: c, mensajes };
}

/** Historial que viaja a la PC: los últimos mensajes respondidos, recortados para no pasarse de contexto. */
function historial(mensajes) {
  const utiles = mensajes.filter((m) => m.estado === 'listo' && m.texto).slice(-MAX_HISTORIAL)
    .map((m) => ({ role: m.rol === 'leti' ? 'assistant' : 'user', content: m.texto.slice(0, MAX_CARACTERES_MENSAJE) }));
  let total = utiles.reduce((s, m) => s + m.content.length, 0);
  while (utiles.length > 1 && total > MAX_CARACTERES_CONTEXTO) total -= utiles.shift().content.length;
  while (utiles.length && utiles[0].role !== 'user') utiles.shift(); // la charla empieza siempre por el usuario
  return utiles;
}

async function nodoConfigurado() {
  const n = await nodo.obtenerNodo();
  if (!n?.claveHash) throw badRequest('Leti necesita la PC de IA: configurala en Plataforma → Agente IA.');
  return n;
}

async function pedirRespuesta(usuario, c, mensajes) {
  const n = await nodoConfigurado();
  const respuesta = await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: '', estado: 'pendiente' });
  const trabajo = await nodo.encolar({
    tipo: nodo.TIPO_LETI,
    entrada: { sistema: instruccionesSistema(usuario, n.leti?.instrucciones || ''), mensajes: historial(mensajes), maxTokens: MAX_TOKENS_RESPUESTA },
    ref: { mensajeId: String(respuesta._id), conversacionId: String(c._id) },
  });
  return db.plataforma.letiMensajes.update(respuesta._id, { trabajoId: String(trabajo._id) });
}

export async function enviar(usuario, body = {}) {
  const contenido = validarTexto(body.texto, 'El mensaje', { max: MAX_CARACTERES_MENSAJE });
  await nodoConfigurado(); // antes de guardar nada
  let c;
  if (body.conversacionId) c = await propia(usuario, body.conversacionId);
  else {
    const titulo = contenido.replace(/\s+/g, ' ').slice(0, 60) + (contenido.length > 60 ? '…' : '');
    c = await db.plataforma.letiConversaciones.create({ usuarioId: usuario.id, titulo, ultimaActividad: new Date() });
  }
  const anteriores = await db.plataforma.letiMensajes.list({ conversacionId: c._id }, { sort: { createdAt: 1 }, limit: 400 });
  if (anteriores.some((m) => m.estado === 'pendiente')) throw badRequest('Leti todavía está respondiendo el mensaje anterior.');
  const propio = await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'usuario', texto: contenido, estado: 'listo' });
  const pedido = musica.interpretar(contenido);
  if (pedido) await atenderAccion(c, pedido);
  else if (musica.pareceMusica(contenido)) await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: musica.AYUDA_MUSICA, estado: 'listo', accion: 'ayuda' });
  else await pedirRespuesta(usuario, c, [...anteriores, propio]);
  await db.plataforma.letiConversaciones.update(c._id, { ultimaActividad: new Date() });
  return conversacion(usuario, c._id);
}

/** Vuelve a pedir la última respuesta que falló. */
export async function reintentar(usuario, id) {
  const c = await propia(usuario, id);
  const mensajes = await db.plataforma.letiMensajes.list({ conversacionId: c._id }, { sort: { createdAt: 1 }, limit: 400 });
  const ultimo = mensajes[mensajes.length - 1];
  if (!ultimo || ultimo.rol !== 'leti' || ultimo.estado !== 'error') throw badRequest('No hay una respuesta fallida para reintentar.');
  await db.plataforma.letiMensajes.remove(ultimo._id);
  const pedido = ultimo.accion ? musica.interpretar(mensajes.at(-2)?.texto || '') : null;
  if (pedido) await atenderAccion(c, pedido);
  else await pedirRespuesta(usuario, c, mensajes.slice(0, -1));
  return conversacion(usuario, c._id);
}

export async function borrar(usuario, id) {
  const c = await propia(usuario, id);
  const mensajes = await db.plataforma.letiMensajes.list({ conversacionId: c._id }, { limit: 1000 });
  for (const m of mensajes) await db.plataforma.letiMensajes.remove(m._id);
  await db.plataforma.letiConversaciones.remove(c._id);
  return { ok: true };
}

export async function configurar(body = {}) {
  const n = await nodo.obtenerNodo();
  if (!n) throw badRequest('Primero configurá la PC de IA en Plataforma → Agente IA.');
  const instrucciones = validarTexto(body.instrucciones ?? '', 'Las indicaciones', { max: MAX_INSTRUCCIONES, requerido: false });
  await db.plataforma.nodosIA.update(n._id, { leti: { ...(n.leti || {}), instrucciones } });
  return { instrucciones };
}
