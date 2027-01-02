// Lets the page open without internet. Online, the current version from the server always wins.
const SHELL = 'wolf-trail-shell', FILES = ['./', 'index.html', 'app.css', 'maplibre-gl.css', 'config.js', 'bridge.js', 'maplibre-gl.js', 'geo.js', 'terrain.js', 'importer.js', 'mapstyle.js', 'layers.js', 'app.js', 'icon.png', 'manifest.webmanifest'];
addEventListener('install', e => { skipWaiting(); e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES))); });
addEventListener('activate', e => e.waitUntil(clients.claim()));
addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return; // map services are left to the browser
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(SHELL).then(c => c.put(e.request, copy))); }
    return r;
  }).catch(async () => await caches.match(e.request, { ignoreSearch: true }) || Response.error()));
});
