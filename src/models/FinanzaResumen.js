import mongoose from 'mongoose';

const { Schema } = mongoose;

// Resumen de tarjeta de crédito: solo los montos, tasas y fechas (el PDF y su texto no se guardan).
const resumenSchema = new Schema({
  usuarioId: { type: Schema.Types.ObjectId, ref: 'Usuario', required: true },
  estado: { type: String, enum: ['leyendo', 'listo', 'error'], default: 'listo' },
  archivo: { type: String, default: '' },
  trabajoId: { type: Schema.Types.ObjectId, ref: 'TrabajoIA', default: null },
  marca: { type: String, default: '' },
  banco: { type: String, default: '' },
  montos: { type: Schema.Types.Mixed, default: {} },
  usd: { type: Schema.Types.Mixed, default: {} },
  tasas: { type: Schema.Types.Mixed, default: {} },
  fechas: { type: Schema.Types.Mixed, default: {} },
  encontrados: { type: [String], default: [] },
  cuotasAVencer: { type: [Schema.Types.Mixed], default: [] },       // [{ mes: 'AAAA-MM', monto }]
  revision: { type: [Schema.Types.Mixed], default: [] },
  error: { type: String, default: '' },
  cargado: { type: String, default: '' },                              // '' | total | costos
  movimientos: { type: [Schema.Types.ObjectId], default: [] },
}, { timestamps: true });

resumenSchema.index({ usuarioId: 1, createdAt: -1 });

export default mongoose.models.FinanzaResumen || mongoose.model('FinanzaResumen', resumenSchema, 'finanzas_resumenes');
