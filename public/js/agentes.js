// ARM: bandeja de acciones que proponen los agentes. Nada sale hacia un cliente sin aprobación.
import { el, irA, poner, vaciar, sesion, barra, aviso, conBoton, fecha, fechaHora, fechaInput, PRIORIDAD } from './ui.js';
import { api } from './api.js';
import { semaforoIA } from './agenteIA.js';

const s = await sesion();
if (s.esSuperadmin && !s.organizacion) await irA('/clientes');
if (s.usuario.rol !== 'admin') await irA('/inicio');
barra(s, '/agentes');

const app = vaciar(document.getElementById('app'));
let config = await api('GET', '/agentes/config');
let pestana = 'pendiente';

const TIPO = { crear_tarea: 'Tarea', reprogramar_tarea: 'Reprogramar', enviar_mensaje: 'Mensaje' };
const ESTADO = { ejecutada: 'Aplicada', rechazada: 'Descartada', error: 'No se pudo aplicar', pendiente: 'Pendiente' };
const NIVEL = { apagada: 'Apagada', aprobacion: 'Con aprobación', automatica: 'Automática' };

const estado = el('p', { class: 'sub' });
const pestanas = el('div', { class: 'pestanas', role: 'tablist' });
const cuerpo = el('div', { class: 'bandeja' });
const botonRevisar = el('button', { type: 'button', class: 'secundario' }, 'Revisar ahora');
botonRevisar.addEventListener('click', () => conBoton(botonRevisar, async () => {
  const r = await api('POST', '/agentes/correr');
  aviso(!r.activo ? 'Los agentes están apagados.' : r.nuevas ? `${r.nuevas} ${r.nuevas === 1 ? 'acción nueva' : 'acciones nuevas'}${r.automaticas ? ` (${r.automaticas} aplicadas solas)` : ''}.` : 'Nada nuevo por ahora.');
  config = await api('GET', '/agentes/config');
  await mostrar('pendiente');
}));

// El consultor ve el estado de su PC de IA; el admin del cliente no (es infraestructura del consultor).
const estadoPC = s.esSuperadmin ? await api('GET', '/plataforma/ia').catch(() => null) : null;
const usaPC = Boolean(estadoPC?.configurado && estadoPC.activo);

function dibujarEstado() {
  const partes = [
    config.activo ? `Última revisión: ${config.ultimaCorrida ? fechaHora(config.ultimaCorrida) : 'todavía no corrieron'}` : 'Los agentes están apagados.',
    usaPC ? 'Redacción con IA desde la PC del consultor.' : config.llm ? 'Redacción con IA activa.' : 'Redacción con plantillas del rubro (sin modelo de IA conectado).',
  ];
  poner(vaciar(estado), partes.join(' · '), estadoPC?.configurado ? el('span', {}, ' ', semaforoIA(estadoPC)) : null);
}

function dibujarPestanas(pendientes) {
  const p = (clave, texto) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(pestana === clave), class: pestana === clave ? 'activa' : '', onclick: () => mostrar(clave) }, texto);
  poner(vaciar(pestanas), p('pendiente', `Para revisar${pendientes !== undefined ? ` (${pendientes})` : ''}`), p('resueltas', 'Historial'), p('config', 'Cómo trabajan'));
}

async function mostrar(cual) {
  pestana = cual;
  poner(vaciar(cuerpo), el('p', { class: 'vacio' }, 'Cargando…'));
  if (cual === 'config') { dibujarPestanas(); return dibujarConfig(); }
  const r = await api('GET', `/agentes/bandeja?estado=${cual}`);
  if (r.corrida) config = await api('GET', '/agentes/config');
  dibujarEstado();
  dibujarPestanas(cual === 'pendiente' ? r.total : undefined);
  if (cual === 'pendiente') dibujarPendientes(r.items);
  else dibujarHistorial(r.items);
}

// ---------- Pendientes ----------
function enlaceEntidad(a) {
  const e = a.entidad || {};
  const contactoId = a.propuesta?.contactoId || (e.tipo === 'contacto' ? e.id : null);
  if (e.tipo === 'tarea') return el('a', { href: '/tareas' }, e.nombre);
  if (contactoId) return el('a', { href: `/contacto?id=${contactoId}` }, e.nombre);
  return el('span', {}, e.nombre);
}

function tarjeta(a, alResolver) {
  const p = a.propuesta || {};
  const edicion = {};
  const acciones = el('div', { class: 'acciones' });
  const zonaRechazo = el('div', { class: 'rechazo oculto' });
  let contenido;

  const aprobar = (boton, antes) => conBoton(boton, async () => {
    if (antes) antes();
    await api('POST', `/agentes/acciones/${a._id}/aprobar`, { edicion });
    aviso(a.tipo === 'enviar_mensaje' ? 'Mensaje registrado en la ficha del contacto.' : 'Listo, quedó aplicado.');
    alResolver();
  });

  if (a.tipo === 'enviar_mensaje') {
    const texto = el('textarea', { id: `m-${a._id}`, rows: 6, maxlength: 3000, 'aria-label': 'Mensaje' }, p.mensaje || '');
    texto.addEventListener('input', () => { edicion.mensaje = texto.value; });
    const asunto = p.canal === 'email' ? el('input', { id: `as-${a._id}`, value: p.asunto || '', maxlength: 150, 'aria-label': 'Asunto' }) : null;
    asunto?.addEventListener('input', () => { edicion.asunto = asunto.value; });
    const enlace = () => (p.canal === 'whatsapp'
      ? `https://wa.me/${p.destino}?text=${encodeURIComponent(texto.value)}`
      : `mailto:${p.destino}?subject=${encodeURIComponent(asunto?.value || '')}&body=${encodeURIComponent(texto.value)}`);
    const abrir = el('button', { type: 'button' }, p.canal === 'whatsapp' ? 'Abrir WhatsApp y registrar' : 'Abrir email y registrar');
    abrir.addEventListener('click', () => aprobar(abrir, () => window.open(enlace(), '_blank', 'noopener')));
    const soloRegistrar = el('button', { type: 'button', class: 'secundario' }, 'Ya lo envié');
    soloRegistrar.addEventListener('click', () => aprobar(soloRegistrar));
    contenido = el('div', { class: 'propuesta' },
      el('div', { class: 'canal' }, el('span', { class: 'etiqueta' }, p.canal === 'whatsapp' ? 'WhatsApp' : 'Email'), el('span', { class: 'suave' }, p.destino || 'sin destino'),
        p.redactadoConIA ? el('span', { class: 'etiqueta ia' }, 'Redactado con IA') : null,
        p.esperandoIA ? el('span', { class: 'etiqueta' }, 'La IA lo está mejorando') : null),
      asunto, texto);
    acciones.append(abrir, soloRegistrar);
  } else if (a.tipo === 'crear_tarea') {
    const titulo = el('input', { id: `t-${a._id}`, value: p.titulo || '', maxlength: 150, 'aria-label': 'Título de la tarea' });
    titulo.addEventListener('input', () => { edicion.titulo = titulo.value; });
    const vence = el('input', { id: `f-${a._id}`, type: 'date', value: fechaInput(p.fechaVencimiento), 'aria-label': 'Vence' });
    vence.addEventListener('change', () => { edicion.fechaVencimiento = vence.value; });
    contenido = el('div', { class: 'propuesta grilla-tarea' },
      el('div', { class: 'campo' }, el('label', { for: titulo.id }, 'Tarea'), titulo),
      el('div', { class: 'campo' }, el('label', { for: vence.id }, 'Vence'), vence),
      el('div', { class: 'campo' }, el('span', { class: 'etiqueta-campo' }, 'Prioridad'), el('span', {}, PRIORIDAD[p.prioridad] || 'Media')),
      p.descripcion ? el('p', { class: 'suave chico-texto ancho-completo' }, p.descripcion) : null);
    const ok = el('button', { type: 'button' }, 'Crear tarea');
    ok.addEventListener('click', () => aprobar(ok));
    acciones.append(ok);
  } else {
    const vence = el('input', { id: `f-${a._id}`, type: 'date', value: fechaInput(p.fechaVencimiento), 'aria-label': 'Nueva fecha' });
    vence.addEventListener('change', () => { edicion.fechaVencimiento = vence.value; });
    contenido = el('div', { class: 'propuesta grilla-tarea' },
      el('div', { class: 'campo' }, el('span', { class: 'etiqueta-campo' }, 'Vencía'), el('span', {}, fecha(p.fechaAnterior))),
      el('div', { class: 'campo' }, el('label', { for: vence.id }, 'Nueva fecha'), vence));
    const ok = el('button', { type: 'button' }, 'Reprogramar');
    ok.addEventListener('click', () => aprobar(ok));
    acciones.append(ok);
  }

  const motivo = el('input', { id: `r-${a._id}`, maxlength: 300, placeholder: 'Opcional: ayuda a que el agente proponga mejor' });
  const confirmar = el('button', { type: 'button', class: 'peligro chico' }, 'Descartar');
  confirmar.addEventListener('click', () => conBoton(confirmar, async () => {
    await api('POST', `/agentes/acciones/${a._id}/rechazar`, { motivo: motivo.value });
    aviso('Descartada. No se va a volver a proponer por un tiempo.');
    alResolver();
  }));
  poner(zonaRechazo, el('label', { for: motivo.id }, '¿Por qué no?'), el('div', { class: 'par' }, motivo, confirmar));
  const descartar = el('button', { type: 'button', class: 'secundario' }, 'Descartar…');
  descartar.addEventListener('click', () => { zonaRechazo.classList.toggle('oculto'); if (!zonaRechazo.classList.contains('oculto')) motivo.focus(); });
  acciones.append(descartar);

  return el('article', { class: `accion tipo-${a.tipo}` },
    el('header', {},
      el('span', { class: 'chip-agente' }, `${config.agentes[a.agente]?.nombre || a.agente} · ${TIPO[a.tipo] || a.tipo}`),
      el('h3', {}, a.titulo),
      el('p', { class: 'motivo' }, a.motivo, ' ', enlaceEntidad(a))),
    contenido, acciones, zonaRechazo);
}

function dibujarPendientes(items) {
  if (!items.length) {
    poner(vaciar(cuerpo), el('section', { class: 'seccion vacio-agentes' },
      el('h2', {}, 'Nada para revisar'),
      el('p', { class: 'sub' }, config.activo ? 'Los agentes revisan el CRM solos cada unas horas. Si querés, tocá "Revisar ahora".' : 'Los agentes están apagados: activalos en "Cómo trabajan".')));
    return;
  }
  const lista = el('div', { class: 'lista-acciones' });
  for (const a of items) {
    // Al resolver, la tarjeta se saca sin recargar la página.
    const nodo = tarjeta(a, () => {
      nodo.remove();
      if (!lista.children.length) mostrar('pendiente');
      else dibujarPestanas(lista.children.length);
    });
    lista.append(nodo);
  }
  poner(vaciar(cuerpo), lista);
}

// ---------- Historial ----------
function dibujarHistorial(items) {
  if (!items.length) { poner(vaciar(cuerpo), el('p', { class: 'vacio' }, 'Todavía no hay acciones resueltas.')); return; }
  poner(vaciar(cuerpo), el('section', { class: 'seccion' }, el('div', { class: 'tabla-scroll' }, el('table', {},
    el('thead', {}, el('tr', {}, el('th', {}, 'Cuándo'), el('th', {}, 'Acción'), el('th', {}, 'Resultado'), el('th', {}, 'Quién'))),
    el('tbody', {}, items.map((a) => el('tr', {},
      el('td', {}, fechaHora(a.resueltaEn)),
      el('td', {}, el('strong', {}, a.titulo), el('div', { class: 'suave chico-texto' }, `${config.agentes[a.agente]?.nombre || a.agente} · ${a.motivo}`)),
      el('td', {}, el('span', { class: `etiqueta ${a.estado === 'ejecutada' ? 'ok' : a.estado === 'error' ? 'mal' : ''}` }, a.automatica ? 'Aplicada sola' : a.editada ? 'Editada y aplicada' : ESTADO[a.estado]),
        a.motivoRechazo ? el('div', { class: 'suave chico-texto' }, a.motivoRechazo) : null,
        a.resultado?.error ? el('div', { class: 'suave chico-texto' }, a.resultado.error) : null),
      el('td', {}, a.resueltaPor))))))));
}

// ---------- Cómo trabajan ----------
async function dibujarConfig() {
  const est = await api('GET', '/agentes/estadisticas');
  const activo = el('input', { type: 'checkbox', id: 'arm-activo' });
  activo.checked = config.activo;
  const selects = {};
  const filasTipos = Object.entries(config.tipos).map(([tipo, def]) => {
    const sel = el('select', { id: `aut-${tipo}`, 'aria-label': `Autonomía: ${def.nombre}` },
      config.niveles.map((n) => el('option', { value: n, disabled: def.externa && n === 'automatica' }, NIVEL[n])));
    sel.value = config.autonomia[tipo];
    selects[tipo] = sel;
    return el('tr', {}, el('td', {}, def.nombre, def.externa ? el('div', { class: 'suave chico-texto' }, 'Sale hacia el cliente: siempre con aprobación.') : null), el('td', {}, sel));
  });
  const reglas = {};
  const filasReglas = Object.entries(config.definicionReglas).map(([k, def]) => {
    const i = el('input', { id: `regla-${k}`, type: 'number', min: def.min, max: def.max, step: 1, value: config.reglas[k], class: 'num' });
    reglas[k] = i;
    return el('tr', {}, el('td', {}, el('label', { for: i.id }, def.nombre)), el('td', { class: 'num' }, i));
  });
  const guardar = el('button', { type: 'button' }, 'Guardar');
  guardar.addEventListener('click', () => conBoton(guardar, async () => {
    config = await api('PUT', '/agentes/config', {
      activo: activo.checked,
      autonomia: Object.fromEntries(Object.entries(selects).map(([k, s2]) => [k, s2.value])),
      reglas: Object.fromEntries(Object.entries(reglas).map(([k, i]) => [k, Number(i.value)])),
    });
    aviso('Configuración guardada.');
    dibujarEstado();
  }));

  const pct = (x) => (x === null ? '—' : `${Math.round(x * 100)} %`);
  poner(vaciar(cuerpo),
    el('section', { class: 'seccion' },
      el('h2', {}, 'Agentes'),
      Object.values(config.agentes).map((a) => el('p', {}, el('strong', {}, a.nombre), ': ', a.descripcion)),
      el('label', { for: 'arm-activo', class: 'en-linea-check' }, activo, ' Agentes activos en esta organización')),
    el('section', { class: 'seccion' },
      el('h2', {}, 'Autonomía'),
      el('p', { class: 'sub' }, 'Con aprobación: espera a que alguien la revise. Automática: se aplica sola (solo cambios internos, como crear una tarea). Apagada: no se propone.'),
      el('div', { class: 'tabla-scroll' }, el('table', {}, el('tbody', {}, filasTipos)))),
    el('section', { class: 'seccion' },
      el('h2', {}, 'Reglas'),
      el('div', { class: 'tabla-scroll' }, el('table', {}, el('tbody', {}, filasReglas))),
      el('div', { class: 'acciones' }, guardar)),
    el('section', { class: 'seccion' },
      el('h2', {}, 'Lo que vienen aprendiendo'),
      el('p', { class: 'sub' }, `Últimos ${est.dias} días. Lo que se descarta deja de proponerse por un tiempo, y los motivos ayudan a ajustar las reglas.`),
      est.filas.length ? el('div', { class: 'tabla-scroll' }, el('table', {},
        el('thead', {}, el('tr', {}, el('th', {}, 'Acción'), el('th', { class: 'num' }, 'Aplicadas'), el('th', { class: 'num' }, 'Solas'), el('th', { class: 'num' }, 'Editadas'), el('th', { class: 'num' }, 'Descartadas'), el('th', { class: 'num' }, 'Aprobación'))),
        el('tbody', {}, est.filas.map((f) => el('tr', {},
          el('td', {}, `${config.agentes[f.agente]?.nombre || f.agente} · ${config.tipos[f.tipo]?.nombre || f.tipo}`),
          el('td', { class: 'num' }, f.ejecutadas), el('td', { class: 'num' }, f.automaticas), el('td', { class: 'num' }, f.editadas),
          el('td', { class: 'num' }, f.rechazadas), el('td', { class: 'num' }, pct(f.tasaAprobacion))))))) : el('p', { class: 'vacio' }, 'Todavía no hay acciones resueltas.'),
      est.motivosRechazo.length ? el('div', {}, el('h3', {}, 'Por qué se descartaron'), el('ul', {}, est.motivosRechazo.map((m) => el('li', {}, el('strong', {}, m.titulo), ': ', m.motivo)))) : null));
}

poner(app,
  el('div', { class: 'encabezado' },
    el('div', {}, el('h1', {}, 'Agentes'), estado),
    el('div', { class: 'acciones' }, botonRevisar)),
  el('p', { class: 'explicacion-arm' }, 'Los agentes revisan el CRM y proponen acciones. Nada sale hacia un cliente sin que alguien lo apruebe: el mensaje se abre listo en WhatsApp o en el email, y queda registrado en la ficha.'),
  pestanas, cuerpo);
dibujarEstado();
await mostrar('pendiente');
