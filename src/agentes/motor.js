// Motor del ARM: corre los agentes, filtra lo ya propuesto, guarda las acciones en la bandeja
// y ejecuta solas las que la organización dejó en "automática" (nunca las externas).
import { db } from '../store/index.js';
import { armEfectivo, TIPOS_ACCION } from './config.js';
import * as seguimiento from './seguimiento.js';
import * as fidelizacion from './fidelizacion.js';
import * as tareas from '../services/tareas.js';
import * as actividades from '../services/actividades.js';
import { badRequest, conflicto } from '../utils/errores.js';
import * as nodoIA from '../services/nodoIA.js';

const DIA = 864e5;
const AGENTES_ACTIVOS = [seguimiento, fidelizacion];

const evento = (quien, que) => ({ fecha: new Date(), quien, que });

/** Corre los agentes de la organización del contexto. Devuelve cuántas acciones nuevas hubo. */
export async function correr(ctx, { ahora = new Date() } = {}) {
  const org = await ctx.organizacion();
  const arm = armEfectivo(org);
  if (!arm.activo) return { activo: false, nuevas: 0, automaticas: 0 };

  let propuestas = [];
  for (const agente of AGENTES_ACTIVOS) propuestas.push(...await agente.proponer(ctx, org, arm, ahora));

  // Lo que ya está en la bandeja, o se resolvió hace poco, no se vuelve a proponer.
  const silencio = new Date(ahora.getTime() - arm.reglas.diasSilencio * DIA);
  const recientes = await ctx.db.acciones.list({ $or: [{ estado: 'pendiente' }, { createdAt: { $gte: silencio } }] }, { limit: 20000 });
  const vistas = new Set(recientes.map((a) => a.clave));
  propuestas = propuestas.filter((p) => !vistas.has(p.clave)).sort((a, b) => b.prioridad - a.prioridad).slice(0, arm.reglas.maxPorCorrida);

  let automaticas = 0;
  // Si la PC de IA está configurada (y la organización no apagó la IA), la redacción va a su cola.
  const usarNodo = org.llmActivo !== false && await nodoIA.nodoDisponible();
  for (const p0 of propuestas) {
    const { propuesta: p, pedidoIA } = await seguimiento.prepararMensaje(ctx, org, p0, { usarNodo });
    const accion = await ctx.db.acciones.create({ ...p, estado: 'pendiente', eventos: [evento(`agente:${p.agente}`, 'propuso')] });
    if (pedidoIA) await nodoIA.encolar({ organizacionId: org._id, tipo: 'redactar_mensaje', entrada: pedidoIA, ref: { accionId: String(accion._id) } });
    if (arm.autonomia[p.tipo] === 'automatica' && !TIPOS_ACCION[p.tipo].externa) {
      await ejecutar(ctx, accion, { automatica: true });
      automaticas += 1;
    }
  }
  await db.plataforma.organizaciones.update(org._id, { arm: { ...(org.arm || {}), ultimaCorrida: ahora } });
  return { activo: true, nuevas: propuestas.length, automaticas };
}

// Cuando la PC de IA devuelve un mensaje redactado, reemplaza el texto de la plantilla,
// salvo que alguien ya lo haya aprobado, descartado o empezado a editar.
nodoIA.alResolver('redactar_mensaje', async (trabajo, texto) => {
  const a = await db._negocio.acciones.get(trabajo.ref?.accionId);
  if (!a || String(a.organizacionId) !== String(trabajo.organizacionId) || a.estado !== 'pendiente') return;
  const { esperandoIA, ...propuesta } = a.propuesta || {};
  await db._negocio.acciones.update(a._id, {
    propuesta: { ...propuesta, mensaje: texto, redactadoConIA: true },
    eventos: [...(a.eventos || []), evento('PC de IA', 'redactó el mensaje')],
  });
});

/** Aplica la acción. edicion: cambios que hizo la persona antes de aprobar (texto del mensaje, fecha, título...). */
export async function ejecutar(ctx, accion, { edicion = null, automatica = false } = {}) {
  if (accion.estado !== 'pendiente') throw conflicto('Esa acción ya se resolvió.');
  const p = { ...accion.propuesta, ...(edicion || {}) };
  const quien = automatica ? 'automática' : ctx.usuario.nombre || ctx.usuario.id;
  let resultado;
  try {
    if (accion.tipo === 'crear_tarea') {
      const t = await tareas.crear(ctx, { titulo: p.titulo, descripcion: p.descripcion, contactoId: p.contactoId, oportunidadId: p.oportunidadId, owner: p.owner, fechaVencimiento: p.fechaVencimiento, prioridad: p.prioridad });
      resultado = { tareaId: String(t._id) };
    } else if (accion.tipo === 'reprogramar_tarea') {
      await tareas.actualizar(ctx, p.tareaId, { fechaVencimiento: p.fechaVencimiento });
      resultado = { tareaId: p.tareaId, fechaVencimiento: p.fechaVencimiento };
    } else if (accion.tipo === 'enviar_mensaje') {
      // En esta fase el mensaje lo manda la persona (WhatsApp o email abiertos con el texto listo).
      // Al aprobar queda registrado como actividad del contacto.
      if (!String(p.mensaje || '').trim()) throw badRequest('El mensaje está vacío.');
      const a = await actividades.registrar(ctx, { contactoId: p.contactoId, tipo: p.canal === 'email' ? 'email' : 'whatsapp', asunto: (p.asunto || 'Mensaje de seguimiento').slice(0, 150), descripcion: String(p.mensaje).slice(0, 3000) });
      resultado = { actividadId: String(a._id) };
    } else {
      throw badRequest('Tipo de acción desconocido.');
    }
  } catch (e) {
    // Si el dato cambió mientras tanto (se borró la tarea, se archivó el contacto), queda registrado el error.
    if (e.status && e.status < 500 && e.status !== 409) {
      await ctx.db.acciones.update(accion._id, { estado: 'error', resultado: { error: e.message }, resueltaPor: quien, resueltaEn: new Date(), eventos: [...(accion.eventos || []), evento(quien, `error: ${e.message}`)] });
    }
    throw e;
  }
  const editada = Boolean(edicion && Object.keys(edicion).some((k) => JSON.stringify(edicion[k]) !== JSON.stringify(accion.propuesta?.[k])));
  await ctx.db.acciones.update(accion._id, {
    estado: 'ejecutada', automatica, editada, resultado, propuesta: p, resueltaPor: quien, resueltaEn: new Date(),
    eventos: [...(accion.eventos || []), evento(quien, automatica ? 'ejecutó automáticamente' : editada ? 'editó y aprobó' : 'aprobó')],
  });
  return ctx.db.acciones.get(accion._id);
}
