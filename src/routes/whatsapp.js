// WhatsApp de la empresa (/api/whatsapp): configuración, catálogo, conversaciones y prueba.
// El webhook de Meta es público pero verificado con el App Secret de la empresa.
import { Router } from 'express';
import { authRequired, requireRol, requireOrganizacion } from '../middleware/auth.js';
import { contexto } from '../middleware/contexto.js';
import { limitador } from '../middleware/limitador.js';
import { ROL } from '../config/roles.js';
import * as wa from '../services/whatsapp.js';

export const rutasWhatsapp = Router();

// Webhook de Meta (sin sesión)
const publico = Router();
publico.use(limitador({ max: 600 }));
publico.get('/webhook/:orgId', async (req, res) => {
  const desafio = await wa.verificarWebhook(req.params.orgId, req.query);
  if (desafio === null) return res.sendStatus(403);
  res.type('text/plain').send(desafio);
});
publico.post('/webhook/:orgId', async (req, res) => {
  const r = await wa.webhook(req.params.orgId, req.rawBody, req.get('x-hub-signature-256'));
  res.sendStatus(r.status);
});
rutasWhatsapp.use(publico);

// Bandeja de conversaciones: la atiende cualquiera del equipo que vende
const equipo = Router();
equipo.use(authRequired, requireOrganizacion, requireRol(ROL.ADMIN, ROL.CONSULTOR, ROL.VENDEDOR), contexto);
equipo.get('/conversaciones', async (req, res) => res.json(await wa.listarConversaciones(req.ctx)));
equipo.get('/conversaciones/:id', async (req, res) => res.json(await wa.obtenerConversacion(req.ctx, req.params.id)));
equipo.post('/conversaciones/:id/responder', async (req, res) => res.json(await wa.responder(req.ctx, req.params.id, req.body || {})));
equipo.post('/conversaciones/:id/modo', async (req, res) => res.json(await wa.cambiarModo(req.ctx, req.params.id, req.body || {})));
equipo.post('/conversaciones/:id/mensajes/:mid', async (req, res) => res.json(await wa.resolverBorrador(req.ctx, req.params.id, req.params.mid, req.body || {})));

// Configuración, catálogo y prueba: admin (y el consultor dentro de la empresa)
const admin = Router();
admin.use(authRequired, requireOrganizacion, requireRol(ROL.ADMIN, ROL.CONSULTOR), contexto);
admin.get('/config', async (req, res) => res.json(await wa.obtenerConfig(req.ctx)));
admin.put('/config', async (req, res) => res.json(await wa.guardarConfig(req.ctx, req.body || {})));
admin.get('/catalogo', async (req, res) => res.json(await wa.listarCatalogo(req.ctx)));
admin.post('/catalogo', async (req, res) => res.status(201).json(await wa.subirArchivo(req.ctx, req.body || {})));
admin.delete('/catalogo/:id', async (req, res) => res.json(await wa.borrarArchivo(req.ctx, req.params.id)));
admin.post('/probar', async (req, res) => res.json(await wa.probar(req.ctx, req.body || {})));

rutasWhatsapp.use(equipo);
rutasWhatsapp.use(admin);
