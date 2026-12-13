// Service worker: keeps the app working offline.
// Bump VERSION whenever you change app files so phones pick up the new version.
const VERSION = 'v12';
const CACHE = 'shmira-' + VERSION;
const FILES = [
  './', './index.html', './styles.css', './app.js', './solver.js', './cloud.js', './config.js', './manifest.json',
  './lib/firebase-app.js', './lib/firebase-auth.js', './lib/firebase-firestore.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // Google requests go straight to the network
  // Network first (so updates arrive), fall back to cache when offline
  // always ask the server for the latest copy (skip the browser's short-term cache)
  const fresh = e.request.mode === 'navigate' ? fetch(e.request.url, { cache: 'no-cache' }) : fetch(e.request, { cache: 'no-cache' });
  e.respondWith(
    fresh.then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
  );
});
