import mongoose from 'mongoose';

const { Schema } = mongoose;
export const ESTADOS_TRABAJO = ['pendiente', 'tomado', 'hecho', 'error'];

// Trabajo que espera a la PC de IA. Lleva solo lo mínimo necesario para resolverlo.
const trabajoSchema = new Schema({
  organizacionId: { type: Schema.Types.ObjectId, ref: 'Organizacion', default: null }, // null: trabajo de la plataforma (Leti)
  tipo: { type: String, required: true },                    // redactar_mensaje | leti_chat
  entrada: { type: Schema.Types.Mixed, default: {} },        // { sistema, usuario, maxTokens } o { sistema, mensajes, maxTokens }
  ref: { type: Schema.Types.Mixed, default: {} },            // { accionId }
  estado: { type: String, enum: ESTADOS_TRABAJO, default: 'pendiente' },
  intentos: { type: Number, default: 0 },
  tomadoEn: { type: Date, default: null },
  terminadoEn: { type: Date, default: null },
  resultado: { type: String, default: '' },
  error: { type: String, default: '' },
}, { timestamps: true, minimize: false });

trabajoSchema.index({ estado: 1, createdAt: 1 });
trabajoSchema.index({ tipo: 1, estado: 1, createdAt: 1 });

export default mongoose.models.TrabajoIA || mongoose.model('TrabajoIA', trabajoSchema, 'trabajos_ia');
