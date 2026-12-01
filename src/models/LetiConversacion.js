import mongoose from 'mongoose';

const { Schema } = mongoose;

// Conversación con Leti, la asistente personal del consultor. Es de la plataforma (no de un cliente).
const conversacionSchema = new Schema({
  usuarioId: { type: Schema.Types.ObjectId, ref: 'Usuario', required: true },
  titulo: { type: String, default: 'Conversación nueva' },
  ultimaActividad: { type: Date, default: Date.now },
}, { timestamps: true, minimize: false });

conversacionSchema.index({ usuarioId: 1, ultimaActividad: -1 });

export default mongoose.models.LetiConversacion || mongoose.model('LetiConversacion', conversacionSchema, 'leti_conversaciones');
