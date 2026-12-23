// Copia de la agenda de Leti en tu Google Calendar / Google Tasks. Lo hace la PC (que guarda la autorización):
// acá se decide qué mandar y se guarda el resultado. Si Google no está conectado, la agenda sigue igual.
import { db } from '../store/index.js';
import * as nodo from './nodoIA.js';
import * as letiGmail from './letiGmail.js';

const ymdAR = (d) => new Date(new Date(d).getTime() - 3 * 3600e3).toISOString().slice(0, 10);

/** ¿La PC tiene Google conectado? */
export async function conectado() {
  const n = await nodo.obtenerNodo();
  return n?.info?.google?.conectado === true;
}

/** Evento si tiene día y hora (con aviso); tarea si no tiene hora o si pediste "tarea". */
export const tipoPara = ({ fecha, conHora, esTarea }) => (fecha && conHora && !esTarea ? 'evento' : 'tarea');

/**
 * Manda a la PC el cambio de un ítem de agenda: crear, mover, hecha o borrar.
 * Devuelve el tipo ('evento' | 'tarea') o null si no hay que hacer nada.
 */
export async function sincronizar(item, accion, { esTarea = false } = {}) {
  if (!item || !(await conectado())) return null;
  let tipo = item.googleTipo;
  if (accion === 'crear') tipo = tipoPara({ ...item, esTarea });
  else if (!item.googleId) return null; // nunca estuvo en Google
  if (accion === 'hecha' && tipo === 'evento') return null; // un evento hecho queda en el calendario como pasó
  const entrada = {
    accion, tipo, id: item.googleId || '', titulo: item.titulo,
    inicio: item.fecha ? new Date(item.fecha).toISOString() : null,
    dia: item.fecha ? ymdAR(item.fecha) : null,
  };
  // Si un evento pierde la hora (o pasa a tener hora una tarea), se borra y se crea del otro tipo
  if (accion === 'mover' && tipo !== tipoPara(item)) {
    await nodo.encolar({ tipo: nodo.TIPO_GOOGLE, entrada: { ...entrada, accion: 'borrar' }, ref: { agendaId: String(item._id) } });
    await db.plataforma.agenda.update(item._id, { googleId: '', googleTipo: '' });
    return sincronizar({ ...item, googleId: '', googleTipo: '' }, 'crear');
  }
  await nodo.encolar({ tipo: nodo.TIPO_GOOGLE, entrada, ref: { agendaId: String(item._id), accion } });
  if (accion === 'crear') await db.plataforma.agenda.update(item._id, { googleTipo: tipo, googleError: '' });
  return tipo;
}

nodo.alResolver(nodo.TIPO_GOOGLE, async (t, respuesta) => {
  if (t.ref?.gmail) return letiGmail.resultado(t, respuesta);
  const { agendaId, accion } = t.ref || {};
  if (!agendaId) return;
  let r = {};
  try { r = JSON.parse(respuesta); } catch { /* nada */ }
  if (accion === 'crear' && r.id) await db.plataforma.agenda.update(agendaId, { googleId: String(r.id).slice(0, 200), googleTipo: r.tipo || '', googleError: '' });
  if (['borrar', 'hecha'].includes(accion)) await db.plataforma.agenda.update(agendaId, { googleId: '' }).catch(() => null);
});
nodo.alFallar(nodo.TIPO_GOOGLE, async (t, error) => {
  if (t.ref?.gmail) return letiGmail.fallo(t, error);
  if (t.ref?.agendaId) await db.plataforma.agenda.update(t.ref.agendaId, { googleError: String(error || 'error').slice(0, 200) }).catch(() => null);
});

/** Tus eventos de Google (los que no creó Leti) para mezclar en la agenda. Solo lectura. */
export async function eventos() {
  const n = await nodo.obtenerNodo();
  const g = n?.info?.google;
  if (!g?.conectado) return [];
  return (g.eventos || []).map((e) => ({
    origen: 'google', id: e.id, titulo: e.titulo,
    // Los de todo el día vienen como "2026-12-05": se ubican al mediodía argentino para que caigan en ese día
    fecha: e.todoElDia ? new Date(`${String(e.inicio).slice(0, 10)}T12:00:00-03:00`) : new Date(e.inicio),
    conHora: !e.todoElDia, cliente: '',
  }));
}
