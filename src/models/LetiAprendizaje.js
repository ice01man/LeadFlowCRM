import mongoose from 'mongoose';

const { Schema } = mongoose;

// Lo que Leti aprende del trabajo con los clientes.
// - ficha: lo que se saca de una propuesta, una minuta o un plan cerrado (resumen + lecciones).
// - regla: lo que se repite en varias fichas de un rubro; el consultor la puede corregir o borrar.
const aprendizajeSchema = new Schema({
  tipo: { type: String, enum: ['ficha', 'regla'], required: true },
  organizacionId: { type: Schema.Types.ObjectId, ref: 'Organizacion', default: null },
  cliente: { type: String, default: '' },
  rubro: { type: String, default: '' },          // '' = vale para todos los rubros
  origen: { type: String, default: '' },         // propuesta | reunion | decision | riesgo | avance | plan
  refId: { type: String, default: '' },
  texto: { type: String, default: '' },          // resumen (ficha) o la regla
  lecciones: { type: [String], default: [] },
  activa: { type: Boolean, default: true },
  editada: { type: Boolean, default: false },    // la corrigió el consultor: no se reemplaza sola
}, { timestamps: true });

aprendizajeSchema.index({ tipo: 1, rubro: 1, createdAt: -1 });

export default mongoose.models.LetiAprendizaje || mongoose.model('LetiAprendizaje', aprendizajeSchema, 'leti_aprendizajes');
