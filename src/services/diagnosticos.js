// Diagnósticos de rentabilidad del consultor (privados, nivel plataforma).
// Los cálculos son los mismos que ve la pantalla: public/js/calculos/rentabilidad.js.
import { db } from '../store/index.js';
import { calcularNegocio, calcularEscenarios, calcularHistorial } from '../../public/js/calculos/rentabilidad.js';
import { textoOpcional, EMAIL } from '../crm/comun.js';
import { badRequest, noEncontrado, texto } from '../utils/errores.js';

const MONEDAS = ['ARS', 'USD'];

function monto(v, campo, { max = 1e13, min = 0 } = {}) {
  if (v === undefined || v === null || v === '') return 0;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n < min || n > max) throw badRequest(`${campo}: tiene que ser un número entre ${min} y ${max}.`);
  return Math.round(n * 100) / 100;
}

function lista(v, campo, { min = 0, max }) {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw badRequest(`${campo}: tiene que ser una lista.`);
  if (v.length < min || v.length > max) throw badRequest(`${campo}: entre ${min} y ${max} elementos.`);
  return v.map((x, i) => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) throw badRequest(`${campo} #${i + 1}: formato inválido.`);
    return x;
  });
}

const nombre = (v, campo) => texto(v, campo, { max: 80 });

/** Ventas de meses anteriores: [{ mes: 'AAAA-MM', ventas }]. Un mes no se repite. */
function historial(v) {
  const filas = lista(v, 'Ventas de meses anteriores', { max: 36 }).map((h, i) => {
    if (typeof h.mes !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(h.mes)) throw badRequest(`El mes #${i + 1} tiene que tener el formato AAAA-MM.`);
    return { mes: h.mes, ventas: monto(h.ventas, `Las ventas de ${h.mes}`) };
  });
  const vistos = new Set();
  for (const f of filas) {
    if (vistos.has(f.mes)) throw badRequest(`El mes ${f.mes} está repetido.`);
    vistos.add(f.mes);
  }
  return filas.sort((a, b) => a.mes.localeCompare(b.mes));
}

/** Deja solo los campos conocidos, con los tipos correctos. */
export function limpiarDatos(d = {}) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw badRequest('Datos del diagnóstico inválidos.');
  const cv = d.costoVariable || {};
  if (cv.tipo !== undefined && !['porcentaje', 'recargo', 'monto'].includes(cv.tipo)) throw badRequest('El costo variable es "porcentaje", "recargo" o "monto".');
  if (d.etapa !== undefined && !['funcionando', 'nuevo'].includes(d.etapa)) throw badRequest('La etapa del negocio es "funcionando" o "nuevo".');
  const tipo = cv.tipo || 'porcentaje';
  const e = d.escenarios || {};
  return {
    etapa: d.etapa || 'funcionando',
    clientesDia: monto(d.clientesDia, 'Los clientes por día', { max: 1e6 }),
    costosFijos: lista(d.costosFijos, 'Costos fijos', { max: 30 })
      .map((c, i) => ({ concepto: nombre(c.concepto, `El concepto del costo fijo #${i + 1}`), monto: monto(c.monto, `Costo fijo "${c.concepto}"`) })),
    ticketPromedio: monto(d.ticketPromedio, 'El ticket promedio'),
    costoVariable: { tipo, valor: monto(cv.valor, 'El costo variable', tipo === 'monto' ? {} : { max: 1000 }) },
    ventasActuales: monto(d.ventasActuales, 'Las ventas actuales'),
    diasMes: monto(d.diasMes ?? 26, 'Los días de venta por mes', { min: 1, max: 31 }),
    gananciaDeseada: monto(d.gananciaDeseada, 'La ganancia deseada'),
    historial: historial(d.historial),
    inflacionMensual: monto(d.inflacionMensual, 'La inflación mensual', { max: 100 }),
    consultoria: {
      honorarios: monto(d.consultoria?.honorarios, 'Los honorarios'),
      meses: monto(d.consultoria?.meses ?? 6, 'Los meses de recupero', { min: 1, max: 60 }),
    },
    escenarios: {
      hurwicz: monto(e.hurwicz ?? 0.5, 'El coeficiente de optimismo', { max: 1 }),
      estados: lista(e.estados, 'Estados de la demanda', { max: 6 }).map((s, i) => ({
        nombre: nombre(s.nombre, `El nombre del estado #${i + 1}`),
        variacion: monto(s.variacion, `La variación de "${s.nombre}"`, { min: -100, max: 1000 }),
        probabilidad: monto(s.probabilidad, `La probabilidad de "${s.nombre}"`, { max: 100 }),
      })),
      alternativas: lista(e.alternativas, 'Alternativas', { max: 6 }).map((a, i) => ({
        nombre: nombre(a.nombre, `El nombre de la alternativa #${i + 1}`),
        variacionVentas: monto(a.variacionVentas, `El efecto en ventas de "${a.nombre}"`, { min: -100, max: 1000 }),
        costoFijoExtra: monto(a.costoFijoExtra, `El costo extra de "${a.nombre}"`),
      })),
    },
  };
}

function limpiarProspecto(p = {}) {
  if (!p || typeof p !== 'object') throw badRequest('Faltan los datos del prospecto.');
  const email = textoOpcional(p.email, 'El email', 120);
  if (email && !EMAIL.test(email)) throw badRequest('El email no es válido.');
  return {
    nombre: texto(p.nombre, 'El nombre del negocio', { max: 120 }),
    contacto: textoOpcional(p.contacto, 'El contacto', 120),
    rubro: textoOpcional(p.rubro, 'El rubro', 30),
    localidad: textoOpcional(p.localidad, 'La localidad', 80),
    telefono: textoOpcional(p.telefono, 'El teléfono', 40),
    email,
  };
}

async function organizacionValida(id) {
  if (id === null || id === '' || id === undefined) return null;
  const org = typeof id === 'string' ? await db.plataforma.organizaciones.get(id) : null;
  if (!org) throw badRequest('La organización elegida no existe.');
  return String(org._id);
}

/** Foto de los resultados que se guarda con el diagnóstico (lo necesario para listados y la IA). */
export function resultados(datos) {
  const n = calcularNegocio(datos);
  const e = calcularEscenarios(datos, n);
  const h = calcularHistorial(datos, n);
  const recomendada = (c) => (c ? c.elegidas.map((i) => e.alternativas[i].nombre) : []);
  return {
    errores: n.errores,
    costosFijos: n.costosFijos,
    margenPct: n.margenPct,
    equilibrioMes: n.equilibrio?.pesos ?? null,
    equilibrioDia: n.equilibrio?.unidadesDia ?? null,
    metaMes: n.meta?.pesos ?? null,
    resultadoActual: n.actual?.resultado ?? null,
    margenSeguridad: n.actual?.margenSeguridad ?? null,
    ventasExtraConsultoria: n.consultoria?.ventasExtra ?? null,
    etapa: datos.etapa,
    tendencia: h.listo ? { meses: h.meses.length, pendiente: h.pendiente, crecimiento: h.crecimiento, crecimientoReal: h.crecimientoReal, r2: h.r2, proximoMes: h.proyeccion[0]?.ventas ?? null } : null,
    ventasEstimadas: n.actual?.estimadas ?? false,
    ticketMinimo: n.plan?.ticketEquilibrio ?? null,
    clientesDiaMinimos: n.plan?.clientesEquilibrio ?? null,
    escenarios: e.listo ? {
      pesimista: recomendada(e.criterios.pesimista),
      laplace: recomendada(e.criterios.laplace),
      savage: recomendada(e.criterios.savage),
      valorEsperado: recomendada(e.criterios.valorEsperado),
    } : null,
  };
}

const resumen = (d) => ({
  _id: d._id, prospecto: d.prospecto, organizacionId: d.organizacionId ? String(d.organizacionId) : null,
  fecha: d.fecha, moneda: d.moneda, resultados: d.resultados, updatedAt: d.updatedAt,
});

export async function listar() {
  const todos = await db.plataforma.diagnosticos.list({}, { sort: { updatedAt: -1 } });
  return todos.map(resumen);
}

export async function obtener(id) {
  const d = await db.plataforma.diagnosticos.get(id);
  if (!d) throw noEncontrado('Diagnóstico no encontrado.');
  return { ...d, organizacionId: d.organizacionId ? String(d.organizacionId) : null };
}

function moneda(v) {
  const m = v ?? 'ARS';
  if (!MONEDAS.includes(m)) throw badRequest('Moneda inválida: ARS o USD.');
  return m;
}

export async function crear(body = {}) {
  const datos = limpiarDatos(body.datos || {});
  return db.plataforma.diagnosticos.create({
    prospecto: limpiarProspecto(body.prospecto),
    organizacionId: await organizacionValida(body.organizacionId),
    fecha: new Date(),
    moneda: moneda(body.moneda),
    datos,
    resultados: resultados(datos),
    notas: textoOpcional(body.notas, 'Las notas', 5000),
  });
}

export async function actualizar(id, body = {}) {
  await obtener(id);
  const patch = {};
  if (body.prospecto !== undefined) patch.prospecto = limpiarProspecto(body.prospecto);
  if (body.organizacionId !== undefined) patch.organizacionId = await organizacionValida(body.organizacionId);
  if (body.moneda !== undefined) patch.moneda = moneda(body.moneda);
  if (body.notas !== undefined) patch.notas = textoOpcional(body.notas, 'Las notas', 5000);
  if (body.datos !== undefined) {
    patch.datos = limpiarDatos(body.datos);
    patch.resultados = resultados(patch.datos);
  }
  if (!Object.keys(patch).length) throw badRequest('No hay cambios para guardar.');
  await db.plataforma.diagnosticos.update(id, patch);
  return obtener(id);
}

export async function borrar(id) {
  await obtener(id);
  await db.plataforma.diagnosticos.remove(id);
  return { ok: true };
}

/** Diagnóstico asociado a cada organización (el más reciente), para "Mis clientes". */
export async function porOrganizacion() {
  const todos = await db.plataforma.diagnosticos.list({ organizacionId: { $ne: null } }, { sort: { updatedAt: -1 } });
  const r = new Map();
  for (const d of todos) if (!r.has(String(d.organizacionId))) r.set(String(d.organizacionId), String(d._id));
  return r;
}
