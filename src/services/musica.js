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
  let original = String(textoOriginal).trim().replace(/[.!¡¿?]+$/g, '').trim();
  // Muletillas al principio: "perfecto, poné…", "dale Leti, pausá", "che, ¿me ponés…?"
  const MULETILLAS = /^(?:(?:leti|perfecto|dale|ok|okey|okay|bueno|bien|genial|listo|che|hola|ahora|entonces|y|porfa|por\s+favor|gracias)[\s,.:;!¡¿?]+)+/i;
  original = original.replace(MULETILLAS, '').replace(/^¿\s*/, '');
  // "me ponés…", "podés poner…", "¿me podrías poner…?"
  original = original.replace(/^(?:me\s+)?(?:pod[eé]s|podr[ií]as|puedes|podrías)\s+(?:me\s+)?/i, '').replace(/^me\s+(?=pon|pas|tir|reproduc)/i, '');
  if (!original || original.length > 120) return null;
  const t = sinAcentos(original.toLowerCase());

  const vol = /^(?:pone(?:me|r)?\s+)?(?:el\s+)?volumen\s+(?:al?\s+|en\s+)?(\d{1,3})\s*(?:%|por\s*ciento)?$/.exec(t);
  if (vol) return { accion: 'volumen', valor: Math.max(0, Math.min(100, Number(vol[1]))) };
  if (/^(?:subi|subime|subile|subir|sube)\s+(?:el\s+|un\s+poco\s+(?:el\s+)?)?(?:volumen|la\s+musica)/.test(t) || /^mas\s+(?:fuerte|volumen)$/.test(t)) return { accion: 'volumen', valor: '+10' };
  if (/^(?:baja|bajame|bajale|bajar)\s+(?:el\s+|un\s+poco\s+(?:el\s+)?)?(?:volumen|la\s+musica)/.test(t) || /^mas\s+(?:bajo|despacio)$/.test(t)) return { accion: 'volumen', valor: '-10' };

  if (/^(?:pausa|pausala|pausar|pausa(?:r)?\s+(?:la\s+musica|el\s+tema)|para(?:r)?\s+(?:la\s+musica|el\s+tema|un\s+poco)|frena(?:r)?\s+(?:la\s+musica|el\s+tema)|detene(?:r)?(?:\s+la\s+musica)?|stop)$/.test(t)) return { accion: 'pausa' };
  if (/^(?:segui|seguila|seguir|reanuda|reanudala|reanudar|dale\s+play|play|reproduci|reproducir|reproducila|volve\s+a\s+poner(?:la)?|continua|continuar)(?:\s+(?:la\s+musica|el\s+tema))?$/.test(t)) return { accion: 'seguir' };
  if (/^(?:siguiente|el\s+siguiente|otro\s+tema|otra\s+cancion|saltea|salteala|saltear|salta|saltar|pasa(?:r)?(?:\s+al\s+siguiente|\s+de\s+tema|\s+el\s+tema)?|proximo\s+tema|proxima)$/.test(t)) return { accion: 'siguiente' };
  if (/^(?:anterior|el\s+anterior|tema\s+anterior|volve(?:r)?\s+al\s+anterior|la\s+anterior)$/.test(t)) return { accion: 'anterior' };
  if (/^(?:cerra|cerrar|apaga|apagar|corta|cortar|quita|saca)\s+(?:la\s+musica|youtube(?:\s+music)?|el\s+reproductor)$/.test(t)) return { accion: 'cerrar' };
  if (/^(?:abri|abrime|abrir)\s+youtube(?:\s+music)?$/.test(t)) return { accion: 'abrir' };

  // "poné Soda Stereo", "poner música de Cerati", "quiero escuchar jazz", "reproducí música de los 80"
  const poner = /^(?:pone(?:me|te|r|s)?|pon(?:me)?|reproduci(?:r)?|reproduce|tirame|pasame|quiero\s+(?:escuchar|oir)|escuchar|escuchemos|toca(?:r)?)\s+(.*)$/.exec(t);
  if (poner) {
    // Se recorta sobre el texto original para conservar mayúsculas y acentos de la búsqueda.
    const resto = original.slice(original.length - poner[1].length)
      .replace(/^(?:un\s+poco\s+de|algo\s+de)\s+/i, '')
      .replace(/^(?:(?:una|un|el|la|los|las)\s+)?(?:m[uú]sica|canci[oó]n|canciones|tema|temas)(?:\s+(?:de\s+la|del|de))?\s*/i, '')
      .replace(/^(?:de\s+la|del|de)\s+/i, '')
      .replace(/\s+(?:en\s+(?:la\s+pc|youtube(?:\s+music)?)|por\s+favor|porfa)$/i, '')
      .trim();
    if (!resto || /^(?:m[uú]sica|algo|cualquier\s+cosa|lo\s+que\s+quieras)$/i.test(resto)) return { accion: 'abrir' };
    return { accion: 'poner', consulta: resto.slice(0, 100) };
  }
  return null;
}

/**
 * Mensaje corto que habla de música pero no se entendió como pedido: lo responde el sistema
 * (no la IA, que podría "simular" que puso música).
 */
export function pareceMusica(texto = '') {
  const t = sinAcentos(String(texto).toLowerCase());
  return t.split(/\s+/).filter(Boolean).length <= 6 && /\b(?:musica|cancion|canciones|volumen|youtube|reproduc\w*|pausa\w*|playlist|soda|cerati)\b/.test(t);
}

export const AYUDA_MUSICA = 'Para la música pedímelo empezando por lo que querés que haga, por ejemplo: "poné Soda Stereo", "pausá", "seguí", "siguiente", "subí el volumen" o "cerrá la música".';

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
