// Leti ve LeadFlow: el día del consultor, sus clientes, los cobros y las propuestas de los agentes.
// Las preguntas claras ("¿qué tengo hoy?", "¿cómo viene la granja?", "¿qué tengo para cobrar?") se
// responden por código, con los números exactos. Las preguntas abiertas sobre los clientes van a la IA
// con un resumen de los datos, y la instrucción de no inventar nada fuera de ellos.
import { db } from '../store/index.js';
import { metricasCRM, semaforoUso, resumenPlan } from './consultoria.js';
import * as cobros from './cobros.js';

const diaAR = (d) => new Date(new Date(d).getTime() - 3 * 3600e3).toISOString().slice(0, 10);
const fecha = (d) => new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date(d));
const plata = (monto, moneda = 'ARS') => new Intl.NumberFormat('es-AR', { style: 'currency', currency: moneda, maximumFractionDigits: 0 }).format(monto || 0);
const sinAcentos = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Foto de la cartera del consultor: un registro por cliente activo. */
export async function datosConsultor(ahora = new Date()) {
  const orgs = (await db.plataforma.organizaciones.list({}, { sort: { nombre: 1 } })).filter((o) => o.activa !== false);
  return Promise.all(orgs.map(async (o) => {
    const repos = db.org(String(o._id));
    const [metricas, plan, acciones, whatsapp] = await Promise.all([metricasCRM(repos, ahora), repos.planes.findOne({}), repos.acciones.count({ estado: 'pendiente' }), repos.waConversaciones.count({ pendiente: true }).catch(() => 0)]);
    const c = await cobros.resumen(repos, plan, ahora);
    const tareasPlan = (plan?.fases || []).flatMap((f) => (f.tareas || []).map((t) => ({ ...t, fase: f.nombre })))
      .filter((t) => !['completada', 'cancelada'].includes(t.estado));
    return {
      nombre: o.nombre,
      uso: semaforoUso(metricas.ultimaActividad, ahora),
      metricas,
      acciones,
      whatsapp,
      plan: plan ? { titulo: plan.titulo, ...resumenPlan(plan, ahora) } : null,
      tareasPlan,
      cobros: c.items.filter((x) => !['cobrado', 'cancelado'].includes(x.situacion)),
    };
  }));
}

/** "¿Qué tengo hoy?": lo del consultor, lo que espera revisión, los clientes a mirar y los cobros. */
export function textoDia(nombre, clientes, ahora = new Date(), agendaHoy = []) {
  const hoy = diaAR(ahora);
  const en7 = diaAR(ahora.getTime() + 7 * 864e5);
  const mias = clientes.flatMap((c) => c.tareasPlan.filter((t) => t.responsable === 'consultor' && t.fechaVencimiento && diaAR(t.fechaVencimiento) <= en7)
    .map((t) => ({ ...t, cliente: c.nombre, dia: diaAR(t.fechaVencimiento) })))
    .sort((a, b) => a.dia.localeCompare(b.dia));
  const lineasMias = mias.map((t) => `- ${t.dia < hoy ? 'Atrasada' : t.dia === hoy ? 'Hoy' : fecha(t.fechaVencimiento)}: ${t.titulo} (${t.cliente})`);
  const revisar = clientes.flatMap((c) => [
    c.acciones ? `- ${c.nombre}: ${c.acciones} propuesta${c.acciones === 1 ? '' : 's'} de los agentes esperando aprobación` : null,
    c.whatsapp ? `- ${c.nombre}: ${c.whatsapp} conversación${c.whatsapp === 1 ? '' : 'es'} de WhatsApp esperando que alguien del equipo responda` : null,
    c.metricas.tareasVencidas ? `- ${c.nombre}: el equipo tiene ${c.metricas.tareasVencidas} tarea${c.metricas.tareasVencidas === 1 ? '' : 's'} vencida${c.metricas.tareasVencidas === 1 ? '' : 's'}` : null,
    c.plan?.atrasadasCliente ? `- ${c.nombre}: ${c.plan.atrasadasCliente} tarea${c.plan.atrasadasCliente === 1 ? '' : 's'} del plan atrasada${c.plan.atrasadasCliente === 1 ? '' : 's'} del lado del cliente` : null,
  ]).filter(Boolean);
  const mirar = clientes.filter((c) => c.uso.color === 'rojo' || c.uso.color === 'amarillo').map((c) => `- ${c.nombre}: ${c.uso.texto.toLowerCase()}`);
  const cobrar = clientes.flatMap((c) => c.cobros.filter((x) => x.situacion === 'listo' || x.vencido)
    .map((x) => `- ${x.vencido ? 'Vencido' : 'Listo para cobrar'}: ${x.concepto} (${c.nombre}) ${plata(x.monto, x.moneda)}`));

  const bloques = [
    agendaHoy.length ? `**Tu agenda**\n${agendaHoy.join('\n')}` : null,
    lineasMias.length ? `**Lo tuyo en los planes de consultoría**\n${lineasMias.join('\n')}` : null,
    revisar.length ? `**Para revisar en LeadFlow**\n${revisar.join('\n')}` : null,
    mirar.length ? `**Clientes para mirar**\n${mirar.join('\n')}` : null,
    cobrar.length ? `**Cobros**\n${cobrar.join('\n')}` : null,
  ].filter(Boolean);
  const saludo = nombre ? `${nombre}, ` : '';
  if (!clientes.length && !agendaHoy.length) return `${saludo}todavía no tenés clientes cargados en LeadFlow.`;
  if (!bloques.length) return `${saludo}hoy está tranquilo: no tenés tareas de los planes para esta semana, no hay propuestas de los agentes esperando ni cobros listos. 🙂`;
  return `${saludo}esto es lo que tenés:\n\n${bloques.join('\n\n')}`;
}

export function textoCobros(clientes) {
  const lineas = clientes.flatMap((c) => c.cobros.map((x) => ({ ...x, cliente: c.nombre })))
    .sort((a, b) => new Date(a.fechaEstimada || 8.64e15) - new Date(b.fechaEstimada || 8.64e15))
    .map((x) => `- ${x.concepto} (${x.cliente}): ${plata(x.monto, x.moneda)} · ${x.situacion === 'listo' ? 'listo para cobrar' : x.situacion === 'facturado' ? 'facturado' : 'pendiente'}${x.vencido ? ', vencido' : ''}${x.fechaEstimada ? ` · ${fecha(x.fechaEstimada)}` : ''}`);
  if (!lineas.length) return 'No tenés cobros pendientes cargados.';
  const porMoneda = {};
  for (const c of clientes) for (const x of c.cobros) porMoneda[x.moneda] = (porMoneda[x.moneda] || 0) + x.monto;
  const total = Object.entries(porMoneda).map(([m, v]) => plata(v, m)).join(' y ');
  return `Tenés por cobrar ${total}:\n\n${lineas.join('\n')}`;
}

export function textoCliente(c) {
  const m = c.metricas;
  const partes = [
    `**${c.nombre}**: ${c.uso.texto.toLowerCase()}.`,
    `- CRM: ${m.contactos} contactos (${m.leads} interesados, ${m.clientes} clientes), ${m.oportunidadesAbiertas} oportunidades abiertas por ${plata(m.valorAbierto)}, ${m.ganadas30} ganadas en 30 días.`,
    m.tareasVencidas ? `- El equipo tiene ${m.tareasVencidas} tarea${m.tareasVencidas === 1 ? '' : 's'} vencida${m.tareasVencidas === 1 ? '' : 's'}.` : null,
    c.acciones ? `- Hay ${c.acciones} propuesta${c.acciones === 1 ? '' : 's'} de los agentes esperando aprobación.` : null,
    c.plan ? `- Plan "${c.plan.titulo || 'de consultoría'}": ${c.plan.avance}% de avance${c.plan.faseActual ? `, fase ${c.plan.faseActual}` : ''}${c.plan.atrasadas ? `, ${c.plan.atrasadas} tarea${c.plan.atrasadas === 1 ? '' : 's'} atrasada${c.plan.atrasadas === 1 ? '' : 's'}` : ''}.${c.plan.proxima ? ` Próxima: ${c.plan.proxima.titulo} (${c.plan.proxima.responsable}${c.plan.proxima.fecha ? `, ${fecha(c.plan.proxima.fecha)}` : ''}).` : ''}` : '- Todavía no tiene plan de consultoría cargado.',
    c.cobros.length ? `- Cobros pendientes: ${c.cobros.map((x) => `${x.concepto} ${plata(x.monto, x.moneda)}${x.situacion === 'listo' ? ' (listo)' : ''}${x.vencido ? ' (vencido)' : ''}`).join(', ')}.` : null,
  ];
  return partes.filter(Boolean).join('\n');
}

/** Resumen compacto para que la IA responda preguntas abiertas sin inventar. */
export function contextoParaIA(clientes, ahora = new Date()) {
  return clientes.map((c) => `${textoCliente(c).replace(/\*\*/g, '')}${c.tareasPlan.length ? `\n- Tareas abiertas del plan: ${c.tareasPlan.slice(0, 8).map((t) => `${t.titulo} [${t.responsable}${t.fechaVencimiento ? `, ${fecha(t.fechaVencimiento)}${diaAR(t.fechaVencimiento) < diaAR(ahora) ? ', atrasada' : ''}` : ''}]`).join('; ')}` : ''}`).join('\n\n');
}

function buscarCliente(texto, clientes) {
  const t = sinAcentos(texto).replace(/[¿?!.]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  // Por nombre completo, o por una palabra significativa del nombre ("la granja" → "Granja Andrés")
  return clientes.find((c) => t.includes(sinAcentos(c.nombre)))
    || clientes.find((c) => sinAcentos(c.nombre).split(/\s+/).some((p) => p.length >= 4 && new RegExp(`\\b${p}\\b`).test(t)))
    || null;
}

const DIA = /^(?:que|qu[eé])\s+tengo\s+(?:hoy|para\s+hoy|esta\s+semana|pendiente|para\s+hacer)|^(?:como|c[oó]mo)\s+viene\s+(?:el|mi)\s+d[ií]a|^(?:mi\s+)?agenda(?:\s+de\s+hoy)?$|^(?:el\s+)?resumen(?:\s+del\s+d[ií]a|\s+de\s+hoy)?$|^que\s+hay\s+(?:para\s+)?hoy|^que\s+hago\s+hoy|^(?:buen\s+d[ií]a|buenos\s+d[ií]as)[,\s]+que\s+tengo/;
const COBROS = /^(?:que|cu[aá]nto)\s+(?:tengo\s+(?:para|por)\s+cobrar|me\s+deben)|^(?:mis\s+|los\s+)?cobros(?:\s+pendientes)?$|^que\s+cobros\s+tengo|^cu[aá]nto\s+tengo\s+(?:para|por)\s+cobrar/;
const CLIENTE = /^(?:(?:como|c[oó]mo)\s+(?:viene|va|est[aá]|anda)|(?:dame\s+(?:un\s+)?)?resumen\s+de|(?:contame|decime)\s+(?:de|sobre|c[oó]mo\s+viene))\s+(.+)$/;
const SOBRE_LEADFLOW = /\b(?:clientes?|tareas?|oportunidad\w*|agentes?|propuestas?|plan(?:es)?\s+de|consultor[ií]a|leads?|interesados|ventas?|pipeline|embudo|cobros?|cartera|leadflow|crm)\b/;

/**
 * Qué quiere saber de LeadFlow: { tipo: 'dia' | 'cobros' | 'cliente' | 'contexto', cliente? } o null.
 * "contexto" = pregunta abierta sobre los clientes: va a la IA con el resumen de datos.
 */
export function interpretar(texto, nombresClientes = []) {
  const t = sinAcentos(String(texto).trim()).replace(/[¿¡]/g, '').replace(/^(?:let[iy][\s,:]+)/, '').replace(/^[¿\s]+|[?!.\s]+$/g, '').trim();
  if (!t || t.length > 200) return null;
  if (DIA.test(t)) return { tipo: 'dia' };
  if (COBROS.test(t)) return { tipo: 'cobros' };
  const clientes = nombresClientes.map((nombre) => ({ nombre }));
  const m = CLIENTE.exec(t);
  if (m) {
    const c = buscarCliente(m[1], clientes);
    if (c) return { tipo: 'cliente', cliente: c.nombre };
  }
  if (buscarCliente(t, clientes) || SOBRE_LEADFLOW.test(t)) return { tipo: 'contexto' };
  return null;
}
