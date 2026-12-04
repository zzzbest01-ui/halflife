// Only touches caches named halflife-*: other apps on the same github.io origin share this cache storage.
//
// The app opens from the saved copy straight away, so a weak signal never holds it
// up. Each time it opens, the files are checked against the server in the
// background; if any changed, the whole set is swapped in one go and the open app
// is told a new version is ready (it shows on Reload or on the next open).
// On a development machine the network is used first, so edits show at once.
const CACHE = 'halflife-v4';
const META = 'halflife-meta';
const ASSETS = ['./', 'index.html', 'styles.css', 'app.js', 'pk.js', 'chart.js', 'store.js', 'importcsv.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png'];
const DEV = ['localhost', '127.0.0.1', '[::1]'].includes(self.location.hostname) && !self.location.search.includes('swr');
const assetUrls = new Set(ASSETS.map((a) => new URL(a, self.registration.scope).href));

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(ASSETS.map((a) => new Request(a, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('halflife-') && k !== CACHE && k !== META).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const withTimeout = (promise, ms) => Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
// What a response looked like, to tell whether the server has a newer file.
const stamp = (r) => r && (r.headers.get('etag') || `${r.headers.get('last-modified')}|${r.headers.get('content-length')}`);

// Fetch every app file fresh. If any differ from the saved copy and all of them
// arrived, replace the saved set together, so the app never runs a mix of versions.
let refreshing = null;
function refresh() {
  refreshing = refreshing || (async () => {
    try {
      const cache = await caches.open(CACHE);
      const fresh = await Promise.all(ASSETS.map((a) => withTimeout(fetch(a, { cache: 'no-cache' }), 20000)));
      if (fresh.some((r) => !r.ok)) return;
      const old = await Promise.all(ASSETS.map((a) => cache.match(a)));
      if (!fresh.some((r, i) => stamp(r) !== stamp(old[i]))) return;
      await Promise.all(ASSETS.map((a, i) => cache.put(a, fresh[i])));
      for (const client of await self.clients.matchAll({ type: 'window' })) client.postMessage({ type: 'updated' });
    } catch { /* offline: keep what we have */ } finally { refreshing = null; }
  })();
  return refreshing;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const isAsset = assetUrls.has(url.origin + url.pathname);
  if (DEV) {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const res = await withTimeout(fetch(req, { cache: 'no-cache' }), 4000);
        if (res.ok && isAsset) cache.put(url.origin + url.pathname, res.clone());
        return res;
      } catch {
        return (await cache.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? cache.match('index.html') : Response.error());
      }
    })());
    return;
  }
  if (!isAsset && req.mode !== 'navigate') return;   // anything that isn't part of the app goes to the network as usual
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = (await cache.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? await cache.match('index.html') : null);
    return hit || fetch(req);
  })());
  if (req.mode === 'navigate') e.waitUntil(refresh());
});

// Background shot-day check (Chrome, installed app, notifications allowed).
// Speaks up from 7 in the morning on shot day, or as soon after as Chrome runs it.
async function checkDue() {
  const c = await caches.open(META);
  const url = new URL('__due', self.registration.scope).href;
  const r = await c.match(url);
  if (!r) return;
  const info = await r.json();
  if (!info.due || info.notified === info.due) return;
  const now = Date.now();
  const morning = new Date(info.due);
  morning.setHours(7, 0, 0, 0);
  if (now < Math.min(info.due, morning.getTime())) return;
  const body = info.dose
    ? (now < info.due ? `${info.dose} today at ${info.at}` : `${info.dose} is due`)
    : (info.label || 'Your next shot is due.');
  await self.registration.showNotification('Shot day', { body, tag: 'dose-due', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' });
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
