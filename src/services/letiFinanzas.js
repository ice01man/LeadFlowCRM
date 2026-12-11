// Leti y las finanzas: anotar gastos e ingresos por chat ("gasté 15 mil en el super", "cobré 200000 de
// la granja") y responder cómo viene el mes. Todo por código: las cuentas no pasan por la IA.
import * as finanzas from './finanzas.js';
import * as resumenes from './finanzasTarjeta.js';
import * as consejos from './finanzasConsejos.js';
import { db } from '../store/index.js';
import * as excel from './finanzasExcel.js';

const plata = (monto, moneda = 'ARS') => new Intl.NumberFormat('es-AR', { style: 'currency', currency: moneda, maximumFractionDigits: 0 }).format(monto || 0);
const sinAcentos = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** "15000", "15.000", "1.500,50", "15,5 mil", "15k", "2 millones" → número. */
export function leerMonto(numero, multiplicador = '') {
  let t = String(numero).trim();
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d+,\d+$/.test(t)) t = t.replace(',', '.');
  else if (/^\d{1,3}(,\d{3})+$/.test(t)) t = t.replace(/,/g, '');
  let n = Number(t);
  if (!Number.isFinite(n)) return null;
  const mult = sinAcentos(multiplicador);
  if (/^(mil|k|lucas?)$/.test(mult)) n *= 1000;
  if (/^(millon|millones|palos?|m)$/.test(mult)) n *= 1e6;
  return Math.round(n * 100) / 100;
}

// Categoría por palabras del concepto (se puede cambiar después en la pantalla de Finanzas).
const REGLAS = [
  ['Tarjetas', /\b(tarjeta|visa|mastercard|master|amex|american\s+express|resumen\s+de\s+la\s+tarjeta)\b/],
  // Familia: lo que se gasta en las nenas (va antes que Comida, Educación u Ocio: "regalo para las nenas" es Familia)
  ['Familia', /\b(cuota\s+alimentaria|alimentos\s+de\s+las\s+nenas|las\s+nenas|nenas|hijas|colegio|escuela|jardin|guarderia|utiles|uniforme|guardapolvo|juguetes?|cumple\s+de\s+las\s+nenas|actividades\s+de\s+las\s+nenas|pediatra)\b/],
  ['Comida', /\b(super|supermercado|almacen|verduleria|carniceria|panaderia|comida|delivery|rappi|pedidosya|restaurant|resto|cafe|chino|mercado)\b/],
  ['Transporte', /\b(nafta|combustible|sube|colectivo|tren|uber|cabify|didi|taxi|remis|peaje|estacionamiento|auto|seguro\s+del\s+auto)\b/],
  ['Servicios', /\b(luz|edenor|edesur|gas|agua|aysa|internet|telecentro|fibertel|celular|telefono|movistar|claro|personal|cable)\b/],
  ['Vivienda', /\b(alquiler|expensas|hipoteca|arreglo|ferreteria|mueble)\b/],
  ['Salud', /\b(farmacia|medico|medica|prepaga|osde|swiss|dentista|remedio|remedios|analisis)\b/],
  ['Educación', /\b(curso|cursos|facultad|esba|cuota\s+de\s+la\s+facu|libro|libros|udemy|coursera|ingles)\b/],
  ['Suscripciones', /\b(netflix|spotify|youtube|disney|hbo|max|prime|chatgpt|claude|icloud|google\s+one|suscripcion)\b/],
  ['Impuestos', /\b(monotributo|afip|arca|arba|abl|impuesto|impuestos|ganancias|iibb)\b/],
  ['Trabajo', /\b(render|dominio|hosting|atlas|software|herramienta|revoluxia|notebook|computadora)\b/],
  ['Ocio', /\b(cine|salida|bar|cerveza|recital|viaje|vacaciones|regalo|juego)\b/],
];
export function categorizar(concepto) {
  const t = sinAcentos(concepto);
  return REGLAS.find(([, re]) => re.test(t))?.[0] || 'Otros';
}

const MONTO = String.raw`\$?\s*(\d[\d.,]*)\s*(mil|k|lucas?|millon(?:es)?|palos?)?\s*(?:de\s+)?(pesos|ars|usd|dolares|u\$s)?`;
const GASTO = new RegExp(String.raw`^(?:gaste|pague|compre|aboné|abone|saque)\s+${MONTO}\s+(?:en|de|por|para)\s+(?:el\s+|la\s+|los\s+|las\s+)?(.+)$`);
const GASTO_AL_REVES = new RegExp(String.raw`^(?:gaste|pague|compre)\s+(?:el\s+|la\s+|los\s+|las\s+)?(.+?)\s+(?:a|por|en)\s+${MONTO}$`);
const INGRESO = new RegExp(String.raw`^(?:cobre|me\s+pagaron|entraron|entro|ingrese|ingresaron|me\s+transfirieron|recibi)\s+${MONTO}\s+(?:de|por|del|de\s+la)\s+(.+)$`);

/** Pedidos de finanzas reconocidos por código. */
export function interpretar(textoOriginal = '') {
  const original = String(textoOriginal).trim().replace(/^(?:(?:let[iyí]|hola|che|buen(?:os|as)?\s+(?:d[ií]as?|tardes|noches)|buenas)[\s,:.!]+)+/i, '').replace(/[¿?¡!.]+$/g, '').replace(/^¿\s*/, '').trim();
  const t = sinAcentos(original);
  if (!t || t.length > 160) return null;
  // "mi sueldo es 1.800.000" (ingreso fijo)
  let x = new RegExp(String.raw`^(?:mi\s+)?(sueldo|salario)(?:\s+(?:neto|de\s+bolsillo))?\s+(?:es|son|quedo\s+en|queda\s+en|ahora\s+es)(?:\s+de)?\s+${MONTO}$`).exec(t)
    || new RegExp(String.raw`^(?:cobro|gano)\s+${MONTO}\s+de\s+(sueldo|salario)(?:\s+por\s+mes|\s+mensuales?)?$`).exec(t);
  if (x) {
    const g = x.slice(1).filter((v) => v !== undefined);
    const [numero, mult] = /^(sueldo|salario)$/.test(g[0]) ? [g[1], /^(mil|k|lucas?|millon(?:es)?|palos?)$/.test(g[2] || '') ? g[2] : ''] : [g[0], /^(mil|k|lucas?|millon(?:es)?|palos?)$/.test(g[1] || '') ? g[1] : ''];
    const monto = leerMonto(numero, mult);
    if (monto > 0) return { tipo: 'sueldo', monto };
  }
  // "me dieron un 2,5% de aumento", "aumento del 3% en el alquiler que cobro", "me aumentaron el sueldo 2.5%"
  x = /^(?:me\s+(?:dieron|pagaron|aplicaron)|tuve|hubo|cobro\s+con)?\s*(?:un\s+|una\s+)?(?:aumento|suba|ajuste)?\s*(?:del?\s+)?(\d+(?:[.,]\d+)?)\s*(?:%|por\s*ciento)\s*(?:de\s+(?:aumento|suba|ajuste))?(?:\s+(?:en|del|de|al)\s+(?:el\s+|la\s+|mi\s+)?(.+?))?(?:\s+desde\s+(\S+))?$/.exec(t);
  const y = /^me\s+(?:aumentaron|subieron|ajustaron)\s+(?:el\s+|la\s+|mi\s+)?(.+?)\s+(?:un\s+|en\s+un\s+|en\s+)?(\d+(?:[.,]\d+)?)\s*(?:%|por\s*ciento)(?:\s+desde\s+(\S+))?$/.exec(t);
  if ((x && /aumento|suba|ajuste/.test(t)) || y) {
    const [pctTxt, que, desde] = y ? [y[2], y[1], y[3]] : [x[1], x[2], x[3]];
    const porcentaje = Number(String(pctTxt).replace(',', '.'));
    if (porcentaje > 0 && porcentaje <= 500) return { tipo: 'aumento', porcentaje, que: (que || '').trim(), desde: desde || '' };
  }
  // Plan de pagos: "plan de pagos con 1.500.000 por mes", "si pago 2 millones por mes, ¿cuándo salgo?"
  const plan = new RegExp(String.raw`^(?:arma(?:me)?\s+(?:un\s+)?)?plan\s+(?:de\s+pagos?|para\s+(?:pagar|salir\s+de|bajar|cancelar)\s+(?:las\s+|mis\s+)?(?:deudas?|tarjetas))(?:\s+(?:con|pagando|de)\s+${MONTO}(?:\s+(?:por|al|cada)\s+mes|\s+mensuales?)?)?$|^(?:si\s+)?(?:pago|puedo\s+pagar|pagando)\s+${MONTO}\s+(?:por|al|cada)\s+mes(?:\s*,?\s*(?:cuando|en\s+cuanto(?:\s+tiempo)?)\s+(?:salgo|termino|cancelo|pago\s+todo)(?:\s+de\s+(?:las\s+)?(?:deudas?|tarjetas))?)?$`).exec(t);
  if (plan) {
    const g = plan.slice(1).filter((x) => x !== undefined);
    const monto = g.length ? leerMonto(g[0], g[1] || '') : null;
    return { tipo: 'recomendaciones', presupuesto: monto && monto > 0 ? monto : null };
  }
  if (/^(?:(?:dame|haceme|quiero|necesito|tenes)\s+)?(?:unas?\s+|algunas?\s+)?(?:recomendaciones?|consejos?|sugerencias?|ideas?)\s+(?:para|con|sobre|de)\s+(?:mejorar\s+|ordenar\s+)?(?:mis\s+|las\s+)?(?:finanzas|tarjetas|deudas?|plata|cuentas|gastos)|^(?:como|que\s+hago\s+para)\s+(?:mejoro|mejorar|ordeno|ordenar|bajo|bajar|reduzco|reducir|salgo\s+de|salir\s+de|pago|pagar)\s+(?:mis\s+|las\s+)?(?:finanzas|deudas?|tarjetas)|^(?:analiza(?:me)?|revisa(?:me)?)\s+(?:mis\s+|las\s+)?(?:tarjetas|resumenes|finanzas|deudas)|^que\s+(?:hago|me\s+recomendas|me\s+aconsejas)\s+con\s+(?:mis\s+|las\s+)?(?:tarjetas|deudas?|finanzas)|^(?:como\s+(?:estoy|vengo|ando)\s+con\s+(?:las\s+|mis\s+)?(?:tarjetas|deudas?))|^ayuda(?:me)?\s+(?:a\s+mejorar\s+|con\s+)?(?:mis\s+|las\s+)?(?:finanzas|tarjetas|deudas?)/.test(t)) return { tipo: 'recomendaciones', presupuesto: null };
  if (/^(?:como|que\s+tal)\s+(?:estan|andan|van|vienen|siguen)\s+(?:mis\s+|las\s+)?(?:finanzas|cuentas|gastos|numeros)(?:\s+(?:este|del)\s+mes|\s+hoy)?$|^(?:como|que\s+tal)\s+(?:ando|estoy|vengo)\s+(?:(?:de|con(?:\s+la)?)\s+)?(?:plata|guita|dinero|finanzas)(?:\s+este\s+mes)?$/.test(t)) return { tipo: 'resumen' };
  if (/^(?:como|que\s+tal)\s+(?:vengo|voy|estoy|vienen?\s+(?:mis\s+)?(?:finanzas|cuentas|gastos))(?:\s+(?:este|el)\s+mes|\s+con\s+(?:la\s+)?plata|\s+de\s+plata|\s+con\s+los\s+gastos)?$|^(?:mis\s+)?finanzas(?:\s+del\s+mes)?$|^resumen\s+(?:de\s+)?(?:mis\s+)?(?:finanzas|gastos|plata|cuentas)(?:\s+del\s+mes)?$|^cuanto\s+(?:gaste|llevo\s+gastado)\s+(?:este\s+mes|en\s+el\s+mes)$/.test(t)) return { tipo: 'resumen' };
  const enQue = /^cuanto\s+(?:gaste|llevo\s+gastado|gastamos)\s+(?:en|de)\s+(.+?)(?:\s+este\s+mes|\s+en\s+el\s+mes)?$/.exec(t);
  if (enQue) return { tipo: 'consulta', que: enQue[1] };
  if (/^(?:cuales|que)\s+son\s+mis\s+(?:gastos\s+)?fijos$|^mis\s+(?:gastos\s+)?fijos$/.test(t)) return { tipo: 'fijos' };
  if (/^(?:como\s+(?:esta|viene)|que\s+tal|cuanto\s+(?:debo|tengo\s+que\s+pagar)\s+(?:de|en))\s+(?:(?:la|mi)\s+)?(?:tarjeta|visa|master(?:card)?|resumen)|^(?:el\s+|mi\s+)?resumen\s+de\s+(?:la\s+)?tarjeta$|^(?:la\s+|mi\s+)?tarjeta$/.test(t)) return { tipo: 'tarjeta' };
  if (/^cuanto\s+necesito\s+(?:ganar|ingresar|facturar|cobrar)(?:\s+por\s+mes|\s+este\s+mes|\s+al\s+mes)?$/.test(t)) return { tipo: 'necesario' };

  const crear = (tipo, numero, mult, mon, concepto) => {
    const monto = leerMonto(numero, mult || '');
    const c = String(concepto || '').trim();
    if (!monto || monto <= 0 || !c) return null;
    const moneda = /usd|dolar|u\$s/.test(sinAcentos(mon || '')) ? 'USD' : 'ARS';
    // El concepto se toma del texto original, para conservar mayúsculas y acentos.
    const i = sinAcentos(original).lastIndexOf(sinAcentos(c));
    const conceptoOriginal = i >= 0 ? original.slice(i, i + c.length) : c;
    return { tipo, monto, moneda, concepto: conceptoOriginal.charAt(0).toUpperCase() + conceptoOriginal.slice(1) };
  };
  let m = GASTO.exec(t);
  if (m) return crear('gasto', m[1], m[2], m[3], m[4]);
  m = GASTO_AL_REVES.exec(t);
  if (m) return crear('gasto', m[2], m[3], m[4], m[1]);
  m = INGRESO.exec(t);
  if (m) return crear('ingreso', m[1], m[2], m[3], m[4]);
  return null;
}

function textoResumen(r) {
  const p = r.monedas.find((x) => x.moneda === 'ARS');
  const lineas = [
    `Así venís en ${nombreMes(r.mes)}:`,
    `- Ingresos: ${plata(p.ingresos)}`,
    `- Gastos fijos: ${plata(p.fijos)}`,
    `- Gastos variables: ${plata(p.variables)}`,
    `- **Resultado: ${plata(p.resultado)}**${p.ahorro !== null ? ` (${p.ahorro >= 0 ? 'ahorrás' : 'te faltan'} ${Math.abs(Math.round(p.ahorro * 100))}% de lo que entró)` : ''}`,
  ];
  if (p.categorias.length) lineas.push(`\nDonde más se fue: ${p.categorias.slice(0, 3).map((c) => `${c.categoria} ${plata(c.monto)}`).join(', ')}.`);
  if (r.necesario.monto > 0) lineas.push(`Para cubrir tus fijos y tus gastos habituales necesitás ingresar al menos ${plata(r.necesario.monto)} por mes.`);
  for (const otra of r.monedas.filter((x) => x.moneda !== 'ARS' && (x.ingresos || x.gastos))) lineas.push(`En ${otra.moneda}: ingresos ${plata(otra.ingresos, otra.moneda)}, gastos ${plata(otra.gastos, otra.moneda)}.`);
  return lineas.join('\n');
}
const nombreMes = (mes) => new Intl.DateTimeFormat('es-AR', { month: 'long', timeZone: 'UTC' }).format(new Date(`${mes}-15T12:00:00Z`));

/** Ejecuta el pedido y devuelve la respuesta de Leti. */
export async function atender(usuario, pedido, c = null) {
  if (pedido.tipo === 'recomendaciones') return consejos.recomendar(usuario, { presupuesto: pedido.presupuesto });
  if (pedido.tipo === 'sueldo') return fijarSueldo(usuario, pedido);
  if (pedido.tipo === 'aumento') return proponerAumento(usuario, pedido, c);
  if (pedido.tipo === 'gasto' || pedido.tipo === 'ingreso') {
    const fijos = await finanzas.listarFijos(usuario);
    const fijo = fijos.find((f) => f.activo !== false && (f.tipo === 'ingreso') === (pedido.tipo === 'ingreso') && sinAcentos(pedido.concepto).includes(sinAcentos(f.concepto)));
    const categoria = pedido.tipo === 'ingreso' ? 'Ingresos' : fijo ? fijo.categoria : categorizar(pedido.concepto);
    const naturaleza = fijo && pedido.tipo === 'gasto' ? 'fijo' : 'variable';
    await finanzas.crearMovimiento(usuario, { tipo: pedido.tipo, monto: pedido.monto, moneda: pedido.moneda, concepto: fijo ? fijo.concepto : pedido.concepto, categoria, naturaleza }, 'leti');
    const r = await finanzas.resumen(usuario);
    const p = r.monedas.find((x) => x.moneda === pedido.moneda) || r.monedas[0];
    return pedido.tipo === 'gasto'
      ? `Anotado: gasto de ${plata(pedido.monto, pedido.moneda)} en ${fijo ? fijo.concepto : pedido.concepto} (${categoria}${fijo ? ', fijo' : ''}). En el mes llevás ${plata(p.gastos, p.moneda)} de gastos.`
      : `Anotado: ingreso de ${plata(pedido.monto, pedido.moneda)} (${fijo ? fijo.concepto : pedido.concepto}). En el mes entraron ${plata(p.ingresos, p.moneda)}.`;
  }
  if (pedido.tipo === 'tarjeta') {
    const u = await resumenes.ultimo(usuario);
    if (!u) return 'Todavía no revisaste ningún resumen de tarjeta. Subí el PDF en Finanzas → Resúmenes de tarjeta.';
    const m = u.montos || {};
    const nombre = [u.marca || 'tarjeta', u.banco].filter(Boolean).join(' ');
    const vence = u.fechas?.vencimiento ? `, vence el ${new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(u.fechas.vencimiento))}` : '';
    const malas = (u.revision || []).filter((x) => x.estado === 'revisar');
    return [`Tu último resumen de ${nombre}: total a pagar ${plata(m.saldoActual)}${u.usd?.saldoActual ? ` y ${plata(u.usd.saldoActual, 'USD')}` : ''}, mínimo ${plata(m.pagoMinimo)}${vence}.`,
      malas.length ? `Hay ${malas.length} cosa${malas.length === 1 ? '' : 's'} para revisar:\n${malas.map((x) => `- ${x.titulo}: ${x.detalle}`).join('\n')}` : 'Las cuentas que pude revisar están bien.'].join('\n');
  }
  const r = await finanzas.resumen(usuario);
  const p = r.monedas.find((x) => x.moneda === 'ARS');
  if (pedido.tipo === 'resumen') return p.ingresos || p.gastos ? textoResumen(r) : 'Todavía no cargaste movimientos este mes. Decime, por ejemplo, "gasté 15000 en el super" o "cobré 200000 de la granja".';
  if (pedido.tipo === 'necesario') return r.necesario.monto ? `Necesitás ingresar al menos ${plata(r.necesario.monto)} por mes: ${plata(r.necesario.fijos)} de fijos y unos ${plata(r.necesario.variablesHabituales)} de gastos variables habituales.` : 'Todavía no tengo tus gastos fijos ni variables para calcularlo. Cargalos en Finanzas.';
  if (pedido.tipo === 'fijos') {
    const activos = r.fijos.filter((f) => finanzas.vigenteEn(f, r.mes));
    const gastos = activos.filter((f) => f.tipo !== 'ingreso');
    const ingresos = activos.filter((f) => f.tipo === 'ingreso');
    const linea = (f) => `- ${f.concepto}: ${plata(finanzas.montoEn(f, r.mes), f.moneda)}`;
    if (!activos.length) return 'No tenés fijos cargados. Agregalos en Finanzas → Ingresos y gastos fijos.';
    return [gastos.length ? `Tus gastos fijos:\n${gastos.map(linea).join('\n')}\nTotal: ${plata(p.fijos)} por mes.` : '',
      ingresos.length ? `Tus ingresos fijos:\n${ingresos.map(linea).join('\n')}` : ''].filter(Boolean).join('\n\n');
  }
  if (pedido.tipo === 'consulta') {
    const q = sinAcentos(pedido.que).replace(/^(?:el|la|los|las)\s+/, '');
    const delMes = r.movimientos.filter((m) => m.tipo === 'gasto' && (sinAcentos(m.concepto).includes(q) || sinAcentos(m.categoria).includes(q)));
    const total = delMes.reduce((a, m) => a + (m.moneda === 'ARS' ? m.monto : 0), 0);
    return delMes.length ? `Este mes llevás ${plata(total)} en ${pedido.que} (${delMes.length} movimiento${delMes.length === 1 ? '' : 's'}).` : `Este mes no tengo gastos de ${pedido.que}.`;
  }
  return '';
}

/** Para preguntas abiertas de plata ("¿me alcanza para…?"): resumen en texto para la IA. */
export const PREGUNTA_ABIERTA = /\b(?:plata|finanzas|gastos?|ahorr\w*|presupuesto|ingresos?|sueldo|me\s+alcanza|deudas?|cuotas?|tarjetas?|resumen(?:es)?)\b/;
export async function contexto(usuario) {
  const r = await finanzas.resumen(usuario);
  const tarjetas = await consejos.contextoTarjetas(usuario);
  return `${textoResumen(r).replace(/\*\*/g, '')}${tarjetas ? `\n${tarjetas}` : ''}`;
}


// ---------- Ingresos fijos y aumentos ----------

const MESES_NOMBRE = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreDelMes = (mes) => MESES_NOMBRE[Number(mes.slice(5, 7)) - 1];
/** "enero", "el mes que viene", "" → 'AAAA-MM' (el próximo enero si ya pasó). */
function mesDesde(texto, ahora = new Date()) {
  const actual = finanzas.mesActual(ahora);
  const t = sinAcentos(texto || '');
  if (!t || /^(?:hoy|ahora|este)$/.test(t)) return actual;
  if (/^(?:el\s+)?(?:mes\s+que\s+viene|proximo)$/.test(t)) return finanzas.sumarMes(actual, 1);
  const i = MESES_NOMBRE.findIndex((m) => t.startsWith(m.slice(0, 3)));
  if (i < 0) return actual;
  let anio = Number(actual.slice(0, 4));
  if (i + 1 < Number(actual.slice(5, 7)) - 1) anio += 1; // "desde enero" en diciembre = el que viene
  return `${anio}-${String(i + 1).padStart(2, '0')}`;
}

async function fijarSueldo(usuario, { monto }) {
  const fijos = await finanzas.listarFijos(usuario);
  const sueldo = fijos.find((f) => f.tipo === 'ingreso' && /sueldo|salario/.test(sinAcentos(f.concepto)));
  const mes = finanzas.mesActual();
  if (sueldo) {
    await finanzas.actualizarFijo(usuario, sueldo._id, { monto, desdeMes: mes });
    return `Listo: ${sueldo.concepto} queda en ${plata(monto)} desde ${nombreDelMes(mes)} (antes ${plata(sueldo.monto)}). Los meses anteriores conservan el monto viejo.`;
  }
  await finanzas.crearFijo(usuario, { tipo: 'ingreso', concepto: 'Sueldo', monto, categoria: 'Ingresos' });
  return `Listo: cargué tu sueldo de ${plata(monto)} como ingreso fijo. Cuenta solo todos los meses; si un mes cobrás otro monto, decime "cobré 1.900.000 del sueldo".`;
}

/** Calcula el aumento y lo deja esperando tu OK en la conversación. */
async function proponerAumento(usuario, { porcentaje, que, desde, desdeMes = '' }, c) {
  const ingresos = (await finanzas.listarFijos(usuario)).filter((f) => f.tipo === 'ingreso' && f.activo !== false);
  if (!ingresos.length) return 'No tengo tu sueldo cargado. Decime "mi sueldo es 1.800.000" (o cargalo en Finanzas → Ingresos y gastos fijos, tipo Ingreso) y después pedime el aumento.';
  const q = sinAcentos(que || '').replace(/^(?:el|la|mi)\s+/, '');
  let f = q ? ingresos.find((x) => sinAcentos(x.concepto).includes(q) || q.includes(sinAcentos(x.concepto))) : null;
  if (!f && !q) f = ingresos.length === 1 ? ingresos[0] : ingresos.find((x) => /sueldo|salario/.test(sinAcentos(x.concepto)));
  if (!f) return `¿En cuál? Tenés estos ingresos fijos: ${ingresos.map((x) => x.concepto).join(', ')}. Decime, por ejemplo, "aumento del ${String(porcentaje).replace('.', ',')}% en ${ingresos[0].concepto}".`;
  const mes = desdeMes || mesDesde(desde);
  const anterior = finanzas.montoEn(f, mes);
  const nuevo = Math.round(anterior * (1 + porcentaje / 100));
  if (c) await db.plataforma.letiConversaciones.update(c._id, { pendienteFinanzas: { tipo: 'aumento', fijoId: String(f._id), concepto: f.concepto, porcentaje, anterior, nuevo, desde: mes, cuando: new Date() } });
  return `Con un ${String(porcentaje).replace('.', ',')} % de aumento, **${f.concepto}** pasa de ${plata(anterior)} a **${plata(nuevo)}** (+${plata(nuevo - anterior)} por mes), desde ${nombreDelMes(mes)}.\n\n¿Lo guardo? Respondé **"sí"**, o corregí el monto si no da exacto: "quedó en 1.850.000".`;
}

/**
 * Respuesta a un aumento que espera tu OK: "sí" lo guarda, "quedó en X" guarda X, "no" lo descarta.
 * Devuelve el texto de Leti, o null si el mensaje no tiene que ver (y el pendiente se descarta).
 */
export async function responderPendiente(usuario, c, contenido) {
  const p = c?.pendienteFinanzas;
  if (!p) return null;
  const limpiar = () => db.plataforma.letiConversaciones.update(c._id, { pendienteFinanzas: null });
  if (Date.now() - new Date(p.cuando) > 30 * 60e3) { await limpiar(); return null; }
  const t = sinAcentos(String(contenido).trim().replace(/^(?:let[iyí][\s,:]+)/i, '')).replace(/[¿?¡!.]+/g, '').trim();
  if (p.tipo === 'excel') return responderExcel(usuario, c, p, t, limpiar);
  const guardar = async (monto) => {
    await finanzas.actualizarFijo(usuario, p.fijoId, { monto, desdeMes: p.desde });
    await limpiar();
    return `Guardado: ${p.concepto} queda en ${plata(monto)} desde ${nombreDelMes(p.desde)}. Los meses anteriores siguen con ${plata(p.anterior)}.`;
  };
  if (/^(?:si|sip|dale|ok|okey|confirmo|confirmado|correcto|perfecto|de\s+una|guardalo|aplicalo|hacelo|esta\s+bien|si\s*,?\s*(?:dale|guardalo|confirmo))$/.test(t)) return guardar(p.nuevo);
  if (/^(?:no|cancela|cancelalo|dejalo|olvidalo|no\s+lo\s+guardes)$/.test(t)) { await limpiar(); return 'Listo, no cambié nada.'; }
  // "no, fue 3%": recalcula y vuelve a preguntar
  const otroPct = /^(?:no\s*,?\s*)?(?:fue\s+(?:un|de)?\s*|era\s+(?:un|de)?\s*|es\s+(?:un|de)?\s*)?(\d+(?:[.,]\d+)?)\s*(?:%|por\s*ciento)$/.exec(t);
  if (otroPct) return proponerAumento(usuario, { porcentaje: Number(otroPct[1].replace(',', '.')), que: p.concepto, desdeMes: p.desde }, c);
  // "quedó en 1.850.000", "no, son 1.845.500", "1.850.000"
  const otroMonto = new RegExp(String.raw`^(?:no\s*,?\s*)?(?:(?:quedo|queda|quedaria|es|son|fue|fueron|cobro|cobre|cobrare|sera)\s+(?:en\s+|de\s+)?)?${MONTO}$`).exec(t);
  if (otroMonto) {
    const monto = leerMonto(otroMonto[1], otroMonto[2] || '');
    if (monto > 0) return guardar(monto);
  }
  await limpiar();
  return null;
}


// ---------- Planilla de Excel por el chat ----------

const nMeses = (n) => `${n} ${n === 1 ? 'mes' : 'meses'}`;
const MESES_LARGO = (mes) => `${MESES_NOMBRE[Number(mes.slice(5, 7)) - 1]} ${mes.slice(0, 4)}`;

/** Texto con lo que leyó de la planilla y las categorías propuestas. */
export function textoPlanilla(p) {
  const actual = finanzas.mesActual();
  const elegidos = p.meses.filter((m) => p.todos || m.mes < actual);
  const suma = (lista, k) => lista.reduce((a, m) => a + m[k].reduce((s, x) => s + x.monto, 0), 0);
  const conceptos = new Map();
  for (const m of p.meses) for (const g of m.gastos) conceptos.set(excel.normalConcepto(g.concepto), g.concepto);
  const porCat = new Map();
  for (const [k, nombre] of conceptos) {
    const cat = p.categorias[k] || excel.categoriaSugerida(nombre);
    porCat.set(cat, [...(porCat.get(cat) || []), nombre]);
  }
  const enCurso = p.meses.filter((m) => m.mes >= actual);
  return [`Es tu planilla de gastos: encontré **${nMeses(p.meses.length)}** (${MESES_LARGO(p.meses[0].mes)} a ${MESES_LARGO(p.meses.at(-1).mes)}).`,
    `Cargaría ${nMeses(elegidos.length)}: entraron ${plata(suma(elegidos, 'ingresos'))} y se gastaron ${plata(suma(elegidos, 'gastos'))}.${!p.todos && enCurso.length ? ` Dejo afuera ${enCurso.map((m) => MESES_LARGO(m.mes)).join(', ')} (el mes en curso lo vas cargando acá).` : ''}`,
    '', 'Las categorías que les pondría:', ...[...porCat].map(([cat, lista]) => `- **${cat}**: ${lista.join(', ')}`),
    '', '¿La cargo en Finanzas? Respondé **"sí"**. También podés decirme "incluí el mes en curso", cambiar una categoría ("Inglés va en Educación") o "no".',
    'Si un mes ya estaba importado, se reemplaza (no se duplica). Un mes importado queda como registro completo: ahí no se suman solos tus fijos.'].join('\n');
}

/** Leti recibió un .xlsx: si es una planilla de finanzas, la deja esperando tu OK. */
export async function ofrecerPlanilla(c, meses) {
  const p = { tipo: 'excel', meses, categorias: {}, todos: false, cuando: new Date() };
  await db.plataforma.letiConversaciones.update(c._id, { pendienteFinanzas: p });
  return textoPlanilla(p);
}

async function responderExcel(usuario, c, p, t, limpiar) {
  const guardar = (cambios) => db.plataforma.letiConversaciones.update(c._id, { pendienteFinanzas: { ...p, ...cambios, cuando: new Date() } });
  if (/^(?:si|sip|dale|ok|okey|confirmo|cargala|importala|subila|hacelo|de\s+una|si\s*,?\s*(?:dale|cargala))$/.test(t)) {
    const actual = finanzas.mesActual();
    const meses = p.meses.filter((m) => p.todos || m.mes < actual);
    const r = await excel.importarMeses(usuario, meses, p.categorias);
    await limpiar();
    return `Listo: cargué ${nMeses(r.meses)} en Finanzas (${r.movimientos} movimientos${r.reemplazados ? `, reemplacé ${r.reemplazados} que ya estaban` : ''}). Los ves en Finanzas pasando de mes con ‹ ›, y ya cuentan para "¿cómo vengo?" y las recomendaciones.`;
  }
  if (/^(?:no|cancela|dejalo|olvidalo|no\s+la\s+cargues)$/.test(t)) { await limpiar(); return 'Listo, no cargué nada.'; }
  if (/^(?:inclui|incluime|carga|cargala\s+con|suma)\s+(?:tambien\s+)?(?:el\s+mes\s+(?:en\s+curso|actual)|todos(?:\s+los\s+meses)?|diciembre|este\s+mes)|^todos(?:\s+los\s+meses)?$/.test(t)) {
    await guardar({ todos: true });
    return textoPlanilla({ ...p, todos: true });
  }
  // "Inglés va en Educación", "ANSES en Préstamos"
  const x = /^(.+?)\s+(?:va|van|ponelo|ponela|ponelos|pasalo|pasala)?\s*(?:en|a)\s+(.+)$/.exec(t);
  if (x) {
    const cat = finanzas.CATEGORIAS.find((k) => sinAcentos(k) === x[2].trim() && k !== 'Ingresos');
    const conceptos = new Map();
    for (const m of p.meses) for (const g of m.gastos) conceptos.set(excel.normalConcepto(g.concepto), g.concepto);
    const quien = [...conceptos.keys()].filter((k) => sinAcentos(k) === x[1].trim() || sinAcentos(k).includes(x[1].trim()));
    if (cat && quien.length) {
      const categorias = { ...p.categorias, ...Object.fromEntries(quien.map((k) => [k, cat])) };
      await guardar({ categorias });
      return textoPlanilla({ ...p, categorias });
    }
    if (!cat && quien.length) return `No tengo la categoría "${x[2]}". Las que hay: ${finanzas.CATEGORIAS.filter((k) => k !== 'Ingresos').join(', ')}.`;
  }
  await limpiar();
  return null;
}
