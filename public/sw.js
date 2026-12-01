// Service worker de LeadFlow: hace la aplicación instalable y muestra una pantalla propia sin conexión.
// No guarda datos ni páginas del sistema (todo viene siempre del servidor), así nunca se ve una versión vieja.
const CACHE = 'leadflow-offline-1';
const OFFLINE = ['/offline.html', '/css/base.css', '/css/marca.css', '/img/revoluxia-logo.png', '/img/revoluxia-logo-claro.png', '/fuentes/instrument-sans.woff2', '/fuentes/bricolage-grotesque.woff2'];

self.addEventListener('install', (ev) => {
  ev.waitUntil(caches.open(CACHE).then((c) => c.addAll(OFFLINE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (ev) => {
  const r = ev.request;
  if (r.method !== 'GET') return;
  if (r.mode === 'navigate') {
    ev.respondWith(fetch(r).catch(() => caches.match('/offline.html')));
    return;
  }
  // Recursos de la pantalla sin conexión: si no hay red, salen de la copia.
  const url = new URL(r.url);
  if (url.origin === location.origin && OFFLINE.includes(url.pathname)) {
    ev.respondWith(fetch(r).catch(() => caches.match(url.pathname)));
  }
});
