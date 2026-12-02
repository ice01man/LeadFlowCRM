// Agente de Fidelización. Con reglas (sin modelo de lenguaje), mira a los que ya compraron:
//  1. Clientes que se están enfriando: compraban seguido y ya pasó bastante más que su ritmo habitual.
//  2. Aniversario como cliente (se cumple un año más de la primera compra en los próximos 7 días).
//  3. Los mejores clientes (por lo que compraron) sin contacto reciente: una llamada para cuidarlos.
// Los mensajes quedan en la bandeja para que la empresa los apruebe y los mande; nunca salen solos.
import { numeroWhatsApp, manana } from './seguimiento.js';

const DIA = 864e5;
const nombreCompleto = (c) => [c.nombre, c.apellido].filter(Boolean).join(' ');
const dias = (desde, ahora) => Math.floor((ahora - new Date(desde)) / DIA);
const ymd = (d) => new Date(new Date(d).getTime() - 3 * 3600e3).toISOString().slice(0, 10);

export async function proponer(ctx, org, arm, ahora = new Date()) {
  const { autonomia, reglas } = arm;
  if (autonomia.enviar_mensaje === 'apagada' && autonomia.crear_tarea === 'apagada') return [];
  const ganadas = await ctx.db.oportunidades.list({ estado: 'ganada' }, { limit: 50000 });
  if (!ganadas.length) return [];
  const porContacto = new Map();
  for (const o of ganadas) {
    const k = String(o.contactoId);
    if (!porContacto.has(k)) porContacto.set(k, []);
    porContacto.get(k).push({ fecha: new Date(o.fechaCierre || o.updatedAt || o.createdAt), valor: o.valorEstimado || 0 });
  }
  const contactos = (await ctx.db.contactos.list({ activo: true }, { limit: 50000 })).filter((c) => porContacto.has(String(c._id)));
  const tareasAbiertas = await ctx.db.tareas.list({ estado: { $in: ['pendiente', 'en_progreso'] } }, { limit: 20000 });
  const conTarea = new Set(tareasAbiertas.filter((t) => t.contactoId).map((t) => String(t.contactoId)));
  const empresa = org.nombre;

  // Los mejores: el 20% que más compró (si hay al menos 5 clientes con compras)
  const totales = contactos.map((c) => ({ c, total: porContacto.get(String(c._id)).reduce((a, x) => a + x.valor, 0) })).sort((a, b) => b.total - a.total);
  const top = new Set(totales.length >= 5 ? totales.slice(0, Math.max(1, Math.ceil(totales.length * 0.2))).filter((x) => x.total > 0).map((x) => String(x.c._id)) : []);

  const propuestas = [];
  for (const c of contactos) {
    const id = String(c._id);
    const compras = porContacto.get(id).sort((a, b) => a.fecha - b.fecha);
    const nombre = nombreCompleto(c) + (c.empresaNombre ? ` (${c.empresaNombre})` : '');
    const canal = c.telefono ? 'whatsapp' : c.email ? 'email' : null;
    const destino = canal === 'whatsapp' ? numeroWhatsApp(c.telefono) : c.email;
    const entidad = { tipo: 'contacto', id, nombre };
    const ultima = compras.at(-1).fecha;
    const desdeUltima = dias(ultima, ahora);
    const mensaje = (texto, clave, titulo, motivo, prioridad) => {
      if (canal && autonomia.enviar_mensaje !== 'apagada') {
        propuestas.push({ agente: 'fidelizacion', tipo: 'enviar_mensaje', clave, titulo, motivo, entidad, prioridad, propuesta: { canal, destino, contactoId: id, asunto: titulo, mensaje: texto } });
      } else if (autonomia.crear_tarea !== 'apagada' && !conTarea.has(id)) {
        propuestas.push({ agente: 'fidelizacion', tipo: 'crear_tarea', clave, titulo, motivo, entidad, prioridad, propuesta: { titulo, contactoId: id, owner: c.owner ? String(c.owner) : undefined, fechaVencimiento: manana(ahora).toISOString(), prioridad: 'media', descripcion: `${motivo} No tiene teléfono ni email: conviene llamarlo o visitarlo.` } });
      }
    };

    // 1. Se está enfriando: al menos 2 compras y ya pasó 1,5 veces su intervalo habitual (y más que la regla)
    if (compras.length >= 2 && desdeUltima < reglas.diasDormido) {
      const intervalo = (compras.at(-1).fecha - compras[0].fecha) / DIA / (compras.length - 1);
      if (desdeUltima >= Math.max(reglas.diasEnfriando, intervalo * 1.5)) {
        mensaje(
          `Hola ${c.nombre}, ¿cómo estás? Hace un tiempo que no sabemos de vos en ${empresa}. ¿Necesitás algo? Si querés, te paso las novedades.`,
          `enfriando:${id}:${ymd(ultima)}`, `Volver a contactar a ${nombre}`,
          `Compraba cada ${Math.round(intervalo)} días en promedio y la última compra fue hace ${desdeUltima}.`,
          top.has(id) ? 420 : 320,
        );
        continue;
      }
    }
    // 2. Aniversario como cliente en los próximos 7 días
    const primera = compras[0].fecha;
    const anios = new Date(ahora.getTime() + 7 * DIA).getUTCFullYear() - primera.getUTCFullYear();
    if (anios >= 1) {
      const aniversario = new Date(Date.UTC(primera.getUTCFullYear() + anios, primera.getUTCMonth(), primera.getUTCDate(), 15));
      const faltan = Math.ceil((aniversario - ahora) / DIA);
      if (faltan >= 0 && faltan <= 7) {
        mensaje(
          `Hola ${c.nombre}! Se cumple${anios > 1 ? 'n' : ''} ${anios} año${anios > 1 ? 's' : ''} desde tu primera compra en ${empresa}. ¡Gracias por elegirnos! 🙌`,
          `aniversario:${id}:${aniversario.getUTCFullYear()}`, `Aniversario de ${nombre} como cliente`,
          `El ${ymd(aniversario).split('-').reverse().slice(0, 2).join('/')} cumple ${anios} año${anios > 1 ? 's' : ''} como cliente.`,
          260,
        );
        continue;
      }
    }
    // 3. De los mejores clientes y sin contacto reciente: una llamada (tarea interna)
    const sinContacto = dias(c.fechaUltimaInteraccion || ultima, ahora);
    if (top.has(id) && sinContacto >= reglas.diasCuidarTop && !conTarea.has(id) && autonomia.crear_tarea !== 'apagada') {
      propuestas.push({
        agente: 'fidelizacion', tipo: 'crear_tarea', clave: `cuidar:${id}:${ymd(ahora).slice(0, 7)}`, entidad, prioridad: 380,
        titulo: `Llamar a ${nombre} (de los mejores clientes)`,
        motivo: `Es de los clientes que más compran y hace ${sinContacto} días que no hay contacto.`,
        propuesta: { titulo: `Llamar a ${nombreCompleto(c)} para ver cómo está`, contactoId: id, owner: c.owner ? String(c.owner) : undefined, fechaVencimiento: manana(ahora).toISOString(), prioridad: 'alta', descripcion: 'Llamada de cuidado: cómo le fue con lo último que compró, si necesita algo más.' },
      });
    }
  }
  return propuestas;
}
