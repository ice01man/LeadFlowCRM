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
  const casilla = el('input', { type: 'checkbox', 'aria-label': `Marcar como hecha: ${x.titulo}`, disabled: x.origen === 'plan', title: x.origen === 'plan' ? 'Las tareas del plan se completan desde el plan del cliente (o pidiéndoselo a Leti)' : '' });
  casilla.addEventListener('change', () => conBoton(casilla, async () => { await api('PUT', `/plataforma/leti/agenda/${x.id}`, { estado: 'hecha' }); aviso('¡Hecho!'); dibujar(); }));
  const extra = [];
  if (x.origen !== 'plan') {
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
      x.origen === 'plan' ? el('span', { class: 'etiqueta' }, 'plan') : null),
    el('div', { class: 'agenda-acciones' }, ...extra));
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
    el('p', { class: 'sub' }, 'Lo que agendás acá o con Leti, y tus tareas de los planes de consultoría. También podés decirle a Leti "pasá … al lunes" o "ya llamé a …".'))),
  el('section', { class: 'seccion' }, formularioAlta()),
  cuerpo);
await dibujar();
