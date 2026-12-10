// Ajustes de Leti (dentro de Plataforma → Agente IA): qué parte de la biblioteca usa, personalidad y voz.
import { el, poner, vaciar, aviso, conBoton } from './ui.js';
import { api } from './api.js';
import { puedeHablar, vocesEspanol, vozEspanol, vozGuardada, elegirVoz, leer } from './letiVoz.js';

export async function panelLeti(contenedor) {
  const estado = await api('GET', '/plataforma/leti').catch(() => null);
  if (!estado) { poner(vaciar(contenedor), el('h3', {}, 'Leti'), el('p', { class: 'suave' }, 'No se pudo cargar la configuración de Leti.')); return; }

  // ---------- Biblioteca ----------
  let uso = 'auto';
  try { uso = localStorage.getItem('leti-biblioteca') || 'auto'; } catch { /* sin almacenamiento */ }
  const b = estado.biblioteca;
  const materias = b?.materias || [];
  if (uso !== 'auto' && uso !== 'no' && !materias.some((m) => m.nombre === uso)) uso = 'auto';
  const selector = el('select', { id: 'leti-biblioteca' },
    el('option', { value: 'auto', selected: uso === 'auto' }, 'Buscar en toda la biblioteca'),
    materias.map((m) => el('option', { value: m.nombre, selected: uso === m.nombre }, `Solo ${m.nombre} (${m.documentos})`)),
    el('option', { value: 'no', selected: uso === 'no' }, 'No usar la biblioteca'));
  selector.addEventListener('change', () => {
    try { localStorage.setItem('leti-biblioteca', selector.value); } catch { /* sin almacenamiento */ }
    aviso('Listo: Leti va a usar esa opción en este dispositivo.');
  });
  // ---------- Personalidad ----------
  const indicaciones = el('textarea', { id: 'leti-indicaciones', rows: '4', maxlength: '2000', placeholder: 'Por ejemplo: llamame Pau; cuando te pida un mail, dame dos versiones; estudio Análisis de Sistemas en ESBA.' });
  indicaciones.value = estado.instrucciones || '';
  const guardar = el('button', { type: 'button', class: 'chico' }, 'Guardar');
  guardar.addEventListener('click', () => conBoton(guardar, async () => {
    await api('PUT', '/plataforma/leti', { instrucciones: indicaciones.value });
    aviso('Leti va a tener en cuenta tus indicaciones desde el próximo mensaje.');
  }));

  // ---------- Modelo con el que conversa ----------
  const modelos = estado.modelos || [];
  const selectorModelo = el('select', { id: 'leti-modelo' },
    el('option', { value: '' }, `El de la PC (${estado.modelo || 'sin datos'})`),
    modelos.filter((m) => m !== estado.modelo).map((m) => el('option', { value: m, selected: m === estado.modeloChat }, m)));
  if (estado.modeloChat && estado.modeloChat !== estado.modelo) selectorModelo.value = estado.modeloChat;
  selectorModelo.addEventListener('change', () => conBoton(selectorModelo, async () => {
    await api('PUT', '/plataforma/leti', { modeloChat: selectorModelo.value });
    aviso(selectorModelo.value ? `Leti va a conversar con ${selectorModelo.value} desde el próximo mensaje.` : 'Leti va a conversar con el modelo de la PC.');
  }));
  const pistaModelo = (m) => (/qwen/i.test(m) ? 'Qwen: entiende y escribe mejor, es más lento (2 a 3 veces).' : /llama/i.test(m) ? 'llama: rápido, pero se equivoca más.' : '');

  // ---------- Horario de estudio ----------
  const horas = Array.from({ length: 24 }, (_, h) => h);
  const hz = estado.estudioHorario;
  const desdeSel = el('select', { 'aria-label': 'Estudia desde' }, horas.map((h) => el('option', { value: String(h), selected: hz ? hz.desde === h : h === 0 }, `${String(h).padStart(2, '0')}:00`)));
  const hastaSel = el('select', { 'aria-label': 'Estudia hasta' }, horas.map((h) => el('option', { value: String(h), selected: hz ? hz.hasta === h : h === 7 }, `${String(h).padStart(2, '0')}:00`)));
  const todoElDia = el('input', { type: 'checkbox', id: 'leti-estudio-siempre', checked: !hz });
  const guardarHorario = () => conBoton(todoElDia, async () => {
    desdeSel.disabled = hastaSel.disabled = todoElDia.checked;
    const elegido = todoElDia.checked ? null : { desde: Number(desdeSel.value), hasta: Number(hastaSel.value) };
    await api('PUT', '/plataforma/leti', { estudioHorario: elegido });
    aviso(elegido ? `Leti va a estudiar de ${desdeSel.selectedOptions[0].textContent} a ${hastaSel.selectedOptions[0].textContent}.` : 'Leti va a estudiar a toda hora, cuando la PC esté libre.');
  });
  desdeSel.disabled = hastaSel.disabled = todoElDia.checked;
  for (const x of [desdeSel, hastaSel, todoElDia]) x.addEventListener('change', guardarHorario);
  const horario = el('div', { class: 'leti-horario' },
    el('span', { class: 'suave' }, 'Estudia de '), desdeSel, el('span', { class: 'suave' }, ' a '), hastaSel,
    el('label', { class: 'suave chico-texto', for: 'leti-estudio-siempre' }, todoElDia, ' a toda hora'));

  // ---------- Voz (en este dispositivo) ----------
  let leerSolo = false;
  try { leerSolo = localStorage.getItem('leti-leer') === '1'; } catch { /* sin almacenamiento */ }
  const casilla = el('input', { type: 'checkbox', id: 'leti-leer' });
  casilla.checked = leerSolo;
  casilla.addEventListener('change', () => {
    try { localStorage.setItem('leti-leer', casilla.checked ? '1' : '0'); } catch { /* sin almacenamiento */ }
    if (!casilla.checked && puedeHablar) speechSynthesis.cancel();
  });
  const selectorVoz = el('select', { id: 'leti-voz' });
  const llenarVoces = () => {
    const automatica = vozEspanol();
    poner(vaciar(selectorVoz),
      el('option', { value: '' }, `Automática (femenina si hay)${automatica ? ` · ${automatica.name}` : ''}`),
      vocesEspanol().map((v) => el('option', { value: v.name, selected: v.name === vozGuardada() }, `${v.name} (${v.lang})`)));
  };
  if (puedeHablar) {
    llenarVoces();
    speechSynthesis.addEventListener?.('voiceschanged', llenarVoces);
    selectorVoz.addEventListener('change', () => { elegirVoz(selectorVoz.value); leer('Hola, soy Leti. Así suena mi voz.'); });
  }

  poner(vaciar(contenedor),
    el('h3', {}, 'Leti'),
    el('label', { for: 'leti-biblioteca' }, 'Para responder, Leti busca en (en este dispositivo)'), selector,
    modelos.length ? el('label', { for: 'leti-modelo' }, 'Modelo con el que conversa') : null,
    modelos.length ? selectorModelo : null,
    modelos.length ? el('p', { class: 'suave chico-texto' }, [estado.modelo, ...modelos.filter((m) => m !== estado.modelo)].map(pistaModelo).filter(Boolean).join(' ')) : null,
    el('label', {}, 'Horario de estudio de la biblioteca'), horario,
    el('label', { for: 'leti-indicaciones' }, 'Personalidad: indicaciones que tiene en cuenta siempre'), indicaciones,
    el('div', { class: 'acciones' }, guardar),
    puedeHablar ? el('label', { class: 'leti-casilla' }, casilla, 'Leer las respuestas en voz alta en este dispositivo') : null,
    puedeHablar ? el('label', { for: 'leti-voz' }, 'Voz de Leti en este dispositivo') : null,
    puedeHablar ? selectorVoz : null,
    el('p', { class: 'suave chico-texto' }, 'El dictado y la voz los hace el navegador. En Chrome, el dictado pasa por los servidores de Google para convertir la voz en texto.'));
}
