// Configuración del ARM (Agentic Relationship Management): qué agentes hay, qué tipos de acción
// proponen y con qué autonomía se ejecutan. Cada organización guarda la suya en organizacion.arm.

export const AGENTES = {
  seguimiento: {
    nombre: 'Seguimiento',
    descripcion: 'Detecta contactos dormidos, oportunidades trabadas en una etapa y tareas vencidas, y propone la próxima acción.',
  },
  fidelizacion: {
    nombre: 'Fidelización',
    descripcion: 'Cuida a los que ya compraron: clientes que se están enfriando, aniversarios como cliente y los mejores clientes sin contacto reciente.',
  },
};

/**
 * Tipos de acción.
 *  externa: sale de la organización (un mensaje a un cliente). Nunca se ejecuta sola.
 *  autonomia: lo que viene configurado de fábrica.
 */
export const TIPOS_ACCION = {
  // Las tareas se crean solas por defecto (no salen de la empresa); la empresa puede pedir aprobarlas.
  crear_tarea: { nombre: 'Crear una tarea', externa: false, autonomia: 'automatica' },
  reprogramar_tarea: { nombre: 'Reprogramar una tarea vencida', externa: false, autonomia: 'aprobacion' },
  enviar_mensaje: { nombre: 'Enviar un mensaje al contacto', externa: true, autonomia: 'aprobacion' },
};

/** apagada: el agente no la propone · aprobacion: espera a una persona · automatica: se aplica sola (solo internas). */
export const NIVELES_AUTONOMIA = ['apagada', 'aprobacion', 'automatica'];

export const REGLAS = {
  diasDormido: { nombre: 'Días sin interacción para considerar dormido a un contacto', defecto: 60, min: 7, max: 365 },
  diasEtapaTrabada: { nombre: 'Días en la misma etapa para considerar trabada una oportunidad', defecto: 21, min: 3, max: 180 },
  diasTareaVencida: { nombre: 'Días de atraso para proponer reprogramar una tarea', defecto: 3, min: 1, max: 60 },
  diasEnfriando: { nombre: 'Días sin comprar para considerar que un cliente se está enfriando (mínimo)', defecto: 30, min: 7, max: 365 },
  diasCuidarTop: { nombre: 'Días sin contacto para llamar a uno de los mejores clientes', defecto: 30, min: 7, max: 365 },
  diasSilencio: { nombre: 'Días sin volver a proponer algo que se rechazó', defecto: 30, min: 1, max: 365 },
  maxPorCorrida: { nombre: 'Máximo de acciones nuevas por corrida', defecto: 30, min: 1, max: 200 },
};

/** Configuración efectiva: lo guardado por la organización, completado con los valores de fábrica. */
export function armEfectivo(org) {
  const guardado = org?.arm || {};
  const autonomia = {};
  for (const [tipo, def] of Object.entries(TIPOS_ACCION)) {
    let nivel = guardado.autonomia?.[tipo];
    if (!NIVELES_AUTONOMIA.includes(nivel)) nivel = def.autonomia;
    if (def.externa && nivel === 'automatica') nivel = 'aprobacion'; // lo externo siempre pasa por una persona
    autonomia[tipo] = nivel;
  }
  const reglas = {};
  for (const [k, def] of Object.entries(REGLAS)) {
    const v = Number(guardado.reglas?.[k]);
    reglas[k] = Number.isFinite(v) && v >= def.min && v <= def.max ? Math.round(v) : def.defecto;
  }
  return { activo: guardado.activo !== false, autonomia, reglas, ultimaCorrida: guardado.ultimaCorrida || null };
}
