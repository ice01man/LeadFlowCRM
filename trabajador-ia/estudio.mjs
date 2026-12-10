// Leti estudia la biblioteca en los ratos libres: lee cada documento de a partes, toma apuntes
// (ideas clave y definiciones) y al terminar escribe un resumen con los conceptos principales.
// Los apuntes se guardan en la misma base SQLite de la biblioteca (en la PC) y se usan al responder.
// No "entrena" el modelo: es como una persona que estudia y después consulta sus apuntes.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const POR_PASO = 3;            // fragmentos de la biblioteca por cada lectura (unos 3.000 caracteres)
const MAX_APUNTES_RESUMEN = 7000;

const sinAcentos = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
const VACIAS = new Set('que como cual cuales cuando donde para por con sin del las los una uno unos unas este esta esto ese esa eso son fue era hay muy mas pero sobre entre desde hasta tiene tienen sabes sabe decime explicame'.split(' '));

export function crearEstudio({ archivoDb, pensar, log = () => {}, estadoArchivo, modelo = () => '', repasar = true }) {
  let db = null;
  let pausado = false;
  try { pausado = fs.readFileSync(estadoArchivo, 'utf8').trim() === 'pausado'; } catch { /* primera vez */ }
  let actual = null; // { archivo, materia } mientras estudia
  let ultimoMotivo = '';

  function abrir() {
    if (db) return db;
    fs.mkdirSync(path.dirname(archivoDb), { recursive: true });
    db = new DatabaseSync(archivoDb);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS estudio (
        doc_id INTEGER PRIMARY KEY, indexado TEXT, avance INTEGER DEFAULT 0, total INTEGER DEFAULT 0,
        terminado TEXT, resumen TEXT DEFAULT '', conceptos TEXT DEFAULT '', error TEXT DEFAULT ''
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS apuntes USING fts5(
        texto, materia UNINDEXED, archivo UNINDEXED, pagina UNINDEXED, doc_id UNINDEXED, tipo UNINDEXED,
        tokenize = 'unicode61 remove_diacritics 2'
      );
    `);
    // Con qué modelo se estudió cada documento, y por dónde va el repaso con un modelo mejor
    for (const col of ["modelo TEXT DEFAULT ''", 'repaso INTEGER DEFAULT 0']) {
      try { db.exec(`ALTER TABLE estudio ADD COLUMN ${col}`); } catch { /* ya está */ }
    }
    return db;
  }

  // Las tablas de la biblioteca (documentos, fragmentos) las crea biblioteca.mjs: si todavía no existen, no hay nada que estudiar.
  const hayBiblioteca = () => !!abrir().prepare("SELECT name FROM sqlite_master WHERE name = 'documentos'").get();

  /** Si un documento cambió (se volvió a indexar), lo estudiado de antes ya no sirve. */
  function sincronizar() {
    const base = abrir();
    const docs = base.prepare('SELECT id, indexado, fragmentos FROM documentos WHERE fragmentos > 0').all();
    const vistos = new Set();
    for (const d of docs) {
      vistos.add(d.id);
      const e = base.prepare('SELECT indexado FROM estudio WHERE doc_id = ?').get(d.id);
      if (!e) base.prepare('INSERT INTO estudio (doc_id, indexado, total) VALUES (?, ?, ?)').run(d.id, d.indexado, d.fragmentos);
      else if (e.indexado !== d.indexado) {
        base.prepare('DELETE FROM apuntes WHERE doc_id = ?').run(d.id);
        base.prepare("UPDATE estudio SET indexado = ?, avance = 0, total = ?, terminado = NULL, resumen = '', conceptos = '', error = '' WHERE doc_id = ?").run(d.indexado, d.fragmentos, d.id);
      }
    }
    // Documentos que ya no están en la biblioteca
    for (const e of base.prepare('SELECT doc_id FROM estudio').all()) {
      if (!vistos.has(e.doc_id)) {
        base.prepare('DELETE FROM apuntes WHERE doc_id = ?').run(e.doc_id);
        base.prepare('DELETE FROM estudio WHERE doc_id = ?').run(e.doc_id);
      }
    }
  }

  /** El próximo documento a estudiar: primero lo que llegó por el chat, después el resto (de los más chicos a los más grandes). */
  function siguiente() {
    return abrir().prepare(`
      SELECT e.doc_id, e.avance, e.total, d.archivo, d.materia, d.ruta FROM estudio e JOIN documentos d ON d.id = e.doc_id
      WHERE e.terminado IS NULL AND e.error = ''
      ORDER BY CASE WHEN d.materia = 'Del chat' THEN 0 ELSE 1 END, CASE WHEN e.avance > 0 THEN 0 ELSE 1 END, e.total, e.doc_id LIMIT 1`).get() || null;
  }

  const limpiar = (t) => String(t || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();

  /**
   * Un paso de estudio: lee unas partes de un documento y toma apuntes, o (si ya leyó todo) escribe el resumen.
   * Devuelve false si no hay nada para estudiar.
   */
  async function paso({ signal } = {}) {
    if (pausado || !hayBiblioteca()) return false;
    sincronizar();
    const d = siguiente();
    if (!d) {
      // Todo estudiado: si hay documentos estudiados con otro modelo, se repasan con el actual
      const r = porRepasar();
      if (r) return pasoRepaso(r, signal);
      actual = null; return false;
    }
    actual = { archivo: d.archivo, materia: d.materia };
    const base = abrir();
    const frags = base.prepare('SELECT texto, pagina FROM fragmentos WHERE doc_id = ? ORDER BY CAST(pagina AS INTEGER), rowid LIMIT ? OFFSET ?')
      .all(d.doc_id, POR_PASO, d.avance);
    if (frags.length) {
      const texto = frags.map((f) => `[p. ${f.pagina}] ${f.texto}`).join('\n\n');
      const apunte = limpiar(await pensar({
        sistema: 'Sos Leti y estás estudiando. Leé el fragmento y escribí apuntes en castellano: de 3 a 6 viñetas cortas con las ideas clave, datos y definiciones que aparecen. Solo lo que dice el texto, sin inventar ni opinar. Si el fragmento no tiene contenido útil (índice, portada), respondé solo: (sin contenido).',
        texto: `Documento: ${d.archivo} (${d.materia})\n\n${texto}`,
        maxTokens: 350,
        signal,
      }));
      if (signal?.aborted) return true;
      if (apunte && !/^\(sin contenido\)/i.test(apunte)) {
        base.prepare('INSERT INTO apuntes (texto, materia, archivo, pagina, doc_id, tipo) VALUES (?, ?, ?, ?, ?, ?)')
          .run(apunte, d.materia, d.archivo, Number(frags[0].pagina) || 1, d.doc_id, 'apunte');
      }
      base.prepare('UPDATE estudio SET avance = ? WHERE doc_id = ?').run(d.avance + frags.length, d.doc_id);
      return true;
    }
    // Leyó todo: resumen y conceptos a partir de sus apuntes
    let notas = base.prepare("SELECT texto FROM apuntes WHERE doc_id = ? AND tipo = 'apunte' ORDER BY rowid").all(d.doc_id).map((a) => a.texto);
    if (!notas.length) {
      base.prepare("UPDATE estudio SET terminado = ?, resumen = '(sin contenido para estudiar)' WHERE doc_id = ?").run(new Date().toISOString(), d.doc_id);
      log(`Estudio: ${d.archivo}: no tenía contenido útil.`);
      return true;
    }
    // Si son muchos, se toman repartidos a lo largo del documento
    while (notas.join('\n').length > MAX_APUNTES_RESUMEN && notas.length > 4) notas = notas.filter((_, i) => i % 2 === 0);
    const final = limpiar(await pensar({
      sistema: 'Sos Leti. Con tus apuntes de un documento, escribí en castellano exactamente dos partes:\nRESUMEN: un párrafo de 4 a 6 líneas sobre de qué trata y qué enseña.\nCONCEPTOS: de 3 a 10 líneas con el formato "término: definición corta".\nSolo con lo que dicen los apuntes.',
      texto: `Documento: ${d.archivo} (${d.materia})\n\nApuntes:\n${notas.join('\n')}`,
      maxTokens: 600,
      signal,
    }));
    if (signal?.aborted) return true;
    const resumen = (/RESUMEN:\s*([\s\S]*?)(?:\n\s*CONCEPTOS:|$)/i.exec(final)?.[1] || final).trim().slice(0, 2000);
    const conceptos = (/CONCEPTOS:\s*([\s\S]*)$/i.exec(final)?.[1] || '').trim().slice(0, 3000);
    base.prepare('INSERT INTO apuntes (texto, materia, archivo, pagina, doc_id, tipo) VALUES (?, ?, ?, ?, ?, ?)')
      .run(`Resumen de ${d.archivo}: ${resumen}${conceptos ? `\nConceptos:\n${conceptos}` : ''}`, d.materia, d.archivo, 1, d.doc_id, 'resumen');
    base.prepare('UPDATE estudio SET terminado = ?, resumen = ?, conceptos = ?, modelo = ? WHERE doc_id = ?').run(new Date().toISOString(), resumen, conceptos, modelo(), d.doc_id);
    log(`Estudio: terminé ${d.materia} / ${d.archivo}.`);
    return true;
  }

  // ---------- Repaso: volver a leer con el modelo nuevo lo que se estudió con otro ----------
  // Los apuntes viejos se siguen usando hasta que el documento termina de repasarse; ahí se reemplazan.

  const PROMPT_APUNTE = 'Sos Leti y estás estudiando. Leé el fragmento y escribí apuntes en castellano: de 3 a 6 viñetas cortas con las ideas clave, datos y definiciones que aparecen. Solo lo que dice el texto, sin inventar ni opinar. Si el fragmento no tiene contenido útil (índice, portada), respondé solo: (sin contenido).';
  const PROMPT_RESUMEN = 'Sos Leti. Con tus apuntes de un documento, escribí en castellano exactamente dos partes:\nRESUMEN: un párrafo de 4 a 6 líneas sobre de qué trata y qué enseña.\nCONCEPTOS: de 3 a 10 líneas con el formato "término: definición corta".\nSolo con lo que dicen los apuntes.';

  function porRepasar() {
    if (!repasar || !modelo()) return null;
    return abrir().prepare(`
      SELECT e.doc_id, e.repaso, e.total, d.archivo, d.materia FROM estudio e JOIN documentos d ON d.id = e.doc_id
      WHERE e.terminado IS NOT NULL AND e.error = '' AND COALESCE(e.modelo, '') <> ? AND e.resumen <> '(sin contenido para estudiar)'
      ORDER BY CASE WHEN e.repaso > 0 THEN 0 ELSE 1 END, CASE WHEN d.materia = 'Del chat' THEN 0 ELSE 1 END, e.total, e.doc_id LIMIT 1`).get(modelo()) || null;
  }

  async function pasoRepaso(d, signal) {
    const base = abrir();
    actual = { archivo: d.archivo, materia: d.materia, repaso: true };
    const frags = base.prepare('SELECT texto, pagina FROM fragmentos WHERE doc_id = ? ORDER BY CAST(pagina AS INTEGER), rowid LIMIT ? OFFSET ?').all(d.doc_id, POR_PASO, d.repaso);
    if (frags.length) {
      const apunte = limpiar(await pensar({ sistema: PROMPT_APUNTE, texto: `Documento: ${d.archivo} (${d.materia})\n\n${frags.map((f) => `[p. ${f.pagina}] ${f.texto}`).join('\n\n')}`, maxTokens: 350, signal }));
      if (signal?.aborted) return true;
      if (apunte && !/^\(sin contenido\)/i.test(apunte)) {
        base.prepare('INSERT INTO apuntes (texto, materia, archivo, pagina, doc_id, tipo) VALUES (?, ?, ?, ?, ?, ?)').run(apunte, d.materia, d.archivo, Number(frags[0].pagina) || 1, d.doc_id, 'repaso');
      }
      base.prepare('UPDATE estudio SET repaso = ? WHERE doc_id = ?').run(d.repaso + frags.length, d.doc_id);
      return true;
    }
    let notas = base.prepare("SELECT texto FROM apuntes WHERE doc_id = ? AND tipo = 'repaso' ORDER BY rowid").all(d.doc_id).map((a) => a.texto);
    let resumen = ''; let conceptos = '';
    if (notas.length) {
      while (notas.join('\n').length > MAX_APUNTES_RESUMEN && notas.length > 4) notas = notas.filter((_, i) => i % 2 === 0);
      const final = limpiar(await pensar({ sistema: PROMPT_RESUMEN, texto: `Documento: ${d.archivo} (${d.materia})\n\nApuntes:\n${notas.join('\n')}`, maxTokens: 600, signal }));
      if (signal?.aborted) return true;
      resumen = (/RESUMEN:\s*([\s\S]*?)(?:\n\s*CONCEPTOS:|$)/i.exec(final)?.[1] || final).trim().slice(0, 2000);
      conceptos = (/CONCEPTOS:\s*([\s\S]*)$/i.exec(final)?.[1] || '').trim().slice(0, 3000);
    }
    // Reemplazo: afuera los apuntes viejos, adentro los nuevos
    base.exec('BEGIN');
    try {
      base.prepare("DELETE FROM apuntes WHERE doc_id = ? AND tipo IN ('apunte', 'resumen')").run(d.doc_id);
      base.prepare("UPDATE apuntes SET tipo = 'apunte' WHERE doc_id = ? AND tipo = 'repaso'").run(d.doc_id);
      if (resumen) base.prepare('INSERT INTO apuntes (texto, materia, archivo, pagina, doc_id, tipo) VALUES (?, ?, ?, ?, ?, ?)').run(`Resumen de ${d.archivo}: ${resumen}${conceptos ? `\nConceptos:\n${conceptos}` : ''}`, d.materia, d.archivo, 1, d.doc_id, 'resumen');
      base.prepare("UPDATE estudio SET modelo = ?, repaso = 0, resumen = CASE WHEN ? <> '' THEN ? ELSE resumen END, conceptos = CASE WHEN ? <> '' THEN ? ELSE conceptos END WHERE doc_id = ?")
        .run(modelo(), resumen, resumen, conceptos, conceptos, d.doc_id);
      base.exec('COMMIT');
    } catch (e) { base.exec('ROLLBACK'); throw e; }
    log(`Estudio: repasé ${d.materia} / ${d.archivo} con ${modelo()}.`);
    return true;
  }

  /** ¿Ya terminó de estudiar ese documento? (entonces responde con sus apuntes, sin volver al PDF) */
  function estudiado(archivo) {
    try {
      if (!hayBiblioteca()) return false;
      return !!abrir().prepare('SELECT 1 FROM estudio e JOIN documentos d ON d.id = e.doc_id WHERE d.archivo = ? AND e.terminado IS NOT NULL LIMIT 1').get(archivo);
    } catch { return false; }
  }

  /** Apuntes que sirven para una pregunta (y, si hay un documento adjunto, su resumen). */
  function buscarApuntes(pregunta, { archivo = null, maximo = 3 } = {}) {
    try {
      if (!hayBiblioteca()) return [];
      const base = abrir();
      const salida = [];
      if (archivo) {
        const r = base.prepare("SELECT texto, materia, archivo, pagina FROM apuntes WHERE archivo = ? AND tipo = 'resumen' LIMIT 1").get(archivo);
        if (r) salida.push(r);
      }
      const t = [...new Set(sinAcentos(String(pregunta).toLowerCase()).split(/[^a-z0-9ñ]+/).filter((p) => p.length >= 3 && !VACIAS.has(p)))].slice(0, 8);
      if (t.length) {
        const filas = base.prepare(`SELECT texto, materia, archivo, pagina FROM apuntes WHERE apuntes MATCH ? AND tipo <> 'repaso' ${archivo ? 'AND archivo = ?' : ''} ORDER BY bm25(apuntes) LIMIT ?`)
          .all(t.map((p) => `"${p}"*`).join(' OR '), ...(archivo ? [archivo] : []), maximo + 2);
        const minimo = Math.min(2, t.length);
        for (const f of filas) {
          const normal = sinAcentos(f.texto.toLowerCase());
          if (t.filter((p) => normal.includes(p)).length >= minimo && !salida.some((x) => x.texto === f.texto)) salida.push(f);
          if (salida.length >= maximo) break;
        }
      }
      return salida.map((f) => ({ texto: f.texto, materia: f.materia, archivo: f.archivo, pagina: Number(f.pagina) || 1 }));
    } catch { return []; }
  }

  /** Cómo va (sin contenido): para "¿cuánto aprendiste?". */
  function resumen() {
    try {
      if (!hayBiblioteca()) return { pausado, porcentaje: 0, documentos: 0, terminados: 0, estudiando: null, hoy: [], motivo: ultimoMotivo };
      sincronizar();
      const base = abrir();
      const t = base.prepare('SELECT COUNT(*) AS docs, SUM(CASE WHEN terminado IS NOT NULL THEN 1 ELSE 0 END) AS listos, COALESCE(SUM(total), 0) AS partes, COALESCE(SUM(MIN(avance, total)), 0) AS leidas FROM estudio').get();
      const docs = Number(t.docs) || 0;
      const listos = Number(t.listos) || 0;
      // Cada documento cuenta sus partes más el paso final (resumen)
      const porcentaje = docs ? Math.floor((100 * (Number(t.leidas) + listos)) / (Number(t.partes) + docs)) : 0;
      const desde = new Date(); desde.setHours(0, 0, 0, 0);
      const hoy = base.prepare('SELECT d.archivo, d.materia FROM estudio e JOIN documentos d ON d.id = e.doc_id WHERE e.terminado >= ? ORDER BY e.terminado DESC LIMIT 20')
        .all(desde.toISOString()).map((x) => ({ archivo: x.archivo, materia: x.materia }));
      const rp = repasar && modelo() ? base.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN COALESCE(modelo, '') = ? THEN 1 ELSE 0 END) AS hechos FROM estudio WHERE terminado IS NOT NULL AND resumen <> '(sin contenido para estudiar)'").get(modelo()) : null;
      const repaso = rp && Number(rp.total) ? { modelo: modelo(), hechos: Number(rp.hechos) || 0, total: Number(rp.total) } : null;
      return { pausado, porcentaje, documentos: docs, terminados: listos, estudiando: pausado ? null : actual, hoy, motivo: ultimoMotivo, repaso };
    } catch {
      return { pausado, porcentaje: 0, documentos: 0, terminados: 0, estudiando: null, hoy: [], motivo: ultimoMotivo };
    }
  }

  function pausar(si) {
    pausado = Boolean(si);
    try { fs.mkdirSync(path.dirname(estadoArchivo), { recursive: true }); fs.writeFileSync(estadoArchivo, pausado ? 'pausado' : 'activo'); } catch { /* no importa */ }
    if (pausado) actual = null;
    return pausado;
  }

  return { paso, buscarApuntes, estudiado, resumen, pausar, motivo: (m) => { ultimoMotivo = m; }, pausado: () => pausado };
}
