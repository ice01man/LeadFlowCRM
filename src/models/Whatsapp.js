import mongoose from 'mongoose';

const { Schema } = mongoose;

// WhatsApp de cada empresa: conversaciones con sus clientes, mensajes y los archivos del catálogo
// (los archivos se guardan en la PC de IA; acá queda solo el registro).
const conversacionSchema = new Schema({
  organizacionId: { type: Schema.Types.ObjectId, ref: 'Organizacion', required: true },
  telefono: { type: String, required: true },            // solo dígitos (wa_id)
  nombre: { type: String, default: '' },
  contactoId: { type: Schema.Types.ObjectId, ref: 'Contacto', default: null },
  modo: { type: String, enum: ['leti', 'persona'], default: 'leti' }, // 'persona': alguien del equipo la tomó
  ultimaEntrante: { type: Date, default: null },          // abre la ventana de 24 h para responder
  ultimaActividad: { type: Date, default: Date.now },
  sinLeer: { type: Number, default: 0 },
  pendiente: { type: Boolean, default: false },           // Leti la derivó: hay que responder a mano
}, { timestamps: true });
conversacionSchema.index({ organizacionId: 1, telefono: 1 }, { unique: true });
conversacionSchema.index({ organizacionId: 1, ultimaActividad: -1 });

const mensajeSchema = new Schema({
  organizacionId: { type: Schema.Types.ObjectId, ref: 'Organizacion', required: true },
  conversacionId: { type: Schema.Types.ObjectId, ref: 'WhatsappConversacion', required: true },
  direccion: { type: String, enum: ['entrante', 'saliente'], required: true },
  autor: { type: String, enum: ['cliente', 'leti', 'persona', 'sistema'], required: true },
  texto: { type: String, default: '' },
  // entrante: recibido · saliente: pensando | borrador | enviado | descartado | error
  estado: { type: String, default: 'recibido' },
  fuentes: { type: [String], default: [] },
  waId: { type: String, default: '' },
  trabajoId: { type: String, default: '' },
  error: { type: String, default: '' },
  enviadoPor: { type: String, default: '' },
}, { timestamps: true });
mensajeSchema.index({ organizacionId: 1, conversacionId: 1, createdAt: 1 });
mensajeSchema.index({ organizacionId: 1, waId: 1 });

const archivoSchema = new Schema({
  organizacionId: { type: Schema.Types.ObjectId, ref: 'Organizacion', required: true },
  nombre: { type: String, required: true },
  tamano: { type: Number, default: 0 },
  estado: { type: String, enum: ['subiendo', 'guardado', 'borrando', 'error'], default: 'subiendo' },
  detalle: { type: String, default: '' },
  trabajoId: { type: String, default: '' },
}, { timestamps: true });
archivoSchema.index({ organizacionId: 1, nombre: 1 });

export const WhatsappConversacion = mongoose.models.WhatsappConversacion || mongoose.model('WhatsappConversacion', conversacionSchema, 'whatsapp_conversaciones');
export const WhatsappMensaje = mongoose.models.WhatsappMensaje || mongoose.model('WhatsappMensaje', mensajeSchema, 'whatsapp_mensajes');
export const CatalogoArchivo = mongoose.models.CatalogoArchivo || mongoose.model('CatalogoArchivo', archivoSchema, 'catalogo_archivos');
