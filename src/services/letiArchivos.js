// Apps y archivos de la PC: "abrí Brave", "cerrá Chrome", "buscá el archivo presupuesto", "abrí el archivo 2",
// "leé el archivo 1", "¿qué dice el archivo 2 sobre los precios?".
// Lo hace el ayudante del escritorio en la PC (con sus reglas: solo tu carpeta personal, nada oculto, nada con
// claves, nada del banco/trabajo, nunca modifica ni borra). Leer y resumir lo hace Qwen en la PC.
import { db } from '../store/index.js';
import * as nodo from './nodoIA.js';
import { externo, REGLA_EXTERNO } from './letiExterno.js';

const sinAcentos = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const fecha = (iso) => (iso ? new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date(iso)) : '');
const tamano = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
export const MAX_PARA_MODELO = 7000; // lo que entra cómodo en el contexto de Qwen en la PC (junto con la pregunta)

const COSA_ARCHIVO = '(?:archivo|documento|pdf|planilla|excel|word|presentacion|power\\s*point|txt|doc)';
const PARECE_ARCHIVO = new RegExp(`\\b${COSA_ARCHIVO}s?\\b|\\.[a-z0-9]{2,5}$`);
const NO_SON_APPS = /^(?:el\s+|la\s+|los\s+|las\s+)?(?:tema|temas|musica|youtube\s+music|mail|correo|mails|plan|propuesta|reunion|minuta|conversacion|charla|chat|sesion|puerto|puertos|caja|ventas?|mes|dia|semana|todos\s+los\s+temas|la\s+compu|la\s+pc|pc)\b/;

const APP = '(?:apps?|aplicaciones?|programas?)';

/** { tipo: 'abrir_app'|'cerrar_app'|'apps'|'buscar'|'abrir_archivo'|'leer', ... } | null */
export function interpretar(textoOriginal = '') {
  const original = String(textoOriginal).trim();
  const t = sinAcentos(original).replace(/[¿¡]/g, '').replace(/^let[iy][\s,:]+/, '').replace(/[?!.]+$/g, '').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 300) return null;
  let m;
  // Consultar apps: "¿qué apps tengo?", "¿qué programas están abiertos?", "¿tengo una app para PDF?", "¿está abierto Brave?"
  if ((m = new RegExp(`^(?:que|cuales)\\s+(?:son\\s+(?:las|los)\\s+)?${APP}\\s+(?:tengo\\s+|hay\\s+)?(?:abiert[oa]s|corriendo|en\\s+uso|activ[oa]s)$|^(?:que|cuales)\\s+${APP}\\s+(?:estan|tengo)\\s+(?:abiert[oa]s|corriendo)$`).exec(t))) return { tipo: 'apps', abiertas: true, filtro: '' };
  if ((m = new RegExp(`^(?:que|cuales)\\s+${APP}\\s+(?:tengo|hay)(?:\\s+instalad[oa]s)?(?:\\s+(?:de|para|con)\\s+(.+))?$|^(?:lista(?:me)?|mostrame)\\s+(?:las\\s+|los\\s+|mis\\s+)?${APP}(?:\\s+(?:de|para)\\s+(.+))?$`).exec(t))) return { tipo: 'apps', abiertas: false, filtro: (m[1] || m[2] || '').trim() };
  if ((m = new RegExp(`^(?:tengo|hay)\\s+(?:instalad[oa]\\s+)?(?:una?\\s+|algun[oa]?\\s+)?(?:${APP}\\s+)?(?:de\\s+|para\\s+|que\\s+se\\s+llame\\s+)?(.+?)(?:\\s+instalad[oa])?$`).exec(t)) && new RegExp(`\\b${APP}\\b|instalad`).test(t)) return { tipo: 'apps', abiertas: false, filtro: m[1].trim(), pregunta: true };
  if ((m = /^(?:esta|estan)\s+(?:abiert[oa]s?|corriendo)\s+(?:el\s+|la\s+)?(.+)$|^(?:el\s+|la\s+)?(.+?)\s+(?:esta|sigue)\s+(?:abiert[oa]|corriendo)$/.exec(t)) && !NO_SON_APPS.test(m[1] || m[2])) return { tipo: 'apps', abiertas: true, filtro: (m[1] || m[2]).trim(), pregunta: true };
  // Leer: "leé el archivo 2", "resumime el pdf presupuesto", "¿qué dice el archivo 1 sobre los precios?"
  if ((m = new RegExp(`^(?:lee(?:me)?|resumi(?:me)?|resume(?:me)?|que\\s+dice|que\\s+hay\\s+en|revisa(?:me)?|analiza(?:me)?)\\s+(?:el\\s+|la\\s+|ese\\s+|esa\\s+)?${COSA_ARCHIVO}\\s+(?:numero\\s+)?(.+?)(?:\\s+(?:y\\s+)?(?:sobre|acerca\\s+de|respecto\\s+de|y\\s+decime|y\\s+contame)\\s+(.+))?$`).exec(t))) {
    const limpio = original.replace(/[?!.\s]+$/, '');
    const pregunta = m[2] ? limpio.slice(limpio.length - m[2].length).trim() : '';
    return { tipo: 'leer', que: m[1].trim(), pregunta };
  }
  // Buscar: "buscá el archivo presupuesto", "¿dónde está el pdf de la propuesta?"
  if ((m = new RegExp(`^(?:busca(?:me)?|encontra(?:me)?|donde\\s+(?:esta|tengo|guarde)|tengo\\s+(?:un|el))\\s+(?:el\\s+|la\\s+|los\\s+|las\\s+|un\\s+|una\\s+|mis\\s+)?${COSA_ARCHIVO}s?\\s+(?:de\\s+|del\\s+|de\\s+la\\s+|sobre\\s+|que\\s+se\\s+llama\\s+|llamado\\s+)?(.+)$`).exec(t))) return { tipo: 'buscar', que: m[1].trim() };
  // Abrir un archivo: "abrí el archivo 2", "abrí el pdf presupuesto"
  if ((m = new RegExp(`^(?:abri(?:me)?|abre|mostrame)\\s+(?:el\\s+|la\\s+)?${COSA_ARCHIVO}\\s+(?:numero\\s+)?(.+)$`).exec(t))) return { tipo: 'abrir_archivo', que: m[1].trim() };
  // Apps: "abrí Brave", "cerrá Chrome", "salí de Spotify"
  if ((m = /^(?:abri(?:me)?|abre|inicia(?:me)?|lanza(?:me)?|arranca(?:me)?|prende(?:me)?)\s+(?:el\s+|la\s+)?(?:programa\s+|app\s+|aplicacion\s+|navegador\s+)?(.+)$/.exec(t))) {
    if (NO_SON_APPS.test(m[1]) || PARECE_ARCHIVO.test(m[1]) || m[1].split(' ').length > 4) return null;
    return { tipo: 'abrir_app', app: m[1].trim() };
  }
  if ((m = /^(?:cerra(?:me)?|cierra|cerrame|sali\s+de|terminar?)\s+(?:el\s+|la\s+)?(?:programa\s+|app\s+|aplicacion\s+|navegador\s+)?(.+)$/.exec(t))) {
    if (NO_SON_APPS.test(m[1]) || PARECE_ARCHIVO.test(m[1]) || m[1].split(' ').length > 4) return null;
    return { tipo: 'cerrar_app', app: m[1].trim() };
  }
  return null;
}

const SI = /^(?:si|sí|dale|ok|okey|de\s+una|cerrala|cerralo|confirmo|hacelo|adelante|obvio)\b/i;
const NO = /^(?:no|nop|cancela|deja|mejor\s+no|todavia\s+no)\b/i;

async function pendiente(c, accion, extra = {}) {
  const m = await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: '', estado: 'pendiente', accion: 'archivos' });
  const t = await nodo.encolar({ tipo: nodo.TIPO_ACCION_PC, entrada: { accion, ...extra.entrada }, ref: { archivos: true, etapa: accion, mensajeId: String(m._id), conversacionId: String(c._id), ...extra.ref } });
  await db.plataforma.letiMensajes.update(m._id, { trabajoId: String(t._id) });
  return m;
}

async function archivoDeLista(c, que) {
  const n = /^(?:el\s+)?(\d{1,2})$/.exec(sinAcentos(que).trim());
  if (!n) return null;
  const conv = await db.plataforma.letiConversaciones.get(c._id);
  return conv?.lista?.tipo === 'archivos' ? conv.lista.items[Number(n[1]) - 1] || null : null;
}

/** Atiende el pedido. Devuelve { texto } (al instante) o null (lo hace la PC y avisa en el chat). */
export async function atender(usuario, c, pedido) {
  if (pedido.tipo === 'apps') { await pendiente(c, pedido.abiertas ? 'apps_abiertas' : 'apps', { entrada: { valor: pedido.filtro || '' }, ref: { filtro: pedido.filtro || '', pregunta: Boolean(pedido.pregunta) } }); return null; }
  if (pedido.tipo === 'abrir_app') { await pendiente(c, 'abrir_app', { entrada: { valor: pedido.app } }); return null; }
  if (pedido.tipo === 'cerrar_app') {
    // Cerrar pide tu OK: puede haber algo sin guardar
    await db.plataforma.letiConversaciones.update(c._id, { pendienteCerrar: { app: pedido.app, cuando: new Date() } });
    return { texto: `¿Cierro **${pedido.app}**? Se cierran todas sus ventanas (si es un navegador, las pestañas se recuperan al abrirlo). Respondé **"sí"** o **"no"**.` };
  }
  if (pedido.tipo === 'buscar') { await pendiente(c, 'buscar_archivos', { entrada: { valor: pedido.que }, ref: { que: pedido.que } }); return null; }
  // Abrir o leer: por número de la última lista, o por nombre (primero se busca)
  const item = await archivoDeLista(c, pedido.que);
  if (/^\d{1,2}$/.test(sinAcentos(pedido.que).replace(/^el\s+/, '')) && !item) return { texto: `No tengo el archivo número ${pedido.que} en la última lista. Pedime primero "buscá el archivo …".` };
  if (item) {
    if (pedido.tipo === 'abrir_archivo') await pendiente(c, 'abrir_archivo', { entrada: { valor: item.ruta } });
    else await pendiente(c, 'leer_archivo', { entrada: { valor: item.ruta }, ref: { pregunta: pedido.pregunta || '' } });
    return null;
  }
  await pendiente(c, 'buscar_archivos', { entrada: { valor: pedido.que }, ref: { que: pedido.que, despues: pedido.tipo, pregunta: pedido.pregunta || '' } });
  return null;
}

/** "sí"/"no" a una confirmación de cerrar app pendiente. Devuelve true si lo atendió. */
export async function responderPendiente(c, contenido) {
  const conv = await db.plataforma.letiConversaciones.get(c._id);
  const p = conv?.pendienteCerrar;
  if (!p?.app) return false;
  const t = sinAcentos(contenido).trim();
  const vieja = Date.now() - new Date(p.cuando) > 10 * 60e3;
  await db.plataforma.letiConversaciones.update(c._id, { pendienteCerrar: null });
  if (vieja || (!SI.test(t) && !NO.test(t))) return false;
  if (NO.test(t)) { await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: `Listo, no cierro ${p.app}.`, estado: 'listo', accion: 'archivos' }); return true; }
  await pendiente(c, 'cerrar_app', { entrada: { valor: p.app } });
  return true;
}

/** Elige los pedazos del texto que más tienen que ver con la pregunta, para que entren en el modelo. */
export function recortarPara(texto, pregunta = '', max = MAX_PARA_MODELO) {
  const t = String(texto || '');
  if (t.length <= max) return { texto: t, recortado: false };
  const palabras = sinAcentos(pregunta).split(/[^a-z0-9ñ]+/).filter((p) => p.length > 3);
  if (!palabras.length) return { texto: t.slice(0, max), recortado: true };
  const trozos = t.match(/[\s\S]{1,900}(?=\n|$)|[\s\S]{1,900}/g) || [];
  const puntos = trozos.map((x, i) => ({ i, x, p: palabras.reduce((s, w) => s + (sinAcentos(x).split(w).length - 1), 0) }));
  const elegidos = new Set([0]);
  let largo = trozos[0]?.length || 0;
  for (const z of [...puntos].sort((a, b) => b.p - a.p)) {
    if (z.p === 0 || largo + z.x.length > max) continue;
    elegidos.add(z.i); largo += z.x.length;
  }
  return { texto: [...elegidos].sort((a, b) => a - b).map((i) => trozos[i]).join('\n[…]\n'), recortado: true };
}

const INSTR_ARCHIVO = `Sos Leti, la asistente de Paulo. Te pasan el texto de un archivo de su PC.
Si hay una pregunta, respondela SOLO con lo que dice el archivo (si no está, decilo). Si no hay pregunta, hacé un resumen útil: de qué se trata y los datos importantes (montos, fechas, nombres, plazos), en bullets cortos.
Castellano rioplatense, claro y breve. No inventes nada que no esté en el texto.
${REGLA_EXTERNO}`;

/** Lo que Qwen recibe para responder sobre un archivo (también lo usa Gmail para responder con datos de un archivo). */
export function paraElModelo(archivo, pregunta = '') {
  const r = recortarPara(archivo.texto, pregunta);
  return { contenido: `${pregunta ? `Pregunta de Paulo: ${pregunta}\n\n` : 'Resumí este archivo.\n\n'}Archivo: ${archivo.nombre}${archivo.cortado || r.recortado ? ' (solo una parte: es largo)' : ''}\n${externo(r.texto, `archivo ${archivo.nombre}`, MAX_PARA_MODELO + 500)}`, recortado: archivo.cortado || r.recortado };
}

async function terminar(mensajeId, texto) {
  await db.plataforma.letiMensajes.update(mensajeId, { estado: 'listo', texto }).catch(() => null);
}

/** Resultados de la PC (pc_accion con ref.archivos) y de Qwen (el resumen). */
export async function resultado(t, respuesta) {
  const r = t.ref || {};
  if (t.tipo === nodo.TIPO_LETI) return terminar(r.mensajeId, `${String(respuesta || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim()}${r.recortado ? '\n\n_(El archivo es largo: leí la parte que más tenía que ver.)_' : ''}`);
  if (['abrir_app', 'cerrar_app', 'abrir_archivo'].includes(r.etapa)) return terminar(r.mensajeId, respuesta);
  let j = {};
  try { j = JSON.parse(respuesta); } catch { return terminar(r.mensajeId, String(respuesta).slice(0, 300)); }
  if (r.etapa === 'apps' || r.etapa === 'apps_abiertas') {
    const lista = j.apps || [];
    const abiertas = r.etapa === 'apps_abiertas';
    const nombre = (a) => `${a.nombre}${a.ingles ? ` (${a.ingles})` : ''}`;
    if (r.pregunta) {
      if (!lista.length) return terminar(r.mensajeId, abiertas ? `No, ${r.filtro} no está abierta.` : `No encontré ninguna app de "${r.filtro}" en el menú de la PC.`);
      return terminar(r.mensajeId, abiertas ? `Sí, está abierta: ${lista.map(nombre).join(', ')}. Si querés, decime "cerrá ${lista[0].nombre}".` : `Sí: ${lista.map(nombre).join(', ')}. Para abrirla decime "abrí ${lista[0].nombre}".`);
    }
    if (!lista.length) return terminar(r.mensajeId, abiertas ? 'No hay ninguna app del menú abierta ahora (sin contar mi música).' : `No encontré apps${r.filtro ? ` de "${r.filtro}"` : ''} en el menú de la PC.`);
    const MAX = 60;
    const titulo = abiertas ? `Apps abiertas ahora (${lista.length})` : `Apps${r.filtro ? ` de "${r.filtro}"` : ''} en el menú de la PC (${lista.length})`;
    return terminar(r.mensajeId, `${titulo}:\n${lista.slice(0, MAX).map((a) => `- ${nombre(a)}`).join('\n')}${lista.length > MAX ? `\n…y ${lista.length - MAX} más. Filtrá así: "¿qué apps tengo de oficina?"` : ''}\n\nPodés decirme "abrí …" o "cerrá …" con cualquiera de estos nombres.`);
  }
  if (r.etapa === 'buscar_archivos') {
    const lista = j.archivos || [];
    if (r.conversacionId) await db.plataforma.letiConversaciones.update(r.conversacionId, { lista: { tipo: 'archivos', items: lista.map((a) => ({ ruta: a.ruta, titulo: a.nombre })) } });
    if (!lista.length) return terminar(r.mensajeId, `No encontré archivos que se llamen "${r.que}" en tu carpeta personal. Probá con otra palabra del nombre.`);
    // Si se pidió abrir/leer por nombre y hay uno solo (o uno claramente igual), se sigue de una
    const exacto = lista.find((a) => sinAcentos(a.nombre).replace(/\.[a-z0-9]+$/, '') === sinAcentos(r.que));
    if (r.despues && (lista.length === 1 || exacto)) {
      const elegido = exacto || lista[0];
      const accion = r.despues === 'abrir_archivo' ? 'abrir_archivo' : 'leer_archivo';
      const nuevo = await nodo.encolar({ tipo: nodo.TIPO_ACCION_PC, entrada: { accion, valor: elegido.ruta }, ref: { ...r, etapa: accion, despues: '' } });
      await db.plataforma.letiMensajes.update(r.mensajeId, { trabajoId: String(nuevo._id) }).catch(() => null);
      return;
    }
    const lineas = lista.map((a, i) => `${i + 1}. **${a.nombre}** · ${a.carpeta} · ${tamano(a.tam)} · ${fecha(a.fecha)}`);
    const siga = r.despues ? `¿Cuál? Decime "${r.despues === 'abrir_archivo' ? 'abrí' : 'leé'} el archivo 2".` : 'Decime "abrí el archivo 2", "leé el archivo 1" o "¿qué dice el archivo 1 sobre …?".';
    return terminar(r.mensajeId, `Encontré ${lista.length === 1 ? 'este archivo' : `estos ${lista.length} archivos`}:\n${lineas.join('\n')}\n\n${siga}`);
  }
  if (r.etapa === 'leer_archivo') {
    if (!String(j.texto || '').trim()) return terminar(r.mensajeId, `${j.nombre || 'El archivo'} no tiene texto para leer.`);
    const { contenido, recortado } = paraElModelo(j, r.pregunta);
    const nuevo = await nodo.encolar({ tipo: nodo.TIPO_LETI, entrada: { sistema: INSTR_ARCHIVO, mensajes: [{ role: 'user', content: contenido }], maxTokens: 600, biblioteca: 'no' }, ref: { archivos: true, etapa: 'resumir', mensajeId: r.mensajeId, recortado } });
    await db.plataforma.letiMensajes.update(r.mensajeId, { trabajoId: String(nuevo._id), avance: `Leyendo ${j.nombre}…` }).catch(() => null);
  }
}

export async function fallo(t, error) {
  if (t.ref?.mensajeId) await terminar(t.ref.mensajeId, `No pude: ${String(error || 'error').slice(0, 250)}`);
}
