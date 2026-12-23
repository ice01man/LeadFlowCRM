// Punto único de acceso a datos. `db` se llena al iniciar con repos de Mongo o de memoria
// según PERSISTENCIA; el resto del código solo conoce `db`.
//
// Dos niveles de acceso:
//   db.plataforma.*   → colecciones globales (organizaciones, verticales, usuarios para el login). Uso restringido.
//   db.org(id).*      → colecciones de negocio atadas a UNA organización (ver store/tenant.js).
import mongoose from 'mongoose';
import { MODO, MONGODB_URI, MONGODB_DB } from '../config/env.js';
import { repoMemoria } from './memory.js';
import { repoMongo } from './mongo.js';
import { repoTenant } from './tenant.js';

export const db = {
  plataforma: {},
  /** Repos crudos de las colecciones de negocio. NUNCA se usan directo: solo a través de db.org(id). */
  _negocio: {},
  /** Repos de una organización. Cada fase agrega acá sus colecciones (contactos, ventas, etc.). */
  org(organizacionId) {
    const id = organizacionId ? String(organizacionId) : '';
    return {
      organizacionId: id,
      usuarios: repoTenant(this.plataforma.usuarios, id),
      empresas: repoTenant(this._negocio.empresas, id),
      contactos: repoTenant(this._negocio.contactos, id),
      vistas: repoTenant(this._negocio.vistas, id),
      oportunidades: repoTenant(this._negocio.oportunidades, id),
      actividades: repoTenant(this._negocio.actividades, id),
      tareas: repoTenant(this._negocio.tareas, id),
      planes: repoTenant(this._negocio.planes, id),
      bitacora: repoTenant(this._negocio.bitacora, id),
      cobros: repoTenant(this._negocio.cobros, id),
      acciones: repoTenant(this._negocio.acciones, id),
      waConversaciones: repoTenant(this._negocio.waConversaciones, id),
      waMensajes: repoTenant(this._negocio.waMensajes, id),
      catalogo: repoTenant(this._negocio.catalogo, id),
    };
  },
};

export async function iniciarStore() {
  if (MODO === 'mongo') {
    await mongoose.connect(MONGODB_URI, { dbName: MONGODB_DB, serverSelectionTimeoutMS: 8000 });
    console.log(`MongoDB conectado (base: ${MONGODB_DB})`);
    const [Organizacion, Usuario, Vertical] = (await Promise.all([
      import('../models/Organizacion.js'), import('../models/Usuario.js'), import('../models/Vertical.js'),
    ])).map((m) => m.default);
    await Promise.all([Organizacion.init(), Usuario.init(), Vertical.init()]); // índices únicos antes de recibir tráfico
    db.plataforma.organizaciones = repoMongo(Organizacion);
    db.plataforma.usuarios = repoMongo(Usuario);
    db.plataforma.verticales = repoMongo(Vertical);
    const [Empresa, Contacto, Vista] = (await Promise.all([
      import('../models/Empresa.js'), import('../models/Contacto.js'), import('../models/VistaContactos.js'),
    ])).map((m) => m.default);
    await Promise.all([Empresa.init(), Contacto.init(), Vista.init()]);
    db._negocio.empresas = repoMongo(Empresa);
    db._negocio.contactos = repoMongo(Contacto);
    db._negocio.vistas = repoMongo(Vista);
    const [Oportunidad, Actividad, Tarea] = (await Promise.all([
      import('../models/Oportunidad.js'), import('../models/Actividad.js'), import('../models/Tarea.js'),
    ])).map((m) => m.default);
    await Promise.all([Oportunidad.init(), Actividad.init(), Tarea.init()]);
    db._negocio.oportunidades = repoMongo(Oportunidad);
    db._negocio.actividades = repoMongo(Actividad);
    db._negocio.tareas = repoMongo(Tarea);
    const [Plan, Bitacora] = (await Promise.all([import('../models/PlanConsultoria.js'), import('../models/Bitacora.js')])).map((m) => m.default);
    await Promise.all([Plan.init(), Bitacora.init()]);
    db._negocio.planes = repoMongo(Plan);
    db._negocio.bitacora = repoMongo(Bitacora);
    const Cobro = (await import('../models/Cobro.js')).default;
    await Cobro.init();
    db._negocio.cobros = repoMongo(Cobro);
    const AccionAgente = (await import('../models/AccionAgente.js')).default;
    await AccionAgente.init();
    db._negocio.acciones = repoMongo(AccionAgente);
    const wa = await import('../models/Whatsapp.js');
    await Promise.all([wa.WhatsappConversacion.init(), wa.WhatsappMensaje.init(), wa.CatalogoArchivo.init()]);
    db._negocio.waConversaciones = repoMongo(wa.WhatsappConversacion);
    db._negocio.waMensajes = repoMongo(wa.WhatsappMensaje);
    db._negocio.catalogo = repoMongo(wa.CatalogoArchivo);
    const NodoIA = (await import('../models/NodoIA.js')).default;
    const TrabajoIA = (await import('../models/TrabajoIA.js')).default;
    await Promise.all([NodoIA.init(), TrabajoIA.init()]);
    db.plataforma.nodosIA = repoMongo(NodoIA);
    db.plataforma.trabajosIA = repoMongo(TrabajoIA);
    const Diagnostico = (await import('../models/Diagnostico.js')).default;
    await Diagnostico.init();
    db.plataforma.diagnosticos = repoMongo(Diagnostico);
    const LetiConversacion = (await import('../models/LetiConversacion.js')).default;
    const LetiMensaje = (await import('../models/LetiMensaje.js')).default;
    const LetiRecuerdo = (await import('../models/LetiRecuerdo.js')).default;
    const LetiFrase = (await import('../models/LetiFrase.js')).default;
    await Promise.all([LetiConversacion.init(), LetiMensaje.init(), LetiRecuerdo.init(), LetiFrase.init()]);
    db.plataforma.letiConversaciones = repoMongo(LetiConversacion);
    db.plataforma.letiMensajes = repoMongo(LetiMensaje);
    db.plataforma.letiRecuerdos = repoMongo(LetiRecuerdo);
    const LetiPropuesta = (await import('../models/LetiPropuesta.js')).default;
    const LetiAprendizaje = (await import('../models/LetiAprendizaje.js')).default;
    const LetiTema = (await import('../models/LetiTema.js')).default;
    const LetiAviso = (await import('../models/LetiAviso.js')).default;
    const LetiReceta = (await import('../models/LetiReceta.js')).default;
    await Promise.all([LetiPropuesta.init(), LetiAprendizaje.init(), LetiTema.init(), LetiAviso.init(), LetiReceta.init()]);
    db.plataforma.letiRecetas = repoMongo(LetiReceta);
    db.plataforma.letiPropuestas = repoMongo(LetiPropuesta);
    db.plataforma.letiAprendizajes = repoMongo(LetiAprendizaje);
    db.plataforma.letiTemas = repoMongo(LetiTema);
    db.plataforma.letiAvisos = repoMongo(LetiAviso);
    const pc = await import('../models/LetiPC.js');
    await Promise.all([pc.PcTarea.init(), pc.PcPermiso.init(), pc.PcVigilancia.init()]);
    db.plataforma.pcVigilancias = repoMongo(pc.PcVigilancia);
    db.plataforma.pcTareas = repoMongo(pc.PcTarea);
    db.plataforma.pcPermisos = repoMongo(pc.PcPermiso);
    db.plataforma.letiFrases = repoMongo(LetiFrase);
    const FinanzaMovimiento = (await import('../models/FinanzaMovimiento.js')).default;
    const FinanzaFijo = (await import('../models/FinanzaFijo.js')).default;
    const FinanzaResumen = (await import('../models/FinanzaResumen.js')).default;
    const AgendaItem = (await import('../models/AgendaItem.js')).default;
    await Promise.all([FinanzaMovimiento.init(), FinanzaFijo.init(), FinanzaResumen.init(), AgendaItem.init()]);
    db.plataforma.finanzasMovimientos = repoMongo(FinanzaMovimiento);
    db.plataforma.finanzasFijos = repoMongo(FinanzaFijo);
    db.plataforma.finanzasResumenes = repoMongo(FinanzaResumen);
    db.plataforma.agenda = repoMongo(AgendaItem);
  } else {
    db.plataforma.organizaciones = repoMemoria({ unique: ['nombre'], defaults: { cuit: '', verticalCodigo: '', plan: 'prueba', llmActivo: true, activa: true } });
    db.plataforma.usuarios = repoMemoria({ unique: ['email'], defaults: { telefono: '', activo: true, organizacionId: null } });
    db.plataforma.verticales = repoMemoria({ unique: ['codigo'], defaults: { descripcion: '', activo: true } });
    db.plataforma.diagnosticos = repoMemoria({ defaults: { organizacionId: null, moneda: 'ARS', datos: {}, resultados: {}, notas: '' } });
    db.plataforma.nodosIA = repoMemoria({ unique: ['codigo'], defaults: { nombre: 'PC de IA', activo: true, claveHash: '', claveCreada: null, horaInicio: 6, horaFin: 20, cadaMinutos: 10, ultimoLatido: null, info: {}, ultimaEscucha: null, leti: {} } });
    db.plataforma.trabajosIA = repoMemoria({ defaults: { organizacionId: null, entrada: {}, ref: {}, estado: 'pendiente', intentos: 0, tomadoEn: null, terminadoEn: null, resultado: '', error: '' } });
    db.plataforma.letiConversaciones = repoMemoria({ defaults: { titulo: 'Conversación nueva', ultimaActividad: null, lista: null, documento: null } });
    db.plataforma.letiMensajes = repoMemoria({ defaults: { texto: '', estado: 'listo', trabajoId: '', accion: '', fuentes: [], fuentesVisibles: false, error: '', segundos: null, pcTareaId: '', avance: '', propuestas: null } });
    db.plataforma.pcTareas = repoMemoria({ defaults: { conversacionId: null, mensajeId: null, comando: '', explicacion: '', estado: 'en_cola', origen: 'leti', resultado: null, error: '', aprobadaEn: null, trabajoId: '' } });
    db.plataforma.pcPermisos = repoMemoria({ defaults: { explicacion: '' } });
    db.plataforma.pcVigilancias = repoMemoria({ defaults: { acciones: [], cadaMinutos: 60, activa: true, ultima: null, ultimoAviso: '', ultimoAvisoEn: null } });
    db.plataforma.letiRecuerdos = repoMemoria({ defaults: {} });
    db.plataforma.letiPropuestas = repoMemoria({ defaults: { cliente: '', rubro: '', titulo: '', objetivos: [], alcance: [], fueraDeAlcance: [], entregables: [], riesgos: [], basadoEn: [], estado: 'borrador', historial: [], origen: 'leti' } });
    db.plataforma.letiAprendizajes = repoMemoria({ defaults: { organizacionId: null, cliente: '', rubro: '', origen: '', refId: '', texto: '', lecciones: [], activa: true, editada: false } });
    db.plataforma.letiTemas = repoMemoria({ defaults: { organizacionId: null, cliente: '', quien: 'yo', fecha: null, estado: 'abierto', origen: 'minuta', refId: '', cerradoEn: null } });
    db.plataforma.letiAvisos = repoMemoria({ defaults: { claves: [] } });
    db.plataforma.letiRecetas = repoMemoria({ defaults: { pasos: [], usos: 0, ultimoUso: null } });
    db.plataforma.letiFrases = repoMemoria({ defaults: { ejemplo: '', pedido: {}, usos: 1, ultimoUso: null } });
    db.plataforma.finanzasMovimientos = repoMemoria({ defaults: { naturaleza: 'variable', categoria: 'Otros', moneda: 'ARS', origen: 'manual' } });
    db.plataforma.finanzasFijos = repoMemoria({ defaults: { categoria: 'Otros', moneda: 'ARS', activo: true } });
    db.plataforma.finanzasResumenes = repoMemoria({ defaults: { estado: 'listo', archivo: '', marca: '', banco: '', montos: {}, usd: {}, tasas: {}, fechas: {}, encontrados: [], revision: [], error: '', cargado: '', movimientos: [], trabajoId: null } });
    db.plataforma.agenda = repoMemoria({ defaults: { fecha: null, conHora: false, estado: 'pendiente', organizacionId: null, cliente: '', origen: 'leti', hechaEn: null, googleTipo: '', googleId: '', googleError: '' } });
    db._negocio.waConversaciones = repoMemoria({ defaults: { nombre: '', contactoId: null, modo: 'leti', ultimaEntrante: null, ultimaActividad: null, sinLeer: 0, pendiente: false } });
    db._negocio.waMensajes = repoMemoria({ defaults: { texto: '', estado: 'recibido', fuentes: [], waId: '', trabajoId: '', error: '', enviadoPor: '' } });
    db._negocio.catalogo = repoMemoria({ defaults: { tamano: 0, estado: 'subiendo', detalle: '', trabajoId: '' } });
    db._negocio.acciones = repoMemoria({ defaults: { motivo: '', prioridad: 0, entidad: {}, propuesta: {}, editada: false, automatica: false, estado: 'pendiente', motivoRechazo: '', resultado: null, resueltaPor: '', resueltaEn: null, eventos: [] } });
    db._negocio.empresas = repoMemoria({ defaults: { cuit: '', segmento: '', direccion: '', municipio: '', localidad: '', telefono: '', sitioWeb: '', notas: '', busqueda: '', activa: true } });
    db._negocio.contactos = repoMemoria({ defaults: { empresaId: null, empresaNombre: '', owner: null, apellido: '', email: '', telefono: '', telefonoNormalizado: '', cargo: '', segmento: '', direccion: '', municipio: '', localidad: '', lifecycleStage: 'lead', etiquetas: [], notas: '', origen: 'manual', scoreBANT: 0, scoreIA: 0, scoreChurn: 0, fechaUltimaInteraccion: null, fechaUltimaCompra: null, busqueda: '', activo: true } });
    db._negocio.vistas = repoMemoria({ defaults: { filtros: {}, compartida: false } });
    db._negocio.oportunidades = repoMemoria({ defaults: { contactoNombre: '', empresaId: null, empresaNombre: '', owner: null, valorEstimado: 0, probabilidad: 0, fechaCierreEsperada: null, estado: 'abierta', fechaCierre: null, motivoPerdida: '', notas: '', historialEtapas: [] } });
    db._negocio.actividades = repoMemoria({ defaults: { oportunidadId: null, ownerNombre: '', descripcion: '', resultado: '', proximoPaso: '', fechaProximoPaso: null, tareaId: null } });
    db._negocio.planes = repoMemoria({ unique: ['organizacionId'], defaults: { titulo: '', objetivo: '', alcance: '', fechaInicio: null, fechaFin: null, estado: 'borrador', documentos: [], metas: [], fases: [], metricasInicio: null, metricasCierre: null, iniciadoEn: null, finalizadoEn: null, conclusiones: '' } });
    db._negocio.bitacora = repoMemoria({ defaults: { tipo: 'nota', autorNombre: '' } });
    db._negocio.cobros = repoMemoria({ defaults: { moneda: 'ARS', disparador: 'manual', faseCodigo: '', fechaEstimada: null, estado: 'pendiente', listoManual: false, fechaFacturado: null, fechaCobro: null, comprobanteUrl: '', notas: '' } });
    db._negocio.tareas = repoMemoria({ defaults: { contactoId: null, contactoNombre: '', oportunidadId: null, descripcion: '', fechaVencimiento: null, prioridad: 'media', estado: 'pendiente', completadaEn: null, dependeDe: [] } });
  }
}

export async function cerrarStore() {
  if (MODO === 'mongo') await mongoose.disconnect();
}
