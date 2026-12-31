// Navegador de Leti: abre webs PÚBLICAS en una ventana propia (perfil aparte, sin tus cuentas), hace clics,
// escribe en buscadores, refresca, pasa de página y junta datos (y los guarda en un Excel).
//
// Cómo lo controla: el protocolo de depuración de Chromium por un "pipe" privado (--remote-debugging-pipe):
// no abre ningún puerto. Lo usa leti-escritorio.mjs, dentro de tu sesión (la ventana la ves en tu escritorio).
//
// Reglas (las verifica este archivo):
// - Solo http/https públicos. Nada de bancos, pagos, AFIP/ARCA, ni sitios del trabajo (BAPRO, IT Patagonia).
// - Nunca escribe en campos de contraseña ni inicia sesión.
// - Nunca hace clic en comprar, pagar, enviar, publicar, postularse, borrar, suscribirse o crear cuenta:
//   eso lo hacés vos.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';

const HOME = os.homedir();
const PERFIL = path.join(HOME, '.config', 'leti-navegador');
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
const sinAcentos = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// ---------- reglas ----------
const BLOQUEADOS = /(?:^|\.)(?:[\w-]*banco[\w-]*|[\w-]*bank[\w-]*|homebanking|mercadopago|paypal|afip|arca|santander|galicia|bbva|macro|icbc|hsbc|brubank|uala|naranjax|bna|bapro|provincianet|itpatagonia|binance|lemon|belo|ripio|western-?union|payoneer|stripe|modo)\.[a-z.]+$/i;
export const CLIC_PROHIBIDO = /\b(?:compr(?:ar|a\s+ahora|alo)|pag(?:ar|o)|confirmar\s+(?:compra|pago|pedido)|finalizar\s+compra|agregar\s+al\s+carrito|enviar|publicar|postular(?:me|se)?|aplicar\s+(?:ahora|al\s+empleo|a\s+esta)|apply|eliminar|borrar|suscrib|registr(?:ar|arme|ate)|crear\s+cuenta|iniciar\s+sesi[oó]n|ingres(?:ar|á)\s+(?:a\s+tu\s+cuenta|con)|log\s*in|sign\s*(?:in|up)|donar|contratar|reservar)\b/i;

export function urlPermitida(texto) {
  let u;
  try { u = new URL(/^https?:\/\//i.test(texto) ? texto : `https://${texto}`); } catch { throw new Error(`"${texto}" no es una dirección web válida.`); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Solo abro páginas web (http/https).');
  const host = u.hostname.toLowerCase();
  if (process.env.LETI_NAV_PRUEBA === '1' && /^127\.0\.0\.1$/.test(host)) return u.href; // solo en las pruebas automáticas
  if (/^(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.|\[)/.test(host) || !host.includes('.')) throw new Error('Solo abro páginas públicas de internet, no direcciones de tu red.');
  if (BLOQUEADOS.test(host)) throw new Error(`${host} es un sitio de bancos, pagos o del trabajo: ahí no navego.`);
  return u.href;
}

// ---------- conexión con el navegador (pipe) ----------
let estado = null; // { proc, w, pend, id, sesion }

function cdp(method, params = {}, conSesion = true) {
  const e = estado;
  if (!e) return Promise.reject(new Error('El navegador de Leti no está abierto.'));
  const id = ++e.id;
  return new Promise((ok, mal) => {
    const t = setTimeout(() => { e.pend.delete(id); mal(new Error(`El navegador no respondió (${method}).`)); }, 30e3);
    e.pend.set(id, { ok, mal, t });
    e.w.write(`${JSON.stringify({ id, method, params, ...(conSesion && e.sesion ? { sessionId: e.sesion } : {}) })}\0`);
  });
}

export async function asegurar(bin) {
  if (estado && estado.proc.exitCode === null && !estado.proc.killed) return;
  if (!bin) throw new Error('Para navegar necesito un navegador de la familia Chromium (Chrome, Helium, Brave…).');
  fs.mkdirSync(PERFIL, { recursive: true });
  const proc = spawn(bin, [`--user-data-dir=${PERFIL}`, '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-background-networking', '--disable-component-update',
    '--password-store=basic', '--window-size=1280,900', '--lang=es-AR',
    ...(process.env.LETI_NAV_HEADLESS === '1' ? ['--headless=new'] : []), ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const e = { proc, w: proc.stdio[3], pend: new Map(), id: 0, sesion: null };
  let buf = '';
  proc.stdio[4].setEncoding('utf8');
  proc.stdio[4].on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\0')) >= 0) {
      const crudo = buf.slice(0, i); buf = buf.slice(i + 1);
      let m; try { m = JSON.parse(crudo); } catch { continue; }
      if (m.id && e.pend.has(m.id)) { const p = e.pend.get(m.id); e.pend.delete(m.id); clearTimeout(p.t); if (m.error) p.mal(new Error(m.error.message)); else p.ok(m.result); }
      if (m.method === 'Target.detachedFromTarget' && m.params?.sessionId === e.sesion) e.sesion = null;
    }
  });
  proc.on('exit', () => { for (const p of e.pend.values()) { clearTimeout(p.t); p.mal(new Error('Se cerró el navegador de Leti.')); } if (estado === e) estado = null; });
  proc.on('error', () => { if (estado === e) estado = null; });
  estado = e;
  await esperar(1500);
  await pestaña();
}

/** Se engancha a la pestaña (o abre una). */
async function pestaña() {
  if (estado.sesion) return;
  const { targetInfos } = await cdp('Target.getTargets', {}, false);
  let objetivo = targetInfos.find((t) => t.type === 'page');
  if (!objetivo) objetivo = { targetId: (await cdp('Target.createTarget', { url: 'about:blank' }, false)).targetId };
  const { sessionId } = await cdp('Target.attachToTarget', { targetId: objetivo.targetId, flatten: true }, false);
  estado.sesion = sessionId;
  await cdp('Page.enable');
  await cdp('Runtime.enable');
}

export async function cerrar() {
  if (!estado) return 'El navegador de Leti no estaba abierto.';
  const { proc } = estado;
  const termino = new Promise((ok) => { if (proc.exitCode !== null) ok(); else proc.once('exit', ok); setTimeout(ok, 5000); });
  try { await cdp('Browser.close', {}, false); } catch { proc.kill('SIGTERM'); }
  await termino;
  estado = null;
  return 'Cerré el navegador de Leti.';
}

async function evaluar(expresion) {
  await pestaña();
  const r = await cdp('Runtime.evaluate', { expression: expresion, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] || 'Error en la página');
  return r.result?.value;
}

async function esperarCarga(maximo = 15e3) {
  const fin = Date.now() + maximo;
  await esperar(700);
  while (Date.now() < fin) {
    const listo = await evaluar('document.readyState').catch(() => 'loading');
    if (listo === 'complete') break;
    await esperar(400);
  }
  await esperar(900); // las páginas modernas terminan de dibujar después
}

// ---------- lo que se ve en la página ----------
const FOTO = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none' && r.bottom > 0 && r.top < innerHeight * 3; };
  document.querySelectorAll('[data-leti-n]').forEach((el) => el.removeAttribute('data-leti-n'));
  const lista = [];
  for (const el of document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=link], [role=tab], [role=searchbox]')) {
    if (lista.length >= 80 || !vis(el)) continue;
    const texto = (el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt') || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
    if (!texto && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') continue;
    const n = lista.length + 1;
    el.setAttribute('data-leti-n', String(n));
    lista.push({ n, tipo: el.tagName === 'A' ? 'link' : el.tagName === 'INPUT' ? 'campo' + (el.type && el.type !== 'text' ? ':' + el.type : '') : el.tagName === 'TEXTAREA' ? 'campo' : el.tagName === 'SELECT' ? 'lista' : 'botón', texto });
  }
  return { url: location.href, titulo: document.title.slice(0, 150), texto: (document.body?.innerText || '').replace(/\\n{2,}/g, '\\n').slice(0, 2500), elementos: lista };
})()`;

export async function foto() { return evaluar(FOTO); }

/** El elemento [n] de la última foto, o el que mejor coincide con un texto ("Siguiente", "Buscar"). */
async function elegir({ n, texto } = {}) {
  if (n) return Number(n);
  const q = sinAcentos(texto).trim();
  const f = await foto();
  const cands = f.elementos.map((e) => ({ e, t: sinAcentos(e.texto) })).filter((x) => x.t && (x.t === q || x.t.includes(q)));
  cands.sort((a, b) => (a.t === q ? -1 : 0) - (b.t === q ? -1 : 0) || a.t.length - b.t.length);
  if (!cands.length) throw new Error(`No encontré en la página nada que diga "${texto}".`);
  return cands[0].e.n;
}

async function centroDe(n) {
  return evaluar(`(() => { const el = document.querySelector('[data-leti-n="${Number(n)}"]'); if (!el) return null; el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, texto: (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().slice(0, 80), tipo: el.type || '' }; })()`);
}

export async function clic(objetivo) {
  const n = await elegir(objetivo);
  await esperar(300);
  const c = await centroDe(n);
  if (!c) throw new Error('Ese elemento ya no está en la página (cambió). Pedime de nuevo.');
  if (CLIC_PROHIBIDO.test(c.texto)) throw new Error(`"${c.texto}" es un botón de comprar, enviar, postularse, registrarse o similar: ese clic lo hacés vos.`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x: c.x, y: c.y, button: 'left', clickCount: 1 });
  await esperarCarga(10e3);
  return `Hice clic en "${c.texto || `[${n}]`}".`;
}

async function enter() {
  for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
}

export async function escribir(objetivo, texto, { conEnter = false } = {}) {
  const n = await elegir(objetivo);
  const ok = await evaluar(`(() => { const el = document.querySelector('[data-leti-n="${Number(n)}"]'); if (!el) return 'no';
    if (el.type === 'password' || /pass|contrase|clave|pin|cvv|tarjeta|card/i.test((el.name || '') + (el.id || '') + (el.autocomplete || ''))) return 'clave';
    el.scrollIntoView({ block: 'center' }); el.focus(); if (el.select) el.select(); return 'ok'; })()`);
  if (ok === 'clave') throw new Error('Ese campo es de contraseña o de tarjeta: ahí no escribo.');
  if (ok !== 'ok') throw new Error('Ese campo ya no está en la página.');
  await cdp('Input.insertText', { text: String(texto).slice(0, 300) });
  if (conEnter) { await enter(); await esperarCarga(); }
  return `Escribí "${texto}"${conEnter ? ' y busqué' : ''}.`;
}

/** Escribe en el buscador de la página (lo encuentra solo) y aprieta Enter. */
export async function buscar(texto) {
  await foto();
  const n = await evaluar(`(() => {
    const sel = ['input[type=search]', 'input[name=q]', 'input[name=as_word]', 'input[role=combobox]', 'input[name*=search i]', 'input[name*=query i]', 'input[id*=search i]', 'input[placeholder*=busc i]', 'input[aria-label*=busc i]', 'input[placeholder*=search i]', 'input[aria-label*=search i]', 'input[id*=what i]', 'input[type=text]'];
    for (const s of sel) { const el = [...document.querySelectorAll(s)].find((x) => x.getAttribute('data-leti-n')); if (el) return Number(el.getAttribute('data-leti-n')); }
    return 0; })()`);
  if (!n) throw new Error('No encontré un buscador en esta página.');
  return escribir({ n }, texto, { conEnter: true });
}

export async function abrir(url) {
  const destino = urlPermitida(url);
  await pestaña();
  await cdp('Page.navigate', { url: destino });
  await esperarCarga();
  const f = await evaluar('({ url: location.href, titulo: document.title })');
  urlPermitida(f.url); // por si redirigió a un sitio bloqueado
  return `Abrí ${f.titulo || f.url}.`;
}

export async function refrescar() { await cdp('Page.reload', {}); await esperarCarga(); return 'Refresqué la página.'; }
export async function volver() { await evaluar('history.back()'); await esperarCarga(); return 'Volví a la página anterior.'; }
export async function bajar() { await evaluar('window.scrollBy(0, innerHeight * 0.9)'); await esperar(800); return 'Bajé en la página.'; }

/** Pasa a la página siguiente de resultados (link "Siguiente", rel=next, ›). */
export async function siguiente() {
  const ok = await evaluar(`(() => {
    const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const c = [...document.querySelectorAll('a[rel=next], a[aria-label*=iguiente], a[aria-label*=ext], a[title*=iguiente], button[aria-label*=iguiente], a, button')]
      .find((el) => vis(el) && (el.rel === 'next' || /^(siguiente|next|›|»|>)$/i.test((el.innerText || el.getAttribute('aria-label') || '').trim()) || /siguiente|next page/i.test(el.getAttribute('aria-label') || el.title || '')));
    if (!c) return false; c.scrollIntoView({ block: 'center' }); c.click(); return true; })()`);
  if (!ok) throw new Error('No encontré "Siguiente": esta es la última página de resultados.');
  await esperarCarga();
  return 'Pasé a la página siguiente.';
}

// ---------- juntar datos (resultados de búsqueda: productos, avisos de trabajo…) ----------
const EXTRAER = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 40 && r.height > 20; };
  const limpio = (t) => String(t || '').replace(/\\s+/g, ' ').trim();
  const precioRe = /(?:US\\$|U\\$S|USD|ARS|\\$)\\s?\\d{1,3}(?:[.\\s]\\d{3})+(?:,\\d{1,2})?|(?:US\\$|U\\$S|USD|ARS|\\$)\\s?\\d+(?:,\\d{1,2})?/;
  // Grupos de hermanos parecidos (misma etiqueta y clases) que tienen un link: las "tarjetas" de resultados
  let mejor = null;
  for (const padre of document.querySelectorAll('ul, ol, div, section, main, tbody')) {
    const hijos = [...padre.children].filter(vis);
    if (hijos.length < 3) continue;
    const grupos = new Map();
    for (const h of hijos) { const k = h.tagName + '.' + [...h.classList].filter((c) => !/\\d{3,}|active|selected|first|last/.test(c)).sort().join('.'); if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(h); }
    for (const g of grupos.values()) {
      if (g.length < 3) continue;
      const conLink = g.filter((h) => h.querySelector('a[href]') || h.matches('a[href]'));
      const largos = conLink.map((h) => limpio(h.innerText).length);
      const prom = largos.reduce((a, b) => a + b, 0) / (largos.length || 1);
      if (conLink.length / g.length < 0.6 || prom < 20 || prom > 2500) continue;
      const conPrecio = conLink.filter((h) => precioRe.test(limpio(h.innerText))).length;
      const puntos = conLink.length * Math.min(prom, 400) * (1 + conPrecio / conLink.length);
      if (!mejor || puntos > mejor.puntos) mejor = { puntos, items: conLink };
    }
  }
  if (!mejor) return { url: location.href, titulo: document.title, filas: [] };
  // El precio tachado (anterior) va aparte: el "Precio" es el actual
  const TACHADO = 's, del, strike, [class*=previous i], [class*=original i], [class*=tachad i], [class*=old-price i], [class*=price-before i], [class*=strike i], [class*=crossed i], [class*=list-price i], [aria-label*=anterior i], [aria-label*=Antes i]';
  const filas = mejor.items.map((h) => {
    const texto = limpio(h.innerText);
    const enc = h.querySelector('h1, h2, h3, h4, [class*=title i], [class*=titulo i]');
    const link = h.matches('a[href]') ? h : h.querySelector('a[href]');
    const titulo = limpio(enc?.innerText || link?.innerText || texto.split(' · ')[0]).slice(0, 200);
    const anteriores = [...h.querySelectorAll(TACHADO)].map((x) => (limpio(x.innerText).match(precioRe) || [''])[0]).filter(Boolean);
    const copia = h.cloneNode(true);
    copia.querySelectorAll(TACHADO).forEach((x) => x.remove());
    // Las cuotas ("12 cuotas de $ 91.749") no son el precio
    const sinCuotas = limpio(copia.innerText || copia.textContent).replace(/\\d+\\s*cuotas?\\s+(?:sin\\s+inter[eé]s\\s+)?de\\s+(?:US\\$|U\\$S|USD|ARS|\\$)\\s?[\\d.,]+/gi, ' ');
    const precio = (sinCuotas.match(precioRe) || [''])[0];
    const descuento = (texto.match(/(\\d{1,2})\\s*%\\s*(?:OFF|de\\s+descuento|dto)/i) || [])[1] || '';
    const quitar = (t, x) => (x ? t.split(x).join(' ') : t);
    const detalle = limpio(quitar(quitar(quitar(texto, titulo), precio), anteriores[0]).replace(/\\d{1,2}\\s*%\\s*OFF/gi, ' ')).slice(0, 300);
    return { titulo, precio, anterior: anteriores[0] || '', descuento: descuento ? descuento + '%' : '', link: link?.href || '', detalle };
  }).filter((f) => f.titulo);
  return { url: location.href, titulo: document.title, filas };
})()`;

export async function extraer() { await esperar(500); return evaluar(EXTRAER); }

// ---------- Excel (.xlsx sin dependencias) ----------
const TABLA_CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xFFFFFFFF; for (const b of buf) c = TABLA_CRC[(c ^ b) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

function zip(archivos) {
  const locales = []; const centrales = []; let pos = 0;
  // Fecha y hora válidas en formato DOS (con 0 las versiones nuevas de LibreOffice dicen que el archivo está dañado)
  const d = new Date();
  const hora = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const fecha = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const [nombre, contenido] of Object.entries(archivos)) {
    const datos = Buffer.from(contenido, 'utf8');
    const comprimido = zlib.deflateRawSync(datos);
    const n = Buffer.from(nombre, 'utf8');
    const crc = crc32(datos);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt16LE(hora, 10); local.writeUInt16LE(fecha, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(comprimido.length, 18); local.writeUInt32LE(datos.length, 22); local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(0x0314, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(8, 10);
    central.writeUInt16LE(hora, 12); central.writeUInt16LE(fecha, 14); central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(comprimido.length, 20); central.writeUInt32LE(datos.length, 24); central.writeUInt16LE(n.length, 28); central.writeUInt32LE(pos, 42);
    locales.push(local, n, comprimido); centrales.push(central, n);
    pos += 30 + n.length + comprimido.length;
  }
  const dir = Buffer.concat(centrales);
  const fin = Buffer.alloc(22); fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(Object.keys(archivos).length, 8); fin.writeUInt16LE(Object.keys(archivos).length, 10);
  fin.writeUInt32LE(dir.length, 12); fin.writeUInt32LE(pos, 16);
  return Buffer.concat([...locales, dir, fin]);
}

const xml = (t) => String(t ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const columna = (i) => { let s = ''; for (i += 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
/** "$ 1.234.567,50" → 1234567.5 */
export const numeroDePrecio = (p) => { const m = String(p || '').replace(/[^\d.,]/g, ''); if (!m) return null; const n = Number(m.replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };

/** Escribe un .xlsx con encabezados en negrita y columnas con ancho. Devuelve la ruta. */
export function guardarExcel(nombre, encabezados, filas) {
  const base = [path.join(HOME, 'Documentos'), path.join(HOME, 'Documents'), HOME].find((d) => fs.existsSync(d));
  const carpeta = path.join(base, 'Leti');
  fs.mkdirSync(carpeta, { recursive: true });
  const ahora = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 16).replace('T', ' ').replace(':', '.');
  const limpio = String(nombre || 'datos').replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'datos';
  const ruta = path.join(carpeta, `${limpio} ${ahora}.xlsx`);
  const celda = (v, i, r, estilo = 0) => (typeof v === 'number' && Number.isFinite(v) ? `<c r="${columna(i)}${r}"${estilo ? ` s="${estilo}"` : ''}><v>${v}</v></c>` : `<c r="${columna(i)}${r}" t="inlineStr"${estilo ? ` s="${estilo}"` : ''}><is><t xml:space="preserve">${xml(v)}</t></is></c>`);
  const anchos = encabezados.map((h, i) => Math.min(60, Math.max(10, h.length + 2, ...filas.slice(0, 200).map((f) => String(f[i] ?? '').length * 0.9))));
  const hoja = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${anchos.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w.toFixed(1)}" customWidth="1"/>`).join('')}</cols><sheetData><row r="1">${encabezados.map((h, i) => celda(h, i, 1, 1)).join('')}</row>${filas.map((f, j) => `<row r="${j + 2}">${f.map((v, i) => celda(v ?? '', i, j + 2)).join('')}</row>`).join('')}</sheetData><autoFilter ref="A1:${columna(encabezados.length - 1)}${filas.length + 1}"/></worksheet>`;
  const archivos = {
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Datos" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Datos!$A$1:$' + columna(encabezados.length - 1) + '$' + (filas.length + 1) + '</definedName></definedNames></workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    'xl/styles.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf fontId="0"/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': hoja,
  };
  fs.writeFileSync(ruta, zip(archivos));
  return ruta;
}

/** Ejecuta un paso. Devuelve { texto, foto?, datos?, archivo? } */
export async function paso(bin, p = {}) {
  if (p.accion === 'cerrar') return { texto: await cerrar() };
  if (p.accion === 'excel') {
    const ruta = guardarExcel(p.nombre, p.encabezados || [], p.filas || []);
    return { texto: `Guardé el Excel en ${ruta}.`, archivo: ruta };
  }
  await asegurar(bin);
  let texto = '';
  switch (p.accion) {
    case 'abrir': texto = await abrir(p.url); break;
    case 'buscar': texto = await buscar(p.texto); break;
    case 'clic': texto = await clic({ n: p.n, texto: p.texto }); break;
    case 'escribir': texto = await escribir({ n: p.n, texto: p.campo }, p.texto, { conEnter: Boolean(p.enter) }); break;
    case 'enter': await enter(); await esperarCarga(); texto = 'Apreté Enter.'; break;
    case 'refrescar': texto = await refrescar(); break;
    case 'volver': texto = await volver(); break;
    case 'bajar': texto = await bajar(); break;
    case 'siguiente': texto = await siguiente(); break;
    case 'esperar': await esperar(Math.min(30, Number(p.segundos) || 3) * 1000); texto = 'Esperé.'; break;
    case 'extraer': { const d = await extraer(); return { texto: `Encontré ${d.filas.length} resultados.`, datos: d }; }
    case 'foto': break;
    default: throw new Error(`Paso de navegación desconocido: ${p.accion}`);
  }
  return { texto, foto: p.conFoto ? await foto() : null };
}
