import mongoose from 'mongoose';

const { Schema } = mongoose;
export const ESTADOS_MENSAJE = ['pendiente', 'listo', 'error'];

// Un mensaje de una conversación con Leti. Los de Leti nacen "pendiente" y se completan
// cuando la PC de IA devuelve la respuesta.
const mensajeSchema = new Schema({
  conversacionId: { type: Schema.Types.ObjectId, ref: 'LetiConversacion', required: true },
  rol: { type: String, enum: ['usuario', 'leti'], required: true },
  texto: { type: String, default: '' },
  estado: { type: String, enum: ESTADOS_MENSAJE, default: 'listo' },
  trabajoId: { type: String, default: '' },
  accion: { type: String, default: '' },
  fuentes: { type: [Schema.Types.Mixed], default: [] }, // fragmentos de la biblioteca que usó: { archivo, materia, pagina }              // si es un pedido a la PC (música): qué acción
  fuentesVisibles: { type: Boolean, default: false }, // las fuentes se muestran solo si las pidió
  error: { type: String, default: '' },
  segundos: { type: Number, default: null },        // cuánto tardó la PC en responder
  pcTareaId: { type: String, default: '' },          // si Leti propone algo en la PC y espera tu aprobación
  avance: { type: String, default: '' },
  parcial: { type: String, default: '' },     // lo que Leti va escribiendo (se ve mientras responde)
  propuestas: { type: Schema.Types.Mixed, default: null }, // acciones de un diagnóstico: { organizacionId, nombre, items: [{ id, titulo, destino }] }             // cómo viene una tarea larga de la PC ("Instalando 40 de 121…")
}, { timestamps: true, minimize: false });

mensajeSchema.index({ conversacionId: 1, createdAt: 1 });

export default mongoose.models.LetiMensaje || mongoose.model('LetiMensaje', mensajeSchema, 'leti_mensajes');
