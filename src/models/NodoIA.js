import mongoose from 'mongoose';

const { Schema } = mongoose;

// Máquina propia que hace el trabajo de IA (la PC con Ollama). No recibe conexiones:
// ella consulta a LeadFlow cada tanto ("latido"), toma trabajos y devuelve resultados.
const nodoSchema = new Schema({
  codigo: { type: String, required: true, unique: true },   // 'principal'
  nombre: { type: String, default: 'PC de IA' },
  activo: { type: Boolean, default: true },                  // si los agentes le mandan trabajo
  claveHash: { type: String, default: '' },                  // sha256 de la clave del trabajador
  claveCreada: { type: Date, default: null },
  horaInicio: { type: Number, default: 6 },                  // horario de trabajo (hora argentina)
  horaFin: { type: Number, default: 20 },
  cadaMinutos: { type: Number, default: 10 },
  ultimoLatido: { type: Date, default: null },
  info: { type: Schema.Types.Mixed, default: {} },           // versión del trabajador, modelo, si Ollama responde
  ultimaEscucha: { type: Date, default: null },              // última vez que la PC quedó escuchando a Leti
  leti: { type: Schema.Types.Mixed, default: {} },
  avisosVistos: { type: [String], default: [] },             // avisos de la PC que ya pasaron al chat
  reinicioAvisado: { type: Boolean, default: false },           // { instrucciones } personalidad de Leti
}, { timestamps: true, minimize: false });

export default mongoose.models.NodoIA || mongoose.model('NodoIA', nodoSchema, 'nodos_ia');
