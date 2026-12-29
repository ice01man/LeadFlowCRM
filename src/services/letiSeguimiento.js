// Leti hace el seguimiento: temas que quedaron comprometidos en las reuniones (fase 2), qué leads empujar y
// qué aprender de lo ganado y lo perdido (fase 3) y los avisos de lo que se está enfriando (fase 4).
// Los cálculos los hace el código con los datos reales; Qwen (en la PC) solo lee las minutas para sacar los
// compromisos y saca lecciones de las oportunidades cerradas, en segundo plano.
import { db } from '../store/index.js';
import * as nodo from './nodoIA.js';
import { alCambio } from './consultoria.js';
import { alCerrar } from './oportunidades.js';
import { leerFecha, cuandoTexto, clienteDeLaCharla, agenda } from './letiCRM.js';
import { encolarFicha, rubroDe } from './letiPropuestas.js';

const sinAcentos = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const DIA = 864e5;
const OFFSET = 3 * 3600e3;
const ymdAR = (d) => new Date(new Date(d).getTime() - OFFSET).toISOString().slice(0, 10);
const fechaCorta = (d) => new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date(d));
const diaSemana = (d) => new Intl.DateTimeFormat('es-AR', { weekday: 'long', timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date(d));
const plata = (n) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(n || 0);
const dias = (desde, ahora = new Date()) => Math.floor((ahora - new Date(desde)) / DIA);
const recortar = (t, n) => (String(t || '').length > n ? `${String(t).slice(0, n - 1)}…` : String(t || ''));

export const LIMITES = { clienteSinNovedad: 15, propuestaSinRespuesta: 7, temaClienteSinFecha: 7, leadFrio: 10 };
const MAX_TEMAS_POR_MINUTA = 10;
const MAX_AVISOS = 8;

// ---------- Interpretación (por código, al instante) ----------

const TEMAS = [
  /^(?:que\s+)?(?:temas?|pendientes|compromisos)\s+(?:tengo\s+|hay\s+)?(?:abiertos?|pendientes|en\s+seguimiento)(?:\s+(?:con|de|del|para)\s+(.+))?$/,
  /^(?:que\s+)?(?:temas|compromisos)\s+tengo(?:\s+(?:con|de|del)\s+(.+))?$/,
  /^(?:mis\s+)?(?:temas|compromisos)(?:\s+abiertos)?$/,
  /^(?:que\s+(?:quedo|tengo|hay|queda)\s+pendiente|seguimiento|que\s+le\s+debo|que\s+me\s+debe|que\s+(?:le\s+)?prometi|que\s+quedamos)\s+(?:con|de|del|a|al)\s+(.+)$/,
];
const CERRAR_TODOS = /^(?:cerra|cierra|borra|limpia|elimina)(?:me)?\s+todos\s+los\s+temas\s+(?:de|con|del)\s+(.+)$/;
const CERRAR = [
  /^(?:cerra|cierra|termina|liquida|tacha|marca\s+como\s+(?:hecho|cerrado|listo|resuelto))\s+(?:el\s+)?tema\s+(?:de\s+|del\s+|sobre\s+)?(.+)$/,
  /^(?:el\s+)?tema\s+(\d{1,2})\s+(?:esta\s+)?(?:listo|cerrado|hecho|resuelto|ya\s+esta)$/,
];
const NUEVO = /^(?:anota(?:me)?|agrega(?:me)?|suma(?:me)?|nuevo|abri(?:me)?)\s+(?:un\s+)?tema\s+(?:con|de|para|del)\s+([^:]+?)\s*:\s*(.+)$/;
const ESPERO = /^(?:espero|esperamos|estoy\s+esperando|quedo\s+en\s+mandarme)\s+(?:de|a|que)\s+([^:]+?)\s*:\s*(.+)$/;
const SEMANA = /^(?:(?:ordena|organiza|arma|planifica|acomoda|prioriza)(?:me)?\s+(?:la\s+|mi\s+|esta\s+)?semana|como\s+(?:viene|arranco|organizo)\s+(?:la\s+|mi\s+)?semana|que\s+priorizo(?:\s+esta\s+semana)?)$/;
const AVISOS = /^(?:avisos|alertas|(?:hay\s+|tenes\s+)?algo\s+(?:para\s+avisarme|urgente|importante)|que\s+se\s+(?:me\s+)?esta\s+enfriando|que\s+se\s+me\s+(?:pasa|escapa|esta\s+pasando)|que\s+(?:se\s+me\s+)?(?:quedo|esta)\s+colgado)$/;
const LEADS = [
  /^(?:a\s+)?(?:que|cuales)\s+(?:leads|oportunidades|negocios|ventas|prospectos)\s+(?:le\s+)?(?:dedico|priorizo|ataco|sigo|empujo|miro|llamo)(?:\s+(?:tiempo|hoy|primero|esta\s+semana))?(?:\s+(?:de|en|con|del)\s+(.+))?$/,
  /^(?:priori[zs]a|ordena|rankea)(?:me)?\s+(?:los\s+|las\s+|el\s+)?(?:leads|oportunidades|pipeline|prospectos)(?:\s+(?:de|en|con|del)\s+(.+))?$/,
];

const normal = (texto) => sinAcentos(String(texto).trim()).replace(/[¿¡]/g, '').replace(/^(?:let[iy][\s,:]+)/, '').replace(/[?!.\s]+$/g, '').replace(/\s+/g, ' ').trim();

/** Devuelve el pedido o null. */
export function interpretar(textoOriginal = '') {
  const original = String(textoOriginal).trim();
  const t = normal(original);
  if (!t || t.length > 600) return null;
  let m = NUEVO.exec(t) || ESPERO.exec(t);
  if (m) {
    const desde = original.indexOf(':');
    const texto = desde >= 0 ? original.slice(desde + 1).trim() : m[2];
    const esCliente = ESPERO.test(t) || /^(?:el\s+cliente|ellos|me\s+tienen\s+que|nos\s+tienen\s+que|tienen\s+que|que\s+(?:me|nos)\s+(?:manden|pasen|envien))\b/.test(m[2]);
    return { tipo: 'tema_nuevo', cliente: m[1].trim(), texto, quien: esCliente ? 'cliente' : 'yo' };
  }
  if (t.length > 200) return null;
  if ((m = CERRAR_TODOS.exec(t))) return { tipo: 'temas_cerrar_todos', cliente: m[1].trim() };
  for (const re of CERRAR) if ((m = re.exec(t))) return { tipo: 'tema_cerrar', que: m[1].trim() };
  for (const re of TEMAS) if ((m = re.exec(t))) return { tipo: 'temas', cliente: (m[1] || '').trim() };
  if (SEMANA.test(t)) return { tipo: 'semana' };
  if (AVISOS.test(t)) return { tipo: 'avisos' };
  for (const re of LEADS) if ((m = re.exec(t))) return { tipo: 'leads', cliente: (m[1] || '').trim() };
  return null;
}

// ---------- Fase 2: temas en seguimiento ----------

const INSTR_TEMAS = `Sos Leti, la asistente de Paulo, consultor (marca Revoluxia). Leé la minuta de una reunión con un cliente y sacá SOLO los compromisos concretos: algo que alguien quedó en hacer, mandar o decidir.
Un compromiso por renglón, con este formato exacto, sin nada más:
YO | qué hay que hacer | cuándo
CLIENTE | qué tiene que hacer o mandar el cliente | cuándo
YO es Paulo o su equipo. CLIENTE es el cliente o su gente. En "cuándo" copiá lo que dice la minuta ("el viernes", "15/01", "la semana que viene") o dejalo vacío si no lo dice.
Cada compromiso en pocas palabras, empezando con un verbo ("Mandar la propuesta ajustada"). No inventes compromisos ni fechas: si la minuta no dice cuándo, "cuándo" va vacío. Si no hay ninguno, escribí NINGUNO.`;
// ¿La minuta menciona alguna fecha o plazo? Si no, cualquier fecha que escriba el modelo es inventada.
export const mencionaFecha = (texto) => /\b\d{1,2}\s*[/-]\s*\d{1,2}\b|\b\d{1,2}\s+de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b|\b(?:hoy|ma[nñ]ana|pasado\s+ma[nñ]ana|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|(?:la\s+)?(?:semana|quincena)\s+(?:que\s+viene|pr[oó]xima)|(?:esta|pr[oó]xima)\s+(?:semana|quincena)|fin\s+de\s+(?:mes|a[nñ]o)|principios?\s+de\s+(?:mes|a[nñ]o|enero|febrero|marzo)|en\s+\d+\s+(?:d[ií]as|semanas|meses))\b/i.test(String(texto || ''));

/** "YO | Mandar la propuesta | el viernes" → [{ quien, texto, fecha }] */
export function leerTemas(respuesta, base = new Date()) {
  const temas = [];
  for (const linea of String(respuesta || '').split('\n')) {
    const m = /^\s*(?:[-*•]|\d+[.)])?\s*\**\s*(yo|nosotros|paulo|revoluxia|cliente|el\s+cliente)\s*\**\s*[|:]\s*(.+?)\s*(?:\|\s*(.*))?$/i.exec(linea);
    if (!m) continue;
    const texto = recortar(m[2].replace(/\*\*/g, '').replace(/\|.*$/, '').trim(), 200);
    if (texto.length < 4) continue;
    const cuando = (m[3] || '').replace(/\*\*/g, '').trim();
    const f = cuando && !/^(?:-|sin\s+fecha|no\s+(?:dice|se\s+dice|especifica)|ninguno|n\/?a)$/i.test(cuando) ? leerFecha(cuando, base) : null;
    temas.push({ quien: /cliente/i.test(m[1]) ? 'cliente' : 'yo', texto: texto.charAt(0).toUpperCase() + texto.slice(1), fecha: f?.fecha || null });
  }
  return temas.slice(0, MAX_TEMAS_POR_MINUTA);
}

const lineaTema = (x, i, conCliente = true) => `${i + 1}. ${x.quien === 'cliente' ? '⏳ esperando' : '👉 vos'}: ${x.texto}${conCliente && x.cliente ? ` (${x.cliente})` : ''}${x.fecha ? ` · ${cuandoTexto(x.fecha, false)}` : ''}`;

async function guardarLista(c, temas) {
  if (c) await db.plataforma.letiConversaciones.update(c._id, { lista: { tipo: 'temas', items: temas.map((x) => ({ id: String(x._id), titulo: x.texto })) } });
}

export async function temasAbiertos(organizacionId = null) {
  const filtro = organizacionId ? { estado: 'abierto', organizacionId: String(organizacionId) } : { estado: 'abierto' };
  const temas = await db.plataforma.letiTemas.list(filtro, { sort: { createdAt: 1 }, limit: 300 });
  // Primero lo que tiene fecha (lo más cercano arriba), después lo que no tiene
  return temas.sort((a, b) => (a.fecha ? new Date(a.fecha) : 8.64e15) - (b.fecha ? new Date(b.fecha) : 8.64e15));
}

async function textoTemas(c, clienteTexto) {
  let org = null;
  if (clienteTexto) {
    org = await clienteDeLaCharla(clienteTexto, []);
    if (!org) return `No encontré a "${clienteTexto}" entre tus clientes de LeadFlow.`;
  }
  const temas = await temasAbiertos(org?._id);
  if (!temas.length) return org ? `No tenés temas abiertos con **${org.nombre}**. Se anotan solos cuando me pasás una minuta ("minuta de reunión con ${org.nombre}: …"), o decime "anotá un tema con ${org.nombre}: …".` : 'No tenés temas abiertos. Se anotan solos cuando me pasás una minuta ("minuta de reunión con X: …"), o decime "anotá un tema con X: …".';
  const mios = temas.filter((x) => x.quien === 'yo');
  const espero = temas.filter((x) => x.quien === 'cliente');
  const todos = [...mios, ...espero];
  await guardarLista(c, todos);
  const bloques = [
    mios.length ? `**Lo que tenés que hacer vos**\n${mios.map((x, i) => lineaTema(x, i, !org)).join('\n')}` : '',
    espero.length ? `**Lo que esperás de ${org ? org.nombre : 'los clientes'}**\n${espero.map((x, i) => lineaTema(x, i + mios.length, !org)).join('\n')}` : '',
  ].filter(Boolean);
  return `${org ? `Temas abiertos con **${org.nombre}**` : 'Temas abiertos'}:\n\n${bloques.join('\n\n')}\n\nCuando uno esté, decime "cerrá el tema 2" (o parte del texto).`;
}

async function cerrarTema(c, que) {
  const conv = c ? await db.plataforma.letiConversaciones.get(c._id) : null;
  const n = /^(?:el\s+|la\s+|numero\s+)?(\d{1,2})$/.exec(sinAcentos(que).trim());
  let tema = null;
  if (n) {
    const item = conv?.lista?.tipo === 'temas' ? conv.lista.items[Number(n[1]) - 1] : null;
    if (!item) return `No tengo el número ${n[1]} en los temas que te mostré. Pedime "¿qué temas tengo abiertos?".`;
    tema = await db.plataforma.letiTemas.get(item.id);
  } else {
    const palabras = sinAcentos(que).split(/\s+/).filter((p) => p.length > 2 && !['las', 'los', 'del', 'con', 'para', 'que', 'una', 'uno'].includes(p));
    if (!palabras.length) return '¿Cuál tema? Decime el número de la lista o parte del texto.';
    const puntos = (x) => palabras.filter((p) => sinAcentos(`${x.texto} ${x.cliente}`).includes(p)).length;
    const orden = (await temasAbiertos()).map((x) => ({ x, p: puntos(x) })).filter((y) => y.p > 0).sort((a, b) => b.p - a.p);
    if (!orden.length) return `No encontré un tema abierto que diga "${que}".`;
    if (orden.length > 1 && orden[0].p === orden[1].p) return `Hay más de uno que coincide: ${orden.slice(0, 3).map((y) => `"${y.x.texto}" (${y.x.cliente})`).join(', ')}. ¿Cuál?`;
    tema = orden[0].x;
  }
  if (!tema || tema.estado !== 'abierto') return 'Ese tema ya estaba cerrado.';
  await db.plataforma.letiTemas.update(tema._id, { estado: 'cerrado', cerradoEn: new Date() });
  return `Listo, cerré "${tema.texto}"${tema.cliente ? ` (${tema.cliente})` : ''}. ✔️`;
}

async function nuevoTema(c, { cliente, texto, quien }) {
  const recientes = c ? await db.plataforma.letiMensajes.list({ conversacionId: c._id }, { sort: { createdAt: -1 }, limit: 6 }) : [];
  const org = await clienteDeLaCharla(cliente, cliente ? [] : recientes);
  if (!org) return `No encontré a "${cliente}" entre tus clientes de LeadFlow (lo podés crear en Plataforma → Nueva organización).`;
  const f = leerFecha(texto);
  const limpio = (f?.resto || texto).replace(/\s+/g, ' ').trim();
  const tema = await db.plataforma.letiTemas.create({ organizacionId: String(org._id), cliente: org.nombre, texto: recortar(limpio.charAt(0).toUpperCase() + limpio.slice(1), 200), quien, fecha: f?.fecha || null, origen: 'manual' });
  return `Anotado para el seguimiento de **${org.nombre}**: ${quien === 'cliente' ? 'esperás' : 'tenés que'} "${tema.texto}"${tema.fecha ? ` · ${cuandoTexto(tema.fecha, false)}` : ''}.`;
}

/** Una minuta guardada → la PC saca los compromisos en segundo plano. */
async function encolarTemas({ org, entrada, conversacionId }) {
  return nodo.encolar({
    tipo: nodo.TIPO_LETI,
    entrada: { sistema: INSTR_TEMAS, mensajes: [{ role: 'user', content: recortar(`Cliente: ${org.nombre}. Minuta del ${fechaCorta(entrada.fecha || new Date())}:\n${entrada.texto}`, 4000) }], maxTokens: 400, biblioteca: 'no' },
    ref: { temas: true, organizacionId: String(org._id), cliente: org.nombre, refId: String(entrada._id), conversacionId: conversacionId || '', base: new Date(entrada.fecha || Date.now()).toISOString(), conFechas: mencionaFecha(entrada.texto) },
  });
}

// ---------- Fase 3: los leads (oportunidades) ----------

async function oportunidadesAbiertas(org = null) {
  const orgs = org ? [org] : (await db.plataforma.organizaciones.list({}, { sort: { nombre: 1 } })).filter((o) => o.activa !== false);
  const todas = [];
  for (const o of orgs) {
    const r = db.org(String(o._id));
    const abiertas = await r.oportunidades.list({ estado: 'abierta' }, { limit: 300 }).catch(() => []);
    for (const op of abiertas) {
      const [ult] = await r.actividades.list({ oportunidadId: op._id }, { sort: { fecha: -1 }, limit: 1 }).catch(() => []);
      const [ultContacto] = ult ? [] : await r.actividades.list({ contactoId: op.contactoId }, { sort: { fecha: -1 }, limit: 1 }).catch(() => []);
      const ultimoMovimiento = [ult?.fecha, ultContacto?.fecha, op.historialEtapas?.at(-1)?.fecha, op.createdAt].filter(Boolean).map((d) => new Date(d)).sort((a, b) => b - a)[0];
      todas.push({ ...op, org: o, ultimoMovimiento, ultimaActividad: ult || ultContacto || null });
    }
  }
  return todas;
}

/** Puntaje para decidir a qué dedicarle tiempo: valor ponderado, cercanía al cierre y qué tan tibio está. */
export function puntajeLead(op, ahora = new Date()) {
  const ponderado = (op.valorEstimado || 0) * (op.probabilidad || 0) / 100;
  const base = Math.log10(1 + ponderado) + (op.probabilidad || 0) / 25;
  const sinMov = op.ultimoMovimiento ? dias(op.ultimoMovimiento, ahora) : 99;
  const cierre = op.fechaCierreEsperada ? (new Date(op.fechaCierreEsperada) - ahora) / DIA : null;
  let factor = 1;
  if (cierre !== null && cierre >= 0 && cierre <= 14) factor += 0.5;     // cierra pronto
  if (cierre !== null && cierre < 0) factor += 0.2;                       // se pasó la fecha: hay que definir
  if (sinMov > 30) factor *= 0.6;                                         // muy frío: vale menos el tiempo
  else if (sinMov >= LIMITES.leadFrio) factor += 0.3;                     // tibio enfriándose: hay que llamar
  return { puntaje: Math.round(base * factor * 100) / 100, ponderado, sinMov, cierre };
}

function lineaLead(op, conCliente, ahora) {
  const p = puntajeLead(op, ahora);
  const porque = [
    op.valorEstimado ? `${plata(op.valorEstimado)} al ${op.probabilidad || 0}%` : `${op.probabilidad || 0}% de probabilidad`,
    `etapa ${op.etapa}`,
    p.sinMov >= 99 ? 'sin actividad registrada' : p.sinMov === 0 ? 'con movimiento hoy' : `último movimiento hace ${p.sinMov} día${p.sinMov === 1 ? '' : 's'}`,
    p.cierre !== null ? (p.cierre < 0 ? `la fecha de cierre era el ${fechaCorta(op.fechaCierreEsperada)}` : `cierra el ${fechaCorta(op.fechaCierreEsperada)}`) : '',
  ].filter(Boolean).join(' · ');
  const quien = op.empresaNombre || op.contactoNombre;
  return `**${op.titulo}**${quien ? ` (${quien}${conCliente ? ` · ${op.org.nombre}` : ''})` : conCliente ? ` (${op.org.nombre})` : ''}: ${porque}`;
}

async function textoLeads(clienteTexto, ahora = new Date()) {
  let org = null;
  if (clienteTexto) {
    org = await clienteDeLaCharla(clienteTexto, []);
    if (!org) return `No encontré a "${clienteTexto}" entre tus clientes de LeadFlow.`;
  }
  const ops = await oportunidadesAbiertas(org);
  if (!ops.length) return org ? `**${org.nombre}** no tiene oportunidades abiertas en el pipeline.` : 'No hay oportunidades abiertas en ningún pipeline.';
  const orden = ops.map((op) => ({ op, ...puntajeLead(op, ahora) })).sort((a, b) => b.puntaje - a.puntaje);
  const top = orden.slice(0, 5);
  const definir = orden.filter((x) => x.sinMov > 30 && !top.includes(x)).slice(0, 4);
  const lecciones = (await db.plataforma.letiAprendizajes.list({ tipo: 'ficha', origen: 'oportunidad', activa: true }, { sort: { createdAt: -1 }, limit: 10 }))
    .flatMap((f) => f.lecciones).slice(0, 4);
  const bloques = [
    `**Dedicale tiempo a estas${org ? ` (${org.nombre})` : ''}**\n${top.map((x, i) => `${i + 1}. ${lineaLead(x.op, !org, ahora)}`).join('\n')}`,
    definir.length ? `**Frías: definí si siguen o las cerrás**\n${definir.map((x) => `- ${lineaLead(x.op, !org, ahora)}`).join('\n')}` : '',
    lecciones.length ? `**Lo que aprendí de las ganadas y perdidas**\n${lecciones.map((l) => `- ${l}`).join('\n')}` : '',
  ].filter(Boolean);
  return `${bloques.join('\n\n')}\n\nEl orden pondera el valor por la probabilidad, si cierra pronto y si se está enfriando.${lecciones.length ? '' : ' Cuando se cierren oportunidades (ganadas o perdidas, con el motivo), aprendo qué funciona.'}`;
}

// ---------- Fase 4: avisos de lo que se está enfriando ----------

/** Lo que conviene no dejar pasar. Devuelve [{ clave, prioridad, texto }], lo más importante primero. */
export async function avisos(ahora = new Date()) {
  const lista = [];
  const hoy = ymdAR(ahora);
  for (const t of await temasAbiertos()) {
    if (t.quien === 'yo' && t.fecha && ymdAR(t.fecha) < hoy) lista.push({ clave: `tema-${t._id}`, prioridad: 1, texto: `Tenías que "${t.texto}" (${t.cliente}) para el ${fechaCorta(t.fecha)}.` });
    else if (t.quien === 'yo' && t.fecha && ymdAR(t.fecha) === hoy) lista.push({ clave: `tema-${t._id}`, prioridad: 1, texto: `Hoy: "${t.texto}" (${t.cliente}).` });
    else if (t.quien === 'cliente' && ((t.fecha && ymdAR(t.fecha) < hoy) || (!t.fecha && dias(t.createdAt, ahora) >= LIMITES.temaClienteSinFecha))) {
      lista.push({ clave: `tema-${t._id}`, prioridad: 2, texto: `${t.cliente} quedó en "${t.texto}"${t.fecha ? ` para el ${fechaCorta(t.fecha)}` : ` (hace ${dias(t.createdAt, ahora)} días)`} y no lo marcaste como recibido: conviene recordárselo.` });
    }
  }
  for (const p of await db.plataforma.letiPropuestas.list({ estado: 'enviada' }, { limit: 100 })) {
    const desde = p.historial?.at(-1)?.fecha || p.updatedAt;
    const n = dias(desde, ahora);
    if (n >= LIMITES.propuestaSinRespuesta) lista.push({ clave: `prop-${p._id}`, prioridad: 2, texto: `La propuesta a ${p.cliente} está enviada hace ${n} días sin respuesta. Después contame qué pasó y por qué.` });
  }
  const orgs = (await db.plataforma.organizaciones.list({}, { sort: { nombre: 1 } })).filter((o) => o.activa !== false && !o.interna);
  for (const o of orgs) {
    const r = db.org(String(o._id));
    const [ult] = await r.bitacora.list({}, { sort: { fecha: -1 }, limit: 1 }).catch(() => []);
    const plan = await r.planes.findOne({}).catch(() => null);
    if (!ult && !plan) continue; // todavía no empezaste a trabajar con este cliente
    const desde = ult?.fecha || plan?.createdAt || o.createdAt;
    const n = dias(desde, ahora);
    if (n >= LIMITES.clienteSinNovedad) lista.push({ clave: `cliente-${o._id}`, prioridad: 3, texto: `Hace ${n} días no anotás nada de ${o.nombre}${ult ? ` (última nota: ${fechaCorta(ult.fecha)})` : ''}. ¿Le escribís o agendás una llamada?` });
  }
  for (const op of await oportunidadesAbiertas()) {
    const p = puntajeLead(op, ahora);
    if (p.cierre !== null && p.cierre < 0) lista.push({ clave: `op-${op._id}`, prioridad: 3, texto: `La oportunidad "${op.titulo}" (${op.org.nombre}) tenía fecha de cierre el ${fechaCorta(op.fechaCierreEsperada)}: definí si sigue, se gana o se pierde.` });
    else if (p.sinMov >= LIMITES.leadFrio && p.sinMov <= 60 && (op.probabilidad || 0) >= 20) lista.push({ clave: `op-${op._id}`, prioridad: 3, texto: `"${op.titulo}" (${op.org.nombre}) está al ${op.probabilidad}% y sin movimiento hace ${p.sinMov} días.` });
  }
  return lista.sort((a, b) => a.prioridad - b.prioridad).slice(0, MAX_AVISOS);
}

function textoAvisos(lista, titulo = '**Para no dejar pasar**') {
  return lista.length ? `${titulo}\n${lista.map((a) => `- ${a.texto}`).join('\n')}` : '';
}

/** Una vez por día, con el primer mensaje: Leti avisa por su cuenta lo que se está enfriando. */
export async function avisoDelDia(usuario, c, { yaMostrados = false } = {}, ahora = new Date()) {
  const dia = ymdAR(ahora);
  const [hecho] = await db.plataforma.letiAvisos.list({ usuarioId: usuario.id, dia }, { limit: 1 });
  if (hecho) return null;
  const lista = await avisos(ahora);
  await db.plataforma.letiAvisos.create({ usuarioId: usuario.id, dia, claves: lista.map((a) => a.clave) });
  if (yaMostrados || !lista.length) return null;
  return db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: `📌 Antes de que se me pase, hoy conviene mirar esto:\n${lista.map((a) => `- ${a.texto}`).join('\n')}\n\nSi querés todo junto, decime "ordená mi semana".`, estado: 'listo', accion: 'aviso' });
}

/** Para "¿qué tengo hoy?": el bloque de avisos (y cuenta como el aviso del día). */
export async function bloqueAvisos(usuario, ahora = new Date()) {
  const lista = await avisos(ahora);
  const dia = ymdAR(ahora);
  const [hecho] = await db.plataforma.letiAvisos.list({ usuarioId: usuario.id, dia }, { limit: 1 });
  if (!hecho) await db.plataforma.letiAvisos.create({ usuarioId: usuario.id, dia, claves: lista.map((a) => a.clave) });
  return textoAvisos(lista);
}

// ---------- "Ordená mi semana": todo junto, en orden ----------

async function textoSemana(usuario, c, ahora = new Date()) {
  const hasta = new Date(ahora.getTime() + 7 * DIA);
  const hoy = ymdAR(ahora);
  const items = await agenda(usuario, { hasta, ahora });
  await db.plataforma.letiConversaciones.update(c._id, { lista: { tipo: 'agenda', items: items.map((x) => ({ origen: x.origen, id: x.id, orgId: x.orgId || null, titulo: x.titulo })) } });
  const temas = await temasAbiertos();
  const misTemas = temas.filter((t) => t.quien === 'yo' && (!t.fecha || ymdAR(t.fecha) <= ymdAR(hasta)));
  const espero = temas.filter((t) => t.quien === 'cliente');
  const linea = (x, i) => `${i + 1}. ${x.titulo}${x.cliente ? ` (${x.cliente})` : ''}${x.origen === 'plan' ? ' · plan' : x.origen === 'google' ? ' · Google' : ''}`;
  const numerados = items.map((x, i) => ({ ...x, n: i }));
  const atrasado = numerados.filter((x) => x.fecha && ymdAR(x.fecha) < hoy);
  const deHoy = numerados.filter((x) => x.fecha && ymdAR(x.fecha) === hoy);
  const resto = numerados.filter((x) => x.fecha && ymdAR(x.fecha) > hoy);
  const sinFecha = numerados.filter((x) => !x.fecha);
  const porDia = {};
  for (const x of resto) (porDia[ymdAR(x.fecha)] ||= []).push(x);
  const avisosLista = (await avisos(ahora)).filter((a) => !a.clave.startsWith('tema-'));
  const leads = (await oportunidadesAbiertas()).map((op) => ({ op, ...puntajeLead(op, ahora) })).sort((a, b) => b.puntaje - a.puntaje).slice(0, 3);
  const bloques = [
    atrasado.length ? `**Atrasado (arrancá por acá)**\n${atrasado.map((x) => linea(x, x.n)).join('\n')}` : '',
    deHoy.length ? `**Hoy**\n${deHoy.map((x) => linea(x, x.n)).join('\n')}` : '',
    ...Object.keys(porDia).sort().map((d) => `**${diaSemana(porDia[d][0].fecha).replace(/^./, (l) => l.toUpperCase())} ${fechaCorta(porDia[d][0].fecha)}**\n${porDia[d].map((x) => linea(x, x.n)).join('\n')}`),
    sinFecha.length ? `**Sin fecha**\n${sinFecha.map((x) => linea(x, x.n)).join('\n')}` : '',
    misTemas.length ? `**Compromisos tuyos de las reuniones**\n${misTemas.map((t) => `- ${t.texto} (${t.cliente})${t.fecha ? ` · ${cuandoTexto(t.fecha, false)}` : ''}`).join('\n')}` : '',
    espero.length ? `**Esperando a los clientes**\n${espero.map((t) => `- ${t.cliente}: ${t.texto}${t.fecha ? ` · ${cuandoTexto(t.fecha, false)}` : ''}`).join('\n')}` : '',
    leads.length ? `**Leads para empujar**\n${leads.map((x) => `- ${lineaLead(x.op, true, ahora)}`).join('\n')}` : '',
    textoAvisos(avisosLista, '**Se está enfriando**'),
  ].filter(Boolean);
  if (!bloques.length) return 'Tu semana está libre: no tenés nada agendado, ni temas abiertos, ni leads para empujar. Buen momento para prospectar. 🙂';
  return `Tu semana, en orden:\n\n${bloques.join('\n\n')}\n\nPodés decirme "marcá como hecha la 1", "pasá la 3 al jueves" o "cerrá el tema de …".`;
}

/** Ejecuta el pedido. Devuelve el texto de la respuesta. */
export async function atender(usuario, c, pedido) {
  switch (pedido.tipo) {
    case 'temas': return textoTemas(c, pedido.cliente);
    case 'tema_cerrar': return cerrarTema(c, pedido.que);
    case 'temas_cerrar_todos': {
      const org = await clienteDeLaCharla(pedido.cliente, []);
      if (!org) return `No encontré a "${pedido.cliente}" entre tus clientes de LeadFlow.`;
      const abiertos = await temasAbiertos(org._id);
      for (const x of abiertos) await db.plataforma.letiTemas.update(x._id, { estado: 'cerrado', cerradoEn: new Date() });
      return abiertos.length ? `Listo, cerré los ${abiertos.length} temas abiertos de **${org.nombre}**.` : `**${org.nombre}** no tenía temas abiertos.`;
    }
    case 'tema_nuevo': return nuevoTema(c, pedido);
    case 'leads': return textoLeads(pedido.cliente);
    case 'avisos': {
      const lista = await avisos();
      return lista.length ? `${textoAvisos(lista)}\n\nSi querés todo junto, decime "ordená mi semana".` : 'Nada se está enfriando: no hay temas vencidos, propuestas sin respuesta ni clientes o leads quietos. 🙂';
    }
    case 'semana': return textoSemana(usuario, c);
    default: return '';
  }
}

/** Resultado de la PC: los compromisos de una minuta. */
export async function resultado(trabajo, respuesta) {
  const r = trabajo.ref || {};
  if (!r.temas) return;
  const abiertos = await temasAbiertos(r.organizacionId);
  const ya = new Set(abiertos.map((x) => sinAcentos(x.texto)));
  const nuevos = [];
  for (const t of leerTemas(respuesta, r.base ? new Date(r.base) : new Date())) {
    if (r.conFechas === false) t.fecha = null; // la minuta no dice cuándo: no se inventa una fecha
    if (ya.has(sinAcentos(t.texto))) continue;
    ya.add(sinAcentos(t.texto));
    nuevos.push(await db.plataforma.letiTemas.create({ organizacionId: r.organizacionId, cliente: r.cliente, ...t, origen: 'minuta', refId: r.refId }));
  }
  if (!r.conversacionId) return;
  const c = await db.plataforma.letiConversaciones.get(r.conversacionId).catch(() => null);
  if (!c) return;
  if (!nuevos.length) {
    await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: `En la minuta de **${r.cliente}** no encontré compromisos concretos para el seguimiento. Si hay alguno, decime "anotá un tema con ${r.cliente}: …".`, estado: 'listo', accion: 'seguimiento' });
    return;
  }
  await guardarLista(c, nuevos);
  await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: `De la minuta con **${r.cliente}** anoté para el seguimiento:\n${nuevos.map((x, i) => lineaTema(x, i, false)).join('\n')}\n\nTe los recuerdo cuando se venzan. Si alguno está mal, decime "cerrá el tema 2".`, estado: 'listo', accion: 'seguimiento' });
}

// Cada minuta guardada (desde el chat o desde la bitácora del cliente) → compromisos al seguimiento
alCambio(async (e) => {
  if (e.tipo !== 'bitacora' || e.entrada?.tipo !== 'reunion' || String(e.entrada.texto || '').length < 30) return;
  const org = await db.plataforma.organizaciones.get(e.organizacionId).catch(() => null);
  if (org) await encolarTemas({ org, entrada: e.entrada, conversacionId: e.conversacionId });
});

// Cada oportunidad que se gana o se pierde → una lección de ventas
alCerrar(async (e) => {
  const op = e.oportunidad;
  const org = await db.plataforma.organizaciones.get(e.organizacionId).catch(() => null);
  if (!org || !op) return;
  const rubro = await rubroDe(org);
  const acts = await e.db.actividades.list({ oportunidadId: op._id }, { sort: { fecha: 1 }, limit: 50 }).catch(() => []);
  const etapas = (op.historialEtapas || []).filter((h) => !String(h.etapa).startsWith('_')).map((h) => `${h.etapa} (${fechaCorta(h.fecha)})`).join(' → ');
  const resumenActs = acts.map((a) => `${a.tipo}${a.resultado ? ` ${a.resultado.replace('_', ' ')}` : ''}: ${recortar(a.asunto, 80)}`).join('; ');
  const texto = `Cliente: ${org.nombre}${rubro ? ` (rubro: ${rubro})` : ''}. Oportunidad de venta ${op.estado.toUpperCase()}: "${op.titulo}"${op.empresaNombre || op.contactoNombre ? ` con ${op.empresaNombre || op.contactoNombre}` : ''}.
Valor estimado: ${plata(op.valorEstimado)}. Duró ${Math.max(0, dias(op.createdAt, new Date(op.fechaCierre || Date.now())))} días.
Etapas: ${etapas || '-'}.
${op.estado === 'perdida' ? `Motivo de la pérdida: ${op.motivoPerdida || '-'}.\n` : ''}Actividades (${acts.length}): ${resumenActs || 'ninguna registrada'}.
${op.notas ? `Notas: ${recortar(op.notas, 600)}` : ''}
Sacá lecciones de ventas: qué hizo que se ganara o se perdiera, y qué conviene hacer distinto con los próximos leads.`;
  await encolarFicha({ org, rubro, origen: 'oportunidad', refId: String(op._id), texto });
});
