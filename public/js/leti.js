// Leti: la asistente personal del consultor. Responde desde la PC de IA, que queda escuchando todo el tiempo.
import { el, irA, poner, vaciar, sesion, barra, aviso, conBoton, parametro } from './ui.js';
import { api } from './api.js';
import { textoRico } from './textoRico.js';
import { puedeHablar, leer } from './letiVoz.js';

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
const versiones = el('span', { class: 'suave chico-texto' });
const listaConv = el('nav', { class: 'leti-conversaciones', 'aria-label': 'Conversaciones' });
const hilo = el('div', { class: 'leti-hilo', 'aria-live': 'polite' });
const entrada = el('textarea', { id: 'leti-texto', rows: '1', maxlength: '2000', placeholder: `Escribile a Leti…${tactil ? '' : ' (Enter envía, Shift+Enter baja de línea)'}`, 'aria-label': 'Mensaje para Leti' });
const enviar = el('button', { type: 'submit', class: 'chico' }, 'Enviar');

// Dictado por voz: lo hace el navegador (Chrome, Edge y Android). En los que no lo tienen, el botón no aparece.
const Reconocimiento = window.SpeechRecognition || window.webkitSpeechRecognition;
// Adjuntar un documento: la PC lo guarda en su biblioteca y Leti lo usa para responder.
const EXT_ADJUNTO = '.pdf,.docx,.doc,.odt,.pptx,.xlsx,.csv,.txt,.md';
const elegirArchivo = el('input', { type: 'file', accept: EXT_ADJUNTO, class: 'oculto-visual', 'aria-hidden': 'true', tabindex: '-1' });
elegirArchivo.style.display = 'none';
const adjuntar = el('button', { type: 'button', class: 'secundario chico', title: 'Adjuntar un PDF, Word, Excel o texto para que Leti lo lea', 'aria-label': 'Adjuntar documento' }, '📎');
const microfono = Reconocimiento ? el('button', { type: 'button', class: 'secundario chico leti-mic', 'aria-pressed': 'false', title: 'Dictar por voz', 'aria-label': 'Dictar por voz' }, '🎤') : null;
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
  r.onend = () => { escuchando = null; microfono.textContent = '🎤'; microfono.setAttribute('aria-label', 'Dictar por voz'); microfono.setAttribute('aria-pressed', 'false'); microfono.classList.remove('activo'); entrada.focus(); };
  try { r.start(); } catch (e) { aviso(`No se pudo iniciar el dictado: ${e.message}`, 'error'); return; }
  escuchando = r;
  microfono.textContent = '⏹';
  microfono.setAttribute('aria-label', 'Frenar el dictado');
  microfono.setAttribute('aria-pressed', 'true');
  microfono.classList.add('activo');
});

let leerSolo = false;
try { leerSolo = localStorage.getItem('leti-leer') === '1'; } catch { /* sin almacenamiento */ }
const leidos = new Set();

const formulario = el('form', { class: 'leti-escribir' }, entrada, el('div', { class: 'leti-botones' }, adjuntar, elegirArchivo, microfono, enviar));
const panelConv = el('aside', { class: 'leti-lateral', id: 'leti-lateral' });
const verConv = el('button', { type: 'button', class: 'secundario chico solo-movil', 'aria-controls': 'leti-lateral', 'aria-expanded': 'false' }, 'Conversaciones');

function dibujarEstado() {
  const l = estado.leti;
  chip.className = `semaforo ${l.estado === 'disponible' ? 'verde' : l.estado === 'no_disponible' ? 'rojo' : ''}`;
  chip.textContent = l.estado === 'disponible' ? 'Disponible' : l.texto;
  const v = estado.versiones || {};
  versiones.textContent = ` Leti ${v.trabajador || 'sin datos'} · LeadFlow ${v.leadflow || '—'}`;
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

function burbuja(m, previo = null) {
  if (m.rol === 'usuario') return el('div', { class: 'leti-msg propio' }, el('div', { class: 'leti-texto' }, m.texto));
  if (m.estado === 'pendiente') {
    const detener = el('button', { type: 'button', class: 'enlace leti-detener' }, 'Detener');
    detener.addEventListener('click', () => conBoton(detener, async () => {
      actual = await api('POST', `/plataforma/leti/conversaciones/${actual.conversacion._id}/detener`);
      dibujarHilo();
    }));
    // Lo que va escribiendo (llega cada pocos segundos desde la PC)
    if (m.parcial) {
      return el('div', { class: 'leti-msg leti' }, el('div', { class: 'leti-quien' }, 'Leti'),
        el('div', { class: 'leti-texto leti-escribiendo' }, textoRico(m.parcial)),
        el('div', { class: 'leti-pensando' }, el('span', { class: 'puntos', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')), 'Escribiendo…', detener));
    }
    return el('div', { class: 'leti-msg leti' }, el('div', { class: 'leti-quien' }, 'Leti'),
      el('div', { class: 'leti-pensando' }, el('span', { class: 'puntos', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')),
        'Pensando…', detener),
      m.avance ? el('div', { class: 'suave chico-texto' }, m.avance) : null);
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
  // Leti propone algo en la PC y espera tu OK
  let aprobar = null;
  if (m.accion === 'pc_aprobar' && m.pcTareaId) {
    const esComando = /```/.test(m.texto);
    const aprender = el('input', { type: 'checkbox' });
    const si = el('button', { type: 'button', class: 'chico' }, 'Hacelo');
    const no = el('button', { type: 'button', class: 'secundario chico' }, 'No');
    const decidir = (decision, boton) => conBoton(boton, async () => {
      await api('POST', `/plataforma/leti/pc/${m.pcTareaId}`, { decision, aprender: aprender.checked });
      actual = await api('GET', `/plataforma/leti/conversaciones/${actual.conversacion._id}`);
      dibujarHilo();
    });
    si.addEventListener('click', () => decidir('aprobar', si));
    no.addEventListener('click', () => decidir('rechazar', no));
    aprobar = el('div', { class: 'acciones leti-aprobar' }, si, no,
      esComando ? el('label', { class: 'leti-casilla' }, aprender, 'La próxima hacelo sola') : null);
  }
  // Diagnóstico: cada acción propuesta se pasa al plan de la empresa, a tu agenda o se descarta
  let propuestas = null;
  if (m.propuestas?.items?.length) {
    const HECHO = { plan: '✓ En el plan', agenda: '✓ En tu agenda', descartar: 'Descartada' };
    propuestas = el('ul', { class: 'leti-propuestas' }, m.propuestas.items.map((x) => {
      const boton = (texto, destino, clase) => {
        const b = el('button', { type: 'button', class: clase }, texto);
        b.addEventListener('click', () => conBoton(b, async () => {
          actual = await api('POST', `/plataforma/leti/mensajes/${m._id}/propuestas/${x.id}`, { destino });
          dibujarHilo();
        }));
        return b;
      };
      return el('li', {}, el('span', {}, x.titulo),
        x.destino ? el('span', { class: 'suave chico-texto' }, HECHO[x.destino])
          : el('span', { class: 'acciones' }, boton('Al plan', 'plan', 'chico'), boton('A mi agenda', 'agenda', 'secundario chico'), boton('Descartar', 'descartar', 'enlace leti-borrar')));
    }));
  }
  // Cuánto tardó: lo informa la PC; si respondió el sistema (agenda, PC, finanzas), se calcula desde tu mensaje
  const tardo = m.segundos || (previo?.rol === 'usuario' && previo.createdAt && m.updatedAt ? Math.max(0, Math.round((new Date(m.updatedAt) - new Date(previo.createdAt)) / 1000)) : null);
  return el('div', { class: 'leti-msg leti' }, el('div', { class: 'leti-quien' }, 'Leti', tardo != null ? el('span', { class: 'suave' }, ` · ${tardo < 1 ? 'al instante' : `${tardo} s`}`) : null, escuchar),
    el('div', { class: 'leti-texto' }, textoRico(m.texto)), propuestas, fuentes, aprobar);
}

function bienvenida() {
  return el('div', { class: 'leti-bienvenida' },
    el('h2', {}, `Hola${nombre ? `, ${nombre}` : ''}. Soy Leti.`),
    el('p', { class: 'sub' }, 'Preguntame lo que necesites: explicaciones, textos para clientes, ideas o cuentas. Respondo desde tu PC, así que lo que hablamos queda en casa.'),
    el('div', { class: 'leti-sugerencias' }, SUGERENCIAS.map((t) => el('button', { type: 'button', class: 'secundario chico', onclick: () => { entrada.value = t; entrada.focus(); ajustar(); } }, t))));
}

function dibujarHilo() {
  const msgs = actual?.mensajes || [];
  poner(vaciar(hilo), msgs.length ? msgs.map((m, i) => burbuja(m, msgs[i - 1])) : bienvenida());
  hilo.scrollTop = hilo.scrollHeight;
  // Lo que hace la PC (actualizar, medir…) corre aparte: se puede seguir charlando mientras tanto.
  const esperando = msgs.some((m) => m.estado === 'pendiente' && m.accion !== 'pc');
  const algoEnCurso = msgs.some((m) => m.estado === 'pendiente');
  entrada.disabled = esperando;
  enviar.disabled = esperando;
  adjuntar.disabled = esperando;
  clearTimeout(sondeo);
  if (algoEnCurso) sondeo = setTimeout(refrescar, esperando ? 2000 : 4000);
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
  if (nueva?.accion) api('GET', '/plataforma/leti').then((e) => { estado.recuerdos = e.recuerdos; estado.frases = e.frases; dibujarAprendido(); }).catch(() => {});
  if (nueva && leerSolo && puedeHablar && !leidos.has(nueva._id)) { leidos.add(nueva._id); leer(nueva.texto); }
}

async function abrir(id) {
  clearTimeout(sondeo);
  actual = id ? await api('GET', `/plataforma/leti/conversaciones/${id}`).catch(() => null) : null;
  history.replaceState(null, '', '/leti');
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
    history.replaceState(null, '', '/leti');
    dibujarHilo();
    if (actual.mensajes.at(-1)?.accion === 'recuerdo') api('GET', '/plataforma/leti').then((e) => { estado.recuerdos = e.recuerdos; dibujarAprendido(); }).catch(() => {});
  });
});

adjuntar.addEventListener('click', () => elegirArchivo.click());
elegirArchivo.addEventListener('change', () => {
  const archivo = elegirArchivo.files?.[0];
  elegirArchivo.value = '';
  if (!archivo) return;
  if (archivo.size > 10 * 1024 * 1024) { aviso('El archivo es muy grande: el máximo es 10 MB.', 'error'); return; }
  conBoton(adjuntar, async () => {
    const contenido = await new Promise((ok, mal) => {
      const lector = new FileReader();
      lector.onload = () => ok(String(lector.result));
      lector.onerror = () => mal(new Error('No pude leer el archivo.'));
      lector.readAsDataURL(archivo);
    });
    actual = await api('POST', '/plataforma/leti/archivo', { conversacionId: actual?.conversacion?._id, nombre: archivo.name, contenido });
    if (!estado.conversaciones.some((c) => c._id === actual.conversacion._id)) estado.conversaciones.unshift(actual.conversacion);
    history.replaceState(null, '', '/leti');
    dibujarHilo();
  });
});

function cerrarLista() { panelConv.classList.remove('abierto'); verConv.setAttribute('aria-expanded', 'false'); }
verConv.addEventListener('click', () => {
  const abierto = panelConv.classList.toggle('abierto');
  verConv.setAttribute('aria-expanded', String(abierto));
});

// Biblioteca: qué materia usar para responder (se elige en Plataforma → Leti; se guarda en este dispositivo).
let usoBiblioteca = 'auto';
try { usoBiblioteca = localStorage.getItem('leti-biblioteca') || 'auto'; } catch { /* sin almacenamiento */ }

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

// Una sola charla continua: "Nueva charla" empieza de cero (lo anterior queda guardado para que Leti lo recuerde).
const nuevaCharla = el('button', { type: 'button', class: 'secundario chico' }, 'Nueva charla');
nuevaCharla.addEventListener('click', () => abrir(null));

poner(app,
  el('div', { class: 'encabezado' },
    el('div', {}, el('h1', {}, 'Leti'), el('p', { class: 'sub' }, chip, versiones)),
    el('div', { class: 'acciones' }, nuevaCharla, el('a', { href: '/plataforma#ia', class: 'boton secundario chico', title: 'Biblioteca, aprendizaje, personalidad y voz de Leti' }, 'Ajustes'))),
  el('div', { class: 'leti-pantalla sin-lateral' }, el('section', { class: 'leti-chat' }, hilo, formulario)));

dibujarEstado();
dibujarAprendido();
await abrir(parametro('c') || estado.conversaciones[0]?._id || null);
setInterval(async () => {
  try { estado = { ...estado, ...(await api('GET', '/plataforma/leti')), conversaciones: estado.conversaciones }; dibujarEstado(); dibujarAprendido(); } catch { /* sin red: se vuelve a intentar */ }
}, 30e3);
