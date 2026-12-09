// Finanzas del consultor: ingresos, gastos fijos y variables, resultado del mes y hacia dónde va.
// También se cargan hablándole a Leti ("gasté 15000 en el super", "cobré 200000 de la granja").
import { el, irA, poner, vaciar, sesion, barra, aviso, conBoton, fecha, fechaInput, parametro } from './ui.js';
import { api } from './api.js';
import { graficoFinanzas } from './graficos.js';

const s = await sesion();
if (!s.esSuperadmin) await irA('/inicio');
barra(s, '/finanzas');

const plata = (n, moneda = 'ARS') => new Intl.NumberFormat('es-AR', { style: 'currency', currency: moneda, maximumFractionDigits: 0 }).format(n || 0);
const hoyMes = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 7);
const sumarMes = (mes, n) => { const [a, m] = mes.split('-').map(Number); return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7); };
const nombreMes = (mes) => new Intl.DateTimeFormat('es-AR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${mes}-15T12:00:00Z`));

let mes = /^\d{4}-\d{2}$/.test(parametro('mes') || '') ? parametro('mes') : hoyMes();
let datos;
let resumenes = [];
let esperando = null;
const app = vaciar(document.getElementById('app'));

async function cargar() {
  [datos, resumenes] = await Promise.all([api('GET', `/plataforma/finanzas?mes=${mes}`), api('GET', '/plataforma/finanzas/resumenes')]);
  history.replaceState(null, '', mes === hoyMes() ? '/finanzas' : `/finanzas?mes=${mes}`);
  dibujar();
}

function selectorCategoria(valor, conIngresos = false) {
  return el('select', { name: 'categoria' }, datos.categorias.filter((c) => conIngresos || c !== 'Ingresos').map((c) => el('option', { value: c, selected: c === valor }, c)));
}

function indicadores() {
  const p = datos.monedas.find((m) => m.moneda === 'ARS');
  const ind = (cifra, que, clase = '') => el('div', { class: `indicador ${clase}` }, el('span', { class: 'cifra' }, cifra), el('span', { class: 'que' }, que));
  return el('div', { class: 'indicadores' },
    ind(plata(p.ingresos), 'Ingresos del mes'),
    ind(plata(p.gastos), `Gastos: ${plata(p.fijos)} fijos y ${plata(p.variables)} variables`),
    ind(plata(p.resultado), p.ahorro === null ? 'Resultado' : p.resultado >= 0 ? `Te queda el ${Math.round(p.ahorro * 100)}% de lo que entró` : 'Gastaste más de lo que entró', p.resultado < 0 ? 'vencido' : ''),
    ind(plata(datos.necesario.monto), 'Necesitás ingresar por mes (fijos + gastos habituales)'));
}

function categorias() {
  const p = datos.monedas.find((m) => m.moneda === 'ARS');
  if (!p.categorias.length) return el('p', { class: 'vacio' }, 'Todavía no hay gastos este mes.');
  const max = p.categorias[0].monto || 1;
  return el('ul', { class: 'barras-finanzas' }, p.categorias.map((c) => {
    const barra = el('span', { class: 'barra' });
    barra.style.width = `${Math.max(2, (c.monto / max) * 100)}%`;
    return el('li', {}, el('span', { class: 'que' }, c.categoria), el('span', { class: 'pista' }, barra), el('span', { class: 'num' }, plata(c.monto)));
  }));
}

// Monto de un fijo en el mes que se está viendo (los cambios valen desde su mes)
function montoEnMes(f) {
  const h = (f.historial?.length ? [...f.historial] : [{ desde: '0000-00', monto: f.monto }]).sort((a, b) => a.desde.localeCompare(b.desde));
  return (h.filter((x) => x.desde <= mes).at(-1) || h[0]).monto;
}

function editarFijo(f, li) {
  const form = el('form', { class: 'editar-fijo' },
    el('input', { name: 'monto', type: 'number', min: '0.01', step: 'any', value: String(montoEnMes(f)), required: true, 'aria-label': 'Monto nuevo' }),
    el('label', { class: 'suave chico-texto' }, 'desde ', el('input', { name: 'desde', type: 'month', value: mes, required: true, 'aria-label': 'Desde qué mes' })),
    el('button', { type: 'submit', class: 'chico' }, 'Guardar'),
    el('button', { type: 'button', class: 'boton-texto' }, 'Cancelar'));
  form.querySelector('button[type=button]').addEventListener('click', () => cargar());
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    conBoton(form.querySelector('button[type=submit]'), async () => {
      const d = Object.fromEntries(new FormData(form));
      await api('PUT', `/plataforma/finanzas/fijos/${f._id}`, { monto: Number(d.monto), desdeMes: d.desde });
      aviso(`${f.concepto}: el monto nuevo vale desde ${nombreMes(d.desde)}.`);
      await cargar();
    });
  });
  li.replaceWith(el('li', { class: 'editando' }, el('span', { class: 'que' }, f.concepto), form));
}

function seccionFijos() {
  const orden = [...datos.fijos].sort((a, b) => (a.tipo === 'ingreso' ? 0 : 1) - (b.tipo === 'ingreso' ? 0 : 1));
  const lista = el('ul', { class: 'lista-fijos' }, orden.length ? orden.map((f) => {
    const ingreso = f.tipo === 'ingreso';
    const activo = el('input', { type: 'checkbox', checked: f.activo !== false, 'aria-label': `${f.concepto} activo` });
    activo.addEventListener('change', async () => { await api('PUT', `/plataforma/finanzas/fijos/${f._id}`, { activo: activo.checked }); await cargar(); });
    const borrar = el('button', { type: 'button', class: 'enlace leti-borrar' }, 'Borrar');
    borrar.addEventListener('click', () => conBoton(borrar, async () => {
      if (!confirm(`¿Borrar "${f.concepto}"? Desaparece de todos los meses. Si solo terminó, mejor destildalo o cambiale el monto.`)) return;
      await api('DELETE', `/plataforma/finanzas/fijos/${f._id}`);
      await cargar();
    }));
    const editar = el('button', { type: 'button', class: 'boton-texto' }, 'Editar');
    const monto = montoEnMes(f);
    const h = (f.historial || []).slice().sort((a, b) => a.desde.localeCompare(b.desde));
    const previo = h.filter((x) => x.desde <= mes).at(-2);
    const li = el('li', { class: f.activo === false ? 'inactivo' : '' }, activo,
      el('span', { class: 'que' }, f.concepto, el('span', { class: 'suave' }, ` · ${ingreso ? 'ingreso' : f.categoria}`),
        previo ? el('span', { class: 'suave chico-texto' }, ` (antes ${plata(previo.monto, f.moneda)})`) : null),
      el('span', { class: `num ${ingreso ? 'texto-ganado' : ''}` }, `${ingreso ? '+ ' : ''}${plata(monto, f.moneda)}`), editar, borrar);
    editar.addEventListener('click', () => editarFijo(f, li));
    return li;
  }) : el('li', { class: 'suave' }, 'Sin fijos cargados.'));
  const tipo = el('select', { name: 'tipo', 'aria-label': 'Gasto o ingreso' }, el('option', { value: 'gasto' }, 'Gasto'), el('option', { value: 'ingreso' }, 'Ingreso'));
  const categoria = selectorCategoria('Vivienda');
  tipo.addEventListener('change', () => { categoria.disabled = tipo.value === 'ingreso'; });
  const form = el('form', { class: 'fila-alta fijos' },
    tipo,
    el('input', { name: 'concepto', placeholder: 'Ej.: Alquiler, Sueldo', required: true, maxlength: '120', 'aria-label': 'Concepto' }),
    el('input', { name: 'monto', type: 'number', min: '1', step: 'any', placeholder: 'Monto', required: true, 'aria-label': 'Monto' }),
    categoria,
    el('button', { type: 'submit', class: 'chico' }, 'Agregar'));
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    conBoton(form.querySelector('button'), async () => {
      const d = Object.fromEntries(new FormData(form));
      await api('POST', '/plataforma/finanzas/fijos', { tipo: tipo.value, concepto: d.concepto, monto: Number(d.monto), categoria: tipo.value === 'ingreso' ? 'Ingresos' : d.categoria });
      aviso(tipo.value === 'ingreso' ? 'Ingreso fijo agregado.' : 'Gasto fijo agregado.');
      await cargar();
    });
  });
  return el('section', { class: 'seccion' }, el('h2', {}, 'Ingresos y gastos fijos'),
    el('p', { class: 'sub' }, 'Cuentan todos los meses mientras estén tildados. Con "Editar" cambiás el monto desde un mes (un aumento): los meses anteriores conservan el monto viejo. Si cargás el pago o el cobro con otro monto, ese mes vale lo real.'), lista, form);
}

/** Fila para corregir un movimiento: fecha, concepto, categoría y monto. */
function editarMovimiento(m) {
  const id = `editar-${m._id}`;
  const form = el('form', { id });
  const campos = [
    el('input', { form: id, name: 'fecha', type: 'date', value: fechaInput(new Date(m.fecha)), required: true, 'aria-label': 'Fecha' }),
    el('input', { form: id, name: 'concepto', value: m.concepto, required: true, maxlength: '120', 'aria-label': 'Concepto' }),
    m.tipo === 'gasto' ? selectorCategoria(m.categoria) : el('span', { class: 'suave' }, 'Ingresos'),
    el('input', { form: id, name: 'monto', type: 'number', min: '0.01', step: 'any', value: String(m.monto), required: true, 'aria-label': 'Monto' }),
  ];
  if (m.tipo === 'gasto') campos[2].setAttribute('form', id);
  const guardar = el('button', { type: 'submit', form: id, class: 'chico' }, 'Guardar');
  const cancelar = el('button', { type: 'button', class: 'boton-texto' }, 'Cancelar');
  cancelar.addEventListener('click', () => cargar());
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    conBoton(guardar, async () => {
      const d = Object.fromEntries(new FormData(form));
      await api('PUT', `/plataforma/finanzas/movimientos/${m._id}`, { fecha: d.fecha, concepto: d.concepto, monto: Number(d.monto), ...(d.categoria ? { categoria: d.categoria } : {}) });
      aviso('Movimiento corregido.');
      await cargar();
    });
  });
  return el('tr', { class: 'editando' }, el('td', {}, form, campos[0]), el('td', {}, campos[1]), el('td', { class: 'col-categoria' }, campos[2]), el('td', { class: 'num' }, campos[3]), el('td', { class: 'num' }, el('span', { class: 'acciones-fila' }, guardar, cancelar)));
}

function seccionMovimientos() {
  const tipo = el('select', { name: 'tipo', 'aria-label': 'Tipo' }, el('option', { value: 'gasto' }, 'Gasto'), el('option', { value: 'ingreso' }, 'Ingreso'));
  const naturaleza = el('select', { name: 'naturaleza', 'aria-label': 'Fijo o variable' }, el('option', { value: 'variable' }, 'Variable'), el('option', { value: 'fijo' }, 'Fijo'));
  const categoria = selectorCategoria('Comida', true);
  tipo.addEventListener('change', () => {
    naturaleza.disabled = tipo.value === 'ingreso';
    categoria.value = tipo.value === 'ingreso' ? 'Ingresos' : 'Otros';
  });
  const enMes = mes === hoyMes() ? fechaInput(new Date()) : `${mes}-01`;
  const form = el('form', { class: 'fila-alta movimientos' },
    el('input', { name: 'fecha', type: 'date', value: enMes, required: true, 'aria-label': 'Fecha' }),
    tipo,
    el('input', { name: 'concepto', placeholder: 'Concepto', required: true, maxlength: '120', 'aria-label': 'Concepto' }),
    categoria, naturaleza,
    el('input', { name: 'monto', type: 'number', min: '0.01', step: 'any', placeholder: 'Monto', required: true, 'aria-label': 'Monto' }),
    el('select', { name: 'moneda', 'aria-label': 'Moneda' }, el('option', { value: 'ARS' }, 'ARS'), el('option', { value: 'USD' }, 'USD')),
    el('button', { type: 'submit', class: 'chico' }, 'Agregar'));
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    conBoton(form.querySelector('button[type=submit]'), async () => {
      const d = Object.fromEntries(new FormData(form));
      await api('POST', '/plataforma/finanzas/movimientos', { ...d, monto: Number(d.monto), naturaleza: d.tipo === 'gasto' ? (d.naturaleza || 'variable') : 'variable' });
      aviso('Movimiento agregado.');
      await cargar();
    });
  });
  const filas = datos.movimientos.map((m) => {
    let accion = el('span', { class: 'suave chico-texto' }, m.origen === 'cobro' ? 'desde Cobros' : '');
    const deTarjeta = m.origen === 'tarjeta' ? el('span', { class: 'etiqueta' }, 'Resumen') : null;
    let fila;
    if (m.origen !== 'cobro') {
      const borrar = el('button', { type: 'button', class: 'enlace leti-borrar' }, 'Borrar');
      borrar.addEventListener('click', () => conBoton(borrar, async () => {
        if (!confirm(`¿Borrar "${m.concepto}"?`)) return;
        await api('DELETE', `/plataforma/finanzas/movimientos/${m._id}`);
        await cargar();
      }));
      const editar = el('button', { type: 'button', class: 'boton-texto' }, 'Editar');
      editar.addEventListener('click', () => fila.replaceWith(editarMovimiento(m)));
      accion = el('span', { class: 'acciones-fila' }, editar, borrar);
    }
    fila = el('tr', {},
      el('td', {}, fecha(m.fecha)),
      el('td', {}, m.concepto, m.origen === 'leti' ? el('span', { class: 'etiqueta' }, 'Leti') : deTarjeta),
      el('td', { class: 'col-categoria' }, m.categoria, m.tipo === 'gasto' && m.naturaleza === 'fijo' ? el('span', { class: 'suave' }, ' · fijo') : null),
      el('td', { class: `num monto-mov ${m.tipo === 'ingreso' ? 'texto-ganado' : ''}` }, `${m.tipo === 'ingreso' ? '+' : '−'} ${plata(m.monto, m.moneda)}`),
      el('td', { class: 'num' }, accion));
    return fila;
  });
  return el('section', { class: 'seccion' }, el('h2', {}, `Movimientos de ${nombreMes(mes)}`), form,
    filas.length ? el('div', { class: 'tabla-scroll' }, el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}, 'Fecha'), el('th', {}, 'Concepto'), el('th', { class: 'col-categoria' }, 'Categoría'), el('th', { class: 'num' }, 'Monto'), el('th', {}, ''))),
      el('tbody', {}, filas))) : el('p', { class: 'vacio' }, 'No hay movimientos este mes.'));
}

// ---------- Resúmenes de tarjeta ----------
const CAMPOS = [
  ['saldoAnterior', 'Saldo anterior'], ['pagos', 'Pagos'], ['consumos', 'Consumos del período'],
  ['interesesFinanciacion', 'Intereses de financiación'], ['interesesPunitorios', 'Intereses punitorios'],
  ['comisiones', 'Comisiones y cargos'], ['iva', 'IVA'], ['ivaPlanes', 'IVA de planes en cuotas'], ['sellos', 'Impuesto de sellos'],
  ['percepciones', 'Percepciones (consumos en dólares)'], ['saldoActual', 'Total a pagar'], ['pagoMinimo', 'Pago mínimo'],
];
const CAMPOS_USD = [['saldoAnterior', 'Saldo anterior U$S'], ['pagos', 'Pagos U$S'], ['consumos', 'Consumos U$S'], ['saldoActual', 'Total a pagar U$S']];
const TASAS = [['tna', 'TNA (%)'], ['tnaPunitoria', 'TNA punitoria (%)'], ['tem', 'TEM (%)']];
const FECHAS = [['cierreAnterior', 'Cierre anterior'], ['vencimientoAnterior', 'Vencimiento anterior'], ['cierre', 'Cierre actual'], ['vencimiento', 'Vencimiento actual']];
const ICONO = { ok: '✓', revisar: '!', sin_datos: '–', info: 'i' };
const plata2 = (n, moneda = 'ARS') => new Intl.NumberFormat('es-AR', { style: 'currency', currency: moneda, minimumFractionDigits: 2 }).format(n || 0);

const leerArchivo = (archivo) => new Promise((ok, mal) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1] || '');
  r.onerror = () => mal(new Error('No se pudo leer el archivo.'));
  r.readAsDataURL(archivo);
});

function editorResumen(r, alTerminar) {
  const campo = (grupo, clave, etiqueta, valor, tipo = 'number') => el('label', { class: 'campo-tarjeta' }, etiqueta,
    el('input', { name: `${grupo}.${clave}`, type: tipo, step: tipo === 'number' ? 'any' : undefined, inputmode: tipo === 'number' ? 'decimal' : undefined, value: valor ?? '' }));
  const f = el('form', { class: 'editor-tarjeta' },
    el('div', { class: 'grilla-tarjeta' },
      campo('x', 'marca', 'Tarjeta', r?.marca, 'text'), campo('x', 'banco', 'Banco', r?.banco, 'text'),
      ...FECHAS.map(([k, t]) => campo('fechas', k, t, r?.fechas?.[k] ? fechaInput(new Date(r.fechas[k])) : '', 'date')),
      ...CAMPOS.map(([k, t]) => campo('montos', k, t, r?.montos?.[k])),
      ...CAMPOS_USD.map(([k, t]) => campo('usd', k, t, r?.usd?.[k])),
      ...TASAS.map(([k, t]) => campo('tasas', k, t, r?.tasas?.[k]))),
    el('div', { class: 'acciones' }, el('button', { type: 'submit', class: 'chico' }, r ? 'Guardar y revisar' : 'Revisar'),
      el('button', { type: 'button', class: 'secundario chico', 'data-cancelar': '' }, 'Cancelar')));
  f.querySelector('[data-cancelar]').addEventListener('click', () => alTerminar(null));
  f.addEventListener('submit', (ev) => {
    ev.preventDefault();
    conBoton(f.querySelector('button[type=submit]'), async () => {
      const d = { montos: {}, usd: {}, tasas: {}, fechas: {} };
      for (const [nombre, valor] of new FormData(f)) {
        const [grupo, clave] = nombre.split('.');
        if (grupo === 'x') d[clave] = valor;
        else if (valor !== '') d[grupo][clave] = grupo === 'fechas' ? valor : Number(valor);
      }
      const nuevo = r ? await api('PUT', `/plataforma/finanzas/resumenes/${r._id}`, d) : await api('POST', '/plataforma/finanzas/resumenes', { datos: d });
      alTerminar(nuevo);
    });
  });
  return f;
}

function tarjetaResumen(r) {
  const titulo = [r.marca || 'Tarjeta', r.banco].filter(Boolean).join(' ') + (r.fechas?.vencimiento ? ` · vence ${fecha(r.fechas.vencimiento)}` : '');
  const caja = el('article', { class: 'resumen-tarjeta' });
  const recargar = async () => { await cargar(); };
  const borrar = el('button', { type: 'button', class: 'enlace leti-borrar' }, 'Borrar');
  borrar.addEventListener('click', () => conBoton(borrar, async () => {
    if (!confirm('¿Borrar este resumen? Lo que ya cargaste en Finanzas queda.')) return;
    await api('DELETE', `/plataforma/finanzas/resumenes/${r._id}`);
    await recargar();
  }));
  const corregir = el('button', { type: 'button', class: 'secundario chico' }, r.estado === 'error' ? 'Cargar a mano' : 'Corregir datos');
  corregir.addEventListener('click', () => {
    caja.replaceChildren(el('h3', {}, titulo), editorResumen(r, async (nuevo) => { if (nuevo) aviso('Resumen revisado.'); await recargar(); }));
  });
  if (r.estado === 'leyendo') {
    caja.append(el('h3', {}, r.archivo || 'Resumen'), el('p', { class: 'suave' }, 'Leyendo el PDF en la PC… (si la PC está apagada, queda esperando)'), el('div', { class: 'acciones' }, borrar));
    return caja;
  }
  if (r.estado === 'error') {
    caja.append(el('h3', {}, r.archivo || 'Resumen'), el('p', { class: 'texto-alerta' }, r.error), el('div', { class: 'acciones' }, corregir, borrar));
    return caja;
  }
  const m = r.montos || {};
  const costos = ['interesesFinanciacion', 'interesesPunitorios', 'comisiones', 'iva', 'ivaPlanes', 'sellos', 'percepciones'].reduce((a, k) => a + (m[k] || 0), 0);
  const cifra = (valor, que) => el('div', { class: 'cifra-tarjeta' }, el('strong', {}, valor), el('span', { class: 'suave' }, que));
  const cargarEn = (modo, texto) => {
    const b = el('button', { type: 'button', class: modo === 'total' ? 'chico' : 'secundario chico' }, texto);
    b.addEventListener('click', () => conBoton(b, async () => {
      await api('POST', `/plataforma/finanzas/resumenes/${r._id}/cargar`, { modo });
      aviso('Cargado en Finanzas.');
      await recargar();
    }));
    return b;
  };
  const avisosRevision = (r.revision || []).filter((x) => x.estado === 'revisar').length;
  caja.append(
    el('div', { class: 'cabeza-tarjeta' }, el('h3', {}, titulo),
      el('span', { class: `etiqueta ${avisosRevision ? 'alerta' : 'ok'}` }, avisosRevision ? `${avisosRevision} para revisar` : 'Cuentas bien'),
      r.cargado ? el('span', { class: 'etiqueta' }, r.cargado === 'total' ? 'En Finanzas: total' : 'En Finanzas: costos') : null),
    el('div', { class: 'cifras-tarjeta' },
      cifra(plata2(m.saldoActual) + (r.usd?.saldoActual ? ` + ${plata2(r.usd.saldoActual, 'USD')}` : ''), 'Total a pagar'),
      cifra(plata2(m.pagoMinimo), 'Pago mínimo'),
      cifra(plata2(costos), 'Intereses, cargos e impuestos')),
    el('ul', { class: 'revision-tarjeta' }, (r.revision || []).map((x) => el('li', { class: `rev-${x.estado}` },
      el('span', { class: 'icono-rev', 'aria-hidden': 'true' }, ICONO[x.estado] || '·'),
      el('div', {}, el('strong', {}, x.titulo), el('p', {}, x.detalle))))),
    el('p', { class: 'suave chico-texto' }, '¿Qué cargo en Finanzas? El total, si no anotás los consumos de la tarjeta uno por uno; solo los costos, si ya los anotás.'),
    el('div', { class: 'acciones' }, cargarEn('total', 'Cargar el total'), cargarEn('costos', 'Cargar solo los costos'), corregir, borrar));
  return caja;
}

function seccionTarjetas() {
  const archivo = el('input', { type: 'file', name: 'pdf', accept: 'application/pdf,.pdf', required: true, 'aria-label': 'PDF del resumen' });
  const clave = el('input', { type: 'password', name: 'clave', placeholder: 'Contraseña del PDF (si tiene)', autocomplete: 'off', 'aria-label': 'Contraseña del PDF' });
  const form = el('form', { class: 'fila-alta tarjeta-subir' }, archivo, clave, el('button', { type: 'submit', class: 'chico' }, 'Revisar resumen'));
  const lista = el('div', { class: 'lista-tarjetas' });
  const aMano = el('button', { type: 'button', class: 'secundario chico' }, 'Cargar a mano');
  aMano.addEventListener('click', () => {
    lista.prepend(el('article', { class: 'resumen-tarjeta' }, el('h3', {}, 'Resumen cargado a mano'),
      editorResumen(null, async (nuevo) => { if (nuevo) aviso('Resumen revisado.'); await cargar(); })));
  });
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    conBoton(form.querySelector('button'), async () => {
      const f = archivo.files[0];
      if (!f) return;
      if (f.size > 5 * 2 ** 20) { aviso('El PDF es muy grande (máximo 5 MB).', 'error'); return; }
      await api('POST', '/plataforma/finanzas/resumenes', { pdf: await leerArchivo(f), archivo: f.name, clave: clave.value });
      clave.value = '';
      aviso('Listo: la PC lo está leyendo.');
      await cargar();
    });
  });
  lista.append(...(resumenes.length ? resumenes.map(tarjetaResumen) : [el('p', { class: 'vacio' }, 'Todavía no revisaste ningún resumen.')]));
  clearTimeout(esperando);
  if (resumenes.some((r) => r.estado === 'leyendo')) esperando = setTimeout(cargar, 4000);
  return el('section', { class: 'seccion' }, el('h2', {}, 'Resúmenes de tarjeta'),
    el('p', { class: 'sub' }, 'Subí el PDF del resumen: lo lee tu PC, que tapa el número de tarjeta antes de mandarlo. Del PDF solo se guardan los montos. Se revisa que el total cierre, el IVA, los intereses según la tasa y el tope de los punitorios.'),
    form, el('div', { class: 'acciones' }, aMano), lista);
}

// ---------- Historial desde Excel ----------
const normalizar = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

function seccionExcel() {
  const archivo = el('input', { type: 'file', accept: '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', required: true, 'aria-label': 'Planilla de Excel' });
  const form = el('form', { class: 'fila-alta tarjeta-subir' }, archivo, el('span'), el('button', { type: 'submit', class: 'chico' }, 'Ver qué se carga'));
  const zona = el('div', { class: 'vista-excel' });
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    conBoton(form.querySelector('button'), async () => {
      const f = archivo.files[0];
      if (!f) return;
      if (f.size > 8 * 2 ** 20) { aviso('El archivo es muy grande (máximo 8 MB).', 'error'); return; }
      const contenido = await leerArchivo(f);
      const v = await api('POST', '/plataforma/finanzas/importar/vista', { archivo: contenido });
      poner(vaciar(zona), vistaExcel(v, contenido));
    });
  });
  return el('section', { class: 'seccion' }, el('h2', {}, 'Importar historial (Excel)'),
    el('p', { class: 'sub' }, 'Subí tu planilla con una hoja por mes ("Diciembre 2025", "Enero 2026"…) y una tabla de gastos (Caso o Concepto, y Valor o Monto). El sueldo y lo que entró se toman de arriba de la tabla. Antes de cargar te muestro qué leí. Un mes importado queda como registro completo: ahí no se suman solos tus fijos. Si importás de nuevo un mes, se reemplaza.'),
    form, zona);
}

function vistaExcel(v, contenido) {
  const tildes = v.meses.map((m) => el('input', { type: 'checkbox', checked: m.sugerido, value: m.mes, 'aria-label': `Importar ${nombreMes(m.mes)}` }));
  const filasMeses = v.meses.map((m, i) => el('tr', {},
    el('td', {}, tildes[i]),
    el('td', {}, nombreMes(m.mes).replace(/^./, (c) => c.toUpperCase()), m.yaImportado ? el('span', { class: 'etiqueta' }, 'ya importado: se reemplaza') : null, !m.sugerido ? el('span', { class: 'suave chico-texto' }, ' (mes en curso)') : null),
    el('td', { class: 'num texto-ganado' }, `+ ${plata(m.ingresos)}`),
    el('td', { class: 'num' }, `− ${plata(m.gastos)}`),
    el('td', { class: 'num suave' }, `${m.filas} gastos`)));
  const selects = v.conceptos.map((c) => el('select', { 'aria-label': `Categoría de ${c.concepto}`, 'data-concepto': normalizar(c.concepto) }, v.categorias.map((x) => el('option', { value: x, selected: x === c.categoria }, x))));
  const filasConceptos = v.conceptos.map((c, i) => el('tr', {}, el('td', {}, c.concepto), el('td', { class: 'num suave' }, `${c.meses} ${c.meses === 1 ? 'mes' : 'meses'}`), el('td', { class: 'col-categoria' }, selects[i])));
  const boton = el('button', { type: 'button' }, 'Importar los meses tildados');
  boton.addEventListener('click', () => conBoton(boton, async () => {
    const meses = tildes.filter((t) => t.checked).map((t) => t.value);
    if (!meses.length) { aviso('Tildá al menos un mes.', 'error'); return; }
    const categorias = Object.fromEntries(selects.map((x) => [x.dataset.concepto, x.value]));
    const r = await api('POST', '/plataforma/finanzas/importar', { archivo: contenido, meses, categorias });
    aviso(`Listo: ${r.meses} ${r.meses === 1 ? 'mes' : 'meses'} importados (${r.movimientos} movimientos${r.reemplazados ? `, reemplacé ${r.reemplazados} de antes` : ''}).`);
    await cargar();
  }));
  return el('div', {},
    el('h3', {}, 'Meses que encontré'),
    el('div', { class: 'tabla-scroll' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, ''), el('th', {}, 'Mes'), el('th', { class: 'num' }, 'Entró'), el('th', { class: 'num' }, 'Gastos'), el('th', {}, ''))), el('tbody', {}, filasMeses))),
    el('h3', {}, 'Categoría de cada gasto'),
    el('p', { class: 'sub' }, 'Te propongo una; cambiala si no va. Se aplica a todos los meses.'),
    el('div', { class: 'tabla-scroll' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, 'Concepto'), el('th', { class: 'num' }, 'Aparece en'), el('th', {}, 'Categoría'))), el('tbody', {}, filasConceptos))),
    el('div', { class: 'acciones' }, boton));
}

// ---------- El año ----------
let anioVista = Number(mes.slice(0, 4));
const corto = (n) => {
  const a = Math.abs(n || 0);
  const f = (v, d) => new Intl.NumberFormat('es-AR', { maximumFractionDigits: d }).format(v);
  return a >= 1e6 ? `${n < 0 ? '−' : ''}${f(a / 1e6, 2)} M` : a >= 1e3 ? `${n < 0 ? '−' : ''}${f(a / 1e3, 0)} mil` : a ? f(n, 0) : '—';
};
const pctCambio = (v) => (v == null ? '' : `${v > 0 ? '+' : ''}${new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 }).format(v * 100)} %`);
const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

function seccionAnual() {
  const sec = el('section', { class: 'seccion' }, el('h2', {}, `El año ${anioVista}`), el('p', { class: 'suave' }, 'Cargando…'));
  dibujarAnual(sec);
  return sec;
}

async function dibujarAnual(sec) {
  let a;
  try { a = await api('GET', `/plataforma/finanzas/anual?anio=${anioVista}`); } catch (e) { poner(vaciar(sec), el('h2', {}, `El año ${anioVista}`), el('p', { class: 'suave' }, e.message)); return; }
  const antes = el('button', { type: 'button', class: 'secundario chico', 'aria-label': 'Año anterior' }, '‹');
  const despues = el('button', { type: 'button', class: 'secundario chico', 'aria-label': 'Año siguiente', disabled: anioVista >= Number(hoyMes().slice(0, 4)) }, '›');
  antes.addEventListener('click', () => { anioVista -= 1; dibujarAnual(sec); });
  despues.addEventListener('click', () => { anioVista += 1; dibujarAnual(sec); });
  const previo = a.anio - 1;
  const comparar = (k, bueno) => {
    if (!a.conDatosAnterior) return '';
    const v = a.variacion[k];
    return v == null ? '' : ` · ${pctCambio(v)} vs ${previo}${bueno != null ? (bueno(v) ? ' ✓' : '') : ''}`;
  };
  const resumen = el('div', { class: 'anual-totales' },
    el('div', {}, el('span', { class: 'suave' }, 'Entró'), el('strong', { class: 'texto-ganado' }, plata(a.totales.ingresos)), el('span', { class: 'suave chico-texto' }, comparar('ingresos'))),
    el('div', {}, el('span', { class: 'suave' }, 'Se gastó'), el('strong', {}, plata(a.totales.gastos)), el('span', { class: 'suave chico-texto' }, comparar('gastos'))),
    el('div', {}, el('span', { class: 'suave' }, 'Resultado'), el('strong', { class: a.totales.resultado < 0 ? 'texto-perdido' : 'texto-ganado' }, plata(a.totales.resultado)),
      el('span', { class: 'suave chico-texto' }, a.conDatosAnterior ? ` · ${previo}: ${plata(a.anteriores.resultado)}` : '')));
  const cab = el('tr', {}, el('th', {}, 'Categoría'), MESES_CORTOS.map((m) => el('th', { class: 'num' }, m)), el('th', { class: 'num' }, 'Total'),
    a.conDatosAnterior ? [el('th', { class: 'num' }, String(previo)), el('th', { class: 'num' }, 'Cambio')] : null);
  const celdasMes = (valores) => valores.map((v, i) => el('td', { class: `num ${a.meses[i].futuro ? 'suave' : ''}` }, a.meses[i].futuro ? '' : corto(v)));
  const filaIngresos = el('tr', { class: 'fila-ingresos' }, el('td', {}, el('strong', {}, 'Ingresos')), celdasMes(a.meses.map((m) => m.ingresos)),
    el('td', { class: 'num texto-ganado' }, el('strong', {}, corto(a.totales.ingresos))),
    a.conDatosAnterior ? [el('td', { class: 'num suave' }, corto(a.anteriores.ingresos)), el('td', { class: 'num' }, pctCambio(a.variacion.ingresos))] : null);
  const filas = a.categorias.map((c) => el('tr', {}, el('td', {}, c.categoria), celdasMes(c.porMes), el('td', { class: 'num' }, el('strong', {}, corto(c.total))),
    a.conDatosAnterior ? [el('td', { class: 'num suave' }, corto(c.anterior)), el('td', { class: `num ${c.variacion > 0.1 ? 'texto-perdido' : c.variacion < -0.1 ? 'texto-ganado' : ''}` }, pctCambio(c.variacion) || (c.anterior ? '' : 'nuevo'))] : null));
  const filaGastos = el('tr', { class: 'fila-total' }, el('td', {}, el('strong', {}, 'Gastos')), celdasMes(a.meses.map((m) => m.gastos)), el('td', { class: 'num' }, el('strong', {}, corto(a.totales.gastos))),
    a.conDatosAnterior ? [el('td', { class: 'num suave' }, corto(a.anteriores.gastos)), el('td', { class: 'num' }, pctCambio(a.variacion.gastos))] : null);
  const filaResultado = el('tr', { class: 'fila-total' }, el('td', {}, el('strong', {}, 'Resultado')), a.meses.map((m) => el('td', { class: `num ${m.futuro || !m.conDatos ? '' : m.resultado < 0 ? 'texto-perdido' : 'texto-ganado'}` }, m.futuro ? '' : corto(m.resultado))),
    el('td', { class: `num ${a.totales.resultado < 0 ? 'texto-perdido' : 'texto-ganado'}` }, el('strong', {}, corto(a.totales.resultado))),
    a.conDatosAnterior ? [el('td', { class: 'num suave' }, corto(a.anteriores.resultado)), el('td', {})] : null);
  poner(vaciar(sec),
    el('div', { class: 'encabezado-seccion' }, el('h2', {}, `El año ${a.anio}`), el('div', { class: 'acciones navegar-mes' }, antes, el('strong', {}, String(a.anio)), despues)),
    el('p', { class: 'sub' }, a.conDatosAnterior
      ? `Total por categoría, mes a mes. El cambio compara solo los meses con datos en los dos años (${a.mesesPares.map((m) => MESES_CORTOS[Number(m.slice(5, 7)) - 1]).join(', ')}): la columna ${previo} es lo de esos meses. En rojo, lo que subió más de un 10 %.`
      : `Total por categoría, mes a mes. No hay datos de ${previo} para comparar (podés importarlos desde tu planilla de Excel).`),
    resumen,
    el('div', { class: 'tabla-scroll' }, el('table', { class: 'tabla-anual' }, el('thead', {}, cab), el('tbody', {}, filaIngresos, filas, filaGastos, filaResultado))));
}

function dibujar() {
  const anterior = el('button', { type: 'button', class: 'secundario chico', 'aria-label': 'Mes anterior' }, '‹');
  const siguiente = el('button', { type: 'button', class: 'secundario chico', 'aria-label': 'Mes siguiente', disabled: mes >= hoyMes() }, '›');
  anterior.addEventListener('click', () => { mes = sumarMes(mes, -1); cargar(); });
  siguiente.addEventListener('click', () => { mes = sumarMes(mes, 1); cargar(); });
  const otras = datos.monedas.filter((m) => m.moneda !== 'ARS' && (m.ingresos || m.gastos));
  poner(vaciar(app),
    el('div', { class: 'encabezado' },
      el('div', {}, el('h1', {}, 'Finanzas'),
        el('p', { class: 'sub' }, 'Tus ingresos y gastos. También podés anotarlos hablándole a Leti: "gasté 15000 en el super" o "cobré 200000 de la granja".')),
      el('div', { class: 'acciones navegar-mes' }, anterior, el('strong', {}, nombreMes(mes).replace(/^./, (c) => c.toUpperCase())), siguiente)),
    indicadores(),
    otras.length ? el('p', { class: 'sub' }, otras.map((o) => `En ${o.moneda}: ingresos ${plata(o.ingresos, o.moneda)}, gastos ${plata(o.gastos, o.moneda)}.`).join(' ')) : null,
    el('section', { class: 'seccion' }, graficoFinanzas(datos, (n) => plata(n))),
    seccionAnual(),
    el('div', { class: 'grilla dos' },
      el('section', { class: 'seccion' }, el('h2', {}, 'En qué se va la plata'), categorias()),
      seccionFijos()),
    seccionTarjetas(),
    seccionMovimientos(),
    seccionExcel());
}

await cargar();
