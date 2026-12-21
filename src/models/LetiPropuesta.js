import mongoose from 'mongoose';

const { Schema } = mongoose;
export const ESTADOS_PROPUESTA = ['borrador', 'enviada', 'ajustada', 'aceptada', 'rechazada'];

// Propuesta de consultoría a un cliente: el contenido (objetivos, alcance…) y lo que pasó con ella.
// Es la materia prima con la que Leti aprende a proponer mejor. El formato lindo se hace afuera.
const propuestaSchema = new Schema({
  organizacionId: { type: Schema.Types.ObjectId, ref: 'Organizacion', required: true },
  cliente: { type: String, default: '' },
  rubro: { type: String, default: '' },
  titulo: { type: String, default: '' },
  objetivos: { type: [String], default: [] },
  alcance: { type: [String], default: [] },
  fueraDeAlcance: { type: [String], default: [] },
  entregables: { type: [String], default: [] },
  riesgos: { type: [String], default: [] },
  basadoEn: { type: [String], default: [] },
  estado: { type: String, enum: ESTADOS_PROPUESTA, default: 'borrador' },
  historial: { type: [{ fecha: Date, estado: String, nota: String }], default: [] },
  origen: { type: String, default: 'leti' },
}, { timestamps: true });

propuestaSchema.index({ organizacionId: 1, createdAt: -1 });

export default mongoose.models.LetiPropuesta || mongoose.model('LetiPropuesta', propuestaSchema, 'leti_propuestas');
