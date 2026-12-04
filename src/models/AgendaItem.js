import mongoose from 'mongoose';

const { Schema } = mongoose;

// Agenda personal del consultor (la que maneja Leti): tareas y eventos propios, opcionalmente de un cliente.
const agendaSchema = new Schema({
  usuarioId: { type: Schema.Types.ObjectId, ref: 'Usuario', required: true },
  titulo: { type: String, required: true, trim: true },
  fecha: { type: Date, default: null },
  conHora: { type: Boolean, default: false },
  estado: { type: String, enum: ['pendiente', 'hecha', 'cancelada'], default: 'pendiente' },
  organizacionId: { type: Schema.Types.ObjectId, ref: 'Organizacion', default: null },
  cliente: { type: String, default: '' },
  origen: { type: String, default: 'leti' },
  hechaEn: { type: Date, default: null },
  // Copia en tu Google (si está conectado en la PC): evento del calendario o tarea de Google Tasks
  googleTipo: { type: String, default: '' },   // 'evento' | 'tarea'
  googleId: { type: String, default: '' },
  googleError: { type: String, default: '' },
}, { timestamps: true });

agendaSchema.index({ usuarioId: 1, estado: 1, fecha: 1 });

export default mongoose.models.AgendaItem || mongoose.model('AgendaItem', agendaSchema, 'agenda');
