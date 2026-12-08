// Pedidos que no coinciden con las frases conocidas: el modelo solo dice QUÉ acción es (en un formato fijo)
// y el código la ejecuta, casi siempre con tu OK. Así Leti no "dice que hizo" algo que no hizo.
import { db } from '../store/index.js';
import * as letiCRM from './letiCRM.js';
import * as letiFinanzas from './letiFinanzas.js';
import * as letiPC from './letiPC.js';
import * as letiPlan from './letiPlan.js';
import * as consejos from './finanzasConsejos.js';

const sinAcentos = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const plata = (n) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(n || 0);

export const ACCIONES = ['agendar', 'tarea_cliente', 'cargar_plan', 'gasto', 'ingreso', 'estado_pc', 'finanzas', 'conversar'];
export const ESQUEMA = {
  type: 'object',
  properties: {
    accion: { type: 'string', enum: ACCIONES },
    que: { type: 'string' },       // qué hay que hacer o en qué se gastó (con las palabras del pedido)
    cuando: { type: 'string' },    // el día y la hora tal como los dijo ("el jueves a las 10"), sin calcular
    cliente: { type: 'string' },
    monto: { type: 'number' },
  },
  required: ['accion'],
};

export function instrucciones() {
  return `Sos el clasificador de pedidos de Leti, la asistente de Paulo. Leé el último mensaje y elegí UNA acción:
- agendar: recordarle algo a Paulo o anotar en SU agenda una tarea, llamada, reunión o pago (ej.: "acordate de llamar al contador el jueves a las 10", "tengo que pagar la luz el 15").
- tarea_cliente: crear una tarea dentro de un CLIENTE del CRM (ej.: "creá en La Granja la tarea de mandar la lista de precios").
- cargar_plan: cargar un plan de trabajo, de un documento o de la charla, en un cliente (ej.: "con el PDF cargá el plan en Dieguito Beccari").
- gasto: Paulo cuenta que gastó o pagó plata (ej.: "se me fueron 20 lucas en la verdulería").
- ingreso: Paulo cuenta que cobró o le entró plata.
- estado_pc: pregunta cómo está la PC (memoria, procesador, disco, temperatura).
- finanzas: pide consejos o un análisis de sus finanzas, deudas o tarjetas.
- conversar: cualquier otra cosa (preguntas, explicaciones, ideas, resúmenes). Si dudás, elegí conversar.
Completá solo los campos que el mensaje dice: "que" con sus palabras, "cuando" tal como lo dijo (no calcules fechas), "cliente" si nombra uno, "monto" en pesos. No inventes nada.`;
}

/** ¿Tiene pinta de pedido de acción? (si no, va directo a la charla, sin pasar por el clasificador) */
export function pareceAccion(texto) {
  const t = sinAcentos(texto).replace(/^(?:(?:lett?[iyí]|hola|che|dale|bueno|porfa|por\s+favor|buen(?:os|as)?\s+(?:dias|tardes|noches))[\s,.:!]+)+/, '').trim();
  if (t.length > 300 || t.split(/\s+/).length < 3) return false;
  return /^(?:(?:me\s+)?(?:podes|podrias|necesito\s+que|quiero\s+que)\s+)?(?:carga|cargame|crea|creame|genera|generame|arma|armame|agenda|agendame|anota|anotame|recorda|recordame|acordate|avisame|pone|poneme|pasa|pasame|suma|sumame|registra|agrega|agregame|mete|programa|organiza|hace|haceme)\b/.test(t)
    || /\b(?:tengo\s+que|no\s+me\s+(?:dejes|olvide)|se\s+me\s+fueron|me\s+gaste|gaste|pague|cobre|me\s+pagaron|me\s+entraron)\b/.test(t)
    || /\b(?:en\s+(?:el\s+)?cliente|en\s+la\s+agenda|al\s+crm|en\s+el\s+crm)\b/.test(t);
}

/** Valida lo que devolvió el modelo; null si no sirve. */
export function validar(json) {
  let r;
  try { r = typeof json === 'string' ? JSON.parse(json) : json; } catch { return null; }
  if (!r || !ACCIONES.includes(r.accion)) return null;
  const txt = (v) => (typeof v === 'string' ? v.trim().slice(0, 200) : '');
  return { accion: r.accion, que: txt(r.que), cuando: txt(r.cuando), cliente: txt(r.cliente), monto: Number.isFinite(r.monto) && r.monto > 0 ? r.monto : null };
}

/**
 * Ejecuta o propone la acción. Devuelve { texto } (respuesta de Leti), { pendiente: true } (sigue en la PC)
 * o null (era conversación: responde el modelo).
 */
export async function atender(usuario, c, p, textoOriginal) {
  const guardarPendiente = (datos) => db.plataforma.letiConversaciones.update(c._id, { pendienteAccion: { ...datos, cuando: new Date() } });
  switch (p.accion) {
    case 'agendar': {
      const f = letiCRM.leerFecha(p.cuando || textoOriginal);
      const titulo = (p.que || '').replace(/^(?:que\s+)/i, '');
      if (titulo.length < 3) return null;
      const t = titulo.charAt(0).toUpperCase() + titulo.slice(1);
      await guardarPendiente({ accion: 'agendar', titulo: t, fecha: f?.fecha || null, conHora: f?.conHora || false });
      return { texto: `¿Agendo **"${t}"**${f ? ` para ${letiCRM.cuandoTexto(f.fecha, f.conHora)}` : ' (sin fecha)'}? Respondé **"sí"** o **"no"**.` };
    }
    case 'tarea_cliente': {
      const org = await letiCRM.clienteDeLaCharla(`${p.cliente} ${textoOriginal}`);
      if (!org || (p.que || '').length < 3) return null;
      const f = letiCRM.leerFecha(p.cuando || textoOriginal);
      const t = p.que.charAt(0).toUpperCase() + p.que.slice(1);
      await guardarPendiente({ accion: 'tarea_cliente', organizacionId: String(org._id), cliente: org.nombre, titulo: t, fecha: f?.fecha || null });
      return { texto: `¿Creo en **${org.nombre}** la tarea **"${t}"**${f ? ` para ${letiCRM.cuandoTexto(f.fecha, false)}` : ''}? Respondé **"sí"** o **"no"**.` };
    }
    case 'cargar_plan':
      return letiPlan.iniciar(usuario, c, { cliente: p.cliente });
    case 'gasto': case 'ingreso': {
      if (!p.monto || (p.que || '').length < 2) return null;
      const concepto = p.que.charAt(0).toUpperCase() + p.que.slice(1);
      await guardarPendiente({ accion: p.accion, monto: p.monto, concepto });
      return { texto: `¿Anoto ${p.accion === 'gasto' ? 'un gasto' : 'un ingreso'} de **${plata(p.monto)}** (${concepto}) en Finanzas? Respondé **"sí"** o **"no"**.` };
    }
    case 'estado_pc': {
      const m = await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: '', estado: 'pendiente', accion: 'pc' });
      const r = await letiPC.atender(usuario, c, m._id, { tipo: 'accion', accion: 'estado' });
      await db.plataforma.letiMensajes.update(m._id, { texto: r.texto, estado: r.estado, pcTareaId: r.pcTareaId || '', accion: r.accion || 'pc' });
      return { pendiente: true };
    }
    case 'finanzas':
      return { texto: await consejos.recomendar(usuario) };
    default:
      return null;
  }
}

const SI = /^(?:si|sip|dale|ok|okey|confirmo|confirmado|de\s+una|hacelo|cargalo|cargala|agendalo|anotalo|crealo|crealas|guardalo|si\s*,?\s*(?:dale|confirmo|hacelo|cargalo))$/;
const NO = /^(?:no|cancela|cancelalo|dejalo|olvidalo|mejor\s+no)$/;

/** Respuesta a algo que esperaba tu OK. Devuelve el texto de Leti, o null si el mensaje es otra cosa. */
export async function responderPendiente(usuario, c, contenido) {
  const p = c?.pendienteAccion;
  if (!p) return null;
  await db.plataforma.letiConversaciones.update(c._id, { pendienteAccion: null });
  if (Date.now() - new Date(p.cuando) > 30 * 60e3) return null;
  const t = sinAcentos(String(contenido).trim().replace(/^(?:lett?[iyí][\s,:]+)/i, '')).replace(/[¿?¡!.]+/g, '').trim();
  if (NO.test(t)) return 'Listo, no hice nada.';
  if (!SI.test(t)) return null;
  switch (p.accion) {
    case 'agendar':
      return letiCRM.atender(usuario, c, { tipo: 'agendar', titulo: p.titulo, fecha: p.fecha ? new Date(p.fecha) : null, conHora: p.conHora, esTarea: !p.conHora });
    case 'tarea_cliente':
      await db.org(p.organizacionId).tareas.create({ organizacionId: p.organizacionId, owner: usuario.id, creadaPor: usuario.id, titulo: p.titulo.slice(0, 150), descripcion: 'Creada por Leti.', fechaVencimiento: p.fecha ? new Date(p.fecha) : null, prioridad: 'media', estado: 'pendiente', contactoId: null, contactoNombre: '', oportunidadId: null, dependeDe: [] });
      return `Listo: creé la tarea "${p.titulo}" en ${p.cliente}. La ves en ${p.cliente} → Tareas.`;
    case 'gasto': case 'ingreso':
      return letiFinanzas.atender(usuario, { tipo: p.accion, monto: p.monto, moneda: 'ARS', concepto: p.concepto });
    case 'plan':
      try { return await letiPlan.guardar(usuario, p); } catch (e) { return `No pude cargar el plan: ${e.message}`; }
    default:
      return null;
  }
}
