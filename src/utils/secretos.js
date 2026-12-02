// Cifrado de secretos guardados en la base (tokens de WhatsApp). AES-256-GCM con una clave derivada de
// JWT_SECRET: si se cambia JWT_SECRET, hay que volver a cargar los tokens.
import crypto from 'node:crypto';
import { JWT_SECRET } from '../config/env.js';

const clave = () => crypto.createHash('sha256').update(`leadflow-secretos:${JWT_SECRET}`).digest();

export function cifrar(texto) {
  if (!texto) return '';
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', clave(), iv);
  const datos = Buffer.concat([c.update(String(texto), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), datos.toString('base64')].join(':');
}

export function descifrar(guardado) {
  if (!guardado) return '';
  try {
    const [v, iv, tag, datos] = String(guardado).split(':');
    if (v !== 'v1') return '';
    const d = crypto.createDecipheriv('aes-256-gcm', clave(), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(datos, 'base64')), d.final()]).toString('utf8');
  } catch {
    return '';
  }
}
