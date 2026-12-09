/* Service worker: la app abre rápido y las fotos quedan en caché */
const VERSION = 'as26-v1';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'config.js', 'manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // la API de Google nunca se cachea

  const esFoto = url.pathname.includes('/fotos/') && !url.pathname.endsWith('.json');
  if (esFoto) {
    // fotos: primero caché, y se actualiza por detrás
    e.respondWith(
      caches.open(VERSION).then(async (c) => {
        const hit = await c.match(req);
        const red = fetch(req)
          .then((r) => {
            if (r.ok) c.put(req, r.clone());
            return r;
          })
          .catch(() => hit);
        return hit || red;
      })
    );
    return;
  }

  // resto: primero red (así los cambios llegan siempre), caché si no hay internet
  e.respondWith(
    fetch(req)
      .then((r) => {
        if (r.ok) {
          const copia = r.clone();
          caches.open(VERSION).then((c) => c.put(req, copia));
        }
        return r;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match('index.html')))
  );
});
