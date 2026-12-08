// Importar el historial de finanzas desde una planilla de Excel (.xlsx): una hoja por mes ("Diciembre 2025"),
// con una tabla Caso / Estado / Valor (los gastos) y, arriba, el sueldo y el total que entró.
// El archivo se lee en memoria (sin librerías: un .xlsx es un zip con XML) y no se guarda.
import zlib from 'node:zlib';
import { db } from '../store/index.js';
import { badRequest } from '../utils/errores.js';
import { CATEGORIAS, crearMovimiento, mesActual } from './finanzas.js';
import { categorizar } from './letiFinanzas.js';

const MAX = 8 * 2 ** 20;

// ---------- Lectura del .xlsx ----------

/** Archivos de un zip (solo los que pedimos), leyendo el directorio central. */
function leerZip(buf, quiero) {
  let fin = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { fin = i; break; }
  if (fin < 0) throw badRequest('El archivo no es un Excel (.xlsx) válido.');
  const total = buf.readUInt16LE(fin + 10);
  let p = buf.readUInt32LE(fin + 16);
  const salida = {};
  for (let k = 0; k < total; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const metodo = buf.readUInt16LE(p + 10);
    const comprimido = buf.readUInt32LE(p + 20);
    const largoNombre = buf.readUInt16LE(p + 28);
    const extra = buf.readUInt16LE(p + 30);
    const comentario = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const nombre = buf.toString('utf8', p + 46, p + 46 + largoNombre);
    p += 46 + largoNombre + extra + comentario;
    if (!quiero(nombre)) continue;
    const inicio = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const datos = buf.subarray(inicio, inicio + comprimido);
    salida[nombre] = (metodo === 8 ? zlib.inflateRawSync(datos) : datos).toString('utf8');
  }
  return salida;
}

const desescapar = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
const columna = (ref) => ref.replace(/\d+/g, '').split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

/** [{ nombre, filas: [[valor…]…] }] con los valores calculados que guardó Excel (números como Number). */
export function leerXlsx(buf) {
  const archivos = leerZip(buf, (n) => n === 'xl/workbook.xml' || n === 'xl/_rels/workbook.xml.rels' || n === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  if (!archivos['xl/workbook.xml']) throw badRequest('El archivo no es un Excel (.xlsx) válido.');
  const compartidos = [...(archivos['xl/sharedStrings.xml'] || '').matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map((m) => desescapar([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join('')));
  const rels = Object.fromEntries([...(archivos['xl/_rels/workbook.xml.rels'] || '').matchAll(/<Relationship\b[^>]*>/g)]
    .map((m) => [/Id="([^"]+)"/.exec(m[0])?.[1], /Target="([^"]+)"/.exec(m[0])?.[1]]));
  const hojas = [...archivos['xl/workbook.xml'].matchAll(/<sheet\b[^>]*>/g)].map((m) => ({
    nombre: desescapar(/name="([^"]*)"/.exec(m[0])?.[1] || ''),
    archivo: `xl/${String(rels[/r:id="([^"]+)"/.exec(m[0])?.[1]] || '').replace(/^\/?xl\//, '')}`,
  }));
  return hojas.map(({ nombre, archivo }) => {
    const xml = archivos[archivo] || '';
    const filas = [];
    for (const r of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
      const n = Number(/r="(\d+)"/.exec(r[1])?.[1] || filas.length + 1);
      const fila = [];
      for (const c of r[2].matchAll(/<c\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = /r="([A-Z]+\d+)"/.exec(c[1])?.[1];
        const tipo = /t="(\w+)"/.exec(c[1])?.[1];
        const cuerpo = c[2] || '';
        let v = /<v>([\s\S]*?)<\/v>/.exec(cuerpo)?.[1];
        if (tipo === 's') v = compartidos[Number(v)];
        else if (tipo === 'inlineStr') v = desescapar([...cuerpo.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(''));
        else if (tipo === 'str' || tipo === 'e') v = v === undefined ? undefined : desescapar(v);
        else if (v !== undefined && v !== '') v = Number(v);
        fila[ref ? columna(ref) : fila.length] = v;
      }
      filas[n - 1] = fila;
    }
    return { nombre, filas: Array.from(filas, (f) => f || []) };
  });
}

// ---------- Interpretación de la planilla ----------

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const normal = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const numero = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** "Diciembre 2025", "Dic 25", "12-2025" → '2025-12' */
export function mesDeHoja(nombre) {
  const t = normal(nombre).replace(/setiembre/, 'septiembre');
  let m = /^([a-z]+)\.?\s*[-/ ]?\s*(\d{2,4})$/.exec(t);
  if (m) {
    const i = MESES.findIndex((x) => x.startsWith(m[1].slice(0, 3)));
    if (i >= 0) return `${m[2].length === 2 ? `20${m[2]}` : m[2]}-${String(i + 1).padStart(2, '0')}`;
  }
  m = /^(\d{1,2})\s*[-/]\s*(\d{4})$/.exec(t) || /^(\d{4})\s*[-/]\s*(\d{1,2})$/.exec(t);
  if (m) return m[1].length === 4 ? `${m[1]}-${m[2].padStart(2, '0')}` : `${m[2]}-${m[1].padStart(2, '0')}`;
  return null;
}

// Categorías sugeridas para conceptos habituales de la planilla (se pueden cambiar antes de importar)
const SUGERIDAS = [
  [/cuota\s+nenas|alimentaria|matricula|ingles|colegio|egresad|nenas/, 'Familia'],
  [/esba|facultad|curso/, 'Educación'],
  [/toyota|plan\s+de\s+ahorro|auto|nafta/, 'Transporte'],
  [/^visa|master|^bna|galicia|icbc|tarjeta|amex|naranja/, 'Tarjetas'],
  [/edenor|edesur|luz|gas|agua|aysa|celular|telefono|internet|movistar|claro|personal/, 'Servicios'],
  [/anses|prestamo|credito/, 'Préstamos'],
];
export function categoriaSugerida(concepto) {
  const t = normal(concepto);
  const r = SUGERIDAS.find(([re]) => re.test(t))?.[1] || categorizar(concepto);
  return CATEGORIAS.includes(r) ? r : 'Otros';
}
const IGNORAR = /^(?:total|sub\s*total|saldo\s+ant(?:erior)?|resto|columna\d*)$/;

/**
 * Lee cada hoja-mes: ingresos (sueldo y lo extra que entró) y gastos (las filas de la tabla con valor).
 * Devuelve [{ hoja, mes, ingresos: [{ concepto, monto }], gastos: [{ concepto, monto, pagado }] }].
 */
export function interpretar(hojas) {
  const meses = [];
  for (const h of hojas) {
    const mes = mesDeHoja(h.nombre);
    if (!mes) continue;
    // Encabezado de la tabla: una fila con "Caso" (o Concepto/Detalle) y "Valor" (o Monto/Importe)
    let fCab = -1; let cConcepto = -1; let cValor = -1; let cEstado = -1;
    h.filas.some((f, i) => {
      const ic = f.findIndex((v) => /^(caso|concepto|gasto|item|detalle)$/.test(normal(v)));
      const iv = f.findIndex((v, j) => j > ic && /^(valor|monto|importe|costo)$/.test(normal(v)));
      if (ic < 0 || iv < 0) return false;
      fCab = i; cConcepto = ic; cValor = iv; cEstado = f.findIndex((v) => normal(v) === 'estado');
      return true;
    });
    if (fCab < 0) continue;
    const gastos = [];
    for (const f of h.filas.slice(fCab + 1)) {
      const concepto = String(f[cConcepto] ?? '').replace(/\s+/g, ' ').trim();
      if (/^saldo\s+ant/i.test(normal(concepto)) || normal(f[cConcepto + 1]) === 'sub total') break;
      const monto = numero(f[cValor]);
      if (!concepto || IGNORAR.test(normal(concepto)) || !monto || monto <= 0) continue;
      gastos.push({ concepto, monto: Math.round(monto * 100) / 100, pagado: cEstado >= 0 && normal(f[cEstado]) === 'pagado' });
    }
    // Ingresos: arriba de la tabla, la fila con "Resto =" trae [sueldo, total que entró, …]
    const ingresos = [];
    const fIng = h.filas.slice(0, fCab).find((f) => f.some((v) => /^resto\s*=?$/.test(normal(v))));
    if (fIng) {
      const nums = fIng.slice(0, fIng.findIndex((v) => /^resto/.test(normal(v)))).map(numero);
      const sueldo = nums[0];
      const total = nums[1];
      if (sueldo > 0) ingresos.push({ concepto: 'Sueldo', monto: Math.round(sueldo * 100) / 100 });
      if (sueldo > 0 && total > sueldo + 1) ingresos.push({ concepto: 'Ingresos extra (bono)', monto: Math.round((total - sueldo) * 100) / 100 });
    }
    if (gastos.length || ingresos.length) meses.push({ hoja: h.nombre, mes, ingresos, gastos });
  }
  return meses.sort((a, b) => a.mes.localeCompare(b.mes));
}

function leerArchivo(base64) {
  const b64 = String(base64 || '').replace(/^data:[^,]*,/, '');
  if (!b64 || !/^[A-Za-z0-9+/=\s]+$/.test(b64)) throw badRequest('Subí el archivo de Excel.');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length > MAX) throw badRequest('El archivo es muy grande (máximo 8 MB).');
  if (buf.subarray(0, 2).toString() !== 'PK') throw badRequest('El archivo no es un Excel .xlsx (si es .xls viejo, guardalo como .xlsx).');
  const meses = interpretar(leerXlsx(buf));
  if (!meses.length) throw badRequest('No encontré hojas por mes con una tabla de gastos (columnas "Caso" o "Concepto" y "Valor" o "Monto").');
  return meses;
}

// ---------- Vista previa e importación ----------

/** Lo que se cargaría: meses, totales y los conceptos con su categoría sugerida. */
export async function vistaPrevia(usuario, { archivo } = {}) {
  const meses = leerArchivo(archivo);
  const ya = new Set((await db.plataforma.finanzasMovimientos.list({ usuarioId: usuario.id, origen: 'excel' }, { limit: 20000 })).map((m) => mesDe(m.fecha)));
  const actual = mesActual();
  const conceptos = new Map();
  for (const m of meses) for (const g of m.gastos) {
    const k = normal(g.concepto);
    const c = conceptos.get(k) || { concepto: g.concepto, categoria: categoriaSugerida(g.concepto), meses: 0, total: 0 };
    c.meses += 1; c.total += g.monto;
    conceptos.set(k, c);
  }
  return {
    meses: meses.map((m) => ({
      mes: m.mes, hoja: m.hoja,
      ingresos: m.ingresos.reduce((a, x) => a + x.monto, 0),
      gastos: m.gastos.reduce((a, x) => a + x.monto, 0),
      filas: m.gastos.length,
      yaImportado: ya.has(m.mes),
      sugerido: m.mes < actual, // el mes en curso lo vas cargando en LeadFlow
    })),
    conceptos: [...conceptos.values()].sort((a, b) => b.total - a.total),
    categorias: CATEGORIAS.filter((c) => c !== 'Ingresos'),
  };
}

export const normalConcepto = normal;
const mesDe = (d) => new Date(new Date(d).getTime() - 3 * 3600e3).toISOString().slice(0, 7);

/**
 * Importa los meses elegidos. Si un mes ya se había importado de Excel, se reemplaza (no se duplica).
 * Un mes importado es el registro completo de ese mes: ahí no se suman solos los fijos de LeadFlow.
 */
export async function importar(usuario, { archivo, meses: elegidos = [], categorias = {} } = {}) {
  return importarMeses(usuario, leerArchivo(archivo).filter((m) => elegidos.includes(m.mes)), categorias);
}

/** Planilla de finanzas desde los bytes de un .xlsx (para Leti): los meses leídos, o null si no es una. */
export function planilla(buf) {
  try { const m = interpretar(leerXlsx(buf)); return m.length ? m : null; } catch { return null; }
}

/** Importa meses ya leídos ([{ mes, ingresos, gastos }]) con las categorías elegidas ({ concepto normalizado: categoría }). */
export async function importarMeses(usuario, meses, categorias = {}) {
  if (!meses.length) throw badRequest('Elegí al menos un mes para importar.');
  const cat = (concepto) => {
    const c = categorias[normal(concepto)] ?? categorias[concepto];
    return CATEGORIAS.includes(c) && c !== 'Ingresos' ? c : categoriaSugerida(concepto);
  };
  const previos = await db.plataforma.finanzasMovimientos.list({ usuarioId: usuario.id, origen: 'excel' }, { limit: 20000 });
  let borrados = 0; let creados = 0;
  for (const m of meses) {
    for (const p of previos.filter((x) => mesDe(x.fecha) === m.mes)) { await db.plataforma.finanzasMovimientos.remove(p._id); borrados++; }
    const fecha = `${m.mes}-15`;
    for (const i of m.ingresos) { await crearMovimiento(usuario, { tipo: 'ingreso', concepto: i.concepto, monto: i.monto, categoria: 'Ingresos', fecha }, 'excel'); creados++; }
    for (const g of m.gastos) { await crearMovimiento(usuario, { tipo: 'gasto', concepto: g.concepto, monto: g.monto, categoria: cat(g.concepto), naturaleza: 'variable', fecha }, 'excel'); creados++; }
  }
  return { meses: meses.length, movimientos: creados, reemplazados: borrados };
}
