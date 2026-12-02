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
  // cómo se decidió: sola (no hacía falta preguntar) | aprobada (le dijiste que sí) | aprendida (la habías aprobado antes) | automatica (revisiones)
  modo: { type: String, default: '' },
  externo: { type: Boolean, default: false },        // el pedido usaba texto de afuera (biblioteca, WhatsApp, mail, web)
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

// Revisiones periódicas que le pediste ("cada hora revisá la velocidad del wifi y el disco").
const vigilanciaSchema = new Schema({
  usuarioId: { type: Schema.Types.ObjectId, ref: 'Usuario', required: true },
  acciones: { type: [String], default: [] },        // velocidad, disco, estado
  cadaMinutos: { type: Number, default: 60 },
  activa: { type: Boolean, default: true },
  ultima: { type: Date, default: null },
  ultimoAviso: { type: String, default: '' },
  ultimoAvisoEn: { type: Date, default: null },
}, { timestamps: true });

export const PcVigilancia = mongoose.models.PcVigilancia || mongoose.model('PcVigilancia', vigilanciaSchema, 'leti_pc_vigilancias');
export const PcTarea = mongoose.models.PcTarea || mongoose.model('PcTarea', tareaSchema, 'leti_pc_tareas');
export const PcPermiso = mongoose.models.PcPermiso || mongoose.model('PcPermiso', permisoSchema, 'leti_pc_permisos');
