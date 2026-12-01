// ARM: bandeja de acciones de los agentes, aprobación humana, configuración y estadísticas.
// Solo el admin de la organización (y el consultor/superadmin dentro de ella) aprueban y configuran.
import { db } from '../store/index.js';
import { AGENTES, TIPOS_ACCION, NIVELES_AUTONOMIA, REGLAS, armEfectivo } from '../agentes/config.js';
import { llmDisponible } from '../agentes/llm.js';
import * as motor from '../agentes/motor.js';
import { ESTADOS_ACCION } from '../models/AccionAgente.js';
import { textoOpcional, fechaOpcional } from '../crm/comun.js';
import { badRequest, conflicto, noEncontrado } from '../utils/errores.js';

const HORAS_ENTRE_CORRIDAS = 6;
const DIA = 864e5;

async function obtener(ctx, id) {
  const a = await ctx.db.acciones.get(id);
  if (!a) throw noEncontrado('Acción no encontrada.');
  return a;
}

/** Corre los agentes si no lo hicieron en las últimas horas (sin cron: se dispara cuando alguien entra). */
export async function correrSiHaceFalta(ctx) {
  const arm = armEfectivo(await ctx.organizacion());
  if (!arm.activo) return null;
  if (arm.ultimaCorrida && Date.now() - new Date(arm.ultimaCorrida) < HORAS_ENTRE_CORRIDAS * 3600e3) return null;
  return motor.correr(ctx);
}

/** Bandeja. Si los agentes no corrieron en las últimas horas, corren antes de responder. */
export async function bandeja(ctx, { estado = 'pendiente', limite = 100 } = {}) {
  if (!ESTADOS_ACCION.includes(estado) && estado !== 'resueltas') throw badRequest('Estado inválido.');
  const corrida = estado === 'pendiente' ? await correrSiHaceFalta(ctx) : null;
  const filtro = estado === 'resueltas' ? { estado: { $ne: 'pendiente' } } : { estado };
  const orden = estado === 'pendiente' ? { prioridad: -1, createdAt: 1 } : { resueltaEn: -1 };
  const items = await ctx.db.acciones.list(filtro, { sort: orden, limit: Math.min(500, Number(limite) || 100) });
  return { items, corrida, total: await ctx.db.acciones.count(filtro) };
}

export const correr = (ctx) => motor.correr(ctx);

/** Ediciones permitidas por tipo de acción, validadas. */
function limpiarEdicion(tipo, e = {}) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) throw badRequest('Edición inválida.');
  const r = {};
  if (tipo === 'enviar_mensaje') {
    if (e.mensaje !== undefined) r.mensaje = textoOpcional(e.mensaje, 'El mensaje', 3000);
    if (e.asunto !== undefined) r.asunto = textoOpcional(e.asunto, 'El asunto', 150);
  } else if (tipo === 'crear_tarea') {
    if (e.titulo !== undefined) r.titulo = textoOpcional(e.titulo, 'El título', 150);
    if (e.descripcion !== undefined) r.descripcion = textoOpcional(e.descripcion, 'La descripción', 3000);
    if (e.fechaVencimiento !== undefined) r.fechaVencimiento = fechaOpcional(e.fechaVencimiento, 'La fecha')?.toISOString();
    if (e.owner !== undefined) r.owner = textoOpcional(e.owner, 'El responsable', 40);
  } else if (tipo === 'reprogramar_tarea') {
    if (e.fechaVencimiento !== undefined) r.fechaVencimiento = fechaOpcional(e.fechaVencimiento, 'La fecha')?.toISOString();
  }
  return r;
}

export async function aprobar(ctx, id, { edicion } = {}) {
  const a = await obtener(ctx, id);
  return motor.ejecutar(ctx, a, { edicion: edicion ? limpiarEdicion(a.tipo, edicion) : null });
}

export async function rechazar(ctx, id, { motivo } = {}) {
  const a = await obtener(ctx, id);
  if (a.estado !== 'pendiente') throw conflicto('Esa acción ya se resolvió.');
  const quien = ctx.usuario.nombre || ctx.usuario.id;
  await ctx.db.acciones.update(id, {
    estado: 'rechazada', motivoRechazo: textoOpcional(motivo, 'El motivo', 300), resueltaPor: quien, resueltaEn: new Date(),
    eventos: [...(a.eventos || []), { fecha: new Date(), quien, que: 'rechazó' }],
  });
  return obtener(ctx, id);
}

/** Lo que aprende el sistema: cuánto se aprueba, cuánto se edita y cuánto se rechaza por agente y tipo. */
export async function estadisticas(ctx, { dias = 90 } = {}) {
  const desde = new Date(Date.now() - dias * DIA);
  const resueltas = await ctx.db.acciones.list({ estado: { $ne: 'pendiente' }, resueltaEn: { $gte: desde } }, { limit: 50000 });
  const porTipo = {};
  for (const a of resueltas) {
    const k = `${a.agente}:${a.tipo}`;
    porTipo[k] ||= { agente: a.agente, tipo: a.tipo, ejecutadas: 0, automaticas: 0, editadas: 0, rechazadas: 0, errores: 0 };
    const t = porTipo[k];
    if (a.estado === 'ejecutada') { t.ejecutadas += 1; if (a.automatica) t.automaticas += 1; if (a.editada) t.editadas += 1; }
    if (a.estado === 'rechazada') t.rechazadas += 1;
    if (a.estado === 'error') t.errores += 1;
  }
  const filas = Object.values(porTipo).map((t) => {
    const decididas = t.ejecutadas - t.automaticas + t.rechazadas;
    return { ...t, tasaAprobacion: decididas ? (t.ejecutadas - t.automaticas) / decididas : null };
  });
  const motivos = resueltas.filter((a) => a.estado === 'rechazada' && a.motivoRechazo).slice(0, 10).map((a) => ({ titulo: a.titulo, motivo: a.motivoRechazo }));
  return { dias, filas, motivosRechazo: motivos, pendientes: await ctx.db.acciones.count({ estado: 'pendiente' }) };
}

export async function obtenerConfig(ctx) {
  const org = await ctx.organizacion();
  return {
    ...armEfectivo(org),
    agentes: AGENTES,
    tipos: TIPOS_ACCION,
    niveles: NIVELES_AUTONOMIA,
    definicionReglas: REGLAS,
    llm: llmDisponible(org),
  };
}

export async function actualizarConfig(ctx, body = {}) {
  const org = await ctx.organizacion();
  const actual = org.arm || {};
  const nuevo = { ...actual };
  if (body.activo !== undefined) {
    if (typeof body.activo !== 'boolean') throw badRequest('activo tiene que ser verdadero o falso.');
    nuevo.activo = body.activo;
  }
  if (body.autonomia !== undefined) {
    if (!body.autonomia || typeof body.autonomia !== 'object') throw badRequest('Autonomía inválida.');
    nuevo.autonomia = { ...(actual.autonomia || {}) };
    for (const [tipo, nivel] of Object.entries(body.autonomia)) {
      if (!TIPOS_ACCION[tipo]) throw badRequest(`Tipo de acción desconocido: ${tipo}.`);
      if (!NIVELES_AUTONOMIA.includes(nivel)) throw badRequest(`Nivel inválido: ${nivel}.`);
      if (TIPOS_ACCION[tipo].externa && nivel === 'automatica') throw badRequest(`"${TIPOS_ACCION[tipo].nombre}" sale hacia el cliente: siempre necesita aprobación.`);
      nuevo.autonomia[tipo] = nivel;
    }
  }
  if (body.reglas !== undefined) {
    if (!body.reglas || typeof body.reglas !== 'object') throw badRequest('Reglas inválidas.');
    nuevo.reglas = { ...(actual.reglas || {}) };
    for (const [k, v] of Object.entries(body.reglas)) {
      const def = REGLAS[k];
      if (!def) throw badRequest(`Regla desconocida: ${k}.`);
      const n = Number(v);
      if (!Number.isInteger(n) || n < def.min || n > def.max) throw badRequest(`${def.nombre}: entre ${def.min} y ${def.max}.`);
      nuevo.reglas[k] = n;
    }
  }
  await db.plataforma.organizaciones.update(org._id, { arm: nuevo });
  return obtenerConfig({ ...ctx, organizacion: async () => db.plataforma.organizaciones.get(org._id) });
}
