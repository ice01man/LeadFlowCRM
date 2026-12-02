// Lo que Leti "aprende": recuerdos que el consultor le pide guardar ("acordate que…") y las frases
// de música que ya interpretó bien una vez. Queda en la base, por usuario, visible y borrable.
import { db } from '../store/index.js';
import { normalizarFrase } from './musica.js';

const MAX_RECUERDOS = 60;
const MAX_TEXTO = 300;

const sinAcentos = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '');
const VACIAS = new Set('que de la el los las un una y o a en con por para mi me te se lo le su al del es ser muy mas más'.split(' '));
const palabras = (t) => sinAcentos(String(t).toLowerCase()).split(/[^a-z0-9ñ]+/).filter((p) => p.length > 2 && !VACIAS.has(p));

/** Pedidos sobre la memoria de Leti, reconocidos por código. */
export function interpretarRecuerdo(texto = '') {
  const original = String(texto).trim().replace(/^(?:let[iyí][\s,:]+)/i, '').trim();
  const t = sinAcentos(original.toLowerCase()).replace(/[¿?¡!.]+/g, '').trim();
  if (/^(?:que|cuanto)\s+(?:sabes|recordas|te\s+acordas)\s+(?:de\s+mi|sobre\s+mi)$|^(?:que\s+)?(?:recuerdos|cosas)\s+(?:tenes|guardaste)(?:\s+de\s+mi)?$|^(?:mostrame|decime)\s+(?:tus\s+recuerdos|lo\s+que\s+sabes\s+de\s+mi)$/.test(t)) return { tipo: 'listar' };
  const guardar = /^(?:acord[aá]te|record[aá]|recordar|anot[aá](?:te)?|guard[aá](?:te)?|ten[eé]\s+en\s+cuenta)\s+(?:de\s+que\s+|que\s+)?/i.exec(original);
  if (guardar) {
    const resto = original.slice(guardar[0].length).trim().replace(/[.!]+$/, '');
    return resto.length >= 3 ? { tipo: 'guardar', texto: resto.slice(0, MAX_TEXTO) } : null;
  }
  // "borrá …" solo es olvidar si habla de la memoria ("borrá de tu memoria …"); si no, es de la agenda.
  const olvidar = /^(?:olvid[aá]te|olvid[aá]|olvidar)\s+(?:de\s+que\s+|de\s+lo\s+de\s+|lo\s+de\s+|de\s+|que\s+)?/i.exec(original)
    || /^borr[aá]\s+(?:de\s+tu\s+memoria|el\s+recuerdo|lo\s+que\s+te\s+(?:dije|ped[ií])\s+(?:de|sobre))\s+(?:de\s+que\s+|lo\s+de\s+|que\s+)?/i.exec(original);
  if (olvidar) {
    const resto = original.slice(olvidar[0].length).trim().replace(/[.!?]+$/, '');
    return resto.length >= 2 ? { tipo: 'olvidar', texto: resto } : null;
  }
  return null;
}

export const listarRecuerdos = (usuarioId) => db.plataforma.letiRecuerdos.list({ usuarioId }, { sort: { createdAt: 1 }, limit: MAX_RECUERDOS });

/** Ejecuta el pedido y devuelve lo que contesta Leti. */
export async function atenderRecuerdo(usuarioId, pedido) {
  if (pedido.tipo === 'guardar') {
    const actuales = await listarRecuerdos(usuarioId);
    if (actuales.length >= MAX_RECUERDOS) return `Ya tengo ${MAX_RECUERDOS} cosas guardadas. Borrá alguna en "Lo que Leti sabe de vos" y te hago lugar.`;
    if (actuales.some((r) => normalizarFrase(r.texto) === normalizarFrase(pedido.texto))) return 'Eso ya lo tenía anotado 🙂';
    await db.plataforma.letiRecuerdos.create({ usuarioId, texto: pedido.texto });
    return `Listo, me lo acuerdo: «${pedido.texto}».`;
  }
  if (pedido.tipo === 'listar') {
    const actuales = await listarRecuerdos(usuarioId);
    if (!actuales.length) return 'Todavía no me pediste que recuerde nada. Decime "acordate que…" y lo anoto.';
    return `Esto es lo que me pediste que recuerde:\n${actuales.map((r) => `- ${r.texto}`).join('\n')}`;
  }
  if (pedido.tipo === 'olvidar') {
    const actuales = await listarRecuerdos(usuarioId);
    const buscadas = palabras(pedido.texto);
    let mejor = null;
    let puntos = 0;
    for (const r of actuales) {
      const propias = new Set(palabras(r.texto));
      const p = buscadas.filter((w) => propias.has(w)).length;
      if (p > puntos) { puntos = p; mejor = r; }
    }
    if (!mejor) return 'No encontré nada parecido en lo que me pediste recordar. Podés verlo y borrarlo en "Lo que Leti sabe de vos".';
    await db.plataforma.letiRecuerdos.remove(mejor._id);
    return `Listo, me olvidé de: «${mejor.texto}».`;
  }
  return '';
}

// ---------- frases de música aprendidas ----------

export async function frasesAprendidas(usuarioId) {
  return db.plataforma.letiFrases.list({ usuarioId }, { sort: { usos: -1 }, limit: 100 });
}

export async function buscarFrase(usuarioId, texto) {
  const frase = normalizarFrase(texto);
  if (!frase) return null;
  const [f] = await db.plataforma.letiFrases.list({ usuarioId, frase }, { limit: 1 });
  if (!f) return null;
  await db.plataforma.letiFrases.update(f._id, { usos: (f.usos || 0) + 1, ultimoUso: new Date() });
  return f.pedido;
}

/** Se guarda cuando el modelo la interpretó y la acción salió bien en la PC. */
export async function aprenderFrase(usuarioId, texto, pedido) {
  const frase = normalizarFrase(texto);
  if (!frase || !pedido?.accion) return;
  const [f] = await db.plataforma.letiFrases.list({ usuarioId, frase }, { limit: 1 });
  if (f) await db.plataforma.letiFrases.update(f._id, { pedido, ultimoUso: new Date() });
  else await db.plataforma.letiFrases.create({ usuarioId, frase, ejemplo: String(texto).slice(0, 120), pedido, usos: 1, ultimoUso: new Date() });
}
