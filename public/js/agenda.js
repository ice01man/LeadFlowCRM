// Agenda del consultor: lo que le pedís a Leti ("agendá …") y las tareas de los planes que te tocan.
import { el, irA, poner, vaciar, sesion, barra, aviso, conBoton, fechaInput } from './ui.js';
import { api } from './api.js';

const s = await sesion();
if (!s.esSuperadmin) await irA('/inicio');
barra(s, '/agenda');

const app = vaciar(document.getElementById('app'));
const cuerpo = el('div');
const DIA = 864e5;
const diaAR = (d) => new Date(new Date(d).getTime() - 3 * 3600e3).toISOString().slice(0, 10);
const hora = (d) => new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date(d));
const diaLargo = (d) => new Intl.DateTimeFormat('es-AR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date(d));

function grupo(x, hoy) {
  if (!x.fecha) return 'Sin fecha';
  const d = diaAR(x.fecha);
  if (d < hoy) return 'Atrasado';
  if (d === hoy) return 'Hoy';
  if (d === diaAR(Date.now() + DIA)) return 'Mañana';
  if (d <= diaAR(Date.now() + 7 * DIA)) return 'Esta semana';
  return 'Más adelante';
}
const ORDEN = ['Atrasado', 'Hoy', 'Mañana', 'Esta semana', 'Más adelante', 'Sin fecha'];

function formularioAlta() {
  const titulo = el('input', { name: 'titulo', placeholder: 'Qué hay que hacer (ej.: llamar a la granja)', required: true, maxlength: '200', 'aria-label': 'Qué hay que hacer' });
  const fecha = el('input', { name: 'fecha', type: 'date', value: fechaInput(new Date()), 'aria-label': 'Día' });
  const horaCampo = el('input', { name: 'hora', type: 'time', 'aria-label': 'Hora (opcional)' });
  const f = el('form', { class: 'fila-alta agenda-alta' }, titulo, fecha, horaCampo, el('button', { type: 'submit', class: 'chico' }, 'Agendar'));
  f.addEventListener('submit', (ev) => {
    ev.preventDefault();
    conBoton(f.querySelector('button'), async () => {
      const cuando = fecha.value ? new Date(`${fecha.value}T${horaCampo.value || '12:00'}:00-03:00`) : null;
      await api('POST', '/plataforma/leti/agenda', { titulo: titulo.value, fecha: cuando, conHora: Boolean(horaCampo.value) });
      titulo.value = ''; horaCampo.value = '';
      aviso('Agendado.');
      dibujar();
    });
  });
  return f;
}

function fila(x) {
  const soloLectura = x.origen === 'plan' || x.origen === 'google';
  const casilla = el('input', { type: 'checkbox', 'aria-label': `Marcar como hecha: ${x.titulo}`, disabled: soloLectura,
    title: x.origen === 'plan' ? 'Las tareas del plan se completan desde el plan del cliente (o pidiéndoselo a Leti)' : x.origen === 'google' ? 'Es un evento de tu Google Calendar: se maneja desde ahí' : '' });
  casilla.addEventListener('change', () => conBoton(casilla, async () => { await api('PUT', `/plataforma/leti/agenda/${x.id}`, { estado: 'hecha' }); aviso('¡Hecho!'); dibujar(); }));
  const extra = [];
  if (!soloLectura) {
    const mover = el('input', { type: 'date', value: x.fecha ? diaAR(x.fecha) : '', 'aria-label': `Cambiar el día de ${x.titulo}`, class: 'agenda-mover' });
    mover.addEventListener('change', () => conBoton(mover, async () => {
      const h = x.conHora ? hora(x.fecha) : '12:00';
      await api('PUT', `/plataforma/leti/agenda/${x.id}`, { fecha: mover.value ? new Date(`${mover.value}T${h}:00-03:00`) : null });
      dibujar();
    }));
    const quitar = el('button', { type: 'button', class: 'enlace leti-borrar' }, 'Quitar');
    quitar.addEventListener('click', () => conBoton(quitar, async () => { await api('PUT', `/plataforma/leti/agenda/${x.id}`, { estado: 'cancelada' }); dibujar(); }));
    extra.push(mover, quitar);
  }
  return el('li', { class: 'agenda-item' }, casilla,
    el('div', {}, el('span', {}, x.titulo),
      el('span', { class: 'suave chico-texto' }, ` ${x.fecha ? `${diaLargo(x.fecha)}${x.conHora ? ` · ${hora(x.fecha)}` : ''}` : ''}${x.cliente ? ` · ${x.cliente}` : ''}`),
      x.origen === 'plan' ? el('span', { class: 'etiqueta' }, 'plan') : x.origen === 'google' ? el('span', { class: 'etiqueta' }, 'Google') : null),
    el('div', { class: 'agenda-acciones' }, ...extra));
}

// ---------- Esperando tu OK: lo que Leti y los agentes no hacen sin tu aprobación ----------
const pendientesCaja = el('div');
const fechaCorta = (d) => new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date(d));

function botonAccion(texto, clase, accion) {
  const b = el('button', { type: 'button', class: clase }, texto);
  b.addEventListener('click', () => conBoton(b, async () => { await accion(); await Promise.all([dibujarPendientes(), dibujarRegistro()]); }));
  return b;
}

function filaPC(t) {
  return el('li', { class: 'agenda-item agenda-ok' },
    el('div', {},
      el('span', {}, t.accion === 'comando' ? (t.explicacion || 'Ejecutar un comando en la PC') : t.nombre),
      el('span', { class: 'suave chico-texto' }, ` · PC · ${fechaCorta(t.creada)}`),
      t.comando ? el('pre', { class: 'agenda-comando' }, t.comando) : null),
    el('div', { class: 'agenda-acciones' },
      botonAccion('Hacelo', 'chico', async () => { await api('POST', `/plataforma/leti/pc/${t.id}`, { decision: 'aprobar' }); aviso('Aprobado: la PC lo hace en un momento. El resultado te queda en el chat de Leti.'); }),
      t.accion === 'comando' ? botonAccion('Hacelo y la próxima sola', 'enlace', async () => { await api('POST', `/plataforma/leti/pc/${t.id}`, { decision: 'aprobar', aprender: true }); aviso('Aprobado y aprendido.'); }) : null,
      botonAccion('No', 'enlace leti-borrar', async () => { await api('POST', `/plataforma/leti/pc/${t.id}`, { decision: 'rechazar' }); })));
}

function filaSeguimiento(x) {
  return el('li', { class: 'agenda-item agenda-ok' },
    el('div', {},
      el('span', {}, `${x.tipoTexto}: ${x.titulo}`),
      el('span', { class: 'suave chico-texto' }, ` · ${x.empresa}${x.motivo ? ` · ${x.motivo}` : ''}`),
      x.laApruebaLaEmpresa ? el('span', { class: 'suave chico-texto agenda-nota' }, 'Este mensaje lo aprueba y lo manda la empresa desde su bandeja.') : null),
    el('div', { class: 'agenda-acciones' },
      x.laApruebaLaEmpresa ? null : botonAccion('Aprobar', 'chico', async () => { await api('POST', `/plataforma/leti/seguimientos/${x.orgId}/${x.accionId}`, { decision: 'aprobar' }); aviso('Hecho.'); await dibujar(); }),
      botonAccion('Descartar', 'enlace leti-borrar', async () => { await api('POST', `/plataforma/leti/seguimientos/${x.orgId}/${x.accionId}`, { decision: 'descartar' }); })));
}

async function dibujarPendientes() {
  const { pc, seguimientos } = await api('GET', '/plataforma/leti/pendientes');
  const total = pc.length + seguimientos.length;
  poner(vaciar(pendientesCaja), total ? el('section', { class: 'seccion' },
    el('h2', { class: 'texto-alerta' }, `Esperando tu OK (${total})`),
    pc.length ? el('h3', {}, 'En la PC') : null,
    pc.length ? el('ul', { class: 'agenda-lista' }, pc.map(filaPC)) : null,
    seguimientos.length ? el('h3', {}, 'Seguimientos de tus empresas') : null,
    seguimientos.length ? el('ul', { class: 'agenda-lista' }, seguimientos.map(filaSeguimiento)) : null) : null);
}

// ---------- Registro: todo lo que Leti hizo en la PC ----------
const registroCaja = el('div');
async function dibujarRegistro() {
  const r = await api('GET', '/plataforma/leti/pc/registro');
  const filas = r.map((t) => el('tr', {},
    el('td', {}, fechaCorta(t.cuando)),
    el('td', {}, t.accion === 'comando' ? el('code', {}, t.comando) : `${t.nombre}${t.accion === 'instalar' && t.comando ? `: ${t.comando}` : ''}`),
    el('td', {}, t.modo || '—'),
    el('td', { class: t.estado === 'error' || (t.codigo !== null && t.codigo !== 0) ? 'texto-alerta' : '' },
      t.estado === 'rechazada' ? 'no se hizo' : t.estado === 'en_cola' ? 'en curso' : t.estado === 'error' || (t.codigo !== null && t.codigo !== 0) ? 'con error' : 'ok')));
  poner(vaciar(registroCaja), el('details', { class: 'seccion' },
    el('summary', {}, `Registro de la PC (${r.length})`),
    r.length ? el('div', { class: 'tabla-scroll' }, el('table', { class: 'tabla' },
      el('thead', {}, el('tr', {}, el('th', {}, 'Cuándo'), el('th', {}, 'Qué'), el('th', {}, 'Cómo se decidió'), el('th', {}, 'Resultado'))),
      el('tbody', {}, filas))) : el('p', { class: 'vacio' }, 'Leti todavía no hizo nada en la PC.')));
}

async function dibujar() {
  const items = await api('GET', '/plataforma/leti/agenda');
  const hoy = diaAR(Date.now());
  const grupos = new Map(ORDEN.map((g) => [g, []]));
  for (const x of items) grupos.get(grupo(x, hoy)).push(x);
  poner(vaciar(cuerpo), items.length
    ? ORDEN.filter((g) => grupos.get(g).length).map((g) => el('section', { class: 'seccion' },
      el('h2', { class: g === 'Atrasado' ? 'texto-alerta' : '' }, `${g} (${grupos.get(g).length})`),
      el('ul', { class: 'agenda-lista' }, grupos.get(g).map(fila))))
    : el('p', { class: 'vacio' }, 'No tenés nada agendado. Agregalo acá o decile a Leti "agendá llamar a … el jueves a las 10".'));
}

poner(app,
  el('div', { class: 'encabezado' }, el('div', {}, el('h1', {}, 'Agenda'),
    el('p', { class: 'sub' }, 'Lo que agendás acá o con Leti, tus tareas de los planes de consultoría y lo que Leti espera que apruebes. También podés decirle a Leti "pasá … al lunes" o "ya llamé a …".'))),
  pendientesCaja,
  el('section', { class: 'seccion' }, formularioAlta()),
  cuerpo,
  registroCaja);
await Promise.all([dibujarPendientes(), dibujar(), dibujarRegistro()]);
