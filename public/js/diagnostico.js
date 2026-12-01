// Diagnóstico de rentabilidad: se completa con el prospecto en la entrevista y los números se recalculan al escribir.
// Privado del consultor. Los cálculos están en ./calculos/rentabilidad.js (los mismos que usa el servidor).
import { el, irA, poner, vaciar, sesion, barra, aviso, conBoton, parametro, fecha } from './ui.js';
import { api } from './api.js';
import { calcularNegocio, calcularEscenarios, calcularHistorial, diagnosticoVacio, sumarMeses } from './calculos/rentabilidad.js';
import { graficoEquilibrio, graficoEscenarios, graficoHistorial, nombreMes } from './graficos.js';

const s = await sesion();
if (!s.esSuperadmin) await irA('/inicio');
barra(s, '/diagnosticos');

const app = vaciar(document.getElementById('app'));
let id = parametro('id');
const [verticales, orgs] = await Promise.all([api('GET', '/verticales'), api('GET', '/organizaciones')]);
const doc = id
  ? await api('GET', `/plataforma/diagnosticos/${id}`).catch(() => irA('/diagnosticos'))
  : { prospecto: { nombre: '', contacto: '', rubro: '', localidad: '', telefono: '', email: '' }, moneda: 'ARS', organizacionId: null, notas: '', fecha: new Date() };
const base = diagnosticoVacio();
const d = { ...base, ...(doc.datos || {}), historial: [...(doc.datos?.historial || [])], consultoria: { ...base.consultoria, ...(doc.datos?.consultoria || {}) }, escenarios: { ...base.escenarios, ...(doc.datos?.escenarios || {}) } };
let sinGuardar = false;

// ---------- Números en formato argentino ----------
/** "1.500.000", "1500000", "1.500.000,50" o "$ 1500" → número. */
function leerNumero(t) {
  let x = String(t ?? '').replace(/[^\d,.-]/g, '');
  if (x.includes(',')) x = x.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(x)) x = x.replace(/\./g, '');
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
}
const mostrar = (n) => (n ? new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 }).format(n) : '');
const dinero = (n) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: doc.moneda, maximumFractionDigits: 0 }).format(Math.round(n || 0));
const cant = (n, dec = 0) => new Intl.NumberFormat('es-AR', { maximumFractionDigits: dec }).format(n || 0);
const pct = (x) => `${new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 }).format((x || 0) * 100)} %`;

function inputMonto(id, valor, alCambiar, attrs = {}) {
  const i = el('input', { id, inputmode: 'decimal', autocomplete: 'off', value: mostrar(valor), class: 'monto', ...attrs });
  i.addEventListener('input', () => { alCambiar(leerNumero(i.value)); cambio(); });
  i.addEventListener('blur', () => { i.value = mostrar(leerNumero(i.value)); });
  return i;
}
function inputNumero(id, valor, alCambiar, attrs = {}) {
  const i = el('input', { id, type: 'number', inputmode: 'decimal', value: valor ?? '', ...attrs });
  i.addEventListener('input', () => { alCambiar(i.value === '' ? 0 : Number(i.value)); cambio(); });
  return i;
}
function inputTexto(id, valor, alCambiar, attrs = {}) {
  const i = el('input', { id, value: valor ?? '', ...attrs });
  i.addEventListener('input', () => { alCambiar(i.value); cambio(false); });
  return i;
}
const campo = (etiqueta, input, ayuda) => el('div', { class: 'campo' }, el('label', { for: input.id }, etiqueta), input, ayuda ? el('div', { class: 'suave chico-texto' }, ayuda) : null);

// ---------- Recalcular ----------
let pendiente = false;
function cambio(recalcular = true) {
  sinGuardar = true;
  estadoGuardado.textContent = 'Cambios sin guardar';
  titulo.textContent = doc.prospecto.nombre || 'Nuevo diagnóstico';
  if (!recalcular || pendiente) return;
  pendiente = true;
  requestAnimationFrame(() => { pendiente = false; dibujarResultados(); dibujarHistorial(); dibujarEscenarios(); });
}
window.addEventListener('beforeunload', (ev) => { if (sinGuardar) { ev.preventDefault(); ev.returnValue = ''; } });

// ---------- Encabezado ----------
const titulo = el('h1', {}, doc.prospecto.nombre || 'Nuevo diagnóstico');
const estadoGuardado = el('span', { class: 'suave chico-texto no-imprimir' }, id ? `Guardado · ${fecha(doc.updatedAt || doc.fecha)}` : 'Sin guardar');
const botonGuardar = el('button', { type: 'button' }, 'Guardar diagnóstico');
botonGuardar.addEventListener('click', () => guardar());
const botonImprimir = el('button', { type: 'button', class: 'secundario', onclick: () => window.print() }, 'Imprimir o PDF');
const zonaCliente = el('div', { class: 'zona-cliente' });

async function guardar() {
  if (!doc.prospecto.nombre.trim()) { aviso('Poné el nombre del negocio antes de guardar.', 'error'); document.getElementById('p-nombre').focus(); return false; }
  let ok = false;
  await conBoton(botonGuardar, async () => {
    const cuerpo = { prospecto: doc.prospecto, moneda: doc.moneda, notas: doc.notas, organizacionId: doc.organizacionId || null, datos: d };
    const r = id ? await api('PUT', `/plataforma/diagnosticos/${id}`, cuerpo) : await api('POST', '/plataforma/diagnosticos', cuerpo);
    if (!id) { id = r._id; history.replaceState(null, '', `/diagnostico?id=${id}`); }
    doc.updatedAt = r.updatedAt;
    sinGuardar = false;
    estadoGuardado.textContent = `Guardado · ${fecha(r.updatedAt)}`;
    aviso('Diagnóstico guardado.');
    dibujarCliente();
    ok = true;
  });
  return ok;
}

function dibujarCliente() {
  const sel = el('select', { id: 'd-org', 'aria-label': 'Cliente asociado' },
    el('option', { value: '' }, 'Sin cliente asociado'), orgs.map((o) => el('option', { value: o._id }, o.nombre)));
  sel.value = doc.organizacionId || '';
  sel.addEventListener('change', () => { doc.organizacionId = sel.value || null; cambio(false); });
  const crear = el('button', { type: 'button', class: 'secundario chico' }, 'Crear cliente con estos datos');
  crear.addEventListener('click', async () => {
    if (sinGuardar || !id) { if (!(await guardar())) return; }
    location.href = `/plataforma?diagnostico=${id}`;
  });
  poner(vaciar(zonaCliente), sel, doc.organizacionId ? null : crear);
}
dibujarCliente();

// ---------- Formulario ----------
function seccionProspecto() {
  const p = doc.prospecto;
  const rubro = el('select', { id: 'p-rubro' }, el('option', { value: '' }, 'Elegí el rubro…'), verticales.map((v) => el('option', { value: v.codigo }, v.nombre)));
  rubro.value = p.rubro || '';
  rubro.addEventListener('change', () => { p.rubro = rubro.value; cambio(false); });
  const mon = el('select', { id: 'd-moneda' }, el('option', { value: 'ARS' }, 'Pesos (ARS)'), el('option', { value: 'USD' }, 'Dólares (USD)'));
  mon.value = doc.moneda;
  mon.addEventListener('change', () => { doc.moneda = mon.value; cambio(); });
  return el('section', { class: 'seccion' }, el('h2', {}, 'El negocio'),
    el('div', { class: 'campos' },
      campo('Nombre del negocio', inputTexto('p-nombre', p.nombre, (v) => { p.nombre = v; }, { maxlength: 120, required: true })),
      campo('Persona de contacto', inputTexto('p-contacto', p.contacto, (v) => { p.contacto = v; }, { maxlength: 120 })),
      campo('Rubro', rubro),
      campo('Localidad', inputTexto('p-localidad', p.localidad, (v) => { p.localidad = v; }, { maxlength: 80 })),
      campo('Teléfono', inputTexto('p-telefono', p.telefono, (v) => { p.telefono = v; }, { maxlength: 40, inputmode: 'tel' })),
      campo('Email', inputTexto('p-email', p.email, (v) => { p.email = v; }, { maxlength: 120, type: 'email' })),
      campo('Moneda de los números', mon)));
}

function seccionCostos() {
  const cuerpo = el('tbody');
  const total = el('strong');
  const dibujar = () => {
    poner(vaciar(cuerpo), d.costosFijos.map((c, i) => el('tr', {},
      el('td', {}, inputTexto(`cf-c-${i}`, c.concepto, (v) => { c.concepto = v; }, { 'aria-label': 'Concepto', maxlength: 80 })),
      el('td', { class: 'num' }, inputMonto(`cf-m-${i}`, c.monto, (v) => { c.monto = v; actualizarTotal(); }, { 'aria-label': `Monto de ${c.concepto || 'costo fijo'}` })),
      el('td', { class: 'num' }, el('button', { type: 'button', class: 'icono', 'aria-label': `Quitar ${c.concepto}`, onclick: () => { d.costosFijos.splice(i, 1); dibujar(); cambio(); } }, 'Quitar')))));
    actualizarTotal();
  };
  const actualizarTotal = () => { total.textContent = dinero(d.costosFijos.reduce((a, c) => a + (Number(c.monto) || 0), 0)); };
  dibujar();
  return el('section', { class: 'seccion' }, el('h2', {}, 'Costos fijos del mes'),
    el('p', { class: 'sub' }, 'Lo que paga todos los meses venda o no venda: alquiler, sueldos, servicios, contador, cuotas fijas.'),
    el('div', { class: 'tabla-scroll' }, el('table', { class: 'tabla-costos' }, el('thead', {}, el('tr', {}, el('th', {}, 'Concepto'), el('th', { class: 'num' }, 'Monto por mes'), el('th', {}, ''))), cuerpo,
      el('tfoot', {}, el('tr', {}, el('td', {}, 'Total'), el('td', { class: 'num' }, total), el('td', {}))))),
    el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'secundario chico', onclick: () => {
      if (d.costosFijos.length >= 30) return;
      d.costosFijos.push({ concepto: '', monto: 0 }); dibujar(); document.getElementById(`cf-c-${d.costosFijos.length - 1}`).focus();
    } }, 'Agregar costo')));
}

const AYUDA_CV = {
  recargo: 'Lo que le suma al costo para poner el precio. Si compra a $100 y vende a $160, son 60 %.',
  porcentaje: 'Qué parte del precio es el costo de la mercadería o el insumo.',
  monto: 'Lo que le cuesta cada venta, en pesos (mercadería, envase, comisión de la tarjeta).',
};

function seccionVentas() {
  const cv = d.costoVariable;
  const tipo = el('select', { id: 'cv-tipo', 'aria-label': 'Cómo se carga el costo variable' },
    el('option', { value: 'recargo' }, 'Recargo sobre el costo'), el('option', { value: 'porcentaje' }, '% del precio'), el('option', { value: 'monto' }, '$ por venta'));
  tipo.value = cv.tipo;
  const contenedorValor = el('div', { class: 'cv-valor' });
  const ayudaCV = el('div', { class: 'suave chico-texto' });
  const dibujarValor = () => {
    poner(vaciar(contenedorValor), cv.tipo === 'monto'
      ? inputMonto('cv-valor', cv.valor, (v) => { cv.valor = v; }, { 'aria-label': 'Costo variable por venta' })
      : inputNumero('cv-valor', cv.valor || '', (v) => { cv.valor = v; }, { min: 0, max: 1000, step: 0.1, 'aria-label': cv.tipo === 'recargo' ? 'Recargo en %' : 'Costo variable en %' }));
    ayudaCV.textContent = AYUDA_CV[cv.tipo];
  };
  tipo.addEventListener('change', () => { cv.tipo = tipo.value; cv.valor = 0; dibujarValor(); cambio(); });
  dibujarValor();

  // ¿Ya vende o está por abrir? Cambia qué se pregunta sobre las ventas.
  const zonaVentas = el('div', { class: 'campos' });
  const dibujarVentas = () => poner(vaciar(zonaVentas), d.etapa === 'nuevo'
    ? campo('Clientes por día que espera', inputNumero('v-clientes', d.clientesDia || '', (v) => { d.clientesDia = v; }, { min: 0, step: 1 }),
      'Si no lo sabe, probá con un número y mirá abajo cuántos necesita.')
    : campo('Ventas por mes', inputMonto('v-ventas', d.ventasActuales, (v) => { d.ventasActuales = v; }), 'En plata, un mes normal. Sirve el resumen del posnet o la caja.'),
  campo('Días que vende por mes', inputNumero('v-dias', d.diasMes, (v) => { d.diasMes = v; }, { min: 1, max: 31, step: 1 }), 'De lunes a sábado: 26.'),
  campo('Ganancia que quiere por mes', inputMonto('v-meta', d.gananciaDeseada, (v) => { d.gananciaDeseada = v; }), 'Opcional. Lo que le gustaría llevarse limpio.'));
  const opcionEtapa = (valor, texto) => {
    const r = el('input', { type: 'radio', name: 'etapa', value: valor, id: `etapa-${valor}` });
    r.checked = (d.etapa || 'funcionando') === valor;
    r.addEventListener('change', () => { d.etapa = valor; dibujarVentas(); cambio(); });
    return el('label', { for: r.id }, r, texto);
  };
  dibujarVentas();
  return el('section', { class: 'seccion' }, el('h2', {}, 'Cómo vende'),
    el('p', { class: 'sub' }, 'Cuánto le deja cada venta y cuánto vende. Con esto se calcula todo lo demás.'),
    el('div', { class: 'radios etapa' }, el('span', { class: 'chico-texto suave' }, '¿El negocio ya está vendiendo?'), opcionEtapa('funcionando', 'Sí, ya vende'), opcionEtapa('nuevo', 'Está por abrir')),
    el('div', { class: 'campos' },
      campo('Ticket promedio', inputMonto('v-ticket', d.ticketPromedio, (v) => { d.ticketPromedio = v; }), 'Lo que gasta un cliente en cada compra.'),
      el('div', { class: 'campo' }, el('label', { for: 'cv-valor' }, 'Costo de lo que vende'), el('div', { class: 'par' }, contenedorValor, tipo), ayudaCV)),
    zonaVentas);
}

function seccionConsultoria() {
  const c = d.consultoria;
  return el('section', { class: 'seccion' }, el('h2', {}, 'La consultoría'),
    el('p', { class: 'sub' }, 'Cuánto tendría que vender de más para que el trabajo se pague solo.'),
    el('div', { class: 'campos' },
      campo('Honorarios totales', inputMonto('c-honorarios', c.honorarios, (v) => { c.honorarios = v; })),
      campo('Meses para recuperarla', inputNumero('c-meses', c.meses, (v) => { c.meses = v; }, { min: 1, max: 60, step: 1 }))));
}

// ---------- Resultados ----------
const panelResultados = el('div', { class: 'resultados-diag', 'aria-live': 'polite' });

function dibujarResultados() {
  const r = calcularNegocio(d);
  vaciar(panelResultados);
  if (r.errores.length) {
    poner(panelResultados, el('div', { class: 'resultado-espera' },
      el('h2', {}, 'Los números aparecen acá'),
      el('p', {}, r.errores[0]),
      el('p', { class: 'suave chico-texto' }, 'Con los costos fijos, el ticket promedio y el costo de lo que vende ya se calcula el punto de equilibrio.')));
    return;
  }
  const eq = r.equilibrio;
  const a = r.actual;
  const enPerdida = a && a.resultado < 0;
  const textoSituacion = () => {
    if (enPerdida) return `Le faltan ${dinero(a.faltaEquilibrio)} de ventas por mes (${cant(a.faltaEquilibrio / r.precio / r.dias, 1)} ventas más por día) para cubrir los costos.`;
    return `Sus ventas pueden caer hasta un ${pct(a.margenSeguridad)} antes de empezar a perder. Ese es su margen de seguridad.`;
  };
  poner(panelResultados,
    r.faltaCostoVariable ? el('div', { class: 'aviso-diag' }, el('strong', {}, 'Falta el costo de lo que vende'),
      el('p', {}, 'Mientras no se cargue, los números suponen que la mercadería es gratis y el equilibrio queda más bajo de lo real.')) : null,
    el('div', { class: 'equilibrio-hero' },
      el('span', { class: 'que' }, 'Para no perder plata tiene que vender'),
      el('span', { class: 'cifra-grande' }, dinero(eq.pesos)),
      el('span', { class: 'que' }, 'por mes'),
      el('div', { class: 'equivale' },
        el('div', {}, el('strong', {}, cant(Math.ceil(eq.unidades))), 'ventas por mes'),
        el('div', {}, el('strong', {}, cant(eq.unidadesDia, 1)), 'ventas por día'),
        el('div', {}, el('strong', {}, dinero(eq.pesosDia)), 'por día'))),
    el('p', { class: 'frase' }, `De cada ${dinero(100)} que vende, le quedan ${dinero(r.margenPct * 100)} para pagar los costos fijos y ganar.`),
    graficoEquilibrio(r, dinero),
    a ? el('div', { class: `situacion ${enPerdida ? 'pierde' : 'gana'}` },
      el('span', { class: 'que' }, a.estimadas ? `Si atiende ${cant(r.clientesDia, 1)} clientes por día de ${dinero(r.precio)}` : 'Hoy, con lo que vende'),
      el('strong', {}, `${enPerdida ? 'Pierde' : 'Gana'} ${dinero(Math.abs(a.resultado))} por mes`),
      el('p', {}, a.estimadas ? `Vendería ${dinero(a.ventas)} por mes. ${textoSituacion()}` : textoSituacion())) : null,
    r.meta ? el('div', { class: 'bloque-res' },
      el('span', { class: 'que' }, `Para ganar ${dinero(r.meta.ganancia)} por mes`),
      el('strong', {}, `necesita vender ${dinero(r.meta.pesos)}`),
      el('p', {}, `${cant(r.meta.unidadesDia, 1)} ventas por día.${a && a.faltaMeta > 0 ? ` Le faltan ${dinero(a.faltaMeta)} por mes.` : a ? ' Con esos números lo logra.' : ''}`)) : null,
    bloquePlan(r),
    r.consultoria ? el('div', { class: 'bloque-res consultoria' },
      el('span', { class: 'que' }, `Para recuperar la consultoría en ${r.consultoria.meses} ${r.consultoria.meses === 1 ? 'mes' : 'meses'}`),
      el('strong', {}, `alcanza con vender ${dinero(r.consultoria.ventasExtra)} más por mes`),
      el('p', {}, [
        r.consultoria.ventasExtraPct !== null ? `Es un ${pct(r.consultoria.ventasExtraPct)} más de lo que vende${a?.estimadas ? 'ría' : ' hoy'}` : null,
        `unas ${cant(r.consultoria.operacionesExtraDia, 1)} ventas más por día`,
      ].filter(Boolean).join(', ') + '.')) : null,
    r.avisos.filter((x) => !r.faltaCostoVariable || !/gratis/.test(x)).length ? el('p', { class: 'suave chico-texto' }, r.avisos.filter((x) => !/gratis/.test(x)).join(' ')) : null,
    datosImpresion(r));
  // La CSP no permite estilos en el HTML: las posiciones de la regla se fijan desde JS.
  panelResultados.querySelectorAll('[data-pos]').forEach((n) => { n.style.left = `${n.dataset.pos}%`; });
  panelResultados.querySelectorAll('[data-ancho]').forEach((n) => { n.style.width = `${n.dataset.ancho}%`; });
}

/** Qué tiene que pasar para que sea rentable: ticket mínimo, clientes por día mínimos y tabla de combinaciones. */
function bloquePlan(r) {
  const p = r.plan;
  if (!p) return null;
  const frases = [];
  if (p.clientesEquilibrio) frases.push(`Con un ticket de ${dinero(r.precio)} necesita ${cant(Math.ceil(p.clientesEquilibrio))} clientes por día para no perder${p.clientesMeta ? ` y ${cant(Math.ceil(p.clientesMeta))} para ganar lo que quiere` : ''}.`);
  if (p.ticketEquilibrio) frases.push(`Con ${cant(p.clientesDia, 1)} clientes por día, cada uno tiene que gastar al menos ${dinero(p.ticketEquilibrio)} para no perder${p.ticketMeta ? ` y ${dinero(p.ticketMeta)} para la meta` : ''}.`);
  const meta = r.meta && p.tabla.some((f) => f.clientesMeta);
  return el('div', { class: 'bloque-res plan-rentable' },
    el('span', { class: 'que' }, 'Para que el negocio sea rentable'),
    frases.map((f) => el('p', {}, f)),
    el('table', { class: 'tabla-plan' },
      el('thead', {}, el('tr', {}, el('th', {}, 'Si el ticket es'), el('th', { class: 'num' }, 'Clientes por día para no perder'), meta ? el('th', { class: 'num' }, 'Para la meta') : null)),
      el('tbody', {}, p.tabla.map((f) => el('tr', { class: f.actual ? 'actual' : '' },
        el('td', {}, dinero(f.ticket), f.actual ? el('span', { class: 'suave' }, r.nuevo ? ' (previsto)' : ' (hoy)') : null),
        el('td', { class: 'num' }, f.clientesEquilibrio ? cant(Math.ceil(f.clientesEquilibrio)) : '—'),
        meta ? el('td', { class: 'num' }, f.clientesMeta ? cant(Math.ceil(f.clientesMeta)) : '—') : null)))),
    el('p', { class: 'suave chico-texto' }, 'Subir el ticket (combos, productos de más valor, venta sugerida) baja la cantidad de clientes que necesita cada día.'));
}

/** Resumen de los datos usados: solo aparece en la versión impresa (el formulario no se imprime). */
function datosImpresion(r) {
  const cv = { porcentaje: `${cant(d.costoVariable.valor, 1)} % del precio`, recargo: `recargo del ${cant(d.costoVariable.valor, 1)} % sobre el costo`, monto: `${dinero(d.costoVariable.valor)} por venta` }[d.costoVariable.tipo];
  const filas = [
    ['Costos fijos por mes', dinero(r.costosFijos)],
    ['Ticket promedio', dinero(r.precio)],
    ['Costo variable', cv],
    ['Margen de contribución', `${dinero(r.margen)} por venta (${pct(r.margenPct)})`],
    r.nuevo && r.clientesDia ? ['Clientes por día esperados', cant(r.clientesDia, 1)] : null,
    r.actual ? [r.actual.estimadas ? 'Ventas estimadas por mes' : 'Ventas por mes', dinero(r.actual.ventas)] : null,
    ['Días de venta por mes', String(r.dias)],
  ].filter(Boolean);
  return el('div', { class: 'solo-impresion datos-usados' }, el('h3', {}, 'Datos usados'),
    el('dl', {}, filas.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])));
}

// ---------- Ventas mes a mes ----------
const zonaLecturaHistorial = el('div');
const seccionHistorialNodo = el('section', { class: 'seccion' });

function mesActual() {
  const ahora = new Date(Date.now() - 3 * 3600e3);
  return ahora.toISOString().slice(0, 7);
}

function seccionHistorial() {
  const cuerpo = el('tbody');
  const dibujarFilas = () => {
    poner(vaciar(cuerpo), d.historial.map((h, i) => {
      const mes = el('input', { id: `hi-m-${i}`, type: 'month', value: h.mes, 'aria-label': 'Mes' });
      mes.addEventListener('change', () => { h.mes = mes.value; cambio(); });
      return el('tr', {},
        el('td', {}, mes),
        el('td', { class: 'num' }, inputMonto(`hi-v-${i}`, h.ventas, (v) => { h.ventas = v; }, { 'aria-label': `Ventas de ${h.mes}` })),
        el('td', { class: 'num' }, el('button', { type: 'button', class: 'icono', onclick: () => { d.historial.splice(i, 1); dibujarFilas(); cambio(); } }, 'Quitar')));
    }));
  };
  dibujarFilas();
  const agregar = el('button', { type: 'button', class: 'secundario chico' }, 'Agregar mes');
  agregar.addEventListener('click', () => {
    if (d.historial.length >= 36) return;
    const cargados = d.historial.map((h) => h.mes).filter(Boolean).sort();
    const mesPasado = sumarMeses(mesActual(), -1);
    // Sugiere el mes siguiente al último cargado; si ese ya es futuro, el anterior al primero.
    let nuevo = cargados.length ? sumarMeses(cargados[cargados.length - 1], 1) : mesPasado;
    if (nuevo > mesPasado) nuevo = sumarMeses(cargados[0], -1);
    d.historial.push({ mes: nuevo, ventas: 0 });
    d.historial.sort((a, b) => String(a.mes).localeCompare(String(b.mes)));
    dibujarFilas();
    document.getElementById(`hi-v-${d.historial.findIndex((h) => h.mes === nuevo)}`).focus();
  });
  const inflacion = inputNumero('hi-inflacion', d.inflacionMensual || '', (v) => { d.inflacionMensual = v; }, { min: 0, max: 100, step: 0.1 });
  return [
    el('h2', {}, 'Ventas mes a mes'),
    el('p', { class: 'sub' }, 'Lo que vendió en los últimos meses: muestra si viene subiendo o bajando y hacia dónde va. Con más meses, mejor la proyección.'),
    el('div', { class: 'historial-grilla' },
      el('div', { class: 'no-imprimir' },
        el('div', { class: 'tabla-scroll' }, el('table', { class: 'tabla-historial' },
          el('thead', {}, el('tr', {}, el('th', {}, 'Mes'), el('th', { class: 'num' }, 'Ventas'), el('th', {}, ''))), cuerpo)),
        el('div', { class: 'acciones' }, agregar),
        campo('Inflación mensual estimada (%)', inflacion, 'Opcional. Para saber si las ventas crecen de verdad o solo suben los precios.')),
      zonaLecturaHistorial),
  ];
}

const mayuscula = (t) => t.charAt(0).toUpperCase() + t.slice(1);

function dibujarHistorial() {
  if (d.etapa === 'nuevo') {
    poner(vaciar(seccionHistorialNodo), el('h2', {}, 'Ventas mes a mes'),
      el('p', { class: 'sub' }, 'Cuando el negocio abra, cargá acá lo que venda cada mes para ver la tendencia y la proyección.'));
    seccionHistorialNodo.dataset.armada = '';
    return;
  }
  if (!seccionHistorialNodo.dataset.armada) {
    poner(vaciar(seccionHistorialNodo), seccionHistorial());
    seccionHistorialNodo.dataset.armada = '1';
  }
  const r = calcularNegocio(d);
  const h = calcularHistorial(d, r);
  vaciar(zonaLecturaHistorial);
  if (!h.listo) { poner(zonaLecturaHistorial, el('p', { class: 'vacio' }, h.motivo)); return; }
  const largo = (m) => nombreMes(m, true);
  const sube = h.pendiente >= 0;
  const lineas = [
    [`Promedio de ${h.meses.length} meses: ${dinero(h.promedio)}. Mejor mes: ${largo(h.maximo.mes)} (${dinero(h.maximo.ventas)}); el más flojo: ${largo(h.minimo.mes)} (${dinero(h.minimo.ventas)}).`],
    h.variacionUltimo !== null ? [`${mayuscula(largo(h.ultimo.mes))} contra el mes anterior: ${h.variacionUltimo >= 0 ? '+' : ''}${pct(h.variacionUltimo)}.`] : null,
    [`Tendencia: ${sube ? 'sube' : 'baja'} unos ${dinero(Math.abs(h.pendiente))} por mes (${h.crecimiento >= 0 ? '+' : ''}${pct(h.crecimiento)} mensual).`],
    h.crecimientoReal !== null ? [h.crecimientoReal >= 0
      ? `Descontando una inflación del ${cant(h.inflacion * 100, 1)} % mensual, crece de verdad un ${pct(h.crecimientoReal)} por mes.`
      : `Descontando una inflación del ${cant(h.inflacion * 100, 1)} % mensual, en realidad vende menos: cae un ${pct(Math.abs(h.crecimientoReal))} por mes.`, h.crecimientoReal >= 0 ? 'ok-linea' : 'alerta-linea'] : null,
    !h.tendenciaPareja ? ['Las ventas suben y bajan mucho de un mes a otro: tomá la proyección como orientativa.'] : null,
    h.mesesArribaEquilibrio !== null ? [`Estuvo arriba del equilibrio en ${h.mesesArribaEquilibrio} de ${h.meses.length} meses.`, h.mesesArribaEquilibrio === h.meses.length ? 'ok-linea' : h.mesesArribaEquilibrio === 0 ? 'alerta-linea' : ''] : null,
    h.cruceEquilibrio ? [`Si sigue así, pasaría el equilibrio en ${largo(h.cruceEquilibrio.mes)} (en ${h.cruceEquilibrio.meses} ${h.cruceEquilibrio.meses === 1 ? 'mes' : 'meses'}).`, 'ok-linea'] : null,
    h.caidaBajoEquilibrio ? [`Si sigue bajando así, en ${largo(h.caidaBajoEquilibrio.mes)} caería por debajo del equilibrio.`, 'alerta-linea'] : null,
    h.cruceMeta ? [`Llegaría a la meta en ${largo(h.cruceMeta.mes)}.`, 'ok-linea'] : null,
    [`Proyección: ${h.proyeccion.map((p) => `${nombreMes(p.mes)} ${dinero(p.ventas)}`).join(' · ')}.`],
  ].filter(Boolean);
  const usar = (texto, valor) => el('button', { type: 'button', class: 'secundario chico', onclick: () => {
    d.ventasActuales = Math.round(valor);
    const input = document.getElementById('v-ventas');
    if (input) input.value = mostrar(d.ventasActuales);
    aviso(`Ventas por mes: ${dinero(d.ventasActuales)} (${texto.toLowerCase()}).`);
    cambio();
  } }, texto);
  poner(zonaLecturaHistorial,
    graficoHistorial(h, r.errores.length ? {} : r, dinero),
    el('ul', { class: 'lectura-historial' }, lineas.map(([t, c]) => el('li', { class: c || '' }, t))),
    el('div', { class: 'usar-ventas no-imprimir' }, el('span', { class: 'suave chico-texto' }, 'Usar para los cálculos:'),
      usar('El último mes', h.ultimo.ventas), usar('El promedio', h.promedio), usar('La proyección del próximo mes', h.proyeccion[0].ventas)));
}

// ---------- Escenarios ----------
const zonaEscenarios = el('div');
const CRITERIOS = [
  ['optimista', 'Optimista (maximax)', 'Elige mirando el mejor resultado de cada alternativa.'],
  ['pesimista', 'Pesimista (maximin)', 'Elige la alternativa cuyo peor resultado es el menos malo.'],
  ['laplace', 'Laplace', 'Todos los escenarios pesan lo mismo: promedio.'],
  ['hurwicz', 'Hurwicz', 'Mezcla el mejor y el peor resultado según el coeficiente de optimismo.'],
  ['savage', 'Savage (mínimo arrepentimiento)', 'Elige la que menos se aleja de la mejor opción en cada escenario.'],
  ['valorEsperado', 'Valor esperado', 'Pondera cada escenario por su probabilidad.'],
];

function seccionEscenarios() {
  const e = d.escenarios;
  const tablaEstados = el('tbody');
  const tablaAlternativas = el('tbody');
  const sumaProb = el('span', { class: 'suave chico-texto' });
  const actualizarSuma = () => {
    const total = e.estados.reduce((a, x) => a + (Number(x.probabilidad) || 0), 0);
    sumaProb.textContent = `Las probabilidades suman ${cant(total, 1)} %${Math.abs(total - 100) < 0.5 ? '' : ' (tienen que sumar 100 % para el valor esperado)'}`;
    sumaProb.className = Math.abs(total - 100) < 0.5 ? 'suave chico-texto' : 'alerta';
  };
  const quitar = (lista, i, redibujar) => el('button', { type: 'button', class: 'icono', onclick: () => { if (lista.length <= 2) { aviso('Hacen falta al menos 2.', 'error'); return; } lista.splice(i, 1); redibujar(); cambio(); } }, 'Quitar');
  const dibujarEstados = () => {
    poner(vaciar(tablaEstados), e.estados.map((x, i) => el('tr', {},
      el('td', {}, inputTexto(`es-n-${i}`, x.nombre, (v) => { x.nombre = v; cambio(); }, { 'aria-label': 'Escenario', maxlength: 80 })),
      el('td', { class: 'num' }, inputNumero(`es-v-${i}`, x.variacion, (v) => { x.variacion = v; }, { class: 'num', step: 1, min: -100, 'aria-label': `Variación de ventas en ${x.nombre}` })),
      el('td', { class: 'num' }, inputNumero(`es-p-${i}`, x.probabilidad, (v) => { x.probabilidad = v; actualizarSuma(); }, { class: 'num', step: 1, min: 0, max: 100, 'aria-label': `Probabilidad de ${x.nombre}` })),
      el('td', { class: 'num' }, quitar(e.estados, i, dibujarEstados)))));
    actualizarSuma();
  };
  const dibujarAlternativas = () => {
    poner(vaciar(tablaAlternativas), e.alternativas.map((x, i) => el('tr', {},
      el('td', {}, inputTexto(`al-n-${i}`, x.nombre, (v) => { x.nombre = v; cambio(); }, { 'aria-label': 'Alternativa', maxlength: 80 })),
      el('td', { class: 'num' }, inputNumero(`al-v-${i}`, x.variacionVentas, (v) => { x.variacionVentas = v; }, { class: 'num', step: 1, min: -100, 'aria-label': `Efecto en ventas de ${x.nombre}` })),
      el('td', { class: 'num' }, inputMonto(`al-c-${i}`, x.costoFijoExtra, (v) => { x.costoFijoExtra = v; }, { 'aria-label': `Costo fijo extra de ${x.nombre}` })),
      el('td', { class: 'num' }, quitar(e.alternativas, i, dibujarAlternativas)))));
  };
  dibujarEstados();
  dibujarAlternativas();
  const agregar = (lista, nuevo, redibujar, texto) => el('button', { type: 'button', class: 'secundario chico', onclick: () => {
    if (lista.length >= 6) { aviso('Hasta 6.', 'error'); return; }
    lista.push(nuevo()); redibujar(); cambio();
  } }, texto);
  const alfa = inputNumero('es-hurwicz', e.hurwicz, (v) => { e.hurwicz = Math.min(1, Math.max(0, v)); }, { min: 0, max: 1, step: 0.1 });

  return el('section', { class: 'seccion escenarios' },
    el('h2', {}, 'Escenarios y alternativas'),
    el('p', { class: 'sub' }, 'Cómo le iría con cada decisión si la demanda baja, se mantiene o sube. Cada celda es la ganancia del mes: ventas × margen − costos fijos.'),
    el('div', { class: 'grilla dos no-imprimir' },
      el('div', {},
        el('h3', {}, 'Cómo puede venir la demanda'),
        el('div', { class: 'tabla-scroll' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, 'Escenario'), el('th', { class: 'num' }, 'Ventas %'), el('th', { class: 'num' }, 'Probab. %'), el('th', {}, ''))), tablaEstados)),
        sumaProb,
        el('div', { class: 'acciones' }, agregar(e.estados, () => ({ nombre: 'Nuevo escenario', variacion: 0, probabilidad: 0 }), dibujarEstados, 'Agregar escenario'))),
      el('div', {},
        el('h3', {}, 'Qué puede hacer el negocio'),
        el('div', { class: 'tabla-scroll' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, 'Alternativa'), el('th', { class: 'num' }, 'Ventas %'), el('th', { class: 'num' }, 'Costo fijo extra'), el('th', {}, ''))), tablaAlternativas)),
        el('div', { class: 'acciones' },
          agregar(e.alternativas, () => ({ nombre: 'Nueva alternativa', variacionVentas: 0, costoFijoExtra: 0 }), dibujarAlternativas, 'Agregar alternativa'),
          el('label', { for: 'es-hurwicz', class: 'en-linea' }, 'Optimismo (Hurwicz, 0 a 1)'), alfa))),
    zonaEscenarios);
}

function dibujarEscenarios() {
  const e = calcularEscenarios(d);
  vaciar(zonaEscenarios);
  if (!e.listo) { poner(zonaEscenarios, el('p', { class: 'vacio' }, e.motivo)); return; }
  const c = e.criterios;
  const votos = e.alternativas.map((_, i) => CRITERIOS.filter(([k]) => c[k]?.elegidas.includes(i)).length);
  const criteriosUsados = CRITERIOS.filter(([k]) => c[k]).length;
  const ganadora = votos.indexOf(Math.max(...votos));
  const celda = (v, elegida) => el('td', { class: `num${v < 0 ? ' negativo' : ''}${elegida ? ' elegida' : ''}` }, dinero(v));

  poner(zonaEscenarios,
    el('div', { class: 'veredicto' },
      el('span', { class: 'que' }, 'La alternativa más sólida'),
      el('strong', {}, e.alternativas[ganadora].nombre),
      el('span', {}, `La eligen ${votos[ganadora]} de ${criteriosUsados} criterios de decisión.`)),
    graficoEscenarios(e, dinero),
    el('h3', {}, 'Ganancia del mes en cada escenario'),
    el('div', { class: 'tabla-scroll' }, el('table', { class: 'matriz' },
      el('thead', {}, el('tr', {}, el('th', {}, 'Alternativa'), e.estados.map((x) => el('th', { class: 'num' }, `${x.nombre} (${x.variacion > 0 ? '+' : ''}${x.variacion} %)`)))),
      el('tbody', {}, e.matriz.map((fila, i) => el('tr', { class: i === ganadora ? 'fila-ganadora' : '' },
        el('td', {}, e.alternativas[i].nombre), fila.map((v) => celda(v, false))))))),
    el('h3', {}, 'Qué elige cada criterio'),
    el('div', { class: 'tabla-scroll' }, el('table', { class: 'matriz criterios' },
      el('thead', {}, el('tr', {}, el('th', {}, 'Criterio'), e.alternativas.map((a) => el('th', { class: 'num' }, a.nombre)), el('th', {}, 'Elige'))),
      el('tbody', {}, CRITERIOS.map(([k, nombre, ayuda]) => {
        const cr = c[k];
        if (!cr) return el('tr', {}, el('td', {}, el('strong', {}, nombre), el('div', { class: 'suave chico-texto' }, e.avisoProbabilidades || '')), e.alternativas.map(() => el('td', { class: 'num suave' }, '—')), el('td', { class: 'suave' }, '—'));
        const etiqueta = k === 'hurwicz' ? `${nombre} (${cant(cr.alfa, 2)})` : nombre;
        return el('tr', {},
          el('td', {}, el('strong', {}, etiqueta), el('div', { class: 'suave chico-texto' }, k === 'savage' ? `${ayuda} Valores: arrepentimiento máximo.` : ayuda)),
          cr.valores.map((v, i) => celda(v, cr.elegidas.includes(i))),
          el('td', {}, cr.elegidas.map((i) => e.alternativas[i].nombre).join(' / ')));
      })))),
    c.valorEsperado ? el('p', { class: 'frase' }, c.valorEsperado.veip > 0
      ? `Saber de antemano cómo viene la demanda valdría hasta ${dinero(c.valorEsperado.veip)} por mes (valor esperado de la información perfecta): es el techo de lo que conviene gastar en averiguarlo.`
      : 'La alternativa elegida por valor esperado es la mejor en todos los escenarios: averiguar más sobre la demanda no cambiaría la decisión.') : null);
}

// ---------- Notas ----------
function seccionNotas() {
  const t = el('textarea', { id: 'd-notas', rows: 4, maxlength: 5000, placeholder: 'Lo que contó en la entrevista: problemas, objetivos, competencia, temporada…' }, doc.notas || '');
  t.addEventListener('input', () => { doc.notas = t.value; cambio(false); });
  return el('section', { class: 'seccion no-imprimir' }, el('h2', {}, 'Notas de la entrevista'), el('p', { class: 'sub' }, 'Privadas: no salen en la impresión.'), t);
}

// ---------- Importar la planilla de gestión (Excel) ----------
const archivoPlanilla = el('input', { type: 'file', accept: '.xlsx', class: 'oculto-accesible', id: 'd-planilla', 'aria-label': 'Planilla de gestión en Excel' });
const botonPlanilla = el('button', { type: 'button', class: 'secundario', onclick: () => archivoPlanilla.click() }, 'Importar planilla');
archivoPlanilla.addEventListener('change', async () => {
  const archivo = archivoPlanilla.files[0];
  archivoPlanilla.value = '';
  if (!archivo) return;
  try {
    const [{ leerXlsx }, { datosDesdePlanilla }] = await Promise.all([import('./lectorXlsx.js'), import('./calculos/planilla.js')]);
    const { datos, resumen, avisos } = datosDesdePlanilla(await leerXlsx(archivo));
    const texto = [
      `Se van a cargar desde "${archivo.name}":`,
      `• Costos fijos: ${dinero(resumen.costosFijos)} por mes`,
      `• Margen de la lista de precios: ${pct(resumen.margen)}`,
      `• Ticket promedio: ${resumen.ticketPromedio ? dinero(resumen.ticketPromedio) : 'sin dato'}`,
      `• Ventas por mes: ${dinero(resumen.ventasActuales)}`,
      `• ${resumen.meses} ${resumen.meses === 1 ? 'mes' : 'meses'} de ventas para la tendencia`,
      ...avisos.map((x) => `⚠ ${x}`),
      '',
      'Reemplaza esos datos del diagnóstico. ¿Seguimos?',
    ].join('\n');
    if (!confirm(texto)) return;
    Object.assign(d, datos);
    armar();
    cambio();
    aviso('Planilla importada. Revisá los números y guardá el diagnóstico.');
  } catch (e) {
    aviso(e.message || 'No se pudo leer la planilla.', 'error');
  }
});

// ---------- Armado ----------
function armar() {
  seccionHistorialNodo.dataset.armada = '';
  poner(vaciar(app),
    el('div', { class: 'solo-impresion cabecera-impresion' },
      el('img', { src: '/img/revoluxia-logo.png', alt: 'Revoluxia' }),
      el('div', {}, el('strong', {}, 'Diagnóstico de rentabilidad'), el('span', {}, [doc.prospecto.localidad, fecha(new Date())].filter(Boolean).join(' · ')))),
    el('div', { class: 'encabezado' },
      el('div', {}, el('a', { href: '/diagnosticos', class: 'volver no-imprimir' }, 'Diagnósticos'), titulo, estadoGuardado),
      el('div', { class: 'acciones no-imprimir' }, zonaCliente, botonPlanilla, archivoPlanilla, botonImprimir, botonGuardar)),
    el('div', { class: 'diag-grilla' },
      el('div', { class: 'diag-form no-imprimir' }, seccionProspecto(), seccionCostos(), seccionVentas(), seccionConsultoria()),
      el('aside', { class: 'diag-resultados' }, panelResultados)),
    seccionHistorialNodo,
    seccionEscenarios(),
    seccionNotas(),
  );
  dibujarResultados();
  dibujarHistorial();
  dibujarEscenarios();
}
armar();
