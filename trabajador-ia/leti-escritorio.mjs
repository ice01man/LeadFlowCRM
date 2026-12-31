// Ayudante de escritorio de Leti (LeadFlow · Revoluxia).
//
// Corre dentro de la sesión de Ubuntu del usuario (donde están el navegador y el audio) y ejecuta SOLO
// las acciones de una lista cerrada: música, abrir/cerrar apps del menú y buscar/abrir/leer archivos de tu
// carpeta personal (con las reglas de archivos.mjs). Lo llama el trabajador por un socket privado en
// /run/user/<uid>/ (solo accesible por ese usuario). No abre puertos ni ejecuta comandos libres.
//
// Requisitos: un navegador de la familia Chromium (Chrome, Helium, Brave…; el predeterminado) o Firefox, playerctl (sudo apt install playerctl) y PipeWire (wpctl).
// Uso: lo levanta el servicio de usuario leti-escritorio.service.

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import * as archivos from './archivos.mjs';
import * as navegador from './navegador.mjs';

const VERSION = '1.10.0';
// Techo para el navegador de la música: si se pasa, se frena o se cierra, no se cuelga la PC ni Leti.
const LIMITES = ['MemoryHigh=1200M', 'MemoryMax=1800M', 'MemorySwapMax=256M', 'CPUQuota=150%'];
const RUNTIME = process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid()}`;
const SOCKET = path.join(RUNTIME, 'leti-escritorio.sock');
const HOME = os.homedir();
// Navegador para la música: el predeterminado de Ubuntu si es de la familia Chromium (Chrome, Helium,
// Brave, Chromium, Vivaldi…), porque se puede abrir como ventana de app con un perfil propio. Si el
// predeterminado es otro (o un snap/flatpak), Google Chrome; si no hay Chrome, Firefox.
// Se puede forzar con LETI_NAVEGADOR=firefox | chrome | /ruta/al/navegador.
const BINARIOS_CHROME = ['/usr/bin/google-chrome-stable', '/usr/bin/google-chrome'];
const FAMILIA_CHROMIUM = /chrom|helium|brave|vivaldi|edge|opera|thorium|cromite/i;
const CARPETAS_DESKTOP = [path.join(HOME, '.local', 'share', 'applications'), '/usr/local/share/applications', '/usr/share/applications'];

/** Lee el Exec= de un .desktop y devuelve el ejecutable (o null si es snap, flatpak o no existe). */
function ejecutableDeDesktop(id) {
  for (const dir of CARPETAS_DESKTOP) {
    const archivo = path.join(dir, id);
    if (!fs.existsSync(archivo)) continue;
    const exec = /^Exec=(.+)$/m.exec(fs.readFileSync(archivo, 'utf8'))?.[1] || '';
    if (/\b(?:snap|flatpak)\b/.test(exec)) return null; // no pueden usar un perfil fuera de su caja
    const partes = (exec.match(/"[^"]+"|\S+/g) || []).filter((x) => x !== 'env' && !/^\w+=/.test(x));
    let bin = (partes[0] || '').replace(/^"|"$/g, '');
    if (bin && !bin.startsWith('/')) bin = (process.env.PATH || '/usr/bin').split(':').map((d) => path.join(d, bin)).find((r) => fs.existsSync(r)) || '';
    return bin && fs.existsSync(bin) ? bin : null;
  }
  return null;
}

/** El navegador a usar ahora (se mira en cada apertura: si cambiás el predeterminado, se usa el nuevo). */
async function navegadorElegido() {
  const pedido = process.env.LETI_NAVEGADOR || '';
  if (pedido.toLowerCase() === 'firefox') return { tipo: 'firefox', nombre: 'Firefox' };
  if (pedido.startsWith('/') && fs.existsSync(pedido)) return { tipo: 'chromium', bin: pedido, nombre: path.basename(pedido) };
  if (pedido.toLowerCase() !== 'chrome') {
    const r = await correr('xdg-settings', ['get', 'default-web-browser']);
    const id = r.salida;
    if (id && FAMILIA_CHROMIUM.test(id)) {
      const bin = ejecutableDeDesktop(id);
      if (bin) return { tipo: 'chromium', bin, nombre: id.replace(/\.desktop$/, '') };
    }
  }
  const chrome = BINARIOS_CHROME.find((b) => fs.existsSync(b));
  if (chrome) return { tipo: 'chromium', bin: chrome, nombre: 'google-chrome' };
  return { tipo: 'firefox', nombre: 'Firefox' };
}
const nombreLindo = (n) => ({ 'google-chrome': 'Chrome', helium: 'Helium', 'brave-browser': 'Brave', chromium: 'Chromium', 'vivaldi-stable': 'Vivaldi' }[n] || n.replace(/[-_.]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase()));

// Perfil propio para la música, uno por navegador (el nombre "leti-musica" identifica sus procesos).
// Firefox de Ubuntu viene como snap: solo puede usar perfiles dentro de su carpeta.
function perfilDe(nav) {
  if (nav.tipo === 'chromium') return path.join(HOME, '.config', `leti-musica-${nav.nombre.replace(/[^\w-]+/g, '')}`);
  return fs.existsSync(path.join(HOME, 'snap', 'firefox')) ? path.join(HOME, 'snap', 'firefox', 'common', 'leti-musica') : path.join(HOME, '.leti-musica');
}
let actual = null; // el navegador con el que está sonando la música
const URL_YTM = 'https://music.youtube.com';

const log = (m) => console.log(`${new Date().toISOString()} ${m}`);

function correr(cmd, args, { timeout = 15e3 } = {}) {
  return new Promise((ok) => {
    execFile(cmd, args, { timeout }, (error, stdout, stderr) => ok({ error, salida: String(stdout || '').trim(), errores: String(stderr || '').trim() }));
  });
}

/**
 * Extensión mínima para los navegadores Chromium (Helium, Chrome…): en YouTube Music pasa cada tema
 * a modo "Canción" (solo audio), así no se baja video que nadie mira. No lee ni envía nada.
 */
const EXTENSION = path.join(HOME, '.config', 'leti-musica-extension');
function prepararExtension() {
  fs.mkdirSync(EXTENSION, { recursive: true });
  fs.writeFileSync(path.join(EXTENSION, 'manifest.json'), JSON.stringify({
    manifest_version: 3, name: 'Leti: música solo audio', version: '1.0',
    description: 'Pone YouTube Music en modo Canción (solo audio).',
    content_scripts: [{ matches: ['https://music.youtube.com/*'], js: ['solo-audio.js'], run_at: 'document_idle' }],
  }, null, 2));
  fs.writeFileSync(path.join(EXTENSION, 'solo-audio.js'), `// Generado por leti-escritorio.mjs
(() => {
  let ultimo = '';
  const botonCancion = () => {
    const t = document.querySelector('ytmusic-av-toggle');
    if (!t) return null;
    return t.querySelector('.song-button')
      || [...t.querySelectorAll('button, tp-yt-paper-button, div[role="button"], yt-formatted-string')].find((b) => /^(canci[oó]n|song)$/i.test((b.textContent || '').trim()));
  };
  // En cada tema nuevo toca "Canción" (y repite dos veces más por si la página tardó en cargar el botón).
  let pendientes = 0;
  setInterval(() => {
    const titulo = (navigator.mediaSession && navigator.mediaSession.metadata && navigator.mediaSession.metadata.title) || location.href;
    if (titulo !== ultimo) { ultimo = titulo; pendientes = 3; }
    if (!pendientes) return;
    const b = botonCancion();
    if (b) { b.click(); pendientes -= 1; }
  }, 3000);
})();
`);
}

/** Perfil de Firefox solo para la música: deja sonar sin un clic y abre los pedidos en la misma pestaña. */
function prepararPerfil(nav, PERFIL) {
  fs.mkdirSync(PERFIL, { recursive: true });
  if (nav.tipo === 'chromium') return; // los Chromium se configuran con opciones al abrirlos
  const prefs = {
    'media.autoplay.default': 0,
    'media.autoplay.blocking_policy': 0,
    'browser.link.open_newwindow.override.external': 1,
    'browser.shell.checkDefaultBrowser': false,
    'browser.startup.homepage_override.mstone': 'ignore',
    'browser.aboutwelcome.enabled': false,
    'datareporting.policy.dataSubmissionPolicyBypassNotification': true,
    'browser.sessionstore.resume_from_crash': false,
    'browser.sessionstore.max_resumed_crashes': 0,
    'browser.startup.page': 0,
    'browser.tabs.warnOnClose': false,
    // Más liviano: sin AV1 (esta PC no lo decodifica por hardware), menos procesos y menos memoria.
    'media.av1.enabled': false,
    'dom.ipc.processCount': 1,
    'dom.ipc.processCount.webIsolated': 1,
    'fission.autostart': false,
    'browser.tabs.unloadOnLowMemory': true,
    'browser.sessionhistory.max_total_viewers': 0,
    'browser.cache.memory.capacity': 32768,
    'media.memory_cache_max_size': 16384,
    'layers.acceleration.disabled': false,
  };
  const lineas = Object.entries(prefs).map(([k, v]) => `user_pref("${k}", ${JSON.stringify(v)});`);
  fs.writeFileSync(path.join(PERFIL, 'user.js'), `// Generado por leti-escritorio.mjs\n${lineas.join('\n')}\n`);
}

async function firefoxAbierto() {
  const r = await correr('pgrep', ['-f', 'leti-musica']);
  return !r.error && r.salida.length > 0;
}

/**
 * Pone el techo de memoria y procesador al grupo de Linux (cgroup) donde quedó el Firefox de la música.
 * Firefox de Ubuntu (snap) se mueve a su propio grupo al arrancar, por eso se busca después de abrirlo.
 */
async function aplicarLimites() {
  const r = await correr('pgrep', ['-o', '-f', 'leti-musica']);
  const pid = r.salida.split('\n')[0];
  if (!pid) return;
  let unidad = '';
  try { unidad = path.basename(fs.readFileSync(`/proc/${pid}/cgroup`, 'utf8').trim().split('\n').pop().split('::').pop()); } catch { return; }
  if (!unidad.endsWith('.scope')) return;
  const s = await correr('systemctl', ['--user', 'set-property', '--runtime', unidad, ...LIMITES]);
  log(s.error ? `No pude limitar ${unidad}: ${s.errores || s.error.message}` : `Límites aplicados a ${unidad}: ${LIMITES.join(' ')}`);
}

const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Cierra el Firefox de la música y espera a que termine (hasta 15 s). */
async function cerrarMusica() {
  if (!(await firefoxAbierto())) return false;
  await correr('pkill', ['-f', 'leti-musica']);
  for (let i = 0; i < 30 && await firefoxAbierto(); i += 1) await esperar(500);
  if (await firefoxAbierto()) { await correr('pkill', ['-9', '-f', 'leti-musica']); await esperar(1000); }
  return true;
}

/**
 * Abre YouTube Music. Siempre queda UNA sola ventana con UNA pestaña: si ya había música,
 * se cierra antes de abrir la nueva (así nunca suenan dos a la vez).
 */
async function abrir(url) {
  if (url !== URL_YTM && !url.startsWith(`${URL_YTM}/`)) throw new Error('Solo se abren direcciones de YouTube Music.');
  const habia = await cerrarMusica();
  const nav = await navegadorElegido();
  const PERFIL = perfilDe(nav);
  actual = nav;
  prepararPerfil(nav, PERFIL);
  if (nav.tipo === 'chromium') prepararExtension();
  // Se abre dentro de un grupo propio con límites; si Firefox (snap) se muda a otro, se limita ese después.
  const comando = nav.tipo === 'chromium' ? [nav.bin,
    `--user-data-dir=${PERFIL}`, `--app=${url}`, // una sola ventana, sin pestañas ni barras
    '--autoplay-policy=no-user-gesture-required', // que suene sin un clic
    '--no-first-run', '--no-default-browser-check', '--password-store=basic', // sin carteles ni pedido del llavero
    '--renderer-process-limit=2', '--disk-cache-size=52428800', '--disable-features=Translate,MediaRouter,OptimizationHints,DisableLoadExtensionCommandLineSwitch',
    '--enable-features=VaapiVideoDecodeLinuxGL,VaapiVideoDecoder', // video por hardware cuando haya
    `--load-extension=${EXTENSION}`, // modo "Canción": solo audio
  ] : ['firefox', '--profile', PERFIL, url];
  const args = ['--user', '--scope', '--collect', '--quiet', ...LIMITES.flatMap((l) => ['-p', l]), ...comando];
  const hijo = spawn('systemd-run', args, { detached: true, stdio: 'ignore' });
  hijo.on('error', () => {
    const directo = spawn(comando[0], comando.slice(1), { detached: true, stdio: 'ignore' });
    directo.on('error', (e) => log(`No se pudo abrir el navegador: ${e.message}`));
    directo.unref();
  });
  hijo.unref();
  setTimeout(() => { aplicarLimites().catch((e) => log(`Límites: ${e.message}`)); }, 8000);
  // Se espera a que el navegador esté corriendo antes de atender el próximo pedido.
  for (let i = 0; i < 40 && !(await firefoxAbierto()); i += 1) await esperar(500);
  if (!(await firefoxAbierto())) {
    throw new Error(`No se pudo abrir ${nombreLindo(nav.nombre)} en la PC${nav.tipo === 'chromium' ? '' : ' (¿está instalado? Con Chrome o Helium instalado se usa ese)'}.`);
  }
  return habia;
}

async function reproductor(orden) {
  const r = await correr('playerctl', [`--player=${actual?.tipo === 'firefox' ? 'firefox' : 'chromium,chrome,helium,brave,vivaldi'}`, orden]);
  if (r.error) {
    if (r.error.code === 'ENOENT') throw new Error('Falta playerctl en la PC (sudo apt install playerctl).');
    throw new Error('No hay música sonando en la PC.');
  }
}

/** Qué suena ahora: título y artista del reproductor (MPRIS, vía playerctl), en el momento de la pregunta. */
async function sonando() {
  const jugador = `--player=${actual?.tipo === 'firefox' ? 'firefox' : 'chromium,chrome,helium,brave,vivaldi'}`;
  const r = await correr('playerctl', [jugador, 'metadata', '--format', '{{status}}\t{{artist}}\t{{title}}']);
  if (r.error) {
    if (r.error.code === 'ENOENT') throw new Error('Falta playerctl en la PC (sudo apt install playerctl).');
    return 'Ahora no está sonando música en la PC.';
  }
  const [estado, artista, titulo] = r.salida.split('\t').map((x) => (x || '').trim());
  if (!titulo) return 'Hay algo abierto en el reproductor, pero no me dice qué tema es.';
  const que = `«${titulo}»${artista ? ` de ${artista}` : ''}`;
  return estado === 'Paused' ? `Está en pausa: ${que}.` : `Está sonando ${que}.`;
}

async function volumen(valor) {
  const v = String(valor);
  const arg = v.startsWith('+') ? `${v.slice(1)}%+` : v.startsWith('-') ? `${v.slice(1)}%-` : `${Math.max(0, Math.min(100, Number(v) || 0))}%`;
  const r = await correr('wpctl', ['set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', arg]);
  if (r.error) throw new Error('No pude cambiar el volumen (¿PipeWire está andando?).');
  await correr('wpctl', ['set-mute', '@DEFAULT_AUDIO_SINK@', '0']);
  const g = await correr('wpctl', ['get-volume', '@DEFAULT_AUDIO_SINK@']);
  const m = /([\d.]+)/.exec(g.salida);
  return m ? Math.round(Number(m[1]) * 100) : null;
}

async function ejecutar({ accion, url, titulo, valor, paso } = {}) {
  switch (accion) {
    case 'poner': {
      // Si el pedido trae volumen ("…a volumen 25"), se ajusta antes de que empiece a sonar
      const v = valor !== undefined && valor !== '' ? await volumen(valor) : null;
      await abrir(url);
      return `Listo, está sonando ${titulo ? `«${titulo}»` : 'la música'} en la PC${v !== null ? `, con el volumen al ${v}%` : ''}.`;
    }
    case 'abrir': if (valor !== undefined && valor !== '') await volumen(valor); await abrir(url || URL_YTM); return `Abrí YouTube Music en la PC (con ${nombreLindo(actual?.nombre || '')}). Decime qué querés escuchar, por ejemplo: "poné Soda Stereo".`;
    case 'pausa': await reproductor('pause'); return 'Pausé la música.';
    case 'seguir': await reproductor('play'); return 'Sigue la música.';
    case 'siguiente': await reproductor('next'); return 'Paso al siguiente tema.';
    case 'anterior': await reproductor('previous'); return 'Vuelvo al tema anterior.';
    case 'volumen': { const v = await volumen(valor); return v === null ? 'Listo, cambié el volumen.' : `Volumen al ${v}%.`; }
    case 'sonando': return sonando();
    case 'cerrar': return (await cerrarMusica()) ? 'Cerré YouTube Music en la PC.' : 'No había música abierta.';
    // Apps y archivos (las reglas de qué se puede están en archivos.mjs)
    // Navegador de Leti (webs públicas, ventana propia; reglas en navegador.mjs)
    case 'navegar': { const nav = await navegadorElegido(); return JSON.stringify(await navegador.paso(nav.tipo === 'chromium' ? nav.bin : null, paso || {})); }
    case 'apps': return JSON.stringify({ apps: archivos.listarApps({ filtro: String(valor || '') }) });
    case 'apps_abiertas': return JSON.stringify({ apps: archivos.listarApps({ filtro: String(valor || ''), abiertas: true }) });
    case 'abrir_app': return archivos.abrirApp(String(valor || ''));
    case 'cerrar_app': return archivos.cerrarApp(String(valor || ''));
    case 'buscar_archivos': return JSON.stringify({ archivos: archivos.buscarArchivos(String(valor || '')) });
    case 'abrir_archivo': return archivos.abrirArchivo(String(valor || ''));
    case 'leer_archivo': return JSON.stringify(await archivos.leerArchivo(String(valor || '')));
    default: throw new Error(`Acción no permitida: ${accion}`);
  }
}

// ---------- servidor en el socket privado ----------
let fila = Promise.resolve();
try { fs.unlinkSync(SOCKET); } catch { /* no existía */ }
const servidor = http.createServer((req, res) => {
  const responder = (codigo, obj) => { res.writeHead(codigo, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (req.method !== 'POST' || req.url !== '/accion') return responder(404, { error: 'No existe' });
  let cuerpo = '';
  req.on('data', (d) => { cuerpo += d; if (cuerpo.length > 3e6) req.destroy(); }); // el Excel de la navegación puede traer varias filas
  req.on('end', async () => {
    let datos;
    try { datos = JSON.parse(cuerpo || '{}'); } catch { return responder(400, { error: 'Pedido inválido' }); }
    try {
      // De a un pedido por vez: el siguiente espera a que termine el anterior.
      const turno = fila.then(() => ejecutar(datos));
      fila = turno.catch(() => null);
      const texto = await turno;
      // El contenido de los archivos y las búsquedas no va al registro (puede ser privado)
      log(`${datos.accion}${datos.accion === 'navegar' ? ` (${datos.paso?.accion})` : ''}: ${['leer_archivo', 'buscar_archivos', 'navegar'].includes(datos.accion) ? `listo (${String(texto).length} caracteres)` : texto}`);
      responder(200, { texto });
    } catch (e) {
      log(`${datos.accion}: error: ${e.message}`);
      responder(422, { error: e.message });
    }
  });
});
servidor.listen(SOCKET, async () => {
  fs.chmodSync(SOCKET, 0o600);
  const nav = await navegadorElegido();
  log(`Ayudante de escritorio de Leti ${VERSION} escuchando en ${SOCKET} · música con ${nombreLindo(nav.nombre)}${nav.bin ? ` (${nav.bin})` : ''}`);
});
const salir = () => { servidor.close(); try { fs.unlinkSync(SOCKET); } catch { /* ya no está */ } process.exit(0); };
process.on('SIGTERM', salir);
process.on('SIGINT', salir);
