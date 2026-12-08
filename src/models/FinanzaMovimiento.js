import mongoose from 'mongoose';

const { Schema } = mongoose;
export const TIPOS_MOVIMIENTO = ['ingreso', 'gasto'];
export const NATURALEZAS = ['fijo', 'variable'];
export const MONEDAS_FINANZAS = ['ARS', 'USD'];

// Finanzas propias del consultor: un ingreso o un gasto. Privado (solo lo ve su dueño).
const movimientoSchema = new Schema({
  usuarioId: { type: Schema.Types.ObjectId, ref: 'Usuario', required: true },
  fecha: { type: Date, required: true },
  tipo: { type: String, enum: TIPOS_MOVIMIENTO, required: true },
  naturaleza: { type: String, enum: NATURALEZAS, default: 'variable' }, // solo para gastos
  categoria: { type: String, default: 'Otros' },
  concepto: { type: String, required: true, trim: true },
  monto: { type: Number, required: true },
  moneda: { type: String, enum: MONEDAS_FINANZAS, default: 'ARS' },
  origen: { type: String, default: 'manual' },                       // manual | leti | tarjeta | excel (historial importado)
}, { timestamps: true });

movimientoSchema.index({ usuarioId: 1, fecha: -1 });

export default mongoose.models.FinanzaMovimiento || mongoose.model('FinanzaMovimiento', movimientoSchema, 'finanzas_movimientos');
