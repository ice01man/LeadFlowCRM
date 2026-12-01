// Cálculos del diagnóstico de rentabilidad. Funciones puras, sin dependencias:
// las usa la pantalla (cálculo en vivo durante la entrevista) y el servidor (guarda el resultado).
//
// Conceptos (Investigación Operativa y Financiera):
//   Margen de contribución (MC) = precio de venta − costo variable unitario
//   Punto de equilibrio (Q)     = costos fijos / MC              (en $: costos fijos / MC%)
//   Meta de ganancia            = (costos fijos + ganancia) / MC
//   Margen de seguridad         = (ventas − ventas de equilibrio) / ventas
//   Recargo (markup)            = el comerciante dice "le pongo 60 %": precio = costo × 1,6 → costo = precio / 1,6
//   Negocio nuevo               = ventas esperadas = clientes por día × ticket × días; el plan dice qué ticket
//                                 o cuántos clientes por día necesita para ser rentable
//   Matriz de decisión          = ganancia de cada alternativa en cada estado de la demanda,
//                                 evaluada con los criterios optimista, pesimista, Laplace, Hurwicz, Savage y valor esperado.

const num = (v) => (typeof v === 'number' ? v : Number(String(v ?? '').replace(',', '.'))) || 0;
const suma = (xs) => xs.reduce((a, b) => a + b, 0);

/** Índices de los valores máximos (o mínimos) de una lista. Los empates se informan todos. */
function mejores(valores, { minimo = false } = {}) {
  const objetivo = minimo ? Math.min(...valores) : Math.max(...valores);
  return valores.map((v, i) => (Math.abs(v - objetivo) < 1e-9 ? i : -1)).filter((i) => i >= 0);
}

/** Datos del negocio → equilibrio, meta, situación actual y recupero de la consultoría. */
export function calcularNegocio(d = {}) {
  const errores = [];
  const avisos = [];
  const costosFijos = suma((d.costosFijos || []).map((c) => num(c.monto)));
  const precio = num(d.ticketPromedio);
  const cv = d.costoVariable || {};
  const costoVariable = cv.tipo === 'monto' ? num(cv.valor)
    : cv.tipo === 'recargo' ? precio / (1 + num(cv.valor) / 100)
      : precio * (num(cv.valor) / 100);
  const margen = precio - costoVariable;
  const margenPct = precio > 0 ? margen / precio : 0;
  const dias = Math.max(1, Math.round(num(d.diasMes) || 26));
  const nuevo = d.etapa === 'nuevo';
  const clientesDia = num(d.clientesDia);
  // Negocio nuevo: las ventas se estiman con los clientes por día que espera.
  const ventas = nuevo ? clientesDia * precio * dias : num(d.ventasActuales);
  const ganancia = num(d.gananciaDeseada);

  if (precio <= 0) errores.push('Cargá el ticket promedio (lo que paga un cliente en cada compra).');
  else if (cv.tipo === 'recargo' && num(cv.valor) <= 0) errores.push('Cargá el recargo: cuánto le suma al costo para poner el precio (si compra a $100 y vende a $160, son 60 %).');
  else if (margen <= 0) errores.push('El costo variable es igual o mayor que el precio: cada venta pierde plata y no hay punto de equilibrio.');
  if (costosFijos <= 0) avisos.push('Sin costos fijos cargados el punto de equilibrio es cero.');
  const faltaCostoVariable = precio > 0 && num(cv.valor) <= 0 && cv.tipo !== 'recargo';
  if (faltaCostoVariable) avisos.push('Falta el costo variable: así se calcula como si la mercadería fuera gratis.');

  const r = {
    errores, avisos, costosFijos, precio, costoVariable, margen, margenPct, dias, nuevo, clientesDia,
    faltaCostoVariable, equilibrio: null, meta: null, actual: null, consultoria: null, plan: null,
  };
  if (errores.length) return r;

  const porVentas = (pesos) => ({ pesos, unidades: pesos / precio, pesosDia: pesos / dias, unidadesDia: pesos / precio / dias });
  r.equilibrio = porVentas(costosFijos / margenPct);
  if (ganancia > 0) r.meta = { ganancia, ...porVentas((costosFijos + ganancia) / margenPct) };

  if (ventas > 0) {
    const resultado = ventas * margenPct - costosFijos;
    r.actual = {
      ventas,
      unidades: ventas / precio,
      unidadesDia: ventas / precio / dias,
      resultado,
      margenSeguridad: (ventas - r.equilibrio.pesos) / ventas, // negativo: está por debajo del equilibrio
      faltaEquilibrio: Math.max(0, r.equilibrio.pesos - ventas),
      faltaMeta: r.meta ? Math.max(0, r.meta.pesos - ventas) : null,
      estimadas: nuevo,
    };
  }
  r.plan = planRentable(r, cv, ganancia, clientesDia);

  const honorarios = num(d.consultoria?.honorarios);
  const meses = Math.max(1, Math.round(num(d.consultoria?.meses) || 6));
  if (honorarios > 0) {
    const gananciaMes = honorarios / meses;
    const ventasExtra = gananciaMes / margenPct;
    r.consultoria = {
      honorarios, meses, gananciaMes, ventasExtra,
      ventasExtraPct: ventas > 0 ? ventasExtra / ventas : null,
      operacionesExtraDia: ventasExtra / precio / dias,
    };
  }
  return r;
}

/**
 * Qué tiene que pasar para que el negocio sea rentable:
 *  - con los clientes por día que espera, el ticket mínimo (para no perder y para la meta);
 *  - con el ticket que cobra, los clientes por día mínimos;
 *  - una tabla con varios tickets posibles y los clientes por día que pide cada uno.
 * Si el costo variable es un monto fijo por venta, subir el ticket no lo sube; si es % o recargo, sí.
 */
function planRentable(r, cv, ganancia, clientesDia) {
  const { costosFijos, dias, precio } = r;
  const margenCon = (t) => (cv.tipo === 'monto' ? t - num(cv.valor) : t * r.margenPct);
  const ticketMinimo = (clientes, objetivo) => {
    if (clientes <= 0) return null;
    const porVenta = (costosFijos + objetivo) / (dias * clientes); // margen que tiene que dejar cada venta
    return cv.tipo === 'monto' ? num(cv.valor) + porVenta : porVenta / r.margenPct;
  };
  const clientesMinimos = (t, objetivo) => {
    const m = margenCon(t);
    return m > 0 ? (costosFijos + objetivo) / (m * dias) : null;
  };
  const factores = [0.75, 1, 1.25, 1.5];
  return {
    clientesDia: clientesDia || null,
    ticketEquilibrio: ticketMinimo(clientesDia, 0),
    ticketMeta: ganancia > 0 ? ticketMinimo(clientesDia, ganancia) : null,
    clientesEquilibrio: clientesMinimos(precio, 0),
    clientesMeta: ganancia > 0 ? clientesMinimos(precio, ganancia) : null,
    tabla: factores.map((f) => {
      const ticket = f === 1 ? precio : Math.round((precio * f) / 100) * 100 || precio * f;
      return { ticket, actual: f === 1, clientesEquilibrio: clientesMinimos(ticket, 0), clientesMeta: ganancia > 0 ? clientesMinimos(ticket, ganancia) : null };
    }),
  };
}

/**
 * Matriz de decisión. Cada celda = ganancia mensual de la alternativa en ese estado de la demanda:
 *   ventas base × (1 + variación del estado) × (1 + efecto de la alternativa) × MC% − (costos fijos + costo extra)
 * hurwicz: coeficiente de optimismo (0 a 1).
 */
export function calcularEscenarios(d = {}, negocio = calcularNegocio(d)) {
  const e = d.escenarios || {};
  const estados = (e.estados || []).filter((x) => x && String(x.nombre || '').trim());
  const alternativas = (e.alternativas || []).filter((x) => x && String(x.nombre || '').trim());
  const base = negocio.actual?.ventas || 0;
  const r = { listo: false, motivo: '', estados, alternativas, matriz: [], criterios: null };
  if (negocio.errores.length) { r.motivo = 'Completá primero los datos del negocio.'; return r; }
  if (base <= 0) { r.motivo = d.etapa === 'nuevo' ? 'Cargá los clientes por día que espera: son la base de los escenarios.' : 'Cargá las ventas actuales o esperadas: son la base de los escenarios.'; return r; }
  if (estados.length < 2 || alternativas.length < 2) { r.motivo = 'Hacen falta al menos 2 estados de la demanda y 2 alternativas.'; return r; }

  r.matriz = alternativas.map((a) => estados.map((s) => {
    const ventas = base * (1 + num(s.variacion) / 100) * (1 + num(a.variacionVentas) / 100);
    return ventas * negocio.margenPct - (negocio.costosFijos + num(a.costoFijoExtra));
  }));

  const alfa = Math.min(1, Math.max(0, num(e.hurwicz ?? 0.5)));
  const filas = r.matriz;
  const maxFila = filas.map((f) => Math.max(...f));
  const minFila = filas.map((f) => Math.min(...f));
  const promedio = filas.map((f) => suma(f) / f.length);
  const hurwicz = filas.map((_, i) => alfa * maxFila[i] + (1 - alfa) * minFila[i]);
  const maxColumna = estados.map((_, j) => Math.max(...filas.map((f) => f[j])));
  const arrepentimiento = filas.map((f) => f.map((v, j) => maxColumna[j] - v));
  const maxArrep = arrepentimiento.map((f) => Math.max(...f));

  const criterios = {
    optimista: { valores: maxFila, elegidas: mejores(maxFila) },
    pesimista: { valores: minFila, elegidas: mejores(minFila) },
    laplace: { valores: promedio, elegidas: mejores(promedio) },
    hurwicz: { alfa, valores: hurwicz, elegidas: mejores(hurwicz) },
    savage: { valores: maxArrep, elegidas: mejores(maxArrep, { minimo: true }), arrepentimiento },
  };

  const probs = estados.map((s) => num(s.probabilidad) / 100);
  const sumaProbs = suma(probs);
  if (probs.every((p) => p >= 0) && Math.abs(sumaProbs - 1) < 0.005) {
    const vme = filas.map((f) => suma(f.map((v, j) => v * probs[j])));
    const elegidas = mejores(vme);
    const conInfoPerfecta = suma(maxColumna.map((v, j) => v * probs[j]));
    criterios.valorEsperado = { valores: vme, elegidas, veip: conInfoPerfecta - vme[elegidas[0]] };
  } else {
    criterios.valorEsperado = null;
    r.avisoProbabilidades = sumaProbs > 0 ? `Las probabilidades suman ${Math.round(sumaProbs * 100)} %: tienen que sumar 100 % para calcular el valor esperado.` : 'Sin probabilidades: se usan solo los criterios de incertidumbre.';
  }
  r.criterios = criterios;
  r.listo = true;
  return r;
}

// ---------- Historial de ventas y proyección ----------
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
/** "2026-03" + 2 → "2026-05". */
export function sumarMeses(mes, n) {
  const [a, m] = mes.split('-').map(Number);
  const total = a * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}
const distanciaMeses = (desde, hasta) => {
  const [a1, m1] = desde.split('-').map(Number);
  const [a2, m2] = hasta.split('-').map(Number);
  return (a2 - a1) * 12 + (m2 - m1);
};

/**
 * Tendencia de las ventas con los meses cargados (recta de mínimos cuadrados) y proyección.
 *   pendiente: cuánto suben (o bajan) las ventas por mes, en plata.
 *   r2: qué tanto se ajustan los meses a la recta (1 = perfecto; < 0,5 = suben y bajan mucho).
 *   crecimiento: variación mensual promedio compuesta entre el primer y el último mes.
 *   crecimientoReal: descontando la inflación mensual que se cargue.
 * Los meses que faltan en el medio se respetan: la recta usa la distancia real entre meses.
 */
export function calcularHistorial(d = {}, negocio = calcularNegocio(d), { proyectar = 3 } = {}) {
  const meses = (d.historial || [])
    .filter((h) => h && MES.test(String(h.mes)) && num(h.ventas) > 0)
    .map((h) => ({ mes: h.mes, ventas: num(h.ventas) }))
    .sort((a, b) => a.mes.localeCompare(b.mes));
  const r = { listo: false, motivo: '', meses };
  if (meses.length < 2) { r.motivo = 'Cargá al menos 2 meses de ventas para ver la tendencia.'; return r; }

  const primero = meses[0].mes;
  const t = meses.map((m) => distanciaMeses(primero, m.mes));
  const y = meses.map((m) => m.ventas);
  const n = meses.length;
  const tm = suma(t) / n;
  const ym = suma(y) / n;
  const sxx = suma(t.map((x) => (x - tm) ** 2));
  const pendiente = sxx ? suma(t.map((x, i) => (x - tm) * (y[i] - ym))) / sxx : 0;
  const origen = ym - pendiente * tm;
  const ajuste = (x) => origen + pendiente * x;
  const sst = suma(y.map((v) => (v - ym) ** 2));
  const sse = suma(y.map((v, i) => (v - ajuste(t[i])) ** 2));
  const r2 = sst ? Math.max(0, 1 - sse / sst) : 1;

  const ultimo = meses[n - 1];
  const anterior = meses[n - 2];
  const tUltimo = t[n - 1];
  const crecimiento = tUltimo > 0 ? (ultimo.ventas / meses[0].ventas) ** (1 / tUltimo) - 1 : 0;
  const inflacion = num(d.inflacionMensual) / 100;
  const proyeccion = Array.from({ length: proyectar }, (_, k) => {
    const x = tUltimo + k + 1;
    return { mes: sumarMeses(ultimo.mes, k + 1), ventas: Math.max(0, ajuste(x)) };
  });

  const eq = negocio.equilibrio?.pesos ?? null;
  const meta = negocio.meta?.pesos ?? null;
  // Cuándo cruzaría el equilibrio (o la meta) si sigue la tendencia
  const cruce = (objetivo) => {
    if (!objetivo || ajuste(tUltimo) >= objetivo || pendiente <= 0) return null;
    const x = (objetivo - origen) / pendiente;
    const faltan = Math.ceil(x - tUltimo);
    return faltan > 0 && faltan <= 36 ? { meses: faltan, mes: sumarMeses(ultimo.mes, faltan) } : null;
  };
  // Al revés: si viene bajando, cuándo caería por debajo del equilibrio
  const caida = (() => {
    if (!eq || pendiente >= 0 || ajuste(tUltimo) < eq) return null;
    const faltan = Math.ceil((eq - origen) / pendiente - tUltimo);
    return faltan > 0 && faltan <= 36 ? { meses: faltan, mes: sumarMeses(ultimo.mes, faltan) } : null;
  })();

  Object.assign(r, {
    listo: true,
    promedio: ym,
    maximo: meses.reduce((a, m) => (m.ventas > a.ventas ? m : a)),
    minimo: meses.reduce((a, m) => (m.ventas < a.ventas ? m : a)),
    ultimo,
    variacionUltimo: anterior.ventas ? ultimo.ventas / anterior.ventas - 1 : null,
    pendiente,
    origen,
    r2,
    tendenciaPareja: r2 >= 0.5,
    crecimiento,
    inflacion: inflacion || null,
    crecimientoReal: inflacion ? (1 + crecimiento) / (1 + inflacion) - 1 : null,
    proyeccion,
    ajuste: meses.map((m, i) => ({ mes: m.mes, ventas: ajuste(t[i]) })),
    mesesArribaEquilibrio: eq ? meses.filter((m) => m.ventas >= eq).length : null,
    cruceEquilibrio: cruce(eq),
    cruceMeta: cruce(meta),
    caidaBajoEquilibrio: caida,
  });
  return r;
}

/** Valores sugeridos para arrancar un diagnóstico nuevo. */
export function diagnosticoVacio() {
  return {
    moneda: 'ARS',
    etapa: 'funcionando',
    clientesDia: 0,
    costosFijos: [
      { concepto: 'Alquiler', monto: 0 }, { concepto: 'Sueldos y cargas', monto: 0 },
      { concepto: 'Servicios (luz, gas, internet)', monto: 0 }, { concepto: 'Impuestos y tasas fijas', monto: 0 },
    ],
    ticketPromedio: 0,
    costoVariable: { tipo: 'recargo', valor: 0 },
    ventasActuales: 0,
    diasMes: 26,
    gananciaDeseada: 0,
    historial: [],
    inflacionMensual: 0,
    consultoria: { honorarios: 0, meses: 6 },
    escenarios: {
      hurwicz: 0.5,
      estados: [
        { nombre: 'Demanda baja', variacion: -20, probabilidad: 25 },
        { nombre: 'Demanda normal', variacion: 0, probabilidad: 50 },
        { nombre: 'Demanda alta', variacion: 20, probabilidad: 25 },
      ],
      alternativas: [
        { nombre: 'Seguir igual', variacionVentas: 0, costoFijoExtra: 0 },
        { nombre: 'Aplicar el plan comercial', variacionVentas: 15, costoFijoExtra: 0 },
      ],
    },
  };
}
