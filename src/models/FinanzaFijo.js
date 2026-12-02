import mongoose from 'mongoose';

const { Schema } = mongoose;

// Gasto fijo mensual (alquiler, internet, cuota…): cuenta en todos los meses mientras esté activo.
const fijoSchema = new Schema({
  usuarioId: { type: Schema.Types.ObjectId, ref: 'Usuario', required: true },
  concepto: { type: String, required: true, trim: true },
  categoria: { type: String, default: 'Otros' },
  monto: { type: Number, required: true },
  moneda: { type: String, enum: ['ARS', 'USD'], default: 'ARS' },
  activo: { type: Boolean, default: true },
}, { timestamps: true });

fijoSchema.index({ usuarioId: 1, activo: 1 });

export default mongoose.models.FinanzaFijo || mongoose.model('FinanzaFijo', fijoSchema, 'finanzas_fijos');
