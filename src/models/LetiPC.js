import mongoose from 'mongoose';

const { Schema } = mongoose;

// Lo que Leti hace (o propone hacer) en la PC: queda todo registrado.
const tareaSchema = new Schema({
  usuarioId: { type: Schema.Types.ObjectId, ref: 'Usuario', required: true },
  conversacionId: { type: Schema.Types.ObjectId, default: null },
  mensajeId: { type: Schema.Types.ObjectId, default: null },
  accion: { type: String, required: true },          // estado, limpiar, actualizar, comando, …
  comando: { type: String, default: '' },            // solo para "comando"
  explicacion: { type: String, default: '' },
  // esperando (tu aprobación) | en_cola | hecha | error | rechazada
  estado: { type: String, default: 'en_cola' },
  origen: { type: String, default: 'leti' },         // leti | diaria
  resultado: { type: Schema.Types.Mixed, default: null },
  error: { type: String, default: '' },
  aprobadaEn: { type: Date, default: null },
  trabajoId: { type: String, default: '' },
}, { timestamps: true });
tareaSchema.index({ usuarioId: 1, createdAt: -1 });

// Comandos que aprobaste con "la próxima hacelo sola".
const permisoSchema = new Schema({
  usuarioId: { type: Schema.Types.ObjectId, ref: 'Usuario', required: true },
  comando: { type: String, required: true },
  explicacion: { type: String, default: '' },
}, { timestamps: true });
permisoSchema.index({ usuarioId: 1, comando: 1 }, { unique: true });

export const PcTarea = mongoose.models.PcTarea || mongoose.model('PcTarea', tareaSchema, 'leti_pc_tareas');
export const PcPermiso = mongoose.models.PcPermiso || mongoose.model('PcPermiso', permisoSchema, 'leti_pc_permisos');
