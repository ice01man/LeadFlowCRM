// Semáforo y panel de la PC de IA (el "Agente IA" que trabaja desde la PC del consultor).
import { el, poner, vaciar, aviso, conBoton, fechaHora } from './ui.js';
import { api } from './api.js';
import { panelLeti } from './letiAjustes.js';

const COLOR = { conectado: 'verde', demorado: 'amarillo', sin_conexion: 'rojo', fuera_de_horario: '', sin_configurar: '' };

export function hace(min) {
  if (min === null || min === undefined) return '';
  if (min < 1) return 'recién';
  if (min < 60) return `hace ${min} min`;
  if (min < 1440) return `hace ${Math.floor(min / 60)} h ${min % 60 ? `${min % 60} min` : ''}`.trim();
  const d = Math.floor(min / 1440);
  return `hace ${d} ${d === 1 ? 'día' : 'días'}`;
}

export function textoEstado(r) {
  switch (r.estado) {
    case 'conectado': return `Agente IA conectado · consultó ${hace(r.minutos)}`;
    case 'demorado': return `Agente IA demorado · última consulta ${hace(r.minutos)}`;
    case 'sin_conexion': return r.minutos === null ? 'Agente IA sin conexión · nunca consultó' : `Agente IA sin conexión ${hace(r.minutos)} · revisá la PC`;
    case 'fuera_de_horario': return `Agente IA fuera de horario (${r.horaInicio} a ${r.horaFin} h)${r.minutos !== null ? ` · última consulta ${hace(r.minutos)}` : ''}`;
    default: return 'Agente IA sin configurar';
  }
}

/** "145 documentos en 2 materias · 8 sin texto". */
function textoBiblioteca(b) {
  if (!b) return '—';
  if (!b.documentos) return 'Vacía';
  return `${b.documentos} documento${b.documentos === 1 ? '' : 's'} en ${b.materias?.length || 0} materia${b.materias?.length === 1 ? '' : 's'}${b.indexando ? ' · leyendo archivos nuevos' : ''}${b.conError ? ` · ${b.conError} sin texto (escaneados)` : ''}`;
}
/** Cuánto estudió Leti de la biblioteca, con barra. */
function aprendizaje(e) {
  if (!e) return 'Necesita el trabajador 1.11.0 o más nuevo';
  if (!e.documentos) return 'Nada para estudiar todavía';
  const barra = el('progress', { max: '100', value: String(e.porcentaje || 0), 'aria-label': 'Porcentaje de la biblioteca estudiado' });
  barra.style.width = '160px';
  barra.style.verticalAlign = 'middle';
  barra.style.marginRight = '8px';
  const detalle = e.pausado ? 'en pausa (decile a Leti "seguí estudiando")'
    : e.estudiando ? `${e.estudiando.repaso ? 'repasando' : 'estudiando'} ${e.estudiando.archivo}` : e.porcentaje >= 100 && !(e.repaso && e.repaso.hechos < e.repaso.total) ? 'estudió todo' : e.motivo ? `ahora no: ${e.motivo}` : '';
  const repaso = e.repaso && e.repaso.total && e.repaso.hechos < e.repaso.total
    ? el('div', { class: 'suave chico-texto' }, `Repaso con ${e.repaso.modelo}: ${e.repaso.hechos} de ${e.repaso.total} documentos (rehace los apuntes viejos; empieza cuando termina lo nuevo).`) : null;
  return el('span', {}, barra, `${e.porcentaje} % · ${e.terminados} de ${e.documentos} documentos${detalle ? ` · ${detalle}` : ''}`, repaso);
}

/** Si Leti puede usar tu Google Calendar y Google Tasks (la autorización está en la PC). */
function textoGoogle(g) {
  if (!g) return 'Necesita el trabajador 1.12.0 o más nuevo';
  if (g.conectado) return `Conectado${g.cuenta ? ` con ${g.cuenta}` : ''} · ${g.eventos?.length || 0} eventos próximos${g.error ? ` · último error: ${g.error}` : ''}`;
  if (g.configurado) return 'Falta autorizar: en la PC corré "node google.mjs autorizar" en /opt/leadflow-trabajador';
  return 'No conectado (se configura en trabajador.env de la PC)';
}

/** Chip con el semáforo. Lleva al panel de Plataforma. */
/** "Memoria: 1,8 GB libres de 7,1 GB · Carga: 3,1 (4 núcleos)", con aviso si está al límite. */
function textoRecursos(r) {
  if (!r || r.memTotalMB == null) return '—';
  const gb = (mb) => (mb / 1024).toLocaleString('es-AR', { maximumFractionDigits: 1 });
  const partes = [`Memoria: ${gb(r.memDisponibleMB)} GB libres de ${gb(r.memTotalMB)} GB`];
  if (r.swapUsadoMB > 256) partes.push(`swap ${gb(r.swapUsadoMB)} GB`);
  if (r.carga != null) partes.push(`carga ${r.carga.toLocaleString('es-AR', { maximumFractionDigits: 1 })} (${r.nucleos} núcleos)`);
  const apretada = r.memDisponibleMB < r.memTotalMB * 0.1 || (r.nucleos && r.carga > r.nucleos * 1.5);
  const cuidado = r.cuidado?.texto ? el('div', { class: 'suave chico-texto' }, `Leti cuidó la memoria${r.cuidado.cuando ? ` a las ${new Date(r.cuidado.cuando).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}` : ''}: ${r.cuidado.texto}.`) : null;
  return el('span', {}, el('span', { class: apretada ? 'texto-alerta' : '' }, partes.join(' · ') + (apretada ? ' · La PC está al límite (Leti la cuida sola cada 5 minutos)' : '')), cuidado);
}

export function semaforoIA(r) {
  return el('a', { class: `semaforo semaforo-ia ${COLOR[r.estado] || ''}`, href: '/plataforma#ia', title: r.ultimoLatido ? `Última consulta: ${fechaHora(r.ultimoLatido)}` : '' }, textoEstado(r));
}

/** Panel completo para Plataforma: estado, cola, horario, clave del trabajador. */
export function panelIA(contenedor) {
  const dibujar = async () => {
    const r = await api('GET', '/plataforma/ia');
    const zonaClave = el('div');
    const botonClave = el('button', { type: 'button', class: r.configurado ? 'secundario' : '' }, r.configurado ? 'Generar clave nueva' : 'Generar la clave del trabajador');
    botonClave.addEventListener('click', () => conBoton(botonClave, async () => {
      if (r.configurado && !confirm('La clave actual deja de funcionar y hay que cargar la nueva en la PC. ¿Seguimos?')) return;
      const { clave } = await api('POST', '/plataforma/ia/clave');
      const campo = el('input', { id: 'ia-clave', value: clave, readonly: true, class: 'clave-ia' });
      const copiar = el('button', { type: 'button', class: 'secundario chico', onclick: async () => { campo.select(); try { await navigator.clipboard.writeText(clave); aviso('Clave copiada.'); } catch { aviso('Copiala a mano: quedó seleccionada.'); } } }, 'Copiar');
      poner(vaciar(zonaClave), el('div', { class: 'aviso-diag' },
        el('strong', {}, 'Esta es la clave del trabajador: se muestra una sola vez'),
        el('p', {}, 'Cargala en la PC, en el archivo de configuración del trabajador (LEADFLOW_CLAVE). Si la perdés, generá otra.'),
        el('div', { class: 'par' }, campo, copiar)));
      campo.select();
      await dibujarDatos();
    // El semáforo, los recursos y el aprendizaje se actualizan solos mientras la página está abierta
    clearInterval(contenedor._refresco);
    contenedor._refresco = setInterval(() => { if (document.contains(datos)) dibujarDatos().catch(() => {}); }, 30e3);
    }));

    const activo = el('input', { type: 'checkbox', id: 'ia-activo' });
    activo.checked = r.activo;
    const num = (id, valor, min, max) => el('input', { id, type: 'number', min, max, step: 1, value: valor, class: 'num' });
    const ini = num('ia-ini', r.horaInicio, 0, 23); const fin = num('ia-fin', r.horaFin, 1, 24); const cada = num('ia-cada', r.cadaMinutos, 1, 120);
    const guardar = el('button', { type: 'button', class: 'secundario' }, 'Guardar');
    guardar.addEventListener('click', () => conBoton(guardar, async () => {
      await api('PUT', '/plataforma/ia', { activo: activo.checked, horaInicio: Number(ini.value), horaFin: Number(fin.value), cadaMinutos: Number(cada.value) });
      aviso('Configuración guardada. La PC la toma en su próxima consulta.');
      await dibujarDatos();
    }));

    const datos = el('div');
    const ajustesLeti = el('div', { id: 'leti' });
    async function dibujarDatos() {
      const x = await api('GET', '/plataforma/ia');
      poner(vaciar(datos),
        el('div', { class: `estado-ia ${COLOR[x.estado] || 'gris'}` }, semaforoIA(x)),
        x.estado === 'sin_conexion' ? el('div', { class: 'aviso-diag' }, el('strong', {}, 'La PC no se está comunicando'),
          el('p', {}, 'Revisá que esté encendida, con internet y con el servicio del trabajador andando. Mientras tanto los agentes usan las plantillas y los trabajos quedan esperando.')) : null,
        el('dl', { class: 'datos-ia' },
          el('dt', {}, 'Última consulta'), el('dd', {}, x.ultimoLatido ? fechaHora(x.ultimoLatido) : 'Nunca'),
          el('dt', {}, 'Modelo'), el('dd', {}, x.info?.modelo || '—'),
          el('dt', {}, 'Ollama'), el('dd', {}, x.info?.version ? (x.info.ollama ? 'Respondiendo' : 'No responde en la PC') : '—'),
          el('dt', {}, 'Versiones'), el('dd', {}, `Leti (trabajador de la PC) ${x.info?.version || 'sin datos'}${x.info?.maquina ? ` en ${x.info.maquina}` : ''} · LeadFlow ${x.versionLeadflow || '—'}`),
          el('dt', {}, 'Recursos'), el('dd', {}, textoRecursos(x.info?.recursos)),
          x.info?.reinicio ? [el('dt', {}, 'Actualizaciones'), el('dd', { class: 'texto-alerta' }, 'Ubuntu pide reiniciar por actualizaciones: la PC se reinicia sola a las 3:00 (o decile a Leti "reiniciá la PC").')] : null,
          el('dt', {}, 'Leti'), el('dd', {}, x.leti?.estado === 'disponible' ? el('a', { href: '/leti' }, 'Disponible (escuchando todo el día)') : (x.leti?.texto || '—')),
          el('dt', {}, 'Trabajos'), el('dd', {}, `${x.cola.pendientes} esperando · ${x.cola.tomados} en proceso · ${x.cola.hechos24} hechos y ${x.cola.errores24} con error en 24 h`),
          el('dt', {}, 'Biblioteca'), el('dd', {}, textoBiblioteca(x.info?.biblioteca)),
          el('dt', {}, 'Aprendizaje'), el('dd', {}, aprendizaje(x.info?.estudio)),
          el('dt', {}, 'Google Calendar'), el('dd', {}, textoGoogle(x.info?.google))));
    }
    await dibujarDatos();

    poner(vaciar(contenedor),
      el('h2', {}, 'Agente IA (tu PC)'),
      el('p', { class: 'sub' }, 'La PC con Ollama consulta a LeadFlow dentro del horario, toma los trabajos de los agentes (por ahora, redactar mensajes) y devuelve el resultado. Si deja de consultar, el semáforo se pone en rojo.'),
      datos,
      r.configurado ? el('div', {},
        el('h3', {}, 'Horario y frecuencia'),
        el('div', { class: 'campos' },
          el('div', { class: 'campo' }, el('label', { for: 'ia-ini' }, 'Desde (hora)'), ini),
          el('div', { class: 'campo' }, el('label', { for: 'ia-fin' }, 'Hasta (hora)'), fin),
          el('div', { class: 'campo' }, el('label', { for: 'ia-cada' }, 'Consultar cada (minutos)'), cada)),
        el('label', { for: 'ia-activo', class: 'en-linea-check' }, activo, ' Mandarle trabajo a la PC (si lo apagás, los agentes usan las plantillas)'),
        el('div', { class: 'acciones' }, guardar),
        el('h3', {}, 'Aviso con tu monitor'),
        el('p', {}, 'Sumá esta dirección como un chequeo más en el monitor que ya usás para Render. Responde error solo si la PC no consulta dentro del horario:'),
        el('code', { class: 'url-monitor' }, `${location.origin}/api/ia/estado`)) : null,
      el('div', { class: 'acciones' }, botonClave),
      zonaClave,
      ajustesLeti);
    panelLeti(ajustesLeti).catch(() => {});
  };
  return dibujar();
}
