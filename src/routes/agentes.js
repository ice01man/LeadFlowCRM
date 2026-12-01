// ARM (/api/agentes): bandeja de acciones propuestas por los agentes, aprobación y configuración.
// Aprueban y configuran el admin de la organización y el consultor (superadmin) dentro de ella.
import { Router } from 'express';
import { authRequired, requireRol, requireOrganizacion } from '../middleware/auth.js';
import { contexto } from '../middleware/contexto.js';
import { ROL } from '../config/roles.js';
import * as agentes from '../services/agentes.js';

export const rutasAgentes = Router();
rutasAgentes.use(authRequired, requireOrganizacion, requireRol(ROL.ADMIN), contexto);

rutasAgentes.get('/bandeja', async (req, res) => res.json(await agentes.bandeja(req.ctx, { estado: req.query.estado || 'pendiente', limite: req.query.limite })));
rutasAgentes.post('/correr', async (req, res) => res.json(await agentes.correr(req.ctx)));
rutasAgentes.post('/acciones/:id/aprobar', async (req, res) => res.json(await agentes.aprobar(req.ctx, req.params.id, req.body || {})));
rutasAgentes.post('/acciones/:id/rechazar', async (req, res) => res.json(await agentes.rechazar(req.ctx, req.params.id, req.body || {})));
rutasAgentes.get('/estadisticas', async (req, res) => res.json(await agentes.estadisticas(req.ctx)));
rutasAgentes.get('/config', async (req, res) => res.json(await agentes.obtenerConfig(req.ctx)));
rutasAgentes.put('/config', async (req, res) => res.json(await agentes.actualizarConfig(req.ctx, req.body || {})));
