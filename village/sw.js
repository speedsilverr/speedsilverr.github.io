/* Life village: keeps the site's files on the device, so the app opens without a connection.
   What is kept is the lock screen, and the village and the plots page in their encrypted form (app.enc, plots.enc). The save is never cached here;
   the village keeps its own copy of that, encrypted under the password. */
const VERSION = '7426b49b0d50';
const CACHE = 'village-' + VERSION;
const SHELL = ['./', 'plots.html', 'loader.js', 'lock.css', 'app.enc', 'plots.enc', 'manifest.webmanifest', 'icons/icon-192.png'];
const VENDOR = ['https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js'];
const HOME = new URL('./', self.location).pathname;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(SHELL).then(() => Promise.all(VENDOR.map((u) => fetch(u, { mode: 'cors' }).then((r) => (r.ok ? c.put(u, r) : null)).catch(() => null)))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('village-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const own = url.origin === self.location.origin && url.pathname.startsWith(HOME);
  const lib = VENDOR.includes(req.url) || url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (!own && !lib) return;                      // GitHub's API, and anything else, goes straight to the network
  const keep = (r) => { if (r.ok || r.type === 'opaque') { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return r; };
  if (lib) {                                     // the 3D library and the fonts never change: the kept copy first
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then(keep)));
    return;
  }
  // the page's own files: the newest from the network when there is one, the kept copy otherwise
  e.respondWith(fetch(req).then(keep).catch(() => caches.match(req, { ignoreSearch: true })
    .then((hit) => hit || (req.mode === 'navigate' ? caches.match('./') : null))
    .then((hit) => hit || Response.error())));
});
