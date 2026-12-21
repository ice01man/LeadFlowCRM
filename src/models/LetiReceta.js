import mongoose from 'mongoose';

const { Schema } = mongoose;

// Recetas que le enseñás a Leti: "cuando te diga 'cierre del día', hacé: ¿qué tengo hoy?; ¿qué se está enfriando?"
const recetaSchema = new Schema({
  usuarioId: { type: Schema.Types.ObjectId, ref: 'Usuario', required: true },
  frase: { type: String, required: true },     // normalizada, para reconocerla
  nombre: { type: String, required: true },    // como la dijiste
  pasos: { type: [String], default: [] },      // pedidos que Leti ya sabe hacer, en orden
  usos: { type: Number, default: 0 },
  ultimoUso: { type: Date, default: null },
}, { timestamps: true });

recetaSchema.index({ usuarioId: 1, frase: 1 }, { unique: true });

export default mongoose.models.LetiReceta || mongoose.model('LetiReceta', recetaSchema, 'leti_recetas');
