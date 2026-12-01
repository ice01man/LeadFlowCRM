// Convierte la "Planilla de gestión" (Excel modelo de Revoluxia) en datos para el diagnóstico.
// Recibe las hojas ya leídas: Map(nombre → filas[][]) y busca los datos por el texto de cada fila,
// así sigue funcionando aunque el cliente agregue renglones.

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(String(v ?? '').replace(',', '.')) || 0);
const limpio = (t) => String(t ?? '').trim().toLowerCase();

/** Número de serie de fecha de Excel → "AAAA-MM". */
export function mesDeSerie(serie) {
  const ms = Math.round((num(serie) - 25569) * 86400000);
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreMes = (mes) => `${MESES[Number(mes.slice(5)) - 1]} ${mes.slice(0, 4)}`;

function hoja(hojas, nombre) {
  for (const [n, filas] of hojas) if (limpio(n) === limpio(nombre)) return filas;
  return null;
}
/** Valor de la columna B en la fila cuya columna A dice `etiqueta`. */
function valorDe(filas, etiqueta) {
  const f = (filas || []).find((x) => limpio(x?.[0]) === limpio(etiqueta));
  return f ? f[1] : null;
}

/**
 * Devuelve { datos, resumen, avisos } o lanza un Error con un mensaje claro.
 * datos: los campos del diagnóstico que se van a reemplazar.
 */
export function datosDesdePlanilla(hojas) {
  const parametros = hoja(hojas, 'Parámetros');
  const meses = hoja(hojas, 'Meses');
  const resumen = hoja(hojas, 'Resumen');
  if (!parametros || !meses || !resumen) {
    throw new Error('Este Excel no es la planilla de gestión de Revoluxia: faltan las pestañas Parámetros, Resumen o Meses.');
  }
  const avisos = [];

  // Costos fijos: entre el encabezado y "Total costos fijos"
  const iInicio = parametros.findIndex((f) => limpio(f?.[0]) === 'costos fijos del mes');
  const iTotal = parametros.findIndex((f) => limpio(f?.[0]) === 'total costos fijos');
  const costosFijos = (iInicio >= 0 && iTotal > iInicio ? parametros.slice(iInicio + 1, iTotal) : [])
    .filter((f) => f && String(f[0] ?? '').trim() && num(f[1]) > 0)
    .map((f) => ({ concepto: String(f[0]).trim().slice(0, 80), monto: Math.round(num(f[1])) }));
  if (!costosFijos.length) avisos.push('La planilla no tiene costos fijos cargados.');

  const diasMes = Math.round(num(valorDe(parametros, 'Días que abre por mes'))) || 26;
  const gananciaDeseada = Math.round(num(valorDe(parametros, 'Ganancia que quiere por mes')));
  const margen = num(valorDe(parametros, 'Margen que se usa en los cálculos'));
  if (!(margen > 0 && margen < 1)) throw new Error('La planilla no tiene margen: completá costos y precios en la pestaña Precios.');

  // Meses con ventas. El último puede estar incompleto: se proyecta con el promedio diario.
  const filasMes = meses.slice(1).filter((f) => f && num(f[0]) > 0 && num(f[1]) > 0);
  if (!filasMes.length) throw new Error('La pestaña Meses no tiene ventas cargadas.');
  const historial = filasMes.map((f, i) => {
    const mes = mesDeSerie(f[0]);
    let ventas = num(f[1]);
    const dias = num(f[2]);
    if (i === filasMes.length - 1 && dias > 0 && dias < diasMes * 0.9) {
      avisos.push(`El último mes (${nombreMes(mes)}) tiene ${dias} días con ventas: se proyectó a ${diasMes} días.`);
      ventas = (ventas / dias) * diasMes;
    }
    return { mes, ventas: Math.round(ventas) };
  });
  const conTicket = filasMes.filter((f) => num(f[4]) > 0);
  const ticketPromedio = Math.round(num(conTicket.length ? conTicket[conTicket.length - 1][4] : valorDe(resumen, 'Ticket promedio')));
  if (!ticketPromedio) avisos.push('Falta la cantidad de ventas por día: sin eso no hay ticket promedio.');
  const ventasActuales = historial[historial.length - 1].ventas;

  return {
    datos: {
      etapa: 'funcionando',
      costosFijos,
      diasMes,
      gananciaDeseada,
      ticketPromedio,
      costoVariable: { tipo: 'porcentaje', valor: Math.round((1 - margen) * 1000) / 10 },
      ventasActuales,
      historial,
    },
    resumen: {
      costosFijos: costosFijos.reduce((a, c) => a + c.monto, 0),
      margen,
      meses: historial.length,
      ticketPromedio,
      ventasActuales,
    },
    avisos,
  };
}
