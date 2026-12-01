import mongoose from 'mongoose';

const { Schema } = mongoose;

// Diagnóstico de rentabilidad que el consultor arma en la entrevista con un prospecto.
// Es del consultor (nivel plataforma), no de una organización: el prospecto todavía no es cliente.
// Si contrata, se asocia a la organización que se crea. PRIVADO: el cliente no lo ve.
const diagnosticoSchema = new Schema({
  prospecto: {
    nombre: { type: String, required: true, trim: true }, // nombre del negocio
    contacto: { type: String, trim: true, default: '' },
    rubro: { type: String, trim: true, default: '' },     // código de plantilla de rubro
    localidad: { type: String, trim: true, default: '' },
    telefono: { type: String, trim: true, default: '' },
    email: { type: String, trim: true, default: '' },
  },
  organizacionId: { type: Schema.Types.ObjectId, ref: 'Organizacion', default: null },
  fecha: { type: Date, default: Date.now },
  moneda: { type: String, enum: ['ARS', 'USD'], default: 'ARS' },
  datos: { type: Schema.Types.Mixed, default: {} },      // validados en services/diagnosticos.js
  resultados: { type: Schema.Types.Mixed, default: {} }, // foto de los cálculos al guardar
  notas: { type: String, default: '' },
}, { timestamps: true, minimize: false });

diagnosticoSchema.index({ organizacionId: 1 });
diagnosticoSchema.index({ updatedAt: -1 });

export default mongoose.models.Diagnostico || mongoose.model('Diagnostico', diagnosticoSchema, 'diagnosticos');
