// Resúmenes de tarjeta del consultor: subir el PDF (lo lee la PC) o cargar los montos a mano,
// revisar las cuentas y pasar el resultado a Finanzas.
import { db } from '../store/index.js';
import { badRequest, noEncontrado, conflicto } from '../utils/errores.js';
import * as nodo from './nodoIA.js';
import * as tarjeta from './tarjeta.js';
import * as finanzas from './finanzas.js';

const MAX_PDF = 5 * 2 ** 20;

async function propio(usuario, id) {
  const r = await db.plataforma.finanzasResumenes.get(id);
  if (!r || String(r.usuarioId) !== String(usuario.id)) throw noEncontrado('Resumen no encontrado.');
  return r;
}

/** Normaliza lo que se cargó o corrigió a mano: montos, tasas y fechas. */
function limpiarDatos(d = {}) {
  const num = (x) => {
    if (x === '' || x === null || x === undefined) return undefined;
    const n = typeof x === 'number' ? x : Number(String(x).replace(/\./g, '').replace(',', '.'));
    if (!Number.isFinite(n) || Math.abs(n) > 1e12) throw badRequest('Hay un monto inválido.');
    return Math.round(n * 100) / 100;
  };
  const tomar = (fuente, claves) => Object.fromEntries(claves.map((k) => [k, num(fuente?.[k])]).filter(([, v]) => v !== undefined));
  const fechas = {};
  for (const [k] of tarjeta.FECHAS) {
    const v = d.fechas?.[k];
    if (!v) continue;
    const f = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T12:00:00Z` : v);
    if (Number.isNaN(f.getTime())) throw badRequest('Hay una fecha inválida.');
    fechas[k] = f;
  }
  return {
    marca: String(d.marca || '').slice(0, 40),
    banco: String(d.banco || '').slice(0, 40),
    montos: tomar(d.montos, tarjeta.CAMPOS.map(([k]) => k)),
    usd: tomar(d.usd, tarjeta.CAMPOS_USD),
    tasas: tomar(d.tasas, tarjeta.TASAS.map(([k]) => k)),
    fechas,
  };
}

const conRevision = (datos) => ({ ...datos, revision: tarjeta.revisar(datos) });

export const listar = (usuario) => db.plataforma.finanzasResumenes.list({ usuarioId: usuario.id }, { sort: { createdAt: -1 }, limit: 24 });
export const obtener = (usuario, id) => propio(usuario, id);

/** Alta: { pdf (base64), archivo, clave? } lo manda a la PC; { datos } se carga a mano. */
export async function crear(usuario, body = {}) {
  if (body.pdf) {
    const pdf = String(body.pdf).replace(/^data:[^,]*,/, '');
    if (!/^[A-Za-z0-9+/=\s]+$/.test(pdf)) throw badRequest('El archivo no es válido.');
    const bytes = Buffer.from(pdf, 'base64');
    if (bytes.length > MAX_PDF) throw badRequest('El PDF es muy grande (máximo 5 MB).');
    if (bytes.subarray(0, 5).toString() !== '%PDF-') throw badRequest('El archivo no es un PDF.');
    if (!(await nodo.nodoDisponible())) throw conflicto('La PC de IA no está configurada: el PDF lo lee la PC. Podés cargar los montos a mano.');
    const r = await db.plataforma.finanzasResumenes.create({ usuarioId: usuario.id, estado: 'leyendo', archivo: String(body.archivo || 'resumen.pdf').slice(0, 120) });
    const t = await nodo.encolar({ tipo: nodo.TIPO_TARJETA, entrada: { pdf, clave: String(body.clave || '').slice(0, 60) }, ref: { resumenId: String(r._id) } });
    return db.plataforma.finanzasResumenes.update(r._id, { trabajoId: t._id });
  }
  const datos = conRevision(limpiarDatos(body.datos || {}));
  if (!Object.keys(datos.montos).length) throw badRequest('Cargá al menos el total a pagar.');
  return db.plataforma.finanzasResumenes.create({ usuarioId: usuario.id, estado: 'listo', archivo: '', ...datos });
}

/** Corrección a mano de lo que se leyó: se vuelve a revisar con los datos nuevos. */
export async function corregir(usuario, id, body = {}) {
  const r = await propio(usuario, id);
  if (r.estado === 'leyendo') throw conflicto('Todavía se está leyendo el PDF.');
  return db.plataforma.finanzasResumenes.update(r._id, { estado: 'listo', error: '', ...conRevision(limpiarDatos({ marca: r.marca, banco: r.banco, ...body })) });
}

/** Pasa el resumen a Finanzas: el total a pagar, o solo lo que costó la tarjeta (si los consumos ya los cargás aparte). */
export async function cargarEnFinanzas(usuario, id, { modo } = {}) {
  const r = await propio(usuario, id);
  if (r.estado !== 'listo') throw conflicto('El resumen todavía no está listo.');
  if (!['total', 'costos'].includes(modo)) throw badRequest('Elegí qué cargar: el total o los costos.');
  // Si ya se había cargado, se reemplaza lo anterior (no se duplica)
  for (const m of r.movimientos || []) await db.plataforma.finanzasMovimientos.remove(m).catch(() => null);
  const nombre = ['Tarjeta', r.marca, r.banco].filter(Boolean).join(' ');
  const fecha = new Date(r.fechas?.vencimiento || Date.now()).toISOString().slice(0, 10);
  const base = { tipo: 'gasto', categoria: 'Tarjetas', naturaleza: 'variable', fecha };
  const nuevos = [];
  if (modo === 'total') {
    if (r.montos?.saldoActual > 0) nuevos.push({ ...base, concepto: `${nombre} (resumen)`, monto: r.montos.saldoActual, moneda: 'ARS' });
    if (r.usd?.saldoActual > 0) nuevos.push({ ...base, concepto: `${nombre} (resumen en dólares)`, monto: r.usd.saldoActual, moneda: 'USD' });
  } else {
    const costos = tarjeta.costosDe(r.montos);
    if (costos > 0) nuevos.push({ ...base, concepto: `${nombre}: intereses, cargos e impuestos`, monto: Math.round(costos * 100) / 100, moneda: 'ARS' });
  }
  if (!nuevos.length) throw badRequest(modo === 'total' ? 'El resumen no tiene total a pagar.' : 'El resumen no tiene intereses, cargos ni impuestos.');
  const ids = [];
  for (const m of nuevos) ids.push((await finanzas.crearMovimiento(usuario, m, 'tarjeta'))._id);
  return db.plataforma.finanzasResumenes.update(r._id, { cargado: modo, movimientos: ids });
}

export async function borrar(usuario, id) {
  const r = await propio(usuario, id);
  await db.plataforma.finanzasResumenes.remove(r._id);
  return { ok: true };
}

/** El último resumen listo, para Leti. */
export async function ultimo(usuario) {
  return (await db.plataforma.finanzasResumenes.list({ usuarioId: usuario.id, estado: 'listo' }, { sort: { createdAt: -1 }, limit: 1 }))[0] || null;
}

// La PC devolvió el texto del PDF: se leen los montos y el texto se descarta.
nodo.alResolver(nodo.TIPO_TARJETA, async (t, texto) => {
  const id = t.ref?.resumenId;
  const r = id && await db.plataforma.finanzasResumenes.get(id);
  if (!r) return;
  const leido = tarjeta.leerResumen(texto);
  if (!leido.encontrados.length) {
    await db.plataforma.finanzasResumenes.update(r._id, { estado: 'error', error: 'No encontré montos en el PDF. Si es una imagen escaneada, cargalo a mano.' });
    return;
  }
  await db.plataforma.finanzasResumenes.update(r._id, { estado: 'listo', error: '', encontrados: leido.encontrados, cuotasAVencer: leido.cuotasAVencer || [], ...conRevision(leido) });
});
nodo.alFallar(nodo.TIPO_TARJETA, async (t, error) => {
  const id = t.ref?.resumenId;
  if (!id) return;
  const clave = /password|contrase|incorrect/i.test(error);
  await db.plataforma.finanzasResumenes.update(id, { estado: 'error', error: clave ? 'El PDF tiene contraseña: subilo de nuevo poniendo la contraseña (suele ser tu DNI).' : `La PC no pudo leer el PDF: ${error}` }).catch(() => null);
});
