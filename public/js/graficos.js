// Gráficos de línea del diagnóstico, dibujados en SVG sin librerías.
//  - graficoEquilibrio: ingresos y costos según cuánto vende (el gráfico clásico de punto de equilibrio).
//  - graficoEscenarios: ganancia de cada alternativa según cómo venga la demanda.
// Colores por rol en base.css (.grafico): serie-1 a serie-6, zonas de pérdida y ganancia.
import { el } from './ui.js';

const NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, ...hijos) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) n.setAttribute(k, v);
  for (const h of hijos.flat()) if (h) n.append(h instanceof Node ? h : document.createTextNode(String(h)));
  return n;
}

/** Montos cortos para los ejes: 1.250.000 → "1,3 M"; 85.000 → "85 mil". */
export function compacto(n) {
  const a = Math.abs(n);
  const f = (x, d) => new Intl.NumberFormat('es-AR', { maximumFractionDigits: d }).format(x);
  if (a >= 1e6) return `${n < 0 ? '−' : ''}${f(a / 1e6, a >= 1e7 ? 0 : 1)} M`;
  if (a >= 1e3) return `${n < 0 ? '−' : ''}${f(a / 1e3, 0)} mil`;
  return `${n < 0 ? '−' : ''}${f(a, 0)}`;
}

/** Marcas "lindas" para un eje entre min y max (1, 2, 2,5 o 5 × 10^k). */
function marcas(min, max, cantidad = 4) {
  const rango = max - min || 1;
  const crudo = rango / cantidad;
  const pot = 10 ** Math.floor(Math.log10(crudo));
  const paso = [1, 2, 2.5, 5, 10].map((m) => m * pot).find((p) => p >= crudo);
  const r = [];
  for (let v = Math.ceil(min / paso) * paso; v <= max + 1e-9; v += paso) r.push(Math.round(v * 1e6) / 1e6);
  return r;
}

/** Contenedor común: SVG + tooltip + leyenda + tabla accesible. */
function marco({ titulo, ayuda, ancho, alto, leyenda, tabla }) {
  const lienzo = svg('svg', { viewBox: `0 0 ${ancho} ${alto}`, role: 'img', 'aria-label': titulo, class: 'lienzo' });
  const tip = el('div', { class: 'tip-grafico oculto', role: 'status' });
  const caja = el('figure', { class: 'grafico' },
    el('figcaption', {}, el('strong', {}, titulo), ayuda ? el('span', { class: 'suave chico-texto' }, ayuda) : null),
    el('div', { class: 'zona-lienzo' }, lienzo, tip),
    el('div', { class: 'leyenda-grafico' }, leyenda.map(([nombre, clase, punteada]) =>
      el('span', {}, el('i', { class: `clave ${clase}${punteada ? ' punteada' : ''}` }), nombre))),
    tabla ? el('details', { class: 'tabla-grafico' }, el('summary', {}, 'Ver los números'), tabla) : null);
  return { caja, lienzo, tip };
}

function mostrarTip(tip, lienzo, xSvg, filas, ancho) {
  tip.replaceChildren(...filas.map(([nombre, valor, clase]) =>
    el('div', { class: 'fila-tip' }, clase ? el('i', { class: `clave ${clase}` }) : null, el('strong', {}, valor), el('span', {}, nombre))));
  tip.classList.remove('oculto');
  const escala = lienzo.getBoundingClientRect().width / ancho;
  const x = xSvg * escala;
  const izquierda = x > lienzo.getBoundingClientRect().width / 2;
  tip.style.left = izquierda ? '' : `${x + 12}px`;
  tip.style.right = izquierda ? `${lienzo.getBoundingClientRect().width - x + 12}px` : '';
}

/**
 * Gráfico de punto de equilibrio.
 * r: resultado de calcularNegocio. dinero: formateador de montos.
 */
export function graficoEquilibrio(r, dinero) {
  const W = 420, H = 300, M = { l: 48, r: 8, t: 28, b: 42 };
  const cf = r.costosFijos;
  const cvPct = 1 - r.margenPct;
  const eq = r.equilibrio.pesos;
  const puntos = [eq, r.meta?.pesos, r.actual?.ventas].filter((v) => v > 0);
  const xMax = Math.max((Math.max(...puntos, r.precio * r.dias) || 1) * 1.25, eq * 1.6);
  const ingresos = (v) => v;
  const costos = (v) => cf + v * cvPct;
  const yMax = Math.max(xMax, costos(xMax)) * 1.04;
  const X = (v) => M.l + (v / xMax) * (W - M.l - M.r);
  const Y = (v) => H - M.b - (v / yMax) * (H - M.t - M.b);

  const filasTabla = [['Costos fijos', cf], ['Equilibrio', eq], r.actual ? [r.actual.estimadas ? 'Ventas estimadas' : 'Ventas de hoy', r.actual.ventas] : null, r.meta ? ['Meta', r.meta.pesos] : null].filter(Boolean);
  const tabla = el('table', {}, el('tbody', {}, filasTabla.map(([n, v]) => el('tr', {}, el('td', {}, n), el('td', { class: 'num' }, dinero(v))))));
  const { caja, lienzo, tip } = marco({
    titulo: 'Ingresos y costos según cuánto vende',
    ayuda: 'Donde la línea de ingresos cruza la de costos está el punto de equilibrio.',
    ancho: W, alto: H, tabla,
    leyenda: [['Ingresos', 's1'], ['Costos totales', 's2'], ['Costos fijos', 'neutra', true]],
  });

  // Grilla y ejes
  for (const v of marcas(0, yMax)) {
    lienzo.append(svg('line', { x1: M.l, x2: W - M.r, y1: Y(v), y2: Y(v), class: 'grilla' }),
      svg('text', { x: M.l - 8, y: Y(v) + 4, 'text-anchor': 'end', class: 'eje' }, compacto(v)));
  }
  for (const v of marcas(0, xMax)) {
    lienzo.append(svg('text', { x: X(v), y: H - M.b + 18, 'text-anchor': 'middle', class: 'eje' }, compacto(v)));
  }
  lienzo.append(svg('line', { x1: M.l, x2: W - M.r, y1: Y(0), y2: Y(0), class: 'base' }),
    svg('text', { x: (M.l + W - M.r) / 2, y: H - 6, 'text-anchor': 'middle', class: 'eje titulo-eje' }, 'Ventas por mes'));

  // Zonas: pérdida antes del equilibrio, ganancia después
  const pt = (v, y) => `${X(v)},${Y(y)}`;
  lienzo.append(
    svg('polygon', { points: [pt(0, 0), pt(0, cf), pt(eq, eq)].join(' '), class: 'zona-pierde' }),
    svg('polygon', { points: [pt(eq, eq), pt(xMax, ingresos(xMax)), pt(xMax, costos(xMax))].join(' '), class: 'zona-gana' }));
  if (X(eq) - M.l > 70) {
    // Arriba a la izquierda de la zona roja, debajo de la línea de costos fijos: ahí la zona es más alta.
    lienzo.append(svg('text', { x: M.l + 6, y: Math.min(Y(cf) + 18, Y(0) - 6), class: 'texto-zona pierde' }, 'Pierde'));
  }
  // "Gana" dentro de la cuña verde, solo si entra sin pisar las líneas
  const xg = eq + (xMax - eq) * 0.55;
  if (Y(costos(xg)) - Y(ingresos(xg)) >= 18) {
    lienzo.append(svg('text', { x: X(xg), y: (Y(ingresos(xg)) + Y(costos(xg))) / 2 + 4, class: 'texto-zona gana', 'text-anchor': 'middle' }, 'Gana'));
  }

  // Líneas
  lienzo.append(
    svg('line', { x1: X(0), y1: Y(cf), x2: X(xMax), y2: Y(cf), class: 'linea neutra punteada' }),
    svg('line', { x1: X(0), y1: Y(costos(0)), x2: X(xMax), y2: Y(costos(xMax)), class: 'linea s2' }),
    svg('line', { x1: X(0), y1: Y(0), x2: X(xMax), y2: Y(xMax), class: 'linea s1' }));
  // Rótulos directos al final de cada línea
  lienzo.append(
    svg('text', { x: W - M.r - 2, y: Y(xMax) - 8, 'text-anchor': 'end', class: 'rotulo' }, 'Ingresos'),
    svg('text', { x: W - M.r - 2, y: Y(costos(xMax)) + 16, 'text-anchor': 'end', class: 'rotulo' }, 'Costos totales'),
    svg('text', { x: W - M.r - 2, y: Y(cf) + 15, 'text-anchor': 'end', class: 'rotulo suave' }, 'Costos fijos'));

  // Marcas verticales: hoy (o estimado) y meta
  const vertical = (v, nombre, clase) => {
    if (!(v > 0)) return;
    lienzo.append(svg('line', { x1: X(v), x2: X(v), y1: M.t - 6, y2: H - M.b, class: `vertical ${clase}` }),
      svg('text', { x: X(v), y: M.t - 10, 'text-anchor': 'middle', class: `rotulo-vertical ${clase}` }, nombre));
  };
  vertical(r.actual?.ventas, r.actual?.estimadas ? 'Estimado' : 'Hoy', 'hoy');
  vertical(r.meta?.pesos, 'Meta', 'meta');
  // Punto de equilibrio
  lienzo.append(svg('circle', { cx: X(eq), cy: Y(eq), r: 5.5, class: 'punto-eq' }),
    svg('text', { x: X(eq) + 10, y: Y(eq) + 20, class: 'rotulo fuerte' }, `Equilibrio ${compacto(eq)}`));

  // Interacción: línea que sigue al mouse y lectura de valores
  const guia = svg('line', { y1: M.t, y2: H - M.b, class: 'guia oculto' });
  const tapa = svg('rect', { x: M.l, y: M.t, width: W - M.l - M.r, height: H - M.t - M.b, class: 'captura', tabindex: 0 });
  lienzo.append(guia, tapa);
  const leer = (xSvg) => {
    const v = Math.max(0, Math.min(xMax, ((xSvg - M.l) / (W - M.l - M.r)) * xMax));
    guia.setAttribute('x1', X(v)); guia.setAttribute('x2', X(v)); guia.classList.remove('oculto');
    const resultado = ingresos(v) - costos(v);
    mostrarTip(tip, lienzo, X(v), [
      ['vendiendo por mes', dinero(v)],
      ['ingresos', dinero(ingresos(v)), 's1'],
      ['costos totales', dinero(costos(v)), 's2'],
      [resultado < 0 ? 'pierde por mes' : 'gana por mes', dinero(Math.abs(resultado))],
    ], W);
  };
  tapa.addEventListener('pointermove', (ev) => {
    const b = lienzo.getBoundingClientRect();
    leer(((ev.clientX - b.left) / b.width) * W);
  });
  tapa.addEventListener('focus', () => leer(X(r.actual?.ventas || eq)));
  const esconder = () => { guia.classList.add('oculto'); tip.classList.add('oculto'); };
  tapa.addEventListener('pointerleave', esconder);
  tapa.addEventListener('blur', esconder);
  return caja;
}

/**
 * Ganancia de cada alternativa según la demanda. e: resultado de calcularEscenarios (listo).
 */
export function graficoEscenarios(e, dinero) {
  const W = 760, H = 300, M = { l: 62, r: 170, t: 18, b: 40 };
  const orden = e.estados.map((s, j) => ({ s, j })).sort((a, b) => a.s.variacion - b.s.variacion);
  const valores = e.matriz.flat();
  let yMin = Math.min(0, ...valores);
  let yMax = Math.max(0, ...valores);
  const margen = (yMax - yMin) * 0.08 || 1;
  yMin -= margen; yMax += margen;
  const X = (i) => M.l + (orden.length === 1 ? 0.5 : i / (orden.length - 1)) * (W - M.l - M.r);
  const Y = (v) => H - M.b - ((v - yMin) / (yMax - yMin)) * (H - M.t - M.b);
  const clase = (i) => `s${(i % 6) + 1}`;

  const tabla = el('table', {},
    el('thead', {}, el('tr', {}, el('th', {}, 'Alternativa'), orden.map(({ s }) => el('th', { class: 'num' }, s.nombre)))),
    el('tbody', {}, e.alternativas.map((a, i) => el('tr', {}, el('td', {}, a.nombre), orden.map(({ j }) => el('td', { class: 'num' }, dinero(e.matriz[i][j])))))));
  const { caja, lienzo, tip } = marco({
    titulo: 'Ganancia del mes según cómo venga la demanda',
    ayuda: 'Cada línea es una alternativa. Por debajo de cero, pierde.',
    ancho: W, alto: H, tabla,
    leyenda: e.alternativas.map((a, i) => [a.nombre, clase(i)]),
  });

  for (const v of marcas(yMin, yMax)) {
    lienzo.append(svg('line', { x1: M.l, x2: W - M.r, y1: Y(v), y2: Y(v), class: v === 0 ? 'base' : 'grilla' }),
      svg('text', { x: M.l - 8, y: Y(v) + 4, 'text-anchor': 'end', class: 'eje' }, compacto(v)));
  }
  if (yMin < 0) lienzo.append(svg('rect', { x: M.l, y: Y(0), width: W - M.l - M.r, height: Y(yMin) - Y(0), class: 'zona-pierde suave' }));
  orden.forEach(({ s }, i) => lienzo.append(svg('text', { x: X(i), y: H - M.b + 20, 'text-anchor': 'middle', class: 'eje' }, s.nombre)));

  // Rótulos a la derecha, separados para que no se pisen
  const finales = e.alternativas.map((a, i) => ({ i, y: Y(e.matriz[i][orden[orden.length - 1].j]), nombre: a.nombre }))
    .sort((a, b) => a.y - b.y);
  for (let k = 1; k < finales.length; k += 1) if (finales[k].y - finales[k - 1].y < 15) finales[k].y = finales[k - 1].y + 15;

  e.alternativas.forEach((a, i) => {
    const pts = orden.map(({ j }, k) => `${X(k)},${Y(e.matriz[i][j])}`).join(' ');
    lienzo.append(svg('polyline', { points: pts, class: `linea ${clase(i)}` }),
      ...orden.map(({ j }, k) => svg('circle', { cx: X(k), cy: Y(e.matriz[i][j]), r: 4.5, class: `punto ${clase(i)}` })));
  });
  for (const f of finales) {
    const nombre = f.nombre.length > 26 ? `${f.nombre.slice(0, 25)}…` : f.nombre;
    lienzo.append(svg('text', { x: W - M.r + 10, y: f.y + 4, class: 'rotulo' }, nombre));
  }

  // Interacción: se acerca al escenario más próximo y muestra todas las alternativas
  const guia = svg('line', { y1: M.t, y2: H - M.b, class: 'guia oculto' });
  const tapa = svg('rect', { x: M.l - 20, y: M.t, width: W - M.l - M.r + 40, height: H - M.t - M.b, class: 'captura', tabindex: 0 });
  lienzo.append(guia, tapa);
  const leer = (k) => {
    guia.setAttribute('x1', X(k)); guia.setAttribute('x2', X(k)); guia.classList.remove('oculto');
    const { s, j } = orden[k];
    mostrarTip(tip, lienzo, X(k), [[`${s.nombre} (${s.variacion > 0 ? '+' : ''}${s.variacion} %)`, ''],
      ...e.alternativas.map((a, i) => [a.nombre, dinero(e.matriz[i][j]), clase(i)])], W);
  };
  tapa.addEventListener('pointermove', (ev) => {
    const b = lienzo.getBoundingClientRect();
    const x = ((ev.clientX - b.left) / b.width) * W;
    let mejor = 0;
    orden.forEach((_, k) => { if (Math.abs(X(k) - x) < Math.abs(X(mejor) - x)) mejor = k; });
    leer(mejor);
  });
  tapa.addEventListener('focus', () => leer(Math.floor(orden.length / 2)));
  const esconder = () => { guia.classList.add('oculto'); tip.classList.add('oculto'); };
  tapa.addEventListener('pointerleave', esconder);
  tapa.addEventListener('blur', esconder);
  return caja;
}

const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const MESES_LARGOS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
/** "2026-06" → "jun 26" (corto) o "junio 2026" (largo). */
export function nombreMes(mes, largo = false) {
  const [a, m] = mes.split('-').map(Number);
  return largo ? `${MESES_LARGOS[m - 1]} ${a}` : `${MESES_CORTOS[m - 1]} ${String(a).slice(2)}`;
}
const indiceMes = (mes) => { const [a, m] = mes.split('-').map(Number); return a * 12 + m - 1; };

/**
 * Ventas mes a mes, con la proyección punteada y las líneas de equilibrio y meta.
 * h: resultado de calcularHistorial (listo). r: calcularNegocio (puede tener errores: sin equilibrio).
 */
export function graficoHistorial(h, r, dinero) {
  const W = 620, H = 290, M = { l: 58, r: 84, t: 16, b: 40 };
  const todos = [...h.meses.map((m) => ({ ...m, real: true })), ...h.proyeccion.map((m) => ({ ...m, real: false }))];
  const i0 = indiceMes(todos[0].mes);
  const iMax = indiceMes(todos[todos.length - 1].mes) - i0 || 1;
  const eq = r.equilibrio?.pesos;
  const meta = r.meta?.pesos;
  const yMax = Math.max(...todos.map((m) => m.ventas), eq || 0, meta || 0) * 1.1 || 1;
  const X = (mes) => M.l + ((indiceMes(mes) - i0) / iMax) * (W - M.l - M.r);
  const Y = (v) => H - M.b - (v / yMax) * (H - M.t - M.b);

  const tabla = el('table', {},
    el('thead', {}, el('tr', {}, el('th', {}, 'Mes'), el('th', { class: 'num' }, 'Ventas'), el('th', {}, ''))),
    el('tbody', {}, todos.map((m) => el('tr', {}, el('td', {}, nombreMes(m.mes, true)), el('td', { class: 'num' }, dinero(m.ventas)), el('td', { class: 'suave' }, m.real ? '' : 'proyección')))));
  const leyenda = [['Ventas', 's1'], ['Proyección', 's1', true]];
  if (eq) leyenda.push(['Equilibrio', 'pierde', true]);
  if (meta) leyenda.push(['Meta', 'gana', true]);
  const { caja, lienzo, tip } = marco({
    titulo: 'Ventas mes a mes y hacia dónde van',
    ayuda: 'La parte punteada es la proyección si sigue la tendencia.',
    ancho: W, alto: H, tabla, leyenda,
  });

  for (const v of marcas(0, yMax)) {
    lienzo.append(svg('line', { x1: M.l, x2: W - M.r, y1: Y(v), y2: Y(v), class: v === 0 ? 'base' : 'grilla' }),
      svg('text', { x: M.l - 8, y: Y(v) + 4, 'text-anchor': 'end', class: 'eje' }, compacto(v)));
  }
  if (eq) lienzo.append(svg('rect', { x: M.l, y: Y(eq), width: W - M.l - M.r, height: Y(0) - Y(eq), class: 'zona-pierde suave' }));
  // Rótulos del eje: todos si son pocos, uno cada dos si son muchos
  const salto = todos.length > 12 ? 2 : 1;
  todos.forEach((m, k) => {
    if (k % salto && k !== todos.length - 1) return;
    lienzo.append(svg('text', { x: X(m.mes), y: H - M.b + 18, 'text-anchor': 'middle', class: `eje${m.real ? '' : ' proyectado'}` }, nombreMes(m.mes)));
  });
  // Líneas de referencia
  const referencia = (v, nombre, clase) => {
    if (!v) return;
    lienzo.append(svg('line', { x1: M.l, x2: W - M.r, y1: Y(v), y2: Y(v), class: `referencia ${clase}` }),
      svg('text', { x: W - M.r + 6, y: Y(v) + 4, class: `rotulo-ref ${clase}` }, nombre));
  };
  referencia(eq, 'Equilibrio', 'pierde');
  referencia(meta, 'Meta', 'gana');
  // Ventas reales y proyección
  const real = h.meses.map((m) => `${X(m.mes)},${Y(m.ventas)}`).join(' ');
  const proy = [h.ultimo, ...h.proyeccion].map((m) => `${X(m.mes)},${Y(m.ventas)}`).join(' ');
  lienzo.append(svg('polyline', { points: proy, class: 'linea s1 punteada' }), svg('polyline', { points: real, class: 'linea s1' }),
    ...h.meses.map((m) => svg('circle', { cx: X(m.mes), cy: Y(m.ventas), r: 4.5, class: `punto s1${eq && m.ventas < eq ? ' debajo' : ''}` })),
    ...h.proyeccion.map((m) => svg('circle', { cx: X(m.mes), cy: Y(m.ventas), r: 4, class: 'punto s1 proyectado' })));

  const guia = svg('line', { y1: M.t, y2: H - M.b, class: 'guia oculto' });
  const tapa = svg('rect', { x: M.l - 16, y: M.t, width: W - M.l - M.r + 32, height: H - M.t - M.b, class: 'captura', tabindex: 0 });
  lienzo.append(guia, tapa);
  const leer = (k) => {
    const m = todos[k];
    guia.setAttribute('x1', X(m.mes)); guia.setAttribute('x2', X(m.mes)); guia.classList.remove('oculto');
    const filas = [[m.real ? nombreMes(m.mes, true) : `${nombreMes(m.mes, true)} (proyección)`, ''], ['ventas', dinero(m.ventas), 's1']];
    if (eq) filas.push([m.ventas >= eq ? 'arriba del equilibrio' : 'abajo del equilibrio', dinero(Math.abs(m.ventas - eq))]);
    mostrarTip(tip, lienzo, X(m.mes), filas, W);
  };
  tapa.addEventListener('pointermove', (ev) => {
    const b = lienzo.getBoundingClientRect();
    const x = ((ev.clientX - b.left) / b.width) * W;
    let mejor = 0;
    todos.forEach((m, k) => { if (Math.abs(X(m.mes) - x) < Math.abs(X(todos[mejor].mes) - x)) mejor = k; });
    leer(mejor);
  });
  tapa.addEventListener('focus', () => leer(h.meses.length - 1));
  const esconder = () => { guia.classList.add('oculto'); tip.classList.add('oculto'); };
  tapa.addEventListener('pointerleave', esconder);
  tapa.addEventListener('blur', esconder);
  return caja;
}

/**
 * Finanzas: ingresos y gastos mes a mes (últimos 12) y la proyección de los 3 siguientes,
 * con la línea de "lo que necesitás ingresar" como referencia.
 * f: resumen de /plataforma/finanzas. dinero: formateador de montos.
 */
export function graficoFinanzas(f, dinero) {
  const W = 620, H = 290, M = { l: 58, r: 84, t: 16, b: 40 };
  const primero = f.historial.findIndex((h) => h.conDatos);
  const reales = f.historial.slice(primero < 0 ? f.historial.length - 1 : primero);
  const todos = [...reales.map((m) => ({ ...m, real: true })), ...f.proyeccion.map((m) => ({ ...m, real: false }))];
  const i0 = indiceMes(todos[0].mes);
  const iMax = indiceMes(todos[todos.length - 1].mes) - i0 || 1;
  const necesario = f.necesario?.monto || 0;
  const yMax = Math.max(...todos.map((m) => Math.max(m.ingresos, m.gastos)), necesario) * 1.1 || 1;
  const X = (mes) => M.l + ((indiceMes(mes) - i0) / iMax) * (W - M.l - M.r);
  const Y = (v) => H - M.b - (v / yMax) * (H - M.t - M.b);

  const tabla = el('table', {},
    el('thead', {}, el('tr', {}, el('th', {}, 'Mes'), el('th', { class: 'num' }, 'Ingresos'), el('th', { class: 'num' }, 'Gastos'), el('th', { class: 'num' }, 'Resultado'), el('th', {}, ''))),
    el('tbody', {}, todos.map((m) => el('tr', {}, el('td', {}, nombreMes(m.mes, true)), el('td', { class: 'num' }, dinero(m.ingresos)), el('td', { class: 'num' }, dinero(m.gastos)),
      el('td', { class: 'num' }, dinero(m.ingresos - m.gastos)), el('td', { class: 'suave' }, m.real ? '' : 'proyección')))));
  const leyenda = [['Ingresos', 's1'], ['Gastos', 's2'], ['Proyección', 's1', true]];
  if (necesario) leyenda.push(['Lo que necesitás', 'pierde', true]);
  const { caja, lienzo, tip } = marco({ titulo: 'Ingresos y gastos mes a mes', ayuda: 'Lo punteado es la proyección si sigue la tendencia.', ancho: W, alto: H, tabla, leyenda });

  for (const v of marcas(0, yMax)) {
    lienzo.append(svg('line', { x1: M.l, x2: W - M.r, y1: Y(v), y2: Y(v), class: v === 0 ? 'base' : 'grilla' }),
      svg('text', { x: M.l - 8, y: Y(v) + 4, 'text-anchor': 'end', class: 'eje' }, compacto(v)));
  }
  const salto = todos.length > 9 ? 2 : 1;
  todos.forEach((m, k) => {
    if (k % salto && k !== todos.length - 1) return;
    lienzo.append(svg('text', { x: X(m.mes), y: H - M.b + 18, 'text-anchor': 'middle', class: `eje${m.real ? '' : ' proyectado'}` }, nombreMes(m.mes)));
  });
  if (necesario) {
    lienzo.append(svg('line', { x1: M.l, x2: W - M.r, y1: Y(necesario), y2: Y(necesario), class: 'referencia pierde' }));
  }
  const ultimo = reales[reales.length - 1];
  for (const [clave, clase] of [['ingresos', 's1'], ['gastos', 's2']]) {
    const real = reales.map((m) => `${X(m.mes)},${Y(m[clave])}`).join(' ');
    const proy = [ultimo, ...f.proyeccion].map((m) => `${X(m.mes)},${Y(m[clave])}`).join(' ');
    lienzo.append(svg('polyline', { points: proy, class: `linea ${clase} punteada` }), svg('polyline', { points: real, class: `linea ${clase}` }),
      ...reales.map((m) => svg('circle', { cx: X(m.mes), cy: Y(m[clave]), r: 4.5, class: `punto ${clase}` })),
      ...f.proyeccion.map((m) => svg('circle', { cx: X(m.mes), cy: Y(m[clave]), r: 4, class: `punto ${clase} proyectado` })));
  }
  // Rótulos directos al final de cada línea
  const fin = todos[todos.length - 1];
  lienzo.append(svg('text', { x: X(fin.mes) + 8, y: Y(fin.ingresos) + 4, class: 'rotulo-ref texto' }, 'Ingresos'),
    svg('text', { x: X(fin.mes) + 8, y: Y(fin.gastos) + (Math.abs(Y(fin.gastos) - Y(fin.ingresos)) < 14 ? 16 : 4), class: 'rotulo-ref texto' }, 'Gastos'));

  const guia = svg('line', { y1: M.t, y2: H - M.b, class: 'guia oculto' });
  const tapa = svg('rect', { x: M.l - 16, y: M.t, width: W - M.l - M.r + 32, height: H - M.t - M.b, class: 'captura', tabindex: 0 });
  lienzo.append(guia, tapa);
  const leer = (k) => {
    const m = todos[k];
    guia.setAttribute('x1', X(m.mes)); guia.setAttribute('x2', X(m.mes)); guia.classList.remove('oculto');
    mostrarTip(tip, lienzo, X(m.mes), [
      [m.real ? nombreMes(m.mes, true) : `${nombreMes(m.mes, true)} (proyección)`, ''],
      ['ingresos', dinero(m.ingresos), 's1'], ['gastos', dinero(m.gastos), 's2'],
      [m.ingresos >= m.gastos ? 'te queda' : 'te falta', dinero(Math.abs(m.ingresos - m.gastos))],
    ], W);
  };
  tapa.addEventListener('pointermove', (ev) => {
    const b = lienzo.getBoundingClientRect();
    const x = ((ev.clientX - b.left) / b.width) * W;
    let mejor = 0;
    todos.forEach((m, k) => { if (Math.abs(X(m.mes) - x) < Math.abs(X(todos[mejor].mes) - x)) mejor = k; });
    leer(mejor);
  });
  tapa.addEventListener('focus', () => leer(reales.length - 1));
  const esconder = () => { guia.classList.add('oculto'); tip.classList.add('oculto'); };
  tapa.addEventListener('pointerleave', esconder);
  tapa.addEventListener('blur', esconder);
  return caja;
}
