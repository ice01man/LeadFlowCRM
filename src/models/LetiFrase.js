import mongoose from 'mongoose';

const { Schema } = mongoose;

// Frase de música que Leti ya interpretó bien una vez: la próxima la reconoce al instante, sin la IA.
const fraseSchema = new Schema({
  usuarioId: { type: Schema.Types.ObjectId, ref: 'Usuario', required: true },
  frase: { type: String, required: true },          // normalizada (sin acentos, signos ni muletillas)
  ejemplo: { type: String, default: '' },           // cómo la dijo la primera vez
  pedido: { type: Schema.Types.Mixed, default: {} }, // { accion, consulta?, valor? }
  usos: { type: Number, default: 1 },
  ultimoUso: { type: Date, default: Date.now },
}, { timestamps: true, minimize: false });

fraseSchema.index({ usuarioId: 1, frase: 1 }, { unique: true });

export default mongoose.models.LetiFrase || mongoose.model('LetiFrase', fraseSchema, 'leti_frases');
