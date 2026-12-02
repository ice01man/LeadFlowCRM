// Leti por detrás: corre los agentes en cada empresa sin que nadie entre a LeadFlow.
// El reloj es la consulta que hace la PC de IA cada 10 minutos (de 6 a 20). Por empresa, los agentes
// corren como mucho cada 6 horas (la misma regla que cuando alguien abre la bandeja).
// Las tareas se crean solas (si la empresa lo deja así) y los mensajes quedan en su bandeja para aprobar.
import { db } from '../store/index.js';
import * as agentes from './agentes.js';
import { ROL } from '../config/roles.js';

const CADA = 30 * 60e3;
let ultima = 0;
let corriendo = false;

/** Contexto de la empresa con su administrador como responsable (las tareas quedan a nombre de su equipo). */
async function ctxEmpresa(org) {
  const repos = db.org(String(org._id));
  const admin = (await repos.usuarios.list({ rol: ROL.ADMIN }, { limit: 5 })).find((u) => u.activo !== false);
  if (!admin) return null;
  return {
    db: repos,
    usuario: { id: String(admin._id), rol: ROL.ADMIN, nombre: 'Asistente', organizacionId: String(org._id) },
    organizacion: async () => db.plataforma.organizaciones.get(org._id),
  };
}

/** Corre lo que haga falta. Devuelve un resumen por empresa (para registro y pruebas). */
export async function revisarEmpresas({ forzar = false, ahora = new Date() } = {}) {
  if (corriendo) return [];
  if (!forzar && Date.now() - ultima < CADA) return [];
  corriendo = true;
  ultima = Date.now();
  const resumen = [];
  try {
    const orgs = (await db.plataforma.organizaciones.list({}, { limit: 1000 })).filter((o) => o.activa !== false);
    for (const org of orgs) {
      try {
        const ctx = await ctxEmpresa(org);
        if (!ctx) continue;
        const r = await agentes.correrSiHaceFalta(ctx);
        if (r) resumen.push({ empresa: org.nombre, ...r });
      } catch (e) {
        resumen.push({ empresa: org.nombre, error: e.message });
      }
    }
  } finally {
    corriendo = false;
  }
  return resumen;
}

/** Para la consulta periódica de la PC: no frena la respuesta. */
export function tick() {
  revisarEmpresas().catch((e) => console.error('Leti por detrás:', e.message));
}
