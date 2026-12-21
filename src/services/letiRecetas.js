// Recetas: Leti aprende a hacer cosas nuevas combinando lo que ya sabe hacer.
// "Cuando te diga 'cierre del día', hacé: ¿qué tengo hoy?; ¿qué se está enfriando?; poné música tranqui al 20%"
// La receta se guarda y la próxima vez Leti la ejecuta sola, paso por paso, sin pasar por el modelo.
import { db } from '../store/index.js';
import { normalizarFrase } from './musica.js';

const MAX_PASOS = 8;
const MAX_RECETAS = 50;
const sinAcentos = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const ENSENAR = /^(?:let[iy][\s,:]+)?(?:cuando\s+te\s+(?:diga|pida|escriba)|si\s+te\s+(?:digo|pido|escribo)|aprende\s+que\s+cuando\s+te\s+digo)\s+["“'«]?(.+?)["”'»]?\s*,?\s*(?:hace|haceme|tenes\s+que\s+hacer|significa|quiere\s+decir)\s*:?\s+([\s\S]+)$/i;
const LISTAR = /^(?:que\s+(?:recetas|atajos|rutinas)\s+(?:tenes|sabes|te\s+ensene)|mis\s+(?:recetas|atajos|rutinas)|que\s+te\s+ensene|recetas)$/;
const OLVIDAR = /^(?:olvida(?:te)?|borra|elimina|saca)\s+(?:de\s+)?(?:la\s+)?(?:receta|atajo|rutina)\s+["“'«]?(.+?)["”'»]?$/;

/** Separa los pasos: por renglón, punto y coma o "y después". */
export function separarPasos(texto) {
  return String(texto)
    .split(/\n|;|\s+y\s+(?:despues|después|luego)\s+|,\s*(?:despues|después|luego)\s+/i)
    .map((p) => p.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '').replace(/^\s*(?:primero|despues|después|luego|al\s+final|por\s+ultimo|por\s+último)\s*,?\s*/i, '').trim())
    .filter((p) => p.length >= 2)
    .slice(0, MAX_PASOS + 1);
}

export function interpretar(textoOriginal = '') {
  const original = String(textoOriginal).trim();
  const plano = original.replace(/\s+/g, ' ');
  const m = ENSENAR.exec(sinAcentos(original).replace(/[¿¡]/g, ''));
  if (m) {
    // Los pasos se toman del texto original (con mayúsculas y acentos)
    const verbo = /(?:hac[eé](?:me)?|ten[eé]s\s+que\s+hacer|significa|quiere\s+decir)\s*:?\s+/i.exec(original);
    const pasosTexto = verbo ? original.slice(verbo.index + verbo[0].length) : m[2];
    const nombreOriginal = /(?:te\s+(?:diga|pida|escriba|digo|pido|escribo))\s+["“'«]?(.+?)["”'»]?\s*,?\s*(?:hac[eé]|ten[eé]s\s+que|significa|quiere\s+decir)/i.exec(original)?.[1];
    return { tipo: 'ensenar', nombre: (nombreOriginal || m[1]).trim(), pasos: separarPasos(pasosTexto) };
  }
  const t = sinAcentos(plano).replace(/[¿¡?!.]/g, '').trim();
  if (LISTAR.test(t)) return { tipo: 'listar' };
  const o = OLVIDAR.exec(t);
  if (o) return { tipo: 'olvidar', nombre: o[1].trim() };
  return null;
}

/** ¿El mensaje es el nombre de una receta? */
export async function buscar(usuarioId, texto) {
  const frase = normalizarFrase(texto);
  if (!frase || frase.length > 80) return null;
  const [r] = await db.plataforma.letiRecetas.list({ usuarioId, frase }, { limit: 1 });
  return r || null;
}

export async function usada(r) {
  await db.plataforma.letiRecetas.update(r._id, { usos: (r.usos || 0) + 1, ultimoUso: new Date() });
}

export async function atender(usuarioId, pedido) {
  if (pedido.tipo === 'listar') {
    const lista = await db.plataforma.letiRecetas.list({ usuarioId }, { sort: { usos: -1 }, limit: MAX_RECETAS });
    if (!lista.length) return 'Todavía no me enseñaste ninguna receta. Probá: "cuando te diga cierre del día, hacé: ¿qué tengo hoy?; ¿qué se está enfriando?; poné música tranqui".';
    return `Las recetas que me enseñaste:\n${lista.map((r) => `- **${r.nombre}**: ${r.pasos.join(' → ')}${r.usos ? ` (usada ${r.usos} ${r.usos === 1 ? 'vez' : 'veces'})` : ''}`).join('\n')}\n\nPara borrar una: "olvidate la receta …".`;
  }
  if (pedido.tipo === 'olvidar') {
    const r = await buscar(usuarioId, pedido.nombre);
    if (!r) return `No tengo una receta que se llame "${pedido.nombre}". Pedime "mis recetas" para verlas.`;
    await db.plataforma.letiRecetas.remove(r._id);
    return `Listo, me olvidé la receta **${r.nombre}**.`;
  }
  if (pedido.tipo === 'ensenar') {
    const frase = normalizarFrase(pedido.nombre);
    if (frase.length < 2 || frase.length > 60) return 'El nombre de la receta tiene que ser corto (por ejemplo "cierre del día").';
    if (!pedido.pasos.length) return '¿Qué tengo que hacer? Decime los pasos separados por punto y coma: "cuando te diga cierre del día, hacé: ¿qué tengo hoy?; ¿qué se está enfriando?".';
    if (pedido.pasos.length > MAX_PASOS) return `Una receta puede tener hasta ${MAX_PASOS} pasos.`;
    if (pedido.pasos.some((p) => normalizarFrase(p) === frase)) return 'Un paso no puede ser la misma receta (me quedaría dando vueltas).';
    if (pedido.pasos.some((p) => p.length > 300)) return 'Cada paso tiene que ser un pedido corto, como los que me hacés en el chat.';
    const existente = await buscar(usuarioId, pedido.nombre);
    if (existente) await db.plataforma.letiRecetas.update(existente._id, { nombre: pedido.nombre, pasos: pedido.pasos });
    else {
      if (await db.plataforma.letiRecetas.count({ usuarioId }) >= MAX_RECETAS) return `Ya tengo ${MAX_RECETAS} recetas. Borrá alguna ("olvidate la receta …").`;
      await db.plataforma.letiRecetas.create({ usuarioId, frase, nombre: pedido.nombre, pasos: pedido.pasos });
    }
    return `${existente ? 'Actualicé' : 'Aprendí'} la receta **${pedido.nombre}**. Cuando me la digas, hago:\n${pedido.pasos.map((p, i) => `${i + 1}. ${p}`).join('\n')}\n\nCada paso es un pedido de los que ya sé hacer. Probala ahora diciéndome "${pedido.nombre}".`;
  }
  return '';
}
