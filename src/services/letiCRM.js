// Leti y el CRM: los seguimientos que proponen los agentes en todas las empresas (fase 1) y la agenda
// personal del consultor (fase 2). Todo se resuelve por código, con los datos reales: la IA no interviene.
import { db } from '../store/index.js';
import * as google from './letiGoogle.js';
import { badRequest, noEncontrado, conflicto } from '../utils/errores.js';
import * as agentes from './agentes.js';
import * as motor from '../agentes/motor.js';
import { marcarTarea } from './consultoria.js';
import { ROL } from '../config/roles.js';

const sinAcentos = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const OFFSET = 3 * 3600e3; // Argentina, UTC-3 todo el año
const DIA = 864e5;

// ---------- Fechas dichas en castellano ----------

const DIAS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const ymdAR = (d) => new Date(new Date(d).getTime() - OFFSET).toISOString().slice(0, 10);
/** Fecha argentina (año, mes 0-11, día) a las hh:mm → Date UTC. */
const aDate = (a, m, d, h = 12, min = 0) => new Date(Date.UTC(a, m, d, h, min) + OFFSET);

/**
 * Busca una fecha en el texto: hoy, mañana, pasado mañana, el lunes, el 15, el 15/12, 15 de diciembre,
 * la semana que viene; y una hora: a las 10, 10:30, 18hs, a la mañana/tarde.
 * Devuelve { fecha, conHora, resto } (resto: el texto sin la fecha) o null si no hay fecha.
 */
export function leerFecha(texto, ahora = new Date()) {
  const original = String(texto);
  let t = sinAcentos(original);
  const hoy = new Date(ahora.getTime() - OFFSET);
  let a = hoy.getUTCFullYear(); let m = hoy.getUTCMonth(); let d = hoy.getUTCDate();
  let hallada = false;
  // Se reemplaza por espacios del mismo largo, para poder recortar después sobre el texto original
  const quitar = (parte) => { t = t.replace(parte, (m0) => ' '.repeat(m0.length)); };

  let x;
  // "a la mañana" es una hora, no un día: se separa antes de buscar "mañana"
  let franja = null;
  if ((x = /\b(?:a|por|de)\s+la\s+(manana|tarde|noche)\b/.exec(t))) { franja = x[1]; quitar(x[0]); }
  if ((x = /\b(?:para\s+|el\s+)?pasado\s+manana\b/.exec(t))) { d += 2; hallada = true; quitar(x[0]); }
  else if ((x = /\b(?:para\s+)?manana\b/.exec(t))) { d += 1; hallada = true; quitar(x[0]); }
  if (!hallada && (x = /\b(?:para\s+)?hoy\b/.exec(t))) { hallada = true; quitar(x[0]); }
  if (!hallada && (x = /\b(?:la\s+)?semana\s+que\s+viene\b|\bla\s+proxima\s+semana\b/.exec(t))) {
    const dow = new Date(Date.UTC(a, m, d)).getUTCDay();
    d += ((8 - dow) % 7) || 7; hallada = true; quitar(x[0]);
  }
  if (!hallada && (x = new RegExp(String.raw`\b(?:(?:para\s+)?el\s+|este\s+|(?:para\s+)?el\s+proximo\s+|al\s+)?(${DIAS.join('|')})(?:\s+que\s+viene|\s+proximo)?\b`).exec(t))) {
    const objetivo = DIAS.indexOf(x[1]);
    const dow = new Date(Date.UTC(a, m, d)).getUTCDay();
    d += ((objetivo - dow + 7) % 7) || 7; hallada = true; quitar(x[0]);
  }
  if (!hallada && (x = new RegExp(String.raw`\b(?:el\s+|para\s+el\s+|al\s+)?(\d{1,2})\s+de\s+(${MESES.join('|')})\b`).exec(t))) {
    const mes = MESES.indexOf(x[2]);
    const dia = Number(x[1]);
    if (mes < m || (mes === m && dia < d)) a += 1;
    m = mes; d = dia; hallada = true; quitar(x[0]);
  }
  if (!hallada && (x = /\b(?:el\s+|para\s+el\s+|al\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(t))) {
    const dia = Number(x[1]); const mes = Number(x[2]) - 1;
    if (x[3]) a = Number(x[3]) < 100 ? 2000 + Number(x[3]) : Number(x[3]);
    else if (mes < m || (mes === m && dia < d)) a += 1;
    m = mes; d = dia; hallada = true; quitar(x[0]);
  }
  if (!hallada && (x = /\b(?:el|para\s+el|al)\s+(\d{1,2})\b(?!\s*(?::|hs|h\b|horas|%))/.exec(t))) {
    const dia = Number(x[1]);
    if (dia >= 1 && dia <= 31) {
      if (dia < d) m += 1;
      d = dia; hallada = true; quitar(x[0]);
    }
  }
  // Hora
  let h = 12; let min = 0; let conHora = false;
  if ((x = /\b(?:a\s+las\s+|a\s+la\s+|tipo\s+|las\s+)?(\d{1,2})(?::(\d{2})|\s*(?:hs|h|horas)\b)/.exec(t))
    || (x = /\b(?:a\s+las|tipo)\s+(\d{1,2})()\b/.exec(t))) {
    h = Number(x[1]); min = Number(x[2] || 0);
    if ((franja === 'tarde' || franja === 'noche') && h < 12) h += 12;
    else if (!franja && h >= 1 && h <= 7) h += 12; // "a las 5" = 17
    if (h <= 23 && min <= 59) { conHora = true; quitar(x[0]); }
  } else if (franja) {
    h = franja === 'manana' ? 9 : franja === 'tarde' ? 15 : 20; conHora = true;
  }
  if (!hallada && !conHora) return null;
  const fecha = aDate(a, m, d, h, min);
  // El resto, recortado sobre el texto original para conservar mayúsculas (mismo largo: sinAcentos no cambia posiciones)
  const base = sinAcentos(original);
  const resto = t.length === base.length
    ? original.split('').map((c, i) => (t[i] === ' ' && base[i] !== ' ' ? ' ' : c)).join('').replace(/\s+/g, ' ').trim()
    : t.replace(/\s+/g, ' ').trim();
  return { fecha, conHora, resto };
}

const fechaCorta = (f, conHora) => {
  const op = { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'America/Argentina/Buenos_Aires', ...(conHora ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : {}) };
  return new Intl.DateTimeFormat('es-AR', op).format(new Date(f));
};
const cuando = (f, conHora, ahora = new Date()) => {
  if (!f) return 'sin fecha';
  const dia = ymdAR(f); const hoy = ymdAR(ahora); const manana = ymdAR(ahora.getTime() + DIA);
  const hora = conHora ? ` ${new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date(f))}` : '';
  if (dia < hoy) return `atrasada (${fechaCorta(f, false)})`;
  if (dia === hoy) return `hoy${hora}`;
  if (dia === manana) return `mañana${hora}`;
  return fechaCorta(f, conHora);
};

// ---------- Contexto para actuar dentro de una empresa como consultor ----------

export function ctxDe(usuario, org) {
  return {
    db: db.org(String(org._id)),
    usuario: { id: String(usuario.id), rol: ROL.CONSULTOR, esSuperadmin: true, nombre: usuario.nombre || 'Consultor', organizacionId: String(org._id) },
    organizacion: async () => db.plataforma.organizaciones.get(org._id),
  };
}
export const cuandoTexto = (f, conHora) => cuando(f, conHora);
const empresasActivas = async () => (await db.plataforma.organizaciones.list({}, { sort: { nombre: 1 } })).filter((o) => o.activa !== false);

// ---------- Interpretación ----------

/** Pedidos sobre seguimientos y agenda que se resuelven por código. */
/**
 * "Cargá estas 16 tareas en Revoluxia:" + la lista (con viñetas, numerada o un renglón por tarea).
 * Devuelve { tipo: 'lista_org', pedido, items: [{ titulo, dia, fecha? }] } o null. Lo hace el código, no el modelo.
 */
export function listaParaCargar(textoOriginal = '') {
  const lineas = String(textoOriginal).replace(/\r/g, '').split('\n').map((l) => l.trim());
  const llenas = lineas.filter(Boolean);
  if (llenas.length < 3) return null;
  // El pedido: el primer renglón (o el último, si la lista va primero) que pide cargar/crear tareas
  const PIDE = /\b(?:carg|cre|agreg|pas|sub|pon|met|gener|anot|suma|sumá|ingres|registr)\w*\b.*\b(?:tareas?|pendientes|actividades|acciones)\b|\b(?:tareas?|pendientes)\b.*\b(?:carg|cre|agreg|pas|sub|pon|met|gener|anot|ingres|registr)\w*/;
  const esPedido = (l) => PIDE.test(sinAcentos(l)) && l.length <= 200;
  const idxPedido = esPedido(llenas[0]) ? 0 : esPedido(llenas.at(-1)) ? llenas.length - 1 : -1;
  if (idxPedido < 0) return null;
  const pedido = llenas[idxPedido];
  const resto = llenas.filter((_, i) => i !== idxPedido).join('\n');
  let items = tareasDeTexto(resto);
  // Un renglón por tarea (con o sin viñeta): si así salen más y la lista no está agrupada por días, va eso
  const porRenglon = [];
  for (const l of llenas.filter((_, i) => i !== idxPedido)) {
    const titulo = l.replace(/^\s*(?:[-*•·]|\d{1,2}[.)-])\s*/, '').replace(/\*\*/g, '').replace(/[.;]$/, '').trim();
    if (titulo.length >= 3 && !/:$/.test(titulo)) porRenglon.push({ dia: null, titulo: titulo.charAt(0).toUpperCase() + titulo.slice(1) });
  }
  if (porRenglon.length > items.length && items.every((x) => x.dia === null)) items = porRenglon;
  if (items.length < 2) return null;
  // Una fecha escrita en la tarea ("… el 20/12", "… el viernes") manda sobre el reparto automático
  const conFecha = items.map((x) => {
    const f = leerFecha(x.titulo);
    return f && f.resto && f.resto.length >= 3 ? { dia: x.dia, titulo: f.resto.replace(/\s+(?:el|para\s+el|para|antes\s+del?)$/i, '').trim(), fecha: f.fecha } : x;
  });
  return { tipo: 'lista_org', pedido, items: conFecha.slice(0, 60) };
}

export function interpretar(textoOriginal = '') {
  if (String(textoOriginal).includes('\n')) { const lista = listaParaCargar(textoOriginal); if (lista) return lista; }
  const original = String(textoOriginal).trim().replace(/^(?:(?:lett?[iyí]|bett?[iyí]|hola|che|dale|bueno)[\s,.:;!]+)+/i, '').replace(/[¿?¡!.]+$/g, '').replace(/^¿\s*/, '').trim();
  const t = sinAcentos(original);
  if (!t || t.length > 200) return null;

  // Fase 1: seguimientos de los agentes
  if (/^(?:a\s+quien(?:es)?\s+(?:(?:tengo\s+que\s+|hay\s+que\s+|le\s+tengo\s+que\s+|debo\s+)?(?:contactar|llamar|escribir|hacer(?:le)?\s+seguimiento)|(?:contacto|llamo|le\s+escribo|le\s+hago\s+seguimiento))|que\s+seguimientos?\s+(?:tengo|hay)|(?:mis\s+)?seguimientos(?:\s+de\s+hoy|\s+pendientes)?|que\s+(?:propusieron|proponen)\s+los\s+agentes|(?:la\s+)?bandeja(?:\s+de\s+los\s+agentes)?|pendientes\s+de\s+los\s+agentes)(?:\s+hoy)?$/.test(t)) return { tipo: 'seguimientos' };
  let x;
  if ((x = /^(?:mostrame|mostra|ver|abri|abrime|leeme|cual\s+es)\s+(?:el\s+|la\s+)?(?:mensaje\s+|propuesta\s+|accion\s+|seguimiento\s+)?(?:numero\s+|nro\.?\s+)?(\d{1,2})$/.exec(t))) return { tipo: 'ver', n: Number(x[1]) };
  if ((x = /^(?:aproba|aprobala|aprobalo|aprueba|dale\s+ok\s+a|hace|hacela|ejecuta|ok\s+(?:a\s+)?la)\s+(?:el\s+|la\s+)?(?:numero\s+|propuesta\s+|accion\s+)?(\d{1,2})$/.exec(t))) return { tipo: 'aprobar', n: Number(x[1]) };
  if ((x = /^(?:descarta|descartala|descartalo|rechaza|rechazala|rechazalo|saca|sacala|borra)\s+(?:el\s+|la\s+)?(?:numero\s+|propuesta\s+|accion\s+)?(\d{1,2})(?:\s+(?:porque|por)\s+(.+))?$/.exec(t))) return { tipo: 'descartar', n: Number(x[1]), motivo: x[2] || '' };

  // Fase 2: agenda
  if (/^(?:que\s+tengo|mi\s+agenda|la\s+agenda|agenda|que\s+hay|que\s+me\s+toca)(?:\s+(?:para\s+)?(?:esta\s+semana|la\s+semana|hoy|manana|en\s+la\s+agenda|agendado|pendiente))?$/.test(t)) {
    const rango = /manana/.test(t) ? 'manana' : /hoy/.test(t) ? null : 'semana';
    if (rango === null) return null; // "¿qué tengo hoy?" lo resuelve el resumen del día de LeadFlow (que ya suma la agenda)
    return { tipo: 'agenda', rango };
  }
  if ((x = /^(?:marca(?:la|lo)?|pone(?:la|lo)?)\s+(?:como\s+)?(?:hecha|hecho|terminada|terminado|lista|listo|completa(?:da|do)?)\s+(?:la\s+|el\s+)?(.+)$/.exec(t))
    || (x = /^(?:marca(?:la|lo)?|pone(?:la|lo)?)\s+(?:la\s+|el\s+)?(.+?)\s+como\s+(?:hecha|hecho|terminada|terminado|lista|listo|completa(?:da|do)?)$/.exec(t))
    || (x = /^(?:ya\s+)?(?:hice|termine|complete|resolvi|finalice|cumpli)\s+(?:la\s+|el\s+|lo\s+de\s+)?(.+)$/.exec(t))
    || (!/\b(?:musica|cancion|tema|reproduccion|navegador|ventana|charla|conversacion|sesion)\b/.test(t)
      && (x = /^(?:finaliza(?:la|lo)?|termina(?:la|lo)?|completa(?:la|lo)?|cerra(?:la|lo)?|tacha(?:la|lo)?|da(?:la|lo)?\s+por\s+(?:hecha|hecho|terminada|terminado))\s+(?:la\s+|el\s+|las\s+|los\s+|lo\s+de\s+)?(?:tareas?\s+(?:de\s+|para\s+)?)?(.+)$/.exec(t)))
    || (x = /^ya\s+(?:llame|mande|envie|pague|hable\s+con|visite|cobre|presente)\s+(?:a\s+)?(?:la\s+|el\s+|los\s+|las\s+)?(.+)$/.exec(t))) return { tipo: 'hecha', que: recortar(original, x[1]) };
  if ((x = /^(?:pasa(?:la|lo)?|move(?:la|lo)?|mueve(?:la|lo)?|cambia(?:la|lo)?|reprograma(?:la|lo)?|corre(?:la|lo)?)\s+(.+)$/.exec(t))) {
    const f = leerFecha(recortar(original, x[1]));
    if (f) return { tipo: 'mover', que: f.resto.replace(/^(?:la\s+|el\s+|lo\s+de\s+)/i, '').replace(/\s+(?:al|a|para(?:\s+el)?|el)$/i, '').trim(), fecha: f.fecha, conHora: f.conHora };
  }
  if ((x = /^(?:borra|saca|cancela|elimina)\s+(?:de\s+la\s+agenda\s+)?(?:la\s+|el\s+|lo\s+de\s+)?(.+?)(?:\s+de\s+la\s+agenda)?$/.exec(t)) && !/^\d{1,2}$/.test(x[1])) return { tipo: 'cancelar', que: recortar(original, x[1]) };
  // "generame tareas en la agenda según los días", "pasá estas tareas a la agenda": toma la lista que Leti mostró antes
  if (/^(?:(?:genera|crea|arma|carga|pasa|pone|mete|hace|agenda|agrega|anota)(?:me|la|las|los|melas)?\s+(?:estas\s+|esas\s+|las\s+|todas\s+las\s+)?(?:tareas|actividades|pendientes)(?:\s+(?:propuestas|anteriores|del\s+plan|de\s+arriba|que\s+(?:me\s+)?propusiste))?\s+(?:en|a|al)\s+(?:la\s+|mi\s+|el\s+)?(?:agenda|calendario)\b.*|(?:agenda|pasa|pone|carga)(?:me)?(?:las|los|melas)\s+(?:en|a)\s+(?:la\s+)?(?:agenda|calendario)\b.*|agenda(?:me)?\s+(?:estas|esas|las|todas\s+las)\s+(?:tareas|actividades)\b.*)$/.test(t)) return { tipo: 'desde_lista', texto: t };
  // "generame una tarea", "creame un recordatorio" sin decir qué: preguntar en vez de dejarlo pasar
  if (/^(?:genera|crea|hace|arma|carga|agrega|anota|pone)(?:me)?\s+(?:una\s+|un\s+)?(?:nueva\s+|nuevo\s+)?(?:tarea|recordatorio|pendiente)$/.test(t)) return { tipo: 'agendar_falta' };
  if ((x = /^(?:(?:genera|crea|hace|arma|carga|agrega|anota|pone)(?:me)?\s+(?:una\s+|un\s+)?(?:nueva\s+|nuevo\s+)?(?:tarea|recordatorio|pendiente)(?:\s+(?:para|de|que\s+diga))?\s*:?|(?:nueva\s+)?tarea\s*:|agenda(?:me)?|agendar|anota(?:me)?|anotar|recordame(?:\s+que)?|acordate(?:\s+de)?(?:\s+que)?|tengo\s+que|agrega(?:me)?\s+(?:a\s+la\s+agenda)?|pone(?:me)?\s+en\s+la\s+agenda)\s+(?:que\s+)?(.+)$/.exec(t))) {
    const f = leerFecha(recortar(original, x[1]));
    const titulo = (f ? f.resto : recortar(original, x[1])).replace(/^(?:que\s+)/i, '').replace(/^(?:tengo\s+que|hay\s+que)\s+/i, '').replace(/\s+(?:para|el|a\s+las)$/i, '').replace(/\s+a$/, '').trim();
    // "tarea: …", "creame una tarea …": va como tarea (en Google Tasks); lo demás con hora, como evento con aviso
    const esTarea = /^(?:(?:genera|crea|hace|arma|carga|agrega|anota|pone)(?:me)?\s+(?:una\s+)?(?:nueva\s+)?tarea\b|(?:nueva\s+)?tarea\s*:)/.test(t);
    if (titulo.length >= 3) return { tipo: 'agendar', titulo: titulo.charAt(0).toUpperCase() + titulo.slice(1), fecha: f?.fecha || null, conHora: f?.conHora || false, esTarea };
  }
  return null;
}
/** Recorta del texto original la parte que coincidió (para conservar mayúsculas y acentos). */
function recortar(original, parteSinAcentos) {
  const i = sinAcentos(original).lastIndexOf(parteSinAcentos);
  return (i >= 0 ? original.slice(i, i + parteSinAcentos.length) : parteSinAcentos).trim();
}

// ---------- Fase 1: seguimientos ----------

async function pendientesDeTodas(usuario) {
  const filas = [];
  for (const org of await empresasActivas()) {
    const ctx = ctxDe(usuario, org);
    const { items } = await agentes.bandeja(ctx, { estado: 'pendiente', limite: 50 }).catch(() => ({ items: [] }));
    for (const a of items) filas.push({ org, a });
  }
  return filas.sort((x, y) => (y.a.prioridad || 0) - (x.a.prioridad || 0));
}

const ICONO = { enviar_mensaje: 'Mensaje', crear_tarea: 'Tarea', reprogramar_tarea: 'Reprogramar' };

async function textoSeguimientos(usuario, c) {
  const filas = (await pendientesDeTodas(usuario)).slice(0, 15);
  await db.plataforma.letiConversaciones.update(c._id, { lista: { tipo: 'seguimientos', items: filas.map(({ org, a }) => ({ orgId: String(org._id), accionId: String(a._id) })) } });
  if (!filas.length) return 'No hay seguimientos pendientes: los agentes no propusieron nada nuevo en tus empresas. 🙂';
  const lineas = filas.map(({ org, a }, i) => `${i + 1}. **${org.nombre}** · ${ICONO[a.tipo] || a.tipo}: ${a.titulo}${a.motivo ? ` — ${a.motivo}` : ''}`);
  return `Seguimientos pendientes (los más importantes primero):\n${lineas.join('\n')}\n\nDecime "mostrame el 1" para ver el detalle, "aprobá el 2" para las tareas o "descartá el 3". Los mensajes a clientes los aprueba y los manda cada empresa desde su bandeja.`;
}

async function deLaLista(c, n) {
  const conv = await db.plataforma.letiConversaciones.get(c._id);
  const item = conv?.lista?.tipo === 'seguimientos' ? conv.lista.items[n - 1] : null;
  if (!item) return { error: `No tengo una propuesta número ${n}. Pedime "¿a quién contacto hoy?" para ver la lista.` };
  const org = await db.plataforma.organizaciones.get(item.orgId);
  const a = org && await db.org(String(org._id)).acciones.get(item.accionId);
  if (!a) return { error: 'Esa propuesta ya no existe.' };
  return { org, a };
}

async function verPropuesta(c, n) {
  const { org, a, error } = await deLaLista(c, n);
  if (error) return error;
  const p = a.propuesta || {};
  const lineas = [`**${a.titulo}** (${org.nombre})`, a.motivo ? `Por qué: ${a.motivo}` : null];
  if (a.tipo === 'enviar_mensaje') {
    lineas.push(`Canal: ${p.canal === 'email' ? `email a ${p.destino}` : `WhatsApp al ${p.destino}`}`);
    if (p.asunto) lineas.push(`Asunto: ${p.asunto}`);
    lineas.push(p.esperandoIA ? 'El mensaje lo está redactando la PC; probá de nuevo en un rato.' : `Mensaje:\n> ${String(p.mensaje || '').replace(/\n/g, '\n> ')}`);
    lineas.push(`\nLo aprueba y lo manda el equipo de ${org.nombre} desde su bandeja.`);
  } else if (a.tipo === 'crear_tarea') {
    lineas.push(`Tarea: ${p.titulo}${p.fechaVencimiento ? ` · para ${cuando(p.fechaVencimiento, false)}` : ''}`, p.descripcion ? `Detalle: ${p.descripcion}` : null);
  } else if (a.tipo === 'reprogramar_tarea') {
    lineas.push(`Pasarla para ${cuando(p.fechaVencimiento, false)}.`);
  }
  if (a.estado !== 'pendiente') lineas.push(`(Ya está ${a.estado}.)`);
  return lineas.filter(Boolean).join('\n');
}

async function aprobarPropuesta(usuario, c, n) {
  const { org, a, error } = await deLaLista(c, n);
  if (error) return error;
  if (a.estado !== 'pendiente') return `Esa propuesta ya está ${a.estado}.`;
  if (a.tipo === 'enviar_mensaje') return `Ese es un mensaje para un cliente de ${org.nombre}: lo aprueba y lo manda su equipo desde la bandeja de LeadFlow. Si querés, te lo muestro ("mostrame el ${n}").`;
  await motor.ejecutar(ctxDe(usuario, org), a);
  return a.tipo === 'crear_tarea' ? `Listo: creé la tarea "${a.propuesta?.titulo || a.titulo}" en ${org.nombre}.` : `Listo: reprogramé "${a.titulo.replace(/^Reprogramar\s+/, '')}" en ${org.nombre}.`;
}

async function descartarPropuesta(usuario, c, n, motivo) {
  const { org, a, error } = await deLaLista(c, n);
  if (error) return error;
  if (a.estado !== 'pendiente') return `Esa propuesta ya está ${a.estado}.`;
  await agentes.rechazar(ctxDe(usuario, org), a._id, { motivo: motivo || 'Descartada desde Leti' });
  return `Descarté "${a.titulo}" (${org.nombre}). El agente no la vuelve a proponer por un tiempo.`;
}

// ---------- Fase 2: agenda ----------

/** Agenda del consultor: lo propio y las tareas que le tocan en los planes de consultoría. */
export async function agenda(usuario, { desde = null, hasta = null, ahora = new Date() } = {}) {
  const propias = (await db.plataforma.agenda.list({ usuarioId: usuario.id, estado: 'pendiente' }, { sort: { fecha: 1 }, limit: 500 }))
    .map((x) => ({ origen: 'agenda', id: String(x._id), titulo: x.titulo, fecha: x.fecha, conHora: x.conHora, cliente: x.cliente }));
  const planes = [];
  for (const org of await empresasActivas()) {
    const plan = await db.org(String(org._id)).planes.findOne({});
    if (!plan || plan.estado !== 'en_curso') continue;
    for (const f of plan.fases || []) {
      for (const t of f.tareas || []) {
        if (t.responsable !== 'consultor' || ['completada', 'cancelada'].includes(t.estado)) continue;
        planes.push({ origen: 'plan', id: t.codigo, orgId: String(org._id), titulo: t.titulo, fecha: t.fechaVencimiento || null, conHora: false, cliente: org.nombre });
      }
    }
  }
  const dentro = (x) => !x.fecha ? !desde : (!hasta || ymdAR(x.fecha) <= ymdAR(hasta)) && (!desde || ymdAR(x.fecha) >= ymdAR(desde) || ymdAR(x.fecha) < ymdAR(ahora));
  const deGoogle = await google.eventos().catch(() => []);
  return [...propias, ...planes, ...deGoogle].filter(dentro).sort((a, b) => (a.fecha ? new Date(a.fecha) : Infinity) - (b.fecha ? new Date(b.fecha) : Infinity));
}

async function textoAgenda(usuario, c, rango, ahora = new Date()) {
  const hasta = rango === 'manana' ? new Date(ahora.getTime() + DIA) : new Date(ahora.getTime() + 7 * DIA);
  const desde = rango === 'manana' ? new Date(ahora.getTime() + DIA) : null;
  const items = (await agenda(usuario, { hasta, ahora })).filter((x) => !desde || !x.fecha || ymdAR(x.fecha) === ymdAR(desde) || ymdAR(x.fecha) < ymdAR(ahora));
  await db.plataforma.letiConversaciones.update(c._id, { lista: { tipo: 'agenda', items: items.map((x) => ({ origen: x.origen, id: x.id, orgId: x.orgId || null, titulo: x.titulo })) } });
  if (!items.length) return rango === 'manana' ? 'Mañana no tenés nada agendado.' : 'No tenés nada agendado para esta semana. Decime, por ejemplo, "agendá llamar a la granja el jueves a las 10".';
  const lineas = items.map((x, i) => `${i + 1}. ${cuando(x.fecha, x.conHora, ahora)}: ${x.titulo}${x.cliente ? ` (${x.cliente})` : ''}${x.origen === 'plan' ? ' · plan' : x.origen === 'google' ? ' · Google' : ''}`);
  return `${rango === 'manana' ? 'Para mañana' : 'Esta semana'}:\n${lineas.join('\n')}\n\nPodés decirme "pasá la 2 al lunes", "marcá como hecha la 1" o "agendá …".`;
}

/** Encuentra un ítem de agenda por número de la última lista o por palabras del título. */
async function buscarItem(usuario, c, que) {
  const conv = await db.plataforma.letiConversaciones.get(c._id);
  const n = /^(?:la\s+|el\s+|numero\s+)?(\d{1,2})$/.exec(sinAcentos(que).trim());
  if (n) {
    const item = conv?.lista?.tipo === 'agenda' ? conv.lista.items[Number(n[1]) - 1] : null;
    return item ? { item } : { error: `No tengo el número ${n[1]} en la agenda que te mostré. Pedime "¿qué tengo esta semana?".` };
  }
  const palabras = sinAcentos(que).split(/\s+/).filter((p) => p.length > 2 && !['las', 'los', 'del', 'con', 'para', 'que'].includes(p));
  if (!palabras.length) return { error: '¿Cuál? Decime parte del nombre o el número de la lista.' };
  const todos = await agenda(usuario, {});
  const puntaje = (x) => palabras.filter((p) => sinAcentos(`${x.titulo} ${x.cliente || ''}`).includes(p)).length;
  const ordenados = todos.map((x) => ({ x, p: puntaje(x) })).filter((y) => y.p > 0).sort((a, b) => b.p - a.p);
  if (!ordenados.length) return { error: `No encontré "${que}" en tu agenda.` };
  if (ordenados.length > 1 && ordenados[0].p === ordenados[1].p) return { error: `Hay más de una que coincide con "${que}": ${ordenados.slice(0, 3).map((y) => `"${y.x.titulo}"`).join(', ')}. ¿Cuál?` };
  const x = ordenados[0].x;
  return { item: { origen: x.origen, id: x.id, orgId: x.orgId || null, titulo: x.titulo } };
}

/** ¿"cerrá X" es algo de la agenda? (si no, puede ser una app: "cerrá Brave") */
export async function hayEnAgenda(usuario, c, que) {
  return Boolean((await buscarItem(usuario, c, que)).item);
}

async function marcarHecha(usuario, c, que) {
  const { item, error } = await buscarItem(usuario, c, que);
  if (error) return error;
  if (item.origen === 'plan') {
    const org = await db.plataforma.organizaciones.get(item.orgId);
    await marcarTarea(ctxDe(usuario, org), item.id, { estado: 'completada' });
    return `Marqué como hecha "${item.titulo}" en el plan de ${org.nombre}. ✔️`;
  }
  if (item.origen === 'google') return `"${item.titulo}" es un evento de tu Google Calendar: lo manejás desde ahí.`;
  const hecho = await db.plataforma.agenda.update(item.id, { estado: 'hecha', hechaEn: new Date() });
  await google.sincronizar(hecho, 'hecha').catch(() => null);
  return `Marqué como hecha "${item.titulo}". ✔️`;
}

async function mover(usuario, c, que, fecha, conHora) {
  const { item, error } = await buscarItem(usuario, c, que);
  if (error) return error;
  if (item.origen === 'plan') return `"${item.titulo}" es una tarea del plan de consultoría: su fecha se cambia desde el plan del cliente.`;
  if (item.origen === 'google') return `"${item.titulo}" es un evento de tu Google Calendar: lo cambiás desde ahí.`;
  const movido = await db.plataforma.agenda.update(item.id, { fecha, conHora });
  const g = await google.sincronizar(movido, 'mover').catch(() => null);
  return `Pasé "${item.titulo}" para ${cuando(fecha, conHora)}.${g ? ' También en tu Google.' : ''}`;
}

async function cancelar(usuario, c, que) {
  const { item, error } = await buscarItem(usuario, c, que);
  if (error) return error;
  if (item.origen === 'plan') return `"${item.titulo}" es una tarea del plan de consultoría: se cancela desde el plan del cliente.`;
  if (item.origen === 'google') return `"${item.titulo}" es un evento de tu Google Calendar: lo borrás desde ahí.`;
  const cancelado = await db.plataforma.agenda.update(item.id, { estado: 'cancelada' });
  const g = await google.sincronizar(cancelado, 'borrar').catch(() => null);
  return `Saqué "${item.titulo}" de la agenda${g ? ' y de tu Google' : ''}.`;
}

async function agendar(usuario, { titulo, fecha, conHora, esTarea = false }) {
  // Si el título nombra a un cliente, queda vinculado ("llamar a la granja" → La Granja)
  const orgs = await empresasActivas();
  const t = sinAcentos(titulo);
  const org = orgs.find((o) => {
    const n = sinAcentos(o.nombre).replace(/^(?:la|el|los|las)\s+/, '');
    return n.length >= 3 && t.includes(n);
  });
  const item = await db.plataforma.agenda.create({ usuarioId: usuario.id, titulo: titulo.slice(0, 200), fecha, conHora, organizacionId: org?._id || null, cliente: org?.nombre || '', origen: 'leti' });
  const g = await google.sincronizar(item, 'crear', { esTarea }).catch(() => null);
  const enGoogle = g === 'evento' ? ' También lo pongo en tu Google Calendar, con aviso 30 minutos antes.'
    : g === 'tarea' ? ` También va a tus tareas de Google${conHora ? ' (Google Tasks guarda el día, no la hora)' : ''}.` : '';
  return `Agendado: "${titulo}"${fecha ? ` para ${cuando(fecha, conHora)}` : ' (sin fecha)'}${org ? ` · ${org.nombre}` : ''}.${enGoogle}`;
}

/** Para el resumen del día: lo agendado para hoy (y lo atrasado). */
export async function lineasHoy(usuario, ahora = new Date()) {
  const items = (await db.plataforma.agenda.list({ usuarioId: usuario.id, estado: 'pendiente' }, { sort: { fecha: 1 }, limit: 200 }))
    .filter((x) => x.fecha && ymdAR(x.fecha) <= ymdAR(ahora));
  return items.map((x) => `- ${cuando(x.fecha, x.conHora, ahora)}: ${x.titulo}${x.cliente ? ` (${x.cliente})` : ''}`);
}

/** Ejecuta el pedido y devuelve la respuesta de Leti. */
export async function atender(usuario, c, pedido) {
  switch (pedido.tipo) {
    case 'seguimientos': return textoSeguimientos(usuario, c);
    case 'ver': return verPropuesta(c, pedido.n);
    case 'aprobar': return aprobarPropuesta(usuario, c, pedido.n);
    case 'descartar': return descartarPropuesta(usuario, c, pedido.n, pedido.motivo);
    case 'agenda': return textoAgenda(usuario, c, pedido.rango);
    case 'hecha': return marcarHecha(usuario, c, pedido.que);
    case 'mover': return mover(usuario, c, pedido.que, pedido.fecha, pedido.conHora);
    case 'cancelar': return cancelar(usuario, c, pedido.que);
    case 'agendar': return agendar(usuario, pedido);
    case 'desde_lista': return proponerDesdeLista(c, pedido.texto || '');
    case 'lista_org': return proponerLista(c, pedido);
    case 'agendar_falta': return '¿Qué tarea? Decime, por ejemplo: "generame una tarea para llamar a Juan el viernes a las 10" o "tarea: pagar el monotributo".';
    default: return '';
  }
}

// CRUD para la pantalla de agenda
export const listarAgenda = (usuario) => agenda(usuario, {});
export async function crearItem(usuario, { titulo, fecha, conHora } = {}) {
  const t = String(titulo || '').trim();
  if (t.length < 2) { const e = new Error('Poné un título.'); e.status = 400; throw e; }
  const item = await db.plataforma.agenda.create({ usuarioId: usuario.id, titulo: t.slice(0, 200), fecha: fecha ? new Date(fecha) : null, conHora: Boolean(conHora), origen: 'manual' });
  await google.sincronizar(item, 'crear').catch(() => null);
  return item;
}
export async function cambiarItem(usuario, id, { estado, fecha, conHora, titulo } = {}) {
  const x = await db.plataforma.agenda.get(id);
  if (!x || String(x.usuarioId) !== String(usuario.id)) { const e = new Error('No encontrado.'); e.status = 404; throw e; }
  const cambios = {};
  if (estado !== undefined) { if (!['pendiente', 'hecha', 'cancelada'].includes(estado)) { const e = new Error('Estado inválido.'); e.status = 400; throw e; } cambios.estado = estado; cambios.hechaEn = estado === 'hecha' ? new Date() : null; }
  if (fecha !== undefined) cambios.fecha = fecha ? new Date(fecha) : null;
  if (conHora !== undefined) cambios.conHora = Boolean(conHora);
  if (titulo !== undefined && String(titulo).trim()) cambios.titulo = String(titulo).trim().slice(0, 200);
  const nuevo = await db.plataforma.agenda.update(id, cambios);
  const accion = cambios.estado === 'cancelada' ? 'borrar' : cambios.estado === 'hecha' ? 'hecha' : ('fecha' in cambios || 'conHora' in cambios) ? 'mover' : null;
  if (accion) await google.sincronizar(nuevo, accion).catch(() => null);
  return nuevo;
}

// ---------- Pendientes de aprobación (pantalla de agenda) ----------

/** Propuestas de los agentes en todas las empresas, para aprobarlas o descartarlas desde la agenda. */
export async function seguimientosPendientes(usuario) {
  return (await pendientesDeTodas(usuario)).slice(0, 50).map(({ org, a }) => ({
    orgId: String(org._id), empresa: org.nombre, accionId: String(a._id), tipo: a.tipo, tipoTexto: ICONO[a.tipo] || a.tipo,
    titulo: a.titulo, motivo: a.motivo || '', creada: a.createdAt, laApruebaLaEmpresa: a.tipo === 'enviar_mensaje',
  }));
}
export async function decidirSeguimiento(usuario, orgId, accionId, { decision } = {}) {
  const org = await db.plataforma.organizaciones.get(orgId);
  const a = org && await db.org(String(org._id)).acciones.get(accionId);
  if (!a) throw noEncontrado('Esa propuesta ya no existe.');
  if (a.estado !== 'pendiente') throw conflicto(`Esa propuesta ya está ${a.estado}.`);
  if (decision === 'descartar') { await agentes.rechazar(ctxDe(usuario, org), a._id, { motivo: 'Descartada desde la agenda' }); return { ok: true }; }
  if (decision !== 'aprobar') throw badRequest('Decisión inválida.');
  if (a.tipo === 'enviar_mensaje') throw conflicto(`Ese mensaje lo aprueba y lo manda el equipo de ${org.nombre}.`);
  await motor.ejecutar(ctxDe(usuario, org), a);
  return { ok: true };
}


// ---------- Una lista de tareas (por día) que Leti mostró antes → a la agenda, con tu OK ----------

const NOMBRES_DIA = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];

/**
 * Lee una lista como la que escribe Leti: días ("Lunes", "**Martes:**") y debajo viñetas ("* Crear un plan (2 horas)").
 * Devuelve [{ dia: 0-6 (lunes = 0) | null, titulo }], sin repetidas ni "no hay tareas".
 */
export function tareasDeTexto(texto) {
  const salida = []; const vistas = new Set();
  let dia = null;
  for (const linea of String(texto || '').split('\n')) {
    const l = sinAcentos(linea).replace(/[*_#]/g, '').trim();
    const d = new RegExp(String.raw`^(?:dia\s+\d+\s*[-:.]?\s*)?(${NOMBRES_DIA.join('|')})\b(?:\s+\d{1,2}(?:/\d{1,2})?)?(?:\s+y\s+\w+)?\s*:?$`).exec(l);
    if (d) { dia = NOMBRES_DIA.indexOf(d[1]); continue; }
    const v = /^\s*(?:[-*•·]|\d{1,2}[.)])\s+(.+)$/.exec(linea);
    if (!v) continue;
    const titulo = v[1].replace(/\*\*/g, '').replace(/\s*\((?:\d+(?:[.,]\d+)?\s*(?:h|hs|hora|horas|min|minutos)|[^)]*\bhoras?\b[^)]*)\)\s*$/i, '').replace(/\s+/g, ' ').trim().replace(/[.;]$/, '');
    if (titulo.length < 3 || /^no\s+hay\s+tareas/i.test(sinAcentos(titulo))) continue;
    const clave = sinAcentos(titulo).replace(/\s+/g, ' ').replace(/actualizare\b/, 'actualizar');
    if (vistas.has(clave)) continue;
    vistas.add(clave);
    salida.push({ dia, titulo: titulo.charAt(0).toUpperCase() + titulo.slice(1) });
  }
  return salida;
}

/** Fechas: los días de la semana van a la semana que viene (o a esta, si hoy es lunes); sin día, una por día hábil desde mañana. */
export function fechasParaTareas(tareas, ahora = new Date()) {
  const hoy = new Date(ahora.getTime() - OFFSET);
  const base = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate()));
  const dow = (base.getUTCDay() + 6) % 7; // lunes = 0
  const lunes = new Date(base.getTime() + (dow === 0 ? 0 : 7 - dow) * 864e5);
  let siguiente = new Date(base.getTime() + 864e5);
  const habil = () => { while ([0, 6].includes(siguiente.getUTCDay())) siguiente = new Date(siguiente.getTime() + 864e5); const f = siguiente; siguiente = new Date(siguiente.getTime() + 864e5); return f; };
  return tareas.map((x) => {
    const f = x.dia === null ? habil() : new Date(lunes.getTime() + x.dia * 864e5);
    return { titulo: x.titulo, fecha: new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), f.getUTCDate(), 12) + OFFSET) };
  });
}

/** ¿De qué cliente se habla? En el pedido o en la charla reciente (nombre de la empresa o una palabra propia de él, como "Diego"). */
export async function clienteDeLaCharla(texto, mensajes = []) {
  const orgs = await empresasActivas();
  const comunes = new Set(['empresa', 'grupo', 'consultora', 'comercial', 'servicios', 'la', 'el', 'de', 'del', 'los', 'las', 'sa', 'srl', 'sas']);
  const palabras = (o) => sinAcentos(o.nombre).split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !comunes.has(w));
  // También por las personas del cliente: "Camila" → la organización donde Camila es usuaria (si es una sola)
  let personas = null;
  const porPersona = async (t) => {
    personas ||= (await db.plataforma.usuarios.list({}, { limit: 2000 })).filter((u) => u.organizacionId && u.rol !== 'superadmin' && orgs.some((o) => String(o._id) === String(u.organizacionId)));
    const cand = new Set();
    for (const u of personas) {
      const completo = sinAcentos(u.nombre).replace(/[^a-z0-9]+/g, ' ').trim();
      const nombres = completo.split(' ').filter((w) => w.length >= 4);
      if ((completo && t.includes(` ${completo} `)) || nombres.some((w) => t.includes(` ${w} `))) cand.add(String(u.organizacionId));
    }
    return cand.size === 1 ? orgs.find((o) => String(o._id) === [...cand][0]) : null;
  };
  for (const fuente of [texto, ...mensajes.map((m) => m.texto)]) {
    const t = ` ${sinAcentos(fuente || '').replace(/[^a-z0-9]+/g, ' ')} `;
    const o = orgs.find((x) => t.includes(` ${sinAcentos(x.nombre).replace(/[^a-z0-9]+/g, ' ').trim()} `)) || orgs.find((x) => palabras(x).some((w) => t.includes(` ${w} `))) || await porPersona(t);
    if (o) return o;
  }
  return null;
}

async function proponerDesdeLista(c, texto = '') {
  const previos = await db.plataforma.letiMensajes.list({ conversacionId: c._id, estado: 'listo' }, { sort: { createdAt: -1 }, limit: 12 });
  const fuente = previos.find((m) => m.rol === 'leti' && tareasDeTexto(m.texto).length >= 2);
  if (!fuente) return 'No encontré una lista de tareas en esta charla. Pedime primero el plan ("armame las tareas de la semana para …") y después decime "pasalas a la agenda". O agendá una por una: "tarea: definir el objetivo de la campaña el lunes".';
  const items = fechasParaTareas(tareasDeTexto(fuente.texto)).slice(0, 30);
  // Si la charla es sobre un cliente, van a las Tareas de ese cliente (salvo que pidas "mi agenda")
  const miAgenda = /\bmi\s+agenda\b|\bmi\s+calendario\b/.test(texto);
  const org = miAgenda ? null : await clienteDeLaCharla(texto, previos);
  await db.plataforma.letiConversaciones.update(c._id, { pendienteAgenda: { items, cuando: new Date(), organizacionId: org ? String(org._id) : null, cliente: org?.nombre || '' } });
  const porDia = new Map();
  for (const i of items) { const k = cuando(i.fecha, false); porDia.set(k, [...(porDia.get(k) || []), i.titulo]); }
  const destino = org ? `en las **Tareas de ${org.nombre}** (las ves en su CRM → Tareas, a tu nombre)` : 'en tu **Agenda** (como tareas del día, también en tus tareas de Google)';
  return [`Voy a crear **${items.length} tareas** ${destino}:`, '',
    ...[...porDia].map(([dia, lista]) => `**${dia.charAt(0).toUpperCase() + dia.slice(1)}**\n${lista.map((x) => `- ${x}`).join('\n')}`), '',
    `Saqué las repetidas. ¿Las creo? Respondé **"sí"** o **"no"**.${org ? ' Si las querés en tu agenda personal, decime **"en mi agenda"**.' : ' Si son de un cliente, decime **"en las tareas de …"** con su nombre.'}`].join('\n');
}

/** La lista vino en el mismo mensaje: se propone entera (todas, no un resumen) y se crea con tu OK. */
async function proponerLista(c, pedido) {
  const previos = await db.plataforma.letiMensajes.list({ conversacionId: c._id, estado: 'listo' }, { sort: { createdAt: -1 }, limit: 6 });
  const repartidas = fechasParaTareas(pedido.items.filter((x) => !x.fecha));
  let k = 0;
  const items = pedido.items.map((x) => (x.fecha ? { titulo: x.titulo, fecha: x.fecha } : repartidas[k++]));
  const miAgenda = /\bmi\s+agenda\b|\bmi\s+calendario\b/.test(sinAcentos(pedido.pedido));
  const org = miAgenda ? null : await clienteDeLaCharla(pedido.pedido, previos);
  await db.plataforma.letiConversaciones.update(c._id, { pendienteAgenda: { items, cuando: new Date(), organizacionId: org ? String(org._id) : null, cliente: org?.nombre || '' } });
  const destino = org ? `en las **Tareas de ${org.nombre}**` : 'en tu **Agenda**';
  return [`Voy a crear **${items.length} tareas** ${destino}:`, '',
    ...items.map((x, i) => `${i + 1}. ${x.titulo} · ${cuando(x.fecha, false)}`), '',
    `¿Las creo? Respondé **"sí"** o **"no"**.${org ? '' : ' Si son de una organización, decime **"en …"** con su nombre.'}`].join('\n');
}

/** Respuesta a "¿las agendo?": "sí" las crea; "no" o cualquier otra cosa descarta la propuesta. Devuelve texto o null. */
export async function responderPendienteAgenda(usuario, c, contenido) {
  const p = c?.pendienteAgenda;
  if (!p) return null;
  await db.plataforma.letiConversaciones.update(c._id, { pendienteAgenda: null });
  if (Date.now() - new Date(p.cuando) > 30 * 60e3) return null;
  const t = sinAcentos(String(contenido).trim().replace(/^(?:lett?[iyí][\s,:]+)/i, '')).replace(/[¿?¡!.]+/g, '').trim();
  if (/^(?:no|cancela|dejalo|olvidalo|no\s+las\s+agendes)$/.test(t)) return 'Listo, no agendé nada.';
  const aMiAgenda = /^(?:(?:si\s*,?\s*)?(?:en|a)\s+mi\s+agenda|ponelas\s+en\s+mi\s+agenda)$/.test(t);
  if (!aMiAgenda && !/^(?:si\s*,?\s*)?(?:en|a|para)\s+/.test(t) && !/^(?:si|sip|dale|ok|okey|confirmo|agendalas|crealas|hacelo|de\s+una|si\s*,?\s*(?:dale|agendalas|crealas))$/.test(t)) return null;
  // "en las tareas de Diego", "en Empresa B": a otro cliente
  const otro = !aMiAgenda && /^(?:si\s*,?\s*)?(?:en|a|para)\s+(?:las\s+tareas\s+de\s+|el\s+crm\s+de\s+)?(.+)$/.exec(t);
  const orgElegida = otro ? await clienteDeLaCharla(otro[1], []) : null;
  if (otro && !orgElegida) {
    await db.plataforma.letiConversaciones.update(c._id, { pendienteAgenda: { ...p, cuando: new Date() } });
    return `No encontré un cliente que se llame "${otro[1]}". Decime "sí" para crearlas donde te dije, o "en mi agenda".`;
  }
  if (orgElegida) Object.assign(p, { organizacionId: String(orgElegida._id), cliente: orgElegida.nombre });
  if (p.organizacionId && !aMiAgenda) {
    const r = db.org(p.organizacionId);
    for (const i of p.items) {
      await r.tareas.create({ organizacionId: p.organizacionId, owner: usuario.id, creadaPor: usuario.id, titulo: String(i.titulo).slice(0, 150), descripcion: 'Creada por Leti (lista confirmada en la charla).', fechaVencimiento: new Date(i.fecha), prioridad: 'media', estado: 'pendiente', contactoId: null, contactoNombre: '', oportunidadId: null, dependeDe: [] });
    }
    return `${p.items.length} tareas creadas en ${p.cliente}. Las ves entrando a ${p.cliente} → Tareas ("Mis tareas"), ordenadas por vencimiento.`;
  }
  let google = '';
  for (const i of p.items) {
    const item = await db.plataforma.agenda.create({ usuarioId: usuario.id, titulo: String(i.titulo).slice(0, 200), fecha: new Date(i.fecha), conHora: false, organizacionId: null, cliente: '', origen: 'leti' });
    const g = await google_sincronizar(item);
    if (g === 'tarea' || g === 'evento') google = ' También están en tus tareas de Google.';
  }
  return `${p.items.length} tareas creadas en tu agenda.${google} Las ves en Agenda; preguntame "¿qué tengo esta semana?".`;
}
const google_sincronizar = (item) => google.sincronizar(item, 'crear', { esTarea: true }).catch(() => null);
