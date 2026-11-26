// LeadFlow CRM en Netlify: toda la /api corre en esta Function.
// Envuelve la MISMA app Express que usa Render (app.js); no hay lógica de negocio duplicada.
//
// Cómo funciona:
//   - netlify.toml redirige /api/* a esta Function (mismo dominio, así la cookie httpOnly sigue andando).
//   - La conexión a MongoDB se abre una sola vez por instancia y se reutiliza entre pedidos
//     mientras la instancia siga activa. En un arranque en frío se conecta de nuevo.
import express from 'express';
import serverless from 'serverless-http';

const PREFIJO_FUNCION = '/.netlify/functions/api';
// Mismos límites que app.js (express.json): 200 KB en general, 6 MB para la importación de CSV.
const LIMITE_CHICO = 200 * 1024;
const LIMITE_IMPORTACION = 6 * 1024 * 1024;

const json = (statusCode, cuerpo) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify(cuerpo),
});

let listo = null; // promesa compartida: conecta + siembra una sola vez por instancia
let manejador = null;

function preparar() {
  if (!listo) {
    listo = (async () => {
      // Import dinámico: si falta una variable de entorno, env.js tira el error acá adentro
      // y lo podemos loguear y responder 503 en lugar de un 502 sin explicación.
      const [{ iniciarStore }, { sembrarVerticales }, { crearApp }] = await Promise.all([
        import('../../src/store/index.js'),
        import('../../src/services/verticales.js'),
        import('../../app.js'),
      ]);
      await iniciarStore();
      await sembrarVerticales();

      // Capa fina delante de la app: devuelve 400 si el JSON vino roto (igual que en Render).
      const envoltorio = express();
      envoltorio.disable('x-powered-by');
      envoltorio.set('trust proxy', 1);
      envoltorio.use((req, res, next) => (req.jsonInvalido ? res.status(400).json({ error: 'JSON inválido.' }) : next()));
      envoltorio.use(crearApp());

      manejador = serverless(envoltorio, {
        request(req) {
          // Según cómo llegue el pedido, la ruta puede venir como /.netlify/functions/api/...
          // La app espera /api/..., así que la normalizamos.
          if (req.url.startsWith(PREFIJO_FUNCION)) req.url = '/api' + req.url.slice(PREFIJO_FUNCION.length);

          // serverless-http entrega el cuerpo como Buffer y marca el pedido como ya leído,
          // así que express.json() (Express 5) no lo parsea. Lo parseamos acá.
          if (Buffer.isBuffer(req.body)) {
            const tipo = String(req.headers['content-type'] || '');
            const crudo = req.body;
            req.body = undefined;
            if (crudo.length && /json/i.test(tipo)) {
              try { req.body = JSON.parse(crudo.toString('utf8')); } catch { req.jsonInvalido = true; }
            }
          }
        },
      });
    })().catch((err) => {
      listo = null; // si falló la conexión, el próximo pedido reintenta
      throw err;
    });
  }
  return listo;
}

export const handler = async (event, context) => {
  // No esperar a que se vacíe el event loop (Mongoose deja la conexión abierta a propósito).
  context.callbackWaitsForEmptyEventLoop = false;

  const ruta = event.path || '';
  const bytes = event.body ? Buffer.byteLength(event.body, event.isBase64Encoded ? 'base64' : 'utf8') : 0;
  const limite = ruta.includes('/crm/importar') ? LIMITE_IMPORTACION : LIMITE_CHICO;
  if (bytes > limite) return json(413, { error: 'El pedido es demasiado grande.' });

  try {
    await preparar();
  } catch (err) {
    console.error('No se pudo iniciar LeadFlow (¿MONGODB_URI / JWT_SECRET / Network Access de Atlas?):', err);
    return json(503, { error: 'Servicio no disponible. Probá de nuevo en unos segundos.' });
  }
  return manejador(event, context);
};
