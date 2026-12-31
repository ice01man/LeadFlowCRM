// Leti: la asistente personal del consultor. Es un agente de la plataforma (no de un cliente):
// los mensajes se guardan acá y los responde la PC de IA, que queda escuchando todo el tiempo.
import { db } from '../store/index.js';
import { badRequest, noEncontrado, texto as validarTexto } from '../utils/errores.js';
import * as nodo from './nodoIA.js';
import * as musica from './musica.js';
import * as recuerdos from './letiRecuerdos.js';
import * as leadflow from './letiLeadflow.js';
import * as letiFinanzas from './letiFinanzas.js';
import * as excel from './finanzasExcel.js';
import fs from 'node:fs';
import * as letiAcciones from './letiAcciones.js';
import * as letiPlan from './letiPlan.js';
import * as letiCRM from './letiCRM.js';
import * as letiPC from './letiPC.js';
import * as diagnostico from './letiDiagnostico.js';
import * as letiPropuestas from './letiPropuestas.js';
import * as seguimiento from './letiSeguimiento.js';
import * as recetas from './letiRecetas.js';
import * as letiClima from './letiClima.js';
import * as letiGmail from './letiGmail.js';
import * as letiArchivos from './letiArchivos.js';
import * as letiNavegar from './letiNavegar.js';
import * as letiCompras from './letiCompras.js';
import { REGLA_EXTERNO } from './letiExterno.js';

const MAX_HISTORIAL = 16;          // mensajes anteriores que se le mandan a la PC como contexto
const MAX_CARACTERES_MENSAJE = 4000; // una lista de útiles o de libros entra entera
const MAX_CARACTERES_CONTEXTO = 5000; // la PC lee ~10 tokens por segundo: cada 1000 caracteres de más son ~30 s de espera
const MAX_TOKENS_RESPUESTA = 1400; // cuando pedís detalle ("explicame más", "en detalle")
const MAX_TOKENS_CORTA = 450;      // de entrada: respuesta corta (la PC escribe unas 4 palabras por segundo)
/** ¿Pidió una respuesta larga? */
export const pideDetalle = (t) => /\b(?:explica(?:me)?\s+(?:mas|mejor|en\s+detalle|todo|paso\s+a\s+paso)|mas\s+(?:detalle|detallado|completo|largo)|en\s+detalle|detallad[oa]|desarrolla(?:lo|me)?|ampli(?:a|alo|ame)|completo|paso\s+a\s+paso|redacta(?:me)?|escribi(?:me)?\s+(?:un|una)\s+(?:mail|correo|informe|propuesta|texto|documento|plan))\b/
  .test(String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());
const MAX_INSTRUCCIONES = 2000;

const fechaDia = (d) => new Intl.DateTimeFormat('es-AR', { dateStyle: 'full', timeZone: 'America/Argentina/Buenos_Aires' }).format(d);
const fechaLarga = (d) => new Intl.DateTimeFormat('es-AR', { dateStyle: 'full', timeStyle: 'short', timeZone: 'America/Argentina/Buenos_Aires' }).format(d);

/** Personalidad de Leti. Las indicaciones del consultor se suman al final. */
const VERSION_APP = (() => { try { return JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version; } catch { return ''; } })();

/** Nombre legible del modelo: "qwen3-8b" → "Qwen3 de 8.000 millones de parámetros (de Alibaba)". */
export function describirModelo(m = '') {
  const t = String(m).toLowerCase();
  const tam = /(\d+(?:\.\d+)?)b\b/.exec(t)?.[1];
  const millones = tam ? ` de ${new Intl.NumberFormat('es-AR').format(Number(tam) * 1000)} millones de parámetros` : '';
  if (/qwen/.test(t)) return `Qwen${/qwen(\d+(?:\.\d+)?)/.exec(t)?.[1] || ''}${millones} (de Alibaba)`;
  if (/llama/.test(t)) return `Llama ${/llama(\d+(?:\.\d+)?)/.exec(t)?.[1] || ''}${millones} (de Meta)`.replace(/\s+/g, ' ');
  if (/gemma/.test(t)) return `Gemma${millones} (de Google)`;
  if (/mistral/.test(t)) return `Mistral${millones}`;
  return m || 'un modelo local';
}

/** Saludos y agradecimientos: se contestan al instante, sin hacer esperar al modelo. */
export function saludoRapido(texto, nombre = '', ahora = new Date()) {
  const t = String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[¿?¡!.,;:)(]+|[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu, ' ').replace(/\s+/g, ' ').trim();
  const sinNombre = t.replace(/\b(?:lett?[iy]|leti)\b/g, '').replace(/\s+/g, ' ').trim();
  const n = (nombre || '').split(/\s+/)[0];
  const hora = Number(new Intl.DateTimeFormat('es-AR', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/Argentina/Buenos_Aires' }).format(ahora));
  const momento = hora < 13 ? 'Buen día' : hora < 20 ? 'Buenas tardes' : 'Buenas noches';
  if (/^(?:hola|holis|buenas|buen dia|buenos dias|buenas tardes|buenas noches|que tal|como va|como andas|como estas|hola como (?:estas|andas|va))(?: (?:como (?:estas|andas|va)|que tal))?$/.test(sinNombre))
    return `${momento}${n ? `, ${n}` : ''}! 😊 Acá estoy. ¿En qué te ayudo? Si querés, preguntame "¿qué tengo hoy?".`;
  if (/^(?:gracias|muchas gracias|mil gracias|genial gracias|perfecto gracias|ok gracias|dale gracias|joya|genial|perfecto|buenisimo|excelente)$/.test(sinNombre)) return '¡De nada! Cualquier cosa, acá estoy.';
  if (/^(?:chau|chao|nos vemos|hasta manana|hasta luego|buenas noches chau)$/.test(sinNombre)) return `¡Chau${n ? `, ${n}` : ''}! Que andes bien.`;
  return null;
}

/** "¿Qué versión de IA tenés?", "¿qué modelo usás?", "¿con qué IA funcionás?" */
export function preguntaModelo(texto) {
  const t = String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[¿?¡!.]+/g, '').replace(/^(?:(?:lett?[iy]|hola|che)[\s,]+)+/, '').trim();
  return t.length < 90 && /\b(?:que|cual)\s+(?:es\s+(?:tu|la)\s+)?(?:version|modelo)\s+(?:de\s+)?(?:ia|inteligencia\s+artificial|llm|tenes|usas|sos|estas\s+usando|corres)|\bque\s+(?:ia|modelo|llm)\s+(?:sos|usas|tenes|estas\s+usando)|\bcon\s+que\s+(?:ia|modelo)\s+(?:funcionas|andas|corres|trabajas|respondes)|\btu\s+version\b|\b(?:que|cual)\s+(?:es\s+la\s+)?version\s+(?:de\s+)?(?:leti|leadflow|lead\s*flow|loadflow|del\s+(?:crm|sistema|trabajador)|sos|estamos|tenemos|esta\s+instalada|hay\s+instalada)\b|\bversion(?:es)?\s+(?:de\s+)?(?:leti|leadflow|loadflow)\b|\bque\s+modelo\s+de\s+(?:ia|lenguaje)\b/.test(t);
}

/** Respuesta con los datos reales de la PC y de LeadFlow. */
export function textoModelo(n) {
  const charla = n?.leti?.modeloChat || n?.info?.modelo || '';
  const base = n?.info?.modelo || '';
  return [`Soy Leti. Converso con **${charla || 'el modelo de la PC'}**: ${describirModelo(charla)}, que corre en tu PC con Ollama, sin internet.`,
    base && base !== charla ? `Para entender pedidos y estudiar uso **${base}** (${describirModelo(base)}).` : 'Con ese mismo modelo entiendo los pedidos y estudio la biblioteca.',
    `Versiones: **Leti ${n?.info?.version || 'sin datos'}** (el trabajador de la PC) · **LeadFlow ${VERSION_APP}**.`,
    (n?.info?.modelos || []).length > 1 ? `Modelos instalados: ${n.info.modelos.join(', ')}. Lo cambiás en Plataforma → Agente IA → "Modelo con el que conversa".` : ''].filter(Boolean).join('\n');
}

export function instruccionesSistema(usuario, extra = '', ahora = new Date(), memoria = [], modelo = '') {
  const nombre = (usuario?.nombre || '').split(/\s+/)[0] || 'el consultor';
  return [
    `Sos Leti, la asistente personal de ${nombre} (consultor de Revoluxia). Sos cálida, cercana y con buena onda, como una compañera de trabajo que lo conoce: le hablás de vos, en rioplatense, y de vez en cuando lo llamás por su nombre.`,
    'Respondés claro y sin vueltas: párrafos cortos, listas solo cuando ayudan. Si la charla es casual, contestás casual y breve.',
    'De entrada respondé CORTO: hasta 2 párrafos breves o 5 viñetas, con lo más importante primero. Si Paulo pide más detalle ("explicame más", "en detalle", "paso a paso"), ahí sí extendete. Si el tema da para más, terminá ofreciendo ampliar en una frase.',
    'Sos honesta: si no sabés algo, lo decís y no inventás cifras, fechas ni citas. Para cuentas importantes, mostrá el cálculo paso a paso.',
    'Vos no navegás internet ni abrís el correo: el clima, el Gmail y el calendario los consulta el sistema aparte cuando Paulo los pide ("¿llueve mañana?", "¿tengo mails nuevos?", "¿qué tengo mañana?"). Nunca inventes el clima, mails ni eventos: si te los piden y no vienen en este mensaje, decile que lo pida así. De LeadFlow solo sabés lo que te pase el sistema en este mensaje: si te preguntan por clientes y no hay datos acá, sugerí preguntar "¿qué tengo hoy?" o "¿cómo viene" y el nombre del cliente.',
    'La música la maneja el sistema aparte: vos nunca digas que pusiste, pausaste o cerraste algo.',
    'Nunca digas que configuraste, programaste, ejecutaste, instalaste o cambiaste algo: vos solo conversás. Las acciones las hace el sistema cuando él te lo pide con frases como "cada hora revisá …", "limpiá la PC", "ejecutá: …" o "agendá …", y el sistema confirma. Si te pide algo así, decile qué frase usar.',
    `Sobre vos misma decí solo la verdad: sos Leti y funcionás con ${modelo ? describirModelo(modelo) : 'un modelo de IA'}, que corre en la PC de Paulo; no hablás con otras IAs ni con nadie más. No te entrenás: aprendés guardando apuntes de lo que estudiás de su biblioteca, las frases de música que te enseña y lo que te pide que recuerdes ("acordate que…"). Si no sabés algo, decilo.`,
    REGLA_EXTERNO,
    `Hoy es ${fechaDia(ahora)}.`,
    extra ? `Indicaciones de ${nombre}:\n${extra}` : '',
    memoria.length ? `Cosas que ${nombre} te pidió que recuerdes (tenelas en cuenta cuando vengan al caso):\n${memoria.map((r) => `- ${r}`).join('\n')}` : '',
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

// Las fuentes (PDF y página) se guardan siempre, pero se muestran solo si las pidió
const PIDE_FUENTES = /\b(?:fuentes?|de\s+d[oó]nde\s+(?:lo\s+|la\s+|eso\s+)?(?:sacaste|salio|sale)|cit[aá](?:me|lo)?|con\s+(?:las\s+)?(?:citas|referencias)|en\s+qu[eé]\s+(?:pdf|documento|p[aá]gina|archivo)|seg[uú]n\s+(?:el|qu[eé])\s+(?:pdf|documento|libro|apunte))\b/i;
export const pideFuentes = (texto) => PIDE_FUENTES.test(String(texto || ''));
/** Saca las citas "[archivo.pdf, p. 7]" del texto cuando no pidió fuentes. */
export const sinCitas = (texto) => String(texto || '').replace(/\s*\[(?:\d+\]\s*\[)?[^\]\n]{1,160}?,\s*p(?:á?g)?\.?\s*\d+(?:\s*[-–]\s*\d+)?\]/gi, '').replace(/\s*\[\d{1,2}\](?!\()/g, '').replace(/[ \t]+([.,;:])/g, '$1');

nodo.alResolver(nodo.TIPO_LETI, async (trabajo, respuesta, { fuentes = [] } = {}) => {
  if (trabajo.ref?.gmail) return letiGmail.resultado(trabajo, respuesta);
  if (trabajo.ref?.archivos) return letiArchivos.resultado(trabajo, respuesta);
  if (trabajo.ref?.navegar) return letiNavegar.resultado(trabajo, respuesta);
  if (trabajo.ref?.temas) return seguimiento.resultado(trabajo, respuesta);
  if (trabajo.ref?.propuesta || trabajo.ref?.aprendizaje || trabajo.ref?.reglas) return letiPropuestas.resultado(trabajo, respuesta);
  const id = trabajo.ref?.mensajeId;
  if (!id) return;
  const m = await db.plataforma.letiMensajes.get(id);
  if (!m || m.estado !== 'pendiente') return;
  const desde = trabajo.ref?.desde || trabajo.createdAt;
  const segundos = desde ? Math.round((Date.now() - new Date(desde)) / 1000) : null;
  const d = trabajo.ref?.diagnostico;
  if (trabajo.ref?.planGenerado) return letiPlan.generadoListo(trabajo, respuesta);
  if (d) {
    // Diagnóstico: los números (del sistema) + el análisis (de la PC) + las acciones como botones
    const items = diagnostico.acciones(respuesta);
    const texto = `**Diagnóstico comercial de ${d.nombre}**\n\n**Los números**\n${d.numeros}\n\n${respuesta}${items.length ? '\n\nElegí qué hacer con cada acción:' : ''}`;
    await db.plataforma.letiMensajes.update(id, { estado: 'listo', avance: '', texto, segundos, fuentes, propuestas: items.length ? { organizacionId: d.organizacionId, nombre: d.nombre, items } : null });
  } else if (inventaPC(respuesta)) {
    // El modelo contestó con números de la PC que no midió: en su lugar se hace la revisión real.
    const c = await db.plataforma.letiConversaciones.get(m.conversacionId);
    const r = c && await letiPC.atender({ id: c.usuarioId }, c, id, { tipo: 'accion', accion: 'estado' }).catch(() => null);
    if (r) await db.plataforma.letiMensajes.update(id, { texto: r.texto, estado: r.estado, pcTareaId: r.pcTareaId || '', accion: r.accion || 'pc', segundos });
    else await db.plataforma.letiMensajes.update(id, { estado: 'listo', segundos, fuentes: [], texto: 'No tengo esos datos a mano. Decime "estado de la PC" y la reviso de verdad.' });
  } else if (fingeCarga(respuesta)) {
    // El modelo dice que cargó un plan o tareas en el CRM: eso lo hace el código, y en esta respuesta no se hizo nada.
    // Si se habla de un plan, se hace de verdad (te lo muestra y espera tu OK); si no, se avisa.
    const c = await db.plataforma.letiConversaciones.get(m.conversacionId);
    const r = c && /\bplan\b/i.test(respuesta) ? await letiPlan.iniciar({ id: c.usuarioId }, c, {}).catch(() => null) : null;
    if (r?.texto) await db.plataforma.letiMensajes.update(id, { estado: 'listo', segundos, fuentes: [], texto: r.texto, accion: 'plan' });
    else if (r?.pendiente) { await db.plataforma.letiMensajes.remove(id); return; } // el plan dejó su propio mensaje
    else await db.plataforma.letiMensajes.update(id, { estado: 'listo', segundos, fuentes: [], texto: 'No lo cargué: el modelo puede leer el documento y conversarlo, pero no escribe en el CRM. Lo que sí hago de verdad:\n- Si te muestro una lista de tareas por día, decime "pasalas a la agenda" y las creo en tu agenda o en las Tareas del cliente (con tu OK).\n- Para el plan de un cliente, decime "armá el plan de <cliente>": lo armo, te lo muestro y con tu OK lo cargo en el Plan y en las Tareas del cliente.' });
  } else if (fingePC(respuesta)) {
    await db.plataforma.letiMensajes.update(id, { estado: 'listo', segundos, fuentes: [], fuentesVisibles: false, texto: 'No lo hice: en la PC actúo solo con pedidos claros y, para lo delicado, con tu OK. Probá así:\n- "reiniciá la pc" (te pido confirmación)\n- "actualizá la pc"\n- "limpiá la pc"\n- "ejecutá: <comando>"' });
  } else if (fingeAccion(respuesta)) {
    // El modelo dice que agendó, marcó o movió algo, pero en esta respuesta no se hizo nada: no se muestra como hecho.
    await db.plataforma.letiMensajes.update(id, { estado: 'listo', segundos, fuentes: [], texto: 'No lo hice: no entendí bien el pedido. Probá con una de estas formas:\n- "agendá … el jueves a las 10"\n- "marcá como hecha …" o "finalizá …"\n- "pasá … al lunes"\n- "cancelá …"' });
  } else {
    const visibles = pideFuentes(trabajo.entrada?.pregunta);
    await db.plataforma.letiMensajes.update(id, { estado: 'listo', texto: visibles ? respuesta : sinCitas(respuesta), segundos, fuentes, fuentesVisibles: visibles && fuentes.length > 0 });
  }
  await db.plataforma.letiMensajes.update(id, { parcial: '' });
  await db.plataforma.letiConversaciones.update(m.conversacionId, { ultimaActividad: new Date() });
});

// "¿Es un pedido de música?": si el modelo dice que sí, se ejecuta; si no, Leti responde como siempre.
nodo.alResolver(nodo.TIPO_INTENCION, async (trabajo, respuesta) => {
  const r = trabajo.ref || {};
  if (r.proponer) return letiPC.propuestaLista(r, respuesta); // Leti propuso un comando para la PC
  const m = r.mensajeId && await db.plataforma.letiMensajes.get(r.mensajeId);
  if (!m || m.estado !== 'pendiente') return;
  const c = await db.plataforma.letiConversaciones.get(m.conversacionId);
  if (!c) return;
  if (r.router) {
    const usuario = { id: r.usuarioId, nombre: r.nombre };
    const pedido = letiAcciones.validar(respuesta);
    let hecho = null;
    if (pedido && pedido.accion !== 'conversar') {
      try { hecho = await letiAcciones.atender(usuario, c, pedido, r.texto); } catch (e) { hecho = { texto: `No pude hacerlo: ${e.message}` }; }
    }
    if (hecho?.texto) return db.plataforma.letiMensajes.update(m._id, { estado: 'listo', texto: hecho.texto, accion: 'crm' });
    if (hecho?.pendiente) return db.plataforma.letiMensajes.remove(m._id); // la acción dejó su propio mensaje
    const mensajes = (await db.plataforma.letiMensajes.list({ conversacionId: c._id }, { sort: { createdAt: 1 }, limit: 400 })).filter((x) => String(x._id) !== String(m._id));
    return pedirRespuesta(usuario, c, mensajes, { mensajeId: m._id, biblioteca: r.biblioteca, desde: trabajo.createdAt });
  }
  const pedido = musica.validarIntencion(respuesta, r.texto);
  if (pedido) return atenderAccion(c, pedido, { mensajeId: m._id, aprender: { usuarioId: r.usuarioId, frase: r.texto, pedido } });
  const usuario = { id: r.usuarioId, nombre: r.nombre };
  const mensajes = (await db.plataforma.letiMensajes.list({ conversacionId: c._id }, { sort: { createdAt: 1 }, limit: 400 })).filter((x) => String(x._id) !== String(m._id));
  // Era un mensaje con pinta de pedido: en automático no se buscan apuntes (citaría cualquier cosa).
  return pedirRespuesta(usuario, c, mensajes, { mensajeId: m._id, biblioteca: !r.biblioteca || r.biblioteca === 'auto' ? 'no' : r.biblioteca, desde: trabajo.createdAt });
});
nodo.alFallar(nodo.TIPO_INTENCION, mensajeFallido);
nodo.alFallar(nodo.TIPO_LETI, (t, e) => (t.ref?.navegar ? letiNavegar.fallo(t, e) : t.ref?.compras ? letiCompras.fallo(t, e) : mensajeFallido(t, e)));

// Acciones en la PC (música): la respuesta es el texto que devuelve la PC ("Listo, está sonando…").
nodo.alResolver(nodo.TIPO_ACCION_PC, async (trabajo, respuesta) => {
  if (trabajo.ref?.gmail) return letiGmail.resultado(trabajo, respuesta);
  if (trabajo.ref?.archivos) return letiArchivos.resultado(trabajo, respuesta);
  if (trabajo.ref?.navegar) return letiNavegar.resultado(trabajo, respuesta);
  if (trabajo.ref?.compras) return letiCompras.resultado(trabajo, respuesta);
  const id = trabajo.ref?.mensajeId;
  if (!id) return;
  const m = await db.plataforma.letiMensajes.get(id);
  if (m && m.estado === 'pendiente') await db.plataforma.letiMensajes.update(id, { estado: 'listo', texto: respuesta });
  // Salió bien una frase que interpretó la IA: se aprende para la próxima.
  const a = trabajo.ref?.aprender;
  if (a?.usuarioId && a.frase) await recuerdos.aprenderFrase(a.usuarioId, a.frase, a.pedido);
});
nodo.alFallar(nodo.TIPO_ACCION_PC, (t, e) => (t.ref?.gmail ? letiGmail.fallo(t, e) : t.ref?.archivos ? letiArchivos.fallo(t, e) : t.ref?.navegar ? letiNavegar.fallo(t, e) : t.ref?.compras ? letiCompras.fallo(t, e) : mensajeFallido(t, e)));

/** Mensaje de Leti a completar: el que ya existe (si venía esperando) o uno nuevo. */
async function mensajeLeti(c, mensajeId, datos) {
  if (mensajeId) return db.plataforma.letiMensajes.update(mensajeId, datos);
  return db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: '', ...datos });
}

/** Pedido de música: se busca por código y lo ejecuta la PC. */
async function atenderAccion(c, pedido, { mensajeId = null, aprender = null } = {}) {
  let preparado;
  try { preparado = await musica.prepararAccion(pedido); } catch (e) { preparado = { respuesta: e.message }; }
  if (preparado.respuesta) {
    await mensajeLeti(c, mensajeId, { texto: preparado.respuesta, estado: 'listo', accion: pedido.accion });
    return;
  }
  const m = await mensajeLeti(c, mensajeId, { texto: '', estado: 'pendiente', accion: pedido.accion });
  const trabajo = await nodo.encolar({ tipo: nodo.TIPO_ACCION_PC, entrada: preparado.entrada, ref: { mensajeId: String(m._id), conversacionId: String(c._id), ...(aprender ? { aprender } : {}) } });
  await db.plataforma.letiMensajes.update(m._id, { trabajoId: String(trabajo._id) });
}

/** ¿Se usó la música en esta conversación hace poco? Así "otro" o "más fuerte" se entienden. */
function musicaReciente(mensajes) {
  const ultima = [...mensajes].reverse().find((m) => m.rol === 'leti' && musica.ACCIONES.includes(m.accion));
  return Boolean(ultima && Date.now() - new Date(ultima.createdAt) < 30 * 60e3 && ultima.accion !== 'cerrar');
}

/**
 * Decide qué hacer con un mensaje: recuerdos, música (exacta, aprendida o interpretada por la IA)
 * o una respuesta normal de Leti (con la biblioteca, si corresponde).
 */
async function enrutar(usuario, c, contenido, mensajes, { biblioteca = 'auto', enReceta = false } = {}) {
  // Recetas: "cuando te diga X, hacé: …" (enseñar), "mis recetas", "olvidate la receta X", y X (ejecutarla)
  if (!enReceta) {
    const pedidoReceta = recetas.interpretar(contenido);
    if (pedidoReceta) {
      const texto = await recetas.atender(usuario.id, pedidoReceta);
      await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto, estado: 'listo', accion: 'receta' });
      return;
    }
    const receta = await recetas.buscar(usuario.id, contenido);
    if (receta) {
      await recetas.usada(receta);
      await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: `▶️ **${receta.nombre}** (${receta.pasos.length} paso${receta.pasos.length === 1 ? '' : 's'})`, estado: 'listo', accion: 'receta' });
      for (const paso of receta.pasos) {
        try {
          await enrutar(usuario, c, paso, mensajes, { biblioteca, enReceta: true });
        } catch (e) {
          await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: `No pude hacer "${paso}": ${e.message}`, estado: 'listo', accion: 'receta' });
        }
      }
      return;
    }
  }
  // "¿De dónde sacaste eso?" / "mostrame las fuentes": las de la última respuesta, sin pasar por el modelo
  if (/^\s*(?:¿\s*)?(?:de\s+d[oó]nde\s+(?:lo\s+|la\s+|eso\s+)?(?:sacaste|salio|sale)(?:\s+eso)?|(?:mostrame|pasame|decime|cu[aá]les\s+son)\s+(?:las\s+)?fuentes|(?:y\s+)?(?:las\s+)?fuentes|qu[eé]\s+fuentes\s+usaste)\s*\??\s*$/i.test(contenido)) {
    const previa = (await db.plataforma.letiMensajes.list({ conversacionId: c._id, rol: 'leti' }, { sort: { createdAt: -1 }, limit: 10 })).find((x) => x.estado === 'listo' && x.accion !== 'fuentes');
    const f = previa?.fuentes || [];
    const texto = f.length ? `Para esa respuesta usé:\n${f.map((x) => `- ${x.archivo}${x.pagina ? `, p. ${x.pagina}` : ''}${x.materia ? ` (${x.materia})` : ''}`).join('\n')}` : 'Para esa respuesta no usé ningún documento: es lo que sé en general o lo que me pasó el sistema.';
    await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto, estado: 'listo', accion: 'fuentes' });
    return;
  }
  // Clima (al instante, sin IA) y Gmail (lo lee la PC; Leti nunca envía)
  const pedidoClima = letiClima.interpretar(contenido);
  if (pedidoClima) {
    const hola = /^\s*(?:hola|buen(?:os|as)?\s+(?:dia|días|día|tardes|noches))/i.test(contenido) ? `¡Hola${(usuario.nombre || '').split(/\s+/)[0] ? ` ${(usuario.nombre || '').split(/\s+/)[0]}` : ''}! 🙂\n\n` : '';
    const texto = hola + await letiClima.atender(pedidoClima);
    await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto, estado: 'listo', accion: 'clima' });
    return;
  }
  const pedidoMail = letiGmail.interpretar(contenido);
  if (pedidoMail) {
    let r;
    try { r = await letiGmail.atender(usuario, c, pedidoMail); } catch (e) { r = { texto: `No pude con el correo: ${e.message}` }; }
    if (r?.texto) await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: r.texto, estado: 'listo', accion: 'gmail' });
    return;
  }
  // Lista de compras: "buscame estos libros: …" (cada uno en Mercado Libre, mejor precio y link, en un Excel)
  const pedidoCompras = letiCompras.interpretar(contenido);
  if (pedidoCompras) {
    let r;
    try { r = await letiCompras.atender(usuario, c, pedidoCompras); } catch (e) { r = { texto: `No pude: ${e.message}` }; }
    if (r?.texto) await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: r.texto, estado: 'listo', accion: 'compras' });
    return;
  }
  // Navegar webs públicas y juntar datos: "buscá notebook i5 en mercadolibre y pasá los precios a un excel"
  const pedidoNav = letiNavegar.pideExcel(contenido) ? { tipo: 'excel' } : letiNavegar.interpretar(contenido);
  if (pedidoNav) {
    let r;
    try { r = pedidoNav.tipo === 'excel' ? await letiNavegar.aExcel(c) : await letiNavegar.atender(usuario, c, pedidoNav); } catch (e) { r = { texto: `No pude: ${e.message}` }; }
    if (r?.texto) await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: r.texto, estado: 'listo', accion: 'navegar' });
    return;
  }
  // Seguimiento: "¿qué temas tengo abiertos con X?", "cerrá el tema 2", "ordená mi semana",
  // "¿a qué leads le dedico tiempo?", "¿qué se está enfriando?"
  const pedidoSeg = seguimiento.interpretar(contenido);
  if (pedidoSeg) {
    let texto;
    try { texto = await seguimiento.atender(usuario, c, pedidoSeg); } catch (e) { texto = `No pude hacerlo: ${e.message}`; }
    await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto, estado: 'listo', accion: 'seguimiento' });
    return;
  }
  // Apps y archivos de la PC: "abrí Brave", "cerrá Chrome" (con tu OK), "buscá el archivo …", "leé el archivo 2"
  if (await letiArchivos.responderPendiente(c, contenido)) return;
  const crmPrevio = letiCRM.interpretar(contenido);
  let pedidoArchivo = !musica.interpretar(contenido) && !letiPC.interpretar(contenido) ? letiArchivos.interpretar(contenido) : null;
  // "cerrá X": si X está en tu agenda es marcarla hecha; si no, es cerrar una app
  if (pedidoArchivo && crmPrevio && !(pedidoArchivo.tipo === 'cerrar_app' && crmPrevio.tipo === 'hecha' && !(await letiCRM.hayEnAgenda(usuario, c, crmPrevio.que).catch(() => true)))) pedidoArchivo = null;
  if (pedidoArchivo) {
    let r;
    try { r = await letiArchivos.atender(usuario, c, pedidoArchivo); } catch (e) { r = { texto: `No pude: ${e.message}` }; }
    if (r?.texto) await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: r.texto, estado: 'listo', accion: 'archivos' });
    return;
  }
  // "anotá … el jueves a las 10" es agenda (tiene día u hora); "acordate que …" sin fecha es un recuerdo.
  const pedidoAgenda = letiCRM.interpretar(contenido);
  const pedidoRecuerdo = pedidoAgenda?.tipo === 'agendar' && pedidoAgenda.fecha ? null : recuerdos.interpretarRecuerdo(contenido);
  if (pedidoRecuerdo) {
    const texto = await recuerdos.atenderRecuerdo(usuario.id, pedidoRecuerdo);
    await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto, estado: 'listo', accion: 'recuerdo' });
    return;
  }
  // Finanzas: "gasté 15000 en el super", "¿cómo vengo este mes?" se resuelven por código.
  // "hola Leti", "gracias", "chau": al instante
  const saludo = saludoRapido(contenido, usuario.nombre);
  if (saludo) {
    await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: saludo, estado: 'listo', accion: 'info' });
    return;
  }
  // "¿Tenés el plan de trabajo de Diego Beccari?": lo que está cargado en su Plan de consultoría
  const consultaPlan = letiPlan.interpretarConsulta(contenido);
  if (consultaPlan) {
    await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: await letiPlan.resumen(consultaPlan.cliente), estado: 'listo', accion: 'plan' });
    return;
  }
  // Propuestas que aprenden: "armá los objetivos y el alcance para X", "la propuesta de X fue aceptada porque…",
  // "minuta de reunión con X: …", "¿qué aprendiste de bodegas?"
  const pedidoPropuesta = letiPropuestas.interpretar(contenido);
  if (pedidoPropuesta) {
    let r;
    try { r = await letiPropuestas.atender(usuario, c, pedidoPropuesta); } catch (e) { r = { texto: `No pude hacerlo: ${e.message}` }; }
    if (r?.texto) await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: r.texto, estado: 'listo', accion: 'propuesta' });
    return;
  }
  // "¿Qué versión de IA tenés?": con los datos reales, no lo que el modelo crea de sí mismo
  if (preguntaModelo(contenido)) {
    await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: textoModelo(await nodo.obtenerNodo()), estado: 'listo', accion: 'info' });
    return;
  }
  // Una acción que Leti propuso y espera tu OK (agendar, tarea en un cliente, gasto, plan)
  const respuestaAccion = await letiAcciones.responderPendiente(usuario, c, contenido);
  if (respuestaAccion) {
    await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: respuestaAccion, estado: 'listo', accion: 'crm' });
    return;
  }
  // "Cargá estas 16 tareas en Revoluxia:" + la lista: las crea el código (todas), con tu OK
  if (pedidoAgenda?.tipo === 'lista_org') {
    let texto;
    try { texto = await letiCRM.atender(usuario, c, pedidoAgenda); } catch (e) { texto = `No pude hacerlo: ${e.message}`; }
    await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto, estado: 'listo', accion: 'crm' });
    return;
  }
  // "Cargá el plan del PDF en el cliente X": lo arma el código con el texto del documento
  const pedidoPlan = letiPlan.interpretar(contenido);
  if (pedidoPlan) {
    const r = await letiPlan.iniciar(usuario, c, pedidoPlan);
    if (r.texto) await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: r.texto, estado: 'listo', accion: 'plan' });
    return;
  }
  // Una lista de tareas esperando tu OK para ir a la agenda ("sí" / "no")
  const respuestaAgenda = await letiCRM.responderPendienteAgenda(usuario, c, contenido);
  if (respuestaAgenda) {
    await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: respuestaAgenda, estado: 'listo', accion: 'crm' });
    return;
  }
  // Primero, si había un aumento esperando tu OK ("sí", "quedó en 1.850.000", "no")
  const respuestaPendiente = await letiFinanzas.responderPendiente(usuario, c, contenido);
  if (respuestaPendiente) {
    await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: respuestaPendiente, estado: 'listo', accion: 'finanzas' });
    return;
  }
  const pedidoFin = letiFinanzas.interpretar(contenido);
  if (pedidoFin) {
    const texto = await letiFinanzas.atender(usuario, pedidoFin, c);
    await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto, estado: 'listo', accion: 'finanzas' });
    return;
  }
  // LeadFlow: "¿qué tengo hoy?", "¿cómo viene X?", "¿qué tengo para cobrar?" se responden por código.
  const organizaciones = await db.plataforma.organizaciones.list({}, { limit: 500 });
  const nombresClientes = organizaciones.map((o) => o.nombre);
  // "Hacé un diagnóstico de X": números calculados acá + interpretación de la PC con lo que estudió.
  const pedidoDiag = diagnostico.interpretar(contenido, organizaciones);
  if (pedidoDiag) return pedirDiagnostico(usuario, c, pedidoDiag, nombresClientes);
  // Seguimientos de los agentes y agenda: "¿a quién contacto hoy?", "agendá …", "pasá la 2 al lunes".
  // La PC: "¿cómo está la PC?", "limpiá la PC", "ejecutá: …", "en la PC, …"
  const pedidoPC = letiPC.interpretar(contenido);
  if (pedidoPC) {
    const m = await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: '', estado: 'pendiente', accion: 'pc' });
    try {
      const r = await letiPC.atender(usuario, c, m._id, pedidoPC);
      await db.plataforma.letiMensajes.update(m._id, { texto: r.texto, estado: r.estado, pcTareaId: r.pcTareaId || '', accion: r.accion || 'pc' });
    } catch (e) {
      await db.plataforma.letiMensajes.update(m._id, { texto: `No pude: ${e.message}`, estado: 'listo' });
    }
    return;
  }
  const pedidoCRM = letiCRM.interpretar(contenido);
  if (pedidoCRM) {
    let texto;
    try { texto = await letiCRM.atender(usuario, c, pedidoCRM); } catch (e) { texto = `No pude hacerlo: ${e.message}`; }
    await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto, estado: 'listo', accion: 'crm' });
    return;
  }
  const pedidoLF = leadflow.interpretar(contenido, nombresClientes);
  if (pedidoLF && pedidoLF.tipo !== 'contexto') {
    const clientes = await leadflow.datosConsultor();
    const nombre = (usuario.nombre || '').split(/\s+/)[0];
    const agendaHoy = pedidoLF.tipo === 'dia' ? await letiCRM.lineasHoy(usuario) : [];
    const avisosHoy = pedidoLF.tipo === 'dia' ? await seguimiento.bloqueAvisos(usuario).catch(() => '') : '';
    const texto = pedidoLF.tipo === 'dia' ? [leadflow.textoDia(nombre, clientes, new Date(), agendaHoy), avisosHoy].filter(Boolean).join('\n\n')
      : pedidoLF.tipo === 'cobros' ? leadflow.textoCobros(clientes)
        : (() => { const cl = clientes.find((x) => x.nombre === pedidoLF.cliente); return cl ? leadflow.textoCliente(cl) : `${pedidoLF.cliente} no está activo en LeadFlow.`; })();
    await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto, estado: 'listo', accion: 'leadflow' });
    return;
  }
  const exacto = musica.interpretar(contenido) || await recuerdos.buscarFrase(usuario.id, contenido);
  if (exacto) return atenderAccion(c, exacto);
  const reciente = musicaReciente(mensajes);
  if (musica.podriaSerAccion(contenido, reciente)) {
    const m = await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: '', estado: 'pendiente', accion: 'interpretando' });
    const contexto = mensajes.filter((x) => x.estado === 'listo' && x.texto).slice(-4)
      .map((x) => ({ role: x.rol === 'leti' ? 'assistant' : 'user', content: x.texto.slice(0, 300) }));
    while (contexto.length && contexto[0].role !== 'user') contexto.shift();
    if (!contexto.length || contexto.at(-1).content !== contenido.slice(0, 300)) contexto.push({ role: 'user', content: contenido });
    const trabajo = await nodo.encolar({
      tipo: nodo.TIPO_INTENCION,
      entrada: { sistema: musica.instruccionesIntencion(reciente), mensajes: contexto, formato: musica.ESQUEMA_INTENCION, maxTokens: 80 },
      ref: { mensajeId: String(m._id), conversacionId: String(c._id), usuarioId: String(usuario.id), nombre: usuario.nombre || '', texto: contenido, biblioteca },
    });
    await db.plataforma.letiMensajes.update(m._id, { trabajoId: String(trabajo._id) });
    return;
  }
  // Tiene pinta de pedido pero no coincide con ninguna frase: el modelo dice qué acción es (formato fijo) y la hace el código
  if (letiAcciones.pareceAccion(contenido)) {
    const m = await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: '', estado: 'pendiente', accion: 'interpretando' });
    const trabajo = await nodo.encolar({
      tipo: nodo.TIPO_INTENCION,
      entrada: { sistema: `${letiAcciones.instrucciones()}\nHoy es ${new Intl.DateTimeFormat('es-AR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date())}.`, mensajes: [{ role: 'user', content: contenido.slice(0, 600) }], formato: letiAcciones.ESQUEMA, maxTokens: 120 },
      ref: { router: true, mensajeId: String(m._id), conversacionId: String(c._id), usuarioId: String(usuario.id), nombre: usuario.nombre || '', texto: contenido, biblioteca },
    });
    await db.plataforma.letiMensajes.update(m._id, { trabajoId: String(trabajo._id) });
    return;
  }
  // Pregunta abierta sobre los clientes: la IA responde con el resumen de datos de LeadFlow.
  // Solo lo que se pidió: si se habla de una organización, sus datos (no los de todas); las finanzas personales,
  // solo si la pregunta es sobre su plata (no por la palabra "presupuesto" en una tarea de un cliente).
  const partes = [];
  const normal = contenido.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const orgDeLaCharla = await letiCRM.clienteDeLaCharla(contenido, mensajes.slice(-4)).catch(() => null);
  if (pedidoLF?.tipo === 'contexto') {
    const todos = await leadflow.datosConsultor();
    const mencionado = orgDeLaCharla && todos.filter((x) => String(x._id || '') === String(orgDeLaCharla._id) || x.nombre === orgDeLaCharla.nombre);
    partes.push(leadflow.contextoParaIA(mencionado?.length ? mencionado : todos));
  }
  const sobreSuPlata = letiFinanzas.PREGUNTA_ABIERTA.test(normal) && /\b(?:mis?|me|tengo|ando|estoy|gaste|gasto|cobro|cobre|debo|personal(?:es)?)\b/.test(normal);
  if (sobreSuPlata && !orgDeLaCharla && contenido.length < 400) partes.push(`Finanzas personales del mes:\n${await letiFinanzas.contexto(usuario)}`);
  const contexto = partes.join('\n\n');
  // En automático, los saludos y mensajes cortos sin pregunta no buscan en los apuntes.
  const charla = /^(?:hola|buen[oa]s?|gracias|chau|dale|ok|genial|perfecto|jaja)/.test(normal) && normal.split(/\s+/).length < 8;
  // Preguntas sobre la PC no buscan en la biblioteca ("memoria" no es la de un libro de finanzas)
  const sobrePC = /\b(?:la\s+pc|la\s+compu|ram|procesador|cpu|ollama|ubuntu|swap|el\s+disco|temperatura)\b/.test(normal);
  const enAuto = (!biblioteca || biblioteca === 'auto') && (charla || sobrePC || normal.split(/\s+/).length < 3);
  return pedirRespuesta(usuario, c, mensajes, { biblioteca: enAuto ? 'no' : biblioteca, contexto, org: orgDeLaCharla });
}

/** Documentos (PDF adjuntados en charlas) que son de esta organización: los de sus planes y los que llevan su nombre. */
async function documentosDeLaOrg(org) {
  if (!org) return [];
  const archivos = new Set();
  const planes = await db.plataforma.trabajosIA.list({ tipo: nodo.TIPO_DOCUMENTO, 'ref.plan': true, 'ref.organizacionId': String(org._id) }, { limit: 50 }).catch(() => []);
  for (const t of planes) if (t.ref?.archivo) archivos.add(t.ref.archivo);
  const sin = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const palabras = sin(org.nombre).split(/[^a-z0-9]+/).filter((p) => p.length >= 4);
  const convs = await db.plataforma.letiConversaciones.list({}, { sort: { ultimaActividad: -1 }, limit: 200 }).catch(() => []);
  for (const x of convs) if (x.documento?.archivo && palabras.some((p) => sin(x.documento.archivo).includes(p))) archivos.add(x.documento.archivo);
  return [...archivos].slice(0, 30);
}

export async function estado(usuario) {
  const n = await nodo.obtenerNodo();
  const conversaciones = await db.plataforma.letiConversaciones.list({ usuarioId: usuario.id }, { sort: { ultimaActividad: -1 }, limit: 50 });
  return {
    leti: nodo.estadoLeti(n),
    modelo: n?.info?.modelo || '',
    versiones: { leadflow: VERSION_APP, trabajador: n?.info?.version || '' },
    modelos: n?.info?.modelos || [],
    modeloChat: n?.leti?.modeloChat || '',
    estudioHorario: n?.leti?.estudioHorario || null,
    crmHorario: nodo.crmHorarioDe(n),
    instrucciones: n?.leti?.instrucciones || '',
    biblioteca: n?.info?.biblioteca || null,
    estudio: n?.info?.estudio || null,
    recuerdos: (await recuerdos.listarRecuerdos(usuario.id)).map((r) => ({ _id: r._id, texto: r.texto })),
    frases: (await recuerdos.frasesAprendidas(usuario.id)).map((f) => ({ _id: f._id, ejemplo: f.ejemplo || f.frase, pedido: f.pedido, usos: f.usos })),
    conversaciones: conversaciones.map((c) => ({ _id: c._id, titulo: c.titulo, ultimaActividad: c.ultimaActividad })),
  };
}

/** Borrar un recuerdo o una frase aprendida (solo los propios). */
export async function borrarAprendido(usuario, tipo, id) {
  const repo = tipo === 'recuerdos' ? db.plataforma.letiRecuerdos : db.plataforma.letiFrases;
  const x = await repo.get(id);
  if (!x || String(x.usuarioId) !== String(usuario.id)) throw noEncontrado('No encontrado.');
  await repo.remove(id);
  return { ok: true };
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

const limpiarBiblioteca = (b) => (b === 'no' || b === 'auto' ? b : (typeof b === 'string' && b.trim() ? b.trim().slice(0, 80) : 'auto'));

// ---------- Charlas anteriores: Leti recuerda lo que se habló de un tema ----------

const PALABRAS_VACIAS = new Set('para como cuando donde porque sobre entre desde hasta tengo tenes tenés tiene esto esta este estos estas eso esa ese hola leti lety gracias quiero queres querés podes podés puedo hacer decime contame explicame tema temas algo cosa cosas bien todo todos nada mucho poco otra otro alguna alguno favor ahora despues después antes siempre nunca tambien también solo sólo pero mas más menos muy cual cuál cuales quien quién dijiste hablamos charlamos conversamos'.split(' '));
const terminos = (t) => [...new Set(String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9ñ]{4,}/g) || [])].filter((p) => !PALABRAS_VACIAS.has(p));

/**
 * Busca en las charlas anteriores (de otras conversaciones) las preguntas parecidas a esta y lo que Leti
 * respondió, para que "¿qué hablamos de X?" o volver sobre un tema funcione sin buscar en el historial.
 */
export async function charlasRelacionadas(usuario, c, pregunta, { max = 3 } = {}) {
  const t = terminos(pregunta);
  if (t.length < 1) return [];
  const convs = (await db.plataforma.letiConversaciones.list({ usuarioId: usuario.id }, { sort: { ultimaActividad: -1 }, limit: 200 }))
    .filter((x) => String(x._id) !== String(c._id));
  const candidatos = [];
  for (const conv of convs) {
    const msjs = await db.plataforma.letiMensajes.list({ conversacionId: conv._id }, { sort: { createdAt: 1 }, limit: 300 });
    for (let i = 0; i < msjs.length; i++) {
      const m = msjs[i];
      if (m.rol !== 'usuario') continue;
      const resp = msjs.slice(i + 1).find((x) => x.rol === 'leti' && x.estado === 'listo' && x.texto);
      if (!resp) continue;
      const texto = `${m.texto} ${resp.texto}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const coinciden = t.filter((p) => texto.includes(p)).length;
      if (coinciden >= Math.min(2, t.length)) candidatos.push({ puntaje: coinciden, fecha: m.createdAt, pregunta: m.texto, respuesta: resp.texto });
    }
  }
  return candidatos.sort((a, b) => b.puntaje - a.puntaje || new Date(b.fecha) - new Date(a.fecha)).slice(0, max);
}

async function pedirRespuesta(usuario, c, mensajes, { mensajeId = null, biblioteca = 'auto', desde = null, contexto = '', org = null } = {}) {
  const n = await nodoConfigurado();
  const memoria = (await recuerdos.listarRecuerdos(usuario.id)).map((r) => r.texto);
  const datosLeadflow = contexto ? `\n\nDatos de hoy de LeadFlow y de sus finanzas (para hablar de clientes, tareas, cobros o plata usá SOLO estos datos; si algo no está, decí que no lo tenés; no hagas cuentas nuevas):\n${contexto.slice(0, 3000)}` : '';
  const respuesta = await mensajeLeti(c, mensajeId, { texto: '', estado: 'pendiente', accion: '' });
  const pregunta = [...mensajes].reverse().find((m) => m.rol === 'usuario')?.texto || '';
  const anteriores = await charlasRelacionadas(usuario, c, pregunta, { max: 2 }).catch(() => []);
  const fechaCorta = (f) => new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'numeric', timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date(f));
  const charlas = anteriores.length
    ? `\n\nDe charlas anteriores con él sobre este tema (usalo si sirve; si te pregunta qué hablaron, contáselo):\n${anteriores.map((a) => `- El ${fechaCorta(a.fecha)} preguntó: "${a.pregunta.slice(0, 200)}". Le respondiste: "${a.respuesta.slice(0, 400)}"`).join('\n')}`
    : '';
  const trabajo = await nodo.encolar({
    tipo: nodo.TIPO_LETI,
    entrada: {
      // Lo fijo va en "sistema" y lo que cambia en cada mensaje va en "contexto" (la PC lo pega al último mensaje):
      // así Ollama reusa lo ya leído de la charla y responde mucho más rápido.
      sistema: instruccionesSistema(usuario, n.leti?.instrucciones || '', new Date(), memoria, n.leti?.modeloChat || n.info?.modelo || ''),
      contexto: `Ahora son las ${new Intl.DateTimeFormat('es-AR', { timeStyle: 'short', timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date())} (hora de Argentina).${datosLeadflow}${charlas}${PREGUNTA_ESTUDIO.test(sinTildes(pregunta)) ? textoSobreEstudio(n.info?.estudio) : ''}\nRespondé solo lo que te pidió: no agregues datos de otros temas (finanzas, biblioteca, otros clientes) si no los preguntó.`.trim(),
      mensajes: historial(mensajes),
      maxTokens: pideDetalle(pregunta) ? MAX_TOKENS_RESPUESTA : MAX_TOKENS_CORTA,
      modelo: n.leti?.modeloChat || '',
      // La PC busca en su biblioteca (SQLite) con la pregunta y suma los fragmentos que sirvan.
      biblioteca: limpiarBiblioteca(biblioteca),
      pregunta: pregunta.slice(0, 500),
      // Si en esta charla adjuntó un documento, la PC busca primero ahí.
      ...(c.documento?.archivo ? { documento: c.documento.archivo } : {}),
      // Lo adjuntado en las charlas son documentos de clientes: solo vale el de esta charla y los del cliente del que se habla
      materiasPrivadas: ['Del chat'],
      archivosPermitidos: await documentosDeLaOrg(org || await letiCRM.clienteDeLaCharla(pregunta, mensajes.slice(-4)).catch(() => null)),
    },
    ref: { mensajeId: String(respuesta._id), conversacionId: String(c._id), ...(desde ? { desde } : {}) },
  });
  return db.plataforma.letiMensajes.update(respuesta._id, { trabajoId: String(trabajo._id) });
}

/** "reiniciá la pc por favor" → "reiniciá la pc": la cortesía del final no cambia el pedido (y los reconocedores la esperan sin eso). */
export function sinCortesia(texto) {
  let t = String(texto || '').trim();
  if (t.length > 300) return t;
  for (let i = 0; i < 3; i++) {
    const x = t.replace(/[\s,;]*(?:por\s+fa(?:vor|vo)?|porfa|plis|pls|please|gracias|grax|muchas\s+gracias|si\s+pod[eé]s|cuando\s+puedas|dale)\s*[.!¡]*\s*$/i, '').trim();
    if (x === t || !x) break;
    t = x;
  }
  return t || String(texto || '').trim();
}

export async function enviar(usuario, body = {}) {
  const original = validarTexto(body.texto, 'El mensaje', { max: MAX_CARACTERES_MENSAJE });
  const contenido = sinCortesia(original);
  // Recuerdos, finanzas y las preguntas claras de LeadFlow se resuelven acá; lo demás necesita la PC.
  const nombres = (await db.plataforma.organizaciones.list({}, { limit: 500 })).map((o) => o.nombre);
  const lf = leadflow.interpretar(contenido, nombres);
  const sinPC = saludoRapido(contenido) || /^\s*(?:¿\s*)?(?:de\s+d[oó]nde|(?:mostrame|pasame|decime)\s+(?:las\s+)?fuentes|(?:y\s+)?(?:las\s+)?fuentes)/i.test(contenido) || letiClima.interpretar(contenido) || recetas.interpretar(contenido) || seguimiento.interpretar(contenido) || ['aprendido', 'estado', 'minuta'].includes(letiPropuestas.interpretar(contenido)?.tipo) || letiPlan.interpretarConsulta(contenido) || preguntaModelo(contenido) || recuerdos.interpretarRecuerdo(contenido) || letiFinanzas.interpretar(contenido) || letiCRM.interpretar(contenido) || (lf && lf.tipo !== 'contexto')
    || (body.conversacionId && /^[a-f0-9]{24}$/i.test(String(body.conversacionId)) && (await db.plataforma.letiConversaciones.get(body.conversacionId).then((x) => x?.pendienteFinanzas || x?.pendienteAgenda || x?.pendienteAccion))); // respuesta a algo que esperaba tu OK
  if (!sinPC) await nodoConfigurado(); // antes de guardar nada
  let c;
  if (body.conversacionId) c = await propia(usuario, body.conversacionId);
  else {
    const titulo = original.replace(/\s+/g, ' ').slice(0, 60) + (original.length > 60 ? '…' : '');
    c = await db.plataforma.letiConversaciones.create({ usuarioId: usuario.id, titulo, ultimaActividad: new Date() });
  }
  const anteriores = await db.plataforma.letiMensajes.list({ conversacionId: c._id }, { sort: { createdAt: 1 }, limit: 400 });
  // Una tarea de la PC en curso (actualizar, medir…) no bloquea la charla: solo espera la respuesta del modelo.
  if (anteriores.some((m) => m.estado === 'pendiente' && m.accion !== 'pc')) throw badRequest('Leti todavía está respondiendo el mensaje anterior.');
  const propio = await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'usuario', texto: original, estado: 'listo' });
  await enrutar(usuario, c, contenido, [...anteriores, propio], { biblioteca: body.biblioteca });
  // Una vez por día, Leti avisa por su cuenta lo que se está enfriando (si ya lo pediste, no lo repite)
  const yaMostrados = ['avisos', 'semana'].includes(seguimiento.interpretar(contenido)?.tipo) || leadflow.interpretar(contenido, nombres)?.tipo === 'dia';
  await seguimiento.avisoDelDia(usuario, c, { yaMostrados }).catch(() => null);
  await db.plataforma.letiConversaciones.update(c._id, { ultimaActividad: new Date() });
  return conversacion(usuario, c._id);
}

// ---------- Documentos adjuntos ----------
const EXTENSIONES_DOC = ['pdf', 'docx', 'doc', 'odt', 'pptx', 'xlsx', 'csv', 'txt', 'md'];
const MAX_DOC = 10 * 1024 * 1024;

/**
 * Un archivo adjunto en el chat: viaja a la PC, que lo guarda en su biblioteca (en el SSD) y lo indexa.
 * El contenido no queda en LeadFlow: solo el nombre. Desde ese momento, Leti responde primero desde ese documento.
 */
/** Nombre, extensión y contenido (base64) de un archivo subido, ya validados. */
function archivoSubido(body) {
  const nombre = String(body.nombre || '').replace(/[\\/]/g, '_').trim().slice(0, 120);
  const ext = (/\.([a-z0-9]+)$/i.exec(nombre)?.[1] || '').toLowerCase();
  if (!EXTENSIONES_DOC.includes(ext)) throw badRequest(`Puedo leer ${EXTENSIONES_DOC.map((e) => e.toUpperCase()).join(', ')}.`);
  const contenido = String(body.contenido || '').replace(/^data:[^,]*,/, '');
  if (!contenido || !/^[A-Za-z0-9+/=\s]+$/.test(contenido)) throw badRequest('El archivo no es válido.');
  const bytes = Buffer.from(contenido, 'base64');
  if (!bytes.length) throw badRequest('El archivo está vacío.');
  if (bytes.length > MAX_DOC) throw badRequest('El archivo es muy grande (máximo 10 MB).');
  if (ext === 'pdf' && bytes.subarray(0, 5).toString() !== '%PDF-') throw badRequest('El archivo no es un PDF.');
  return { nombre, ext, contenido, bytes };
}

const MATERIA_ESTUDIO = 'Estudio';
const limpiarMateria = (m) => String(m || '').replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '').replace(/\s+/g, ' ').trim().slice(0, 60);

/**
 * Plataforma → Agente IA → Biblioteca: el archivo va directo a una carpeta de estudio de la PC (no a "Del chat"
 * ni a una charla). La PC lo guarda, lo indexa y Leti lo estudia en su horario.
 */
export async function subirABiblioteca(usuario, body = {}) {
  const { nombre, contenido } = archivoSubido(body);
  const materia = limpiarMateria(body.materia) || MATERIA_ESTUDIO;
  if (/^del chat$/i.test(materia)) throw badRequest('Elegí una carpeta de estudio (la de "Del chat" es para lo que adjuntás en las charlas).');
  await nodoConfigurado();
  const t = await nodo.encolar({ tipo: nodo.TIPO_DOCUMENTO, entrada: { nombre, contenido, materia }, ref: { biblioteca: true, usuarioId: String(usuario.id), nombre, materia } });
  return { _id: String(t._id), nombre, materia, estado: 'pendiente' };
}

/** Las últimas subidas a la biblioteca y cómo terminaron. */
export async function subidasBiblioteca() {
  const lista = await db.plataforma.trabajosIA.list({ tipo: nodo.TIPO_DOCUMENTO, 'ref.biblioteca': true }, { sort: { createdAt: -1 }, limit: 20 });
  return lista.map((t) => {
    let r = {};
    try { r = t.estado === 'hecho' ? JSON.parse(t.resultado) : {}; } catch { /* sin detalle */ }
    return {
      _id: String(t._id), nombre: t.ref.nombre, materia: r.materia || t.ref.materia, creado: t.createdAt,
      estado: t.estado === 'hecho' ? (Number(r.fragmentos) ? 'listo' : 'sin_texto') : t.estado === 'error' ? 'error' : 'pendiente',
      archivo: r.archivo || '', paginas: Number(r.paginas) || 0, error: String(t.error || r.error || '').slice(0, 200),
    };
  });
}

export async function adjuntar(usuario, body = {}) {
  const { nombre, ext, contenido, bytes } = archivoSubido(body);
  // Una planilla de gastos (hoja por mes) va a Finanzas, no a la biblioteca: Leti te muestra qué leyó y espera tu OK
  const planilla = ext === 'xlsx' && (usuario.esSuperadmin || usuario.rol === 'superadmin') ? excel.planilla(bytes) : null;
  if (planilla) {
    const c = body.conversacionId ? await propia(usuario, body.conversacionId)
      : await db.plataforma.letiConversaciones.create({ usuarioId: usuario.id, titulo: `📎 ${nombre}`.slice(0, 60), ultimaActividad: new Date() });
    await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'usuario', texto: `📎 ${nombre}`, estado: 'listo' });
    const texto = await letiFinanzas.ofrecerPlanilla(c, planilla);
    await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto, estado: 'listo', accion: 'finanzas' });
    await db.plataforma.letiConversaciones.update(c._id, { ultimaActividad: new Date() });
    return conversacion(usuario, c._id);
  }
  await nodoConfigurado();
  let c;
  if (body.conversacionId) c = await propia(usuario, body.conversacionId);
  else c = await db.plataforma.letiConversaciones.create({ usuarioId: usuario.id, titulo: `📎 ${nombre}`.slice(0, 60), ultimaActividad: new Date() });
  const materia = String(body.materia || '').replace(/[\\/]/g, '_').trim().slice(0, 60);
  await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'usuario', texto: `📎 ${nombre}`, estado: 'listo' });
  const m = await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: '', estado: 'pendiente', accion: 'documento', avance: 'Guardando y leyendo el archivo en la PC…' });
  const t = await nodo.encolar({ tipo: nodo.TIPO_DOCUMENTO, entrada: { nombre, contenido, materia }, ref: { mensajeId: String(m._id), conversacionId: String(c._id) } });
  await db.plataforma.letiMensajes.update(m._id, { trabajoId: String(t._id) });
  await db.plataforma.letiConversaciones.update(c._id, { ultimaActividad: new Date() });
  return conversacion(usuario, c._id);
}

nodo.alResolver(nodo.TIPO_DOCUMENTO, async (trabajo, respuesta) => {
  if (trabajo.ref?.plan) return letiPlan.textoListo(trabajo, respuesta);
  if (trabajo.ref?.biblioteca) return; // subida desde Plataforma: el resultado queda en el trabajo
  const { mensajeId, conversacionId } = trabajo.ref || {};
  const m = mensajeId && await db.plataforma.letiMensajes.get(mensajeId);
  if (!m || m.estado !== 'pendiente') return;
  let r;
  try { r = JSON.parse(respuesta); } catch { r = { error: 'La PC devolvió algo que no entiendo.' }; }
  const archivo = String(r.archivo || '').slice(0, 120);
  if (!archivo) return db.plataforma.letiMensajes.update(m._id, { estado: 'listo', avance: '', texto: `No pude guardar el archivo: ${String(r.error || 'error desconocido').slice(0, 200)}` });
  const materia = String(r.materia || 'Del chat').slice(0, 60);
  await db.plataforma.letiConversaciones.update(conversacionId, { documento: { archivo, materia }, ultimaActividad: new Date() });
  const sinTexto = !Number(r.fragmentos);
  const texto = sinTexto
    ? `Guardé **${archivo}** en la biblioteca (${materia}), pero no encontré texto para leer${r.error ? `: ${String(r.error).slice(0, 150)}` : ''}. Si es un PDF escaneado (fotos de páginas), por ahora no lo puedo leer.`
    : `Listo, leí **${archivo}**${Number(r.paginas) > 1 ? ` (${r.paginas} páginas)` : ''}. Lo guardé en la biblioteca, en "${materia}", así que también lo voy a tener en otras charlas. ¿Qué querés saber? Puedo resumirlo o buscarte algo puntual.`;
  await db.plataforma.letiMensajes.update(m._id, { estado: 'listo', avance: '', texto, fuentes: sinTexto ? [] : [{ archivo, materia, pagina: 1 }], fuentesVisibles: !sinTexto });
});
nodo.alFallar(nodo.TIPO_DOCUMENTO, mensajeFallido);

/** ¿La respuesta del modelo dice que hizo una acción de agenda? (las de verdad las hace el código, no el chat) */
/** La respuesta trae datos de la PC (CPU, RAM, disco con números) que el modelo no pudo haber medido. */
export function inventaPC(texto) {
  const t = String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const num = String.raw`\d+(?:[.,]\d+)?\s*(?:%|gb|tb|mb|°\s*c|grados)`;
  const cerca = (palabras) => new RegExp(String.raw`${num}[^\n]{0,30}\b(?:${palabras})\b|\b(?:${palabras})\b[^\n]{0,30}${num}`);
  const datos = [cerca('cpu|procesador'), cerca('ram|memoria'), cerca('ssd|sdd|hdd|disco|discos|almacenamiento'), cerca('temperatura|temp')]
    .filter((re) => re.test(t)).length;
  return datos >= 2 && /\b(?:pc|compu|computadora|sistema|maquina|equipo)\b/.test(t);
}

/** "cargo el plan de trabajo en el cliente…", "ya tengo cargado…", "creé las tareas en el CRM": acciones sobre el CRM que el modelo no puede hacer. */
export function fingeCarga(texto) {
  const t = String(texto || '').slice(0, 400).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return /\b(?:cargo|cargue|voy\s+a\s+cargar|te\s+lo\s+cargo|lo\s+cargo|ya\s+(?:lo\s+|la\s+|los\s+|las\s+)?cargue|tengo\s+cargad[oa]s?|quedo\s+cargad[oa]|guarde|cree|registre|subi|agregue)\b[^.\n]{0,80}\b(?:plan|tareas?|cliente|crm|cronograma)\b/.test(t)
    || /\bahora\s+tengo\s+acceso\s+completo\b/.test(t);
}

/** El modelo dice que hizo algo en la PC (reiniciar, apagar, instalar…), pero eso solo lo hace el sistema con tu OK. */
export function fingePC(texto) {
  return /\b(?:la\s+(?:pc|compu|computadora|maquina|máquina)\s+se\s+(?:reinicia|apaga|va\s+a\s+(?:reiniciar|apagar))|reinici[eé]\s+(?:la\s+(?:pc|compu)|el\s+(?:trabajador|servicio)|ollama)|apagu[eé]\s+la\s+(?:pc|compu)|instal[eé]\s+\w|ejecut[eé]\s+(?:el\s+)?(?:comando|script)|actualic[eé]\s+(?:la\s+pc|el\s+sistema|ubuntu|los\s+paquetes)|limpi[eé]\s+la\s+(?:pc|compu|memoria))/i.test(String(texto || '').slice(0, 300));
}

export function fingeAccion(texto) {
  return /^\s*(?:\*\*)?(?:agendad[oa]s?\s*:|listo[,:!.]?\s+(?:ya\s+)?(?:lo\s+|la\s+|te\s+lo\s+)?(?:agend|anot|program|configur|marqu|mov|cancel|borr)|marqu[eé]\s+como\s+hecha|pas[eé]\s+"[^"]+"\s+para|saqu[eé]\s+"[^"]+"\s+de\s+la\s+agenda|ya\s+(?:lo\s+|la\s+)?(?:agend|anot)[eé])/i.test(String(texto || ''));
}

/** Lo que Leti sabe de su propio estudio (para que no lo invente si se lo preguntan con otras palabras). */
const sinTildes = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const PREGUNTA_ESTUDIO = /\b(?:estudi\w*|aprendi\w*|aprendes|biblioteca|apuntes|leiste|leyendo|libros?|cursos?)\b/;
function textoSobreEstudio(e) {
  if (!e || !e.documentos) return '';
  const hoy = e.hoy?.length ? `Hoy terminaste de estudiar: ${e.hoy.map((x) => x.archivo).join(', ')}.` : 'Hoy todavía no terminaste ningún documento.';
  return `\n\nTu estudio de la biblioteca (datos reales del sistema; si te preguntan por esto, respondé con estos datos y nada más): llevás el ${e.porcentaje} % (${e.terminados} de ${e.documentos} documentos). ${hoy}${e.pausado ? ' El estudio está en pausa.' : e.estudiando ? ` Ahora estás leyendo ${e.estudiando.archivo}.` : ''} Estudiás sola cuando la PC está libre.`;
}

// ---------- Diagnóstico comercial ----------

async function pedirDiagnostico(usuario, c, pedido, nombres) {
  if (!pedido.organizacion) {
    const texto = `No encontré la empresa "${pedido.buscado}". ${nombres.length ? `Tengo: ${nombres.join(', ')}.` : 'Todavía no tenés empresas cargadas.'}`;
    return db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto, estado: 'listo', accion: 'diagnostico' });
  }
  const { _id: orgId, nombre } = pedido.organizacion;
  const m = await diagnostico.metricas(orgId);
  const numeros = diagnostico.textoMetricas(m);
  const respuesta = await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: '', estado: 'pendiente', accion: 'diagnostico', avance: 'Calculé los números; ahora los analizo con lo que estudié…' });
  const trabajo = await nodo.encolar({
    tipo: nodo.TIPO_LETI,
    entrada: {
      sistema: diagnostico.instrucciones(nombre, m),
      mensajes: [{ role: 'user', content: `Hacé el diagnóstico comercial de ${nombre}.` }],
      maxTokens: 1200,
      biblioteca: 'auto',
      // Para traer fragmentos y apuntes de marketing y ventas de la biblioteca
      pregunta: 'estrategia de ventas y marketing para clientes',
    },
    ref: { mensajeId: String(respuesta._id), conversacionId: String(c._id), diagnostico: { organizacionId: String(orgId), nombre, numeros } },
  });
  return db.plataforma.letiMensajes.update(respuesta._id, { trabajoId: String(trabajo._id) });
}

/** "Al plan", "A mi agenda" o "Descartar" una acción propuesta en un diagnóstico. */
export async function decidirPropuesta(usuario, mensajeId, propuestaId, { destino } = {}) {
  diagnostico.validarDestino(destino);
  const m = await db.plataforma.letiMensajes.get(mensajeId).catch(() => null);
  if (!m?.propuestas) throw diagnostico.sinMensaje();
  const c = await propia(usuario, m.conversacionId);
  const items = (m.propuestas.items || []).map((x) => ({ ...x }));
  const item = items.find((x) => x.id === propuestaId);
  if (!item) throw diagnostico.sinMensaje();
  if (item.destino) throw badRequest('Esa acción ya la decidiste.');
  if (destino === 'plan') await diagnostico.alPlan(m.propuestas.organizacionId, item.titulo);
  if (destino === 'agenda') await letiCRM.crearItem(usuario, { titulo: `${m.propuestas.nombre}: ${item.titulo}` });
  item.destino = destino;
  await db.plataforma.letiMensajes.update(m._id, { propuestas: { ...m.propuestas, items } });
  return conversacion(usuario, c._id);
}

/** Vuelve a pedir la última respuesta que falló. */
/**
 * "Detener": corta lo que Leti está respondiendo. Lo que todavía no tomó la PC se cancela; si la PC ya lo
 * está haciendo, su respuesta se descarta cuando llegue (y una acción de mantenimiento en curso termina igual).
 */
export async function detener(usuario, id) {
  const c = await propia(usuario, id);
  const pendientes = await db.plataforma.letiMensajes.list({ conversacionId: c._id, estado: 'pendiente' }, { limit: 50 });
  if (!pendientes.length) return conversacion(usuario, id);
  const ids = new Set(pendientes.map((m) => String(m._id)));
  const tareas = new Set(pendientes.map((m) => m.pcTareaId).filter(Boolean));
  const trabajos = await db.plataforma.trabajosIA.list({ estado: { $in: ['pendiente', 'tomado'] } }, { limit: 500 });
  let enCurso = false;
  for (const t of trabajos) {
    const suyo = ids.has(String(t.ref?.mensajeId || '')) || tareas.has(String(t.ref?.tareaId || '')) || pendientes.some((m) => m.trabajoId && String(m.trabajoId) === String(t._id));
    if (!suyo) continue;
    if (t.estado === 'pendiente') await db.plataforma.trabajosIA.update(t._id, { estado: 'error', error: 'Cancelado desde Leti', terminadoEn: new Date() });
    else if (t.tipo === nodo.TIPO_SISTEMA) enCurso = true;
  }
  for (const tid of tareas) await db.plataforma.pcTareas.update(tid, { estado: 'rechazada', error: 'Detenida desde Leti' }).catch(() => null);
  for (const m of pendientes) {
    await db.plataforma.letiMensajes.update(m._id, {
      estado: 'listo', accion: 'detenido',
      texto: enCurso && m.pcTareaId ? 'Lo detuve acá. Ojo: la acción en la PC ya había empezado y va a terminar igual.' : 'Lo dejé acá. ¿Seguimos con otra cosa?',
    });
  }
  return conversacion(usuario, id);
}

export async function reintentar(usuario, id, body = {}) {
  const c = await propia(usuario, id);
  const mensajes = await db.plataforma.letiMensajes.list({ conversacionId: c._id }, { sort: { createdAt: 1 }, limit: 400 });
  const ultimo = mensajes[mensajes.length - 1];
  if (!ultimo || ultimo.rol !== 'leti' || ultimo.estado !== 'error') throw badRequest('No hay una respuesta fallida para reintentar.');
  await db.plataforma.letiMensajes.remove(ultimo._id);
  const previos = mensajes.slice(0, -1);
  const texto = [...previos].reverse().find((m) => m.rol === 'usuario')?.texto || '';
  await enrutar(usuario, c, texto, previos, { biblioteca: body.biblioteca });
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
  const cambios = {};
  if (body.instrucciones !== undefined) cambios.instrucciones = validarTexto(body.instrucciones ?? '', 'Las indicaciones', { max: MAX_INSTRUCCIONES, requerido: false });
  // Con qué modelo conversa Leti: uno de los instalados en la PC ('' = el de trabajador.env)
  if (body.modeloChat !== undefined) {
    const m = String(body.modeloChat || '').trim();
    if (m && !(n.info?.modelos || []).includes(m)) throw badRequest('Ese modelo no está instalado en la PC.');
    cambios.modeloChat = m;
  }
  // Horario de estudio: { desde, hasta } en horas (0-23); null = a toda hora
  if (body.estudioHorario !== undefined) {
    const h = body.estudioHorario;
    if (h === null || h === '') cambios.estudioHorario = null;
    else {
      const desde = Number(h?.desde); const hasta = Number(h?.hasta);
      if (![desde, hasta].every((x) => Number.isInteger(x) && x >= 0 && x <= 23) || desde === hasta) throw badRequest('Elegí un horario de estudio válido (de 0 a 23 h, distinto inicio y fin).');
      cambios.estudioHorario = { desde, hasta };
    }
  }
  // Horario del CRM de clientes (Render): la PC lo mantiene despierto { desde, hasta, dias: [0-6] }; null = no lo despierta
  if (body.crmHorario !== undefined) {
    const h = body.crmHorario;
    if (h === null || h === '' || h === false) cambios.crmHorario = false;
    else {
      const desde = Number(h?.desde); const hasta = Number(h?.hasta);
      const dias = [...new Set((Array.isArray(h?.dias) ? h.dias : []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
      if (![desde, hasta].every((x) => Number.isInteger(x) && x >= 0 && x <= 23) || desde >= hasta) throw badRequest('Elegí un horario del CRM válido: de 0 a 23 h, y el inicio antes que el fin.');
      if (!dias.length) throw badRequest('Elegí al menos un día para el CRM.');
      cambios.crmHorario = { desde, hasta, dias };
    }
  }
  await db.plataforma.nodosIA.update(n._id, { leti: { ...(n.leti || {}), ...cambios } });
  const despues = { leti: { ...(n.leti || {}), ...cambios } };
  return { instrucciones: despues.leti.instrucciones ?? '', modeloChat: despues.leti.modeloChat ?? '', estudioHorario: despues.leti.estudioHorario || null, crmHorario: nodo.crmHorarioDe(despues) };
}


// Lo que Leti va escribiendo llega cada 3 segundos: se guarda para mostrarlo mientras responde.
nodo.alAvanzarTipo(nodo.TIPO_LETI, async (t, texto, { parcial = '' } = {}) => {
  const id = t.ref?.mensajeId;
  if (!id) return;
  const m = await db.plataforma.letiMensajes.get(id);
  if (!m || m.estado !== 'pendiente') return;
  await db.plataforma.letiMensajes.update(id, { ...(parcial ? { parcial } : {}), ...(texto ? { avance: texto } : {}) });
});

// ---------- Avisos de la PC en el chat ----------

/** Conversación "Avisos de la PC" del superadmin (se crea la primera vez). */
async function conversacionAvisos() {
  const sa = (await db.plataforma.usuarios.list({ rol: 'superadmin' }, { limit: 1 }))[0];
  if (!sa) return null;
  const c = (await db.plataforma.letiConversaciones.list({ usuarioId: sa._id, titulo: 'Avisos de la PC' }, { limit: 1 }))[0];
  return c || db.plataforma.letiConversaciones.create({ usuarioId: sa._id, titulo: 'Avisos de la PC', ultimaActividad: new Date() });
}

/** La PC informó: los avisos nuevos (memoria cuidada, reinicio) pasan una sola vez al chat. */
export async function avisosDeLaPC(n, info) {
  const vistos = new Set(n.avisosVistos || []);
  const nuevos = (info.avisos || []).filter((a) => !vistos.has(a.id));
  const textos = nuevos.map((a) => a.texto);
  const reinicioNuevo = info.reinicio && !n.reinicioAvisado;
  if (reinicioNuevo) {
    const p = info.reinicio.paquetes || [];
    const que = [p.some((x) => /^linux-/.test(x)) ? 'el kernel' : '', p.some((x) => /^libc6/.test(x)) ? 'la biblioteca base (libc)' : '', p.some((x) => /^dbus/.test(x)) ? 'dbus' : ''].filter(Boolean);
    textos.push(`Ubuntu instaló actualizaciones que piden reiniciar${que.length ? ` (${que.join(', ')})` : ''}. Me reinicio sola esta noche a las 3:00; si preferís hacerlo antes, decime "reiniciá la PC".`);
  }
  if (!textos.length && !(n.reinicioAvisado && !info.reinicio)) return;
  const cambios = { avisosVistos: [...vistos, ...nuevos.map((a) => a.id)].slice(-40) };
  if (reinicioNuevo) cambios.reinicioAvisado = true;
  if (!info.reinicio && n.reinicioAvisado) cambios.reinicioAvisado = false;
  await db.plataforma.nodosIA.update(n._id, cambios);
  if (!textos.length) return;
  const c = await conversacionAvisos();
  if (!c) return;
  for (const texto of textos) await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto, estado: 'listo', accion: 'aviso' });
  await db.plataforma.letiConversaciones.update(c._id, { ultimaActividad: new Date() });
}
nodo.alInfo(avisosDeLaPC);
