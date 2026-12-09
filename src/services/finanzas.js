// Finanzas propias del consultor: ingresos, gastos fijos y variables, resultado del mes, cuánto necesita
// ingresar como mínimo y hacia dónde va. Los cobros de consultoría marcados como cobrados entran solos
// como ingresos. Todo se calcula por código (Leti solo lo consulta y lo explica). Privado del usuario.
import { db } from '../store/index.js';
import { TIPOS_MOVIMIENTO, NATURALEZAS, MONEDAS_FINANZAS } from '../models/FinanzaMovimiento.js';
import { fechaOpcional } from '../crm/comun.js';
import { badRequest, noEncontrado, texto, numero } from '../utils/errores.js';

export const CATEGORIAS = ['Vivienda', 'Servicios', 'Comida', 'Transporte', 'Salud', 'Educación', 'Familia', 'Préstamos', 'Suscripciones', 'Trabajo', 'Impuestos', 'Tarjetas', 'Ocio', 'Ingresos', 'Otros'];

// Mes en hora de Argentina: "2026-12" va del 1/12 00:00 al 1/1 00:00 (UTC-3).
const mesDe = (d) => new Date(new Date(d).getTime() - 3 * 3600e3).toISOString().slice(0, 7);
export const mesActual = (ahora = new Date()) => mesDe(ahora);
function rangoMes(mes) {
  if (!/^\d{4}-\d{2}$/.test(String(mes))) throw badRequest('El mes tiene que tener el formato AAAA-MM.');
  const [a, m] = mes.split('-').map(Number);
  return { desde: new Date(Date.UTC(a, m - 1, 1, 3)), hasta: new Date(Date.UTC(a, m, 1, 3)) };
}
export function sumarMes(mes, n) {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
const normal = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// ---------- movimientos y fijos ----------

function limpiarMovimiento(d = {}, parcial = false) {
  const r = {};
  if (!parcial || d.tipo !== undefined) {
    if (!TIPOS_MOVIMIENTO.includes(d.tipo)) throw badRequest('El tipo tiene que ser ingreso o gasto.');
    r.tipo = d.tipo;
  }
  if (!parcial || d.concepto !== undefined) r.concepto = texto(d.concepto, 'El concepto', { max: 120 });
  if (!parcial || d.monto !== undefined) r.monto = Math.round(numero(d.monto, 'El monto', { min: 0.01, max: 1e12 }) * 100) / 100;
  if (!parcial || d.fecha !== undefined) r.fecha = fechaOpcional(d.fecha || '', 'La fecha') || new Date();
  if (d.naturaleza !== undefined || !parcial) r.naturaleza = NATURALEZAS.includes(d.naturaleza) ? d.naturaleza : 'variable';
  if (d.categoria !== undefined || !parcial) r.categoria = CATEGORIAS.includes(d.categoria) ? d.categoria : (r.tipo === 'ingreso' ? 'Ingresos' : 'Otros');
  if (d.moneda !== undefined || !parcial) r.moneda = MONEDAS_FINANZAS.includes(d.moneda) ? d.moneda : 'ARS';
  return r;
}

async function propio(repo, usuario, id, que) {
  const x = await repo.get(id);
  if (!x || String(x.usuarioId) !== String(usuario.id)) throw noEncontrado(`${que} no encontrado.`);
  return x;
}

export async function crearMovimiento(usuario, datos, origen = 'manual') {
  return db.plataforma.finanzasMovimientos.create({ usuarioId: usuario.id, ...limpiarMovimiento(datos), origen });
}
export async function actualizarMovimiento(usuario, id, datos) {
  await propio(db.plataforma.finanzasMovimientos, usuario, id, 'Movimiento');
  return db.plataforma.finanzasMovimientos.update(id, limpiarMovimiento(datos, true));
}
export async function borrarMovimiento(usuario, id) {
  await propio(db.plataforma.finanzasMovimientos, usuario, id, 'Movimiento');
  await db.plataforma.finanzasMovimientos.remove(id);
  return { ok: true };
}

const MES = /^\d{4}-\d{2}$/;
function limpiarFijo(d = {}, parcial = false) {
  const r = {};
  if (d.tipo !== undefined || !parcial) r.tipo = d.tipo === 'ingreso' ? 'ingreso' : 'gasto';
  for (const k of ['desde', 'hasta']) {
    if (d[k] === undefined) continue;
    if (d[k] && !MES.test(String(d[k]))) throw badRequest('El mes tiene que tener el formato AAAA-MM.');
    r[k] = d[k] || '';
  }
  if (!parcial || d.concepto !== undefined) r.concepto = texto(d.concepto, 'El concepto', { max: 120 });
  if (!parcial || d.monto !== undefined) r.monto = Math.round(numero(d.monto, 'El monto', { min: 0.01, max: 1e12 }) * 100) / 100;
  if (d.categoria !== undefined || !parcial) r.categoria = r.tipo === 'ingreso' || (parcial && d.tipo === 'ingreso') ? 'Ingresos' : CATEGORIAS.includes(d.categoria) ? d.categoria : 'Otros';
  if (d.moneda !== undefined || !parcial) r.moneda = MONEDAS_FINANZAS.includes(d.moneda) ? d.moneda : 'ARS';
  if (d.activo !== undefined) r.activo = d.activo !== false;
  return r;
}
export const listarFijos = (usuario) => db.plataforma.finanzasFijos.list({ usuarioId: usuario.id }, { sort: { concepto: 1 } });
export async function crearFijo(usuario, datos) {
  return db.plataforma.finanzasFijos.create({ usuarioId: usuario.id, activo: true, ...limpiarFijo(datos) });
}
/**
 * Cambios de un fijo. Si cambia el monto y se indica desdeMes ('AAAA-MM'), el monto nuevo vale desde ese mes
 * y los meses anteriores conservan el que tenían (para un aumento de sueldo o del alquiler).
 */
export async function actualizarFijo(usuario, id, datos = {}) {
  const f = await propio(db.plataforma.finanzasFijos, usuario, id, 'Fijo');
  const cambios = limpiarFijo(datos, true);
  if (cambios.monto !== undefined && datos.desdeMes) {
    if (!MES.test(String(datos.desdeMes))) throw badRequest('El mes tiene que tener el formato AAAA-MM.');
    const hist = historialDe(f).filter((h) => h.desde < datos.desdeMes);
    hist.push({ desde: datos.desdeMes, monto: cambios.monto });
    cambios.historial = hist;
    cambios.monto = hist.at(-1).monto; // el monto "de hoy" es el último
  }
  return db.plataforma.finanzasFijos.update(id, cambios);
}

/** Historial de montos ordenado; el primero vale desde siempre. */
export function historialDe(f) {
  const h = Array.isArray(f.historial) && f.historial.length ? [...f.historial] : [{ desde: '0000-00', monto: f.monto }];
  return h.sort((a, b) => String(a.desde).localeCompare(String(b.desde)));
}
/** Monto de un fijo en un mes (sin mes: el actual). */
export function montoEn(f, mes = null) {
  if (!mes) return f.monto;
  const h = historialDe(f);
  return (h.filter((x) => x.desde <= mes).at(-1) || h[0]).monto;
}
/** ¿El fijo cuenta en ese mes? (activo y dentro de desde/hasta) */
export const vigenteEn = (f, mes = null) => f.activo !== false && (!mes || ((!f.desde || f.desde <= mes) && (!f.hasta || mes <= f.hasta)));
export async function borrarFijo(usuario, id) {
  await propio(db.plataforma.finanzasFijos, usuario, id, 'Gasto fijo');
  await db.plataforma.finanzasFijos.remove(id);
  return { ok: true };
}

/** Cobros de consultoría marcados como cobrados en el mes (de todos los clientes). Solo para superadmin. */
async function cobrosDelMes(desde, hasta) {
  const orgs = await db.plataforma.organizaciones.list({}, { limit: 500 });
  const listas = await Promise.all(orgs.map(async (o) => (await db.org(String(o._id)).cobros.list({ estado: 'cobrado', fechaCobro: { $gte: desde, $lt: hasta } }, { limit: 500 }))
    .map((c) => ({ _id: `cobro-${c._id}`, fecha: c.fechaCobro, tipo: 'ingreso', categoria: 'Trabajo', concepto: `Consultoría: ${c.concepto} (${o.nombre})`, monto: c.monto, moneda: c.moneda, origen: 'cobro' }))));
  return listas.flat();
}

/** Movimientos del mes (los propios y los cobros de consultoría), del más reciente al más viejo. */
export async function movimientosDelMes(usuario, mes) {
  const { desde, hasta } = rangoMes(mes);
  const [propios, cobros] = await Promise.all([
    db.plataforma.finanzasMovimientos.list({ usuarioId: usuario.id, fecha: { $gte: desde, $lt: hasta } }, { sort: { fecha: -1 }, limit: 2000 }),
    usuario.esSuperadmin || usuario.rol === 'superadmin' ? cobrosDelMes(desde, hasta) : [],
  ]);
  return [...propios, ...cobros].sort((a, b) => new Date(b.fecha) - new Date(a.fecha));
}

// ---------- cálculos ----------

/**
 * Resumen de un mes en una moneda. Los fijos activos cuentan todos los meses; si ese mes hay un gasto
 * cargado como fijo con el mismo concepto, se usa lo que realmente se pagó (no se cuenta dos veces).
 */
export function calcularMes(movimientos, todosLosFijos, moneda = 'ARS', mes = null) {
  const mios = movimientos.filter((m) => (m.moneda || 'ARS') === moneda);
  // Un mes importado de tu planilla (Excel) es el registro completo de ese mes: los fijos no se suman solos
  const importado = movimientos.some((m) => m.origen === 'excel');
  const enMoneda = importado ? [] : todosLosFijos.filter((x) => vigenteEn(x, mes) && (x.moneda || 'ARS') === moneda);
  // Ingresos fijos (sueldo): cuentan solos; si ese mes cargaste el cobro con el mismo nombre, vale lo cobrado
  const cobrados = mios.filter((m) => m.tipo === 'ingreso');
  let ingresos = cobrados.reduce((a, m) => a + m.monto, 0);
  for (const f of enMoneda.filter((x) => x.tipo === 'ingreso')) {
    if (!cobrados.some((m) => normal(m.concepto) === normal(f.concepto))) ingresos += montoEn(f, mes);
  }
  const fijos = enMoneda.filter((x) => x.tipo !== 'ingreso').map((x) => ({ ...x, monto: montoEn(x, mes) }));
  const gastos = mios.filter((m) => m.tipo === 'gasto');
  const variables = gastos.filter((m) => m.naturaleza !== 'fijo');
  const pagadosFijos = gastos.filter((m) => m.naturaleza === 'fijo');
  const usados = new Set();
  let fijosTotal = 0;
  for (const f of fijos) {
    const pagos = pagadosFijos.filter((m) => normal(m.concepto) === normal(f.concepto));
    if (pagos.length) { pagos.forEach((p) => usados.add(p)); fijosTotal += pagos.reduce((a, p) => a + p.monto, 0); } else fijosTotal += f.monto;
  }
  fijosTotal += pagadosFijos.filter((p) => !usados.has(p)).reduce((a, p) => a + p.monto, 0);
  const variablesTotal = variables.reduce((a, m) => a + m.monto, 0);
  const porCategoria = {};
  for (const m of variables) porCategoria[m.categoria || 'Otros'] = (porCategoria[m.categoria || 'Otros'] || 0) + m.monto;
  for (const f of fijos) {
    const pagado = pagadosFijos.filter((m) => normal(m.concepto) === normal(f.concepto)).reduce((a, p) => a + p.monto, 0);
    porCategoria[f.categoria || 'Otros'] = (porCategoria[f.categoria || 'Otros'] || 0) + (pagado || f.monto);
  }
  for (const p of pagadosFijos.filter((x) => !usados.has(x))) porCategoria[p.categoria || 'Otros'] = (porCategoria[p.categoria || 'Otros'] || 0) + p.monto;
  const gastosTotal = fijosTotal + variablesTotal;
  const resultado = ingresos - gastosTotal;
  return {
    moneda,
    ingresos,
    fijos: fijosTotal,
    variables: variablesTotal,
    gastos: gastosTotal,
    resultado,
    ahorro: ingresos > 0 ? resultado / ingresos : null,
    categorias: Object.entries(porCategoria).map(([categoria, monto]) => ({ categoria, monto })).sort((a, b) => b.monto - a.monto),
  };
}

/** Recta de tendencia (mínimos cuadrados) sobre los meses con datos; devuelve el valor proyectado. */
function tendencia(valores, adelante) {
  const pts = valores.map((v, i) => [i, v]).filter(([, v]) => v > 0);
  if (pts.length < 2) return pts.length ? pts[0][1] : 0;
  const n = pts.length;
  const sx = pts.reduce((a, [x]) => a + x, 0);
  const sy = pts.reduce((a, [, y]) => a + y, 0);
  const sxy = pts.reduce((a, [x, y]) => a + x * y, 0);
  const sxx = pts.reduce((a, [x]) => a + x * x, 0);
  const pendiente = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1);
  const ordenada = (sy - pendiente * sx) / n;
  return Math.max(0, ordenada + pendiente * (valores.length - 1 + adelante));
}

/** Resumen del mes, los 12 meses anteriores (en pesos) y la proyección de los 3 siguientes. */
export async function resumen(usuario, mes = mesActual()) {
  rangoMes(mes);
  const fijos = await listarFijos(usuario);
  const meses = [];
  for (let i = 11; i >= 0; i -= 1) meses.push(sumarMes(mes, -i));
  const porMes = await Promise.all(meses.map(async (m) => ({ mes: m, movimientos: await movimientosDelMes(usuario, m) })));
  const actual = porMes.at(-1);
  const monedas = [...new Set(['ARS', ...actual.movimientos.map((m) => m.moneda || 'ARS'), ...fijos.filter((f) => f.activo !== false).map((f) => f.moneda || 'ARS')])];
  const historial = porMes.map(({ mes: m, movimientos }) => {
    const c = calcularMes(movimientos, movimientos.length ? fijos : [], 'ARS', m); // meses vacíos quedan en cero
    return { mes: m, ingresos: c.ingresos, gastos: c.gastos, resultado: c.resultado, conDatos: movimientos.length > 0 };
  });
  // Promedio de gastos variables de los últimos 3 meses con datos: base para "cuánto necesito ingresar".
  const conDatos = historial.slice(0, -1).filter((h) => h.conDatos).slice(-3);
  const variablesPrevios = await Promise.all(porMes.filter((p) => conDatos.some((h) => h.mes === p.mes)).map((p) => calcularMes(p.movimientos, fijos, 'ARS', p.mes).variables));
  const delMes = monedas.map((m) => calcularMes(actual.movimientos, fijos, m, mes));
  const pesos = delMes.find((d) => d.moneda === 'ARS');
  const variablesHabituales = variablesPrevios.length ? variablesPrevios.reduce((a, v) => a + v, 0) / variablesPrevios.length : pesos.variables;
  const ingresosSerie = historial.map((h) => h.ingresos);
  const gastosSerie = historial.map((h) => h.gastos);
  const proyeccion = [1, 2, 3].map((k) => ({ mes: sumarMes(mes, k), ingresos: tendencia(ingresosSerie, k), gastos: tendencia(gastosSerie, k) }));
  return {
    mes,
    monedas: delMes,
    necesario: { monto: pesos.fijos + variablesHabituales, fijos: pesos.fijos, variablesHabituales },
    historial,
    proyeccion,
    fijos,
    movimientos: actual.movimientos,
    categorias: CATEGORIAS,
  };
}


// ---------- Vista anual ----------

/**
 * El año mes por mes y por categoría (en pesos), comparado con los mismos meses del año anterior.
 * Igual que en el historial, un mes sin movimientos queda en cero (salvo el mes en curso, que suma sus fijos).
 */
export async function anual(usuario, anio = Number(mesActual().slice(0, 4))) {
  const a = Number(anio);
  if (!Number.isInteger(a) || a < 2000 || a > 2100) throw badRequest('Año inválido.');
  const actual = mesActual();
  const fijos = await listarFijos(usuario);
  const delAnio = async (y) => Promise.all(Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`).map(async (m) => {
    if (m > actual) return { mes: m, futuro: true, c: null, conDatos: false };
    const movs = await movimientosDelMes(usuario, m);
    const conDatos = movs.length > 0;
    return { mes: m, futuro: false, conDatos, c: calcularMes(movs, conDatos || m === actual ? fijos : [], 'ARS', m) };
  }));
  const [este, previo] = await Promise.all([delAnio(a), delAnio(a - 1)]);
  // Comparación justa: solo los meses que tienen datos en los dos años
  const pares = este.map((x, i) => !x.futuro && x.conDatos && previo[i].conDatos);
  const hasta = pares.filter(Boolean).length;
  const suma = (lista, k, soloPares = false) => lista.reduce((t, x, i) => t + (x.c && (!soloPares || pares[i]) ? x.c[k] : 0), 0);
  const cats = new Map();
  for (const [i, x] of este.entries()) for (const k of x.c?.categorias || []) {
    const v = cats.get(k.categoria) || { categoria: k.categoria, porMes: Array(12).fill(0), total: 0, anterior: 0 };
    v.porMes[i] += k.monto; v.total += k.monto; cats.set(k.categoria, v);
  }
  for (const [i, x] of este.entries()) for (const k of x.c?.categorias || []) if (pares[i]) { const v = cats.get(k.categoria); v.comparable = (v.comparable || 0) + k.monto; }
  for (const [i, x] of previo.entries()) for (const k of x.c?.categorias || []) {
    if (!pares[i]) continue;
    const v = cats.get(k.categoria) || { categoria: k.categoria, porMes: Array(12).fill(0), total: 0, anterior: 0 };
    v.anterior += k.monto; cats.set(k.categoria, v);
  }
  const variacion = (ahora, antes) => (antes > 0 ? (ahora - antes) / antes : null);
  const totales = { ingresos: suma(este, 'ingresos'), gastos: suma(este, 'gastos'), resultado: suma(este, 'resultado') };
  const comparables = { ingresos: suma(este, 'ingresos', true), gastos: suma(este, 'gastos', true), resultado: suma(este, 'resultado', true) };
  const anteriores = { ingresos: suma(previo, 'ingresos', true), gastos: suma(previo, 'gastos', true), resultado: suma(previo, 'resultado', true) };
  return {
    anio: a,
    mesesComparados: hasta,
    conDatosAnterior: hasta > 0,
    mesesPares: pares.map((p, i) => (p ? este[i].mes : null)).filter(Boolean),
    meses: este.map((x) => ({ mes: x.mes, futuro: x.futuro, conDatos: x.conDatos, ingresos: x.c?.ingresos || 0, gastos: x.c?.gastos || 0, resultado: x.c?.resultado || 0 })),
    totales, comparables, anteriores,
    variacion: { ingresos: variacion(comparables.ingresos, anteriores.ingresos), gastos: variacion(comparables.gastos, anteriores.gastos) },
    categorias: [...cats.values()].filter((c) => c.total || c.anterior).map((c) => ({ ...c, comparable: c.comparable || 0, variacion: variacion(c.comparable || 0, c.anterior) })).sort((x, y) => y.total - x.total),
  };
}
