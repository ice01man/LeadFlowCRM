// Leti cuida la PC: revisiones, mantenimiento y comandos aprobados.
// - Las acciones fijas están acá; las que necesitan administrador pasan por /usr/local/sbin/leti-admin
//   (script de root con una lista cerrada de subcomandos, habilitado en sudo sin contraseña).
// - Los comandos libres (los que propone Leti y aprobás vos) corren con tu usuario, SIN sudo, con tiempo
//   máximo, y antes se revisan contra una lista de cosas prohibidas.
import fs from 'node:fs';
import os from 'node:os';
import { execFile, spawn } from 'node:child_process';

const ADMIN = '/usr/local/sbin/leti-admin';
const UID = process.getuid();
const ENV_USUARIO = { ...process.env, XDG_RUNTIME_DIR: `/run/user/${UID}`, DBUS_SESSION_BUS_ADDRESS: `unix:path=/run/user/${UID}/bus` };

function correr(cmd, args, { timeout = 60e3, env = process.env, shell = false } = {}) {
  return new Promise((ok) => {
    execFile(cmd, args, { timeout, env, maxBuffer: 20 * 2 ** 20, shell }, (error, stdout, stderr) => ok({
      codigo: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
      salida: String(stdout || ''),
      errores: String(stderr || ''),
      noExiste: error?.code === 'ENOENT',
      tiempo: error?.killed === true,
    }));
  });
}
/** Como correr(), pero va pasando cada línea de la salida (para contar cómo viene una tarea larga). */
function correrEnVivo(cmd, args, { timeout = 60e3, alLinea = () => {} } = {}) {
  return new Promise((ok) => {
    const hijo = spawn(cmd, args, { env: { ...process.env, LANG: 'es_AR.UTF-8' } });
    let salida = '';
    let errores = '';
    let resto = '';
    let tiempo = false;
    const corte = setTimeout(() => { tiempo = true; hijo.kill('SIGTERM'); }, timeout);
    const leer = (d) => {
      const txt = String(d);
      salida = (salida + txt).slice(-200000);
      const lineas = (resto + txt).split('\n');
      resto = lineas.pop();
      for (const l of lineas) if (l.trim()) { try { alLinea(l.trim()); } catch { /* nada */ } }
    };
    hijo.stdout.on('data', leer);
    hijo.stderr.on('data', (d) => { errores = (errores + String(d)).slice(-20000); leer(d); });
    hijo.on('error', (e) => { clearTimeout(corte); ok({ codigo: 1, salida, errores: String(e.message), noExiste: e.code === 'ENOENT', tiempo }); });
    hijo.on('close', (codigo) => { clearTimeout(corte); ok({ codigo: codigo ?? 1, salida, errores, tiempo }); });
  });
}

/** Traduce una línea de apt a algo que se entienda ("Instalando firefox…"). */
export function avanceApt(l, cuenta) {
  let x;
  if ((x = /^(?:Des|Get):(\d+)\s+\S+\s+\S+\s+\S+\s+(\S+)/.exec(l))) return `Bajando paquetes (${x[1]}): ${x[2]}…`;
  if ((x = /^(?:Desempaquetando|Unpacking)\s+(\S+)/.exec(l))) { cuenta.n += 1; return `Instalando (${cuenta.n}${cuenta.total ? ` de ${cuenta.total}` : ''}): ${x[1].replace(/:amd64$/, '')}…`; }
  if ((x = /^(?:Configurando|Setting up)\s+(\S+)/.exec(l))) return `Configurando: ${x[1].replace(/:amd64$/, '')}…`;
  if ((x = /(\d+)\s+(?:actualizados|upgraded)/.exec(l))) { cuenta.total = Number(x[1]); return `Hay ${x[1]} paquetes para actualizar.`; }
  return null;
}

const admin = async (sub, timeout = 20 * 60e3, extra = [], avisar = null) => {
  const cuenta = { n: 0, total: 0 };
  const r = avisar
    ? await correrEnVivo('sudo', ['-n', ADMIN, sub, ...extra], { timeout, alLinea: (l) => { const t = avanceApt(l, cuenta); if (t) avisar(t); } })
    : await correr('sudo', ['-n', ADMIN, sub, ...extra], { timeout });
  if (/a password is required|no tty present|not allowed|may not run sudo/i.test(r.errores) || (r.codigo !== 0 && !fs.existsSync(ADMIN))) {
    throw new Error('Falta instalar el permiso de mantenimiento (leti-admin). Ver los pasos de instalación.');
  }
  return r;
};

// ---------- Lo que nunca se ejecuta, ni con aprobación ----------
const PROHIBIDO = [
  /\brm\s+(-\w*\s+)*-\w*[rf]\w*\s+(-\w+\s+)*(\/|~|\$HOME|\/\*|\/srv\/compartido\/?(\s|$)|\/srv\/compartido\/(Resguardo|Biblioteca)\/?(\s|$))/i,
  /\bmkfs|\bwipefs|\bfdisk|\bparted|\bsgdisk|\bdd\b[^|]*\bof=\/dev\//i,
  />\s*\/dev\/(sd|nvme|hd)/i,
  /\bchmod\s+(-\w+\s+)*-R\s+\S*\s+\/(\s|$)|\bchown\s+(-\w+\s+)*-R\s+\S+\s+\/(\s|$)/i,
  /sudoers|\bvisudo\b|\/etc\/shadow|\bpasswd\b|\buserdel\b|\busermod\b/i,
  /\bsudo\b|\bsu\s|\bpkexec\b/i,                                    // los comandos libres corren sin privilegios
  /:\(\)\s*\{.*\};\s*:/,                                             // fork bomb
  /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z)?sh\b/i,                 // bajar y ejecutar
  /\b(nc|ncat|socat)\b.*\s-l/i, /\bufw\s+disable|\biptables\s+-F/i,  // abrir la PC a la red
  /\b(shutdown|poweroff|halt|reboot)\b/i,                            // apagar/reiniciar: es otra acción, con aprobación
];
export function revisarComando(c) {
  const t = String(c || '').trim();
  if (!t) return 'El comando está vacío.';
  if (t.length > 1000) return 'El comando es demasiado largo.';
  const malo = PROHIBIDO.find((re) => re.test(t));
  return malo ? 'Ese comando está en la lista de cosas que Leti nunca hace (puede romper la PC o abrirla a internet).' : null;
}

// ---------- Revisiones ----------

function memoria() {
  const m = Object.fromEntries(fs.readFileSync('/proc/meminfo', 'utf8').split('\n').map((l) => l.split(/:\s+/)).filter((x) => x[1]).map(([k, v]) => [k, parseInt(v, 10) * 1024]));
  return { total: m.MemTotal, disponible: m.MemAvailable, swapTotal: m.SwapTotal, swapUsado: (m.SwapTotal || 0) - (m.SwapFree || 0) };
}
export function temperatura() {
  let max = null;
  try {
    for (const z of fs.readdirSync('/sys/class/thermal')) {
      if (!z.startsWith('thermal_zone')) continue;
      const v = Number(fs.readFileSync(`/sys/class/thermal/${z}/temp`, 'utf8')) / 1000;
      if (Number.isFinite(v) && v > 0 && v < 130) max = Math.max(max ?? 0, v);
    }
  } catch { /* sin sensores */ }
  return max;
}
async function discos() {
  const r = await correr('df', ['-B1', '--output=target,size,used,avail', '-x', 'tmpfs', '-x', 'devtmpfs', '-x', 'squashfs', '-x', 'overlay', '-x', 'efivarfs']);
  return r.salida.trim().split('\n').slice(1).map((l) => l.trim().split(/\s+/)).filter((p) => p.length >= 4 && !p[0].startsWith('/boot') && !p[0].startsWith('/snap'))
    .map(([punto, total, usado, libre]) => ({ punto, total: Number(total), usado: Number(usado), libre: Number(libre) }));
}
async function servicios() {
  const sistema = ['leadflow-trabajador', 'docker', 'smbd'];
  const estado = {};
  for (const s of sistema) estado[s] = (await correr('systemctl', ['is-active', s])).salida.trim() || 'desconocido';
  estado['leti-escritorio'] = (await correr('systemctl', ['--user', 'is-active', 'leti-escritorio'], { env: ENV_USUARIO })).salida.trim() || 'desconocido';
  try {
    const r = await fetch('http://127.0.0.1:11434/api/ps', { signal: AbortSignal.timeout(4000) });
    const j = await r.json();
    estado.ollama = r.ok ? 'active' : 'failed';
    estado.modelos = (j.models || []).map((x) => x.name);
  } catch { estado.ollama = 'inactive'; estado.modelos = []; }
  return estado;
}
async function procesos() {
  // rss primero: el nombre del proceso puede tener espacios ("Isolated Web Co")
  const r = await correr('ps', ['-eo', 'rss=,comm=', '--sort=-rss']);
  const suma = new Map();
  for (const l of r.salida.trim().split('\n')) {
    const m = /^\s*(\d+)\s+(.+?)\s*$/.exec(l);
    if (!m) continue;
    // Las pestañas del navegador suman como el navegador; el motor del modelo se ve con su nombre
    const nombre = /^(?:Isolated Web Co|Web Content|WebExtensions|Privileged Cont|RDD Process|Socket Process|Utility Process|firefox)/.test(m[2]) ? 'Firefox'
      : /^(?:helium|chrome|chromium)/i.test(m[2]) ? 'Helium' : m[2] === 'llama-server' ? 'modelo de IA (llama-server)' : m[2];
    suma.set(nombre, (suma.get(nombre) || 0) + Number(m[1]) * 1024);
  }
  return [...suma].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([nombre, bytes]) => ({ nombre, bytes }));
}
async function actualizaciones() {
  const r = await correr('apt', ['list', '--upgradable'], { timeout: 120e3 });
  const lineas = r.salida.split('\n').filter((l) => l.includes('/'));
  return { total: lineas.length, seguridad: lineas.filter((l) => /-security/.test(l)).length, ejemplos: lineas.slice(0, 5).map((l) => l.split('/')[0]) };
}
async function salud() {
  const r = await admin('smart', 120e3);
  return { texto: r.salida.slice(-3000) };
}

export async function estado() {
  const [d, s, p, a] = await Promise.all([discos(), servicios(), procesos(), actualizaciones()]);
  return { memoria: memoria(), carga: os.loadavg()[0], nucleos: os.cpus().length, temperatura: temperatura(), discos: d, servicios: s, procesos: p, actualizaciones: a, encendidaHace: os.uptime() };
}

// ---------- Internet y Wi-Fi ----------

async function wifi() {
  const dev = await correr('iw', ['dev']);
  const iface = /Interface\s+(\S+)[\s\S]*?type\s+managed/.exec(dev.salida)?.[1];
  if (!iface) return null;
  const l = (await correr('iw', ['dev', iface, 'link'])).salida;
  if (/Not connected/i.test(l)) return { interfaz: iface, conectado: false };
  return {
    interfaz: iface, conectado: true,
    red: /SSID:\s*(.+)/.exec(l)?.[1]?.trim() || '',
    senal: Number(/signal:\s*(-?\d+)/.exec(l)?.[1] ?? NaN),
    frecuencia: Number(/freq:\s*([\d.]+)/.exec(l)?.[1] ?? NaN),
    velocidad: Number(/tx bitrate:\s*([\d.]+)/.exec(l)?.[1] ?? NaN),
  };
}
/** Servidor de prueba: el que esté en SPEEDTEST_SERVER, o el primero de Argentina que ofrezca speedtest-cli. */
async function servidorCercano() {
  if (process.env.SPEEDTEST_SERVER) return process.env.SPEEDTEST_SERVER;
  const l = await correr('speedtest-cli', ['--list', '--secure'], { timeout: 60e3 });
  const linea = l.salida.split('\n').find((x) => /Argentina|Buenos Aires/i.test(x));
  return /^\s*(\d+)\)/.exec(linea || '')?.[1] || null;
}
/** Pérdida y demora hasta el router: si acá ya anda mal, el problema es el Wi-Fi (no internet). */
async function pingRouter() {
  const gw = /default via (\S+)/.exec((await correr('ip', ['route', 'show', 'default'])).salida)?.[1];
  if (!gw) return null;
  const p = (await correr('ping', ['-c', '10', '-i', '0.3', '-W', '2', gw], { timeout: 30e3 })).salida;
  return { router: gw, perdida: Number(/(\d+(?:\.\d+)?)% packet loss/.exec(p)?.[1] ?? 100), promedio: Number(/= [\d.]+\/([\d.]+)\//.exec(p)?.[1] ?? NaN) };
}
async function velocidad() {
  const servidor = await servidorCercano().catch(() => null);
  const r = await correr('speedtest-cli', ['--json', '--secure', ...(servidor ? ['--server', String(servidor)] : [])], { timeout: 150e3 });
  if (r.noExiste) throw new Error('Falta speedtest-cli (sudo apt install speedtest-cli)');
  let j;
  try { j = JSON.parse(r.salida); } catch { throw new Error(`No se pudo medir la velocidad: ${(r.errores || r.salida).trim().split('\n').at(-1) || 'sin respuesta'}`); }
  return {
    bajada: Math.round((j.download / 1e6) * 10) / 10, subida: Math.round((j.upload / 1e6) * 10) / 10, ping: Math.round(j.ping),
    servidor: [j.server?.sponsor, j.server?.name].filter(Boolean).join(', '), pais: j.server?.country || '', distancia: Math.round(j.server?.d || 0), proveedor: j.client?.isp || '',
  };
}

// ---------- Ejecutar ----------

/** Resuelve una acción de mantenimiento y devuelve un JSON (texto) con el resultado. */
// Saca de la memoria los modelos de Ollama que no se están usando (todos menos "mantener").
async function liberarMemoria(mantener = '') {
  const antes = memoria();
  let cargados = [];
  try { cargados = ((await (await fetch('http://127.0.0.1:11434/api/ps', { signal: AbortSignal.timeout(5000) })).json()).models || []).map((m) => ({ nombre: m.name, bytes: m.size })); } catch { /* Ollama no responde */ }
  const sobra = cargados.filter((m) => m.nombre !== mantener && m.nombre !== `${mantener}:latest`);
  for (const m of sobra) {
    await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: m.nombre, keep_alive: 0 }), signal: AbortSignal.timeout(30e3) }).catch(() => null);
  }
  await new Promise((r) => setTimeout(r, 3000));
  return { antes, despues: memoria(), descargados: sobra, quedan: cargados.filter((m) => !sobra.includes(m)), procesos: await procesos() };
}

const GB = 2 ** 30;
let avisoAdminViejo = false;
/**
 * Leti cuida la memoria sola (cada pocos minutos, cuando no está respondiendo):
 * 1) si queda poca RAM, saca de la memoria los modelos que no usa;
 * 2) si quedó swap usado y ahora sobra RAM, lo vacía (con leti-admin).
 * Devuelve lo que hizo (o null si no hizo nada).
 */
/** ¿Ubuntu pide reiniciar por una actualización? (y qué paquetes lo pidieron) */
export function pideReinicio() {
  try {
    if (!fs.existsSync('/var/run/reboot-required')) return null;
    const paquetes = fs.existsSync('/var/run/reboot-required.pkgs') ? fs.readFileSync('/var/run/reboot-required.pkgs', 'utf8').split('\n').filter(Boolean) : [];
    return { paquetes: [...new Set(paquetes)].slice(0, 8) };
  } catch { return null; }
}

/** Qué se actualizó en las últimas horas (de /var/log/apt/history.log), en palabras simples. */
export function actualizadoHace(horas = 8) {
  try {
    const desde = Date.now() - horas * 3600e3;
    const bloques = fs.readFileSync('/var/log/apt/history.log', 'utf8').split(/\n\s*\n/);
    const paquetes = new Set();
    for (const b of bloques) {
      const f = /Start-Date:\s*(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})/.exec(b);
      if (!f || new Date(`${f[1]}T${f[2]}`).getTime() < desde) continue;
      for (const m of (/Upgrade:\s*(.+)/.exec(b)?.[1] || '').matchAll(/([a-z0-9.+-]+):\w+\s*\(/g)) paquetes.add(m[1]);
    }
    const nombres = [...paquetes];
    const simples = [nombres.some((p) => /^linux-/.test(p)) ? 'el kernel' : '', nombres.some((p) => /^libc6$/.test(p)) ? 'la biblioteca base (libc)' : '', nombres.some((p) => /^dbus/.test(p)) ? 'dbus' : ''].filter(Boolean);
    return nombres.length ? { total: nombres.length, simples } : null;
  } catch { return null; }
}

export async function cuidarMemoria({ mantener = '', tranquila = true } = {}) {
  const hechos = [];
  let m = memoria();
  if (m.disponible < 2.5 * GB) {
    const r = await liberarMemoria(mantener);
    if (r.descargados.length) hechos.push(`saqué de la memoria ${r.descargados.map((x) => x.nombre).join(', ')}`);
    m = r.despues;
  }
  if (tranquila && m.swapUsado > GB && m.disponible > m.swapUsado + 1.5 * GB && os.loadavg()[0] < 1.5) {
    const r = await admin('vaciar-swap', 10 * 60e3).catch((e) => ({ codigo: -1, salida: '', errores: e.message }));
    if (r.codigo === 0 && /vaciado/i.test(r.salida)) hechos.push(r.salida.trim().toLowerCase());
    else if (r.codigo === 2 && !avisoAdminViejo) { avisoAdminViejo = true; hechos.push('para vaciar el swap falta actualizar leti-admin'); }
  }
  // Último recurso, solo si nadie está usando a Leti: reiniciar Ollama vacía su memoria (tarda unos segundos)
  m = memoria();
  if (tranquila && m.disponible < GB) {
    const r = await admin('reiniciar-ollama').catch((e) => ({ codigo: -1, errores: e.message }));
    hechos.push(r.codigo === 0 ? `reinicié Ollama porque quedaba menos de 1 GB libre (ahora hay ${(memoria().disponible / GB).toFixed(1).replace('.', ',')} GB)` : 'quise reiniciar Ollama por falta de memoria y no pude');
  }
  return hechos.length ? { hechos, memoria: memoria() } : null;
}

export async function accionPC({ accion, comando, mantener } = {}, avisar = null) {
  const r = (datos) => JSON.stringify({ accion, ...datos });
  switch (accion) {
    case 'estado': return r(await estado());
    case 'liberar_memoria': {
      const x = await liberarMemoria(mantener);
      // Con RAM de sobra, también vacía el swap
      if (x.despues.swapUsado > GB && x.despues.disponible > x.despues.swapUsado + 1.5 * GB) {
        const s = await admin('vaciar-swap', 10 * 60e3).catch((e) => ({ codigo: -1, salida: e.message }));
        x.swap = { codigo: s.codigo, salida: String(s.salida || s.errores || '').trim().slice(-300) };
        x.despues = memoria();
      }
      return r(x);
    }
    case 'disco': return r({ discos: await discos(), salud: await salud().catch((e) => ({ error: e.message })) });
    case 'servicios': return r({ servicios: await servicios() });
    case 'velocidad': { const [w, local] = await Promise.all([wifi(), pingRouter()]); return r({ internet: await velocidad(), wifi: w, local }); }
    case 'actualizaciones': return r({ actualizaciones: await actualizaciones() });
    case 'limpiar': { const x = await admin('limpiar'); return r({ codigo: x.codigo, salida: (x.salida + x.errores).slice(-2500) }); }
    case 'seguridad': { const x = await admin('seguridad', 60 * 60e3, [], avisar); return r({ codigo: x.codigo, tiempo: x.tiempo, salida: x.salida.slice(-2500) }); }
    case 'actualizar': { const x = await admin('actualizar', 90 * 60e3, [], avisar); return r({ codigo: x.codigo, tiempo: x.tiempo, salida: x.salida.slice(-2500) }); }
    case 'reiniciar_ollama': { const x = await admin('reiniciar-ollama'); return r({ codigo: x.codigo, salida: (x.salida + x.errores).slice(-1500) }); }
    case 'reiniciar_samba': { const x = await admin('reiniciar-samba'); return r({ codigo: x.codigo, salida: (x.salida + x.errores).slice(-1500) }); }
    case 'reiniciar_trabajador': { const x = await admin('reiniciar-trabajador'); return r({ codigo: x.codigo, salida: 'El trabajador se reinicia en unos segundos.' + (x.errores ? ` ${x.errores.slice(-500)}` : '') }); }
    case 'reiniciar_pc': { const x = await admin('reiniciar-pc'); return r({ codigo: x.codigo, salida: 'La PC se reinicia en 1 minuto.' + (x.errores ? ` ${x.errores.slice(-500)}` : '') }); }
    case 'reiniciar_musica': { const x = await correr('systemctl', ['--user', 'restart', 'leti-escritorio'], { env: ENV_USUARIO }); return r({ codigo: x.codigo, salida: (x.salida + x.errores).slice(-1000) }); }
    case 'instalar': {
      const paquete = String(comando || '');
      if (!/^[a-z0-9][a-z0-9+.-]{1,60}$/.test(paquete)) throw new Error('Nombre de programa inválido.');
      const x = await admin('instalar', 30 * 60e3, [paquete], avisar);
      return r({ paquete, codigo: x.codigo, salida: (x.salida + x.errores).slice(-2000) });
    }
    case 'comando': {
      const problema = revisarComando(comando);
      if (problema) throw new Error(problema);
      const x = await correr('bash', ['-c', String(comando)], { timeout: 120e3, env: ENV_USUARIO });
      return r({ comando, codigo: x.codigo, tiempo: x.tiempo, salida: (x.salida + (x.errores ? `\n${x.errores}` : '')).slice(-3500) });
    }
    default: throw new Error(`Acción de PC desconocida: ${accion}`);
  }
}
