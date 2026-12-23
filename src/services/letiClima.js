// El clima, al instante y sin IA: lo pide el código a Open-Meteo (gratis, sin clave) y lo arma en castellano.
// "¿Cómo está el clima?", "¿llueve mañana?", "pronóstico para el finde", "¿hace frío en Mar del Plata?"
const sinAcentos = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const ZONA = 'America/Argentina/Buenos_Aires';

// Lugar de siempre (si no se nombra otro). Se cambia con LETI_CLIMA="Nombre|lat|lon" en el .env.
export function lugarPorDefecto() {
  const [nombre, lat, lon] = String(process.env.LETI_CLIMA || '').split('|');
  if (nombre && Number.isFinite(Number(lat)) && Number.isFinite(Number(lon))) return { nombre, lat: Number(lat), lon: Number(lon) };
  return { nombre: 'Merlo', lat: -34.665, lon: -58.7275 };
}

const CODIGOS = {
  0: ['despejado', '☀️'], 1: ['casi despejado', '🌤️'], 2: ['parcialmente nublado', '⛅'], 3: ['nublado', '☁️'],
  45: ['niebla', '🌫️'], 48: ['niebla con escarcha', '🌫️'],
  51: ['llovizna débil', '🌦️'], 53: ['llovizna', '🌦️'], 55: ['llovizna intensa', '🌧️'], 56: ['llovizna helada', '🌧️'], 57: ['llovizna helada', '🌧️'],
  61: ['lluvia débil', '🌦️'], 63: ['lluvia', '🌧️'], 65: ['lluvia fuerte', '🌧️'], 66: ['lluvia helada', '🌧️'], 67: ['lluvia helada', '🌧️'],
  71: ['nieve débil', '🌨️'], 73: ['nieve', '🌨️'], 75: ['nieve fuerte', '❄️'], 77: ['granizo fino', '🌨️'],
  80: ['chaparrones', '🌦️'], 81: ['chaparrones', '🌧️'], 82: ['chaparrones fuertes', '⛈️'], 85: ['nevadas', '🌨️'], 86: ['nevadas fuertes', '❄️'],
  95: ['tormenta', '⛈️'], 96: ['tormenta con granizo', '⛈️'], 99: ['tormenta con granizo', '⛈️'],
};
const cielo = (c) => CODIGOS[c] || ['tiempo variable', '🌡️'];
const DIAS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const DIAS_LINDOS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

const PISTA = /\b(?:clima|tiempo|pronostico|llueve|llover|lluvia|llovera|temperatura|calor|frio|grados|tormenta|nublado|soleado|paraguas|abrigo|campera)\b/;
const NO_ES = /\b(?:clima\s+(?:laboral|organizacional|de\s+trabajo|del\s+equipo|de\s+negocios|politico|economico)|(?:hay|tengo|tenes|tenemos|da\s+el|me\s+da\s+el)\s+tiempo|tiempo\s+(?:para|libre|que|de\s+(?:respuesta|entrega|trabajo))|tiempo\s+(?:tenes|tengo|tenemos|hay|queda|nos\s+queda)|cuanto\s+tiempo|a\s+tiempo|mucho\s+tiempo|poco\s+tiempo|tiempo\s+tarda|todo\s+el\s+tiempo)\b/;

/** ¿Es una pregunta por el clima? Devuelve { dia: 0..6 | 'finde' | null, lugar } o null. */
// Saludos y muletillas que se dicen antes del pedido (sobre todo dictando por voz)
const RELLENO = /^(?:(?:hola|buen\s+dia|buenas(?:\s+(?:tardes|noches))?|che|ey|hey|let[iy]|como\s+(?:andas|estas|va|te\s+va)|todo\s+bien|que\s+tal|bueno|dale|ok|perdon|disculpa|porfa|por\s+favor|te\s+(?:fijas|fijaste)|fijate|me\s+(?:decis|podes\s+decir|contas)|decime|podes|podrias|queria\s+saber|quisiera\s+saber|sabes|una\s+pregunta|te\s+queria\s+preguntar|si|que)\s+)+/;

export function interpretar(textoOriginal = '') {
  let t = sinAcentos(String(textoOriginal).trim()).replace(/[¿¡?!.,;:]/g, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/\s+(?:por\s+favor|porfa|gracias)$/, '').trim();
  if (!t || t.length > 160 || !PISTA.test(t) || NO_ES.test(t)) return null;
  if (/\b(?:pc|compu|computadora|maquina|procesador|cpu|placa|disco|notebook|servidor|gpu|equipo)\b/.test(t)) return null; // la temperatura de la PC es otra cosa
  // "clima" o "pronóstico" en cualquier parte de un mensaje corto: es eso
  if (/\b(?:clima|pronostico)\b/.test(t) && t.length <= 120) return armar(t);
  t = t.replace(RELLENO, '').trim();
  if (!t || t.length > 120) return null;
  // Tiene que sonar a pregunta por el clima, no a una charla que menciona la lluvia
  if (!/^(?:como|que|hay|va|van|llueve|llovera|esta|hace|hara|pronostico|clima|el\s+clima|tiempo|el\s+tiempo|temperatura|cuantos|necesito|llevo|me\s+llevo|salgo|dame|pasame)\b/.test(t)) return null;
  return armar(t);
}

function armar(t) {
  let dia = null;
  if (/\bpasado\s+manana\b/.test(t)) dia = 2;
  else if (/\bmanana\b/.test(t)) dia = 1;
  else if (/\b(?:finde|fin\s+de\s+semana)\b/.test(t)) dia = 'finde';
  else {
    const m = /\b(?:el\s+)?(lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/.exec(t);
    if (m) dia = { semana: DIAS.indexOf(m[1]) };
  }
  const l = /\b(?:en|para)\s+([a-zñ][a-zñ\s]{2,40}?)(?:\s+(?:hoy|manana|pasado|el\s+\w+|este|esta|para|el\s+finde|el\s+fin)\b|$)/.exec(t);
  const lugar = l && !/^(?:el\s+finde|el\s+fin|la\s+semana|hoy|manana|el\s+(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo))/.test(l[1]) ? l[1].trim() : '';
  return { dia, lugar };
}

async function pedir(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(10e3) });
  if (!r.ok) throw new Error(`el servicio del clima respondió ${r.status}`);
  return r.json();
}

async function buscarLugar(nombre) {
  const q = new URLSearchParams({ name: nombre, count: '5', language: 'es', format: 'json' });
  const j = await pedir(`https://geocoding-api.open-meteo.com/v1/search?${q}`);
  const r = (j.results || []).sort((a, b) => (b.country_code === 'AR') - (a.country_code === 'AR'))[0];
  return r ? { nombre: [r.name, r.country_code === 'AR' ? r.admin1 : r.country].filter(Boolean).join(', '), lat: r.latitude, lon: r.longitude } : null;
}

export async function pronostico({ lat, lon }) {
  const q = new URLSearchParams({
    latitude: String(lat), longitude: String(lon), timezone: ZONA, forecast_days: '7',
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum',
  });
  return pedir(`https://api.open-meteo.com/v1/forecast?${q}`);
}

const r0 = (n) => Math.round(Number(n));
function lineaDia(d, i, nombre) {
  const [txt, ico] = cielo(d.weather_code[i]);
  const lluvia = d.precipitation_probability_max?.[i];
  return `${ico} **${nombre}**: ${txt}, ${r0(d.temperature_2m_min[i])}° a ${r0(d.temperature_2m_max[i])}°${lluvia != null ? ` · lluvia ${lluvia}%` : ''}`;
}

/** Arma la respuesta (exportada para probarla con datos fijos). */
export function textoClima(lugar, j, pedido = {}, ahora = new Date()) {
  const d = j.daily;
  const fechas = d.time.map((x) => new Date(`${x}T12:00:00-03:00`));
  const nombreDia = (i) => (i === 0 ? 'Hoy' : i === 1 ? 'Mañana' : DIAS_LINDOS[fechas[i].getDay()].replace(/^./, (l) => l.toUpperCase()));
  let indices;
  if (pedido.dia === 'finde') indices = fechas.map((f, i) => ([6, 0].includes(f.getDay()) ? i : -1)).filter((i) => i >= 0).slice(0, 2);
  else if (typeof pedido.dia === 'number') indices = [Math.min(pedido.dia, d.time.length - 1)];
  else if (pedido.dia?.semana !== undefined) { const i = fechas.findIndex((f, k) => k > 0 && f.getDay() === pedido.dia.semana); indices = [i >= 0 ? i : 0]; }
  else indices = [0, 1, 2];
  const partes = [];
  if (pedido.dia == null && j.current) {
    const c = j.current;
    const [txt, ico] = cielo(c.weather_code);
    partes.push(`${ico} Ahora en **${lugar}**: ${r0(c.temperature_2m)}°${Math.abs(c.apparent_temperature - c.temperature_2m) >= 2 ? ` (se siente ${r0(c.apparent_temperature)}°)` : ''}, ${txt}, humedad ${r0(c.relative_humidity_2m)}%, viento ${r0(c.wind_speed_10m)} km/h.`);
  } else partes.push(`En **${lugar}**:`);
  partes.push(indices.map((i) => lineaDia(d, i, nombreDia(i))).join('\n'));
  const llueve = indices.some((i) => (d.precipitation_probability_max?.[i] ?? 0) >= 50 || (d.precipitation_sum?.[i] ?? 0) >= 2);
  const consejo = llueve ? 'Llevá paraguas ☂️' : indices.some((i) => d.temperature_2m_max[i] >= 32) ? 'Va a hacer calor: agua a mano.' : indices.some((i) => d.temperature_2m_min[i] <= 6) ? 'A la mañana hace frío: abrigate.' : '';
  if (consejo) partes.push(consejo);
  void ahora;
  return partes.join('\n\n');
}

export async function atender(pedido) {
  let lugar = lugarPorDefecto();
  if (pedido.lugar) {
    const encontrado = await buscarLugar(pedido.lugar).catch(() => null);
    if (!encontrado) return `No encontré "${pedido.lugar}". Probá con el nombre de la ciudad, por ejemplo "¿cómo está el clima en Rosario?".`;
    lugar = encontrado;
  }
  try {
    return textoClima(lugar.nombre, await pronostico(lugar), pedido);
  } catch (e) {
    return `No pude consultar el clima ahora (${e.message}). Probá en un rato.`;
  }
}
