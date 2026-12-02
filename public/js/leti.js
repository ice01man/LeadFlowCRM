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

// Dictado por voz: lo hace el navegador (Chrome, Edge y Android). En los que no lo tienen, el botón no aparece.
const Reconocimiento = window.SpeechRecognition || window.webkitSpeechRecognition;
const microfono = Reconocimiento ? el('button', { type: 'button', class: 'secundario chico leti-mic', 'aria-pressed': 'false', title: 'Dictar por voz' }, 'Dictar') : null;
let escuchando = null;
function frenarDictado() { try { escuchando?.stop(); } catch { /* ya estaba frenado */ } }
microfono?.addEventListener('click', () => {
  if (escuchando) { frenarDictado(); return; }
  const r = new Reconocimiento();
  r.lang = 'es-AR';
  r.continuous = true;
  r.interimResults = false;
  const base = entrada.value.trim();
  let dicho = '';
  r.onresult = (ev) => {
    for (let i = ev.resultIndex; i < ev.results.length; i += 1) if (ev.results[i].isFinal) dicho += `${ev.results[i][0].transcript.trim()} `;
    entrada.value = [base, dicho.trim()].filter(Boolean).join(' ');
    ajustar();
  };
  r.onerror = (ev) => {
    const motivos = {
      'not-allowed': 'El micrófono está bloqueado. Permitilo en el candado de la barra de direcciones (o lo bloquea una política del equipo).',
      'service-not-allowed': 'El navegador no permite usar el servicio de dictado en este equipo (puede ser una política de la empresa).',
      network: 'El dictado no pudo conectarse con el servicio de voz del navegador (en Chrome, los servidores de Google). Puede estar bloqueado por la red o el antivirus.',
      'audio-capture': 'No se encontró un micrófono en este dispositivo.',
      'no-speech': 'No te escuché. Tocá "Dictar" y hablá de nuevo.',
      'language-not-supported': 'El navegador no tiene dictado en español.',
      aborted: '',
    };
    const texto = motivos[ev.error] ?? `No se pudo dictar (error: ${ev.error}).`;
    if (texto) aviso(texto, 'error');
  };
  r.onend = () => { escuchando = null; microfono.textContent = 'Dictar'; microfono.setAttribute('aria-pressed', 'false'); microfono.classList.remove('activo'); entrada.focus(); };
  try { r.start(); } catch (e) { aviso(`No se pudo iniciar el dictado: ${e.message}`, 'error'); return; }
  escuchando = r;
  microfono.textContent = 'Frenar';
  microfono.setAttribute('aria-pressed', 'true');
  microfono.classList.add('activo');
});

// Leer en voz alta: también lo hace el navegador, con la voz en español que tenga instalada.
const puedeHablar = 'speechSynthesis' in window;
// Voces femeninas conocidas en español (Windows, Edge, Chrome, Android, Apple). Se prefieren en ese orden.
const FEMENINAS = /elena|tomas?a|sabina|helena|laura|paulina|m[oó]nica|dalia|luc[ií]a|elvira|paloma|isabela|marisol|camila|valentina|francisca|catalina|ximena|larissa|google espa[nñ]ol/i;
let vozElegida = '';
try { vozElegida = localStorage.getItem('leti-voz') || ''; } catch { /* sin almacenamiento */ }
const vocesEspanol = () => speechSynthesis.getVoices().filter((v) => v.lang?.toLowerCase().startsWith('es'));
function vozEspanol() {
  const voces = vocesEspanol();
  if (vozElegida) { const v = voces.find((x) => x.name === vozElegida); if (v) return v; }
  const femenina = (lista) => lista.find((v) => FEMENINAS.test(v.name));
  return femenina(voces.filter((v) => v.lang === 'es-AR')) || femenina(voces.filter((v) => /es-(419|US|MX)/.test(v.lang))) || femenina(voces)
    || voces.find((v) => v.lang === 'es-AR') || voces[0];
}
function textoPlano(t) { return String(t).replace(/```[\s\S]*?```/g, ' ').replace(/[*#`>_]/g, '').replace(/^\s*[-•]\s+/gm, '').replace(/\s+/g, ' ').trim(); }
function leer(texto, boton) {
  if (speechSynthesis.speaking) { speechSynthesis.cancel(); if (boton?.dataset.hablando) return; }
  const u = new SpeechSynthesisUtterance(textoPlano(texto));
  u.lang = 'es-AR';
  const voz = vozEspanol();
  if (voz) u.voice = voz;
  document.querySelectorAll('[data-hablando]').forEach((b) => { delete b.dataset.hablando; b.textContent = 'Escuchar'; });
  if (boton) { boton.dataset.hablando = '1'; boton.textContent = 'Callar'; }
  u.onend = () => { if (boton) { delete boton.dataset.hablando; boton.textContent = 'Escuchar'; } };
  speechSynthesis.speak(u);
}
let leerSolo = false;
try { leerSolo = localStorage.getItem('leti-leer') === '1'; } catch { /* sin almacenamiento */ }
const leidos = new Set();

const formulario = el('form', { class: 'leti-escribir' }, entrada, microfono, enviar);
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
        !disponible ? 'La PC no está conectada: Leti responde apenas vuelva.' : m.accion === 'interpretando' ? 'Entendiendo el pedido…' : m.accion ? 'Haciéndolo en la PC…' : 'Pensando… en la PC puede tardar hasta un minuto.'));
  }
  if (m.estado === 'error') {
    const reintentar = el('button', { type: 'button', class: 'secundario chico' }, 'Reintentar');
    reintentar.addEventListener('click', () => conBoton(reintentar, async () => {
      actual = await api('POST', `/plataforma/leti/conversaciones/${actual.conversacion._id}/reintentar`, { biblioteca: usoBiblioteca });
      dibujarHilo();
    }));
    return el('div', { class: 'leti-msg leti error' }, el('div', { class: 'leti-quien' }, 'Leti'),
      el('p', {}, `No pude responder: ${m.error || 'la PC no contestó'}.`), reintentar);
  }
  const escuchar = puedeHablar ? el('button', { type: 'button', class: 'enlace leti-escuchar' }, 'Escuchar') : null;
  escuchar?.addEventListener('click', () => leer(m.texto, escuchar));
  const fuentes = (m.fuentes || []).length
    ? el('p', { class: 'leti-fuentes' }, 'Fuentes: ', m.fuentes.map((f, i) => [i ? ' · ' : '', el('span', { title: f.materia }, `${f.archivo}${f.pagina ? `, p. ${f.pagina}` : ''}`)]).flat())
    : null;
  return el('div', { class: 'leti-msg leti' }, el('div', { class: 'leti-quien' }, 'Leti', m.segundos ? el('span', { class: 'suave' }, ` · ${m.segundos} s`) : null, escuchar),
    el('div', { class: 'leti-texto' }, textoRico(m.texto)), fuentes);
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
  const pendientes = new Set((actual.mensajes || []).filter((m) => m.estado === 'pendiente').map((m) => m._id));
  try { actual = await api('GET', `/plataforma/leti/conversaciones/${actual.conversacion._id}`); } catch { /* reintenta en el próximo ciclo */ }
  dibujarHilo();
  // Si está activado "leer las respuestas", Leti habla apenas llega lo que estaba esperando.
  const nueva = (actual.mensajes || []).find((m) => pendientes.has(m._id) && m.estado === 'listo');
  if (nueva?.accion === 'crm') dibujarAgenda();
  if (nueva?.accion) api('GET', '/plataforma/leti').then((e) => { estado.recuerdos = e.recuerdos; estado.frases = e.frases; dibujarAprendido(); }).catch(() => {});
  if (nueva && leerSolo && puedeHablar && !leidos.has(nueva._id)) { leidos.add(nueva._id); leer(nueva.texto); }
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
  frenarDictado();
  const texto = entrada.value.trim();
  if (!texto) return;
  conBoton(enviar, async () => {
    actual = await api('POST', '/plataforma/leti/mensajes', { conversacionId: actual?.conversacion?._id, texto, biblioteca: usoBiblioteca });
    entrada.value = '';
    ajustar();
    if (!estado.conversaciones.some((c) => c._id === actual.conversacion._id)) estado.conversaciones.unshift(actual.conversacion);
    history.replaceState(null, '', `/leti?c=${actual.conversacion._id}`);
    dibujarHilo();
    if (actual.mensajes.at(-1)?.accion === 'crm') dibujarAgenda();
    if (actual.mensajes.at(-1)?.accion === 'recuerdo') api('GET', '/plataforma/leti').then((e) => { estado.recuerdos = e.recuerdos; dibujarAprendido(); }).catch(() => {});
  });
});

function cerrarLista() { panelConv.classList.remove('abierto'); verConv.setAttribute('aria-expanded', 'false'); }
verConv.addEventListener('click', () => {
  const abierto = panelConv.classList.toggle('abierto');
  verConv.setAttribute('aria-expanded', String(abierto));
});

// Biblioteca: qué materia usar para responder (se guarda en este dispositivo).
let usoBiblioteca = 'auto';
try { usoBiblioteca = localStorage.getItem('leti-biblioteca') || 'auto'; } catch { /* sin almacenamiento */ }
const selectorBiblioteca = el('select', { id: 'leti-biblioteca' });
const estadoBiblioteca = el('p', { class: 'suave chico-texto' });
function dibujarBiblioteca() {
  const b = estado.biblioteca;
  const materias = b?.materias || [];
  if (usoBiblioteca !== 'auto' && usoBiblioteca !== 'no' && !materias.some((m) => m.nombre === usoBiblioteca)) usoBiblioteca = 'auto';
  poner(vaciar(selectorBiblioteca),
    el('option', { value: 'auto', selected: usoBiblioteca === 'auto' }, 'Buscar en toda la biblioteca'),
    materias.map((m) => el('option', { value: m.nombre, selected: usoBiblioteca === m.nombre }, `Solo ${m.nombre} (${m.documentos})`)),
    el('option', { value: 'no', selected: usoBiblioteca === 'no' }, 'No usar la biblioteca'));
  estadoBiblioteca.textContent = !b ? 'La PC todavía no informó su biblioteca (actualizá el trabajador).'
    : !b.documentos ? 'Vacía: copiá PDFs a la carpeta Biblioteca de la PC, una subcarpeta por materia.'
      : `${b.documentos} documento${b.documentos === 1 ? '' : 's'} en ${materias.length} materia${materias.length === 1 ? '' : 's'}${b.indexando ? ' · indexando…' : ''}${b.conError ? ` · ${b.conError} sin texto para buscar` : ''}.`;
}
selectorBiblioteca.addEventListener('change', () => {
  usoBiblioteca = selectorBiblioteca.value;
  try { localStorage.setItem('leti-biblioteca', usoBiblioteca); } catch { /* sin almacenamiento */ }
});

// Lo que Leti aprendió: recuerdos ("acordate que…") y frases de música. Se ven y se borran acá.
const listaRecuerdos = el('ul', { class: 'leti-aprendido' });
const listaFrases = el('ul', { class: 'leti-aprendido' });
const describirPedido = (p = {}) => ({ poner: `poner ${p.consulta || ''}`.trim(), abrir: 'abrir YouTube Music', pausa: 'pausar', seguir: 'seguir', siguiente: 'siguiente tema', anterior: 'tema anterior', volumen: `volumen ${p.valor ?? ''}`.trim(), cerrar: 'cerrar la música' }[p.accion] || p.accion);
function itemBorrable(texto, tipo, id) {
  const b = el('button', { type: 'button', class: 'enlace leti-borrar', 'aria-label': `Borrar: ${texto}` }, 'Borrar');
  b.addEventListener('click', () => conBoton(b, async () => {
    await api('DELETE', `/plataforma/leti/${tipo}/${id}`);
    estado[tipo] = estado[tipo].filter((x) => x._id !== id);
    dibujarAprendido();
  }));
  return el('li', {}, el('span', {}, texto), b);
}
function dibujarAprendido() {
  poner(vaciar(listaRecuerdos), estado.recuerdos?.length ? estado.recuerdos.map((r) => itemBorrable(r.texto, 'recuerdos', r._id))
    : el('li', { class: 'suave' }, 'Nada todavía. Decile "acordate que…".'));
  poner(vaciar(listaFrases), estado.frases?.length ? estado.frases.map((f) => itemBorrable(`"${f.ejemplo}" → ${describirPedido(f.pedido)}`, 'frases', f._id))
    : el('li', { class: 'suave' }, 'Ninguna todavía. Se aprenden solas cuando le pedís música con tus palabras.'));
}

// Agenda: lo agendado y las tareas de los planes que le tocan al consultor (se tilda para completar).
const listaAgenda = el('ul', { class: 'leti-agenda' });
const fmtAgenda = (x) => {
  if (!x.fecha) return 'sin fecha';
  const f = new Date(x.fecha);
  const dia = (d) => new Date(d.getTime() - 3 * 3600e3).toISOString().slice(0, 10);
  const hoy = dia(new Date());
  const op = { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'America/Argentina/Buenos_Aires', ...(x.conHora ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : {}) };
  return (dia(f) < hoy ? 'Atrasada · ' : '') + new Intl.DateTimeFormat('es-AR', op).format(f);
};
async function dibujarAgenda() {
  let items = [];
  try { items = await api('GET', '/plataforma/leti/agenda'); } catch { /* sin red */ }
  poner(vaciar(listaAgenda), items.length ? items.slice(0, 30).map((x) => {
    const casilla = el('input', { type: 'checkbox', 'aria-label': `Marcar como hecha: ${x.titulo}`, disabled: x.origen === 'plan' });
    casilla.addEventListener('change', async () => {
      try { await api('PUT', `/plataforma/leti/agenda/${x.id}`, { estado: 'hecha' }); dibujarAgenda(); } catch (e) { aviso(e.message, 'error'); casilla.checked = false; }
    });
    return el('li', {}, casilla, el('div', {}, el('span', {}, x.titulo), el('span', { class: 'suave chico-texto' }, ` ${fmtAgenda(x)}${x.cliente ? ` · ${x.cliente}` : ''}${x.origen === 'plan' ? ' · plan' : ''}`)));
  }) : el('li', { class: 'suave' }, 'Nada agendado. Decile a Leti "agendá llamar a … el jueves a las 10".'));
}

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

// Elegir la voz: se listan las voces en español que tiene este dispositivo (cambian según el navegador).
const selectorVoz = el('select', { id: 'leti-voz' });
function llenarVoces() {
  const voces = vocesEspanol();
  const automatica = vozEspanol();
  poner(vaciar(selectorVoz),
    el('option', { value: '' }, `Automática (femenina si hay)${automatica ? ` · ${automatica.name}` : ''}`),
    voces.map((v) => el('option', { value: v.name, selected: v.name === vozElegida }, `${v.name} (${v.lang})`)));
}
if (puedeHablar) {
  llenarVoces();
  speechSynthesis.addEventListener?.('voiceschanged', llenarVoces);
  selectorVoz.addEventListener('change', () => {
    vozElegida = selectorVoz.value;
    try { localStorage.setItem('leti-voz', vozElegida); } catch { /* sin almacenamiento */ }
    leer('Hola, soy Leti. Así suena mi voz.');
  });
}
const casillaLeer = el('input', { type: 'checkbox', id: 'leti-leer' });
casillaLeer.checked = leerSolo;
casillaLeer.addEventListener('change', () => {
  leerSolo = casillaLeer.checked;
  try { localStorage.setItem('leti-leer', leerSolo ? '1' : '0'); } catch { /* sin almacenamiento */ }
  if (!leerSolo && puedeHablar) speechSynthesis.cancel();
});
poner(panelConv, listaConv,
  el('details', { class: 'leti-ajustes', open: true }, el('summary', {}, 'Biblioteca'),
    el('label', { for: 'leti-biblioteca' }, 'Para responder, Leti busca en'), selectorBiblioteca, estadoBiblioteca),
  el('details', { class: 'leti-ajustes', open: true }, el('summary', {}, 'Agenda'), listaAgenda),
  el('details', { class: 'leti-ajustes' }, el('summary', {}, 'Lo que Leti sabe de vos'),
    el('p', { class: 'suave chico-texto' }, 'Lo que le pediste que recuerde:'), listaRecuerdos,
    el('p', { class: 'suave chico-texto' }, 'Frases de música que aprendió:'), listaFrases),
  el('details', { class: 'leti-ajustes' }, el('summary', {}, 'Personalidad de Leti'),
    el('label', { for: 'leti-indicaciones' }, 'Indicaciones que tiene en cuenta siempre'), indicaciones,
    el('div', { class: 'acciones' }, guardar),
    puedeHablar ? el('label', { class: 'leti-casilla' }, casillaLeer, 'Leer las respuestas en voz alta en este dispositivo') : null,
    puedeHablar ? el('label', { for: 'leti-voz' }, 'Voz de Leti en este dispositivo') : null,
    puedeHablar ? selectorVoz : null,
    Reconocimiento ? el('p', { class: 'suave chico-texto' }, 'El dictado y la voz los hace el navegador. En Chrome, el dictado pasa por los servidores de Google para convertir la voz en texto.') : null),
  zonaBorrar);

poner(app,
  el('div', { class: 'encabezado' },
    el('div', {}, el('h1', {}, 'Leti'), el('p', { class: 'sub' }, chip)),
    el('div', { class: 'acciones' }, verConv)),
  el('div', { class: 'leti-pantalla' }, panelConv, el('section', { class: 'leti-chat' }, hilo, formulario)));

dibujarEstado();
dibujarBiblioteca();
dibujarAprendido();
dibujarAgenda();
await abrir(parametro('c'));
setInterval(async () => {
  try { estado = { ...estado, ...(await api('GET', '/plataforma/leti')), conversaciones: estado.conversaciones }; dibujarEstado(); dibujarBiblioteca(); dibujarAprendido(); } catch { /* sin red: se vuelve a intentar */ }
}, 30e3);
