// Propuestas que aprenden. Leti no escribe la propuesta "linda" (eso se hace afuera, con otra IA): arma el
// contenido —objetivos, alcance, qué queda afuera, entregables, riesgos— con todo lo que sabe del cliente
// (plan, minutas, diagnóstico, embudo) y con lo que aprendió de las propuestas y los planes anteriores.
//
// Cómo aprende (todo en la PC, en segundo plano, sin nube):
// - Cada vez que pasa algo con un cliente (una propuesta aceptada o rechazada, una minuta de reunión,
//   una decisión, un plan que cierra), Qwen escribe una FICHA: qué pasó y qué lecciones deja.
// - Cada 3 fichas nuevas de un rubro, Qwen junta lo que se repite en REGLAS de ese rubro.
// - Las reglas se ven y se corrigen en Plataforma → Agente IA. Las que corrige el consultor no se pisan.
// - Al armar o revisar una propuesta, Leti usa las reglas y las fichas del rubro, y dice en qué se basó.
import { db } from '../store/index.js';
import * as nodo from './nodoIA.js';
import { clienteDeLaCharla, ctxDe } from './letiCRM.js';
import { agregarBitacora, alCambio } from './consultoria.js';
import { metricas, textoMetricas } from './letiDiagnostico.js';
import { ESTADOS_PROPUESTA } from '../models/LetiPropuesta.js';
import { badRequest, noEncontrado } from '../utils/errores.js';

const sinAcentos = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const recortar = (t, n) => (String(t || '').length > n ? `${String(t).slice(0, n - 1)}…` : String(t || ''));
const FICHAS_PARA_REGLAS = 3;
const SECCIONES = { OBJETIVOS: 'objetivos', ALCANCE: 'alcance', 'FUERA DE ALCANCE': 'fueraDeAlcance', ENTREGABLES: 'entregables', 'RIESGOS Y SUPUESTOS': 'riesgos', 'BASADO EN': 'basadoEn' };

// ---------- Pedidos ----------

const ARMAR = /^(?:arma(?:me)?|arma\s+me|prepara(?:me)?|hace(?:me)?|redacta(?:me)?|propone(?:me)?|escribi(?:me)?|genera(?:me)?)\s+(?:los\s+|el\s+|la\s+|una\s+)?(?:objetivos(?:\s+y\s+(?:el\s+)?alcance)?|alcance(?:\s+y\s+(?:los\s+)?objetivos)?|propuesta(?:\s+(?:comercial|de\s+consultoria))?)\s+(?:para|de|a|del|al)\s+(.+)$/;
const REVISAR = /^(?:revisa(?:me)?|mejora(?:me)?|analiza(?:me)?|corregi(?:me)?|critica(?:me)?)\s+(?:la\s+)?(?:ultima\s+)?propuesta\s+(?:para|de|a|del|al)\s+(.+)$/;
const ESTADO = /^(?:la\s+)?propuesta\s+(?:para|de|a|del|al)\s+(.+?)\s+(?:fue|quedo|ya\s+(?:fue|quedo)|esta|la)\s+(aceptada|aceptaron|rechazada|rechazaron|ajustada|ajustaron|enviada|mande|envie|presentada|presente)\b\s*(.*)$/;
const ESTADO2 = /^(.+?)\s+(acepto|aceptaron|rechazo|rechazaron|pidio\s+ajustar|pidieron\s+ajustar|pidio\s+cambios|pidieron\s+cambios)\s+(?:la\s+)?propuesta\b\s*(.*)$/;
const ENVIE = /^(?:le\s+)?(?:mande|envie|presente)\s+(?:la\s+)?propuesta\s+(?:a|para)\s+(.+)$/;
const APRENDIDO = /^(?:que\s+(?:aprendiste|sabes|lecciones\s+tenes|reglas\s+tenes)|mostra(?:me)?\s+(?:lo\s+que\s+aprendiste|las\s+reglas|los\s+aprendizajes))(?:\s+(?:de|sobre|con|para)\s+(.+))?$/;
const MINUTA = /^(?:minuta(?:\s+de\s+(?:la\s+)?reunion)?|reunion|notas?\s+de\s+(?:la\s+)?reunion|resumen\s+de\s+(?:la\s+)?reunion)\s+(?:con|de|del)\s+([^:\n]+?)\s*(?::|\n|$)/;

const NORMAL_ESTADO = { aceptada: 'aceptada', aceptaron: 'aceptada', acepto: 'aceptada', rechazada: 'rechazada', rechazaron: 'rechazada', rechazo: 'rechazada', ajustada: 'ajustada', ajustaron: 'ajustada', enviada: 'enviada', mande: 'enviada', envie: 'enviada', presentada: 'enviada', presente: 'enviada' };

/** Reconoce los pedidos de propuestas, aprendizajes y minutas. Devuelve { tipo, cliente, … } o null. */
export function interpretar(textoOriginal = '') {
  const original = String(textoOriginal).trim();
  const primera = original.split('\n')[0];
  const t = sinAcentos(primera).replace(/^(?:(?:hola\s+)?lett?[iy]|che|dale)[\s,:]+/, '').replace(/[¿?¡!.]+$/g, '').replace(/^[¿¡]+/, '').trim();
  if (!t) return null;
  const minuta = MINUTA.exec(t);
  if (minuta) {
    const resto = original.slice(original.indexOf('\n') >= 0 ? original.indexOf('\n') + 1 : original.length).trim()
      || original.replace(/^[^:]*:/, '').trim();
    if (resto.length >= 20) return { tipo: 'minuta', cliente: minuta[1].trim(), texto: resto.slice(0, 5000) };
  }
  if (t.length > 300) return null;
  const notaOriginal = () => (/\b(?:porque|por\s+qu[eé]|ya\s+que|dijo\s+que|dijeron\s+que)\s+([\s\S]+)$/i.exec(original)?.[1] || '').trim().slice(0, 500);
  let m = ARMAR.exec(t);
  if (m) return { tipo: 'armar', cliente: m[1].trim() };
  m = REVISAR.exec(t);
  if (m) return { tipo: 'revisar', cliente: m[1].trim() };
  m = ESTADO.exec(t);
  if (m) return { tipo: 'estado', cliente: m[1].trim(), estado: NORMAL_ESTADO[m[2]], nota: notaOriginal() || m[3].trim() };
  m = ENVIE.exec(t);
  if (m) return { tipo: 'estado', cliente: m[1].trim(), estado: 'enviada', nota: '' };
  m = ESTADO2.exec(t);
  if (m) {
    const verbo = m[2].replace(/\s+.*/, '');
    const estado = /^acept/.test(verbo) ? 'aceptada' : /^rechaz/.test(verbo) ? 'rechazada' : 'ajustada';
    return { tipo: 'estado', cliente: m[1].trim(), estado, nota: notaOriginal() || m[3].trim() };
  }
  m = APRENDIDO.exec(t);
  if (m) return { tipo: 'aprendido', filtro: (m[1] || '').trim() };
  return null;
}

// ---------- Contexto del cliente (todo lo que Qwen puede leer) ----------

export async function rubroDe(org) {
  const v = org.verticalCodigo ? await db.plataforma.verticales.findOne({ codigo: org.verticalCodigo }).catch(() => null) : null;
  return v?.nombre || org.verticalCodigo || '';
}

/** Plan, minutas, diagnóstico, embudo y propuestas anteriores del cliente, en pocas líneas. */
export async function contextoCliente(org) {
  const r = db.org(String(org._id));
  const partes = [];
  const plan = await r.planes.findOne({}).catch(() => null);
  if (plan) {
    const fases = (plan.fases || []).map((f) => `${f.nombre} (${(f.tareas || []).filter((x) => x.estado === 'hecha').length}/${(f.tareas || []).length} hechas)`).join('; ');
    partes.push(`Plan de trabajo (${plan.estado}): ${recortar(plan.titulo, 120)}. ${plan.objetivo ? `Objetivo: ${recortar(plan.objetivo, 300)}. ` : ''}${plan.alcance ? `Alcance: ${recortar(plan.alcance, 300)}. ` : ''}${fases ? `Fases: ${recortar(fases, 500)}.` : ''}${plan.conclusiones ? ` Conclusiones al cerrar: ${recortar(plan.conclusiones, 400)}` : ''}`);
  }
  const bitacora = await r.bitacora.list({}, { sort: { fecha: -1 }, limit: 6 }).catch(() => []);
  if (bitacora.length) partes.push(`Minutas y notas recientes:\n${bitacora.map((b) => `- (${b.tipo}, ${new Date(b.fecha).toLocaleDateString('es-AR')}) ${recortar(b.texto.replace(/\s+/g, ' '), 300)}`).join('\n')}`);
  try { partes.push(`Números comerciales del cliente (de LeadFlow):\n${recortar(textoMetricas(await metricas(org._id)), 1200)}`); } catch { /* sin datos comerciales */ }
  const previas = await db.plataforma.letiPropuestas.list({ organizacionId: String(org._id) }, { sort: { createdAt: -1 }, limit: 2 });
  for (const p of previas) {
    const ultima = p.historial?.at(-1);
    partes.push(`Propuesta anterior (${p.estado}${ultima?.nota ? `: ${recortar(ultima.nota, 160)}` : ''}): objetivos ${recortar(p.objetivos.join('; '), 300)}.`);
  }
  return recortar(partes.join('\n\n'), 3500);
}

/** Reglas activas del rubro (y las generales) y las lecciones más recientes del rubro. */
export async function aprendizajesPara(rubro) {
  const reglas = (await db.plataforma.letiAprendizajes.list({ tipo: 'regla', activa: true }, { sort: { createdAt: -1 }, limit: 200 }))
    .filter((x) => !x.rubro || sinAcentos(x.rubro) === sinAcentos(rubro)).slice(0, 12);
  const fichas = (await db.plataforma.letiAprendizajes.list({ tipo: 'ficha', activa: true }, { sort: { createdAt: -1 }, limit: 60 }))
    .filter((x) => sinAcentos(x.rubro) === sinAcentos(rubro)).slice(0, 5);
  return { reglas, fichas };
}

function textoAprendizajes({ reglas, fichas }) {
  const l = [];
  if (reglas.length) l.push(`Reglas aprendidas (respetalas):\n${reglas.map((x) => `- ${x.texto}`).join('\n')}`);
  if (fichas.length) l.push(`Lecciones de casos parecidos:\n${fichas.map((f) => `- ${f.cliente} (${f.origen}): ${f.lecciones.slice(0, 3).join(' / ')}`).join('\n')}`);
  return recortar(l.join('\n\n'), 1500);
}

// ---------- Instrucciones para Qwen (formato fijo: el código lo lee) ----------

const INSTR_ARMAR = `Sos Leti, la asistente de Paulo, consultor (marca Revoluxia). Armá el CONTENIDO de una propuesta de consultoría: no el diseño ni el texto de venta.
Usá solo lo que está en los datos del cliente y en los aprendizajes; si falta un dato, decilo en RIESGOS Y SUPUESTOS.
Respondé exactamente con estas secciones, cada ítem en un renglón que empieza con "- ", sin tablas ni negritas:
OBJETIVOS:
- (3 a 5 objetivos medibles: qué cambia, cuánto y para cuándo)
ALCANCE:
- (lo que se hace, concreto)
FUERA DE ALCANCE:
- (lo que NO incluye, para evitar malentendidos)
ENTREGABLES:
- (qué recibe el cliente)
RIESGOS Y SUPUESTOS:
- (lo que tiene que pasar para que funcione y lo que puede salir mal)
BASADO EN:
- (qué reglas, lecciones o datos del cliente usaste)`;

const INSTR_REVISAR = `Sos Leti, la asistente de Paulo, consultor. Revisá el contenido de esta propuesta (no el formato) con los datos del cliente y lo aprendido.
Marcá en renglones que empiezan con "- ": objetivos vagos o sin medida (y cómo medirlos), alcance ambiguo, lo que falta aclarar como fuera de alcance, riesgos no dichos, y lo que en casos parecidos hizo falta. Cerrá con "PROPUESTA MEJORADA:" y los objetivos y el alcance reescritos. Sé concreta y breve.`;

const INSTR_FICHA = `Sos Leti, la asistente de Paulo, consultor. Leé lo que pasó con un cliente y sacá aprendizajes útiles para próximas propuestas y planes.
Respondé exactamente así, sin nada más:
RESUMEN: (una o dos oraciones de qué pasó)
LECCIONES:
- (de 2 a 4 lecciones concretas y reutilizables, del tipo "en X conviene Y porque Z"; no repitas el caso, generalizá)`;

const INSTR_REGLAS = `Sos Leti, la asistente de Paulo, consultor. Con estas lecciones de varios casos de un mismo rubro, escribí las reglas que se repiten o que más sirven para armar mejores propuestas (objetivos y alcance).
Respondé solo con renglones que empiezan con "- ", de 3 a 8 reglas, cortas (menos de 25 palabras), accionables, sin repetir las reglas que ya existen.`;

/** Lee las secciones "TÍTULO:" con viñetas "- " de lo que escribió el modelo. */
export function leerSecciones(texto) {
  const salida = Object.fromEntries(Object.values(SECCIONES).map((k) => [k, []]));
  let actual = null;
  for (const linea of String(texto || '').replace(/\*\*/g, '').split('\n')) {
    const l = linea.trim();
    if (!l) continue;
    const titulo = /^#*\s*([^:\-•*][^:]{3,29}):\s*(.*)$/.exec(l);
    const clave = titulo && SECCIONES[sinAcentos(titulo[1]).toUpperCase().trim()];
    if (clave) { actual = clave; if (titulo[2]) salida[clave].push(titulo[2].replace(/^[-•*]\s*/, '')); continue; }
    if (actual && /^[-•*]|\d+[.)]\s/.test(l)) salida[actual].push(l.replace(/^(?:[-•*]|\d+[.)])\s*/, '').trim());
  }
  for (const k of Object.keys(salida)) salida[k] = salida[k].filter(Boolean).slice(0, 12).map((x) => recortar(x, 300));
  return salida;
}

export function leerFicha(texto) {
  const t = String(texto || '').replace(/\*\*/g, '');
  const resumen = /RESUMEN:\s*(.+)/i.exec(t)?.[1]?.trim() || '';
  const parte = /LECCIONES:\s*([\s\S]*)$/i.exec(t)?.[1] || t;
  const lecciones = parte.split('\n').map((l) => l.trim()).filter((l) => /^[-•*]|\d+[.)]\s/.test(l)).map((l) => recortar(l.replace(/^(?:[-•*]|\d+[.)])\s*/, ''), 300)).filter(Boolean).slice(0, 6);
  return { resumen: recortar(resumen, 400), lecciones };
}

// ---------- Acciones ----------

async function mensajePendiente(c, avance) {
  return db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: '', estado: 'pendiente', accion: 'propuesta', avance });
}

function textoPropuesta(p) {
  const bloque = (t, xs) => (xs.length ? `**${t}**\n${xs.map((x) => `- ${x}`).join('\n')}` : '');
  return [bloque('Objetivos', p.objetivos), bloque('Alcance', p.alcance), bloque('Fuera de alcance', p.fueraDeAlcance), bloque('Entregables', p.entregables), bloque('Riesgos y supuestos', p.riesgos), bloque('Basado en', p.basadoEn)].filter(Boolean).join('\n\n');
}

/** Atiende un pedido ya interpretado. Devuelve { texto } (al instante) o { pendiente: true } (lo hace la PC). */
export async function atender(usuario, c, pedido) {
  if (pedido.tipo === 'aprendido') return { texto: await textoAprendido(pedido.filtro) };
  const recientes = await db.plataforma.letiMensajes.list({ conversacionId: c._id }, { sort: { createdAt: -1 }, limit: 6 });
  // Si nombraste un cliente, se busca SOLO ese: nunca se usa otro de la charla (no se mezclan minutas de clientes)
  const org = await clienteDeLaCharla(pedido.cliente || '', pedido.cliente ? [] : recientes);
  if (!org) {
    const nombre = String(pedido.cliente).replace(/(^|\s)(\p{L})/gu, (_, e, l) => e + l.toUpperCase());
    if (pedido.tipo === 'minuta') return { texto: `**${nombre}** no está entre tus clientes de LeadFlow, así que no guardé la minuta (para no mezclarla con la de otro cliente).\n\nCrealo en **Plataforma → Nueva organización** (por ejemplo con el nombre de su negocio) y volvé a mandarme la minuta con ese nombre: "Minuta de reunión con <nombre>: …". El texto queda acá arriba para copiarlo.` };
    return { texto: `No encontré a "${nombre}" entre tus clientes de LeadFlow. Decime el nombre como figura en Plataforma, o crealo en **Plataforma → Nueva organización**.` };
  }
  const rubro = await rubroDe(org);

  if (pedido.tipo === 'minuta') {
    await agregarBitacora({ ...ctxDe(usuario, org), conversacionId: String(c._id) }, { tipo: 'reunion', texto: pedido.texto });
    return { texto: `Guardé la minuta en la bitácora de **${org.nombre}**. La leo en segundo plano: saco los compromisos para el seguimiento y lo que sirva para las próximas propuestas. Te aviso acá.` };
  }

  if (pedido.tipo === 'estado') {
    let p = (await db.plataforma.letiPropuestas.list({ organizacionId: String(org._id) }, { sort: { createdAt: -1 }, limit: 1 }))[0];
    const evento = { fecha: new Date(), estado: pedido.estado, nota: recortar(pedido.nota, 500) };
    if (!p) p = await db.plataforma.letiPropuestas.create({ organizacionId: String(org._id), cliente: org.nombre, rubro, titulo: `Propuesta a ${org.nombre}`, estado: pedido.estado, historial: [evento], origen: 'manual' });
    else p = await db.plataforma.letiPropuestas.update(p._id, { estado: pedido.estado, historial: [...(p.historial || []), evento] });
    const aprende = ['aceptada', 'rechazada', 'ajustada'].includes(pedido.estado);
    if (aprende) await encolarFicha({ org, rubro, origen: 'propuesta', refId: String(p._id), texto: `Propuesta a ${org.nombre} (${rubro || 'sin rubro'}).\n${textoPropuesta(p) || '(sin el detalle de la propuesta)'}\nQué pasó: ${p.historial.map((h) => `${new Date(h.fecha).toLocaleDateString('es-AR')} ${h.estado}${h.nota ? `: ${h.nota}` : ''}`).join(' · ')}` });
    const pedirPorque = aprende && !pedido.nota ? ` Si me contás **por qué** (por ejemplo: "la propuesta de ${org.nombre} fue ${pedido.estado} porque…"), aprendo mucho más.` : '';
    return { texto: `Anotado: la propuesta de **${org.nombre}** quedó **${pedido.estado}**.${aprende ? ' Saco los aprendizajes en segundo plano.' : ''}${pedirPorque}` };
  }

  const contexto = await contextoCliente(org);
  const aprendido = await aprendizajesPara(rubro);

  if (pedido.tipo === 'armar') {
    const m = await mensajePendiente(c, `Armando objetivos y alcance de ${org.nombre} con ${aprendido.reglas.length} regla(s) y ${aprendido.fichas.length} caso(s) parecido(s). Lo hago en segundo plano: puede tardar unos minutos, te aviso acá.`);
    const t = await nodo.encolar({
      tipo: nodo.TIPO_LETI,
      entrada: { sistema: INSTR_ARMAR, mensajes: [{ role: 'user', content: `Cliente: ${org.nombre}${rubro ? ` (rubro: ${rubro})` : ''}.\n\n${contexto || '(No hay más datos del cliente en LeadFlow.)'}\n\n${textoAprendizajes(aprendido) || '(Todavía no hay aprendizajes de este rubro.)'}\n\nArmá los objetivos y el alcance de la propuesta.` }], maxTokens: 1400, biblioteca: 'auto', pregunta: `objetivos alcance propuesta consultoría ${rubro}`.slice(0, 300) },
      ref: { propuesta: 'armar', mensajeId: String(m._id), conversacionId: String(c._id), organizacionId: String(org._id), cliente: org.nombre, rubro },
    });
    await db.plataforma.letiMensajes.update(m._id, { trabajoId: String(t._id) });
    return { pendiente: true };
  }

  if (pedido.tipo === 'revisar') {
    const p = (await db.plataforma.letiPropuestas.list({ organizacionId: String(org._id) }, { sort: { createdAt: -1 }, limit: 1 }))[0];
    if (!p || !p.objetivos.length) return { texto: `No tengo una propuesta de **${org.nombre}** con contenido. Pedime "armá los objetivos y el alcance para ${org.nombre}", o pegá la propuesta y decime "revisá la propuesta de ${org.nombre}".` };
    const m = await mensajePendiente(c, `Revisando la propuesta de ${org.nombre} con lo aprendido. Lo hago en segundo plano: te aviso acá.`);
    const t = await nodo.encolar({
      tipo: nodo.TIPO_LETI,
      entrada: { sistema: INSTR_REVISAR, mensajes: [{ role: 'user', content: `Cliente: ${org.nombre}${rubro ? ` (rubro: ${rubro})` : ''}.\n\n${contexto}\n\n${textoAprendizajes(aprendido)}\n\nLa propuesta:\n${textoPropuesta(p)}` }], maxTokens: 1400, biblioteca: 'no' },
      ref: { propuesta: 'revisar', mensajeId: String(m._id), conversacionId: String(c._id), organizacionId: String(org._id), cliente: org.nombre },
    });
    await db.plataforma.letiMensajes.update(m._id, { trabajoId: String(t._id) });
    return { pendiente: true };
  }
  return { texto: 'No entendí el pedido de la propuesta.' };
}

async function textoAprendido(filtro = '') {
  const f = sinAcentos(filtro);
  const todo = await db.plataforma.letiAprendizajes.list({ activa: true }, { sort: { createdAt: -1 }, limit: 300 });
  const sirve = (x) => !f || sinAcentos(x.rubro).includes(f) || sinAcentos(x.cliente).includes(f) || f.includes(sinAcentos(x.cliente)) || (/propuesta/.test(f) && x.origen === 'propuesta');
  const reglas = todo.filter((x) => x.tipo === 'regla' && sirve(x));
  const fichas = todo.filter((x) => x.tipo === 'ficha' && sirve(x)).slice(0, 6);
  if (!reglas.length && !fichas.length) return `Todavía no aprendí nada${filtro ? ` sobre "${filtro}"` : ''}. Aprendo cuando me contás qué pasó con una propuesta ("la propuesta de X fue aceptada porque…"), cuando me pasás una minuta ("minuta de reunión con X: …") o cuando cerrás un plan.`;
  return [reglas.length ? `**Reglas que sigo${filtro ? ` (${filtro})` : ''}**\n${reglas.map((r) => `- ${r.texto}${r.rubro ? ` · ${r.rubro}` : ''}`).join('\n')}` : '',
    fichas.length ? `**Últimos casos**\n${fichas.map((x) => `- ${x.cliente} (${x.origen}, ${new Date(x.createdAt).toLocaleDateString('es-AR')}): ${x.lecciones.slice(0, 2).join(' / ')}`).join('\n')}` : '',
    'Las podés corregir o borrar en Plataforma → Agente IA → Lo que Leti aprendió.'].filter(Boolean).join('\n\n');
}

// ---------- Aprendizaje en segundo plano ----------

export async function encolarFicha({ org, rubro, origen, refId = '', texto }) {
  return nodo.encolar({
    tipo: nodo.TIPO_LETI,
    entrada: { sistema: INSTR_FICHA, mensajes: [{ role: 'user', content: recortar(texto, 4000) }], maxTokens: 500, biblioteca: 'no' },
    ref: { aprendizaje: true, organizacionId: String(org._id), cliente: org.nombre, rubro: rubro || '', origen, refId },
  });
}

async function quizasReglas(rubro) {
  const ultimaRegla = (await db.plataforma.letiAprendizajes.list({ tipo: 'regla', rubro }, { sort: { createdAt: -1 }, limit: 1 }))[0];
  const desde = ultimaRegla ? new Date(ultimaRegla.createdAt) : new Date(0);
  const fichas = (await db.plataforma.letiAprendizajes.list({ tipo: 'ficha', rubro, activa: true }, { sort: { createdAt: -1 }, limit: 30 }));
  if (fichas.filter((f) => new Date(f.createdAt) > desde).length < FICHAS_PARA_REGLAS) return;
  const existentes = await db.plataforma.letiAprendizajes.list({ tipo: 'regla', rubro, activa: true }, { limit: 50 });
  await nodo.encolar({
    tipo: nodo.TIPO_LETI,
    entrada: { sistema: INSTR_REGLAS, mensajes: [{ role: 'user', content: recortar(`Rubro: ${rubro || 'general'}.\nReglas que ya existen:\n${existentes.map((r) => `- ${r.texto}`).join('\n') || '(ninguna)'}\n\nLecciones de los casos:\n${fichas.map((f) => f.lecciones.map((l) => `- ${l}`).join('\n')).join('\n')}`, 4000) }], maxTokens: 500, biblioteca: 'no' },
    ref: { reglas: true, rubro },
  });
}

/** Resultado de un trabajo de Leti que es de propuestas o de aprendizaje. */
export async function resultado(trabajo, respuesta) {
  const r = trabajo.ref || {};
  if (r.aprendizaje) {
    const { resumen, lecciones } = leerFicha(respuesta);
    if (!lecciones.length) return;
    await db.plataforma.letiAprendizajes.create({ tipo: 'ficha', organizacionId: r.organizacionId, cliente: r.cliente, rubro: r.rubro, origen: r.origen, refId: r.refId, texto: resumen, lecciones });
    await quizasReglas(r.rubro);
    return;
  }
  if (r.reglas) {
    const nuevas = String(respuesta || '').split('\n').map((l) => l.trim()).filter((l) => /^[-•*]|\d+[.)]\s/.test(l)).map((l) => recortar(l.replace(/^(?:[-•*]|\d+[.)])\s*/, '').replace(/\*\*/g, ''), 240)).filter((l) => l.length > 8).slice(0, 8);
    if (!nuevas.length) return;
    // Las reglas automáticas del rubro se reemplazan; las que corrigió el consultor quedan
    for (const vieja of await db.plataforma.letiAprendizajes.list({ tipo: 'regla', rubro: r.rubro, editada: false }, { limit: 100 })) await db.plataforma.letiAprendizajes.remove(vieja._id);
    for (const texto of nuevas) await db.plataforma.letiAprendizajes.create({ tipo: 'regla', rubro: r.rubro, texto, origen: 'fichas' });
    return;
  }
  const m = r.mensajeId && await db.plataforma.letiMensajes.get(r.mensajeId);
  if (!m || m.estado !== 'pendiente') return;
  const segundos = trabajo.createdAt ? Math.round((Date.now() - new Date(trabajo.createdAt)) / 1000) : null;
  if (r.propuesta === 'armar') {
    const s = leerSecciones(respuesta);
    if (!s.objetivos.length) {
      await db.plataforma.letiMensajes.update(m._id, { estado: 'listo', avance: '', parcial: '', segundos, texto: `No me salió con el formato esperado, te dejo lo que escribí:\n\n${recortar(respuesta, 4000)}` });
      return;
    }
    const p = await db.plataforma.letiPropuestas.create({ organizacionId: r.organizacionId, cliente: r.cliente, rubro: r.rubro, titulo: `Propuesta a ${r.cliente}`, ...s, estado: 'borrador', historial: [{ fecha: new Date(), estado: 'borrador', nota: 'Armada por Leti' }], origen: 'leti' });
    await db.plataforma.letiMensajes.update(m._id, { estado: 'listo', avance: '', parcial: '', segundos, texto: `**Objetivos y alcance para ${r.cliente}**\n\n${textoPropuesta(p)}\n\nLa guardé como **borrador**. Cuando la mandes, decime "mandé la propuesta a ${r.cliente}", y después si la aceptaron, la rechazaron o pidieron ajustes, y por qué: así aprendo para la próxima.` });
    return;
  }
  if (r.propuesta === 'revisar') {
    await db.plataforma.letiMensajes.update(m._id, { estado: 'listo', avance: '', parcial: '', segundos, texto: `**Revisión de la propuesta de ${r.cliente}**\n\n${recortar(respuesta, 5000)}` });
  }
}

// Lo que pasa en LeadFlow con un cliente también enseña: minutas, decisiones, riesgos, avances y planes cerrados
alCambio(async (e) => {
  const org = await db.plataforma.organizaciones.get(e.organizacionId).catch(() => null);
  if (!org) return;
  const rubro = await rubroDe(org);
  if (e.tipo === 'bitacora' && ['reunion', 'decision', 'riesgo', 'avance'].includes(e.entrada?.tipo) && String(e.entrada.texto || '').length >= 40) {
    await encolarFicha({ org, rubro, origen: e.entrada.tipo, refId: String(e.entrada._id), texto: `Cliente: ${org.nombre}${rubro ? ` (rubro: ${rubro})` : ''}. ${e.entrada.tipo === 'reunion' ? 'Minuta de reunión' : `Nota de ${e.entrada.tipo}`}:\n${e.entrada.texto}` });
  }
  if (e.tipo === 'plan_cerrado' && e.plan) {
    const p = e.plan;
    const metas = (p.metas || []).map((x) => `${x.nombre || x.metrica || ''}: objetivo ${x.objetivo ?? '?'}, logrado ${x.actual ?? x.resultado ?? '?'}`).join('; ');
    await encolarFicha({ org, rubro, origen: 'plan', refId: String(p._id), texto: `Cliente: ${org.nombre}${rubro ? ` (rubro: ${rubro})` : ''}. Plan de trabajo cerrado: ${p.titulo}. Objetivo: ${p.objetivo || '-'}. Alcance: ${p.alcance || '-'}. ${metas ? `Metas: ${metas}. ` : ''}Fases: ${(p.fases || []).map((f) => `${f.nombre} (${(f.tareas || []).filter((x) => x.estado === 'hecha').length}/${(f.tareas || []).length} hechas)`).join('; ')}. Conclusiones: ${p.conclusiones || '-'}` });
  }
});

// ---------- Plataforma → Agente IA: ver y corregir lo aprendido ----------

export async function listar() {
  const [reglas, fichas, propuestas] = await Promise.all([
    db.plataforma.letiAprendizajes.list({ tipo: 'regla' }, { sort: { rubro: 1, createdAt: -1 }, limit: 200 }),
    db.plataforma.letiAprendizajes.list({ tipo: 'ficha' }, { sort: { createdAt: -1 }, limit: 30 }),
    db.plataforma.letiPropuestas.list({}, { sort: { updatedAt: -1 }, limit: 30 }),
  ]);
  return { reglas, fichas, propuestas: propuestas.map((p) => ({ _id: p._id, cliente: p.cliente, estado: p.estado, objetivos: p.objetivos.length, actualizada: p.updatedAt, nota: p.historial?.at(-1)?.nota || '' })) };
}

export async function guardarRegla(id, body = {}) {
  const textoRegla = String(body.texto ?? '').trim();
  if (textoRegla.length < 5 || textoRegla.length > 300) throw badRequest('La regla tiene que tener entre 5 y 300 caracteres.');
  const datos = { texto: textoRegla, rubro: String(body.rubro || '').trim().slice(0, 60), activa: body.activa !== false, editada: true };
  if (!id) return db.plataforma.letiAprendizajes.create({ tipo: 'regla', origen: 'consultor', ...datos });
  const r = await db.plataforma.letiAprendizajes.get(id);
  if (!r || r.tipo !== 'regla') throw noEncontrado('Regla no encontrada.');
  return db.plataforma.letiAprendizajes.update(id, datos);
}

export async function borrarAprendizaje(id) {
  if (!await db.plataforma.letiAprendizajes.remove(id)) throw noEncontrado('No encontrado.');
  return { ok: true };
}

export async function cambiarEstadoPropuesta(id, body = {}) {
  if (!ESTADOS_PROPUESTA.includes(body.estado)) throw badRequest('Estado inválido.');
  const p = await db.plataforma.letiPropuestas.get(id);
  if (!p) throw noEncontrado('Propuesta no encontrada.');
  return db.plataforma.letiPropuestas.update(id, { estado: body.estado, historial: [...(p.historial || []), { fecha: new Date(), estado: body.estado, nota: String(body.nota || '').slice(0, 500) }] });
}
