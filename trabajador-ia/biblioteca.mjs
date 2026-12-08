// Biblioteca de Leti en la PC (LeadFlow · Revoluxia).
//
// Indexa los PDF, TXT y MD de la carpeta Biblioteca (una subcarpeta por materia) en una base SQLite
// con búsqueda de texto completo (FTS5, sin distinguir acentos). Cuando Leti recibe una pregunta,
// busca acá los fragmentos que sirven y se los pasa al modelo, con archivo y página para citarlos.
// Los documentos nunca salen de la PC: a LeadFlow solo viaja un resumen (materias y cantidades).
//
// Requisitos: Node 22.13+ (trae SQLite) y pdftotext (sudo apt install poppler-utils).

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const EXTENSIONES = new Set(['.pdf', '.txt', '.md', '.docx', '.doc', '.odt', '.pptx', '.csv', '.xlsx']);
// Archivos que nunca se indexan: temporales de Office (~$...), ocultos y los que por el nombre guardan claves.
const IGNORAR = /^~\$|^\.|recovery|backup[-_ ]?codes|codigos?[-_ ]de[-_ ]recuperacion|contrase(?:ñ|n)as?|passwords?|claves?\b|secret|token|\.env\b/i;
const TAM_FRAGMENTO = 1100;   // caracteres por fragmento
const SOLAPE = 150;           // repetición entre fragmentos para no cortar ideas
const MAX_RESULTADOS = 4;
const VACIAS = new Set(('a al algo algun alguna algunos ante antes aqui asi aun cada como con contra cual cuales cuando de del desde donde dos el ella ellas ellos en entre era es esa ese eso esta estan este esto fue ha hay la las le les lo los mas me mi mis muy ni no nos o otra otro para pero poco por porque que quien se ser si sin sobre son su sus tambien tan te tiene todo toda tu tus un una uno unos y ya yo '
  + 'explicame explica decime contame quiero saber necesito ayudame ayuda podes puedes hace hacer sirve significa queres como cual cuales cuanto cuanta').split(/\s+/));

const sinAcentos = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '');

export function crearBiblioteca({ carpeta, carpetas: varias, archivoDb, log = () => {} }) {
  // Puede leer de varias carpetas (por ejemplo, la del HDD y la del SSD): la materia es la primera subcarpeta.
  const carpetas = (varias && varias.length ? varias : [carpeta]).filter(Boolean);
  let db = null;
  let indexando = false;
  let ultimoError = '';

  function abrir() {
    if (db) return db;
    fs.mkdirSync(path.dirname(archivoDb), { recursive: true });
    db = new DatabaseSync(archivoDb);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS documentos (
        id INTEGER PRIMARY KEY, ruta TEXT UNIQUE NOT NULL, materia TEXT NOT NULL, archivo TEXT NOT NULL,
        tam INTEGER NOT NULL, mtime REAL NOT NULL, paginas INTEGER DEFAULT 0, fragmentos INTEGER DEFAULT 0,
        indexado TEXT, error TEXT DEFAULT ''
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS fragmentos USING fts5(
        texto, materia UNINDEXED, archivo UNINDEXED, pagina UNINDEXED, doc_id UNINDEXED,
        tokenize = 'unicode61 remove_diacritics 2'
      );
    `);
    return db;
  }

  /** Recorre la carpeta: materia = primera subcarpeta (o "General" si el archivo está suelto). */
  function listarArchivos() {
    const encontrados = [];
    const recorrer = (dir, materia, nivel) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name.startsWith('.')) continue;
        const ruta = path.join(dir, e.name);
        if (e.isDirectory() && nivel < 8) recorrer(ruta, materia || e.name, nivel + 1);
        else if (e.isFile() && EXTENSIONES.has(path.extname(e.name).toLowerCase()) && !IGNORAR.test(e.name)) {
          const st = fs.statSync(ruta);
          encontrados.push({ ruta, materia: materia || 'General', archivo: e.name, tam: st.size, mtime: st.mtimeMs });
        }
      }
    };
    for (const raiz of carpetas) if (fs.existsSync(raiz)) recorrer(raiz, '', 0);
    return encontrados;
  }

  // Corre un programa y devuelve lo que imprime (para unzip, catdoc y pdftotext).
  const correr = (programa, args, paquete) => new Promise((ok, mal) => {
    execFile(programa, args, { maxBuffer: 200 * 2 ** 20, timeout: 5 * 60e3, encoding: 'utf8' }, (error, stdout) => {
      if (error) return mal(new Error(error.code === 'ENOENT' ? `Falta ${programa} (sudo apt install ${paquete})` : `No se pudo leer: ${error.message.split('\n')[0]}`));
      ok(String(stdout));
    });
  });
  // XML de Word, LibreOffice o PowerPoint → texto: cada párrafo en su línea.
  const xmlATexto = (xml) => xml
    .replace(/<w:tab\/>|<text:tab\/>/g, ' ')
    .replace(/<\/(?:w:p|text:p|text:h|a:p)>|<w:br\/>|<text:line-break\/>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
  const enPaginas = (texto) => {
    // Sin páginas reales: "páginas" de ~3000 caracteres para poder citar una ubicación.
    const paginas = [];
    for (let i = 0; i < texto.length; i += 3000) paginas.push(texto.slice(i, i + 3000));
    return paginas;
  };

  // Planillas (listas de precios): cada fila queda como "Columna: valor | Columna: valor", y las filas se
  // agrupan en "páginas" cortas para que una fila nunca quede partida entre dos fragmentos.
  const filasEnPaginas = (filas) => {
    const datos = filas.map((f) => f.map((x) => String(x ?? '').replace(/\s+/g, ' ').trim())).filter((f) => f.some(Boolean));
    if (!datos.length) return [];
    const encabezado = datos[0];
    const lineas = datos.slice(1).map((f) => f.map((v, i) => (v ? `${encabezado[i] || `Columna ${i + 1}`}: ${v}` : '')).filter(Boolean).join(' | '));
    const paginas = [];
    let actual = '';
    for (const l of lineas) {
      if (actual && actual.length + l.length + 1 > TAM_FRAGMENTO - 50) { paginas.push(actual); actual = ''; }
      actual += `${actual ? '\n' : ''}${l}`;
    }
    if (actual) paginas.push(actual);
    return paginas;
  };
  const leerCSV = (texto) => {
    const primera = texto.split(/\r?\n/, 1)[0] || '';
    const sep = [';', '\t', ','].sort((a, b) => primera.split(b).length - primera.split(a).length)[0];
    const filas = []; let fila = []; let campo = ''; let comillas = false;
    for (let i = 0; i < texto.length; i++) {
      const c = texto[i];
      if (comillas) {
        if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; } else if (c === '"') comillas = false; else campo += c;
      } else if (c === '"') comillas = true;
      else if (c === sep) { fila.push(campo); campo = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && texto[i + 1] === '\n') i++; fila.push(campo); filas.push(fila); fila = []; campo = ''; }
      else campo += c;
    }
    if (campo || fila.length) { fila.push(campo); filas.push(fila); }
    return filas;
  };
  async function leerXLSX(ruta) {
    const desescapar = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
    const lista = (await correr('unzip', ['-Z1', ruta], 'unzip')).split('\n');
    let compartidos = [];
    if (lista.includes('xl/sharedStrings.xml')) {
      const xml = await correr('unzip', ['-p', ruta, 'xl/sharedStrings.xml'], 'unzip');
      compartidos = [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => desescapar([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join('')));
    }
    const hojas = lista.filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
    const paginas = [];
    const columna = (ref) => ref.replace(/\d+/g, '').split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    for (const h of hojas) {
      const xml = await correr('unzip', ['-p', ruta, h], 'unzip');
      const filas = [...xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((r) => {
        const fila = [];
        for (const c of r[1].matchAll(/<c\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
          const attrs = c[1]; const cuerpo = c[2] || '';
          const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1];
          const tipo = /t="(\w+)"/.exec(attrs)?.[1];
          let v = /<v>([\s\S]*?)<\/v>/.exec(cuerpo)?.[1] ?? '';
          if (tipo === 's') v = compartidos[Number(v)] ?? '';
          else if (tipo === 'inlineStr') v = desescapar([...cuerpo.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(''));
          else v = desescapar(v);
          fila[ref ? columna(ref) : fila.length] = v;
        }
        return Array.from(fila, (x) => x ?? '');
      });
      paginas.push(...filasEnPaginas(filas));
    }
    return paginas;
  }

  /** Texto por página. PDF: pdftotext separa las páginas; PowerPoint: una página por diapositiva. */
  async function extraer(ruta) {
    const ext = path.extname(ruta).toLowerCase();
    if (ext === '.csv') {
      const buf = fs.readFileSync(ruta);
      let texto = buf.toString('utf8');
      if (texto.includes('\uFFFD')) texto = buf.toString('latin1'); // planillas guardadas desde Excel en Windows
      return filasEnPaginas(leerCSV(texto.replace(/^\uFEFF/, '')));
    }
    if (ext === '.xlsx') return leerXLSX(ruta);
    if (ext === '.docx') return enPaginas(xmlATexto(await correr('unzip', ['-p', ruta, 'word/document.xml'], 'unzip')));
    if (ext === '.odt') return enPaginas(xmlATexto(await correr('unzip', ['-p', ruta, 'content.xml'], 'unzip')));
    if (ext === '.doc') return enPaginas(await correr('catdoc', ['-d', 'utf-8', '-w', ruta], 'catdoc'));
    if (ext === '.pptx') {
      const lista = await correr('unzip', ['-Z1', ruta], 'unzip');
      const diapos = lista.split('\n').filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
        .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
      const paginas = [];
      for (const d of diapos) paginas.push(xmlATexto(await correr('unzip', ['-p', ruta, d], 'unzip')));
      return paginas;
    }
    if (ext !== '.pdf') {
      const texto = fs.readFileSync(ruta, 'utf8');
      // Archivos de texto: "páginas" de ~3000 caracteres para poder citar una ubicación.
      return enPaginas(texto);
    }
    return new Promise((ok, mal) => {
      execFile('pdftotext', ['-enc', 'UTF-8', ruta, '-'], { maxBuffer: 200 * 2 ** 20, timeout: 5 * 60e3 }, (error, stdout) => {
        if (error) return mal(new Error(error.code === 'ENOENT' ? 'Falta pdftotext (sudo apt install poppler-utils)' : `No se pudo leer el PDF: ${error.message.split('\n')[0]}`));
        const paginas = String(stdout).split('\f');
        if (paginas.length > 1 && !paginas.at(-1).trim()) paginas.pop();
        ok(paginas);
      });
    });
  }

  function trocear(texto) {
    const limpio = texto.replace(/-\n(?=\p{Ll})/gu, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    if (limpio.length < 40) return [];
    const partes = [];
    for (let i = 0; i < limpio.length; i += TAM_FRAGMENTO - SOLAPE) {
      let fin = Math.min(limpio.length, i + TAM_FRAGMENTO);
      if (fin < limpio.length) { const corte = limpio.lastIndexOf(' ', fin); if (corte > i + TAM_FRAGMENTO * 0.6) fin = corte; }
      partes.push(limpio.slice(i, fin).trim());
      if (fin >= limpio.length) break;
    }
    return partes;
  }

  async function indexarDocumento(d) {
    const base = abrir();
    let paginas;
    try { paginas = await extraer(d.ruta); } catch (e) {
      base.prepare('INSERT INTO documentos (ruta, materia, archivo, tam, mtime, error, indexado) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(ruta) DO UPDATE SET materia=excluded.materia, archivo=excluded.archivo, tam=excluded.tam, mtime=excluded.mtime, error=excluded.error, indexado=excluded.indexado')
        .run(d.ruta, d.materia, d.archivo, d.tam, d.mtime, e.message.slice(0, 200), new Date().toISOString());
      log(`Biblioteca: ${d.archivo}: ${e.message}`);
      return;
    }
    base.exec('BEGIN');
    try {
      const previo = base.prepare('SELECT id FROM documentos WHERE ruta = ?').get(d.ruta);
      if (previo) base.prepare('DELETE FROM fragmentos WHERE doc_id = ?').run(previo.id);
      base.prepare('INSERT INTO documentos (ruta, materia, archivo, tam, mtime) VALUES (?, ?, ?, ?, ?) ON CONFLICT(ruta) DO UPDATE SET materia=excluded.materia, archivo=excluded.archivo, tam=excluded.tam, mtime=excluded.mtime')
        .run(d.ruta, d.materia, d.archivo, d.tam, d.mtime);
      const { id } = base.prepare('SELECT id FROM documentos WHERE ruta = ?').get(d.ruta);
      const insertar = base.prepare('INSERT INTO fragmentos (texto, materia, archivo, pagina, doc_id) VALUES (?, ?, ?, ?, ?)');
      let total = 0;
      paginas.forEach((p, i) => { for (const f of trocear(p)) { insertar.run(f, d.materia, d.archivo, i + 1, id); total += 1; } });
      const error = total ? '' : 'No tiene texto para buscar (¿es un PDF escaneado?)';
      base.prepare('UPDATE documentos SET paginas = ?, fragmentos = ?, indexado = ?, error = ? WHERE id = ?').run(paginas.length, total, new Date().toISOString(), error, id);
      base.exec('COMMIT');
      log(`Biblioteca: ${d.materia} / ${d.archivo}: ${paginas.length} páginas, ${total} fragmentos.${error ? ` ${error}` : ''}`);
    } catch (e) {
      base.exec('ROLLBACK');
      throw e;
    }
  }

  /** Revisa la carpeta: indexa lo nuevo o modificado y saca lo que se borró. */
  async function revisar() {
    if (indexando) return;
    indexando = true;
    try {
      const base = abrir();
      const archivos = listarArchivos();
      const conocidos = new Map(base.prepare('SELECT id, ruta, tam, mtime FROM documentos').all().map((r) => [r.ruta, r]));
      for (const d of archivos) {
        const k = conocidos.get(d.ruta);
        conocidos.delete(d.ruta);
        if (k && k.tam === d.tam && Math.abs(k.mtime - d.mtime) < 1) continue;
        await indexarDocumento(d);
        await new Promise((ok) => setImmediate(ok)); // deja respirar a la escucha de Leti
      }
      for (const viejo of conocidos.values()) {
        base.prepare('DELETE FROM fragmentos WHERE doc_id = ?').run(viejo.id);
        base.prepare('DELETE FROM documentos WHERE id = ?').run(viejo.id);
        log(`Biblioteca: se quitó ${path.basename(viejo.ruta)}.`);
      }
      ultimoError = '';
    } catch (e) {
      ultimoError = e.message;
      log(`Biblioteca: error al revisar la carpeta: ${e.message}`);
    } finally {
      indexando = false;
    }
  }

  /** Arma la consulta FTS5 con las palabras importantes de la pregunta. */
  function terminos(pregunta) {
    const palabras = sinAcentos(String(pregunta).toLowerCase()).split(/[^a-z0-9ñ]+/)
      .filter((p) => p.length >= 3 && !VACIAS.has(p));
    return [...new Set(palabras)].slice(0, 10);
  }

  /**
   * Busca fragmentos para una pregunta. Solo devuelve los que comparten al menos dos palabras
   * importantes con la pregunta (o la única, si tiene una), para no meter ruido en la respuesta.
   */
  function buscar(pregunta, materia = null, { minimo: minimoPedido = 2, proporcion = 0, archivo = null } = {}) {
    const t = terminos(pregunta);
    if (!t.length) return [];
    const base = abrir();
    const consulta = t.map((p) => `"${p}"*`).join(' OR ');
    const filtros = [materia ? 'AND materia = ?' : '', archivo ? 'AND archivo = ?' : ''].join(' ');
    const filas = base.prepare(`SELECT texto, materia, archivo, pagina, bm25(fragmentos) AS puntaje FROM fragmentos WHERE fragmentos MATCH ? ${filtros} ORDER BY puntaje LIMIT 20`)
      .all(consulta, ...(materia ? [materia] : []), ...(archivo ? [archivo] : []));
    // En automático se pide que coincida buena parte de la pregunta (si no, cita apuntes que no tienen nada que ver)
    const minimo = Math.min(Math.max(minimoPedido, Math.ceil(t.length * proporcion)), t.length);
    const elegidos = [];
    const vistos = new Set();
    for (const f of filas) {
      const normal = sinAcentos(f.texto.toLowerCase());
      const coinciden = t.filter((p) => normal.includes(p)).length;
      const clave = `${f.archivo}#${f.pagina}`;
      if (coinciden < minimo || vistos.has(clave)) continue;
      vistos.add(clave);
      elegidos.push({ texto: f.texto, materia: f.materia, archivo: f.archivo, pagina: Number(f.pagina) });
      if (elegidos.length >= MAX_RESULTADOS) break;
    }
    return elegidos;
  }

  /** Los primeros fragmentos de un documento (para "resumilo" o preguntas que no comparten palabras con el texto). */
  function inicioDe(archivo, cuantos = 4) {
    return abrir().prepare('SELECT texto, materia, archivo, pagina FROM fragmentos WHERE archivo = ? ORDER BY CAST(pagina AS INTEGER), rowid LIMIT ?')
      .all(archivo, cuantos).map((f) => ({ texto: f.texto, materia: f.materia, archivo: f.archivo, pagina: Number(f.pagina) }));
  }

  /** El texto completo de un documento, leído de nuevo del archivo (con sus renglones, sin solapes). */
  async function textoDe(archivo) {
    const d = abrir().prepare('SELECT ruta FROM documentos WHERE archivo = ? ORDER BY indexado DESC').get(archivo);
    if (!d) return null;
    const paginas = await extraer(d.ruta);
    return { paginas: paginas.length, texto: paginas.join('\n\f\n') };
  }

  /** Cómo quedó un documento en el índice. */
  function documento(ruta) {
    return abrir().prepare('SELECT materia, archivo, paginas, fragmentos, error FROM documentos WHERE ruta = ?').get(ruta) || null;
  }

  /** Resumen sin contenido, para mostrar en LeadFlow. */
  function resumen() {
    try {
      const base = abrir();
      const materias = base.prepare('SELECT materia AS nombre, COUNT(*) AS documentos FROM documentos GROUP BY materia ORDER BY materia').all()
        .map((m) => ({ nombre: m.nombre, documentos: Number(m.documentos) }));
      const totales = base.prepare("SELECT COUNT(*) AS d, COALESCE(SUM(fragmentos), 0) AS f, SUM(CASE WHEN error <> '' THEN 1 ELSE 0 END) AS e FROM documentos").get();
      return { documentos: Number(totales.d), fragmentos: Number(totales.f), conError: Number(totales.e || 0), indexando, materias };
    } catch {
      return { documentos: 0, fragmentos: 0, conError: 0, indexando, materias: [] };
    }
  }

  /** Indexa ya un archivo recién guardado (sin esperar a la revisión de toda la carpeta). */
  async function agregar(ruta, materia) {
    const st = fs.statSync(ruta);
    await indexarDocumento({ ruta, materia, archivo: path.basename(ruta), tam: st.size, mtime: st.mtimeMs });
    return documento(ruta);
  }

  return { revisar, buscar, inicioDe, textoDe, agregar, documento, resumen, carpetas, error: () => ultimoError };
}
