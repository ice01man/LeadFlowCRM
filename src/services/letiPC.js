// Leti cuida la PC de IA: revisa, hace mantenimiento y aprende comandos nuevos con tu aprobación.
//  - Sola: revisiones, limpieza, actualizaciones de seguridad y reiniciar servicios nuestros.
//  - Te pregunta: actualizar todo, reiniciar la PC y cualquier comando nuevo.
//  - Aprende: si aprobás un comando con "la próxima hacelo sola", queda permitido.
//  - Nunca: lo que está en la lista de prohibidos (se revisa acá y otra vez en la PC).
// Una vez por día revisa sola y avisa solo si hay algo raro.
import { db } from '../store/index.js';
import * as nodo from './nodoIA.js';
import { badRequest, noEncontrado, conflicto } from '../utils/errores.js';

const sinAcentos = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export const ACCIONES = {
  estado: { nivel: 'sola', nombre: 'Revisar la PC' },
  disco: { nivel: 'sola', nombre: 'Revisar los discos' },
  servicios: { nivel: 'sola', nombre: 'Revisar los servicios' },
  actualizaciones: { nivel: 'sola', nombre: 'Ver actualizaciones' },
  velocidad: { nivel: 'sola', nombre: 'Medir la velocidad de internet' },
  limpiar: { nivel: 'sola', nombre: 'Limpiar cachés y registros viejos' },
  seguridad: { nivel: 'sola', nombre: 'Instalar las actualizaciones de seguridad' },
  reiniciar_trabajador: { nivel: 'sola', nombre: 'Reiniciar el trabajador' },
  reiniciar_ollama: { nivel: 'sola', nombre: 'Reiniciar Ollama' },
  reiniciar_musica: { nivel: 'sola', nombre: 'Reiniciar el ayudante de música' },
  reiniciar_samba: { nivel: 'sola', nombre: 'Reiniciar la carpeta compartida (Samba)' },
  actualizar: { nivel: 'preguntar', nombre: 'Instalar todas las actualizaciones de Ubuntu' },
  reiniciar_pc: { nivel: 'preguntar', nombre: 'Reiniciar la PC' },
  comando: { nivel: 'preguntar', nombre: 'Ejecutar un comando' },
};

// Misma lista que en la PC (se revisa en los dos lados).
const PROHIBIDO = [
  /\brm\s+(-\w*\s+)*-\w*[rf]\w*\s+(-\w+\s+)*(\/|~|\$HOME|\/\*|\/srv\/compartido\/?(\s|$)|\/srv\/compartido\/(Resguardo|Biblioteca)\/?(\s|$))/i,
  /\bmkfs|\bwipefs|\bfdisk|\bparted|\bsgdisk|\bdd\b[^|]*\bof=\/dev\//i,
  />\s*\/dev\/(sd|nvme|hd)/i,
  /\bchmod\s+(-\w+\s+)*-R\s+\S*\s+\/(\s|$)|\bchown\s+(-\w+\s+)*-R\s+\S+\s+\/(\s|$)/i,
  /sudoers|\bvisudo\b|\/etc\/shadow|\bpasswd\b|\buserdel\b|\busermod\b/i,
  /\bsudo\b|\bsu\s|\bpkexec\b/i,
  /:\(\)\s*\{.*\};\s*:/,
  /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z)?sh\b/i,
  /\b(nc|ncat|socat)\b.*\s-l/i, /\bufw\s+disable|\biptables\s+-F/i,
  /\b(shutdown|poweroff|halt|reboot)\b/i,
];
export function revisarComando(c) {
  const t = String(c || '').trim();
  if (!t) return 'El comando está vacío.';
  if (t.length > 1000) return 'El comando es demasiado largo.';
  return PROHIBIDO.some((re) => re.test(t)) ? 'Ese comando está en la lista de cosas que Leti nunca hace: puede romper la PC o abrirla a internet.' : null;
}

// ---------- Interpretación ----------

const PC = String.raw`(?:la\s+)?(?:pc|compu|computadora|maquina|ubuntu)`;
export function interpretar(textoOriginal = '') {
  const original = String(textoOriginal).trim().replace(/^(?:(?:lett?[iyí]|bett?[iyí]|edd?[iyí]|hola|che|dale|bueno)[\s,.:;!]+)+/i, '').trim();
  const t = sinAcentos(original).replace(/[¿?¡!.]+$/g, '').replace(/^¿\s*/, '').trim();
  if (!t || t.length > 600) return null;
  let x;
  // Comando literal: "ejecutá: du -sh ~/Descargas"
  if ((x = /^(?:ejecuta|ejecutar|corre|correr|tira)(?:\s+en\s+la\s+(?:pc|compu))?\s*:\s*([\s\S]+)$/i.exec(original.normalize('NFD').replace(/[̀-ͯ]/g, '')))) {
    const i = original.indexOf(':');
    return { tipo: 'comando', comando: original.slice(i + 1).trim() };
  }
  if (new RegExp(String.raw`^(?:como\s+(?:esta|anda|va|viene)\s+${PC}|revisa(?:me)?\s+${PC}|estado\s+de\s+${PC}|(?:por\s+que\s+)?(?:esta|anda)\s+lenta\s+${PC}|${PC}\s+(?:esta|anda)\s+lenta|chequea\s+${PC}|diagnostico\s+de\s+${PC})$`).test(t)) return { tipo: 'accion', accion: 'estado' };
  if (/^(?:como\s+(?:esta|anda|estan|andan)\s+(?:el\s+disco|los\s+discos|el\s+ssd)|cuanto\s+espacio\s+(?:queda|hay|tengo|libre)|salud\s+de\s+los\s+discos|revisa\s+(?:el\s+disco|los\s+discos))(?:\s+de\s+la\s+pc)?$/.test(t)) return { tipo: 'accion', accion: 'disco' };
  if (/^(?:medi(?:me)?|mide|proba|hace(?:me)?\s+un)\s+(?:la\s+)?(?:velocidad(?:\s+de\s+internet)?|internet|speed\s*test|test\s+de\s+velocidad)$|^(?:como\s+(?:esta|anda|va)\s+(?:el\s+)?(?:internet|wifi|wi-fi)|velocidad\s+de\s+internet|speed\s*test|que\s+velocidad\s+(?:tengo|tiene\s+internet))$/.test(t)) return { tipo: 'accion', accion: 'velocidad' };
  if (/^(?:(?:estan\s+andando|como\s+estan|revisa)\s+los\s+servicios|anda\s+(?:todo|ollama|samba))(?:\s+de\s+la\s+pc)?$/.test(t)) return { tipo: 'accion', accion: 'servicios' };
  if (new RegExp(String.raw`^hay\s+actualizaciones(?:\s+(?:pendientes|para\s+${PC}|de\s+ubuntu))?$`).test(t)) return { tipo: 'accion', accion: 'actualizaciones' };
  if (/^instala\s+(?:las\s+)?(?:actualizaciones\s+de\s+seguridad|parches\s+de\s+seguridad)$/.test(t)) return { tipo: 'accion', accion: 'seguridad' };
  if (new RegExp(String.raw`^(?:actualiza|actualizar)\s+(?:${PC}|el\s+sistema|todo)$|^instala\s+(?:todas\s+)?las\s+actualizaciones$`).test(t)) return { tipo: 'accion', accion: 'actualizar' };
  if (new RegExp(String.raw`^(?:limpia|limpiar|libera(?:\s+espacio\s+en)?|hace\s+(?:una\s+)?limpieza\s+de)\s+(?:${PC}|el\s+disco|espacio)$`).test(t)) return { tipo: 'accion', accion: 'limpiar' };
  if ((x = /^reinicia(?:r)?\s+(?:el\s+|la\s+)?(trabajador|ollama|el\s+modelo|modelo|musica|ayudante(?:\s+de\s+musica)?|samba|carpeta\s+compartida|pc|compu|computadora|maquina)$/.exec(t))) {
    const que = x[1];
    const accion = /trabajador/.test(que) ? 'reiniciar_trabajador' : /ollama|modelo/.test(que) ? 'reiniciar_ollama' : /musica|ayudante/.test(que) ? 'reiniciar_musica' : /samba|carpeta/.test(que) ? 'reiniciar_samba' : 'reiniciar_pc';
    return { tipo: 'accion', accion };
  }
  // Pedido libre sobre la PC: "en la PC, fijate qué ocupa más lugar en Descargas" → Leti propone un comando
  if ((x = /^en\s+la\s+(?:pc|compu)[\s,:]+(.{5,})$/.exec(t))) return { tipo: 'proponer', pedido: original.replace(/^en\s+la\s+(?:pc|compu)[\s,:]+/i, '') };
  // "fijate vos en la PC", "¿podés verlo en la compu?", "revisá en la PC qué GPU tiene": también es para la PC
  const MIRAR = String.raw`\b(?:fija\w*|mira\w*|revisa\w*|averigu\w*|cheque\w*|ver(?:lo|la|ifica\w*)?|busca\w*)\b`;
  if (new RegExp(`${MIRAR}.*\\b(?:en|desde)\\s+(?:la\\s+)?(?:pc|compu|computadora|maquina)\\b`).test(t)
    || new RegExp(`\\b(?:en|desde)\\s+(?:la\\s+)?(?:pc|compu)\\b.*${MIRAR}`).test(t)) return { tipo: 'proponer', pedido: original, conContexto: true };
  return null;
}

// ---------- Ejecutar o pedir aprobación ----------

async function permitido(usuario, comando) {
  return Boolean(await db.plataforma.pcPermisos.findOne({ usuarioId: usuario.id, comando: String(comando).trim() }));
}

async function encolar(tarea) {
  const t = await nodo.encolar({ tipo: nodo.TIPO_SISTEMA, entrada: { accion: tarea.accion, ...(tarea.comando ? { comando: tarea.comando } : {}) }, ref: { tareaId: String(tarea._id) } });
  return db.plataforma.pcTareas.update(tarea._id, { estado: 'en_cola', trabajoId: String(t._id) });
}

const textoPregunta = (tarea) => tarea.accion === 'comando'
  ? `Para eso quiero ejecutar en la PC:\n\`\`\`\n${tarea.comando}\n\`\`\`\n${tarea.explicacion ? `${tarea.explicacion}\n` : ''}¿Lo hago? Corre con tu usuario, sin permisos de administrador.`
  : `¿${ACCIONES[tarea.accion].nombre}? Necesito tu OK para esto.`;

/** Atiende un pedido sobre la PC desde el chat. Devuelve { texto, estado, pcTareaId }. */
export async function atender(usuario, c, mensajeLetiId, pedido) {
  if (pedido.tipo === 'proponer') return proponer(usuario, c, mensajeLetiId, pedido.pedido, pedido.conContexto);
  const accion = pedido.tipo === 'comando' ? 'comando' : pedido.accion;
  const comando = pedido.tipo === 'comando' ? String(pedido.comando || '').trim() : '';
  if (comando) {
    const problema = revisarComando(comando);
    if (problema) return { texto: problema, estado: 'listo' };
  }
  const tarea = await db.plataforma.pcTareas.create({ usuarioId: usuario.id, conversacionId: c._id, mensajeId: mensajeLetiId, accion, comando, explicacion: pedido.explicacion || '', estado: 'esperando' });
  const sola = ACCIONES[accion].nivel === 'sola' || (accion === 'comando' && await permitido(usuario, comando));
  if (!sola) return { texto: textoPregunta(tarea), estado: 'listo', pcTareaId: String(tarea._id), accion: 'pc_aprobar' };
  await encolar(tarea);
  return { texto: '', estado: 'pendiente', pcTareaId: String(tarea._id), accion: 'pc' };
}

/** Le pide al modelo un comando para un pedido libre; después pasa por la aprobación. */
async function proponer(usuario, c, mensajeLetiId, pedido, conContexto = false) {
  // Si el pedido se apoya en lo anterior ("fijate vos en la PC"), se le pasa al modelo la charla reciente.
  let antes = '';
  if (conContexto && c?._id) {
    const ultimos = (await db.plataforma.letiMensajes.list({ conversacionId: c._id, estado: 'listo' }, { sort: { createdAt: -1 }, limit: 5 })).reverse();
    antes = ultimos.map((m) => `${m.rol === 'usuario' ? 'Él' : 'Leti'}: ${String(m.texto).slice(0, 600)}`).join('\n');
  }
  const t = await nodo.encolar({
    tipo: nodo.TIPO_INTENCION,
    entrada: {
      sistema: [
        'Sos una experta en Ubuntu. Te piden algo para hacer en una PC con Ubuntu 26.04 (usuario normal, sin sudo).',
        'Respondé SOLO un JSON con: "comando" (UN comando de bash, de una línea, que no use sudo, que no borre nada salvo que lo pidan explícitamente, y que no apague la PC) y "explicacion" (una oración en castellano: qué hace).',
        'Si no se puede hacer sin permisos de administrador o es peligroso, devolvé "comando": "" y explicá por qué.',
        'Las carpetas importantes: /srv/compartido (Resguardo y Biblioteca), /opt/leadflow-trabajador, ~/Descargas.',
      ].join('\n'),
      mensajes: [{ role: 'user', content: `${antes ? `Charla reciente (para entender a qué se refiere):\n${antes}\n\nPedido: ` : ''}${String(pedido).slice(0, 500)}` }],
      formato: { type: 'object', properties: { comando: { type: 'string' }, explicacion: { type: 'string' } }, required: ['comando', 'explicacion'] },
      maxTokens: 200,
    },
    ref: { proponer: true, usuarioId: String(usuario.id), conversacionId: String(c._id), mensajeId: String(mensajeLetiId) },
  });
  void t;
  return { texto: '', estado: 'pendiente', accion: 'pc' };
}

/** La propuesta del modelo volvió (lo llama el resolver de intenciones de Leti). */
export async function propuestaLista(ref, textoModelo) {
  const m = await db.plataforma.letiMensajes.get(ref.mensajeId);
  if (!m) return;
  let j = {};
  try { j = JSON.parse(textoModelo); } catch { /* respuesta rota */ }
  const comando = String(j.comando || '').trim().split('\n')[0];
  if (!comando) {
    await db.plataforma.letiMensajes.update(m._id, { estado: 'listo', texto: `No encontré una forma segura de hacerlo. ${j.explicacion || ''}`.trim() });
    return;
  }
  const usuario = { id: ref.usuarioId };
  const r = await atender(usuario, { _id: ref.conversacionId }, m._id, { tipo: 'comando', comando, explicacion: String(j.explicacion || '').slice(0, 300) });
  await db.plataforma.letiMensajes.update(m._id, { texto: r.texto, estado: r.estado, pcTareaId: r.pcTareaId || '', accion: r.accion || 'pc' });
}

/** Tu respuesta a una propuesta: aprobar (y opcionalmente "la próxima hacelo sola") o rechazar. */
export async function decidir(usuario, id, { decision, aprender = false } = {}) {
  const tarea = await db.plataforma.pcTareas.get(id);
  if (!tarea || String(tarea.usuarioId) !== String(usuario.id)) throw noEncontrado('Propuesta no encontrada.');
  if (tarea.estado !== 'esperando') throw conflicto('Esa propuesta ya se resolvió.');
  if (decision === 'rechazar') {
    await db.plataforma.pcTareas.update(tarea._id, { estado: 'rechazada' });
    if (tarea.mensajeId) await db.plataforma.letiMensajes.update(tarea.mensajeId, { texto: `${textoPregunta(tarea)}\n\n— No lo hice.`, accion: 'pc' });
    return { ok: true };
  }
  if (decision !== 'aprobar') throw badRequest('Decisión inválida.');
  if (tarea.accion === 'comando') {
    const problema = revisarComando(tarea.comando);
    if (problema) throw badRequest(problema);
    if (aprender) await db.plataforma.pcPermisos.create({ usuarioId: usuario.id, comando: tarea.comando, explicacion: tarea.explicacion }).catch(() => null);
  }
  await db.plataforma.pcTareas.update(tarea._id, { aprobadaEn: new Date() });
  await encolar(tarea);
  if (tarea.mensajeId) await db.plataforma.letiMensajes.update(tarea.mensajeId, { texto: '', estado: 'pendiente', accion: 'pc' });
  return { ok: true };
}

export async function listar(usuario) {
  const [tareas, permisos] = await Promise.all([
    db.plataforma.pcTareas.list({ usuarioId: usuario.id }, { sort: { createdAt: -1 }, limit: 50 }),
    db.plataforma.pcPermisos.list({ usuarioId: usuario.id }, { sort: { createdAt: -1 }, limit: 200 }),
  ]);
  return { tareas, permisos };
}
export async function olvidarPermiso(usuario, id) {
  const p = await db.plataforma.pcPermisos.get(id);
  if (!p || String(p.usuarioId) !== String(usuario.id)) throw noEncontrado('Permiso no encontrado.');
  await db.plataforma.pcPermisos.remove(p._id);
  return { ok: true };
}

// ---------- Resultados en castellano ----------

const gb = (b) => `${(b / 2 ** 30).toFixed(1).replace('.', ',')} GB`;
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const SERVICIOS = { 'leadflow-trabajador': 'Trabajador', 'leti-escritorio': 'Ayudante de música', docker: 'Docker', smbd: 'Carpeta compartida (Samba)', ollama: 'Ollama (modelo)' };

/** Lo raro que hay que avisar, a partir de una revisión. */
export function alertas(e) {
  const a = [];
  if (!e) return a;
  if (e.memoria && e.memoria.disponible / e.memoria.total < 0.1) a.push(`Queda poca memoria libre (${gb(e.memoria.disponible)} de ${gb(e.memoria.total)}).`);
  if (e.memoria?.swapTotal && e.memoria.swapUsado / e.memoria.swapTotal > 0.5) a.push(`Está usando mucho swap (${gb(e.memoria.swapUsado)}): la memoria no alcanza.`);
  for (const d of e.discos || []) if (d.total && d.libre / d.total < 0.1) a.push(`El disco ${d.punto} está casi lleno (quedan ${gb(d.libre)}).`);
  if (e.temperatura && e.temperatura >= 85) a.push(`La temperatura está alta (${Math.round(e.temperatura)} °C).`);
  for (const [k, v] of Object.entries(e.servicios || {})) if (SERVICIOS[k] && v !== 'active' && k !== 'ollama') a.push(`${SERVICIOS[k]} no está andando (${v}).`);
  if (e.actualizaciones?.seguridad) a.push(`Hay ${e.actualizaciones.seguridad} actualización/es de seguridad pendientes.`);
  return a;
}

export function textoResultado(r) {
  const e = r;
  switch (r.accion) {
    case 'estado': {
      const m = e.memoria;
      const lineas = [
        `**La PC** (prendida hace ${Math.round(e.encendidaHace / 3600)} h):`,
        `- Memoria: ${gb(m.total - m.disponible)} usados de ${gb(m.total)} (${pct(m.total - m.disponible, m.total)}%)${m.swapUsado > 0 ? ` · swap: ${gb(m.swapUsado)}` : ''}`,
        `- Procesador: carga ${e.carga.toFixed(1).replace('.', ',')} con ${e.nucleos} núcleos${e.carga > e.nucleos ? ' (está exigido)' : ''}${e.temperatura ? ` · ${Math.round(e.temperatura)} °C` : ''}`,
        ...(e.discos || []).map((d) => `- Disco ${d.punto}: ${gb(d.libre)} libres de ${gb(d.total)}`),
        `- Servicios: ${Object.entries(e.servicios || {}).filter(([k]) => SERVICIOS[k]).map(([k, v]) => `${SERVICIOS[k]} ${v === 'active' ? '✓' : '✗'}`).join(', ')}`,
        `- Lo que más memoria usa: ${(e.procesos || []).slice(0, 4).map((p) => `${p.nombre} ${gb(p.bytes)}`).join(', ')}`,
        `- Actualizaciones pendientes: ${e.actualizaciones?.total || 0}${e.actualizaciones?.seguridad ? ` (${e.actualizaciones.seguridad} de seguridad)` : ''}`,
      ];
      const al = alertas(e);
      lineas.push(al.length ? `\n**Para revisar:**\n${al.map((x) => `- ${x}`).join('\n')}` : '\nTodo en orden. 🙂');
      return lineas.join('\n');
    }
    case 'disco':
      return [...(e.discos || []).map((d) => `- ${d.punto}: ${gb(d.libre)} libres de ${gb(d.total)} (${pct(d.usado, d.total)}% usado)`),
        e.salud?.error ? `\nSalud: ${e.salud.error}` : `\nSalud de los discos:\n\`\`\`\n${String(e.salud?.texto || '').trim() || 'sin datos'}\n\`\`\``].join('\n');
    case 'servicios':
      return Object.entries(e.servicios || {}).filter(([k]) => SERVICIOS[k]).map(([k, v]) => `- ${SERVICIOS[k]}: ${v === 'active' ? 'andando ✓' : `${v} ✗`}`).join('\n') + (e.servicios?.modelos?.length ? `\n- Modelo cargado: ${e.servicios.modelos.join(', ')}` : '');
    case 'actualizaciones':
      return e.actualizaciones.total ? `Hay ${e.actualizaciones.total} actualizaciones (${e.actualizaciones.seguridad} de seguridad), por ejemplo: ${e.actualizaciones.ejemplos.join(', ')}. Decime "instalá las actualizaciones de seguridad" o "actualizá la PC".` : 'Ubuntu está al día. ✓';
    case 'velocidad': {
      const i = e.internet || {};
      const w = e.wifi;
      const calidad = (dbm) => (dbm >= -55 ? 'muy buena' : dbm >= -67 ? 'buena' : dbm >= -75 ? 'floja' : 'mala');
      const lineas = [`**Internet:** bajada ${String(i.bajada).replace('.', ',')} Mbps · subida ${String(i.subida).replace('.', ',')} Mbps · ping ${i.ping} ms${i.proveedor ? ` (${i.proveedor})` : ''}`];
      if (w?.conectado) lineas.push(`**Wi-Fi:** señal ${w.senal} dBm (${calidad(w.senal)}) · ${w.frecuencia >= 5000 ? '5 GHz' : '2,4 GHz'}${Number.isFinite(w.velocidad) ? ` · enlace ${w.velocidad} Mbit/s` : ''}${w.red ? ` · red "${w.red}"` : ''}`);
      else if (w && !w.conectado) lineas.push('**Wi-Fi:** no está conectado (la PC sale por cable).');
      if (e.local) lineas.push(`**Hasta el router:** ${e.local.perdida}% de paquetes perdidos${Number.isFinite(e.local.promedio) ? ` · ${String(Math.round(e.local.promedio * 10) / 10).replace('.', ',')} ms` : ''}${e.local.perdida > 0 || e.local.promedio > 30 ? ' → el problema está en el Wi-Fi de la PC' : ' (bien)'}`);
      if (i.distancia > 1000) lineas.push(`Ojo: midió contra un servidor lejano (${i.servidor}, a ${i.distancia} km), así que la velocidad real puede ser mayor.`);
      if (w?.conectado && w.senal < -70) lineas.push('La señal está floja: probá la antena en otro puerto, con un alargue USB o más cerca del router.');
      if (w?.conectado && w.frecuencia < 5000 && i.bajada < 60) lineas.push('El Wi-Fi de 2,4 GHz de esta antena rinde unos 30–40 Mbps como máximo: para aprovechar tu plan, conectá la PC por cable al router.');
      if (e.comparacion) lineas.push(e.comparacion);
      return lineas.join('\n');
    }
    case 'comando':
      return `${e.codigo === 0 ? 'Listo' : `Terminó con error (código ${e.codigo})`}${e.tiempo ? ' — se cortó por tiempo' : ''}:\n\`\`\`\n${String(e.salida || '').trim() || '(sin salida)'}\n\`\`\``;
    default:
      return `${e.codigo === 0 ? `Listo: ${ACCIONES[r.accion]?.nombre || r.accion}.` : `No salió bien (código ${e.codigo}).`}${e.salida ? `\n\`\`\`\n${String(e.salida).trim().slice(-1500)}\n\`\`\`` : ''}`;
  }
}

// La PC devolvió el resultado.
nodo.alResolver(nodo.TIPO_SISTEMA, async (t, texto) => {
  const tarea = await db.plataforma.pcTareas.get(t.ref?.tareaId);
  if (!tarea) return;
  let r;
  try { r = JSON.parse(texto); } catch { r = { accion: tarea.accion, codigo: 1, salida: String(texto).slice(0, 1500) }; }
  // Velocidad: comparar con las mediciones anteriores
  if (r.accion === 'velocidad' && r.internet) {
    const previas = (await db.plataforma.pcTareas.list({ usuarioId: tarea.usuarioId, accion: 'velocidad', estado: 'hecha' }, { sort: { createdAt: -1 }, limit: 10 }))
      .map((x) => x.resultado?.internet?.bajada).filter((n) => Number.isFinite(n));
    if (previas.length) {
      const prom = previas.reduce((a, b) => a + b, 0) / previas.length;
      const dif = Math.round(((r.internet.bajada - prom) / prom) * 100);
      r.comparacion = `Comparado con las últimas ${previas.length} mediciones (promedio ${prom.toFixed(1).replace('.', ',')} Mbps de bajada): ${Math.abs(dif) < 15 ? 'igual que siempre' : dif > 0 ? `${dif}% más rápido` : `${-dif}% más lento`}.`;
    }
  }
  await db.plataforma.pcTareas.update(tarea._id, { estado: 'hecha', resultado: r });
  if (tarea.origen === 'diaria') return revisionDiariaLista(tarea, r);
  if (tarea.mensajeId) await db.plataforma.letiMensajes.update(tarea.mensajeId, { texto: textoResultado(r), estado: 'listo', accion: 'pc' });
});
nodo.alFallar(nodo.TIPO_SISTEMA, async (t, error) => {
  const tarea = await db.plataforma.pcTareas.get(t.ref?.tareaId);
  if (!tarea) return;
  await db.plataforma.pcTareas.update(tarea._id, { estado: 'error', error: String(error).slice(0, 500) });
  if (tarea.mensajeId) await db.plataforma.letiMensajes.update(tarea.mensajeId, { texto: `No pude: ${error}`, estado: 'listo', accion: 'pc' });
});

// ---------- Revisión diaria ----------

const hoyAR = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
let ultimaDiaria = '';

/** Una vez por día (después de las 9), si la PC está: revisa y avisa solo si hay algo raro. */
export async function revisionDiaria({ forzar = false } = {}) {
  const hora = new Date(Date.now() - 3 * 3600e3).getUTCHours();
  if (!forzar && (ultimaDiaria === hoyAR() || hora < 9)) return null;
  const sup = (await db.plataforma.usuarios.list({ rol: 'superadmin' }, { limit: 1 }))[0];
  if (!sup || !(await nodo.enLinea())) return null;
  // Solo si la PC tiene un trabajador que sabe hacerlo (1.7.0 o más nuevo)
  const version = String((await nodo.obtenerNodo())?.info?.version || '0').split('.').map(Number);
  if (!forzar && (version[0] < 1 || (version[0] === 1 && (version[1] || 0) < 7))) return null;
  ultimaDiaria = hoyAR();
  const tarea = await db.plataforma.pcTareas.create({ usuarioId: sup._id, accion: 'estado', origen: 'diaria', estado: 'esperando' });
  return encolar(tarea);
}

async function revisionDiariaLista(tarea, r) {
  const al = alertas(r);
  // Las actualizaciones de seguridad las instala sola
  if (r.actualizaciones?.seguridad) {
    const s = await db.plataforma.pcTareas.create({ usuarioId: tarea.usuarioId, accion: 'seguridad', origen: 'diaria-seguridad', estado: 'esperando' });
    await encolar(s);
  }
  if (!al.length) return;
  const conv = (await db.plataforma.letiConversaciones.list({ usuarioId: tarea.usuarioId }, { sort: { ultimaActividad: -1 }, limit: 1 }))[0]
    || await db.plataforma.letiConversaciones.create({ usuarioId: tarea.usuarioId, titulo: 'Revisión de la PC', ultimaActividad: new Date() });
  await db.plataforma.letiMensajes.create({ conversacionId: conv._id, rol: 'leti', estado: 'listo', accion: 'pc',
    texto: `Revisé la PC esta mañana y hay algo para mirar:\n${al.map((x) => `- ${x}`).join('\n')}${r.actualizaciones?.seguridad ? '\n\nLas actualizaciones de seguridad ya las estoy instalando.' : ''}` });
  await db.plataforma.letiConversaciones.update(conv._id, { ultimaActividad: new Date() });
}
