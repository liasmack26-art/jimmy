// Jimmy-Quest Service Worker: App-Dateien cachen, api/ NIE. Scope = Ordner der App (/jimmy/quest/).
const CACHE = 'jimmy-quest-v1';
const BASE = new URL('./', self.location).pathname;
const SHELL = ['./', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x !== CACHE && x.startsWith('jimmy-quest')).map((x) => caches.delete(x)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (!url.pathname.startsWith(BASE) || url.pathname.includes('/api/')) return;
  // Seite: erst Netz, sonst Cache
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then((x) => x.put(BASE, c)); } return r; }).catch(() => caches.match(BASE)));
    return;
  }
  // Dateien (assets mit Hash): erst Cache, sonst Netz und merken
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => {
    if (r.ok && url.pathname.includes('/assets/')) { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); }
    return r;
  })));
});
