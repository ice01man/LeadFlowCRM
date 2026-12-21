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
  // ---------- Subir a la biblioteca de estudio (directo a una carpeta de la PC, sin pasar por una charla) ----------
  const carpetas = [...new Set(['Estudio', ...materias.map((m) => m.nombre).filter((n) => n !== 'Del chat')])];
  const carpeta = el('select', { id: 'leti-subir-carpeta' },
    carpetas.map((n) => el('option', { value: n }, n)),
    el('option', { value: '__nueva' }, 'Carpeta nueva…'));
  const nueva = el('input', { type: 'text', maxlength: '60', placeholder: 'Nombre de la carpeta (p. ej. ITIL 4)', hidden: true, 'aria-label': 'Nombre de la carpeta nueva' });
  carpeta.addEventListener('change', () => { nueva.hidden = carpeta.value !== '__nueva'; if (!nueva.hidden) nueva.focus(); });
  // El selector nativo del navegador se ve distinto en cada uno: queda oculto y lo abre un botón con el estilo de la app
  const archivos = el('input', { type: 'file', multiple: true, accept: '.pdf,.docx,.doc,.odt,.pptx,.txt,.md,.csv,.xlsx', class: 'oculto-archivo', tabindex: '-1', 'aria-hidden': 'true' });
  const elegir = el('button', { type: 'button', class: 'secundario chico' }, 'Elegir archivos');
  const elegidosTexto = el('span', { class: 'suave chico-texto leti-subir-elegidos' }, 'Ningún archivo elegido');
  elegir.addEventListener('click', () => archivos.click());
  archivos.addEventListener('change', () => {
    const n = archivos.files?.length || 0;
    elegidosTexto.textContent = !n ? 'Ningún archivo elegido' : n === 1 ? archivos.files[0].name : `${n} archivos elegidos`;
  });
  const subir = el('button', { type: 'button', class: 'chico' }, 'Subir a la biblioteca');
  const listaSubidas = el('ul', { class: 'leti-subidas' });
  const ESTADOS = { pendiente: 'esperando a la PC…', listo: 'guardado; lo estudia en su horario', sin_texto: 'guardado, pero sin texto (¿escaneado?)', error: 'no se pudo' };
  let repaso = null;
  async function dibujarSubidas() {
    const lista = await api('GET', '/plataforma/leti/biblioteca').catch(() => []);
    poner(vaciar(listaSubidas), lista.slice(0, 8).map((s) => el('li', { class: s.estado === 'error' ? 'texto-alerta' : '' },
      `${s.archivo || s.nombre} → ${s.materia}: ${ESTADOS[s.estado] || s.estado}${s.paginas > 1 ? ` (${s.paginas} páginas)` : ''}${s.error ? ` · ${s.error}` : ''}`)));
    clearTimeout(repaso);
    if (lista.some((s) => s.estado === 'pendiente') && contenedor.isConnected) repaso = setTimeout(dibujarSubidas, 15000);
  }
  subir.addEventListener('click', () => conBoton(subir, async () => {
    const elegidos = [...(archivos.files || [])];
    if (!elegidos.length) { aviso('Elegí uno o más archivos.', 'error'); return; }
    const materia = carpeta.value === '__nueva' ? nueva.value.trim() : carpeta.value;
    if (!materia) { aviso('Poné el nombre de la carpeta nueva.', 'error'); return; }
    let ok = 0;
    for (const archivo of elegidos) {
      if (archivo.size > 10 * 1024 * 1024) { aviso(`${archivo.name} es muy grande: el máximo es 10 MB.`, 'error'); continue; }
      const contenido = await new Promise((bien, mal) => {
        const lector = new FileReader();
        lector.onload = () => bien(String(lector.result));
        lector.onerror = () => mal(new Error(`No pude leer ${archivo.name}.`));
        lector.readAsDataURL(archivo);
      });
      await api('POST', '/plataforma/leti/biblioteca', { nombre: archivo.name, contenido, materia });
      ok += 1;
    }
    archivos.value = '';
    elegidosTexto.textContent = 'Ningún archivo elegido';
    if (ok) aviso(`Listo: ${ok} archivo${ok === 1 ? '' : 's'} para "${materia}". La PC los guarda en unos segundos y Leti los estudia en su horario.`);
    await dibujarSubidas();
  }));
  dibujarSubidas();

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

  // ---------- Horario del CRM de clientes (Render): la PC lo despierta en ese horario ----------
  const ch = estado.crmHorario; // null = la PC no lo despierta
  const DIAS = [[1, 'L'], [2, 'M'], [3, 'X'], [4, 'J'], [5, 'V'], [6, 'S'], [0, 'D']];
  const crmDesde = el('select', { 'aria-label': 'CRM despierto desde' }, horas.map((h) => el('option', { value: String(h), selected: (ch?.desde ?? 7) === h }, `${String(h).padStart(2, '0')}:00`)));
  const crmHasta = el('select', { 'aria-label': 'CRM despierto hasta' }, horas.map((h) => el('option', { value: String(h), selected: (ch?.hasta ?? 20) === h }, `${String(h).padStart(2, '0')}:00`)));
  const crmDias = DIAS.map(([d, letra]) => {
    const c = el('input', { type: 'checkbox', value: String(d), id: `crm-dia-${d}`, checked: ch ? ch.dias.includes(d) : true });
    return { c, label: el('label', { class: 'leti-dia', for: `crm-dia-${d}`, title: ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'][d] }, c, letra) };
  });
  const crmApagado = el('input', { type: 'checkbox', id: 'crm-no-despertar', checked: !ch });
  const habilitarCRM = () => { for (const x of [crmDesde, crmHasta, ...crmDias.map((d) => d.c)]) x.disabled = crmApagado.checked; };
  const guardarCRM = () => conBoton(crmApagado, async () => {
    habilitarCRM();
    const elegido = crmApagado.checked ? null : { desde: Number(crmDesde.value), hasta: Number(crmHasta.value), dias: crmDias.filter((d) => d.c.checked).map((d) => Number(d.c.value)) };
    await api('PUT', '/plataforma/leti', { crmHorario: elegido });
    aviso(elegido ? `El CRM de clientes va a estar despierto de ${crmDesde.selectedOptions[0].textContent} a ${crmHasta.selectedOptions[0].textContent}.` : 'La PC ya no despierta el CRM de clientes: Render lo duerme cuando no se usa.');
  });
  habilitarCRM();
  for (const x of [crmDesde, crmHasta, crmApagado, ...crmDias.map((d) => d.c)]) x.addEventListener('change', guardarCRM);
  const horarioCRM = el('div', {},
    el('div', { class: 'leti-horario' }, el('span', { class: 'suave' }, 'Despierto de '), crmDesde, el('span', { class: 'suave' }, ' a '), crmHasta),
    el('div', { class: 'leti-dias' }, crmDias.map((d) => d.label),
      el('label', { class: 'suave chico-texto', for: 'crm-no-despertar' }, crmApagado, ' no despertarlo')),
    el('p', { class: 'suave chico-texto' }, 'La PC le pide una señal cada 10 minutos en ese horario. Fuera de él, Render lo duerme y el primer acceso tarda cerca de un minuto en despertar.'));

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

  // ---------- Lo que Leti aprendió (reglas, casos y propuestas) ----------
  const zonaAprendido = el('div', { class: 'leti-aprendido-lista' });
  const ESTADOS_PROP = ['borrador', 'enviada', 'ajustada', 'aceptada', 'rechazada'];
  async function dibujarAprendido() {
    const a = await api('GET', '/plataforma/leti/aprendizajes').catch(() => null);
    if (!a) { poner(vaciar(zonaAprendido), el('p', { class: 'suave' }, 'No se pudo cargar lo aprendido.')); return; }
    const filaRegla = (r) => {
      const texto = el('input', { type: 'text', value: r?.texto || '', maxlength: '300', 'aria-label': 'Regla', placeholder: 'Ej.: en bodegas, separar web y CRM en fases distintas' });
      const rubro = el('input', { type: 'text', value: r?.rubro || '', maxlength: '60', 'aria-label': 'Rubro', placeholder: 'Rubro (vacío = todos)', class: 'leti-rubro' });
      const guardarR = el('button', { type: 'button', class: 'chico' }, r ? 'Guardar' : 'Agregar');
      guardarR.addEventListener('click', () => conBoton(guardarR, async () => {
        await api(r ? 'PUT' : 'POST', r ? `/plataforma/leti/aprendizajes/${r._id}` : '/plataforma/leti/aprendizajes', { texto: texto.value, rubro: rubro.value });
        aviso(r ? 'Regla guardada: Leti no la va a reemplazar sola.' : 'Regla agregada.');
        await dibujarAprendido();
      }));
      const borrar = r ? el('button', { type: 'button', class: 'secundario chico' }, 'Borrar') : null;
      borrar?.addEventListener('click', () => conBoton(borrar, async () => { await api('DELETE', `/plataforma/leti/aprendizajes/${r._id}`); await dibujarAprendido(); }));
      return el('li', { class: 'leti-regla' }, texto, rubro, guardarR, borrar, r?.editada ? el('span', { class: 'suave chico-texto' }, 'corregida por vos') : null);
    };
    const selEstado = (p) => {
      const s = el('select', { 'aria-label': `Estado de la propuesta a ${p.cliente}` }, ESTADOS_PROP.map((e) => el('option', { value: e, selected: e === p.estado }, e)));
      s.addEventListener('change', () => conBoton(s, async () => { await api('POST', `/plataforma/leti/propuestas/${p._id}/estado`, { estado: s.value }); aviso(`Propuesta a ${p.cliente}: ${s.value}. Para que aprenda, contale a Leti por qué.`); }));
      return s;
    };
    poner(vaciar(zonaAprendido),
      el('h4', {}, 'Reglas'),
      el('p', { class: 'suave chico-texto' }, 'Las arma Leti cada 3 casos nuevos de un rubro. Si corregís una, queda fija.'),
      el('ul', { class: 'leti-reglas' }, a.reglas.map(filaRegla), filaRegla(null)),
      el('h4', {}, 'Últimos casos'),
      a.fichas.length ? el('ul', {}, a.fichas.slice(0, 10).map((f) => {
        const borrar = el('button', { type: 'button', class: 'secundario chico' }, 'Borrar');
        borrar.addEventListener('click', () => conBoton(borrar, async () => { await api('DELETE', `/plataforma/leti/aprendizajes/${f._id}`); await dibujarAprendido(); }));
        return el('li', {}, el('strong', {}, `${f.cliente} · ${f.origen}`), el('span', { class: 'suave chico-texto' }, ` ${new Date(f.createdAt).toLocaleDateString('es-AR')}`),
          el('ul', {}, f.lecciones.map((l) => el('li', {}, l))), borrar);
      })) : el('p', { class: 'suave' }, 'Todavía no hay casos. Leti aprende de las minutas, de las propuestas (contale si la aceptaron o no, y por qué) y de los planes que cerrás.'),
      el('h4', {}, 'Propuestas'),
      a.propuestas.length ? el('ul', {}, a.propuestas.map((p) => el('li', {}, `${p.cliente} · `, selEstado(p), p.nota ? el('span', { class: 'suave chico-texto' }, ` ${p.nota}`) : null)))
        : el('p', { class: 'suave' }, 'Pedile a Leti: "armá los objetivos y el alcance para <cliente>".'));
  }
  dibujarAprendido();

  poner(vaciar(contenedor),
    el('h3', {}, 'Leti'),
    el('label', { for: 'leti-biblioteca' }, 'Para responder, Leti busca en (en este dispositivo)'), selector,
    modelos.length ? el('label', { for: 'leti-modelo' }, 'Modelo con el que conversa') : null,
    modelos.length ? selectorModelo : null,
    modelos.length ? el('p', { class: 'suave chico-texto' }, [estado.modelo, ...modelos.filter((m) => m !== estado.modelo)].map(pistaModelo).filter(Boolean).join(' ')) : null,
    el('label', {}, 'Horario de estudio de la biblioteca'), horario,
    el('label', {}, 'Horario del CRM de clientes (Render)'), horarioCRM,
    el('label', { for: 'leti-subir-carpeta' }, 'Subir documentos para que Leti los estudie'),
    el('div', { class: 'leti-subir' }, carpeta, nueva),
    el('div', { class: 'leti-subir' }, archivos, elegir, elegidosTexto, subir),
    el('p', { class: 'suave chico-texto' }, 'Van directo a la biblioteca de la PC (SSD), a la carpeta que elijas; no pasan por una charla. Máximo 10 MB por archivo.'),
    listaSubidas,
    el('h3', {}, 'Lo que Leti aprendió'), zonaAprendido,
    el('label', { for: 'leti-indicaciones' }, 'Personalidad: indicaciones que tiene en cuenta siempre'), indicaciones,
    el('div', { class: 'acciones' }, guardar),
    puedeHablar ? el('label', { class: 'leti-casilla' }, casilla, 'Leer las respuestas en voz alta en este dispositivo') : null,
    puedeHablar ? el('label', { for: 'leti-voz' }, 'Voz de Leti en este dispositivo') : null,
    puedeHablar ? selectorVoz : null,
    el('p', { class: 'suave chico-texto' }, 'El dictado y la voz los hace el navegador. En Chrome, el dictado pasa por los servidores de Google para convertir la voz en texto.'));
}
