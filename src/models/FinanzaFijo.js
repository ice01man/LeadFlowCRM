import mongoose from 'mongoose';

const { Schema } = mongoose;

// Gasto o ingreso fijo mensual (alquiler, cuota, sueldo…): cuenta en todos los meses mientras esté activo.
// Si cambia el monto, el anterior queda en el historial para los meses de antes.
const fijoSchema = new Schema({
  usuarioId: { type: Schema.Types.ObjectId, ref: 'Usuario', required: true },
  concepto: { type: String, required: true, trim: true },
  categoria: { type: String, default: 'Otros' },
  monto: { type: Number, required: true },
  moneda: { type: String, enum: ['ARS', 'USD'], default: 'ARS' },
  activo: { type: Boolean, default: true },
  tipo: { type: String, enum: ['gasto', 'ingreso'], default: 'gasto' },     // ingreso fijo: sueldo, alquiler que cobrás…
  historial: { type: [Schema.Types.Mixed], default: [] },                    // [{ desde: 'AAAA-MM', monto }]: cada cambio vale desde ese mes
  desde: { type: String, default: '' },                                     // 'AAAA-MM' (vacío = siempre)
  hasta: { type: String, default: '' },
}, { timestamps: true });

fijoSchema.index({ usuarioId: 1, activo: 1 });

export default mongoose.models.FinanzaFijo || mongoose.model('FinanzaFijo', fijoSchema, 'finanzas_fijos');
