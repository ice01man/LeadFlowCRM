import mongoose from 'mongoose';

const { Schema } = mongoose;

// Algo que el consultor le pidió a Leti que recuerde ("acordate que…"). Viaja en sus instrucciones.
const recuerdoSchema = new Schema({
  usuarioId: { type: Schema.Types.ObjectId, ref: 'Usuario', required: true },
  texto: { type: String, required: true, maxlength: 300 },
}, { timestamps: true });

recuerdoSchema.index({ usuarioId: 1, createdAt: 1 });

export default mongoose.models.LetiRecuerdo || mongoose.model('LetiRecuerdo', recuerdoSchema, 'leti_recuerdos');
