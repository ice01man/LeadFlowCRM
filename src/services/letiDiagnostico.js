// Diagnóstico comercial de una empresa cliente, a pedido ("hacé un diagnóstico de Granja El Sol").
// Los números los calcula LeadFlow con los datos de esa empresa (sin IA, sin inventar). La PC los interpreta
// con lo que Leti estudió de la biblioteca (marketing, ventas…) y propone acciones; el consultor decide cuáles
// pasan al plan de la empresa o a su agenda. A los clientes de la empresa no se les manda nada.
import crypto from 'node:crypto';
import { db } from '../store/index.js';
import { badRequest, conflicto, noEncontrado } from '../utils/errores.js';

const DIA = 864e5;
const sinAcentos = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const pesos = (n) => `$${Math.round(n || 0).toLocaleString('es-AR')}`;
const pct = (a, b) => (b ? Math.round((100 * a) / b) : null);
const variacion = (actual, previo) => (previo ? Math.round((100 * (actual - previo)) / previo) : null);
const conSigno = (n) => (n == null ? 's/d' : `${n > 0 ? '+' : ''}${n} %`);
const mesCorto = (d) => new Intl.DateTimeFormat('es-AR', { month: 'short', year: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' }).format(d);

// ---------- Pedido ----------

const PEDIDO = /^(?:(?:hace(?:me)?|arma(?:me)?|prepara(?:me)?|dame|quiero|necesito)\s+(?:un\s+|el\s+)?)?(?:diagnostico|analisis|informe|reporte)(?:\s+comercial|\s+de\s+ventas)?\s+(?:de|del|para|sobre)\s+(?:la\s+empresa\s+|el\s+cliente\s+)?(.+)$|^analiza(?:me)?\s+(?:las\s+ventas\s+de|el\s+negocio\s+de|a|la\s+empresa)\s+(.+)$|^como\s+(?:puede|podria)\s+(?:mejorar|vender\s+mas)\s+(.+)$/;

/** "Hacé un diagnóstico de X" → { tipo: 'diagnostico', organizacion } (busca X entre las empresas). */
export function interpretar(texto, organizaciones = []) {
  const t = sinAcentos(texto).replace(/^(?:let[iy][\s,:]+)/, '').replace(/[¿?¡!.]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 160) return null;
  const m = PEDIDO.exec(t);
  if (!m) return null;
  const nombre = (m[1] || m[2] || m[3] || '').trim();
  const org = organizaciones.find((o) => nombre.includes(sinAcentos(o.nombre)) || sinAcentos(o.nombre).includes(nombre))
    || organizaciones.find((o) => sinAcentos(o.nombre).split(/\s+/).some((p) => p.length >= 4 && new RegExp(`\\b${p}\\b`).test(nombre)));
  return { tipo: 'diagnostico', organizacion: org ? { _id: String(org._id), nombre: org.nombre } : null, buscado: nombre };
}

// ---------- Números ----------

/** Foto comercial de una empresa con sus datos (todo calculado, nada inventado). */
export async function metricas(orgId, ahora = new Date()) {
  const r = db.org(String(orgId));
  const hace = (dias) => new Date(ahora.getTime() - dias * DIA);
  const [abiertas, cerradas, contactos, tareas] = await Promise.all([
    r.oportunidades.list({ estado: 'abierta' }, { limit: 100000 }),
    r.oportunidades.list({ estado: { $in: ['ganada', 'perdida'] }, fechaCierre: { $gte: hace(365) } }, { limit: 100000 }),
    r.contactos.list({ activo: true }, { limit: 100000 }),
    r.tareas.list({ estado: { $in: ['pendiente', 'en_progreso'] } }, { limit: 100000 }),
  ]);
  const ganadas = cerradas.filter((o) => o.estado === 'ganada');
  const enRango = (arr, desde, hasta) => arr.filter((o) => new Date(o.fechaCierre) >= desde && new Date(o.fechaCierre) < hasta);
  const suma = (arr) => arr.reduce((a, o) => a + (o.valorEstimado || 0), 0);

  // Últimos 90 días contra los 90 anteriores
  const g90 = enRango(ganadas, hace(90), ahora);
  const g180 = enRango(ganadas, hace(180), hace(90));
  const c90 = enRango(cerradas, hace(90), ahora);
  const c180 = enRango(cerradas, hace(180), hace(90));

  // Ventas por mes (últimos 6)
  const meses = [];
  for (let i = 5; i >= 0; i -= 1) {
    const ini = new Date(ahora.getFullYear(), ahora.getMonth() - i, 1);
    const fin = new Date(ahora.getFullYear(), ahora.getMonth() - i + 1, 1);
    const g = enRango(ganadas, ini, fin);
    meses.push({ mes: mesCorto(ini), ventas: g.length, monto: suma(g) });
  }

  // Probabilidad de cierre según la etapa a la que llegó (historial real del último año)
  const posiciones = new Map();
  const llegaron = new Map();
  for (const o of cerradas) {
    const etapas = [...new Set([...(o.historialEtapas || []).map((h) => h.etapa), o.etapa].filter(Boolean))];
    etapas.forEach((e, i) => {
      posiciones.set(e, [...(posiciones.get(e) || []), i]);
      const x = llegaron.get(e) || { total: 0, ganadas: 0 };
      x.total += 1;
      if (o.estado === 'ganada') x.ganadas += 1;
      llegaron.set(e, x);
    });
  }
  const promedio = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const porEtapa = [...llegaron.entries()]
    .sort((a, b) => promedio(posiciones.get(a[0])) - promedio(posiciones.get(b[0])))
    .map(([etapa, x]) => ({ etapa, casos: x.total, probabilidad: pct(x.ganadas, x.total) }));

  // Embudo actual
  const embudo = {};
  for (const o of abiertas) {
    embudo[o.etapa] = embudo[o.etapa] || { cantidad: 0, valor: 0 };
    embudo[o.etapa].cantidad += 1;
    embudo[o.etapa].valor += o.valorEstimado || 0;
  }
  // Último cambio de etapa (o la creación, si nunca se movió): editar una nota no cuenta como avance
  const ultimoMovimiento = (o) => {
    const cambios = (o.historialEtapas || []).map((h) => new Date(h.fecha || 0).getTime()).filter(Boolean);
    return cambios.length ? Math.max(...cambios) : new Date(o.createdAt || 0).getTime();
  };
  const estancadas = abiertas.filter((o) => ahora - ultimoMovimiento(o) > 30 * DIA);

  // Ciclo de venta (días desde que se creó hasta que se ganó)
  const ciclos = ganadas.map((o) => (new Date(o.fechaCierre) - new Date(o.createdAt)) / DIA).filter((d) => d >= 0);

  // Motivos de pérdida
  const motivos = {};
  for (const o of cerradas.filter((x) => x.estado === 'perdida')) {
    const k = String(o.motivoPerdida || 'sin motivo cargado').trim().toLowerCase().slice(0, 60);
    motivos[k] = (motivos[k] || 0) + 1;
  }

  // Clientes: estrellas y en riesgo
  const porCliente = {};
  for (const o of ganadas) porCliente[o.contactoNombre || 'sin nombre'] = (porCliente[o.contactoNombre || 'sin nombre'] || 0) + (o.valorEstimado || 0);
  const clientes = contactos.filter((c) => ['cliente', 'fidelizado'].includes(c.lifecycleStage));
  const nombreDe = (c) => [c.nombre, c.apellido].filter(Boolean).join(' ');
  const enRiesgo = clientes.filter((c) => {
    const ultima = c.fechaUltimaCompra || c.fechaUltimaInteraccion;
    return !ultima || ahora - new Date(ultima) > 90 * DIA;
  });
  const nuevos = (desde, hasta) => contactos.filter((c) => new Date(c.createdAt) >= desde && new Date(c.createdAt) < hasta).length;

  return {
    fecha: ahora,
    cerradasAnio: cerradas.length,
    pocosDatos: cerradas.length < 10,
    ventas90: { cantidad: g90.length, monto: suma(g90), previoCantidad: g180.length, previoMonto: suma(g180), variacionMonto: variacion(suma(g90), suma(g180)) },
    tasaCierre90: pct(g90.length, c90.length),
    tasaCierrePrevia: pct(g180.length, c180.length),
    ticketPromedio: g90.length ? suma(g90) / g90.length : (ganadas.length ? suma(ganadas) / ganadas.length : 0),
    cicloDias: ciclos.length ? Math.round(promedio(ciclos)) : null,
    meses,
    porEtapa,
    embudo: Object.entries(embudo).map(([etapa, x]) => ({ etapa, ...x })),
    valorAbierto: suma(abiertas),
    estancadas: estancadas.length,
    estancadasEjemplos: estancadas.slice(0, 3).map((o) => o.titulo),
    motivosPerdida: Object.entries(motivos).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([motivo, veces]) => ({ motivo, veces })),
    contactosNuevos30: nuevos(hace(30), ahora),
    contactosNuevosPrevio: nuevos(hace(60), hace(30)),
    clientes: clientes.length,
    enRiesgo: enRiesgo.length,
    enRiesgoEjemplos: enRiesgo.slice(0, 5).map(nombreDe),
    estrellas: Object.entries(porCliente).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([nombre, monto]) => ({ nombre, monto })),
    tareasVencidas: tareas.filter((t) => t.fechaVencimiento && new Date(t.fechaVencimiento) < ahora).length,
  };
}

/** Los números en texto (se muestran al consultor y se le pasan al modelo tal cual). */
export function textoMetricas(m) {
  const l = [];
  l.push(`- Ventas de los últimos 90 días: ${m.ventas90.cantidad} por ${pesos(m.ventas90.monto)} (${conSigno(m.ventas90.variacionMonto)} contra los 90 anteriores: ${m.ventas90.previoCantidad} por ${pesos(m.ventas90.previoMonto)}).`);
  if (m.tasaCierre90 != null) l.push(`- Tasa de cierre: ${m.tasaCierre90} % de las oportunidades cerradas se ganaron${m.tasaCierrePrevia != null ? ` (antes: ${m.tasaCierrePrevia} %)` : ''}.`);
  if (m.ticketPromedio) l.push(`- Ticket promedio: ${pesos(m.ticketPromedio)}.`);
  if (m.cicloDias != null) l.push(`- Ciclo de venta: ${m.cicloDias} días en promedio desde que aparece la oportunidad hasta que se gana.`);
  l.push(`- Ventas por mes: ${m.meses.map((x) => `${x.mes} ${x.ventas} (${pesos(x.monto)})`).join(' · ')}.`);
  if (m.porEtapa.length) l.push(`- Probabilidad de ganar según hasta dónde llegó (último año): ${m.porEtapa.map((e) => `${e.etapa} ${e.probabilidad} % (${e.casos} casos)`).join(' · ')}.`);
  if (m.embudo.length) l.push(`- Embudo hoy: ${m.embudo.map((e) => `${e.etapa} ${e.cantidad} (${pesos(e.valor)})`).join(' · ')}. Total en juego: ${pesos(m.valorAbierto)}.`);
  if (m.estancadas) l.push(`- ${m.estancadas} oportunidad/es abiertas sin movimiento hace más de 30 días${m.estancadasEjemplos.length ? ` (por ejemplo: ${m.estancadasEjemplos.join(', ')})` : ''}.`);
  if (m.motivosPerdida.length) l.push(`- Motivos de pérdida más comunes: ${m.motivosPerdida.map((x) => `${x.motivo} (${x.veces})`).join(', ')}.`);
  l.push(`- Contactos nuevos en los últimos 30 días: ${m.contactosNuevos30} (los 30 anteriores: ${m.contactosNuevosPrevio}).`);
  l.push(`- Clientes: ${m.clientes}; ${m.enRiesgo} sin comprar ni tener contacto hace más de 90 días${m.enRiesgoEjemplos.length ? ` (${m.enRiesgoEjemplos.join(', ')})` : ''}.`);
  if (m.estrellas.length) l.push(`- Los que más compraron en el año: ${m.estrellas.map((x) => `${x.nombre} (${pesos(x.monto)})`).join(', ')}.`);
  if (m.tareasVencidas) l.push(`- Tareas vencidas del equipo: ${m.tareasVencidas}.`);
  if (m.pocosDatos) l.push(`- Ojo: hay solo ${m.cerradasAnio} oportunidades cerradas en el año. Con tan pocos casos, los porcentajes son orientativos.`);
  return l.join('\n');
}

// ---------- Pedido a la PC ----------

/** Instrucciones para que el modelo interprete los números con lo que estudió. */
export function instrucciones(nombre, m) {
  return [
    `Sos Leti, asistente de un consultor comercial. Hacé el diagnóstico comercial de la empresa "${nombre}" con estos números (calculados por el sistema con sus datos reales):`,
    textoMetricas(m),
    '',
    'Reglas: usá SOLO estos números, no calcules otros ni inventes datos. Si hay pocos casos, decilo. Si en la biblioteca hay fragmentos o apuntes de marketing o ventas que sirvan, apoyate en ellos y citá la fuente entre corchetes [archivo, p. N].',
    'Respondé en castellano rioplatense, con estas partes y estos títulos exactos:',
    'QUÉ PASA: 3 a 5 líneas sobre cómo viene la empresa y qué cambió.',
    'RIESGOS: 2 a 4 viñetas.',
    'OPORTUNIDADES: 2 a 4 viñetas.',
    'ACCIONES: de 3 a 5 líneas, cada una empezando con "- " y con una acción concreta y corta (máximo 15 palabras), para hacer en las próximas semanas.',
  ].join('\n');
}

/** Saca las acciones propuestas ("- …" después de ACCIONES:). */
export function acciones(texto) {
  const parte = /ACCIONES:?\s*\n([\s\S]*)$/i.exec(String(texto || ''))?.[1] || '';
  return parte.split('\n').map((l) => l.trim())
    .filter((l) => /^[-•*]\s+|^\d+[.)]\s+/.test(l))
    .map((l) => l.replace(/^[-•*]\s+|^\d+[.)]\s+/, '').replace(/\*\*/g, '').replace(/\s*\[[^\]]*\]\s*$/, '').trim())
    .filter((l) => l.length >= 8)
    .slice(0, 6)
    .map((titulo) => ({ id: crypto.randomBytes(4).toString('hex'), titulo: titulo.slice(0, 140), destino: '' }));
}

// ---------- Pasar una acción al plan o a la agenda ----------

/** Agrega la acción como tarea del plan de consultoría de la empresa (en la fase "Acciones del diagnóstico"). */
export async function alPlan(orgId, titulo, ahora = new Date()) {
  const r = db.org(String(orgId));
  const plan = await r.planes.findOne({});
  if (!plan) throw conflicto('Esa empresa todavía no tiene plan de consultoría. Pasala a tu agenda o creá el plan primero.');
  const fases = (plan.fases || []).map((f) => ({ ...f, tareas: [...(f.tareas || [])] }));
  let fase = fases.find((f) => f.nombre === 'Acciones del diagnóstico');
  if (!fase) { fase = { codigo: `f${crypto.randomBytes(4).toString('hex')}`, nombre: 'Acciones del diagnóstico', fechaInicio: ahora, fechaFin: null, tareas: [] }; fases.push(fase); }
  if (fase.tareas.some((t) => t.titulo === titulo)) throw conflicto('Esa acción ya está en el plan.');
  fase.tareas.push({ codigo: `t${crypto.randomBytes(4).toString('hex')}`, titulo, responsable: 'consultor', fechaVencimiento: new Date(ahora.getTime() + 14 * DIA), estado: 'pendiente', completadaEn: null });
  await r.planes.update(plan._id, { fases });
  return { ok: true };
}

export function validarDestino(destino) {
  if (!['plan', 'agenda', 'descartar'].includes(destino)) throw badRequest('Elegí: al plan, a la agenda o descartar.');
  return destino;
}
export const sinMensaje = () => noEncontrado('Ese diagnóstico ya no existe.');
