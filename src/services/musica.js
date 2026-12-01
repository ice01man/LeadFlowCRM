// Música en la PC de IA: Leti entiende pedidos como "poné Soda Stereo", "pausá" o "subí el volumen"
// y los manda a la PC como acciones de una lista cerrada. Nunca se ejecuta nada fuera de esa lista.
//
// Los pedidos se reconocen por código (no por la IA): el modelo chico se equivoca al decidir
// cuándo usar una herramienta, y acá conviene que sea predecible.

export const TIPO_ACCION = 'pc_accion';
export const ACCIONES = ['poner', 'abrir', 'pausa', 'seguir', 'siguiente', 'anterior', 'volumen', 'cerrar'];
const URL_YTM = 'https://music.youtube.com';

const sinAcentos = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * Devuelve la acción si el mensaje es un pedido de música, o null si es una charla normal.
 * Solo mira mensajes cortos que arrancan con el pedido, para no confundir "explicame cómo poner…".
 */
export function interpretar(textoOriginal = '') {
  const original = String(textoOriginal).trim().replace(/^leti[\s,:]+/i, '').replace(/[.!¡¿?]+$/g, '').trim();
  if (!original || original.length > 120) return null;
  const t = sinAcentos(original.toLowerCase());

  const vol = /^(?:pone(?:me)?\s+)?(?:el\s+)?volumen\s+(?:al?\s+|en\s+)?(\d{1,3})\s*(?:%|por\s*ciento)?$/.exec(t);
  if (vol) return { accion: 'volumen', valor: Math.max(0, Math.min(100, Number(vol[1]))) };
  if (/^(?:subi|subime|subile)\s+(?:el\s+|un\s+poco\s+el\s+)?(?:volumen|la\s+musica)/.test(t) || /^mas\s+(?:fuerte|volumen)$/.test(t)) return { accion: 'volumen', valor: '+10' };
  if (/^(?:baja|bajame|bajale)\s+(?:el\s+|un\s+poco\s+el\s+)?(?:volumen|la\s+musica)/.test(t) || /^mas\s+(?:bajo|despacio)$/.test(t)) return { accion: 'volumen', valor: '-10' };

  if (/^(?:pausa|pausala|pausa la musica|para la musica|pausa el tema|para el tema|para un poco|frena la musica|frena el tema)$/.test(t)) return { accion: 'pausa' };
  if (/^(?:segui|seguila|reanuda|reanudala|dale play|play|volve a poner(?:la)?|continua)(?:\s+la\s+musica)?$/.test(t)) return { accion: 'seguir' };
  if (/^(?:siguiente|el siguiente|otro tema|otra cancion|saltea|salteala|pasa(?:\s+al\s+siguiente|\s+de\s+tema|\s+el\s+tema)?|proximo tema)$/.test(t)) return { accion: 'siguiente' };
  if (/^(?:anterior|el anterior|tema anterior|volve al anterior|la anterior)$/.test(t)) return { accion: 'anterior' };
  if (/^(?:cerra|apaga|corta|quita|saca)\s+(?:la\s+musica|youtube(?:\s+music)?|el\s+reproductor)$/.test(t)) return { accion: 'cerrar' };
  if (/^(?:abri|abrime)\s+youtube(?:\s+music)?$/.test(t)) return { accion: 'abrir' };

  // "poné Soda Stereo", "ponete algo de jazz", "quiero escuchar Cerati", "reproducí música de los 80"
  const poner = /^(?:pone(?:me|te)?|pones|reproduci|tirame|pasame|quiero escuchar|escuchemos|toca)\s+(.*)$/.exec(t);
  if (poner) {
    // Se recorta sobre el texto original para conservar mayúsculas y acentos de la búsqueda.
    const resto = original.slice(original.length - poner[1].length)
      .replace(/^(?:un\s+poco\s+de|algo\s+de|algo|una|un|el|la|los|las)\s+/i, '')
      .replace(/^(?:m[uú]sica|canci[oó]n|canciones|tema|temas)(?:\s+(?:de\s+la|del|de))?\s*/i, '')
      .replace(/^(?:de\s+la|del|de)\s+/i, '')
      .replace(/\s+(?:en\s+(?:la\s+pc|youtube(?:\s+music)?)|por\s+favor|porfa)$/i, '')
      .trim();
    if (!resto || /^m[uú]sica$/i.test(resto)) return { accion: 'abrir' };
    return { accion: 'poner', consulta: resto.slice(0, 100) };
  }
  return null;
}

/** Busca la canción con la API oficial de YouTube (categoría Música). Necesita YOUTUBE_API_KEY. */
export async function buscar(consulta) {
  const clave = process.env.YOUTUBE_API_KEY;
  if (!clave) {
    const e = new Error('Falta configurar la clave de YouTube (YOUTUBE_API_KEY en Render).');
    e.sinClave = true;
    throw e;
  }
  const url = new URL('https://www.googleapis.com/youtube/v3/search');
  url.search = new URLSearchParams({ part: 'snippet', type: 'video', videoCategoryId: '10', maxResults: '1', regionCode: 'AR', q: consulta, key: clave }).toString();
  const r = await fetch(url, { signal: AbortSignal.timeout(10e3) });
  if (!r.ok) {
    const cuerpo = await r.json().catch(() => ({}));
    const motivo = cuerpo?.error?.errors?.[0]?.reason || r.status;
    throw new Error(motivo === 'quotaExceeded' ? 'Se terminaron las búsquedas de YouTube de hoy; mañana se renuevan.' : `YouTube no respondió la búsqueda (${motivo}).`);
  }
  const j = await r.json();
  const item = j.items?.[0];
  if (!item?.id?.videoId) return null;
  const decodificar = (s = '') => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  return { videoId: item.id.videoId, titulo: decodificar(item.snippet?.title), canal: decodificar(item.snippet?.channelTitle) };
}

/** Arma el pedido para la PC. Lo que viaja es siempre una acción de la lista y, si hay, una URL de YouTube Music. */
export async function prepararAccion(pedido) {
  if (pedido.accion === 'poner') {
    const encontrado = await buscar(pedido.consulta);
    if (!encontrado) return { respuesta: `No encontré "${pedido.consulta}" en YouTube Music. Probá con otro nombre.` };
    const titulo = encontrado.titulo + (encontrado.canal && !encontrado.titulo.includes(encontrado.canal.replace(/ - Topic$/, '')) ? ` (${encontrado.canal.replace(/ - Topic$/, '')})` : '');
    return { entrada: { accion: 'poner', url: `${URL_YTM}/watch?v=${encodeURIComponent(encontrado.videoId)}`, titulo } };
  }
  if (pedido.accion === 'abrir') return { entrada: { accion: 'abrir', url: URL_YTM } };
  if (pedido.accion === 'volumen') return { entrada: { accion: 'volumen', valor: String(pedido.valor) } };
  return { entrada: { accion: pedido.accion } };
}
