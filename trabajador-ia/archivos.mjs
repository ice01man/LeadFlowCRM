// Apps y archivos de la PC para Leti (lo usa leti-escritorio.mjs, dentro de tu sesión de Ubuntu).
//
// Reglas (las verifica este archivo, no LeadFlow):
// - Apps: se abren y cierran las que tienen ícono en el menú (.desktop). Nunca se cierra nada del sistema,
//   ni LeadFlow, el trabajador, Ollama o el túnel. Cerrar = como apretar la X (SIGTERM): guarda pestañas.
// - Archivos: solo dentro de tu carpeta personal, sin carpetas ocultas (.ssh, .config…) ni archivos con
//   claves (.env, llaves, contraseñas, tokens). Solo se leen: nunca se modifican ni se borran.
// - Lo que no se lee nunca: carpetas o archivos del banco / del trabajo (BAPRO, IT Patagonia). Ampliable con
//   LETI_ARCHIVOS_EXCLUIR="palabra1,palabra2" en el .env del ayudante.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';

const HOME = os.homedir();
const sinAcentos = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const CARPETAS_DESKTOP = [path.join(HOME, '.local', 'share', 'applications'), '/var/lib/flatpak/exports/share/applications',
  path.join(HOME, '.local', 'share', 'flatpak', 'exports', 'share', 'applications'), '/var/lib/snapd/desktop/applications', '/usr/local/share/applications', '/usr/share/applications'];

function correr(cmd, args, { timeout = 30e3, maxBuffer = 20e6 } = {}) {
  return new Promise((ok) => {
    execFile(cmd, args, { timeout, maxBuffer }, (error, stdout, stderr) => ok({ error, salida: String(stdout || ''), errores: String(stderr || '').trim() }));
  });
}

// ---------- apps ----------

/** Las apps instaladas con ícono en el menú: [{ id, nombre, exec, clase }]. */
export function apps() {
  const vistos = new Map();
  for (const dir of CARPETAS_DESKTOP) {
    let archivos = [];
    try { archivos = fs.readdirSync(dir).filter((f) => f.endsWith('.desktop')); } catch { continue; }
    for (const f of archivos) {
      if (vistos.has(f)) continue;
      let txt = '';
      try { txt = fs.readFileSync(path.join(dir, f), 'utf8'); } catch { continue; }
      const entrada = txt.split(/^\[/m).find((b) => b.startsWith('Desktop Entry]')) || '';
      const campo = (k) => new RegExp(`^${k.replace(/[[\]]/g, '\\$&')}=(.*)$`, 'm').exec(entrada)?.[1]?.trim() || '';
      if (campo('Type') && campo('Type') !== 'Application') continue;
      if (/^true$/i.test(campo('NoDisplay')) || /^true$/i.test(campo('Hidden'))) continue;
      const nombre = campo('Name[es]') || campo('Name');
      if (!nombre) continue;
      // Otros nombres para encontrarla: el inglés, el genérico ("Navegador web") y las palabras clave
      const otros = [campo('Name'), campo('GenericName[es]'), campo('GenericName'), campo('Keywords[es]'), campo('Keywords'), campo('Categories')].join(';');
      vistos.set(f, { id: f, nombre, otros, exec: campo('Exec'), clase: campo('StartupWMClass'), archivo: path.join(dir, f) });
    }
  }
  return [...vistos.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

// Nombres en castellano de apps que en el menú suelen figurar en inglés
const EQUIVALENCIAS = {
  calculadora: 'calculator', terminal: 'terminal', consola: 'terminal', archivos: 'files', explorador: 'files', 'explorador de archivos': 'files',
  'editor de texto': 'text editor', 'bloc de notas': 'text editor', configuracion: 'settings', ajustes: 'settings', 'monitor del sistema': 'system monitor',
  'administrador de tareas': 'system monitor', calendario: 'calendar', fotos: 'photos', imagenes: 'image viewer', 'visor de imagenes': 'image viewer',
  'visor de pdf': 'document viewer', documentos: 'document viewer', reloj: 'clocks', camara: 'camera', 'captura de pantalla': 'screenshot', mapas: 'maps',
  musica: 'music', videos: 'videos', 'tienda de software': 'software', 'gestor de software': 'software manager', 'grabadora de sonido': 'sound recorder',
  oficina: 'office', navegador: 'browser', navegadores: 'browser', internet: 'network', juegos: 'game', graficos: 'graphics', diseno: 'graphics',
  programacion: 'development', desarrollo: 'development', sonido: 'audio', audio: 'audio', video: 'video', sistema: 'system', utilidades: 'utility',
  'planilla': 'calc', 'hoja de calculo': 'calc', 'procesador de texto': 'writer', 'presentaciones': 'impress', 'vs code': 'visual studio code', vscode: 'visual studio code',
};

/** La app que mejor coincide con lo pedido ("brave", "la calculadora", "visual studio code"). */
export function buscarApp(pedido, lista = apps()) {
  const q0 = sinAcentos(pedido).replace(/^(?:el|la|los|las|un|una)\s+/, '').replace(/\s+/g, ' ').trim();
  if (!q0) return null;
  const consultas = [...new Set([q0, EQUIVALENCIAS[q0]].filter(Boolean))];
  const puntosDe = (a, q) => {
    const n = sinAcentos(a.nombre);
    const id = sinAcentos(a.id.replace(/\.desktop$/, ''));
    const otros = sinAcentos(a.otros || '').split(';').map((x) => x.trim()).filter(Boolean);
    if (n === q || id === q) return 100;
    if (otros.includes(q)) return 90;
    if (n.startsWith(q) || id.split(/[.-]/).includes(q)) return 80;
    if (n.includes(q) || id.includes(q)) return 60;
    if (otros.some((o) => o.includes(q))) return 50;
    const palabras = q.split(' ').filter((p) => p.length > 2);
    const ok = palabras.filter((p) => n.includes(p) || id.includes(p)).length;
    return palabras.length && ok === palabras.length ? 40 : 0;
  };
  const puntos = (a) => Math.max(...consultas.map((q) => puntosDe(a, q)));
  return lista.map((a) => ({ a, p: puntos(a) })).filter((x) => x.p > 0).sort((x, y) => y.p - x.p || x.a.nombre.length - y.a.nombre.length)[0]?.a || null;
}

/** El nombre del ejecutable de una app (para encontrar sus procesos). */
export function ejecutableDe(app) {
  const partes = (String(app.exec || '').match(/"[^"]+"|\S+/g) || []).map((x) => x.replace(/^"|"$/g, '')).filter((x) => x !== 'env' && !/^\w+=/.test(x) && !/^%/.test(x));
  if (partes[0] === 'flatpak' || partes[0] === '/usr/bin/flatpak') return partes.find((x) => /^[a-z]+\.[\w.]+$/i.test(x))?.split('.').pop()?.toLowerCase() || '';
  let bin = partes[0] || '';
  if (/(?:^|\/)snap$/.test(bin) || bin === '/snap/bin/' ) bin = partes[2] || '';
  return path.basename(bin.replace(/^\/snap\/bin\//, '')).toLowerCase();
}

// Procesos que nunca se cierran (el sistema, el escritorio, LeadFlow y Leti)
const PROTEGIDOS = /^(?:systemd.*|init|dbus.*|gnome-(?:shell.*|session.*|keyring.*|settings-daemon|terminal-server|remote-desktop.*)|cinnamon(?:-session.*|-launcher|-screensaver.*|-killer-daemon)?|csd-.*|muffin|nemo-desktop|xfce4-.*|xfwm4|plasmashell|kwin.*|xwayland|xorg|gdm.*|lightdm|sddm|pipewire.*|wireplumber|pulseaudio|node|nodejs|ollama|cloudflared|docker.*|containerd.*|sshd?|bash|zsh|sh|dash|sudo|su|login|polkit.*|networkmanager|nm-.*|ibus.*|fcitx.*|gvfs.*|tracker.*|evolution-.*|at-spi.*|xdg-.*|snapd|packagekitd|apt.*|dpkg|unattended.*|update-.*|leti.*|leadflow.*|journald|udisksd|upowerd|colord|cups.*|avahi.*|bluetoothd|thermald|cron|rsyslogd|accounts-daemon|gsd-.*|mutter.*)$/i;

/** Nombres con los que pueden aparecer los procesos de una app (brave-browser-stable → brave). */
export function nombresDeProceso(app) {
  const bin = ejecutableDe(app);
  const n = new Set();
  const sumar = (x) => { x = String(x || '').toLowerCase().trim(); if (x.length >= 3 && !PROTEGIDOS.test(x)) n.add(x); };
  sumar(bin);
  sumar(bin.replace(/-(?:stable|beta|dev|nightly|bin)$/, ''));
  sumar(bin.replace(/-(?:stable|beta|dev|nightly)$/, '').replace(/-browser$/, ''));
  if (/^google-chrome/.test(bin)) sumar('chrome');
  if (/libreoffice|soffice/.test(bin)) { sumar('soffice.bin'); sumar('soffice'); }
  if (bin === 'code' || /visual studio code/i.test(app.nombre)) sumar('code');
  sumar(app.clase);
  return [...n];
}

/** Procesos tuyos que coinciden con algún nombre (solo los "padres", los hijos se cierran con ellos). */
export function procesosDe(nombres) {
  const lista0 = (Array.isArray(nombres) ? nombres : [nombres]).map((x) => String(x || '').toLowerCase()).filter((x) => x && !PROTEGIDOS.test(x));
  if (!lista0.length) return [];
  const coincide = (comm, base) => lista0.some((x) => comm === x || base === x || comm === x.slice(0, 15));
  const uid = process.getuid();
  const lista = [];
  for (const pid of fs.readdirSync('/proc').filter((x) => /^\d+$/.test(x))) {
    try {
      const st = fs.statSync(`/proc/${pid}`);
      if (st.uid !== uid) continue;
      const comm = fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim().toLowerCase();
      const linea = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
      if (linea.includes('leti-musica')) continue; // la ventana de música de Leti se maneja aparte ("cerrá la música")
      const cmd = linea.split('\0')[0];
      const base = path.basename(cmd).toLowerCase();
      if (!coincide(comm, base)) continue;
      if (PROTEGIDOS.test(comm)) continue;
      const ppid = Number(/^PPid:\s+(\d+)/m.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1] || 0);
      lista.push({ pid: Number(pid), ppid, comm });
    } catch { /* el proceso terminó mientras se leía */ }
  }
  const pids = new Set(lista.map((p) => p.pid));
  return lista.filter((p) => !pids.has(p.ppid)); // solo el principal de cada árbol
}

/** Nombres de los procesos tuyos que están corriendo ahora (una sola pasada por /proc). */
function procesosCorriendo() {
  const uid = process.getuid();
  const nombres = new Set();
  for (const pid of fs.readdirSync('/proc').filter((x) => /^\d+$/.test(x))) {
    try {
      if (fs.statSync(`/proc/${pid}`).uid !== uid) continue;
      const linea = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
      if (linea.includes('leti-musica')) continue;
      nombres.add(fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim().toLowerCase());
      nombres.add(path.basename(linea.split('\0')[0]).toLowerCase());
    } catch { /* terminó */ }
  }
  return nombres;
}

/** Las apps del menú: todas, las que coinciden con un filtro, o solo las abiertas ahora. */
export function listarApps({ filtro = '', abiertas = false } = {}) {
  let lista = apps();
  if (filtro) {
    const q = sinAcentos(filtro).trim();
    const eq = EQUIVALENCIAS[q];
    lista = lista.filter((a) => [q, eq].filter(Boolean).some((x) => sinAcentos(`${a.nombre};${a.id};${a.otros || ''}`).includes(x)));
  }
  if (abiertas) {
    const corriendo = procesosCorriendo();
    lista = lista.filter((a) => nombresDeProceso(a).some((n) => corriendo.has(n) || corriendo.has(n.slice(0, 15))));
  }
  return lista.map((a) => ({ nombre: a.nombre, id: a.id.replace(/\.desktop$/, ''), ingles: a.otros?.split(';')[0] && a.otros.split(';')[0] !== a.nombre ? a.otros.split(';')[0] : '' }));
}

export async function abrirApp(pedido) {
  const app = buscarApp(pedido);
  if (!app) throw new Error(`No encontré una app que se llame "${pedido}" en el menú de la PC.`);
  const id = app.id.replace(/\.desktop$/, '');
  const hijo = spawn('gtk-launch', [id], { detached: true, stdio: 'ignore' });
  const fallo = await new Promise((ok) => { hijo.on('error', () => ok(true)); setTimeout(() => ok(false), 800); });
  if (fallo) spawn('gio', ['launch', app.archivo], { detached: true, stdio: 'ignore' }).on('error', () => null).unref();
  else hijo.unref();
  return `Abrí ${app.nombre}.`;
}

export async function cerrarApp(pedido) {
  const app = buscarApp(pedido);
  if (!app) throw new Error(`No encontré una app que se llame "${pedido}" en el menú de la PC.`);
  const bin = ejecutableDe(app);
  if (!bin || PROTEGIDOS.test(bin)) throw new Error(`${app.nombre} es parte del sistema o de Leti: no la cierro.`);
  const procs = procesosDe(nombresDeProceso(app));
  if (!procs.length) return `${app.nombre} no estaba abierta.`;
  for (const p of procs) { try { process.kill(p.pid, 'SIGTERM'); } catch { /* ya cerró */ } }
  return `Cerré ${app.nombre}${procs.length > 1 ? ` (${procs.length} ventanas)` : ''}.`;
}

// ---------- archivos ----------

const EXCLUIR_BASE = ['bapro', 'banco provincia', 'itpatagonia', 'it patagonia', 'itp '];
const EXCLUIR = () => [...EXCLUIR_BASE, ...String(process.env.LETI_ARCHIVOS_EXCLUIR || '').split(',').map((x) => sinAcentos(x).trim()).filter(Boolean)];
const SECRETOS = /(?:^|[/\\])(?:\.env(?:\..*)?|id_(?:rsa|ed25519|ecdsa|dsa)(?:\.pub)?|.*\.(?:pem|key|p12|pfx|kdbx|keystore|jks|gpg|asc)|.*(?:contrase[nñ]a|password|passwd|credencial|credential|secret|token|clave|wallet|seed|recovery).*)$/i;
const CARPETAS_SALTEAR = new Set(['node_modules', 'snap', 'venv', '.venv', '__pycache__', 'dist', 'build', '.git', 'leti-musica-extension']);

/** ¿Leti puede tocar esta ruta? Devuelve la ruta real o tira un error claro. */
export function rutaPermitida(ruta) {
  const real = path.resolve(String(ruta || ''));
  let resuelta = real;
  try { resuelta = fs.realpathSync(real); } catch { throw new Error('Ese archivo ya no está.'); }
  const rel = path.relative(HOME, resuelta);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Solo leo archivos de tu carpeta personal.');
  const partes = rel.split(path.sep);
  if (partes.some((p) => p.startsWith('.'))) throw new Error('Ese archivo está en una carpeta oculta o de configuración: no lo toco.');
  if (SECRETOS.test(resuelta)) throw new Error('Ese archivo parece tener claves o contraseñas: no lo abro ni lo leo.');
  const plano = ` ${sinAcentos(rel).replace(/[^a-z0-9]+/g, ' ')} `;
  if (EXCLUIR().some((x) => plano.includes(` ${x.replace(/[^a-z0-9]+/g, ' ').trim()} `))) throw new Error('Ese archivo es del trabajo o del banco: no lo leo.');
  return resuelta;
}

/** Busca archivos por nombre en tu carpeta personal (los más nuevos primero). */
export function buscarArchivos(texto, { max = 15, limiteEntradas = 60000 } = {}) {
  const palabras = sinAcentos(texto).replace(/[^a-z0-9ñ.]+/g, ' ').split(' ').filter((p) => p.length >= 2 && !['el', 'la', 'los', 'las', 'de', 'del', 'un', 'una', 'archivo', 'documento'].includes(p));
  if (!palabras.length) return [];
  const encontrados = [];
  let vistas = 0;
  const pila = [{ dir: HOME, prof: 0 }];
  while (pila.length && vistas < limiteEntradas) {
    const { dir, prof } = pila.pop();
    let entradas = [];
    try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entradas) {
      vistas += 1;
      if (e.name.startsWith('.') || CARPETAS_SALTEAR.has(e.name)) continue;
      const ruta = path.join(dir, e.name);
      if (e.isDirectory()) { if (prof < 7) pila.push({ dir: ruta, prof: prof + 1 }); continue; }
      if (!e.isFile()) continue;
      const nombre = sinAcentos(e.name);
      if (!palabras.every((p) => nombre.includes(p))) continue;
      try { rutaPermitida(ruta); } catch { continue; }
      try { const st = fs.statSync(ruta); encontrados.push({ ruta, nombre: e.name, carpeta: path.relative(HOME, dir) || '~', tam: st.size, fecha: st.mtime.toISOString() }); } catch { /* sin acceso */ }
    }
  }
  return encontrados.sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, max);
}

export function abrirArchivo(ruta) {
  const real = rutaPermitida(ruta);
  spawn('xdg-open', [real], { detached: true, stdio: 'ignore' }).on('error', () => null).unref();
  return `Abrí ${path.basename(real)}.`;
}

const xmlATexto = (xml, { parrafo = /<\/(?:w:p|text:p|text:h|a:p)>/g, celda = null } = {}) => {
  let t = String(xml);
  if (celda) t = t.replace(celda, '\t');
  return t.replace(parrafo, '\n').replace(/<w:tab\/>|<text:tab\/>/g, '\t').replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
};

async function unzipP(archivo, dentro) {
  const r = await correr('unzip', ['-p', archivo, dentro]);
  if (r.error && /ENOENT/.test(String(r.error.code))) throw new Error('Falta "unzip" en la PC: sudo apt install unzip');
  return r.salida;
}

/** Planilla xlsx → texto (hasta 5 hojas, filas separadas por renglón y celdas por tab). */
async function textoXlsx(archivo) {
  const compartidas = [...(await unzipP(archivo, 'xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => xmlATexto(m[1]));
  const lista = (await correr('unzip', ['-Z1', archivo])).salida.split('\n').filter((x) => /^xl\/worksheets\/sheet\d+\.xml$/.test(x)).slice(0, 5);
  const hojas = [];
  for (const h of lista) {
    const xml = await unzipP(archivo, h);
    const filas = [...xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].slice(0, 400).map((f) => [...f[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)].map((c) => {
      const v = /<v>([\s\S]*?)<\/v>/.exec(c[2])?.[1] ?? xmlATexto(/<is>([\s\S]*?)<\/is>/.exec(c[2])?.[1] || '');
      return /t="s"/.test(c[1]) ? compartidas[Number(v)] ?? '' : v;
    }).join('\t')).filter((f) => f.trim());
    if (filas.length) hojas.push(`[${path.basename(h, '.xml')}]\n${filas.join('\n')}`);
  }
  return hojas.join('\n\n');
}

/** Lee el texto de un archivo (txt, md, csv, json, pdf, docx, odt, xlsx, ods, pptx). */
export async function leerArchivo(ruta, { max = 20000 } = {}) {
  const real = rutaPermitida(ruta);
  const st = fs.statSync(real);
  if (st.size > 50e6) throw new Error('Ese archivo es muy grande para leerlo (más de 50 MB).');
  const ext = path.extname(real).toLowerCase();
  let texto = '';
  if (['.txt', '.md', '.csv', '.tsv', '.json', '.log', '.xml', '.html', '.htm', '.yml', '.yaml', '.ini', '.sql', '.js', '.py', '.mjs'].includes(ext)) {
    texto = fs.readFileSync(real, 'utf8').slice(0, max * 2);
    if (['.html', '.htm'].includes(ext)) texto = xmlATexto(texto.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ''), { parrafo: /<\/(?:p|div|li|tr|h\d)>|<br\s*\/?>/gi });
  } else if (ext === '.pdf') {
    const r = await correr('pdftotext', ['-layout', '-l', '40', real, '-']);
    if (r.error && /ENOENT/.test(String(r.error.code))) throw new Error('Falta "pdftotext" en la PC: sudo apt install poppler-utils');
    texto = r.salida;
    if (!texto.trim()) throw new Error('Ese PDF no tiene texto (parece escaneado): no lo puedo leer.');
  } else if (ext === '.docx') texto = xmlATexto(await unzipP(real, 'word/document.xml'));
  else if (['.odt', '.ods', '.odp'].includes(ext)) texto = xmlATexto(await unzipP(real, 'content.xml'), { parrafo: /<\/(?:text:p|text:h|table:table-row)>/g, celda: /<\/table:table-cell>/g });
  else if (ext === '.xlsx') texto = await textoXlsx(real);
  else if (ext === '.pptx') {
    const lista = (await correr('unzip', ['-Z1', real])).salida.split('\n').filter((x) => /^ppt\/slides\/slide\d+\.xml$/.test(x)).sort((a, b) => Number(/\d+/.exec(a)) - Number(/\d+/.exec(b))).slice(0, 60);
    const partes = [];
    for (const s of lista) partes.push(`[Diapositiva ${/\d+/.exec(s)[0]}]\n${xmlATexto(await unzipP(real, s))}`);
    texto = partes.join('\n\n');
  } else throw new Error(`No sé leer archivos ${ext || 'sin extensión'} (leo PDF, Word, Excel, LibreOffice, PowerPoint y texto).`);
  texto = texto.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
  return { nombre: path.basename(real), ruta: real, tam: st.size, texto: texto.slice(0, max), cortado: texto.length > max };
}
