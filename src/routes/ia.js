// PC de IA (nodo trabajador).
//   /api/ia/estado                      → público, para el monitor: 503 si la PC no responde dentro del horario
//   /api/ia/trabajador/...              → lo usa el programa de la PC, con su clave (Bearer)
//   /api/plataforma/leti ...            → Leti, la asistente personal del consultor
//   /api/plataforma/ia ...              → panel del consultor (se monta en el router de plataforma)
import { Router } from 'express';
import { limitador } from '../middleware/limitador.js';
import * as nodo from '../services/nodoIA.js';
import * as leti from '../services/leti.js';
import * as letiCRM from '../services/letiCRM.js';
import * as letiFondo from '../services/letiFondo.js';
import * as letiPC from '../services/letiPC.js';
import * as letiPropuestas from '../services/letiPropuestas.js';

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
  letiFondo.tick(); // de paso, Leti corre los agentes en las empresas que lo necesiten
  letiPC.revisionDiaria().catch(() => {}); // y una vez por día revisa la PC
  letiPC.vigilar().catch(() => {});        // y las revisiones periódicas que le pediste
});
// La PC queda escuchando a Leti: la respuesta llega apenas hay un mensaje (o vacía a los 25 s).
trabajador.post('/escuchar', async (req, res) => {
  const n = await nodo.autenticarTrabajador(req);
  res.json(await nodo.escuchar(n, req.body?.info));
});
trabajador.post('/trabajos/:id/avance', async (req, res) => {
  await nodo.autenticarTrabajador(req);
  res.json(await nodo.avance(req.params.id, req.body || {}));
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

  // Leti, la asistente personal del consultor
  plataforma.get('/leti', async (req, res) => res.json(await leti.estado(req.usuario)));
  plataforma.put('/leti', async (req, res) => res.json(await leti.configurar(req.body || {})));
  plataforma.post('/leti/mensajes', async (req, res) => res.status(201).json(await leti.enviar(req.usuario, req.body || {})));
  plataforma.post('/leti/mensajes/:id/propuestas/:pid', async (req, res) => res.json(await leti.decidirPropuesta(req.usuario, req.params.id, req.params.pid, req.body || {})));
  plataforma.get('/leti/aprendizajes', async (_req, res) => res.json(await letiPropuestas.listar()));
  plataforma.post('/leti/aprendizajes', async (req, res) => res.status(201).json(await letiPropuestas.guardarRegla(null, req.body || {})));
  plataforma.put('/leti/aprendizajes/:id', async (req, res) => res.json(await letiPropuestas.guardarRegla(req.params.id, req.body || {})));
  plataforma.delete('/leti/aprendizajes/:id', async (req, res) => res.json(await letiPropuestas.borrarAprendizaje(req.params.id)));
  plataforma.post('/leti/propuestas/:id/estado', async (req, res) => res.json(await letiPropuestas.cambiarEstadoPropuesta(req.params.id, req.body || {})));
  plataforma.get('/leti/biblioteca', async (_req, res) => res.json(await leti.subidasBiblioteca()));
  plataforma.post('/leti/biblioteca', async (req, res) => res.status(201).json(await leti.subirABiblioteca(req.usuario, req.body || {})));
  plataforma.post('/leti/archivo', async (req, res) => res.status(201).json(await leti.adjuntar(req.usuario, req.body || {})));
  plataforma.get('/leti/conversaciones/:id', async (req, res) => res.json(await leti.conversacion(req.usuario, req.params.id)));
  plataforma.post('/leti/conversaciones/:id/reintentar', async (req, res) => res.json(await leti.reintentar(req.usuario, req.params.id, req.body || {})));
  plataforma.delete('/leti/recuerdos/:id', async (req, res) => res.json(await leti.borrarAprendido(req.usuario, 'recuerdos', req.params.id)));
  plataforma.post('/leti/conversaciones/:id/detener', async (req, res) => res.json(await leti.detener(req.usuario, req.params.id)));
  plataforma.delete('/leti/frases/:id', async (req, res) => res.json(await leti.borrarAprendido(req.usuario, 'frases', req.params.id)));
  // La PC: aprobar o rechazar lo que propone Leti, historial y comandos aprendidos
  plataforma.get('/leti/pc', async (req, res) => res.json(await letiPC.listar(req.usuario)));
  plataforma.get('/leti/pc/registro', async (req, res) => res.json(await letiPC.registro(req.usuario, 50)));
  plataforma.post('/leti/pc/:id', async (req, res) => res.json(await letiPC.decidir(req.usuario, req.params.id, req.body || {})));
  plataforma.delete('/leti/pc/permisos/:id', async (req, res) => res.json(await letiPC.olvidarPermiso(req.usuario, req.params.id)));
  // Agenda personal del consultor
  plataforma.get('/leti/agenda', async (req, res) => res.json(await letiCRM.listarAgenda(req.usuario)));
  plataforma.get('/leti/pendientes', async (req, res) => {
    const [pc, seguimientos] = await Promise.all([letiPC.esperando(req.usuario), letiCRM.seguimientosPendientes(req.usuario)]);
    res.json({ pc, seguimientos });
  });
  plataforma.post('/leti/seguimientos/:orgId/:accionId', async (req, res) => res.json(await letiCRM.decidirSeguimiento(req.usuario, req.params.orgId, req.params.accionId, req.body || {})));
  plataforma.post('/leti/agenda', async (req, res) => res.status(201).json(await letiCRM.crearItem(req.usuario, req.body || {})));
  plataforma.put('/leti/agenda/:id', async (req, res) => res.json(await letiCRM.cambiarItem(req.usuario, req.params.id, req.body || {})));
  plataforma.delete('/leti/conversaciones/:id', async (req, res) => res.json(await leti.borrar(req.usuario, req.params.id)));
}
