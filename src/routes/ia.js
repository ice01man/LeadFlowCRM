// PC de IA (nodo trabajador).
//   /api/ia/estado                      → público, para el monitor: 503 si la PC no responde dentro del horario
//   /api/ia/trabajador/...              → lo usa el programa de la PC, con su clave (Bearer)
//   /api/plataforma/ia ...              → panel del consultor (se monta en el router de plataforma)
import { Router } from 'express';
import { limitador } from '../middleware/limitador.js';
import * as nodo from '../services/nodoIA.js';

export const rutasIA = Router();

// No expone datos: solo el estado y hace cuántos minutos se comunicó la PC.
rutasIA.get('/estado', async (_req, res) => {
  const r = await nodo.resumen();
  res.status(r.estado === 'sin_conexion' ? 503 : 200).json({ estado: r.estado, texto: r.texto, minutos: r.minutos });
});

const trabajador = Router();
trabajador.use(limitador({ max: 120 }));
trabajador.post('/pedir', async (req, res) => {
  const n = await nodo.autenticarTrabajador(req);
  res.json(await nodo.pedir(n, req.body?.info));
});
trabajador.post('/trabajos/:id', async (req, res) => {
  await nodo.autenticarTrabajador(req);
  res.json(await nodo.resultado(req.params.id, req.body || {}));
});
rutasIA.use('/trabajador', trabajador);

/** Rutas del panel del consultor, para montar dentro de /api/plataforma (ya protegido como superadmin). */
export function montarPanelIA(plataforma) {
  plataforma.get('/ia', async (_req, res) => res.json(await nodo.resumen()));
  plataforma.post('/ia/clave', async (_req, res) => res.json(await nodo.generarClave()));
  plataforma.put('/ia', async (req, res) => res.json(await nodo.configurar(req.body || {})));
}
