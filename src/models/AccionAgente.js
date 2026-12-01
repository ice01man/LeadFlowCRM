import mongoose from 'mongoose';

const { Schema } = mongoose;
export const ESTADOS_ACCION = ['pendiente', 'ejecutada', 'rechazada', 'error'];

// Acción que propone un agente del ARM. Nada se aplica sin pasar por acá: queda el motivo,
// quién la aprobó o rechazó, si se editó y qué resultado tuvo. Es también lo que el sistema
// usa para aprender (tasa de aprobación y correcciones por agente).
const eventoSchema = new Schema({ fecha: Date, quien: String, que: String }, { _id: false });

const accionSchema = new Schema({
  organizacionId: { type: Schema.Types.ObjectId, ref: 'Organizacion', required: true },
  agente: { type: String, required: true },          // seguimiento | calificador | ...
  tipo: { type: String, required: true },            // crear_tarea | reprogramar_tarea | enviar_mensaje
  clave: { type: String, required: true },           // evita proponer lo mismo dos veces
  titulo: { type: String, required: true },
  motivo: { type: String, default: '' },
  prioridad: { type: Number, default: 0 },           // más alto = más arriba en la bandeja
  entidad: { tipo: String, id: String, nombre: String },
  propuesta: { type: Schema.Types.Mixed, default: {} },
  editada: { type: Boolean, default: false },        // el humano cambió la propuesta antes de aprobar
  automatica: { type: Boolean, default: false },     // se ejecutó sola por la autonomía configurada
  estado: { type: String, enum: ESTADOS_ACCION, default: 'pendiente' },
  motivoRechazo: { type: String, default: '' },
  resultado: { type: Schema.Types.Mixed, default: null },
  resueltaPor: { type: String, default: '' },
  resueltaEn: { type: Date, default: null },
  eventos: [eventoSchema],
}, { timestamps: true, minimize: false });

accionSchema.index({ organizacionId: 1, estado: 1, prioridad: -1 });
accionSchema.index({ organizacionId: 1, clave: 1, createdAt: -1 });

export default mongoose.models.AccionAgente || mongoose.model('AccionAgente', accionSchema, 'acciones_agente');
