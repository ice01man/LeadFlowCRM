// "Cargá el plan del PDF en el cliente X": la PC devuelve el texto del documento, el código saca el cronograma
// (Fase/Etapa con viñetas, Semana N, Mes N, Meses A-B), le pone fechas y, con tu OK, lo guarda en el
// Plan de consultoría del cliente. El modelo no escribe en el CRM.
import crypto from 'node:crypto';
import { db } from '../store/index.js';
import * as nodo from './nodoIA.js';
import { ctxDe, clienteDeLaCharla } from './letiCRM.js';
import { guardarPlan, cambiarEstado } from './consultoria.js';

const sinAcentos = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const DIA = 864e5;
const iso = (d) => (d ? new Date(d).toISOString() : null);
const codigo = (p) => `${p}${crypto.randomBytes(4).toString('hex')}`;
const fmt = (d) => new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'numeric', timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date(d));

/** "cargá el plan del PDF en el cliente Dieguito Beccari" → { cliente: 'Dieguito Beccari' } */
export function interpretar(textoOriginal = '') {
  const t = sinAcentos(textoOriginal).replace(/[¿?¡!.]+$/g, '').trim();
  if (t.length > 300) return null;
  const x = /\b(?:carga|cargame|cargar|cargalo|cargala|subi|subime|pasa|pasame|arma|armame|armar|crea|creame|importa|importame|pone|poneme|mete|hace|haceme|genera|generame|prepara|preparame|propone|proponeme|deja|dejame)\s+(?:(?:el|un|este|ese|tu)\s+)?plan(?:\s+de\s+(?:trabajo|accion|consultoria))?\b(.*)$/.exec(t);
  if (!x) {
    // Dicho de otra forma: "podrías pasar las tareas del plan a Dieguito?", "quiero que cargues el plan de trabajo de X"
    if (/\bplan\s+de\s+(?:pagos?|ahorro|deudas?|cuotas|gastos|estudio|entrenamiento|comidas?|viaje|vacaciones|lectura)\b/.test(t)) return null;
    const verbo = /\b(?:carg|sub|pas|arm|cre|import|gener|prepar|met|pon|agreg|guard)\w*\b/.test(t);
    const delPlan = /\btareas\s+del\s+plan\b|\bplan\s+de\s+(?:trabajo|accion|consultoria)\b|\bel\s+plan\b/.test(t);
    return verbo && delPlan && !/^(?:como|que|cual|donde|cuando|por\s*que)\b/.test(t.replace(/^[¿¡\s]+/, '').replace(/^(?:lett?[iy]|hola|che)[\s,]+/, '')) ? { cliente: t } : null;
  }
  // "armame un plan de pagos / de ahorro / de estudio" no es un plan de trabajo de un cliente
  if (/^\s*de\s+(?:pagos?|ahorro|deudas?|cuotas|gastos|estudio|entrenamiento|comidas?|viaje|vacaciones|lectura)\b/.test(x[1])) return null;
  const cliente = /^.*?\b(?:en|al|para)\s+(?:el\s+|la\s+)?(?:cliente\s+|crm\s+de\s+)?([a-z0-9][^,.;]*)$/.exec(x[1])?.[1]?.replace(/\s+(?:con|segun|del|desde)\s+.*$/, '').trim() || '';
  const armar = !/\b(?:pdf|documento|archivo|adjunto)\b/.test(t) && /\b(?:arma|armame|armar|crea|creame|hace|haceme|genera|generame|prepara|preparame|propone|proponeme)\s+(?:(?:el|un|este|ese|tu)\s+)?plan\b/.test(t);
  return armar ? { cliente, armar } : { cliente };
}

// ---------- Sacar el cronograma del texto ----------

const UNIDAD = String.raw`(semana|semanas|mes|meses|fase|etapa|paso|dia|dias)`;
const ITEM = new RegExp(String.raw`^(?:[-•▪●◦*]\s*)?${UNIDAD}\s*(\d{1,2})(?:\s*(?:-|–|a|al|y)\s*(\d{1,2}))?\s*(?:[:.)\-–—]\s*|\s{2,})(.{3,})$`, 'i');
const VINETA = /^(?:[-•▪●◦*✓✔]|\d{1,2}[.)])\s+(.{3,})$/;
const sumarMeses = (d, n) => { const x = new Date(d); x.setMonth(x.getMonth() + n); return x; };

/**
 * Devuelve [{ nombre, tareas: [{ titulo, fecha }] }]:
 * - "Fase 2: Lanzamiento" con viñetas abajo → una fase con esas tareas;
 * - "Semana 3: Carga de catálogo", "Mes 1: …", "Meses 2-6: …" → tareas agrupadas en fases por período.
 */
export function extraerPlan(texto, inicio = new Date()) {
  const base = new Date(inicio); base.setHours(12, 0, 0, 0);
  // Lo que escribe el modelo viene en markdown: "### Fase 1: …", "**Semana 2:** …", "1. **Mes 1** – …"
  const lineas = String(texto || '').replace(/\f/g, '\n').split('\n')
    .map((l) => l.replace(/\*\*|__|`/g, '').replace(/^\s*#{1,6}\s*/, '').replace(/^(\s*)\d{1,2}[.)]\s+(?=(?:semana|mes|meses|fase|etapa|paso|dia|dias)\s*\d)/i, '$1').replace(/\s+$/, ''))
    .filter((l) => l.trim());
  const fases = []; const vistas = new Set();
  let actual = null;
  const fin = (unidad, n) => {
    const u = sinAcentos(unidad);
    if (/^semana/.test(u)) return new Date(base.getTime() + (7 * n - 1) * DIA);
    if (/^mes/.test(u)) return new Date(sumarMeses(base, n).getTime() - DIA);
    if (/^dia/.test(u)) return new Date(base.getTime() + (n - 1) * DIA);
    return null;
  };
  const faseDe = (nombre) => fases.find((f) => f.nombre === nombre) || (fases.push({ nombre, tareas: [] }), fases.at(-1));
  const agregar = (fase, titulo, fecha, periodo = false) => {
    const t = titulo.replace(/\s{2,}/g, ' ').replace(/[.;:]$/, '').trim().slice(0, 200);
    const clave = sinAcentos(t);
    if (t.length < 4 || /^\$?\s?[\d.,]+(?:\s*(?:pesos|ars|usd))?$/i.test(t) || vistas.has(clave) || fase.tareas.length >= 50) return;
    vistas.add(clave);
    fase.tareas.push({ titulo: t.charAt(0).toUpperCase() + t.slice(1), fecha, ...(periodo ? { periodo } : {}) });
  };
  let seccion = '';
  for (let i = 0; i < lineas.length; i++) {
    const linea = lineas[i].trim();
    if (/\.{5,}/.test(linea)) continue; // renglones del índice ("3.1 Trimestre 1 ........ 3")
    // Un documento con secciones numeradas ("3.1 Trimestre 1 (Mes 1-3): …", "6.4 Cronograma web"): cada una es una fase
    const sec = /^\d{1,2}\.\d{1,2}(?:\.\d{1,2})*\s+(\S.{3,99})$/.exec(linea);
    if (sec) { seccion = sec[1].trim(); actual = null; continue; }
    const m = ITEM.exec(linea);
    if (m) {
      const unidad = sinAcentos(m[1]);
      const desde = Number(m[2]); const hasta = Number(m[3] || m[2]);
      if (/^(?:fase|etapa|paso)/.test(unidad)) {
        actual = faseDe(`${m[1].charAt(0).toUpperCase()}${m[1].slice(1).toLowerCase()} ${desde}: ${m[4].trim().slice(0, 100)}`);
        continue;
      }
      if (hasta < desde || hasta > 60) continue;
      const nombre = seccion || (/^semana/.test(unidad) ? 'Primeras semanas' : desde === hasta ? `Mes ${desde}` : `Meses ${desde} a ${hasta}`);
      const etiqueta = /^semana/.test(unidad) ? `Semana ${desde}${hasta !== desde ? `-${hasta}` : ''}: ` : '';
      // Un título suelto ("Diagnóstico:") solo se queda con las semanas que vienen como viñetas debajo
      const enActual = actual && !/^(?:Primeras semanas|Mes)/.test(actual.nombre) && (!actual.titulado || /^[-•▪●◦*]/.test(linea));
      // "Setup tecnológico: Implementación del CRM. Migración de…" → hasta el primer punto
      // (en un PDF el renglón se corta: se suman hasta 2 renglones de continuación)
      let frase = m[4];
      for (let k = 1; k <= 2 && !/\.(?:\s|$)/.test(frase) && lineas[i + k]; k++) {
        const sig = lineas[i + k].trim();
        if (/^[-•▪●◦*○✓✔]|^\d/.test(sig) || ITEM.test(sig) || /:$/.test(sig)) break;
        frase += ` ${sig}`;
      }
      const que = frase.split(/\.(?:\s|$)/)[0].slice(0, 160);
      agregar(enActual ? actual : faseDe(nombre), `${etiqueta}${que.length >= 8 ? que : frase}`, fin(unidad, hasta), true);
      continue;
    }
    const v = VINETA.exec(linea);
    if (v) { agregar(actual || faseDe('Plan de trabajo'), v[1], null); continue; }
    // Un título corto que termina en ":" (o venía como "### Título") abre una fase con las viñetas de abajo
    const titulo = /^([A-ZÁÉÍÓÚÑ¿][^:]{2,70}):$/.exec(linea);
    if (titulo && !/^(?:tareas|objetivos?|resumen|notas?|importante)$/i.test(sinAcentos(titulo[1]).trim())) { actual = faseDe(titulo[1].trim()); actual.titulado = true; }
  }
  // Si el documento tiene cronograma (semanas, meses), las viñetas sueltas son texto del documento, no tareas:
  // quedan solo las del cronograma y las de fases con nombre ("Fase 2: …").
  if (fases.reduce((a, f) => a + f.tareas.filter((t) => t.periodo).length, 0) >= 3) {
    for (const f of fases) if (!/^(?:Fase|Etapa|Paso) \d/.test(f.nombre)) f.tareas = f.tareas.filter((t) => t.periodo);
  }
  for (const f of fases) for (const t of f.tareas) delete t.periodo;
  // Fechas: las tareas sin fecha toman la de la fase siguiente con fecha o se reparten cada dos semanas
  // En orden de calendario: la fase cuya primera tarea vence antes va primero (las sin fecha, al final)
  const primera = (f) => Math.min(...f.tareas.map((t) => (t.fecha ? new Date(t.fecha).getTime() : Infinity)));
  const conTareas = fases.filter((f) => f.tareas.length).map((f, i) => ({ f, i })).sort((a, b) => (primera(a.f) - primera(b.f)) || (a.i - b.i)).map((x) => x.f).slice(0, 12);
  let ultima = base;
  for (const f of conTareas) {
    for (const t of f.tareas) {
      if (!t.fecha) t.fecha = new Date(ultima.getTime() + 7 * DIA);
      ultima = t.fecha > ultima ? t.fecha : ultima;
    }
    f.fechaFin = new Date(Math.max(...f.tareas.map((t) => new Date(t.fecha).getTime())));
  }
  return conTareas;
}

// ---------- Flujo ----------

/**
 * El PDF que ya le pasaste en otra charla: el adjunto más reciente cuyo nombre tenga el nombre del cliente,
 * y si no, el más reciente que se llame "plan…".
 */
async function documentoDelCliente(usuario, org) {
  const palabras = sinAcentos(org.nombre).split(/[^a-z0-9]+/).filter((p) => p.length >= 4);
  const convs = (await db.plataforma.letiConversaciones.list({ usuarioId: usuario.id }, { sort: { ultimaActividad: -1 }, limit: 100 }))
    .filter((x) => x.documento?.archivo && /\.pdf$/i.test(x.documento.archivo));
  const nombre = (x) => sinAcentos(x.documento.archivo);
  const delCliente = convs.find((x) => palabras.some((p) => nombre(x).includes(p)));
  if (delCliente) return delCliente.documento.archivo;
  // Sin el nombre del cliente: el "plan…" más reciente de las últimas dos semanas (igual te lo muestro antes de guardar)
  return convs.find((x) => /\bplan/.test(nombre(x).replace(/[_-]/g, ' ')) && Date.now() - new Date(x.ultimaActividad) < 14 * DIA)?.documento.archivo || '';
}

/** Pide a la PC el texto del documento adjunto en la charla. */
export async function iniciar(usuario, c, { cliente = '', armar = false } = {}) {
  const recientes = await db.plataforma.letiMensajes.list({ conversacionId: c._id }, { sort: { createdAt: -1 }, limit: 10 });
  const org = await clienteDeLaCharla(cliente, cliente ? [] : recientes);
  if (!org) {
    const nombres = (await db.plataforma.organizaciones.list({}, { sort: { nombre: 1 }, limit: 30 })).filter((o) => o.activa !== false).map((o) => o.nombre);
    return { texto: `¿En qué cliente lo cargo? No encontré${cliente ? ` "${cliente}"` : ' el nombre'}. Tus clientes: ${nombres.join(', ')}. Decime, por ejemplo: "cargá el plan en ${nombres[0] || 'Empresa'}".` };
  }
  // 1) el PDF adjunto en esta charla
  let archivo = c.documento?.archivo || recientes.find((x) => x.rol === 'usuario' && /^📎\s*.+\.pdf$/i.test(String(x.texto || '').trim()))?.texto.trim().replace(/^📎\s*/, '') || '';
  if (!archivo) {
    // 2) el plan que ya está escrito en esta charla (lo que armó Leti o lo que pegaste)
    for (const msj of recientes) {
      const fases = extraerPlan(msj.texto);
      // Una lista suelta de viñetas no alcanza: tiene que tener fases, semanas o meses
      if (fases.some((f) => f.nombre !== 'Plan de trabajo') && fases.reduce((a, f) => a + f.tareas.length, 0) >= 3) return { texto: await proponer(c, org, fases, 'lo que armamos en esta charla') };
    }
    // 3) el PDF que le pasaste en otra charla (si pediste "cargá", no si pediste "armá" uno nuevo)
    if (!armar) archivo = await documentoDelCliente(usuario, org);
    // 4) si no hay nada, Leti lo arma con lo que hablaron y lo que estudió, y el código lo carga con tu OK
    if (!archivo) return generar(usuario, c, org, [...recientes].reverse());
  }
  const m = await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: '', estado: 'pendiente', accion: 'plan', avance: `Leyendo ${archivo} para armar el plan…` });
  const t = await nodo.encolar({ tipo: nodo.TIPO_DOCUMENTO, entrada: { accion: 'texto', archivo }, ref: { plan: true, mensajeId: String(m._id), conversacionId: String(c._id), organizacionId: String(org._id), cliente: org.nombre, archivo, usuarioId: String(usuario.id) } });
  await db.plataforma.letiMensajes.update(m._id, { trabajoId: String(t._id) });
  return { pendiente: true };
}

/** Llegó el texto del documento: se arma el plan y queda esperando tu OK. */
export async function textoListo(trabajo, respuesta) {
  const r = trabajo.ref || {};
  const m = r.mensajeId && await db.plataforma.letiMensajes.get(r.mensajeId);
  if (!m || m.estado !== 'pendiente') return;
  let datos;
  try { datos = JSON.parse(respuesta); } catch { datos = { texto: '' }; }
  const fases = extraerPlan(datos.texto);
  const total = fases.reduce((a, f) => a + f.tareas.length, 0);
  if (!total && String(datos.texto || '').trim().length > 200) {
    // El documento no trae renglones "Semana 2: …" / "Fase 1: …" (tablas, títulos sueltos…):
    // Leti lo pasa al formato fijo, sin inventar tareas, y el código saca fases y fechas de eso.
    await db.plataforma.letiMensajes.update(m._id, { avance: `${r.archivo} no trae el cronograma en renglones; lo estoy ordenando en fases y semanas…` });
    const t = await nodo.encolar({
      tipo: nodo.TIPO_LETI,
      entrada: {
        sistema: instruccionesPlan(r.cliente),
        mensajes: [{ role: 'user', content: `Este es el documento del plan de trabajo de ${r.cliente} (${r.archivo}). Pasalo al formato pedido usando SOLO las tareas y los plazos que figuran en el documento, sin inventar:\n\n${String(datos.texto).slice(0, 6000)}` }],
        maxTokens: 1400,
        biblioteca: 'no',
      },
      ref: { mensajeId: String(m._id), conversacionId: r.conversacionId, planGenerado: { organizacionId: r.organizacionId, cliente: r.cliente, archivo: r.archivo }, usuarioId: r.usuarioId },
    });
    await db.plataforma.letiMensajes.update(m._id, { trabajoId: String(t._id) });
    return;
  }
  if (!total) {
    await db.plataforma.letiMensajes.update(m._id, { estado: 'listo', avance: '', texto: `Leí ${r.archivo}, pero no encontré un cronograma que pueda cargar: busco renglones como "Fase 1: …" con viñetas abajo, o "Semana 2: …", "Mes 3: …". Si el plan está en una tabla o en otro formato, decime cómo está armado y lo ajusto.` });
    return;
  }
  const texto = await proponer({ _id: r.conversacionId }, { _id: r.organizacionId, nombre: r.cliente }, fases, r.archivo);
  await db.plataforma.letiMensajes.update(m._id, { estado: 'listo', avance: '', texto, accion: 'plan' });
}

/** Deja el plan esperando tu OK y devuelve el texto que lo muestra. */
async function proponer(c, org, fases, origen) {
  const total = fases.reduce((a, f) => a + f.tareas.length, 0);
  await db.plataforma.letiConversaciones.update(c._id, { pendienteAccion: { accion: 'plan', organizacionId: String(org._id), cliente: org.nombre, archivo: origen, fases, cuando: new Date() } });
  return [`Armé el plan de **${org.nombre}** con ${origen}: **${fases.length} fases y ${total} tareas**, con fechas desde hoy.`, '',
    ...fases.map((f) => `**${f.nombre}** (hasta el ${fmt(f.fechaFin)})\n${f.tareas.slice(0, 8).map((t) => `- ${t.titulo} · ${fmt(t.fecha)}`).join('\n')}${f.tareas.length > 8 ? `\n- … y ${f.tareas.length - 8} más` : ''}`), '',
    `¿Lo cargo? Respondé **"sí"** o **"no"**. Con el sí:`,
    `- lo guardo en el **Plan de consultoría** de ${org.nombre} y lo pongo **en curso** (si el cliente ya tiene plan, sumo estas fases; las que se llamen igual se reemplazan);`,
    `- creo cada tarea en **${org.nombre} → Tareas**, con su fecha, para el seguimiento.`,
    ...(/\.pdf$/i.test(origen) ? [`Si ${origen} no es el plan de ${org.nombre}, decime "no" y adjuntá el correcto con 📎.`] : [])].join('\n');
}

// ---------- Leti arma el plan (sin PDF) ----------

function instruccionesPlan(cliente) {
  return `Sos Leti, la asistente de Paulo, consultor comercial. Armá el plan de trabajo de consultoría para el cliente ${cliente}, usando lo que hablaron en la charla y lo que estudiaste.
Escribí SOLO el plan, en español, con este formato exacto (sin tablas, sin negritas, sin introducción ni cierre):
Fase 1: <nombre de la fase>
- Semana 1: <tarea concreta que empieza con un verbo>
- Semana 2: <otra tarea>
Fase 2: <nombre>
- Semana 3: <tarea>
Reglas: entre 3 y 5 fases; entre 2 y 5 tareas por fase; el número de semana se cuenta desde el inicio del plan y nunca baja; tareas cortas (menos de 15 palabras) y que se puedan marcar como hechas.`;
}

async function generar(usuario, c, org, mensajes) {
  const charla = mensajes.filter((x) => x.estado === 'listo' && x.texto).slice(-8)
    .map((x) => ({ role: x.rol === 'leti' ? 'assistant' : 'user', content: x.texto.slice(0, 1500) }));
  while (charla.length && charla[0].role !== 'user') charla.shift();
  const m = await db.plataforma.letiMensajes.create({ conversacionId: c._id, rol: 'leti', texto: '', estado: 'pendiente', accion: 'plan', avance: `Armando el plan de trabajo de ${org.nombre}…` });
  const t = await nodo.encolar({
    tipo: nodo.TIPO_LETI,
    entrada: {
      sistema: instruccionesPlan(org.nombre),
      mensajes: [...charla, { role: 'user', content: `Armá el plan de trabajo de ${org.nombre} con el formato pedido.` }],
      maxTokens: 1400,
      biblioteca: 'auto',
      pregunta: `plan de trabajo consultoría ${org.nombre} ${charla.filter((x) => x.role === 'user').map((x) => x.content).join(' ')}`.slice(0, 500),
    },
    ref: { mensajeId: String(m._id), conversacionId: String(c._id), planGenerado: { organizacionId: String(org._id), cliente: org.nombre }, usuarioId: String(usuario.id) },
  });
  await db.plataforma.letiMensajes.update(m._id, { trabajoId: String(t._id) });
  return { pendiente: true };
}

/** Llegó el plan que escribió el modelo: el código saca fases, tareas y fechas, y espera tu OK. */
export async function generadoListo(trabajo, respuesta) {
  const r = trabajo.ref || {};
  const m = r.mensajeId && await db.plataforma.letiMensajes.get(r.mensajeId);
  if (!m || m.estado !== 'pendiente') return;
  const fases = extraerPlan(respuesta);
  const segundos = r.desde || trabajo.createdAt ? Math.round((Date.now() - new Date(r.desde || trabajo.createdAt)) / 1000) : null;
  if (fases.reduce((a, f) => a + f.tareas.length, 0) < 2) {
    await db.plataforma.letiMensajes.update(m._id, { estado: 'listo', avance: '', parcial: '', segundos, texto: `Armé esto, pero no me quedó con formato de fases y tareas para cargarlo:\n\n${String(respuesta || '').slice(0, 3000)}\n\nDecime "armá el plan de ${r.planGenerado.cliente}" de nuevo y lo rehago.` });
    return;
  }
  const texto = await proponer({ _id: r.conversacionId }, { _id: r.planGenerado.organizacionId, nombre: r.planGenerado.cliente }, fases, r.planGenerado.archivo || 'lo que hablamos y lo que estudié');
  await db.plataforma.letiMensajes.update(m._id, { estado: 'listo', avance: '', parcial: '', segundos, texto, accion: 'plan' });
}

/** Guarda las fases en el plan del cliente (lo crea si no tiene). */
export async function guardar(usuario, p) {
  const org = await db.plataforma.organizaciones.get(p.organizacionId);
  if (!org) throw new Error('El cliente ya no existe.');
  const ctx = ctxDe(usuario, org);
  const actual = await ctx.db.planes.findOne({});
  const nuevas = p.fases.map((f) => ({
    codigo: codigo('f'), nombre: f.nombre.slice(0, 120), fechaInicio: null, fechaFin: iso(f.fechaFin),
    tareas: f.tareas.slice(0, 50).map((t) => ({ codigo: codigo('t'), titulo: t.titulo, responsable: 'consultor', estado: 'pendiente', fechaVencimiento: iso(t.fecha) })),
  }));
  // Las fases que ya tenía conservan todo (las fechas van como texto, que es lo que espera el editor del plan)
  const previas = (actual?.fases || []).filter((f) => !nuevas.some((n) => n.nombre === f.nombre))
    .map((f) => ({ ...f, fechaInicio: iso(f.fechaInicio), fechaFin: iso(f.fechaFin), tareas: (f.tareas || []).map((t) => ({ ...t, fechaVencimiento: iso(t.fechaVencimiento) })) }));
  const fases = [...previas, ...nuevas].slice(0, 12);
  await guardarPlan(ctx, {
    titulo: actual?.titulo || `Plan de trabajo (${p.archivo})`.slice(0, 150),
    objetivo: actual?.objetivo || '', alcance: actual?.alcance || '',
    fechaInicio: iso(actual?.fechaInicio || new Date()), fechaFin: iso(actual?.fechaFin),
    documentos: actual?.documentos || [], metas: actual?.metas || [],
    fases,
  });
  // Para el seguimiento: el plan queda en curso y cada tarea va también a las Tareas del cliente
  let enCurso = '';
  const guardado = await ctx.db.planes.findOne({});
  if (guardado?.estado === 'borrador') {
    try { await cambiarEstado(ctx, { accion: 'iniciar' }); enCurso = ' y lo puse en curso'; } catch { /* queda en borrador */ }
  } else if (guardado?.estado === 'en_curso') enCurso = ' (ya estaba en curso)';
  const existentes = new Set((await ctx.db.tareas.list({ estado: { $in: ['pendiente', 'en_progreso'] } }, { limit: 2000 })).map((t) => sinAcentos(t.titulo)));
  let creadas = 0;
  for (const f of nuevas) {
    for (const t of f.tareas) {
      const titulo = t.titulo.slice(0, 150);
      if (existentes.has(sinAcentos(titulo))) continue;
      existentes.add(sinAcentos(titulo));
      await ctx.db.tareas.create({ organizacionId: String(org._id), owner: String(usuario.id), creadaPor: String(usuario.id), titulo, descripcion: `Plan de trabajo · ${f.nombre}`.slice(0, 500), fechaVencimiento: t.fechaVencimiento ? new Date(t.fechaVencimiento) : null, prioridad: 'media', estado: 'pendiente', contactoId: null, contactoNombre: '', oportunidadId: null, dependeDe: [] });
      creadas++;
    }
  }
  const total = nuevas.reduce((a, f) => a + f.tareas.length, 0);
  return `Listo: cargué ${nuevas.length} fases y ${total} tareas en el Plan de consultoría de ${org.nombre}${enCurso}, y creé ${creadas} tareas en ${org.nombre} → Tareas para el seguimiento${creadas < total ? ` (${total - creadas} ya estaban)` : ''}. Lo ves en Plataforma → ${org.nombre} → Plan y → Tareas.`;
}


// ---------- "¿Tenés el plan de trabajo de X?" ----------

export function interpretarConsulta(textoOriginal = '') {
  const t = sinAcentos(textoOriginal).replace(/[¿?¡!.]+/g, '').replace(/^(?:(?:lett?[iy]|hola|che)[\s,]+)+/, '').trim();
  if (t.length > 160) return null;
  const x = /^(?:(?:tenes|tenemos|hay|existe|mostrame|pasame|decime|como\s+(?:va|viene|esta))\s+(?:cargado\s+)?(?:el\s+|un\s+)?plan(?:\s+de\s+(?:trabajo|accion|consultoria))?|(?:como\s+(?:va|viene)\s+)?(?:el\s+)?plan\s+de\s+(?:trabajo|accion|consultoria))\s+(?:de|del|para)\s+(?:el\s+cliente\s+|la\s+empresa\s+)?(.+)$/.exec(t);
  return x ? { cliente: x[1].trim() } : null;
}

/** Resumen del Plan de consultoría cargado en el cliente (o cómo cargarlo). */
export async function resumen(cliente) {
  const org = await clienteDeLaCharla(cliente);
  if (!org) return `No encontré un cliente que se llame "${cliente}". Decime el nombre como está cargado en Plataforma.`;
  const plan = await db.org(String(org._id)).planes.findOne({});
  const tareas = (plan?.fases || []).flatMap((f) => f.tareas || []);
  if (!plan || !tareas.length) return `${org.nombre} todavía no tiene plan de trabajo cargado. Decime "armá el plan de ${org.nombre}" y lo armo con lo que hablamos (o adjuntá el PDF con 📎 y decime "cargá el plan en ${org.nombre}"); te lo muestro antes de guardarlo.`;
  const hechas = tareas.filter((t) => t.estado === 'completada').length;
  const proximas = tareas.filter((t) => t.estado !== 'completada' && t.fechaVencimiento).sort((a, b) => new Date(a.fechaVencimiento) - new Date(b.fechaVencimiento)).slice(0, 3);
  return [`Sí: **${plan.titulo || 'Plan de trabajo'}** de ${org.nombre} (${plan.estado || 'borrador'}). Avance: ${hechas} de ${tareas.length} tareas (${Math.round((hechas / tareas.length) * 100)} %).`, '',
    ...(plan.fases || []).map((f) => `- **${f.nombre}**: ${(f.tareas || []).filter((t) => t.estado === 'completada').length}/${(f.tareas || []).length} tareas${f.fechaFin ? `, hasta el ${fmt(f.fechaFin)}` : ''}`),
    proximas.length ? `\nLo próximo: ${proximas.map((t) => `${t.titulo} (${fmt(t.fechaVencimiento)})`).join('; ')}.` : '',
    `\nLo ves y editás en Plataforma → ${org.nombre} → Plan.`].filter(Boolean).join('\n');
}
