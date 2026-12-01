// Leti: la asistente personal del consultor. Responde desde la PC de IA, que queda escuchando todo el tiempo.
import { el, irA, poner, vaciar, sesion, barra, aviso, conBoton, parametro } from './ui.js';
import { api } from './api.js';
import { textoRico } from './textoRico.js';

const s = await sesion();
if (!s.esSuperadmin) await irA('/inicio');
barra(s, '/leti');

const nombre = (s.usuario.nombre || '').split(/\s+/)[0];
const tactil = matchMedia('(pointer: coarse)').matches;
const SUGERENCIAS = [
  'Explicame el punto de equilibrio con un ejemplo de un comercio',
  'Ayudame a escribir un mail para pedirle una reunión a un cliente',
  'Armame un plan de estudio para esta semana',
];

let estado = await api('GET', '/plataforma/leti');
let actual = null;          // { conversacion, mensajes }
let sondeo = null;

const app = vaciar(document.getElementById('app'));
const chip = el('span', { class: 'semaforo' });
const listaConv = el('nav', { class: 'leti-conversaciones', 'aria-label': 'Conversaciones' });
const hilo = el('div', { class: 'leti-hilo', 'aria-live': 'polite' });
const entrada = el('textarea', { id: 'leti-texto', rows: '1', maxlength: '2000', placeholder: `Escribile a Leti…${tactil ? '' : ' (Enter envía, Shift+Enter baja de línea)'}`, 'aria-label': 'Mensaje para Leti' });
const enviar = el('button', { type: 'submit', class: 'chico' }, 'Enviar');
const formulario = el('form', { class: 'leti-escribir' }, entrada, enviar);
const panelConv = el('aside', { class: 'leti-lateral', id: 'leti-lateral' });
const verConv = el('button', { type: 'button', class: 'secundario chico solo-movil', 'aria-controls': 'leti-lateral', 'aria-expanded': 'false' }, 'Conversaciones');

function dibujarEstado() {
  const l = estado.leti;
  chip.className = `semaforo ${l.estado === 'disponible' ? 'verde' : l.estado === 'no_disponible' ? 'rojo' : ''}`;
  chip.textContent = l.estado === 'disponible' ? `Leti está disponible${estado.modelo ? ` · ${estado.modelo}` : ''}` : l.texto;
}

function dibujarLista() {
  const nueva = el('button', { type: 'button', class: 'chico' }, 'Nueva conversación');
  nueva.addEventListener('click', () => { abrir(null); cerrarLista(); });
  poner(vaciar(listaConv), nueva, estado.conversaciones.length
    ? el('ul', {}, estado.conversaciones.map((c) => el('li', {},
      el('a', { href: `/leti?c=${c._id}`, class: actual?.conversacion?._id === c._id ? 'activa' : '', 'aria-current': actual?.conversacion?._id === c._id ? 'page' : false,
        onclick: (ev) => { ev.preventDefault(); abrir(c._id); cerrarLista(); } }, c.titulo))))
    : el('p', { class: 'suave chico-texto' }, 'Todavía no hay conversaciones.'));
}

function burbuja(m) {
  if (m.rol === 'usuario') return el('div', { class: 'leti-msg propio' }, el('div', { class: 'leti-texto' }, m.texto));
  if (m.estado === 'pendiente') {
    const disponible = estado.leti.estado === 'disponible';
    return el('div', { class: 'leti-msg leti' }, el('div', { class: 'leti-quien' }, 'Leti'),
      el('div', { class: 'leti-pensando' }, el('span', { class: 'puntos', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')),
        disponible ? 'Pensando… en la PC puede tardar hasta un minuto.' : 'La PC no está conectada: Leti responde apenas vuelva.'));
  }
  if (m.estado === 'error') {
    const reintentar = el('button', { type: 'button', class: 'secundario chico' }, 'Reintentar');
    reintentar.addEventListener('click', () => conBoton(reintentar, async () => {
      actual = await api('POST', `/plataforma/leti/conversaciones/${actual.conversacion._id}/reintentar`);
      dibujarHilo();
    }));
    return el('div', { class: 'leti-msg leti error' }, el('div', { class: 'leti-quien' }, 'Leti'),
      el('p', {}, `No pude responder: ${m.error || 'la PC no contestó'}.`), reintentar);
  }
  return el('div', { class: 'leti-msg leti' }, el('div', { class: 'leti-quien' }, 'Leti', m.segundos ? el('span', { class: 'suave' }, ` · ${m.segundos} s`) : null),
    el('div', { class: 'leti-texto' }, textoRico(m.texto)));
}

function bienvenida() {
  return el('div', { class: 'leti-bienvenida' },
    el('h2', {}, `Hola${nombre ? `, ${nombre}` : ''}. Soy Leti.`),
    el('p', { class: 'sub' }, 'Preguntame lo que necesites: explicaciones, textos para clientes, ideas o cuentas. Respondo desde tu PC, así que lo que hablamos queda en casa.'),
    el('div', { class: 'leti-sugerencias' }, SUGERENCIAS.map((t) => el('button', { type: 'button', class: 'secundario chico', onclick: () => { entrada.value = t; entrada.focus(); ajustar(); } }, t))));
}

function dibujarHilo() {
  const msgs = actual?.mensajes || [];
  poner(vaciar(hilo), msgs.length ? msgs.map(burbuja) : bienvenida());
  hilo.scrollTop = hilo.scrollHeight;
  const esperando = msgs.some((m) => m.estado === 'pendiente');
  entrada.disabled = esperando;
  enviar.disabled = esperando;
  clearTimeout(sondeo);
  if (esperando) sondeo = setTimeout(refrescar, 2000);
  else if (!tactil) entrada.focus();
  zonaBorrar.hidden = !actual?.conversacion;
  dibujarLista();
}

async function refrescar() {
  if (!actual?.conversacion) return;
  try { actual = await api('GET', `/plataforma/leti/conversaciones/${actual.conversacion._id}`); } catch { /* reintenta en el próximo ciclo */ }
  dibujarHilo();
}

async function abrir(id) {
  clearTimeout(sondeo);
  actual = id ? await api('GET', `/plataforma/leti/conversaciones/${id}`).catch(() => null) : null;
  history.replaceState(null, '', actual ? `/leti?c=${actual.conversacion._id}` : '/leti');
  dibujarHilo();
}

function ajustar() {
  entrada.style.height = 'auto';
  entrada.style.height = `${Math.min(entrada.scrollHeight, 200)}px`;
}
entrada.addEventListener('input', ajustar);
entrada.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && !ev.shiftKey && !tactil) { ev.preventDefault(); formulario.requestSubmit(); }
});
formulario.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const texto = entrada.value.trim();
  if (!texto) return;
  conBoton(enviar, async () => {
    actual = await api('POST', '/plataforma/leti/mensajes', { conversacionId: actual?.conversacion?._id, texto });
    entrada.value = '';
    ajustar();
    if (!estado.conversaciones.some((c) => c._id === actual.conversacion._id)) estado.conversaciones.unshift(actual.conversacion);
    history.replaceState(null, '', `/leti?c=${actual.conversacion._id}`);
    dibujarHilo();
  });
});

function cerrarLista() { panelConv.classList.remove('abierto'); verConv.setAttribute('aria-expanded', 'false'); }
verConv.addEventListener('click', () => {
  const abierto = panelConv.classList.toggle('abierto');
  verConv.setAttribute('aria-expanded', String(abierto));
});

// Personalidad: indicaciones propias que Leti tiene en cuenta siempre.
const indicaciones = el('textarea', { id: 'leti-indicaciones', rows: '4', maxlength: '2000', placeholder: 'Por ejemplo: llamame Pau; cuando te pida un mail, dame dos versiones; estudio Análisis de Sistemas en ESBA.' });
indicaciones.value = estado.instrucciones || '';
const guardar = el('button', { type: 'button', class: 'chico' }, 'Guardar');
guardar.addEventListener('click', () => conBoton(guardar, async () => {
  await api('PUT', '/plataforma/leti', { instrucciones: indicaciones.value });
  aviso('Leti va a tener en cuenta tus indicaciones desde el próximo mensaje.');
}));
const borrar = el('button', { type: 'button', class: 'peligro chico' }, 'Borrar esta conversación');
const zonaBorrar = el('div', { class: 'acciones' }, borrar);
borrar.addEventListener('click', () => conBoton(borrar, async () => {
  if (!actual?.conversacion) return;
  if (!confirm(`¿Borrar "${actual.conversacion.titulo}"? No se puede deshacer.`)) return;
  await api('DELETE', `/plataforma/leti/conversaciones/${actual.conversacion._id}`);
  estado.conversaciones = estado.conversaciones.filter((c) => c._id !== actual.conversacion._id);
  aviso('Conversación borrada.');
  abrir(null);
}));

poner(panelConv, listaConv,
  el('details', { class: 'leti-ajustes' }, el('summary', {}, 'Personalidad de Leti'),
    el('label', { for: 'leti-indicaciones' }, 'Indicaciones que tiene en cuenta siempre'), indicaciones,
    el('div', { class: 'acciones' }, guardar)),
  zonaBorrar);

poner(app,
  el('div', { class: 'encabezado' },
    el('div', {}, el('h1', {}, 'Leti'), el('p', { class: 'sub' }, chip)),
    el('div', { class: 'acciones' }, verConv)),
  el('div', { class: 'leti-pantalla' }, panelConv, el('section', { class: 'leti-chat' }, hilo, formulario)));

dibujarEstado();
await abrir(parametro('c'));
setInterval(async () => {
  try { estado = { ...estado, ...(await api('GET', '/plataforma/leti')), conversaciones: estado.conversaciones }; dibujarEstado(); } catch { /* sin red: se vuelve a intentar */ }
}, 30e3);
