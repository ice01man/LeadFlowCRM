import mongoose from 'mongoose';

const { Schema } = mongoose;

// Conversación con Leti, la asistente personal del consultor. Es de la plataforma (no de un cliente).
const conversacionSchema = new Schema({
  usuarioId: { type: Schema.Types.ObjectId, ref: 'Usuario', required: true },
  titulo: { type: String, default: 'Conversación nueva' },
  ultimaActividad: { type: Date, default: Date.now },
  lista: { type: Schema.Types.Mixed, default: null },
  documento: { type: Schema.Types.Mixed, default: null }, // el último archivo adjunto en esta charla: { archivo, materia }   // la última lista numerada que mostró Leti ("aprobá la 2")
  pendienteFinanzas: { type: Schema.Types.Mixed, default: null }, // un aumento o una planilla que espera tu OK
  pendienteAccion: { type: Schema.Types.Mixed, default: null },   // una acción que Leti propuso (agendar, tarea, gasto, plan) y espera tu OK
  pendienteAgenda: { type: Schema.Types.Mixed, default: null },
  pendienteCerrar: { type: Schema.Types.Mixed, default: null },
  navDatos: { type: Schema.Types.Mixed, default: null },          // lo último que Leti juntó navegando (para "pasalo a un excel")   // cerrar una app: espera tu OK   // tareas de una lista de Leti que esperan tu OK para ir a la agenda
}, { timestamps: true, minimize: false });

conversacionSchema.index({ usuarioId: 1, ultimaActividad: -1 });

export default mongoose.models.LetiConversacion || mongoose.model('LetiConversacion', conversacionSchema, 'leti_conversaciones');
