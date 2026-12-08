// Leti y las finanzas: anotar gastos e ingresos por chat ("gasté 15 mil en el super", "cobré 200000 de
// la granja") y responder cómo viene el mes. Todo por código: las cuentas no pasan por la IA.
import * as finanzas from './finanzas.js';
import * as resumenes from './finanzasTarjeta.js';
import * as consejos from './finanzasConsejos.js';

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
  // Plan de pagos: "plan de pagos con 1.500.000 por mes", "si pago 2 millones por mes, ¿cuándo salgo?"
  const plan = new RegExp(String.raw`^(?:arma(?:me)?\s+(?:un\s+)?)?plan\s+(?:de\s+pagos?|para\s+(?:pagar|salir\s+de|bajar|cancelar)\s+(?:las\s+|mis\s+)?(?:deudas?|tarjetas))(?:\s+(?:con|pagando|de)\s+${MONTO}(?:\s+(?:por|al|cada)\s+mes|\s+mensuales?)?)?$|^(?:si\s+)?(?:pago|puedo\s+pagar|pagando)\s+${MONTO}\s+(?:por|al|cada)\s+mes(?:\s*,?\s*(?:cuando|en\s+cuanto(?:\s+tiempo)?)\s+(?:salgo|termino|cancelo|pago\s+todo)(?:\s+de\s+(?:las\s+)?(?:deudas?|tarjetas))?)?$`).exec(t);
  if (plan) {
    const g = plan.slice(1).filter((x) => x !== undefined);
    const monto = g.length ? leerMonto(g[0], g[1] || '') : null;
    return { tipo: 'recomendaciones', presupuesto: monto && monto > 0 ? monto : null };
  }
  if (/^(?:(?:dame|haceme|quiero|necesito|tenes)\s+)?(?:unas?\s+|algunas?\s+)?(?:recomendaciones?|consejos?|sugerencias?|ideas?)\s+(?:para|con|sobre|de)\s+(?:mejorar\s+|ordenar\s+)?(?:mis\s+|las\s+)?(?:finanzas|tarjetas|deudas?|plata|cuentas|gastos)|^(?:como|que\s+hago\s+para)\s+(?:mejoro|mejorar|ordeno|ordenar|bajo|bajar|reduzco|reducir|salgo\s+de|salir\s+de|pago|pagar)\s+(?:mis\s+|las\s+)?(?:finanzas|deudas?|tarjetas)|^(?:analiza(?:me)?|revisa(?:me)?)\s+(?:mis\s+|las\s+)?(?:tarjetas|resumenes|finanzas|deudas)|^que\s+(?:hago|me\s+recomendas|me\s+aconsejas)\s+con\s+(?:mis\s+|las\s+)?(?:tarjetas|deudas?|finanzas)|^(?:como\s+(?:estoy|vengo|ando)\s+con\s+(?:las\s+|mis\s+)?(?:tarjetas|deudas?))|^ayuda(?:me)?\s+(?:a\s+mejorar\s+|con\s+)?(?:mis\s+|las\s+)?(?:finanzas|tarjetas|deudas?)/.test(t)) return { tipo: 'recomendaciones', presupuesto: null };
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
export async function atender(usuario, pedido) {
  if (pedido.tipo === 'recomendaciones') return consejos.recomendar(usuario, { presupuesto: pedido.presupuesto });
  if (pedido.tipo === 'gasto' || pedido.tipo === 'ingreso') {
    const fijos = await finanzas.listarFijos(usuario);
    const fijo = pedido.tipo === 'gasto' && fijos.find((f) => f.activo !== false && sinAcentos(pedido.concepto).includes(sinAcentos(f.concepto)));
    const categoria = pedido.tipo === 'ingreso' ? 'Ingresos' : fijo ? fijo.categoria : categorizar(pedido.concepto);
    const naturaleza = fijo ? 'fijo' : 'variable';
    await finanzas.crearMovimiento(usuario, { tipo: pedido.tipo, monto: pedido.monto, moneda: pedido.moneda, concepto: fijo ? fijo.concepto : pedido.concepto, categoria, naturaleza }, 'leti');
    const r = await finanzas.resumen(usuario);
    const p = r.monedas.find((x) => x.moneda === pedido.moneda) || r.monedas[0];
    return pedido.tipo === 'gasto'
      ? `Anotado: gasto de ${plata(pedido.monto, pedido.moneda)} en ${fijo ? fijo.concepto : pedido.concepto} (${categoria}${fijo ? ', fijo' : ''}). En el mes llevás ${plata(p.gastos, p.moneda)} de gastos.`
      : `Anotado: ingreso de ${plata(pedido.monto, pedido.moneda)} (${pedido.concepto}). En el mes entraron ${plata(p.ingresos, p.moneda)}.`;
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
    const activos = r.fijos.filter((f) => f.activo !== false);
    return activos.length ? `Tus gastos fijos:\n${activos.map((f) => `- ${f.concepto}: ${plata(f.monto, f.moneda)}`).join('\n')}\nTotal: ${plata(p.fijos)} por mes.` : 'No tenés gastos fijos cargados. Agregalos en Finanzas → Gastos fijos.';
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
