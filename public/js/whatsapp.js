// WhatsApp de la empresa atendido por Leti: conversaciones, catálogo y datos del negocio, conexión y prueba.
import { el, irA, poner, vaciar, sesion, barra, aviso, conBoton, fechaHora } from './ui.js';
import { api } from './api.js';

const s = await sesion();
if (s.esSuperadmin && !s.organizacion) await irA('/clientes');
if (!['admin', 'consultor', 'vendedor'].includes(s.usuario.rol)) await irA('/inicio');
barra(s, '/whatsapp');
const esAdmin = ['admin', 'consultor'].includes(s.usuario.rol) || s.esSuperadmin;

const app = vaciar(document.getElementById('app'));
const pestanas = el('div', { class: 'pestanas', role: 'tablist' });
const cuerpo = el('div');
let pestana = 'conversaciones';
let abierta = null;
let refresco = null;

poner(app,
  el('div', { class: 'encabezado' }, el('div', {}, el('h1', {}, 'WhatsApp'),
    el('p', { class: 'sub' }, 'Leti responde las consultas de tus clientes con tu catálogo y tus datos. Si no sabe algo, no inventa: te lo pasa a vos con una tarea.'))),
  pestanas, cuerpo);

function dibujarPestanas() {
  const p = (clave, texto) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(pestana === clave), class: pestana === clave ? 'activa' : '', onclick: () => mostrar(clave) }, texto);
  poner(vaciar(pestanas), p('conversaciones', 'Conversaciones'), esAdmin ? p('catalogo', 'Catálogo y datos') : null, esAdmin ? p('conexion', 'Conexión') : null);
}

async function mostrar(cual) {
  pestana = cual;
  clearTimeout(refresco);
  dibujarPestanas();
  poner(vaciar(cuerpo), el('p', { class: 'vacio' }, 'Cargando…'));
  if (cual === 'conversaciones') return dibujarConversaciones();
  if (cual === 'catalogo') return dibujarCatalogo();
  return dibujarConexion();
}

// ---------- Conversaciones ----------

const ESTADO_MSJ = { pensando: 'Leti está respondiendo…', borrador: 'Borrador: falta aprobar', descartado: 'Descartado', error: 'No se pudo enviar' };

async function dibujarConversaciones() {
  const convs = await api('GET', '/whatsapp/conversaciones');
  const lista = el('ul', { class: 'wa-lista' }, convs.length ? convs.map((c) => {
    const b = el('button', { type: 'button', class: `wa-conv${abierta === c._id ? ' activa' : ''}` },
      el('strong', {}, c.nombre || `+${c.telefono}`),
      el('span', { class: 'suave chico-texto' }, `${fechaHora(c.ultimaActividad)}${c.modo === 'persona' ? ' · la atiende una persona' : ''}`),
      c.pendiente ? el('span', { class: 'etiqueta alerta' }, 'Para responder') : null,
      c.sinLeer ? el('span', { class: 'etiqueta' }, String(c.sinLeer)) : null);
    b.addEventListener('click', () => { abierta = c._id; dibujarConversaciones(); });
    return el('li', {}, b);
  }) : el('li', { class: 'vacio' }, 'Todavía no hay conversaciones.'));
  const hilo = el('section', { class: 'wa-hilo' });
  const probar = esAdmin ? formularioPrueba() : null;
  poner(vaciar(cuerpo), el('div', { class: 'wa-grilla' }, el('div', {}, probar, lista), hilo));
  if (abierta) await dibujarHilo(hilo);
  else poner(hilo, el('p', { class: 'vacio' }, 'Elegí una conversación.'));
  if (pestana === 'conversaciones') refresco = setTimeout(() => { if (pestana === 'conversaciones' && !document.activeElement?.closest('form')) dibujarConversaciones(); }, 8000);
}

function formularioPrueba() {
  const campo = el('input', { name: 'texto', placeholder: 'Probá como si fueras un cliente: "¿cuánto sale…?"', maxlength: '500', 'aria-label': 'Mensaje de prueba' });
  const f = el('form', { class: 'wa-probar' }, campo, el('button', { type: 'submit', class: 'chico' }, 'Probar'));
  f.addEventListener('submit', (ev) => {
    ev.preventDefault();
    if (!campo.value.trim()) return;
    conBoton(f.querySelector('button'), async () => {
      const r = await api('POST', '/whatsapp/probar', { texto: campo.value });
      campo.value = '';
      abierta = r.conversacion._id;
      await dibujarConversaciones();
    });
  });
  return f;
}

async function dibujarHilo(hilo) {
  const { conversacion: c, mensajes } = await api('GET', `/whatsapp/conversaciones/${abierta}`);
  const burbujas = mensajes.map((m) => {
    const caja = el('div', { class: `wa-msj ${m.direccion}${m.estado === 'borrador' ? ' borrador' : ''}` },
      m.estado === 'borrador' ? null : el('p', {}, m.texto || '…'),
      el('span', { class: 'suave chico-texto' }, `${m.autor === 'leti' ? 'Leti' : m.autor === 'persona' ? 'Equipo' : m.autor === 'sistema' ? 'Aviso automático' : c.nombre || 'Cliente'} · ${fechaHora(m.createdAt)}${m.enviadoPor === 'prueba' ? ' · prueba (no salió por WhatsApp)' : ''}${ESTADO_MSJ[m.estado] ? ` · ${ESTADO_MSJ[m.estado]}` : ''}${m.error ? `: ${m.error}` : ''}`));
    if (m.estado === 'borrador') {
      const texto = el('textarea', { rows: '3', 'aria-label': 'Editar el borrador' });
      texto.value = m.texto;
      const enviar = el('button', { type: 'button', class: 'chico' }, 'Enviar');
      const descartar = el('button', { type: 'button', class: 'secundario chico' }, 'Descartar');
      enviar.addEventListener('click', () => conBoton(enviar, async () => { await api('POST', `/whatsapp/conversaciones/${c._id}/mensajes/${m._id}`, { accion: 'enviar', texto: texto.value }); aviso('Enviado.'); dibujarConversaciones(); }));
      descartar.addEventListener('click', () => conBoton(descartar, async () => { await api('POST', `/whatsapp/conversaciones/${c._id}/mensajes/${m._id}`, { accion: 'descartar' }); dibujarConversaciones(); }));
      caja.append(texto, el('div', { class: 'acciones' }, enviar, descartar));
    }
    return caja;
  });
  const respuesta = el('textarea', { rows: '2', placeholder: 'Responder vos…', maxlength: '4000', 'aria-label': 'Tu respuesta' });
  const form = el('form', { class: 'wa-responder' }, respuesta, el('button', { type: 'submit', class: 'chico' }, 'Enviar'));
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    conBoton(form.querySelector('button'), async () => { await api('POST', `/whatsapp/conversaciones/${c._id}/responder`, { texto: respuesta.value }); dibujarConversaciones(); });
  });
  const modo = el('button', { type: 'button', class: 'secundario chico' }, c.modo === 'persona' ? 'Que vuelva a responder Leti' : 'Atender yo (Leti deja de responder)');
  modo.addEventListener('click', () => conBoton(modo, async () => { await api('POST', `/whatsapp/conversaciones/${c._id}/modo`, { modo: c.modo === 'persona' ? 'leti' : 'persona' }); dibujarConversaciones(); }));
  poner(vaciar(hilo),
    el('div', { class: 'cabeza-tarjeta' }, el('h2', {}, c.nombre || `+${c.telefono}`), el('span', { class: 'suave' }, `+${c.telefono}`), modo),
    el('div', { class: 'wa-mensajes' }, burbujas), form);
  hilo.querySelector('.wa-mensajes').scrollTop = 1e6;
}

// ---------- Catálogo y datos del negocio ----------

const leerArchivo = (archivo) => new Promise((ok, mal) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1] || '');
  r.onerror = () => mal(new Error('No se pudo leer el archivo.'));
  r.readAsDataURL(archivo);
});

async function dibujarCatalogo() {
  const [cfg, archivos] = await Promise.all([api('GET', '/whatsapp/config'), api('GET', '/whatsapp/catalogo')]);
  const datos = el('textarea', { rows: '7', maxlength: '6000', placeholder: 'Horarios, dirección, formas de pago, envíos, zonas que cubren, cómo hacer un pedido…', 'aria-label': 'Datos del negocio' });
  datos.value = cfg.datos || '';
  const guardar = el('button', { type: 'button', class: 'chico' }, 'Guardar datos');
  guardar.addEventListener('click', () => conBoton(guardar, async () => { await api('PUT', '/whatsapp/config', { datos: datos.value }); aviso('Datos guardados.'); }));
  const archivo = el('input', { type: 'file', accept: '.pdf,.docx,.doc,.odt,.pptx,.txt,.md,.csv,.xlsx', multiple: true, 'aria-label': 'Archivos del catálogo' });
  const subir = el('button', { type: 'button', class: 'chico' }, 'Subir');
  subir.addEventListener('click', () => conBoton(subir, async () => {
    for (const f of archivo.files) {
      if (f.size > 10 * 2 ** 20) { aviso(`${f.name}: pasa los 10 MB.`, 'error'); continue; }
      await api('POST', '/whatsapp/catalogo', { nombre: f.name, contenido: await leerArchivo(f) });
    }
    aviso('Subido: la PC lo guarda y lo lee en unos segundos.');
    dibujarCatalogo();
  }));
  const ESTADO = { subiendo: 'Guardándose en la PC…', guardado: 'Listo', borrando: 'Borrando…', error: 'Error' };
  const filas = archivos.map((a) => {
    const borrar = el('button', { type: 'button', class: 'enlace leti-borrar' }, 'Borrar');
    borrar.addEventListener('click', () => conBoton(borrar, async () => {
      if (!confirm(`¿Borrar "${a.nombre}" del catálogo?`)) return;
      await api('DELETE', `/whatsapp/catalogo/${a._id}`);
      dibujarCatalogo();
    }));
    return el('tr', {}, el('td', {}, a.nombre), el('td', { class: 'num' }, `${Math.max(1, Math.round(a.tamano / 1024))} KB`),
      el('td', { class: a.estado === 'error' ? 'texto-alerta' : '' }, `${ESTADO[a.estado] || a.estado}${a.detalle && a.estado === 'error' ? `: ${a.detalle}` : ''}`), el('td', { class: 'num' }, borrar));
  });
  poner(vaciar(cuerpo),
    el('section', { class: 'seccion' }, el('h2', {}, 'Datos del negocio'),
      el('p', { class: 'sub' }, 'Lo que Leti puede contestar siempre. Escribilo como se lo dirías a un cliente.'), datos, el('div', { class: 'acciones' }, guardar)),
    el('section', { class: 'seccion' }, el('h2', {}, 'Catálogo y listas de precios'),
      el('p', { class: 'sub' }, 'Subí tu lista de precios (Excel o CSV), catálogos en PDF o Word. Se guardan en la PC de IA, no en internet. Leti copia los precios tal cual: si una respuesta trae un número que no está en estos archivos, no se envía.'),
      el('div', { class: 'fila-alta' }, archivo, subir),
      filas.length ? el('div', { class: 'tabla-scroll' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, 'Archivo'), el('th', { class: 'num' }, 'Tamaño'), el('th', {}, 'Estado'), el('th', {}, ''))), el('tbody', {}, filas)))
        : el('p', { class: 'vacio' }, 'Todavía no subiste archivos.')));
  if (archivos.some((a) => ['subiendo', 'borrando'].includes(a.estado))) refresco = setTimeout(() => pestana === 'catalogo' && dibujarCatalogo(), 4000);
}

// ---------- Conexión ----------

async function dibujarConexion() {
  const cfg = await api('GET', '/whatsapp/config');
  const casilla = (nombre, marcado) => el('input', { type: 'checkbox', name: nombre, checked: Boolean(marcado) });
  const campo = (etiqueta, input) => el('label', { class: 'campo-tarjeta' }, etiqueta, input);
  const activo = casilla('activo', cfg.activo);
  const modo = el('select', { name: 'modo' }, el('option', { value: 'automatico', selected: cfg.modo === 'automatico' }, 'Automático: Leti responde sola'), el('option', { value: 'borrador', selected: cfg.modo === 'borrador' }, 'Borrador: alguien del equipo aprueba cada respuesta'));
  const proveedor = el('select', { name: 'proveedor' }, el('option', { value: 'oficial', selected: cfg.proveedor === 'oficial' }, 'Oficial: WhatsApp Business Platform de Meta (recomendada)'), el('option', { value: 'no_oficial', selected: cfg.proveedor === 'no_oficial' }, 'No oficial: tu WhatsApp común desde la PC (con riesgo)'));
  const riesgo = el('label', { class: 'leti-casilla riesgo' }, casilla('aceptoRiesgo', Boolean(cfg.riesgoAceptado)),
    'Entiendo que la conexión no oficial va contra las condiciones de WhatsApp y que el número puede quedar bloqueado. Lo uso bajo mi responsabilidad.');
  const oficial = el('div', { class: 'grilla-tarjeta' },
    campo('Phone number ID', el('input', { name: 'phoneNumberId', value: cfg.phoneNumberId || '', inputmode: 'numeric' })),
    campo(`Token de acceso${cfg.tieneToken ? ' (cargado: dejalo vacío para no cambiarlo)' : ''}`, el('input', { name: 'token', type: 'password', autocomplete: 'off' })),
    campo(`App Secret${cfg.tieneAppSecret ? ' (cargado)' : ''}`, el('input', { name: 'appSecret', type: 'password', autocomplete: 'off' })));
  const webhook = `${location.origin}${cfg.webhook}`;
  const ayudaOficial = el('div', { class: 'sub' },
    el('p', {}, 'En la app de Meta (WhatsApp → Configuración → Webhook) cargá:'),
    el('p', {}, 'URL de devolución de llamada: ', el('code', {}, webhook)),
    el('p', {}, 'Token de verificación: ', el('code', {}, cfg.verifyToken || '(se genera al guardar)')),
    el('p', {}, 'Y suscribite al campo "messages".'));
  const ayudaNoOficial = el('p', { class: 'sub' }, 'La conexión no oficial se instala en la PC de IA (se escanea un código QR con el teléfono). Se habilita en una próxima versión del trabajador.');
  const actualizarVista = () => {
    const esOficial = proveedor.value === 'oficial';
    const ver = (nodo, si) => { nodo.style.display = si ? '' : 'none'; };
    ver(oficial, esOficial); ver(ayudaOficial, esOficial);
    ver(riesgo, !esOficial); ver(ayudaNoOficial, !esOficial);
  };
  proveedor.addEventListener('change', actualizarVista);
  actualizarVista();
  const costo = el('input', { name: 'costoMensaje', type: 'number', min: '0', step: 'any', value: cfg.costoMensaje ?? 0 });
  const gratis = el('input', { name: 'gratisPorMes', type: 'number', min: '0', step: '1', value: cfg.gratisPorMes ?? 1000 });
  const moneda = el('select', { name: 'moneda' }, ['USD', 'ARS'].map((m) => el('option', { value: m, selected: cfg.moneda === m }, m)));
  const fuera = el('textarea', { name: 'fueraDeServicio', rows: '2' }); fuera.value = cfg.fueraDeServicio || '';
  const deriv = el('textarea', { name: 'derivacion', rows: '2' }); deriv.value = cfg.derivacion || '';
  const form = el('form', { class: 'seccion' },
    el('label', { class: 'leti-casilla' }, activo, 'Leti atiende el WhatsApp de la empresa'),
    campo('Cómo responde', modo),
    campo('Conexión', proveedor), oficial, ayudaOficial, riesgo, ayudaNoOficial,
    el('h2', {}, 'Mensajes automáticos'),
    campo('Si la PC de IA no está disponible', fuera),
    campo('Cuando Leti pasa la consulta a una persona', deriv),
    el('h2', {}, 'Costo'),
    el('p', { class: 'sub' }, 'Meta cobra por mensaje. Cargá lo que te cobra tu cuenta para ver el gasto estimado del mes.'),
    el('div', { class: 'grilla-tarjeta' }, campo('Costo por mensaje', costo), campo('Moneda', moneda), campo('Mensajes gratis por mes', gratis)),
    el('p', { class: 'sub' }, `Este mes: ${cfg.uso.enviados} mensajes enviados, ${cfg.uso.cobrables} con costo ≈ ${cfg.uso.moneda} ${cfg.uso.costo}.`),
    el('div', { class: 'acciones' }, el('button', { type: 'submit' }, 'Guardar')));
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    conBoton(form.querySelector('button[type=submit]'), async () => {
      const d = Object.fromEntries(new FormData(form));
      const cuerpoReq = { activo: activo.checked, modo: d.modo, proveedor: d.proveedor, aceptoRiesgo: form.querySelector('[name=aceptoRiesgo]').checked, phoneNumberId: d.phoneNumberId, fueraDeServicio: d.fueraDeServicio, derivacion: d.derivacion, costoMensaje: Number(d.costoMensaje || 0), gratisPorMes: Number(d.gratisPorMes || 0), moneda: d.moneda };
      if (d.token) cuerpoReq.token = d.token;
      if (d.appSecret) cuerpoReq.appSecret = d.appSecret;
      await api('PUT', '/whatsapp/config', cuerpoReq);
      aviso('Conexión guardada.');
      dibujarConexion();
    });
  });
  poner(vaciar(cuerpo), el('p', { class: 'sub' }, cfg.conectado ? 'Conectado: las respuestas salen por WhatsApp.' : 'Sin conexión: funciona en modo prueba (podés probar a Leti en Conversaciones; nada sale por WhatsApp).'), form);
}

mostrar('conversaciones');
