import mongoose from 'mongoose';

const { Schema } = mongoose;

// Qué avisos ya te dio Leti por su cuenta (para no repetirlos el mismo día).
const avisoSchema = new Schema({
  usuarioId: { type: Schema.Types.ObjectId, ref: 'Usuario', required: true },
  dia: { type: String, required: true },          // AAAA-MM-DD (Argentina)
  claves: { type: [String], default: [] },
}, { timestamps: true });

avisoSchema.index({ usuarioId: 1, dia: 1 });

export default mongoose.models.LetiAviso || mongoose.model('LetiAviso', avisoSchema, 'leti_avisos');
