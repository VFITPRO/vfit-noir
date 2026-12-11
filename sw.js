const prefix = 'vfit-noir-' + self.registration.scope + '-';
const cacheName = prefix + '4';
const appFiles = [
  './', './index.html', './style.css?v=4', './app.mjs?v=3', './model.mjs', './catalog.mjs',
  './i18n.mjs?v=3', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png',
  './assets/noir-portada.webp',
];
const assetUrls = new Set(appFiles.map(file => new URL(file, self.registration.scope).href));
const pagePaths = new Set(['./', './index', './index.html'].map(file =>
  new URL(file, self.registration.scope).pathname));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName)
    .then(cache => cache.addAll(appFiles.map(file => new Request(
      new URL(file, self.registration.scope), { cache: 'reload' }
    ))))
    // Activate after every asset is ready. Open workouts are never reloaded.
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith(prefix) && key !== cacheName)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  if (request.mode === 'navigate' && pagePaths.has(new URL(request.url).pathname)) {
    event.respondWith(caches.open(cacheName).then(cache =>
      cache.match('./index.html').then(cached => cached || fetch(request))));
    return;
  }
  if (assetUrls.has(request.url)) {
    event.respondWith(caches.open(cacheName).then(cache =>
      cache.match(request).then(cached => cached || fetch(request))));
  }
});
