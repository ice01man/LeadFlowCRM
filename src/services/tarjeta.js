// Resúmenes de tarjeta de crédito: leer los montos del texto del PDF y revisar las cuentas.
// El texto llega de la PC (pdftotext, con el número de tarjeta ya tapado) y no se guarda: solo quedan los montos.
// La revisión es aritmética: cuadre del total, IVA sobre intereses y comisiones, intereses según la tasa
// y punitorios contra el tope de la Ley 25.065 (art. 18: no más de 50% arriba de la tasa compensatoria).

const sinAcentos = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Campos del resumen. Montos en pesos; los que tienen columna en dólares guardan también *USD. */
export const CAMPOS = [
  ['saldoAnterior', 'Saldo anterior'],
  ['pagos', 'Pagos'],
  ['consumos', 'Consumos del período (incluye cuotas)'],
  ['interesesFinanciacion', 'Intereses de financiación'],
  ['interesesPunitorios', 'Intereses punitorios'],
  ['comisiones', 'Comisiones y cargos'],
  ['iva', 'IVA'],
  ['ivaPlanes', 'IVA de planes en cuotas (Plan V y similares)'],
  ['sellos', 'Impuesto de sellos'],
  ['percepciones', 'Percepciones e impuestos sobre consumos en dólares'],
  ['saldoActual', 'Saldo actual (total a pagar)'],
  ['pagoMinimo', 'Pago mínimo'],
];
export const CAMPOS_USD = ['saldoAnterior', 'pagos', 'consumos', 'saldoActual'];
export const TASAS = [['tna', 'TNA compensatoria (%)'], ['tnaPunitoria', 'TNA punitoria (%)'], ['tem', 'TEM (%)']];
export const FECHAS = [['cierreAnterior', 'Cierre anterior'], ['vencimientoAnterior', 'Vencimiento anterior'], ['cierre', 'Cierre actual'], ['vencimiento', 'Vencimiento actual']];

// ---------- Lectura de números y fechas ----------

/** "1.234,56" · "-1.234,56" · "1.234,56-" · "$ 1234,56" → número (en Argentina la coma es decimal). */
export function numeroAR(t) {
  const m = /(-)?\s*\$?\s*(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})(-)?/.exec(String(t));
  if (!m) return null;
  const n = Number(`${m[2].replace(/\./g, '')}.${m[3]}`);
  return m[1] || m[4] ? -n : n;
}
const MONTOS = /-?\s?\$?\s?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}-?/g;
const montosDe = (linea) => (linea.match(MONTOS) || []).map(numeroAR).filter((n) => n !== null);

const MESES = { ENE: 0, FEB: 1, MAR: 2, ABR: 3, MAY: 4, JUN: 5, JUL: 6, AGO: 7, SEP: 8, SET: 8, OCT: 9, NOV: 10, DIC: 11 };
const FECHA = String.raw`(\d{1,2})[\s/.-]+(\d{1,2}|[A-Z]{3})[A-Z]*[\s/.-]+(\d{2,4})`;
/** "27 Nov 25" · "27/11/2025" · "27-NOV-2025" → Date (UTC, mediodía). */
export function fechaAR(t) {
  const m = new RegExp(FECHA).exec(sinAcentos(String(t)).toUpperCase());
  if (!m) return null;
  const dia = Number(m[1]);
  const mes = /^\d+$/.test(m[2]) ? Number(m[2]) - 1 : MESES[m[2]];
  let anio = Number(m[3]);
  if (anio < 100) anio += 2000;
  if (mes === undefined || mes < 0 || mes > 11 || dia < 1 || dia > 31) return null;
  return new Date(Date.UTC(anio, mes, dia, 12));
}

// ---------- Lectura del resumen ----------

// Etiquetas habituales (Visa, Mastercard y Amex de bancos argentinos). Se buscan en mayúsculas y sin acentos.
const REGLAS = [
  ['saldoAnterior', /SALDO\s+ANTERIOR/],
  ['saldoActual', /SALDO\s+ACTUAL|TOTAL\s+A\s+PAGAR|SALDO\s+A\s+PAGAR|SALDO\s+TOTAL/],
  ['pagoMinimo', /PAGO\s+MINIMO/],
  ['pagos', /SU\s+PAGO|PAGO\s+EN\s+(?:PESOS|DOLARES)|^\s*\d{1,2}[\s/.-]\S+[\s/.-]\d{2,4}\s+PAGO\b|\bPAGOS?\s+(?:RECIBIDOS?|REALIZADOS?)/],
  ['consumos', /TOTAL\s+(?:DE\s+)?CONSUMOS?|CONSUMOS?\s+DEL\s+(?:MES|PERIODO)|TOTAL\s+CONSUMOS\s+DE/],
  ['interesesPunitorios', /PUNITORIO/],
  ['interesesFinanciacion', /INTERES(?:ES)?\s+(?:DE\s+)?FINANC|INTERES(?:ES)?\s+COMPENSATORIO|INTERESES\s+POR\s+FINANCIACION/],
  ['percepciones', /PERCEP|RG\s?\.?\s?(?:5617|5272|4815|3819|5463|4240)|DB\.?\s?RG|IIBB|IMP\.?\s+PAIS|IMPUESTO\s+PAIS|GANANCIAS/],
  ['ivaPlanes', /(?:\bIVA\b|I\.V\.A).*\bPLAN\b/],
  ['iva', /\bIVA\b|I\.V\.A/],
  ['sellos', /SELLOS/],
  ['comisiones', /COMISION|MANTENIMIENTO|RENOVACION|CARGO\s+(?:POR|ADMINISTRATIVO)|CARGOS?\s+FIJOS?|SERVICIO\s+DE\s+CUENTA|ADMINISTRACION\s+DE\s+CUENTA/],
];
// Estos se suman (puede haber varias líneas); los demás toman la primera aparición.
const SUMAN = new Set(['pagos', 'interesesFinanciacion', 'interesesPunitorios', 'percepciones', 'iva', 'ivaPlanes', 'sellos', 'comisiones']);
const RE_FECHAS = [
  ['cierreAnterior', /CIERRE\s+ANTERIOR/],
  ['vencimientoAnterior', /(?:VENCIMIENTO|VTO\.?)\s+ANTERIOR/],
  ['cierre', /CIERRE\s+ACTUAL|FECHA\s+DE\s+CIERRE|ESTADO\s+DE\s+CUENTA\s+AL|(?<!PROXIMO\s{0,3})\bCIERRE\b(?!\s+ANTERIOR)(?!\s+PROXIMO)/],
  ['vencimiento', /(?:VENCIMIENTO|VTO\.?)\s+ACTUAL|FECHA\s+DE\s+VENCIMIENTO|(?<!PROXIMO\s{0,3})\bVENCIMIENTO\b(?!\s+ANTERIOR)(?!\s+PROXIMO)/],
];

/** Detecta la marca y el banco por el texto. */
function marcaYBanco(t) {
  const marca = /AMERICAN\s+EXPRESS|\bAMEX\b/.test(t) ? 'American Express' : /MASTER\s?CARD/.test(t) ? 'Mastercard' : /\bVISA\b/.test(t) ? 'Visa' : /CABAL/.test(t) ? 'Cabal' : /NARANJA/.test(t) ? 'Naranja' : '';
  const bancos = [['ICBC', /\bICBC\b/], ['Galicia', /GALICIA/], ['Santander', /SANTANDER/], ['BBVA', /\bBBVA\b|FRANCES/], ['Macro', /\bMACRO\b/], ['Nación', /BANCO\s+(?:DE\s+LA\s+)?NACION/], ['Provincia', /BANCO\s+(?:DE\s+LA\s+)?PROVINCIA|BAPRO/], ['Ciudad', /BANCO\s+CIUDAD/], ['HSBC', /\bHSBC\b/], ['Patagonia', /PATAGONIA/], ['Supervielle', /SUPERVIELLE/], ['Credicoop', /CREDICOOP/], ['Itaú', /\bITAU\b/], ['Comafi', /COMAFI/], ['Hipotecario', /HIPOTECARIO/], ['Brubank', /BRUBANK/]];
  return { marca, banco: bancos.find(([, re]) => re.test(t))?.[0] || '' };
}

const NOMBRES_MES = { ENERO: 1, FEBRERO: 2, MARZO: 3, ABRIL: 4, MAYO: 5, JUNIO: 6, JULIO: 7, AGOSTO: 8, SEPTIEMBRE: 9, SETIEMBRE: 9, OCTUBRE: 10, NOVIEMBRE: 11, DICIEMBRE: 12 };
const MES_ANIO = /\b(ENERO|FEBRERO|MARZO|ABRIL|MAYO|JUNIO|JULIO|AGOSTO|SEPTIEMBRE|SETIEMBRE|OCTUBRE|NOVIEMBRE|DICIEMBRE)\s*[-/]\s*(\d{2,4})\b/g;
/**
 * "Cuotas a vencer": una línea con los meses (Diciembre/26, Enero-27…) y abajo los importes, en el mismo orden.
 * Devuelve [{ mes: '2026-12', monto }] (sin los que dan 0).
 */
function leerCuotasAVencer(lineas) {
  const inicio = lineas.findIndex((l) => /CUOTAS\s+A\s+VENCER/.test(l));
  if (inicio < 0) return [];
  for (let i = inicio; i < Math.min(lineas.length, inicio + 4); i++) {
    const meses = [...lineas[i].matchAll(MES_ANIO)].map((m) => {
      const anio = Number(m[2]) < 100 ? 2000 + Number(m[2]) : Number(m[2]);
      return `${anio}-${String(NOMBRES_MES[m[1]]).padStart(2, '0')}`;
    });
    if (meses.length < 2) continue;
    const fila = lineas.slice(i + 1, i + 3).find((l) => montosDe(l).length >= 2);
    if (!fila) return [];
    const montos = montosDe(fila);
    const cuotas = meses.slice(0, montos.length).map((mes, j) => ({ mes, monto: Math.abs(montos[j]) })).filter((c) => c.monto > 0);
    // "A partir de Junio/27 $1.704.608,60": lo que queda después; se reparte en cuotas iguales a la última
    const despues = lineas.slice(i + 1, i + 5).map((l) => /A\s+PARTIR\s+DE\s+/.test(l) && [...l.matchAll(MES_ANIO)][0] && { m: [...l.matchAll(MES_ANIO)][0], monto: montosDe(l.replace(MES_ANIO, ' ')).at(-1) }).find(Boolean);
    const ultima = cuotas.at(-1);
    if (despues?.monto > 0 && ultima) {
      const n = Math.max(1, Math.min(48, Math.round(despues.monto / ultima.monto)));
      const anio = Number(despues.m[2]) < 100 ? 2000 + Number(despues.m[2]) : Number(despues.m[2]);
      let mes = `${anio}-${String(NOMBRES_MES[despues.m[1]]).padStart(2, '0')}`;
      for (let k = 0; k < n; k++) {
        cuotas.push({ mes, monto: Math.round((despues.monto / n) * 100) / 100 });
        const [a, mm] = mes.split('-').map(Number);
        mes = new Date(Date.UTC(a, mm, 1)).toISOString().slice(0, 7);
      }
    }
    return cuotas;
  }
  return [];
}

/** Lee el texto del resumen y devuelve { marca, banco, montos, usd, tasas, fechas, encontrados }. */
export function leerResumen(texto) {
  const originales = sinAcentos(String(texto)).split(/\r?\n/);
  const lineas = originales.map((l) => l.toUpperCase());
  const montos = {}; const usd = {}; const tasas = {}; const fechas = {}; const encontrados = [];
  for (const [i, linea] of lineas.entries()) {
    if (!linea.trim()) continue;
    // Tasas: "T.N.A. 81,000 %" · "TASA NOMINAL ANUAL ... 81,00" · "TEM 6,66%" · "T.N.A. PUNITORIOS 120,000%"
    for (const m of linea.matchAll(/T\.?\s?N\.?\s?A\.?(?![A-Z])|NOMINAL\s+ANUAL|T\.?\s?E\.?\s?M\.?(?![A-Z])|EFECTIVA\s+MENSUAL/g)) {
      const resto = linea.slice(m.index + m[0].length);
      const n = /(\d{1,3}),(\d{1,4})/.exec(resto);
      if (!n) continue;
      const esMensual = /E\.?\s?M|MENSUAL/.test(m[0]);
      const punitoria = /PUNITORI/.test(resto.slice(0, n.index)) || /PUNITORI[A-Z]*\s*[:.]?\s*$/.test(linea.slice(Math.max(0, m.index - 20), m.index));
      const clave = esMensual ? (punitoria ? null : 'tem') : (punitoria ? 'tnaPunitoria' : 'tna');
      if (clave && tasas[clave] === undefined) tasas[clave] = Number(`${n[1]}.${n[2]}`);
    }
    // Fechas: puede haber dos en la misma línea ("CIERRE ACTUAL 27 NOV 25  VENCIMIENTO ACTUAL 09 DIC 25")
    for (const [clave, re] of RE_FECHAS) {
      if (fechas[clave]) continue;
      const m = re.exec(linea);
      if (!m) continue;
      // La fecha va después de la etiqueta o, si es un encabezado de columnas, en la línea de abajo
      const f = fechaAR(linea.slice(m.index + m[0].length, m.index + m[0].length + 40))
        || (!/\d/.test(linea.slice(m.index, m.index + 40)) && fechaAR((lineas[i + 1] || '').slice(Math.max(0, m.index - 6), m.index + m[0].length + 6)));
      if (f) fechas[clave] = f;
    }
    if (/T\.?\s?N\.?\s?A|T\.?\s?E\.?\s?M|NOMINAL|EFECTIVA|C\.?F\.?T/.test(linea) && !/INTERES/.test(linea)) continue;
    // Texto legal o explicativo ("la comisión por mantenimiento es de $11.495,00"): no son cargos del mes
    const minusculas = (originales[i].match(/[a-z]/g) || []).length;
    if (minusculas >= 20 && /\b(?:es de|la comision|usted|puede|abonando|vigente|siguiente)\b/i.test(originales[i])) continue;
    for (const [clave, re] of REGLAS) {
      if (!re.test(linea)) continue;
      if (clave === 'iva' && /PERCEP/.test(linea)) continue;
      if (clave === 'pagos' && /MINIMO/.test(linea)) continue;
      // Sin fechas, porcentajes ni bases entre paréntesis ("IIBB 2,00%( 480,00)")
      const limpia = linea.replace(new RegExp(`${FECHA}(?![\\d,])`, 'g'), ' ').replace(/\([^)]*\)/g, ' ').replace(/\d+(?:,\d+)?\s?%/g, ' ');
      let valores = montosDe(limpia).filter((n) => Math.abs(n) < 1e10); // sin números de referencia largos
      if (!valores.length) break;
      // Impuestos con la base al lado ("DB IVA $ 21%  26.524,13  5.570,07  0,00"): el primero es la base
      if (valores.length >= 3 && ['iva', 'ivaPlanes', 'percepciones', 'sellos'].includes(clave)) valores = valores.slice(1);
      // Dos columnas en pesos con el mismo importe (detalle y total), sin dólares en la línea
      if (valores.length === 2 && Math.abs(valores[0]) === Math.abs(valores[1]) && !/U\$S|USD|DOLAR/.test(linea)) valores = [valores[0]];
      const conDolares = /U\$S|USD|DOLAR/.test(linea);
      let pesos = valores[0];
      let dolares = valores.length > 1 ? valores[1] : null;
      if (conDolares && valores.length === 1 && !/PESOS|(?:^|[^U])\$\s*[\d.]+,\d{2}/.test(limpia)) { dolares = valores[0]; pesos = null; }
      if (clave === 'pagos') { pesos = pesos !== null ? Math.abs(pesos) : null; dolares = dolares !== null ? Math.abs(dolares) : null; }
      if (SUMAN.has(clave)) {
        if (pesos !== null) montos[clave] = (montos[clave] || 0) + pesos;
        if (dolares !== null && CAMPOS_USD.includes(clave)) usd[clave] = (usd[clave] || 0) + dolares;
      } else if (montos[clave] === undefined && usd[clave] === undefined) {
        if (pesos !== null) montos[clave] = pesos;
        if (dolares !== null && CAMPOS_USD.includes(clave)) usd[clave] = dolares;
      }
      encontrados.push(clave);
      break;
    }
  }
  for (const k of Object.keys(montos)) montos[k] = Math.round(montos[k] * 100) / 100;
  const cuotasAVencer = leerCuotasAVencer(lineas);
  for (const k of Object.keys(usd)) usd[k] = Math.round(usd[k] * 100) / 100;
  return { ...marcaYBanco(lineas.join('\n')), montos, usd, tasas, fechas, cuotasAVencer, encontrados: [...new Set(encontrados)] };
}

// ---------- Revisión ----------

const plata = (n, moneda = 'ARS') => new Intl.NumberFormat('es-AR', { style: 'currency', currency: moneda, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n || 0);
const pct = (n) => `${new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 }).format(n)}%`;
const dias = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);

/**
 * Revisa las cuentas del resumen. Cada punto: { clave, titulo, estado: ok | revisar | sin_datos, detalle }.
 * Los márgenes de tolerancia absorben redondeos y diferencias de criterio del banco (días, fechas de pago).
 */
export function revisar({ montos = {}, tasas = {}, fechas = {} }) {
  const v = (k) => Number(montos[k]) || 0;
  const hay = (k) => montos[k] !== undefined && montos[k] !== null && montos[k] !== '';
  const r = [];

  // 1. Que el total cierre
  if (hay('saldoAnterior') && hay('saldoActual') && hay('consumos')) {
    const calculado = v('saldoAnterior') - Math.abs(v('pagos')) + v('consumos') + v('interesesFinanciacion') + v('interesesPunitorios') + v('comisiones') + v('iva') + v('ivaPlanes') + v('sellos') + v('percepciones');
    const dif = v('saldoActual') - calculado;
    const ok = Math.abs(dif) <= Math.max(10, v('saldoActual') * 0.0005);
    r.push({ clave: 'cuadre', titulo: 'El total a pagar cierra', estado: ok ? 'ok' : 'revisar',
      detalle: `Saldo anterior ${plata(v('saldoAnterior'))} − pagos ${plata(Math.abs(v('pagos')))} + consumos ${plata(v('consumos'))} + intereses, cargos e impuestos ${plata(calculado - v('saldoAnterior') + Math.abs(v('pagos')) - v('consumos'))} = ${plata(calculado)}. El resumen dice ${plata(v('saldoActual'))}${ok ? '.' : ` (diferencia de ${plata(dif)}). Puede ser una bonificación, un ajuste o un concepto que no se leyó: revisá el detalle del resumen.`}` });
  } else r.push({ clave: 'cuadre', titulo: 'El total a pagar cierra', estado: 'sin_datos', detalle: 'Faltan el saldo anterior, los consumos o el saldo actual.' });

  // 2. IVA = 21% de intereses y comisiones
  const baseIva = v('interesesFinanciacion') + v('interesesPunitorios') + v('comisiones');
  if (hay('iva') || baseIva > 0) {
    const esperado = baseIva * 0.21;
    const ok = Math.abs(v('iva') - esperado) <= Math.max(2, esperado * 0.02);
    r.push({ clave: 'iva', titulo: 'IVA (21% de intereses y comisiones)', estado: ok ? 'ok' : 'revisar',
      detalle: `21% de ${plata(baseIva)} = ${plata(esperado)}. Te cobraron ${plata(v('iva'))}${ok ? '.' : `: hay ${plata(v('iva') - esperado)} de diferencia. Fijate si hay otro cargo con IVA (seguro, renovación) o si el IVA se aplicó sobre algo que no corresponde.`}` });
  }

  // 3. Intereses de financiación según la tasa: saldo financiado × TNA / 365 × días
  const financiado = v('saldoAnterior') - Math.abs(v('pagos'));
  if (v('interesesFinanciacion') > 0 && financiado <= 1) {
    r.push({ clave: 'intereses', titulo: 'Intereses de financiación', estado: 'revisar',
      detalle: `Pagaste el total del resumen anterior y te cobraron ${plata(v('interesesFinanciacion'))} de intereses. Puede ser por un adelanto en efectivo o un pago acreditado después del vencimiento; si no es ninguno de los dos, reclamalo.` });
  } else if (v('interesesFinanciacion') > 0 && tasas.tna && fechas.vencimientoAnterior && fechas.cierre) {
    // Unos bancos cobran del vencimiento anterior al cierre; otros, hasta el vencimiento actual (adelantado)
    const periodos = [[dias(fechas.vencimientoAnterior, fechas.cierre), 'del vencimiento anterior al cierre']];
    if (fechas.vencimiento) periodos.push([dias(fechas.vencimientoAnterior, fechas.vencimiento), 'del vencimiento anterior al actual']);
    const [d, desde] = periodos.filter(([n]) => n > 0).sort((a, b) => Math.abs(financiado * (tasas.tna / 36500) * a[0] - v('interesesFinanciacion')) - Math.abs(financiado * (tasas.tna / 36500) * b[0] - v('interesesFinanciacion')))[0] || periodos[0];
    const esperado = financiado * (tasas.tna / 100 / 365) * d;
    const ok = d > 0 && Math.abs(v('interesesFinanciacion') - esperado) <= esperado * 0.15 + 5;
    r.push({ clave: 'intereses', titulo: 'Intereses de financiación', estado: ok ? 'ok' : 'revisar',
      detalle: `Saldo financiado ${plata(financiado)} × TNA ${pct(tasas.tna)} ÷ 365 × ${d} días (${desde}) ≈ ${plata(esperado)}. Te cobraron ${plata(v('interesesFinanciacion'))}${ok ? '.' : '. La diferencia es grande: puede haber adelantos, cuotas con interés o un pago que se acreditó tarde. Pedile al banco el detalle del cálculo.'}` });
  } else if (v('interesesFinanciacion') > 0) {
    r.push({ clave: 'intereses', titulo: 'Intereses de financiación', estado: 'sin_datos', detalle: 'Para calcularlos faltan la TNA, el vencimiento anterior o el cierre actual.' });
  } else if (financiado > 1) {
    r.push({ clave: 'intereses', titulo: 'Intereses de financiación', estado: 'sin_datos', detalle: `Quedaron ${plata(financiado)} sin pagar y no se leyeron intereses. Fijate en el resumen si figuran con otro nombre.` });
  }

  // 4. Punitorios: tope de la Ley 25.065
  if (v('interesesPunitorios') > 0 || (tasas.tnaPunitoria && tasas.tna)) {
    if (tasas.tnaPunitoria && tasas.tna) {
      const tope = tasas.tna * 1.5;
      const ok = tasas.tnaPunitoria <= tope + 0.01;
      r.push({ clave: 'punitorios', titulo: 'Tasa punitoria dentro del tope legal', estado: ok ? 'ok' : 'revisar',
        detalle: `La Ley 25.065 (art. 18) no permite que la tasa punitoria supere en más de 50% a la compensatoria: tope ${pct(tope)}. El resumen dice ${pct(tasas.tnaPunitoria)}${ok ? '.' : '. Está por encima del tope: corresponde reclamar.'}${v('interesesPunitorios') > 0 ? ` Te cobraron ${plata(v('interesesPunitorios'))} de punitorios: se cobran cuando el pago llega después del vencimiento o es menor al mínimo.` : ''}` });
    } else {
      r.push({ clave: 'punitorios', titulo: 'Intereses punitorios', estado: 'revisar',
        detalle: `Te cobraron ${plata(v('interesesPunitorios'))} de punitorios: se cobran por pagar después del vencimiento o menos que el mínimo. Si pagaste a tiempo, reclamalos. Cargá la TNA punitoria para revisar el tope legal.` });
    }
  }

  // 5. Informativo: cuánto se fue en costos de la tarjeta
  const costos = v('interesesFinanciacion') + v('interesesPunitorios') + v('comisiones') + v('iva') + v('ivaPlanes') + v('sellos') + v('percepciones');
  if (costos > 0) {
    const sobre = v('saldoActual') > 0 ? ` (${pct((costos / v('saldoActual')) * 100)} del total a pagar)` : '';
    r.push({ clave: 'costos', titulo: 'Lo que te costó la tarjeta este mes', estado: 'info',
      detalle: `${plata(costos)}${sobre}: ${[['intereses', v('interesesFinanciacion') + v('interesesPunitorios')], ['comisiones', v('comisiones')], ['IVA', v('iva') + v('ivaPlanes')], ['sellos', v('sellos')], ['percepciones', v('percepciones')]].filter(([, n]) => n > 0).map(([q, n]) => `${q} ${plata(n)}`).join(', ')}.` });
  }
  if (v('comisiones') > 0) {
    r.push({ clave: 'comisiones', titulo: 'Comisiones', estado: 'info',
      detalle: `Pagaste ${plata(v('comisiones'))} de comisiones o cargos (mantenimiento, renovación). Muchos bancos las bonifican si lo pedís o si tenés un paquete.` });
  }
  return r;
}

/** Costos de la tarjeta (intereses, comisiones e impuestos) para cargar en Finanzas. */
export const costosDe = (montos = {}) => ['interesesFinanciacion', 'interesesPunitorios', 'comisiones', 'iva', 'ivaPlanes', 'sellos', 'percepciones']
  .reduce((a, k) => a + (Number(montos[k]) || 0), 0);
