/* EduClev Go - Service Worker
   Strategi:
   - Navigasi halaman: network-first, fallback ke cache (app shell) saat offline.
   - Aset lokal (ikon, manifest): stale-while-revalidate.
   - Permintaan lintas domain (peta, rute OSRM, font): diteruskan apa adanya, tidak di-cache.
*/
const CACHE = 'educlev-go-v4';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './qris.jpg',
  './vendor/leaflet.min.js',
  './vendor/leaflet.min.css',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Lintas domain (Leaflet tiles, OSRM, Google Fonts, GAS) -> jangan di-cache
  if (url.origin !== self.location.origin) return;

  // Navigasi halaman: coba jaringan dulu, kalau gagal pakai shell
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./index.html', copy));
          return res;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Aset lokal lain: stale-while-revalidate
  event.respondWith(
    caches.match(req).then((cached) => {
      const fresh = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || fresh;
    })
  );
});
