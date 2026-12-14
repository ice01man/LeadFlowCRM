// Construye la aplicación Express (sin escuchar puerto). server.js la levanta; los tests la usan directo.
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { CORS_ORIGIN } from './src/config/env.js';
import { api } from './src/routes/index.js';
import { ErrorHttp } from './src/utils/errores.js';

const RAIZ = dirname(fileURLToPath(import.meta.url));

export function crearApp() {
  const app = express();
  app.set('trust proxy', 1); // detrás de Render, req.ip es la IP real (lo usa el limitador)
  app.disable('x-powered-by');

  // CSP activa desde el día uno: sin scripts ni estilos inline. Los CDN permitidos se suman acá
  // cuando una fase los necesite (Chart.js y Leaflet en jsdelivr / unpkg, teselas de OpenStreetMap).
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'script-src': ["'self'", 'https://cdn.jsdelivr.net', 'https://unpkg.com'],
        'style-src': ["'self'", 'https://unpkg.com', 'https://fonts.googleapis.com'],
        'font-src': ["'self'", 'https://fonts.gstatic.com'],
        'img-src': ["'self'", 'data:', 'https://*.tile.openstreetmap.org'],
        'connect-src': ["'self'"],
      },
    },
  }));
  app.use(cors({ origin: CORS_ORIGIN.length ? CORS_ORIGIN : false }));
  // JSON chico para todo, salvo la importación de CSV y los resúmenes de tarjeta (el PDF va en base64 y la PC
  // devuelve el texto leído).
  // El webhook de WhatsApp guarda el cuerpo crudo para verificar la firma de Meta.
  const crudo = (req, _res, buf) => { if (req.path.startsWith('/api/whatsapp/webhook/')) req.rawBody = buf; };
  const jsonChico = express.json({ limit: '200kb', verify: crudo });
  const jsonGrande = express.json({ limit: '15mb' });
  const grande = (p) => p.startsWith('/api/crm/importar') || p === '/api/plataforma/finanzas/resumenes' || p.startsWith('/api/plataforma/finanzas/importar') || p === '/api/whatsapp/catalogo' || p === '/api/plataforma/leti/archivo' || p === '/api/plataforma/leti/biblioteca' || p.startsWith('/api/ia/trabajador/trabajos/') || p === '/api/ia/trabajador/escuchar';
  app.use((req, res, next) => (grande(req.path) ? jsonGrande : jsonChico)(req, res, next));

  app.use('/api', api);
  app.use(express.static(join(RAIZ, 'public'), { extensions: ['html'] }));

  // Errores: los esperados salen con su código; los demás se loguean y no filtran detalles.
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof ErrorHttp) return res.status(err.status).json({ error: err.message });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido.' });
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'El pedido es demasiado grande.' });
    if (err?.name === 'ValidationError' || err?.name === 'CastError') return res.status(400).json({ error: 'Datos inválidos.' });
    if (err?.code === 11000) return res.status(409).json({ error: 'Ya existe un registro con ese valor.' });
    console.error('Error no controlado:', err);
    res.status(500).json({ error: 'Error interno del servidor.' });
  });

  return app;
}
