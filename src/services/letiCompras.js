// Lista de compras: "buscame estos libros: …" → Leti busca cada uno en Mercado Libre (en su navegador, en la PC),
// se queda con los resultados que coinciden con el libro (ISBN / título / número / edición), y arma un Excel con
// el mejor precio, el link y 2 opciones más por renglón, más el total. Sin modelo: todo por código.
import { db } from '../store/index.js';
import * as nodo from './nodoIA.js';

const sinAcentos = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const slug = (q) => sinAcentos(q).replace(/[^a-z0-9ñ]+/g, '-').replace(/^-|-$/g, '');
const buscarML = (q) => `https://listado.mercadolibre.com.ar/${slug(q)}`;
const numero = (p) => { const m = String(p || '').replace(/[^\d.,]/g, ''); if (!m) return null; const n = Number(m.replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
const plata = (n) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(n || 0);
export const MAX_ITEMS = 25;

// ---------- leer la lista ----------
const PIDE = /^(?:let[iy][\s,:]+)?(?:busca(?:me)?|encontra(?:me)?|cotiza(?:me)?|averigua(?:me)?|consegui(?:me)?|fijate)\s+(?:los\s+)?(?:mejores\s+precios\s+(?:de|para)\s+)?(?:estos|estas|esta\s+lista(?:\s+de)?|la\s+lista(?:\s+de)?|los|las)\s+(?:libros|productos|utiles|cosas|articulos|items)?/;
const VIÑETA = /^\s*(?:[▪•◦▫■□●○‣⁃*\-–—✓✔☐☑]|\d{1,2}[.)])\s*/;
const ISBN_RE = /\b(?:ISBN[:\s-]*)?((?:97[89][\s-]?)?\d{1,5}[\s-]?\d{1,7}[\s-]?\d{1,7}[\s-]?[\dX])\b/i;

function limpiarIsbn(t) {
  const m = /ISBN[:\s]*([\dX][\dX\s-]{8,20})/i.exec(t) || /\b(97[89][\d-]{10,14})/.exec(t);
  if (!m) return '';
  const d = m[1].replace(/[^\dX]/gi, '').slice(0, 13);
  return d.length === 13 || d.length === 10 ? d : '';
}

/** Un renglón de la lista → { titulo, editorial, isbn, edicion, cualquiera } */
export function leerItem(texto) {
  let t = String(texto).replace(VIÑETA, '').replace(/\s+/g, ' ').trim();
  const isbn = limpiarIsbn(t);
  const comillas = /["“”«»]([^"“”«»]{3,80})["“”«»]/.exec(t);
  const editorial = (/\b(?:Editorial|Ed\.)\s*\.?\s*([A-ZÁÉÍÓÚ][\w&áéíóúñ]+(?:\s+[A-ZÁÉÍÓÚ][\w&áéíóúñ]+)?)/.exec(t) || /\b(Cambridge|Kapelusz|Santillana|Black Cat|Green Apple|Pearson|Oxford|Macmillan|Estrada|SM|Puerto de Palos|Mandioca|Tinta Fresca|Edelvives|Longseller)\b/.exec(t) || [])[1] || '';
  const edicion = /\b(second|2nd|segunda|2da|third|3rd|tercera|3ra)\s+(?:edition|edici[oó]n|ed\.?)\b/i.exec(t)?.[0] || '';
  const cualquiera = /\bcualquier\s+(?:editorial|marca)\b/i.test(t);
  let titulo;
  if (comillas) titulo = comillas[1];
  else {
    titulo = t.replace(/\bISBN[:\s]*[\dX\s-]{8,20}/gi, ' ').split(/\.\s|\s(?=Editorial\b|Ed\.\s)|,\s*cualquier/i)[0];
    titulo = titulo.replace(/\b(?:Editorial|Ed\.)\s.*$/i, '').replace(/^\d+\s+(?=diccionario)/i, '').trim();
  }
  titulo = titulo.replace(/[.,;:\s]+$/, '').replace(/[’`]/g, "'").slice(0, 120);
  return { original: t.slice(0, 250), titulo, editorial, isbn, edicion, cualquiera };
}

/** El mensaje → { items, salteados } o null si no es una lista. */
export function interpretar(textoOriginal = '') {
  const texto = String(textoOriginal || '');
  const primera = sinAcentos(texto.split('\n')[0]).replace(/[¿¡]/g, '').trim();
  const lineas = texto.split(/\n/);
  const conIsbn = lineas.filter((l) => ISBN_RE.test(l) && /isbn/i.test(l)).length;
  if (!PIDE.test(primera) && conIsbn < 3) return null;
  const items = []; const salteados = [];
  let saltar = false; let seccion = '';
  // Los renglones pueden venir pegados ("▪ A … ▪ B …"): se separan por las viñetas
  const renglones = texto.replace(/^[^\n:]*:\s*/, (x) => (PIDE.test(sinAcentos(x)) ? '' : x)).split(/\n|(?=\s[▪•✓✔☐☑]\s)/);
  for (const crudo of renglones) {
    const r = crudo.trim();
    if (!r) continue;
    const esViñeta = VIÑETA.test(r);
    // Encabezados de sección ("CASTELLANO", "INGLÉS", "Literature:")
    if (!esViñeta && r.length < 40 && !ISBN_RE.test(r) && /^[\p{L}\s]+:?$/u.test(r)) { seccion = r.replace(/:$/, '').trim(); saltar = false; continue; }
    let linea = r;
    if (/^\s*[▪•◦*\-–—]/.test(linea)) saltar = false;
    // "… Cuadernillos a publicar en el Classroom …:" → desde ahí, lo que sigue con ✓ no se compra
    const corte = /\s*\b(?:cuadernillos?|material(?:es)?)\b[^▪•]*\b(?:classroom|publicar[aá]?|publicar[aá]n)\b.*$/i.exec(linea);
    if (corte) {
      linea = linea.slice(0, corte.index).trim();
      saltar = true;
      // "Recorrido lector: cuadernillo que se publicará…": el renglón ES el cuadernillo
      if (!limpiarIsbn(linea) && (/:\s*$/.test(linea) || linea.replace(VIÑETA, '').length < 40)) { salteados.push(`${linea.replace(VIÑETA, '').replace(/[:\s]+$/, '')} (se publica en Classroom)`); saltar = false; continue; }
    }
    if (!linea) continue;
    const marca = /^\s*[✓✔☐☑]/.test(linea);
    if (saltar && marca) { salteados.push(`${linea.replace(VIÑETA, '').trim()} (cuadernillo de Classroom)`); continue; }
    if (/\b(?:classroom|se\s+publicar[aá]|cuadernillo)\b/i.test(linea)) { salteados.push(`${linea.replace(VIÑETA, '').split(/[:.]/)[0].trim()} (se publica en Classroom)`); continue; }
    if (!esViñeta && !ISBN_RE.test(linea)) continue;
    const it = leerItem(linea);
    if (it.titulo.length < 3) continue;
    items.push({ ...it, seccion });
  }
  if (!items.length) return null;
  return { tipo: 'compras', items: items.slice(0, MAX_ITEMS), salteados };
}

// ---------- ¿el resultado es este libro? ----------
const VACIAS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'y', 'con', 'en', 'para', 'por', 'un', 'una', 'the', 'and', 'with', 'of', 'a', 'to', 'for', 'libro', 'book', 'editorial', 'ed', 'otros', 's', 'from', 'revised', 'exam', 'ebook', 'digital', 'pack', 'edition']);
// "pupils" = "pupil", "libros" = "libro": se compara sin la s final
const raiz = (w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w);
const palabras = (t) => sinAcentos(t).replace(/['’´`]/g, '').split(/[^a-z0-9ñ]+/).filter((w) => w && !VACIAS.has(w)).map(raiz);
// Tipos de libro que no se confunden entre sí ("Activity book" no es el "Pupil's book")
const TIPOS = ['pupil', 'student', 'activity', 'workbook', 'teacher', 'docente', 'cuaderno', 'actividade', 'practice', 'reader', 'grammar', 'vocabulary'];
const EDITORIALES = ['kapelusz', 'santillana', 'cambridge', 'oxford', 'pearson', 'macmillan', 'estrada', 'edelvives', 'mandioca', 'longseller', 'larousse', 'tinta fresca', 'puerto de palos', 'black cat', 'richmond', 'express publishing', 'national geographic'];
const NO_SON = /\b(?:docente|teacher'?s|teachers|guia\s+del\s+(?:docente|maestro)|solucionario|answer\s+key|test\s+book|carpeta\s+docente|recursos\s+para\s+el\s+docente)\b/;

/** Puntaje 0..1 de qué tanto un resultado coincide con el libro (0 = no es).
 *  Siempre tienen que estar las palabras centrales (las 2 primeras) y los números (grado/nivel). Además: si se buscó
 *  por ISBN alcanza con eso (Mercado Libre busca por código); si no, tiene que coincidir la editorial o casi todo el título. */
export function coincide(item, fila, { porIsbn = false } = {}) {
  const texto = sinAcentos(`${fila.titulo} ${fila.detalle || ''}`).replace(/['’]/g, '');
  if (item.isbn && texto.replace(/[^\dx]/g, ' ').includes(item.isbn)) return 1;
  if (NO_SON.test(texto) && !NO_SON.test(sinAcentos(item.titulo))) return 0;
  const buscadas = palabras(item.titulo);
  if (!buscadas.length) return 0;
  const enTexto = new Set(palabras(texto));
  const tiene = buscadas.filter((w) => enTexto.has(w));
  if (TIPOS.some((x) => enTexto.has(x) && !buscadas.includes(x))) return 0;
  // Otra editorial conocida que no es la pedida
  const ed = sinAcentos(item.editorial || '');
  const pedido = sinAcentos(`${item.original || ''} ${item.titulo}`);
  if (ed && EDITORIALES.some((e) => texto.includes(e) && !pedido.includes(e))) return 0;
  // "1 diccionario castellano, cualquier editorial": basta con que sea un diccionario de castellano (no bilingüe)
  if (item.cualquiera) {
    if (!enTexto.has(buscadas[0])) return 0;
    if (/castellan|espanol/.test(pedido) && (!/castellan|espanol|lengua/.test(texto) || /ingles|english|frances|portugues|italiano|aleman/.test(texto))) return 0;
    return MINIMO;
  }
  // Los números (grado, nivel) tienen que estar: "Biciencias 4" no es "Biciencias 5"
  const numeros = buscadas.filter((w) => /^\d+$/.test(w));
  if (numeros.some((n) => !tiene.includes(n))) return 0;
  const centrales = buscadas.filter((w) => !/^\d+$/.test(w)).slice(0, 2);
  if (centrales.some((w) => !tiene.includes(w))) return 0;
  let p = tiene.length / buscadas.length;
  const conEditorial = ed && texto.includes(ed.split(' ')[0]);
  // Con ISBN o editorial alcanza con que falte una palabra (ej. la serie "Imagina")
  if (item.cualquiera || ((porIsbn || conEditorial) && buscadas.length - tiene.length <= 1)) p = Math.max(p, MINIMO);
  if (conEditorial) p += 0.05;
  if (item.edicion) { const segunda = /\b(second|2nd|segunda|2da|2nd\s+ed)\b/; if (segunda.test(sinAcentos(item.edicion)) && segunda.test(texto)) p += 0.1; }
  return Math.min(1, p);
}
const MINIMO = 0.9;

export function mejores(item, filas, opciones = {}) {
  return filas.map((f) => ({ f, p: coincide(item, f, opciones), n: numero(f.precio) })).filter((x) => x.p >= MINIMO && x.n)
    .sort((a, b) => a.n - b.n || b.p - a.p);
}

// ---------- ejecución ----------
const encolar = (paso, ref) => nodo.encolar({ tipo: nodo.TIPO_ACCION_PC, entrada: { accion: 'navegar', paso }, ref: { compras: true, ...ref } });
async function vivo(id) { return (await db.plataforma.letiMensajes.get(id).catch(() => null))?.estado === 'pendiente'; }
async function avance(id, t) { await db.plataforma.letiMensajes.update(id, { avance: t.slice(0, 200) }).catch(() => null); }
async function terminar(id, texto) { await db.plataforma.letiMensajes.update(id, { estado: 'listo', avance: '', texto }).catch(() => null); }

/** Primera búsqueda: por ISBN si hay; si no, por título (+ editorial). */
function consultas(item) {
  const porTitulo = [item.titulo, item.cualquiera ? 'escolar' : item.editorial].filter(Boolean).join(' ');
  return item.isbn ? [item.isbn, porTitulo] : [porTitulo];
}

export async function atender(usuario, c, pedido) {
  const m = await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: '', estado: 'pendiente', accion: 'compras', avance: `Buscando 1 de ${pedido.items.length}: ${pedido.items[0].titulo}` });
  const ref = { mensajeId: String(m._id), conversacionId: String(c._id), items: pedido.items, salteados: pedido.salteados, i: 0, intento: 0, etapa: 'abrir', resultados: [] };
  await encolar({ accion: 'abrir', url: buscarML(consultas(pedido.items[0])[0]) }, ref);
  return null;
}

async function siguienteItem(r, encontrado) {
  const resultados = [...r.resultados, encontrado];
  const i = r.i + 1;
  if (i >= r.items.length) return armarExcel({ ...r, resultados });
  await avance(r.mensajeId, `Buscando ${i + 1} de ${r.items.length}: ${r.items[i].titulo}`);
  await encolar({ accion: 'abrir', url: buscarML(consultas(r.items[i])[0]) }, { ...r, resultados, i, intento: 0, etapa: 'abrir' });
}

function armarExcel(r) {
  const encabezados = ['Sección', 'Libro (de la lista)', 'ISBN', 'Mejor precio', 'Precio (número)', 'Estado', 'Título en Mercado Libre', 'Link', 'Opción 2', 'Link 2', 'Opción 3', 'Link 3', 'Nota'];
  const filas = r.resultados.map((x) => {
    const [a, b, c] = x.opciones;
    const estado = (o) => (o && /\busad[oa]\b/i.test(`${o.titulo} ${o.detalle}`) ? 'Usado' : o ? 'Nuevo' : '');
    return [x.item.seccion || '', x.item.titulo, x.item.isbn || '', a?.precio || '', a ? numero(a.precio) : '', estado(a), a?.titulo || '', a?.link || '',
      b ? `${b.precio} (${estado(b)})` : '', b?.link || '', c ? `${c.precio} (${estado(c)})` : '', c?.link || '', x.nota];
  });
  const total = r.resultados.reduce((s, x) => s + (x.opciones[0] ? numero(x.opciones[0].precio) || 0 : 0), 0);
  filas.push(['', 'TOTAL (mejores precios encontrados)', '', plata(total), total, '', '', '', '', '', '', '', `${r.resultados.filter((x) => x.opciones[0]).length} de ${r.resultados.length} encontrados`]);
  for (const s of r.salteados || []) filas.push(['', s, '', '', '', '', '', '', '', '', '', '', 'No se compra']);
  return encolar({ accion: 'excel', nombre: 'Lista de libros', encabezados, filas }, { ...r, etapa: 'excel', total });
}

function resumen(r, ruta) {
  const lineas = r.resultados.map((x, k) => {
    const a = x.opciones[0];
    return a ? `${k + 1}. **${x.item.titulo}**: ${a.precio}${/\busad[oa]\b/i.test(`${a.titulo} ${a.detalle}`) ? ' (usado)' : ''} · [ver](${a.link})` : `${k + 1}. **${x.item.titulo}**: no lo encontré en Mercado Libre`;
  });
  const enc = r.resultados.filter((x) => x.opciones[0]).length;
  return `Busqué ${r.resultados.length} libros en Mercado Libre (encontré ${enc}):\n${lineas.join('\n')}\n\n**Total con los mejores precios: ${plata(r.total)}**${r.salteados?.length ? `\n\nNo los busqué (no se compran): ${r.salteados.join('; ')}.` : ''}\n\nEl Excel con el link y 2 opciones más por libro quedó en:\n\`${ruta}\`\nPara abrirlo: **"abrí el archivo 1"**. Revisá la edición antes de comprar: los precios y las publicaciones cambian.`;
}

export async function resultado(t, respuesta) {
  const r = t.ref || {};
  if (!(await vivo(r.mensajeId))) return;
  let j = {};
  try { j = JSON.parse(respuesta); } catch { j = {}; }
  if (r.etapa === 'excel') {
    if (r.conversacionId && j.archivo) await db.plataforma.letiConversaciones.update(r.conversacionId, { lista: { tipo: 'archivos', items: [{ ruta: j.archivo, titulo: j.archivo.split('/').pop() }] } }).catch(() => null);
    return terminar(r.mensajeId, resumen(r, j.archivo || '(no se pudo guardar)'));
  }
  if (r.etapa === 'abrir') return encolar({ accion: 'extraer' }, { ...r, etapa: 'extraer' });
  if (r.etapa === 'extraer') {
    const item = r.items[r.i];
    const lista = mejores(item, j.datos?.filas || [], { porIsbn: Boolean(item.isbn) && r.intento === 0 });
    const qs = consultas(item);
    if (!lista.length && r.intento + 1 < qs.length) {
      // No apareció por ISBN: se prueba por título
      await avance(r.mensajeId, `Buscando ${r.i + 1} de ${r.items.length}: ${item.titulo} (por título)`);
      return encolar({ accion: 'abrir', url: buscarML(qs[r.intento + 1]) }, { ...r, intento: r.intento + 1, etapa: 'abrir' });
    }
    const opciones = lista.slice(0, 3).map((x) => ({ titulo: x.f.titulo, precio: x.f.precio, link: x.f.link, detalle: String(x.f.detalle || '').slice(0, 150) }));
    const nota = !opciones.length ? 'No encontrado: buscalo por otro lado' : r.intento > 0 ? 'Encontrado por título (no por ISBN): revisá la edición' : '';
    return siguienteItem(r, { item, opciones, nota });
  }
}

export async function fallo(t, error) {
  const r = t.ref || {};
  if (!r.mensajeId) return;
  // Un libro que falla no frena la lista: se anota y se sigue
  if (r.items && r.etapa !== 'excel' && r.i < r.items.length) return siguienteItem(r, { item: r.items[r.i], opciones: [], nota: `No pude buscarlo: ${String(error).slice(0, 100)}` });
  await terminar(r.mensajeId, `No pude terminar la lista: ${String(error || 'error').slice(0, 200)}`);
}
