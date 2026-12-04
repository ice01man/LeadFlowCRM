// Plataforma → Leti: biblioteca (qué usa para responder y cuánto estudió), personalidad y voz.
import { el, poner, vaciar, aviso, conBoton } from './ui.js';
import { api } from './api.js';
import { puedeHablar, vocesEspanol, vozEspanol, vozGuardada, elegirVoz, leer } from './letiVoz.js';

export async function panelLeti(contenedor) {
  const estado = await api('GET', '/plataforma/leti').catch(() => null);
  if (!estado) { poner(vaciar(contenedor), el('h2', {}, 'Leti'), el('p', { class: 'suave' }, 'No se pudo cargar la configuración de Leti.')); return; }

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
  const textoBiblio = !b ? 'La PC todavía no informó su biblioteca.'
    : !b.documentos ? 'Vacía: copiá documentos a la carpeta Biblioteca de la PC (una subcarpeta por materia) o adjuntalos en el chat con el 📎.'
      : `${b.documentos} documento${b.documentos === 1 ? '' : 's'} en ${materias.length} materia${materias.length === 1 ? '' : 's'}${b.indexando ? ' · leyendo archivos nuevos…' : ''}${b.conError ? ` · ${b.conError} sin texto (por ejemplo, PDF escaneados)` : ''}.`;
  const e = estado.estudio;
  const textoEstudio = !e ? 'El estudio necesita el trabajador 1.11.0 o más nuevo.'
    : e.pausado ? `Estudio en pausa (${e.porcentaje} % estudiado). Decile a Leti "seguí estudiando".`
      : `Estudió el ${e.porcentaje} % de la biblioteca (${e.terminados} de ${e.documentos} documentos)${e.estudiando ? ` · ahora lee ${e.estudiando.archivo}` : e.motivo ? ` · ahora no estudia: ${e.motivo}` : ''}.`;
  const barra = el('progress', { max: '100', value: String(e?.porcentaje || 0), 'aria-label': 'Porcentaje de la biblioteca estudiado' });
  barra.style.width = '100%';

  // ---------- Personalidad ----------
  const indicaciones = el('textarea', { id: 'leti-indicaciones', rows: '4', maxlength: '2000', placeholder: 'Por ejemplo: llamame Pau; cuando te pida un mail, dame dos versiones; estudio Análisis de Sistemas en ESBA.' });
  indicaciones.value = estado.instrucciones || '';
  const guardar = el('button', { type: 'button', class: 'chico' }, 'Guardar');
  guardar.addEventListener('click', () => conBoton(guardar, async () => {
    await api('PUT', '/plataforma/leti', { instrucciones: indicaciones.value });
    aviso('Leti va a tener en cuenta tus indicaciones desde el próximo mensaje.');
  }));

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
    el('h2', {}, 'Leti'),
    el('p', { class: 'sub' }, 'Su biblioteca, su personalidad y su voz. El chat está en el menú Leti.'),
    el('h3', {}, 'Biblioteca'),
    el('p', { class: 'suave chico-texto' }, textoBiblio),
    el('label', { for: 'leti-biblioteca' }, 'Para responder, Leti busca en (en este dispositivo)'), selector,
    el('h3', {}, 'Estudio'),
    barra,
    el('p', { class: 'suave chico-texto' }, textoEstudio),
    el('h3', {}, 'Personalidad'),
    el('label', { for: 'leti-indicaciones' }, 'Indicaciones que tiene en cuenta siempre'), indicaciones,
    el('div', { class: 'acciones' }, guardar),
    puedeHablar ? el('h3', {}, 'Voz en este dispositivo') : null,
    puedeHablar ? el('label', { class: 'leti-casilla' }, casilla, 'Leer las respuestas en voz alta') : null,
    puedeHablar ? el('label', { for: 'leti-voz' }, 'Voz de Leti') : null,
    puedeHablar ? selectorVoz : null,
    el('p', { class: 'suave chico-texto' }, 'El dictado y la voz los hace el navegador. En Chrome, el dictado pasa por los servidores de Google para convertir la voz en texto.'));
}
