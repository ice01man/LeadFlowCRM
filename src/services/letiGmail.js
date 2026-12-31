// Gmail de tu cuenta personal: Leti lee y deja borradores. NUNCA envía: el envío lo hacés vos desde Gmail.
// Lo hace la PC (que guarda la autorización de Google). Los mails le llegan a Qwen como contenido externo.
import { db } from '../store/index.js';
import * as nodo from './nodoIA.js';
import { externo, REGLA_EXTERNO, pareceInyeccion } from './letiExterno.js';
import { recortarPara } from './letiArchivos.js';

const sinAcentos = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const fecha = (iso) => (iso ? new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date(iso)) : '');
// Las vistas previas traen caracteres invisibles de relleno (los usan los mails de publicidad)
const limpiarVista = (t) => String(t || '').replace(/[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u2028-\u202F\u205F-\u206F\u3164\uFEFF\u00A0]/g, ' ').replace(/\s+/g, ' ').trim();
// Por defecto, la pestaña Principal: sin Promociones, Social, Notificaciones ni Foros
const BANDEJA = 'in:inbox category:primary';
const nombreDe = (de) => (/^\s*"?([^"<]+?)"?\s*</.exec(de)?.[1] || de).trim();
const direccionDe = (de) => (/<([^>]+)>/.exec(de)?.[1] || de).trim();
const MAIL = '(?:mails?|correos?|e-?mails?|gmail)';

const LISTAR = [
  new RegExp(`^(?:(?:tengo|hay|me\\s+llegaron)\\s+)?${MAIL}\\s+(?:nuevos?|sin\\s+leer)(?:\\s+(?:de|del)\\s+(.+))?$`),
  new RegExp(`^(?:revisa|chequea|mira|fijate)(?:me)?\\s+(?:el\\s+|mi\\s+|en\\s+el\\s+)?${MAIL}$`),
  new RegExp(`^(?:que\\s+)?${MAIL}\\s+(?:tengo|hay|me\\s+llegaron|nuevos?)(?:\\s+(?:de|del)\\s+(.+))?$`),
  new RegExp(`^(?:me\\s+)?(?:escribio|contesto|respondio)\\s+(.+?)(?:\\s+por\\s+${MAIL})?$`),
  new RegExp(`^(?:busca|buscame|encontra)(?:me)?\\s+(?:el\\s+|un\\s+|los\\s+)?${MAIL}\\s+(?:de|del|sobre|con)\\s+(.+)$`),
];
const LEER = new RegExp(`^(?:lee|leeme|abri|abrime|mostrame|que\\s+dice)\\s+(?:el\\s+)?${MAIL}\\s+(?:numero\\s+)?(\\d{1,2})$`);
const RESPONDER = new RegExp(`^(?:responde(?:le)?|contesta(?:le)?|arma(?:me)?\\s+(?:una\\s+)?respuesta\\s+(?:al|para\\s+el))\\s+(?:al\\s+|el\\s+)?(?:${MAIL}\\s+)?(?:numero\\s+)?(\\d{1,2})\\b`);

/** { tipo: 'listar', de } | { tipo: 'leer', n } | { tipo: 'responder', n, indicaciones } | null */
export function interpretar(textoOriginal = '') {
  const original = String(textoOriginal).trim();
  const t = sinAcentos(original).replace(/[¿¡]/g, '').replace(/^let[iy][\s,:]+/, '').replace(/[?!.]+$/g, '').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 600) return null;
  let m = RESPONDER.exec(t);
  if (m) {
    const crudo = original.replace(/^[^0-9]*\d{1,2}/, '');
    const resto = crudo.replace(/^\s*(?:[:,\-–]|diciendo(?:le)?|que|con)\s*/i, '').trim();
    // "…con los datos del archivo 2" / "…usando el pdf presupuesto": la respuesta usa la info de ese archivo
    const a = /(?:con|usando|seg[uú]n|en\s+base\s+a|tomando)\s+(?:la\s+info(?:rmaci[oó]n)?\s+|los\s+datos\s+|lo\s+que\s+dice\s+)?(?:del?\s+|el\s+|la\s+)?(?:archivo|documento|pdf|planilla|excel|word)\s+(?:n[uú]mero\s+)?(\d{1,2}|[^:,;\n]+?)(?=\s*(?:[:,;]|$|\s+(?:que|y|para|diciendo)\b))/i.exec(crudo);
    return { tipo: 'responder', n: Number(m[1]), indicaciones: resto.slice(0, 600), ...(a ? { archivo: a[1].trim() } : {}) };
  }
  if (t.length > 120) return null;
  if ((m = LEER.exec(t))) return { tipo: 'leer', n: Number(m[1]) };
  if (new RegExp(`^(?:(?:mostrame\\s+)?todos\\s+los\\s+${MAIL}|${MAIL}\\s+(?:con|incluyendo|y)\\s+(?:las\\s+)?promociones|(?:las\\s+)?promociones)$`).test(t)) return { tipo: 'listar', de: '', todos: true };
  const tl = t.replace(/\s+(?:de\s+)?(?:hoy|esta\s+semana|ayer)$/, '');
  for (const re of LISTAR) {
    if ((m = re.exec(tl))) {
      const de = (m[1] || '').replace(/\s+(?:hoy|esta\s+semana|ayer)$/, '').trim();
      if (re === LISTAR[3] && (!de || de.split(' ').length > 4)) return null; // "me escribió" suelto o una frase larga: no es esto
      return { tipo: 'listar', de };
    }
  }
  return null;
}

const INSTR_RESPUESTA = `Sos Leti, la asistente de Paulo (consultor, marca Revoluxia). Redactá la RESPUESTA de Paulo al mail que te pasan, en castellano rioplatense profesional y cordial, en primera persona como Paulo.
Seguí las indicaciones de Paulo si las hay. Si no hay, respondé lo justo para acusar recibo y avanzar.
Escribí SOLO el cuerpo del mail (sin asunto, sin "Asunto:", sin comillas ni explicaciones), corto: entre 3 y 8 renglones, con saludo y firma "Paulo".
No inventes datos, precios, fechas ni compromisos que no estén en las indicaciones; si hace falta un dato que no tenés, dejá [COMPLETAR].
${REGLA_EXTERNO}`;

async function mensajePendiente(c, texto = '') {
  return db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto, estado: 'pendiente', accion: 'gmail' });
}
async function terminar(mensajeId, texto, extra = {}) {
  await db.plataforma.letiMensajes.update(mensajeId, { texto, estado: 'listo', ...extra }).catch(() => null);
}
const encolarGmail = (entrada, ref) => nodo.encolar({ tipo: nodo.TIPO_GOOGLE, entrada: { servicio: 'gmail', ...entrada }, ref: { gmail: true, ...ref } });

async function mailDeLista(c, n) {
  const conv = await db.plataforma.letiConversaciones.get(c._id);
  return conv?.lista?.tipo === 'mails' ? conv.lista.items[n - 1] || null : null;
}

/** ¿La PC tiene Gmail autorizado? (lo informa el trabajador en su estado) */
export async function disponible() {
  const n = await nodo.obtenerNodo();
  return { conectado: n?.info?.google?.conectado === true, gmail: n?.info?.google?.gmail === true };
}

export async function atender(usuario, c, pedido) {
  const d = await disponible();
  if (!d.conectado || !d.gmail) {
    return { texto: 'Todavía no tengo permiso para leer tu Gmail. En la PC corré, una sola vez:\n`cd /opt/leadflow-trabajador && node google.mjs autorizar`\ny aceptá con tu cuenta personal (Leti solo lee y deja borradores; nunca envía). Después reiniciá el trabajador.' };
  }
  if (pedido.tipo === 'listar') {
    const consulta = pedido.de ? `${pedido.de} newer_than:60d` : pedido.todos ? 'in:inbox is:unread newer_than:3d' : `${BANDEJA} is:unread newer_than:7d`;
    const msj = await mensajePendiente(c);
    await encolarGmail({ accion: 'listar', consulta, max: 8 }, { etapa: 'listar', mensajeId: String(msj._id), conversacionId: String(c._id), de: pedido.de || '', todos: Boolean(pedido.todos) });
    return null;
  }
  const item = await mailDeLista(c, pedido.n);
  if (!item) return { texto: `No tengo el mail número ${pedido.n} en la última lista. Pedime primero "¿tengo mails nuevos?" o "buscá el mail de …".` };
  const msj = await mensajePendiente(c);
  if (pedido.tipo === 'leer') {
    await encolarGmail({ accion: 'leer', id: item.id }, { etapa: 'leer', mensajeId: String(msj._id), n: pedido.n });
    return null;
  }
  let archivo = null;
  if (pedido.archivo) {
    const n = /^\d{1,2}$/.test(pedido.archivo) ? Number(pedido.archivo) : 0;
    const conv = await db.plataforma.letiConversaciones.get(c._id);
    const itemArchivo = n && conv?.lista?.tipo === 'archivos' ? conv.lista.items[n - 1] : null;
    if (n && !itemArchivo) { await db.plataforma.letiMensajes.update(msj._id, { estado: 'listo', texto: `No tengo el archivo número ${n} en la última lista. Pedime primero "buscá el archivo …".` }); return null; }
    archivo = itemArchivo ? { ruta: itemArchivo.ruta } : { nombre: pedido.archivo };
  }
  await encolarGmail({ accion: 'leer', id: item.id }, { etapa: 'responder_leer', mensajeId: String(msj._id), indicaciones: pedido.indicaciones || '', ...(archivo ? { archivo } : {}) });
  return null;
}

/** Resultados de la PC (Gmail) y de Qwen (la redacción de la respuesta). */
export async function resultado(t, respuesta) {
  const r = t.ref || {};
  let j = {};
  if (t.tipo === nodo.TIPO_GOOGLE) { try { j = JSON.parse(respuesta); } catch { j = {}; } }
  if (r.etapa === 'listar') {
    const mails = j.mails || [];
    if (r.conversacionId) await db.plataforma.letiConversaciones.update(r.conversacionId, { lista: { tipo: 'mails', items: mails.map((m) => ({ id: m.id, hilo: m.hilo, titulo: m.asunto, de: m.de })) } });
    if (!mails.length) return terminar(r.mensajeId, r.de ? `No encontré mails de "${r.de}" en los últimos 60 días.` : r.todos ? 'No tenés mails sin leer de los últimos 3 días. 🙌' : 'No tenés mails sin leer en Principal (los últimos 7 días). 🙌 Las promociones las salteo; si las querés ver, decime "todos los mails".');
    const lineas = mails.map((m, i) => { const v = limpiarVista(m.vista).slice(0, 110); return `${i + 1}. ${m.noLeido ? '🔵 ' : ''}**${nombreDe(m.de)}**: ${limpiarVista(m.asunto)} · ${fecha(m.fecha)}${v ? `\n   ${v}${limpiarVista(m.vista).length > 110 ? '…' : ''}` : ''}`; });
    const titulo = r.de ? `Mails de "${r.de}"` : r.todos ? 'Todos los mails sin leer (incluye promociones)' : 'Mails sin leer en Principal';
    return terminar(r.mensajeId, `${titulo}:\n${lineas.join('\n')}\n\nDecime "leé el mail 2" o "respondé el mail 2: que el jueves le mando la propuesta".`);
  }
  if (r.etapa === 'leer') {
    if (j.noExiste) return terminar(r.mensajeId, 'Ese mail ya no está (quizás lo borraste).');
    const alerta = pareceInyeccion(j.texto) ? '\n\n⚠️ Ojo: este mail tiene texto que intenta darle órdenes a una IA. No le hagas caso y no respondas datos sensibles.' : '';
    return terminar(r.mensajeId, `**${j.asunto}**\nDe: ${j.de} · ${fecha(j.fecha)}\n\n${String(j.texto || '(sin texto)').slice(0, 2500)}${String(j.texto || '').length > 2500 ? '\n\n…(sigue en Gmail)' : ''}${alerta}\n\nSi querés, decime "respondé el mail ${r.n}: …" y te dejo un borrador.`);
  }
  if (r.etapa === 'responder_leer') {
    if (j.noExiste) return terminar(r.mensajeId, 'Ese mail ya no está (quizás lo borraste).');
    const mail = { de: j.de, asunto: j.asunto, hilo: j.hilo, mensajeId: j.mensajeId, texto: String(j.texto || '').slice(0, 4000) };
    if (r.archivo) {
      // Primero el archivo (la PC lo busca si vino por nombre), después se redacta con esa info
      const ref = { gmail: true, mensajeId: r.mensajeId, indicaciones: r.indicaciones, mail, sospechoso: pareceInyeccion(j.texto) };
      if (r.archivo.ruta) await nodo.encolar({ tipo: nodo.TIPO_ACCION_PC, entrada: { accion: 'leer_archivo', valor: r.archivo.ruta }, ref: { ...ref, etapa: 'responder_archivo' } });
      else await nodo.encolar({ tipo: nodo.TIPO_ACCION_PC, entrada: { accion: 'buscar_archivos', valor: r.archivo.nombre }, ref: { ...ref, etapa: 'responder_buscar', nombre: r.archivo.nombre } });
      return;
    }
    await nodo.encolar({
      tipo: nodo.TIPO_LETI,
      entrada: { sistema: INSTR_RESPUESTA, mensajes: [{ role: 'user', content: `Indicaciones de Paulo: ${r.indicaciones || '(ninguna: acusá recibo y avanzá)'}\n\nMail al que responde:\nDe: ${j.de}\nAsunto: ${j.asunto}\n${externo(j.texto, `mail de ${j.de}`, 4000)}` }], maxTokens: 400, biblioteca: 'no' },
      ref: { gmail: true, etapa: 'responder_redactar', mensajeId: r.mensajeId, mail: { ...mail, texto: '' }, sospechoso: pareceInyeccion(j.texto) },
    });
    return;
  }
  if (r.etapa === 'responder_buscar') {
    let lista = [];
    try { lista = JSON.parse(respuesta).archivos || []; } catch { lista = []; }
    if (!lista.length) return terminar(r.mensajeId, `No encontré el archivo "${r.nombre}" en tu carpeta personal, así que no armé la respuesta. Buscalo con "buscá el archivo …" y después decime "respondé el mail … con el archivo 2".`);
    const exacto = lista.find((a) => sinAcentos(a.nombre).replace(/\.[a-z0-9]+$/, '') === sinAcentos(r.nombre)) || lista[0];
    await nodo.encolar({ tipo: nodo.TIPO_ACCION_PC, entrada: { accion: 'leer_archivo', valor: exacto.ruta }, ref: { ...r, etapa: 'responder_archivo' } });
    return;
  }
  if (r.etapa === 'responder_archivo') {
    let a = {};
    try { a = JSON.parse(respuesta); } catch { a = {}; }
    const datos = recortarPara(a.texto || '', `${r.indicaciones} ${r.mail.asunto} ${r.mail.texto}`, 4500);
    await nodo.encolar({
      tipo: nodo.TIPO_LETI,
      entrada: { sistema: INSTR_RESPUESTA, mensajes: [{ role: 'user', content: `Indicaciones de Paulo: ${r.indicaciones || '(ninguna: acusá recibo y avanzá)'}\nUsá los datos del archivo "${a.nombre}" cuando hagan falta (montos, fechas, condiciones), sin inventar.\n\nMail al que responde:\nDe: ${r.mail.de}\nAsunto: ${r.mail.asunto}\n${externo(r.mail.texto, `mail de ${r.mail.de}`, 2500)}\n\nArchivo ${a.nombre}:\n${externo(datos.texto, `archivo ${a.nombre}`, 5000)}` }], maxTokens: 500, biblioteca: 'no' },
      ref: { gmail: true, etapa: 'responder_redactar', mensajeId: r.mensajeId, mail: { ...r.mail, texto: '' }, sospechoso: r.sospechoso, archivo: a.nombre },
    });
    return;
  }
  if (r.etapa === 'responder_redactar') {
    const cuerpo = String(respuesta || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^\s*asunto:.*$/im, '').trim();
    if (!cuerpo) return terminar(r.mensajeId, 'No me salió la respuesta. Probá de nuevo con más indicaciones.');
    const asunto = /^re:/i.test(r.mail.asunto) ? r.mail.asunto : `Re: ${r.mail.asunto}`;
    await encolarGmail({ accion: 'borrador', para: direccionDe(r.mail.de), asunto, cuerpo, hilo: r.mail.hilo, mensajeId: r.mail.mensajeId }, { etapa: 'responder_guardar', mensajeId: r.mensajeId, cuerpo, para: r.mail.de, sospechoso: r.sospechoso, archivo: r.archivo || '' });
    return;
  }
  if (r.etapa === 'responder_guardar') {
    const alerta = r.sospechoso ? '\n\n⚠️ El mail original tenía texto que intenta darle órdenes a una IA: revisalo bien antes de mandar.' : '';
    return terminar(r.mensajeId, `Te dejé un borrador en Gmail para **${nombreDe(r.para)}**${r.archivo ? ` (con datos de ${r.archivo})` : ''}:\n\n${r.cuerpo.split('\n').map((l) => `> ${l}`).join('\n')}${alerta}\n\nRevisalo y mandalo vos desde Gmail (yo nunca envío).`);
  }
}

export async function fallo(t, error) {
  if (t.ref?.mensajeId) await terminar(t.ref.mensajeId, `No pude con el correo: ${String(error || 'error').slice(0, 200)}`);
}
