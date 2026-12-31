// Leti navega webs públicas en su propio navegador (en la PC, en una ventana que ves) y junta datos.
//
// Dos modos:
// - Pasos dictados (rápido): "entrá a mercadolibre, buscá notebook i5 y pasá los precios de 2 páginas a un excel".
//   Cada paso lo hace el código, sin esperar al modelo.
// - Objetivo (autónomo): "navegá en indeed y averiguá qué trabajos de PM remotos hay". Qwen mira la página
//   y elige cada clic (en tu PC tarda 1-2 min por paso, hasta 12 pasos).
// Nunca: bancos/pagos/trabajo, contraseñas, ni clics de comprar/enviar/postularse (lo controla la PC).
import { db } from '../store/index.js';
import * as nodo from './nodoIA.js';
import { externo, REGLA_EXTERNO } from './letiExterno.js';

const sinAcentos = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const slug = (q) => sinAcentos(q).replace(/[^a-z0-9ñ]+/g, '-').replace(/^-|-$/g, '');
const enc = encodeURIComponent;
export const MAX_PASOS_AUTO = 12;
const MAX_FILAS = 200;

// Sitios conocidos: para buscar se va directo a la página de resultados (más rápido y confiable)
export const SITIOS = [
  { re: /\bmercado\s*libre\b|\bmercadolibre(?:\.com\.ar)?\b/, nombre: 'Mercado Libre', url: 'https://www.mercadolibre.com.ar', buscar: (q) => `https://listado.mercadolibre.com.ar/${slug(q)}` },
  { re: /\bindeed(?:\.com)?\b/, nombre: 'Indeed', url: 'https://ar.indeed.com', buscar: (q, lugar) => `https://ar.indeed.com/jobs?q=${enc(q)}&l=${enc(lugar || '')}` },
  { re: /\bcomputrabajo\b/, nombre: 'Computrabajo', url: 'https://ar.computrabajo.com', buscar: (q) => `https://ar.computrabajo.com/trabajo-de-${slug(q)}` },
  { re: /\bbumeran\b/, nombre: 'Bumeran', url: 'https://www.bumeran.com.ar', buscar: (q) => `https://www.bumeran.com.ar/empleos-busqueda-${slug(q)}.html` },
  { re: /\bzonaprop\b/, nombre: 'Zonaprop', url: 'https://www.zonaprop.com.ar', buscar: null },
  { re: /\bgoogle\b/, nombre: 'Google', url: 'https://www.google.com', buscar: (q) => `https://www.google.com/search?q=${enc(q)}&hl=es` },
  { re: /\bwikipedia\b/, nombre: 'Wikipedia', url: 'https://es.wikipedia.org', buscar: (q) => `https://es.wikipedia.org/w/index.php?search=${enc(q)}` },
];
const URL_RE = /\b((?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|ar|net|org|io|gob|edu|info|co|es|app|dev|tv|me)(?:\.[a-z]{2})?(?:\/[^\s,;]*)?)/i;

export function sitioDe(texto) {
  const t = sinAcentos(texto);
  const s = SITIOS.find((x) => x.re.test(t));
  if (s) return s;
  const u = URL_RE.exec(String(texto));
  return u ? { nombre: u[1].replace(/^https?:\/\//, '').replace(/\/.*$/, ''), url: /^https?:/.test(u[1]) ? u[1] : `https://${u[1]}`, buscar: null } : null;
}

const quitarComillas = (x) => String(x || '').trim().replace(/^["'“”«»]+|["'“”«»]+$/g, '').trim();

/** Una frase → un paso (o null si no se entiende). */
function pasoDe(frase, contexto) {
  const original = frase.trim();
  const t = sinAcentos(original).replace(/[¿?¡!.]+$/g, '').replace(/^(?:y\s+|despues\s+|luego\s+|ahi\s+|entonces\s+)+/, '').trim();
  let m;
  if (!t) return { omitir: true };
  if (/^(?:abri|abre|abrime)\s+(?:el\s+|un\s+)?navegador$/.test(t)) return { omitir: true };
  if ((m = /^(?:abri(?:me)?|abre|entra(?:me)?|anda|ir|ingresa|navega|metete|visita|abri\s+el\s+navegador\s+(?:y\s+)?(?:anda|entra|en)?)\s*(?:a|en|al)?\s+(.+)$/.exec(t)) || (m = /^(?:abri|abre)\s+el\s+navegador\s+(?:en|con)\s+(.+)$/.exec(t))) {
    const s = sitioDe(m[1]);
    if (!s) return null;
    contexto.sitio = s;
    return { accion: 'abrir', url: s.url, dice: `Entrar a ${s.nombre}` };
  }
  if ((m = /^busca(?:me)?\s+(.+?)(?:\s+en\s+(.+))?$/.exec(t))) {
    let consulta = quitarComillas(original.replace(/^\s*(?:y\s+)?busc[aá](?:me)?\s+/i, ''));
    let s = contexto.sitio;
    if (m[2]) { const s2 = sitioDe(m[2]); if (s2) { s = s2; consulta = consulta.replace(new RegExp(`\\s+en\\s+${m[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), ''); consulta = consulta.replace(/\s+en\s+\S+$/i, (x) => (sitioDe(x) ? '' : x)); } }
    // "trabajos de project manager en zona oeste" (Indeed): el lugar va aparte
    let lugar = '';
    const l = /\s+(?:en|zona)\s+((?:zona\s+)?(?:norte|sur|oeste|este|caba|capital(?:\s+federal)?|buenos\s+aires|gba|remoto|c[oó]rdoba|rosario|mendoza|la\s+plata|[A-ZÁÉÍÓÚ][\wáéíóúñ]+(?:\s+[A-ZÁÉÍÓÚ][\wáéíóúñ]+)?))$/.exec(consulta);
    if (l && s?.nombre === 'Indeed') { lugar = l[1]; consulta = consulta.slice(0, l.index); }
    consulta = consulta.replace(/^(?:trabajos?|empleos?|avisos?)\s+de\s+/i, (x) => (s && /indeed|computrabajo|bumeran/i.test(s.nombre) ? '' : x)).trim();
    if (!consulta) return null;
    contexto.busqueda = consulta;
    if (s?.buscar && (!contexto.yaAbierto || contexto.sitio === s)) { contexto.sitio = s; return { accion: 'abrir', url: s.buscar(consulta, lugar), dice: `Buscar "${consulta}" en ${s.nombre}` }; }
    if (s && !contexto.yaAbierto) { contexto.sitio = s; return [{ accion: 'abrir', url: s.url, dice: `Entrar a ${s.nombre}` }, { accion: 'buscar', texto: consulta, dice: `Buscar "${consulta}"` }]; }
    return { accion: 'buscar', texto: consulta, dice: `Buscar "${consulta}"` };
  }
  if ((m = /^(?:hace(?:\s+un)?\s+)?(?:clic|click|clik)\s+(?:en\s+)?(.+)$/.exec(t)) || (m = /^(?:toca|apreta|presiona|selecciona|elegi)\s+(?:en\s+)?(.+)$/.exec(t))) {
    const que = quitarComillas(original.slice(original.length - m[1].length));
    return { accion: 'clic', texto: que.replace(/^(?:el|la)\s+(?:boton|botón|link|enlace)\s+/i, ''), dice: `Clic en "${que}"` };
  }
  if ((m = /^(?:escribi|pone|completa)\s+(.+?)\s+en\s+(?:el\s+campo\s+|la\s+caja\s+)?(.+)$/.exec(t))) return { accion: 'escribir', texto: quitarComillas(m[1]), campo: quitarComillas(m[2]), dice: `Escribir "${quitarComillas(m[1])}"` };
  if (/^(?:refresca|recarga|actualiza|refrescala|recargala)(?:\s+la\s+pagina)?$/.test(t)) return { accion: 'refrescar', dice: 'Refrescar' };
  if (/^(?:baja|scrollea|desliza|bajate)(?:\s+(?:un\s+poco|mas|en\s+la\s+pagina))?$/.test(t)) return { accion: 'bajar', dice: 'Bajar' };
  if (/^(?:volve|volver|atras|anda\s+atras)(?:\s+atras|\s+a\s+la\s+(?:pagina\s+)?anterior)?$/.test(t)) return { accion: 'volver', dice: 'Volver' };
  if (/^(?:segui\s+navegando|pasa\s+(?:a\s+)?la\s+(?:pagina\s+)?siguiente|siguiente\s+pagina|anda\s+a\s+la\s+siguiente|segui\s+con\s+la\s+siguiente)/.test(t)) return { accion: 'siguiente', dice: 'Página siguiente' };
  if ((m = /^espera\s+(\d{1,2})\s*(?:s|seg|segundos)?$/.exec(t))) return { accion: 'esperar', segundos: Number(m[1]), dice: `Esperar ${m[1]} s` };
  if ((m = /^(?:toma|saca|copia|junta|extrae|guarda|pasa(?:me)?|anota|traeme|dame|listame)\s+(.+)$/.exec(t))) {
    const pag = /\b(?:de\s+)?(?:las\s+)?(?:primeras\s+)?(\d{1,2})\s+paginas?\b/.exec(m[1]);
    const paginas = Number(pag?.[1] || (/\b(?:todas\s+las\s+paginas)\b/.test(m[1]) ? 5 : 1));
    const resto = pag ? m[1].replace(pag[0], ' ') : m[1];
    const max = Number(/\b(?:los|las)\s+(?:primer[oa]s\s+)?(\d{1,3})\b/.exec(resto)?.[1] || 0) || null;
    contexto.excel ||= /\b(?:excel|planilla|xlsx|hoja\s+de\s+calculo|spreadsheet)\b/.test(resto);
    return { accion: 'extraer', paginas: Math.min(paginas, 10), max, dice: `Juntar ${/precio/.test(resto) ? 'precios' : 'los datos'}${paginas > 1 ? ` de ${paginas} páginas` : ''}` };
  }
  if (/^(?:cerra|cerrame)\s+(?:el\s+)?navegador(?:\s+de\s+leti)?$/.test(t)) return { accion: 'cerrar', dice: 'Cerrar el navegador' };
  if (/\b(?:a\s+un|en\s+un|al)\s+(?:excel|planilla)\b/.test(t)) { contexto.excel = true; return { omitir: true }; }
  return null;
}

const SEPARAR = /\s*(?:\n|;|,\s*(?:y\s+)?(?=(?:despues|luego|entonces|y)?\s*(?:abr|entr|and|ingres|naveg|busc|hac[eé]|clic|click|toc|apret|presion|selecc|escrib|pon[eé]|refresc|recarg|actualiz|baj|scroll|volv|atr|segu|pas[aá]|esper|tom|sac|cop|junt|extra|guard|anot|tra[eé]|dame|list|cerr))|\s+y\s+(?=(?:despues\s+|luego\s+)?(?:abr|entr|and|ingres|naveg|busc|hac[eé]|clic|click|toc|apret|presion|escrib|refresc|recarg|actualiz|baj|scroll|volv|segu|pas[aá]|esper|tom|sac|cop|junt|extra|guard|anot|tra[eé]|dame|list|cerr))|\s+(?:despues|luego)\s+)/i;

/** { tipo: 'pasos', pasos, excel, nombre } | { tipo: 'auto', inicio, objetivo, excel } | { tipo: 'cerrar' } | null */
export function interpretar(textoOriginal = '') {
  const original = String(textoOriginal).trim().replace(/^let[iy][\s,:]+/i, '');
  const t = sinAcentos(original).replace(/[¿¡]/g, '');
  if (!original || original.length > 800) return null;
  if (/^(?:para|deja|deten[eé]?|frena|cerra|cerrame)\s+(?:de\s+navegar|el\s+navegador(?:\s+de\s+leti)?|la\s+navegacion)[\s.!]*$/.test(t)) return { tipo: 'cerrar' };
  const sitio = sitioDe(original);
  const verboNav = /\b(?:naveg|entr[aá]\s+(?:a|en)|and[aá]\s+a|abr[ií](?:me)?\s+(?:el\s+navegador|la\s+(?:web|pagina)|\S+\.(?:com|ar))|metete\s+en|visit[aá])/.test(t);
  if (!sitio && !/\bnavegador\b/.test(t)) return null;
  if (!sitio && !verboNav) return null;
  // Modo objetivo: "navegá en X y averiguá / encontrá / fijate …"
  const auto = /\b(?:averigu|investig|fijate\s+(?:que|cual|si|cuanto|donde)|encontra(?:me)?\s+(?:el|la|los|las|un|una|cual|que)|decime\s+(?:que|cual|cuanto|si)|compara|busca\s+(?:por\s+tu\s+cuenta|vos)|por\s+tu\s+cuenta|sola\b)/.test(t);
  const contexto = { sitio: null, excel: false, yaAbierto: false, busqueda: '' };
  const frases = original.split(SEPARAR).filter((x) => x && x.trim());
  const pasos = [];
  let entendidas = 0;
  for (const f of frases) {
    const p = pasoDe(f, contexto);
    if (p === null) continue;
    entendidas += 1;
    for (const x of [p].flat()) { if (x.omitir) continue; pasos.push(x); if (x.accion === 'abrir') contexto.yaAbierto = true; }
  }
  const todoEntendido = entendidas === frases.length && pasos.length > 0;
  if (auto || !todoEntendido) {
    if (!sitio) return null;
    if (!auto && !verboNav && !pasos.length) return null;
    return { tipo: 'auto', inicio: sitio.url, sitio: sitio.nombre, objetivo: original.slice(0, 500), excel: /\b(?:excel|planilla|xlsx)\b/.test(t) };
  }
  if (!pasos.some((p) => p.accion === 'abrir') && sitio) pasos.unshift({ accion: 'abrir', url: sitio.url, dice: `Entrar a ${sitio.nombre}` });
  // "entrá a X y buscá Y": si la búsqueda va directo a la página de resultados, la entrada al inicio sobra
  for (let i = pasos.length - 2; i >= 0; i--) if (pasos[i].accion === 'abrir' && pasos[i + 1].accion === 'abrir') pasos.splice(i, 1);
  // Una búsqueda sin "tomá …": igual te muestra los resultados en el chat
  const ultimo = pasos.at(-1);
  if (!contexto.excel && contexto.busqueda && !pasos.some((p) => p.accion === 'extraer') && (ultimo.accion === 'buscar' || (ultimo.accion === 'abrir' && /buscar/i.test(ultimo.dice)))) pasos.push({ accion: 'extraer', paginas: 1, max: 20, dice: 'Juntar los resultados' });
  // Si pidió Excel y no dijo qué juntar, se juntan los resultados al final
  if (contexto.excel && !pasos.some((p) => p.accion === 'extraer')) pasos.push({ accion: 'extraer', paginas: 1, max: null, dice: 'Juntar los resultados' });
  return { tipo: 'pasos', pasos: expandir(pasos), excel: contexto.excel, nombre: contexto.busqueda || sitio?.nombre || 'navegación' };
}

/** "juntá de 3 páginas" → juntar, siguiente, juntar, siguiente, juntar */
function expandir(pasos) {
  const r = [];
  for (const p of pasos) {
    if (p.accion !== 'extraer' || (p.paginas || 1) <= 1) { r.push(p); continue; }
    for (let i = 0; i < p.paginas; i++) {
      if (i) r.push({ accion: 'siguiente', dice: `Página ${i + 1}`, opcional: true });
      r.push({ ...p, paginas: 1, dice: `${p.dice.replace(/ de \d+ páginas/, '')} (página ${i + 1})` });
    }
  }
  return r;
}

// ---------- ejecución encadenada ----------

async function seguirVivo(mensajeId) {
  const m = await db.plataforma.letiMensajes.get(mensajeId).catch(() => null);
  return m?.estado === 'pendiente';
}
async function avance(mensajeId, texto) { await db.plataforma.letiMensajes.update(mensajeId, { avance: texto.slice(0, 200) }).catch(() => null); }
async function terminar(mensajeId, texto, extra = {}) { await db.plataforma.letiMensajes.update(mensajeId, { estado: 'listo', avance: '', texto, ...extra }).catch(() => null); }
const encolarPaso = (paso, ref) => nodo.encolar({ tipo: nodo.TIPO_ACCION_PC, entrada: { accion: 'navegar', paso }, ref: { navegar: true, ...ref } });

function unirFilas(previas, nuevas, max) {
  const vistas = new Set(previas.map((f) => f.link || f.titulo));
  const todas = [...previas];
  for (const f of nuevas) { const k = f.link || f.titulo; if (vistas.has(k)) continue; vistas.add(k); todas.push(f); }
  return todas.slice(0, Math.min(max || MAX_FILAS, MAX_FILAS));
}

const numero = (p) => { const m = String(p || '').replace(/[^\d.,]/g, ''); if (!m) return null; const n = Number(m.replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
function tabla(filas, fuente) {
  const conPrecio = filas.some((f) => f.precio);
  const conAnterior = filas.some((f) => f.anterior || f.descuento);
  const encabezados = ['Título', ...(conPrecio ? ['Precio', 'Precio (número)'] : []), ...(conAnterior ? ['Precio anterior', 'Descuento'] : []), 'Detalle', 'Link'];
  const cuerpo = filas.map((f) => [f.titulo, ...(conPrecio ? [f.precio, numero(f.precio) ?? ''] : []), ...(conAnterior ? [f.anterior || '', f.descuento || ''] : []), f.detalle, f.link]);
  return { encabezados: [...encabezados, 'Fuente'], filas: cuerpo.map((x) => [...x, fuente]) };
}
const resultados = (n) => `${n} resultado${n === 1 ? '' : 's'}`;
const vistaPrevia = (filas, n = 10) => filas.slice(0, n).map((f, i) => `${i + 1}. ${f.titulo}${f.precio ? ` · **${f.precio}**` : ''}${f.descuento ? ` (${f.descuento} OFF)` : ''}${!f.precio && f.detalle ? ` · ${f.detalle.slice(0, 80)}` : ''}`).join('\n');

/** Arranca un pedido de navegación. Devuelve { texto } (al instante) o null (lo hace la PC y avisa). */
export async function atender(usuario, c, pedido) {
  if (pedido.tipo === 'cerrar') {
    const m = await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: '', estado: 'pendiente', accion: 'navegar' });
    await encolarPaso({ accion: 'cerrar' }, { mensajeId: String(m._id), etapa: 'cerrar' });
    return null;
  }
  const m = await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: '', estado: 'pendiente', accion: 'navegar', avance: pedido.tipo === 'auto' ? `Abriendo ${pedido.sitio}…` : `Paso 1 de ${pedido.pasos.length}: ${pedido.pasos[0].dice}` });
  const base = { mensajeId: String(m._id), conversacionId: String(c._id), excel: pedido.excel, filas: [] };
  if (pedido.tipo === 'auto') {
    await encolarPaso({ accion: 'abrir', url: pedido.inicio, conFoto: true }, { ...base, etapa: 'auto', objetivo: pedido.objetivo, historial: [`Abrí ${pedido.sitio}`], pasoN: 0, nombre: pedido.sitio });
    return null;
  }
  await encolarPaso(pedido.pasos[0], { ...base, etapa: 'pasos', pasos: pedido.pasos, i: 0, nombre: pedido.nombre, hechos: [] });
  return null;
}

const ESQUEMA = {
  type: 'object',
  properties: {
    accion: { type: 'string', enum: ['clic', 'escribir', 'buscar', 'abrir', 'bajar', 'volver', 'siguiente', 'extraer', 'terminar'] },
    n: { type: 'integer' }, texto: { type: 'string' }, url: { type: 'string' }, motivo: { type: 'string' },
  },
  required: ['accion', 'motivo'],
};
const INSTR_AUTO = `Sos Leti y estás navegando una web pública para Paulo, en su navegador. Mirá la página y decidí UN solo paso para avanzar hacia el objetivo.
Acciones: clic (n = número del elemento), escribir (n + texto, aprieta Enter), buscar (texto: usa el buscador de la página), abrir (url), bajar, volver, siguiente (página siguiente de resultados), extraer (cuando ya estás viendo los resultados que pide el objetivo: junta la lista), terminar (si ya está o no se puede; poné en "motivo" la respuesta o por qué).
Reglas: nunca compres, pagues, envíes formularios, te postules, te registres ni inicies sesión: si el objetivo lo necesita, terminá y explicalo. Usá los números [n] de la lista de elementos. Respondé solo el JSON.
${REGLA_EXTERNO}`;

function pedirDecision(r, foto) {
  const elementos = (foto?.elementos || []).slice(0, 55).map((e) => `[${e.n}] ${e.tipo}: ${e.texto}`).join('\n');
  const contenido = `Objetivo de Paulo: ${r.objetivo}\nPasos hechos: ${(r.historial || []).slice(-6).join(' → ') || 'ninguno'}\nPaso ${r.pasoN + 1} de ${MAX_PASOS_AUTO}.\n\nPágina actual: ${foto?.titulo || ''} (${foto?.url || ''})\n${externo(`${String(foto?.texto || '').slice(0, 1300)}\n\nElementos:\n${elementos}`, 'página web', 4200)}`;
  return nodo.encolar({ tipo: nodo.TIPO_LETI, entrada: { sistema: INSTR_AUTO, mensajes: [{ role: 'user', content: contenido }], maxTokens: 200, formato: ESQUEMA, biblioteca: 'no' }, ref: { ...r, etapa: 'auto_decidir' } });
}

async function finalizarDatos(r, filas, intro) {
  if (!filas.length) return terminar(r.mensajeId, `${intro}No encontré una lista de resultados para juntar en esa página.`);
  const fuente = r.ultimaUrl || '';
  if (r.excel) {
    const { encabezados, filas: cuerpo } = tabla(filas, fuente);
    await encolarPaso({ accion: 'excel', nombre: r.nombre, encabezados, filas: cuerpo }, { ...r, etapa: 'excel', filas });
    return;
  }
  if (r.conversacionId) await db.plataforma.letiConversaciones.update(r.conversacionId, { navDatos: { filas, nombre: r.nombre, fuente, cuando: new Date() } }).catch(() => null);
  return terminar(r.mensajeId, `${intro}Junté **${resultados(filas.length)}**:\n${vistaPrevia(filas)}${filas.length > 10 ? `\n…y ${filas.length - 10} más.` : ''}\n\n¿Los paso a un Excel? Decime **"pasalo a un excel"**.`);
}

/** Resultados de la PC (cada paso) y de Qwen (la decisión en modo objetivo). */
export async function resultado(t, respuesta) {
  const r = t.ref || {};
  if (r.etapa === 'cerrar') return terminar(r.mensajeId, (() => { try { return JSON.parse(respuesta).texto; } catch { return 'Listo.'; } })());
  if (!(await seguirVivo(r.mensajeId))) return; // lo detuviste
  if (t.tipo === nodo.TIPO_LETI && r.etapa === 'auto_decidir') {
    let d = {};
    try { d = JSON.parse(String(respuesta).replace(/<think>[\s\S]*?<\/think>/g, '').trim()); } catch { d = { accion: 'terminar', motivo: 'No entendí la página.' }; }
    const historial = [...(r.historial || []), `${d.accion}${d.n ? ` [${d.n}]` : ''}${d.texto ? ` "${d.texto}"` : ''}`];
    if (d.accion === 'terminar' || r.pasoN + 1 >= MAX_PASOS_AUTO) return terminar(r.mensajeId, `${d.accion === 'terminar' ? '' : `Llegué al máximo de ${MAX_PASOS_AUTO} pasos. `}${d.motivo || 'Listo.'}\n\n_Pasos: ${historial.join(' → ')}_`);
    const paso = d.accion === 'extraer' ? { accion: 'extraer' } : { accion: d.accion, n: d.n, texto: d.texto, url: d.url, enter: d.accion === 'escribir', conFoto: true };
    await avance(r.mensajeId, `Paso ${r.pasoN + 2}: ${d.motivo || d.accion}`.slice(0, 200));
    await encolarPaso(paso, { ...r, etapa: d.accion === 'extraer' ? 'auto_extraer' : 'auto', historial, pasoN: r.pasoN + 1 });
    return;
  }
  let j = {};
  try { j = JSON.parse(respuesta); } catch { j = { texto: String(respuesta).slice(0, 200) }; }
  if (r.etapa === 'excel') {
    const ruta = j.archivo;
    if (r.conversacionId && ruta) await db.plataforma.letiConversaciones.update(r.conversacionId, { lista: { tipo: 'archivos', items: [{ ruta, titulo: ruta.split('/').pop() }] } }).catch(() => null);
    return terminar(r.mensajeId, `Listo: junté **${resultados(r.filas.length)}** y los guardé en un Excel:\n\`${ruta}\`\n\n${vistaPrevia(r.filas, 8)}${r.filas.length > 8 ? `\n…y ${r.filas.length - 8} más en el Excel.` : ''}\n\nPara abrirlo decime **"abrí el archivo 1"**.`);
  }
  if (r.etapa === 'auto' || r.etapa === 'auto_extraer') {
    if (r.etapa === 'auto_extraer') {
      const filas = unirFilas([], j.datos?.filas || [], MAX_FILAS);
      return finalizarDatos({ ...r, ultimaUrl: j.datos?.url }, filas, '');
    }
    await pedirDecision(r, j.foto);
    return;
  }
  if (r.etapa === 'pasos') {
    const actual = r.pasos[r.i];
    const filas = actual.accion === 'extraer' ? unirFilas(r.filas || [], j.datos?.filas || [], actual.max) : r.filas || [];
    const hechos = [...(r.hechos || []), j.texto || actual.dice];
    const ultimaUrl = j.datos?.url || r.ultimaUrl;
    const sig = r.i + 1;
    const lleno = actual.max && filas.length >= actual.max;
    if (sig >= r.pasos.length || (lleno && r.pasos.slice(sig).every((p) => ['siguiente', 'extraer'].includes(p.accion)))) {
      if (filas.length || r.pasos.some((p) => p.accion === 'extraer')) return finalizarDatos({ ...r, ultimaUrl }, filas, '');
      return terminar(r.mensajeId, `Listo:\n${hechos.map((h) => `- ${h}`).join('\n')}\n\nEl navegador de Leti queda abierto; para cerrarlo decime "cerrá el navegador".`);
    }
    await avance(r.mensajeId, `Paso ${sig + 1} de ${r.pasos.length}: ${r.pasos[sig].dice}`);
    await encolarPaso(r.pasos[sig], { ...r, i: sig, filas, hechos, ultimaUrl });
  }
}

export async function fallo(t, error) {
  const r = t.ref || {};
  if (!r.mensajeId) return;
  // "Siguiente" que no existe: se terminó la lista de páginas, se sigue con lo juntado
  if (r.etapa === 'pasos' && r.pasos?.[r.i]?.opcional && /última página/.test(String(error))) {
    const resto = r.pasos.slice(r.i + 1).filter((p) => !['siguiente', 'extraer'].includes(p.accion));
    if (!resto.length) return finalizarDatos(r, r.filas || [], 'No había más páginas. ');
  }
  const hechos = (r.hechos || []).length ? `Hice:\n${r.hechos.map((h) => `- ${h}`).join('\n')}\n\n` : '';
  await terminar(r.mensajeId, `${hechos}No pude seguir: ${String(error || 'error').slice(0, 250)}`);
}

/** "pasalo a un excel": los últimos datos juntados en esta charla. */
export async function aExcel(c) {
  const conv = await db.plataforma.letiConversaciones.get(c._id);
  const d = conv?.navDatos;
  if (!d?.filas?.length) return { texto: 'No tengo datos juntados en esta charla. Pedime por ejemplo: "buscá notebook i5 en mercadolibre y pasá los precios a un excel".' };
  const m = await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: '', estado: 'pendiente', accion: 'navegar', avance: 'Armando el Excel…' });
  const { encabezados, filas } = tabla(d.filas, d.fuente);
  await encolarPaso({ accion: 'excel', nombre: d.nombre, encabezados, filas }, { mensajeId: String(m._id), conversacionId: String(c._id), etapa: 'excel', filas: d.filas, nombre: d.nombre });
  return null;
}
export const pideExcel = (texto) => /^(?:pasa(?:lo|los|las|me)?|guarda(?:lo|los)?|exporta(?:lo|los)?|mandalo|ponelo)\s+(?:a|en)\s+(?:un\s+|una\s+)?(?:excel|planilla|xlsx)[\s.!]*$/.test(sinAcentos(String(texto).trim()).replace(/[¿¡]/g, ''));
