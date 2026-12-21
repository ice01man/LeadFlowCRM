import mongoose from 'mongoose';

const { Schema } = mongoose;

// Temas en seguimiento: lo que quedó comprometido en una reunión ("quedamos en mandar X", "el cliente nos pasa Y").
// quien: 'yo' (lo tiene que hacer el consultor) | 'cliente' (lo esperamos del cliente).
const temaSchema = new Schema({
  organizacionId: { type: Schema.Types.ObjectId, ref: 'Organizacion', default: null },
  cliente: { type: String, default: '' },
  texto: { type: String, required: true, trim: true },
  quien: { type: String, enum: ['yo', 'cliente'], default: 'yo' },
  fecha: { type: Date, default: null },
  estado: { type: String, enum: ['abierto', 'cerrado'], default: 'abierto' },
  origen: { type: String, default: 'minuta' },   // minuta | manual
  refId: { type: String, default: '' },          // la entrada de bitácora
  cerradoEn: { type: Date, default: null },
}, { timestamps: true });

temaSchema.index({ estado: 1, fecha: 1 });
temaSchema.index({ organizacionId: 1, estado: 1 });

export default mongoose.models.LetiTema || mongoose.model('LetiTema', temaSchema, 'leti_temas');
