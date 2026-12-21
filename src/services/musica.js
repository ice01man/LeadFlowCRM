// Música en la PC de IA: Leti entiende pedidos como "poné Soda Stereo", "pausá" o "subí el volumen"
// y los manda a la PC como acciones de una lista cerrada. Nunca se ejecuta nada fuera de esa lista.
//
// Los pedidos se reconocen por código (no por la IA): el modelo chico se equivoca al decidir
// cuándo usar una herramienta, y acá conviene que sea predecible.

export const TIPO_ACCION = 'pc_accion';
export const ACCIONES = ['poner', 'abrir', 'pausa', 'seguir', 'siguiente', 'anterior', 'volumen', 'cerrar', 'sonando'];
const URL_YTM = 'https://music.youtube.com';

const sinAcentos = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * Devuelve la acción si el mensaje es un pedido de música, o null si es una charla normal.
 * Solo mira mensajes cortos que arrancan con el pedido, para no confundir "explicame cómo poner…".
 */
export function interpretar(textoOriginal = '') {
  let original = String(textoOriginal).trim().replace(/[.!¡¿?]+$/g, '').trim();
  // Muletillas al principio: "perfecto, poné…", "dale Leti, pausá", "che, ¿me ponés…?"
  // (el dictado a veces escribe "Betty" o "Lety" en lugar de "Leti")
  const MULETILLAS = /^(?:(?:lett?[iyí]|bett?[iyí]|edd?[iyí]|perfecto|dale|ok|okey|okay|bueno|bien|genial|listo|che|hola|ahora|entonces|y|porfa|por\s+favor|gracias|buen\s+d[ií]a|buen[oa]s\s+(?:d[ií]as|tardes|noches)|s[ií]|pero|antes)[\s,.:;!¡¿?]+)+/i;
  original = original.replace(MULETILLAS, '').replace(/^¿\s*/, '');
  // "me ponés…", "podés poner…", "¿me podrías poner…?"
  original = original.replace(/^(?:me\s+)?(?:pod[eé]s|podr[ií]as|puedes|podrías)\s+(?:me\s+)?/i, '').replace(/^me\s+(?=pon|pas|tir|reproduc)/i, '');
  if (!original || original.length > 160) return null;
  let t = sinAcentos(original.toLowerCase());

  // Volumen dentro del pedido: "poné música tranquila a volumen 25", "…en un volumen de 25 o 30%"
  // ("bolón" es como suele escribir el dictado "volumen").
  let volumenPedido = null;
  const conVolumen = /\s+(?:en|a|al|con)\s+(?:un\s+|el\s+)?(?:volumen|bolon)\b(.*)$/.exec(t);
  if (conVolumen) {
    const n = /(\d{1,3})/.exec(conVolumen[1]);
    if (n) {
      volumenPedido = Math.min(100, Number(n[1]));
      t = t.slice(0, conVolumen.index).trim();
      original = original.slice(0, conVolumen.index).trim();
    }
  }
  // Volumen solo: "volumen 20", "pongamos el volumen al 20%", "bajá el volumen a 20", "20%"
  const numeroVol = /^(?:(?:pone(?:me|r|mos)?|pongamos|pongas|deja(?:lo|me)?|baja(?:me|le|lo)?|subi(?:me|le|lo)?|cambia|lleva|seteá|setea)\s+)?(?:el\s+)?(?:volumen|bolon)\s+(?:al?\s+|en\s+(?:el\s+)?|de\s+)?(\d{1,3})\s*(?:%|por\s*ciento)?$/.exec(t)
    || /^(?:al?\s+)?(\d{1,3})\s*(?:%|por\s*ciento)$/.exec(t);
  if (numeroVol) return { accion: 'volumen', valor: Math.min(100, Number(numeroVol[1])) };
  if (volumenPedido !== null && !t) return { accion: 'volumen', valor: volumenPedido };
  const pedido = interpretarSinVolumen(t, original);
  if (pedido && volumenPedido !== null && (pedido.accion === 'poner' || pedido.accion === 'abrir' || pedido.accion === 'seguir')) pedido.volumen = volumenPedido;
  return pedido;
}

function interpretarSinVolumen(t, original) {
  if (!t) return null;

  const vol = /^(?:pone(?:me|r)?\s+)?(?:el\s+)?volumen\s+(?:al?\s+|en\s+)?(\d{1,3})\s*(?:%|por\s*ciento)?$/.exec(t);
  if (vol) return { accion: 'volumen', valor: Math.max(0, Math.min(100, Number(vol[1]))) };
  if (/^(?:subi|subime|subile|subir|sube)\s+(?:el\s+|un\s+poco\s+(?:el\s+)?)?(?:volumen|la\s+musica)/.test(t) || /^mas\s+(?:fuerte|volumen)$/.test(t)) return { accion: 'volumen', valor: '+10' };
  if (/^(?:baja|bajame|bajale|bajar)\s+(?:el\s+|un\s+poco\s+(?:el\s+)?)?(?:volumen|la\s+musica)/.test(t) || /^mas\s+(?:bajo|despacio)$/.test(t)) return { accion: 'volumen', valor: '-10' };

  if (/^(?:pausa|pausala|pausar|pausa(?:r)?\s+(?:la\s+musica|el\s+tema)|para(?:r)?\s+(?:la\s+musica|el\s+tema|un\s+poco)|frena(?:r)?\s+(?:la\s+musica|el\s+tema)|detene(?:r)?(?:\s+la\s+musica)?|stop)$/.test(t)) return { accion: 'pausa' };
  if (/^(?:segui|sigue|seguila|seguir|reanuda|reanudala|reanudar|dale\s+play|play|reproduci|reproducir|reproducila|volve\s+a\s+poner(?:la)?|continua|continuar)(?:\s+(?:la\s+musica|el\s+tema))?$/.test(t)) return { accion: 'seguir' };
  if (/^(?:siguiente|el\s+siguiente|otro\s+tema|otra\s+cancion|saltea|salteala|saltear|salta|saltar|pasa(?:r)?(?:\s+al\s+siguiente|\s+de\s+tema|\s+el\s+tema)?|proximo\s+tema|proxima)$/.test(t)) return { accion: 'siguiente' };
  // "¿qué está sonando?", "¿qué tema es este?", "¿cómo se llama esta canción?", "¿quién canta?": lo dice la PC al instante
  if (/^(?:que\s+(?:esta\s+sonando|suena|tema\s+es(?:\s+(?:este|esto))?|cancion\s+es(?:\s+(?:esta|esto))?|es\s+(?:este\s+tema|esta\s+cancion|lo\s+que\s+suena)|estoy\s+escuchando|estamos\s+escuchando)|como\s+se\s+llama\s+(?:este\s+tema|esta\s+cancion|el\s+tema|la\s+cancion|lo\s+que\s+suena)|quien\s+canta(?:\s+(?:esto|este\s+tema|esta\s+cancion))?|de\s+quien\s+es\s+(?:este\s+tema|esta\s+cancion)|que\s+esta\s+pasando\s+(?:de\s+musica|en\s+la\s+pc))$/.test(t)) return { accion: 'sonando' };
  if (/^(?:anterior|el\s+anterior|tema\s+anterior|volve(?:r)?\s+al\s+anterior|la\s+anterior)$/.test(t)) return { accion: 'anterior' };
  if (/^(?:cerra|cierra|cerrar|apaga|apagar|corta|cortar|quita|quitar|saca|sacar)\s+(?:la\s+musica|youtube(?:\s+music)?|el\s+reproductor)$/.test(t)) return { accion: 'cerrar' };
  if (/^(?:abri|abre|abrime|abrir)\s+youtube(?:\s+music)?$/.test(t)) return { accion: 'abrir' };

  // "poné Soda Stereo", "poner música de Cerati", "quiero escuchar jazz", "reproducí música de los 80"
  const poner = /^(?:pone(?:me|te|r|s)?|pon(?:me)?|reproduci(?:r)?|reproduce|tirame|pasame|quiero\s+(?:escuchar|oir)|escuchar|escuchemos|toca(?:r)?)\s+(.*)$/.exec(t);
  if (poner) {
    // Se recorta sobre el texto original para conservar mayúsculas y acentos de la búsqueda.
    const resto = original.slice(original.length - poner[1].length)
      .replace(/^(?:un\s+poco\s+de|algo\s+de)\s+/i, '')
      // "música de Cerati" → "Cerati"; "música tranquila" queda entera (es lo que hay que buscar)
      .replace(/^(?:(?:una|un|el|la|los|las)\s+)?m[uú]sica\s+(?:de\s+la|del|de)\s+/i, '')
      .replace(/^(?:(?:una|un|el|la|los|las)\s+)?(?:canci[oó]n|canciones|tema|temas)(?:\s+(?:de\s+la|del|de))?\s*/i, '')
      .replace(/^(?:de\s+la|del|de)\s+/i, '')
      .replace(/\s+(?:en\s+(?:la\s+pc|youtube(?:\s+music)?)|por\s+favor|porfa)$/i, '')
      .trim();
    if (!resto || /^(?:m[uú]sica|algo|cualquier\s+cosa|lo\s+que\s+quieras)$/i.test(resto)) return { accion: 'abrir' };
    // "poné el video de X": se busca el videoclip. Si no, siempre la versión canción (sin video).
    const video = /^(?:el\s+|un\s+)?(?:video(?:clip)?|clip)(?:\s+(?:de\s+la|del|de))?\s+/i.exec(resto);
    if (video) return { accion: 'poner', consulta: resto.slice(video[0].length).slice(0, 100), video: true };
    return { accion: 'poner', consulta: resto.slice(0, 100) };
  }
  return null;
}

/** Normaliza una frase para recordarla: minúsculas, sin acentos, sin signos ni muletillas. */
export function normalizarFrase(texto = '') {
  return sinAcentos(String(texto).toLowerCase())
    .replace(/[^a-z0-9ñ\s]/g, ' ')
    .replace(/^\s*(?:(?:let[iy]|perfecto|dale|ok|okey|bueno|bien|che|hola|porfa|por favor)\s+)+/, '')
    .replace(/\s+/g, ' ').trim().slice(0, 120);
}

const PISTAS_MUSICA = /\b(?:music\w*|tema|temas|cancion\w*|volumen|fuerte|despacio|youtube|play|pausa\w*|escuch\w*|pon[e]\w*|pongas|pone|ponete|mand[a]\w*|tirate|otro|otra|siguiente|anterior|artista|banda|disco|album|playlist|radio|rock|jazz|blues|cumbia|tango|folklore|reggaeton|pop|electronica|clasica|cuarteto|trap|enganchado\w*|cerati|soda|para\s+concentrarme|para\s+trabajar|ruido)\b/;

/**
 * ¿Vale la pena preguntarle al modelo si esto es un pedido de música? Solo mensajes cortos que
 * tienen pistas de música, o cualquier mensaje corto si se estaba usando la música hace poco.
 */
export function podriaSerAccion(texto = '', musicaReciente = false) {
  const t = sinAcentos(String(texto).toLowerCase());
  const palabras = t.split(/\s+/).filter(Boolean).length;
  if (palabras > 14) return false;
  return PISTAS_MUSICA.test(t) || (musicaReciente && palabras <= 8);
}

/** Formato que el modelo está obligado a respetar (Ollama "format"): solo acciones de la lista. */
export const ESQUEMA_INTENCION = {
  type: 'object',
  properties: {
    accion: { type: 'string', enum: [...ACCIONES, 'ninguna'] },
    consulta: { type: 'string' },
    volumen: { type: 'string' },
  },
  required: ['accion'],
};

export function instruccionesIntencion(musicaReciente) {
  return [
    'Clasificás el ÚLTIMO mensaje del usuario en UNA acción de música, o "ninguna". Respondés solo el JSON pedido.',
    'Acciones:',
    '- poner: quiere escuchar algo. "consulta" = qué buscar en YouTube Music, en pocas palabras (artista, tema, género o ambiente; ej. "música para concentrarse", "rock nacional", "Charly García").',
    '- abrir: quiere abrir YouTube Music sin decir qué.',
    '- pausa / seguir / siguiente / anterior / cerrar: controlar lo que suena.',
    '- volumen: "volumen" = "+10" para subir, "-10" para bajar, o un número de 0 a 100.',
    '- ninguna: cualquier otra cosa (preguntas, charla, pedidos que no son de música).',
    musicaReciente ? 'Ahora mismo está sonando música en la PC: frases como "otro", "más fuerte", "ese no" se refieren a la música.' : 'No está sonando música ahora.',
    'Si dudás, elegí "ninguna".',
  ].join('\n');
}

/** Convierte la respuesta del modelo en un pedido válido, o null si es "ninguna" o no sirve. */
export function validarIntencion(json, texto = '') {
  let j;
  try { j = typeof json === 'string' ? JSON.parse(json) : json; } catch { return null; }
  if (!j || !ACCIONES.includes(j.accion)) return null;
  // El número lo saca el código del texto (el modelo chico a veces no lo copia bien)
  const numero = /(\d{1,3})\s*(?:%|por\s*ciento)|volumen\s+(?:al?\s+|en\s+|de\s+)?(\d{1,3})\b/i.exec(sinAcentos(String(texto)).replace(/bolon/gi, 'volumen'));
  const delTexto = numero ? Math.min(100, Number(numero[1] || numero[2])) : null;
  if (j.accion === 'poner') {
    const consulta = String(j.consulta || '').trim().slice(0, 100);
    const p = consulta ? { accion: 'poner', consulta } : { accion: 'abrir' };
    if (delTexto !== null) p.volumen = delTexto;
    return p;
  }
  if (j.accion === 'volumen') {
    if (delTexto !== null) return { accion: 'volumen', valor: delTexto };
    const v = String(j.volumen ?? '').trim();
    if (/^[+-]\d{1,3}$/.test(v)) return { accion: 'volumen', valor: v };
    if (/^\d{1,3}$/.test(v)) return { accion: 'volumen', valor: Math.min(100, Number(v)) };
    return { accion: 'volumen', valor: '+10' };
  }
  return { accion: j.accion };
}

/** Busca la canción con la API oficial de YouTube (categoría Música). Necesita YOUTUBE_API_KEY. */
export async function buscar(consulta, { video = false } = {}) {
  const clave = process.env.YOUTUBE_API_KEY;
  if (!clave) {
    const e = new Error('Falta configurar la clave de YouTube (YOUTUBE_API_KEY en la configuración de LeadFlow: el .env de la PC y Render).');
    e.sinClave = true;
    throw e;
  }
  const url = new URL('https://www.googleapis.com/youtube/v3/search');
  url.search = new URLSearchParams({ part: 'snippet', type: 'video', videoCategoryId: '10', maxResults: '1', regionCode: 'AR', q: consulta, key: clave }).toString().replace('maxResults=1', 'maxResults=8');
  const r = await fetch(url, { signal: AbortSignal.timeout(10e3) });
  if (!r.ok) {
    const cuerpo = await r.json().catch(() => ({}));
    const motivo = cuerpo?.error?.errors?.[0]?.reason || r.status;
    throw new Error(motivo === 'quotaExceeded' ? 'Se terminaron las búsquedas de YouTube de hoy; mañana se renuevan.' : `YouTube no respondió la búsqueda (${motivo}).`);
  }
  const j = await r.json();
  const items = (j.items || []).filter((x) => x?.id?.videoId);
  // La versión "canción" la publica el canal automático del artista ("Artista - Topic"): solo audio con la tapa.
  const cancion = items.find((x) => / - Topic$/.test(x.snippet?.channelTitle || ''));
  const item = video ? items.find((x) => !/ - Topic$/.test(x.snippet?.channelTitle || '')) || items[0] : cancion || items[0];
  if (!item?.id?.videoId) return null;
  const decodificar = (s = '') => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  return { videoId: item.id.videoId, titulo: decodificar(item.snippet?.title), canal: decodificar(item.snippet?.channelTitle) };
}

/** Arma el pedido para la PC. Lo que viaja es siempre una acción de la lista y, si hay, una URL de YouTube Music. */
export async function prepararAccion(pedido) {
  if (pedido.accion === 'poner') {
    const encontrado = await buscar(pedido.consulta, { video: pedido.video === true });
    if (!encontrado) return { respuesta: `No encontré "${pedido.consulta}" en YouTube Music. Probá con otro nombre.` };
    const titulo = encontrado.titulo + (encontrado.canal && !encontrado.titulo.includes(encontrado.canal.replace(/ - Topic$/, '')) ? ` (${encontrado.canal.replace(/ - Topic$/, '')})` : '');
    return { entrada: { accion: 'poner', url: `${URL_YTM}/watch?v=${encodeURIComponent(encontrado.videoId)}`, titulo, ...(pedido.volumen !== undefined ? { valor: String(pedido.volumen) } : {}) } };
  }
  if (pedido.accion === 'abrir') return { entrada: { accion: 'abrir', url: URL_YTM, ...(pedido.volumen !== undefined ? { valor: String(pedido.volumen) } : {}) } };
  if (pedido.accion === 'volumen') return { entrada: { accion: 'volumen', valor: String(pedido.valor) } };
  return { entrada: { accion: pedido.accion } };
}
