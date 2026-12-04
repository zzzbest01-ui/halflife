// Only touches caches named halflife-*: other apps on the same github.io origin share this cache storage.
// Network first (so updates show up straight away), cache as the offline fallback.
const CACHE = 'halflife-v3';
const META = 'halflife-meta';
const ASSETS = ['./', 'index.html', 'styles.css', 'app.js', 'pk.js', 'chart.js', 'store.js', 'importcsv.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('halflife-') && k !== CACHE && k !== META).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await Promise.race([
        fetch(req, { cache: 'no-cache' }), // revalidate, so a new version shows on the next open
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000)),
      ]);
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch {
      return (await cache.match(req, { ignoreSearch: true }))
        || (req.mode === 'navigate' ? cache.match('index.html') : Response.error());
    }
  })());
});

// Background shot-day check (Chrome, installed app, notifications allowed).
async function checkDue() {
  const c = await caches.open(META);
  const url = new URL('__due', self.registration.scope).href;
  const r = await c.match(url);
  if (!r) return;
  const info = await r.json();
  if (!info.due || Date.now() < info.due || info.notified === info.due) return;
  await self.registration.showNotification('Shot day', {
    body: info.label || 'Your next shot is due.',
    tag: 'dose-due',
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
  });
  info.notified = info.due;
  await c.put(url, new Response(JSON.stringify(info), { headers: { 'content-type': 'application/json' } }));
}

self.addEventListener('periodicsync', (e) => {
  if (e.tag === 'dose-check') e.waitUntil(checkDue());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window' });
    if (all.length) return all[0].focus();
    return self.clients.openWindow('./');
  })());
});
