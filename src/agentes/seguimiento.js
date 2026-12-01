// Agente de Seguimiento. Funciona con reglas (sin modelo de lenguaje):
//  1. Contactos dormidos → mensaje de reactivación (si hay teléfono o email) o tarea para retomar.
//  2. Oportunidades trabadas en la misma etapa → tarea para destrabarla.
//  3. Tareas vencidas hace varios días → reprogramarlas.
// Si hay modelo de lenguaje, solo mejora la redacción del mensaje; la decisión es siempre por reglas.
import { completar } from './llm.js';
import { soloDigitos } from '../crm/comun.js';

const DIA = 864e5;
const PESO_ETAPA = { fidelizado: 5, cliente: 4, oportunidad: 3, calificado: 2, lead: 1 };
const nombreCompleto = (c) => [c.nombre, c.apellido].filter(Boolean).join(' ');
const dias = (desde, ahora) => Math.floor((ahora - new Date(desde)) / DIA);

/** Mañana al mediodía (hora argentina), para que la fecha no cambie de día por la zona horaria. */
export function manana(ahora = new Date()) {
  const d = new Date(ahora.getTime() - 3 * 3600e3 + DIA);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 15));
}

/** Número para wa.me: 54 9 + área + número. Si ya trae el 54 se respeta. */
export function numeroWhatsApp(telefono) {
  let d = soloDigitos(telefono).replace(/^0/, '');
  if (!d) return '';
  if (d.startsWith('54')) return d;
  d = d.replace(/^(\d{2,4})15(\d{6,8})$/, '$1$2'); // "11 15 1234-5678" → sin el 15
  return d.length === 10 ? `549${d}` : d;
}

export function rellenar(plantilla, valores) {
  return String(plantilla || '').replace(/\{\{(\w+)\}\}/g, (_, k) => valores[k] ?? '').replace(/[ \t]+\n/g, '\n').trim();
}

async function redactarReactivacion(ctx, org, contacto, vendedor, diasSin, { usarNodo = false } = {}) {
  // La plantilla de reactivación habla de pedidos anteriores: solo sirve para quien ya es cliente.
  const yaCompro = ['cliente', 'fidelizado'].includes(contacto.lifecycleStage);
  const plantilla = yaCompro ? (org.config?.templatesEmail || []).find((t) => t.codigo === 'reactivacion') : null;
  const valores = {
    contacto: contacto.nombre,
    empresa: contacto.empresaNombre || 'tu negocio',
    vendedor: vendedor || org.nombre,
    organizacion: org.nombre,
    producto: '',
  };
  const base = plantilla
    ? { asunto: rellenar(plantilla.asunto, valores), cuerpo: rellenar(plantilla.cuerpo, valores) }
    : yaCompro
      ? { asunto: `${valores.contacto}, ¿cómo va todo?`, cuerpo: `Hola ${valores.contacto}:\n\nHace un tiempo que no hablamos y quería saber cómo estás. ¿Coordinamos una visita o una llamada esta semana?\n\n${valores.vendedor}` }
      : { asunto: `${valores.contacto}, retomamos la charla`, cuerpo: `Hola ${valores.contacto}:\n\nTe escribo de ${valores.organizacion}. Hace un tiempo hablamos y quería saber si seguís interesado en lo que conversamos para ${valores.empresa}. ¿Te queda bien una llamada o una visita esta semana?\n\n${valores.vendedor}` };
  // Con modelo de lenguaje: misma intención, más natural y corto para WhatsApp. Sin datos personales de más.
  const pedido = {
    sistema: 'Escribís mensajes comerciales breves en español rioplatense, cordiales y sin exagerar. Devolvés solo el texto del mensaje, sin comillas ni explicaciones.',
    usuario: `Reescribí este mensaje de seguimiento para WhatsApp (máximo 60 palabras). ${yaCompro ? `Es cliente y no compra hace ${diasSin} días.` : `Todavía no es cliente; no hay contacto hace ${diasSin} días.`} Rubro: ${org.verticalCodigo || 'comercio'}.\n\n${base.cuerpo}`,
    maxTokens: 300,
  };
  // Con la PC de IA, el pedido queda en cola y el texto se mejora cuando la PC responde.
  if (usarNodo) return { ...base, redactadoConIA: false, pedidoIA: pedido };
  const mejorado = await completar(pedido, { org });
  return { ...base, cuerpo: mejorado || base.cuerpo, redactadoConIA: Boolean(mejorado) };
}

/**
 * Devuelve la lista de propuestas. No guarda nada: el motor decide qué se crea y qué se ejecuta.
 * arm: configuración efectiva (autonomía y reglas).
 */
export async function proponer(ctx, org, arm, ahora = new Date()) {
  const { reglas, autonomia } = arm;
  const propuestas = [];
  const usuarios = await ctx.db.usuarios.list({}, { limit: 1000 });
  const nombreUsuario = new Map(usuarios.map((u) => [String(u._id), u.nombre]));
  const responsable = (owner) => (owner && nombreUsuario.has(String(owner)) ? String(owner) : ctx.usuario.id);

  const tareasAbiertas = await ctx.db.tareas.list({ estado: { $in: ['pendiente', 'en_progreso'] } }, { limit: 20000 });
  const conTareaContacto = new Set(tareasAbiertas.filter((t) => t.contactoId).map((t) => String(t.contactoId)));
  const conTareaOportunidad = new Set(tareasAbiertas.filter((t) => t.oportunidadId).map((t) => String(t.oportunidadId)));

  // 1. Contactos dormidos
  if (autonomia.enviar_mensaje !== 'apagada' || autonomia.crear_tarea !== 'apagada') {
    const limite = new Date(ahora.getTime() - reglas.diasDormido * DIA);
    const dormidos = await ctx.db.contactos.list({
      activo: true,
      $or: [{ fechaUltimaInteraccion: { $lt: limite } }, { fechaUltimaInteraccion: null, createdAt: { $lt: limite } }],
    }, { limit: 20000 });
    for (const c of dormidos) {
      if (conTareaContacto.has(String(c._id))) continue; // alguien ya lo tiene en agenda
      const desde = c.fechaUltimaInteraccion || c.createdAt;
      const diasSin = dias(desde, ahora);
      const nunca = !c.fechaUltimaInteraccion;
      const peso = PESO_ETAPA[c.lifecycleStage] || 1;
      const nombre = nombreCompleto(c) + (c.empresaNombre ? ` (${c.empresaNombre})` : '');
      const motivo = nunca
        ? `Nunca se registró una interacción y está cargado hace ${diasSin} días.`
        : `Última interacción hace ${diasSin} días (la regla es ${reglas.diasDormido}). Etapa: ${c.lifecycleStage}.`;
      const owner = responsable(c.owner);
      const canal = c.telefono ? 'whatsapp' : c.email ? 'email' : null;
      const base = { agente: 'seguimiento', clave: `dormido:${c._id}`, motivo, entidad: { tipo: 'contacto', id: String(c._id), nombre }, prioridad: peso * 100 + Math.min(99, Math.floor(diasSin / 10)) };
      if (canal && autonomia.enviar_mensaje !== 'apagada') {
        propuestas.push({ ...base, tipo: 'enviar_mensaje', titulo: `Reactivar a ${nombre}`, propuesta: { canal, destino: canal === 'whatsapp' ? numeroWhatsApp(c.telefono) : c.email, contactoId: String(c._id), _redactar: { contacto: c, vendedor: nombreUsuario.get(owner), diasSin } } });
      } else if (autonomia.crear_tarea !== 'apagada') {
        propuestas.push({ ...base, tipo: 'crear_tarea', titulo: `Retomar contacto con ${nombre}`, propuesta: { titulo: `Retomar contacto con ${nombreCompleto(c)}`, contactoId: String(c._id), owner, fechaVencimiento: manana(ahora).toISOString(), prioridad: peso >= 4 ? 'alta' : 'media', descripcion: `${motivo} Sin teléfono ni email cargados: conviene visitarlo o conseguir un dato de contacto.` } });
      }
    }
  }

  // 2. Oportunidades trabadas
  if (autonomia.crear_tarea !== 'apagada') {
    const abiertas = await ctx.db.oportunidades.list({ estado: 'abierta' }, { limit: 20000 });
    const etapas = new Map((org.config?.etapasPipeline || []).map((e) => [e.codigo, e.nombre]));
    const promedio = abiertas.length ? abiertas.reduce((a, o) => a + (o.valorEstimado || 0), 0) / abiertas.length : 0;
    for (const o of abiertas) {
      if (conTareaOportunidad.has(String(o._id))) continue;
      const ultimoCambio = (o.historialEtapas || []).reduce((m, h) => (h.fecha && new Date(h.fecha) > m ? new Date(h.fecha) : m), new Date(o.createdAt));
      const diasEnEtapa = dias(ultimoCambio, ahora);
      if (diasEnEtapa < reglas.diasEtapaTrabada) continue;
      const etapa = etapas.get(o.etapa) || o.etapa;
      const grande = (o.valorEstimado || 0) >= promedio && o.valorEstimado > 0;
      propuestas.push({
        agente: 'seguimiento', tipo: 'crear_tarea', clave: `trabada:${o._id}:${o.etapa}`,
        titulo: `Destrabar "${o.titulo}"`,
        motivo: `Lleva ${diasEnEtapa} días en la etapa ${etapa} (la regla es ${reglas.diasEtapaTrabada}).${grande ? ' Es de las oportunidades de mayor valor.' : ''}`,
        entidad: { tipo: 'oportunidad', id: String(o._id), nombre: o.titulo },
        prioridad: (grande ? 350 : 250) + Math.min(99, diasEnEtapa),
        propuesta: { titulo: `Avanzar "${o.titulo}" (${etapa})`, contactoId: String(o.contactoId), oportunidadId: String(o._id), owner: responsable(o.owner), fechaVencimiento: manana(ahora).toISOString(), prioridad: grande ? 'alta' : 'media', descripcion: `Definir el próximo paso con ${o.contactoNombre || 'el contacto'} o marcarla como perdida si ya no avanza.` },
      });
    }
  }

  // 3. Tareas vencidas
  if (autonomia.reprogramar_tarea !== 'apagada') {
    const limite = new Date(ahora.getTime() - reglas.diasTareaVencida * DIA);
    for (const t of tareasAbiertas) {
      if (!t.fechaVencimiento || new Date(t.fechaVencimiento) >= limite) continue;
      const atraso = dias(t.fechaVencimiento, ahora);
      propuestas.push({
        agente: 'seguimiento', tipo: 'reprogramar_tarea', clave: `vencida:${t._id}`,
        titulo: `Reprogramar "${t.titulo}"`,
        motivo: `Venció hace ${atraso} días y sigue ${t.estado === 'en_progreso' ? 'en progreso' : 'pendiente'}${nombreUsuario.has(String(t.owner)) ? ` (responsable: ${nombreUsuario.get(String(t.owner))})` : ''}.`,
        entidad: { tipo: 'tarea', id: String(t._id), nombre: t.titulo },
        prioridad: 150 + Math.min(99, atraso),
        propuesta: { tareaId: String(t._id), fechaVencimiento: manana(ahora).toISOString(), fechaAnterior: t.fechaVencimiento },
      });
    }
  }
  return propuestas;
}

/** Completa el texto de los mensajes solo para las propuestas que se van a crear (la IA se usa lo justo). */
export async function prepararMensaje(ctx, org, p, { usarNodo = false } = {}) {
  if (p.tipo !== 'enviar_mensaje' || !p.propuesta._redactar) return { propuesta: p, pedidoIA: null };
  const { contacto, vendedor, diasSin } = p.propuesta._redactar;
  const m = await redactarReactivacion(ctx, org, contacto, vendedor, diasSin, { usarNodo });
  const { _redactar, ...resto } = p.propuesta;
  return {
    propuesta: { ...p, propuesta: { ...resto, asunto: m.asunto, mensaje: m.cuerpo, redactadoConIA: m.redactadoConIA, ...(m.pedidoIA ? { esperandoIA: true } : {}) } },
    pedidoIA: m.pedidoIA || null,
  };
}
