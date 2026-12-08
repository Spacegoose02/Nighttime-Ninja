// Service worker: makes the app installable and keeps it usable with no signal.
// - The app itself (HTML, scripts, styles) is saved on the device at install and refreshed in the background.
// - The API answers the shopping list, pantry, recipes and meal plan need are kept as a fallback for when the network is gone,
//   so a recipe opened before can be cooked from in a kitchen with no Wi-Fi.
// - Photos (recipe pictures, pantry photos) are kept once seen; their names never change, so the saved copy is always right.
// Everything else always goes to the server.
const SHELL = 'nn-shell-v1';
const API = 'nn-api';
const IMAGES = 'nn-img';

// Signing out deletes the API answers and photos (see web/src/offline.ts).
const OFFLINE_API = [
  /^\/api\/me$/,
  /^\/api\/homes\/[^/]+$/,
  /^\/api\/homes\/[^/]+\/shopping$/,
  /^\/api\/homes\/[^/]+\/shopping\/suggestions$/,
  /^\/api\/homes\/[^/]+\/shopping\/lists$/,
  /^\/api\/homes\/[^/]+\/items$/,
  /^\/api\/homes\/[^/]+\/recipes$/,
  /^\/api\/homes\/[^/]+\/recipes\/[^/]+$/,
  /^\/api\/homes\/[^/]+\/mealplan$/,
  /^\/api\/homes\/[^/]+\/ha\/summary$/,
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    await cache.add('/');
    // Every page of the app, including the ones that load on demand (the build writes this list).
    // Best effort: a failure here must not stop the update from installing.
    try {
      const res = await fetch('/precache.json', { cache: 'no-store' });
      if (res.ok) {
        const files = await res.json();
        const have = new Set((await cache.keys()).map((k) => new URL(k.url).pathname));
        await cache.addAll(files.filter((f) => !have.has(f)));
      }
    } catch { /* offline or an older server: pages are still saved as they're opened */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== SHELL && key !== API && key !== IMAGES) await caches.delete(key);
    await self.clients.claim();
  })());
});

async function networkFirst(request, cacheName, fallbackUrl) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(request);
    if (res.ok) await cache.put(fallbackUrl ?? request, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(fallbackUrl ?? request);
    if (hit) return hit;
    throw err;
  }
}

// Each release brings new script and style files; keep the newest ones and let old releases fall away.
async function trim(cache, max = 120) {
  const keys = (await cache.keys()).filter((k) => new URL(k.url).pathname !== '/');
  for (const key of keys.slice(0, Math.max(0, keys.length - max))) await cache.delete(key);
}

// Uploaded photos get a new random name whenever they change, so a saved copy never goes stale.
async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && res.type === 'basic') void cache.put(request, res.clone()).then(() => trim(cache, 300));
  return res;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(request);
  const fresh = fetch(request).then((res) => {
    if (res.ok) void cache.put(request, res.clone()).then(() => trim(cache));
    return res;
  });
  if (hit) {
    fresh.catch(() => {});
    return hit;
  }
  return fresh;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/api/')) {
    if (OFFLINE_API.some((re) => re.test(url.pathname))) event.respondWith(networkFirst(req, API));
    return;
  }
  if (url.pathname.startsWith('/uploads/')) {
    event.respondWith(cacheFirst(req, IMAGES));
    return;
  }
  // Pages: always the newest from the server, or the saved copy of the app when offline.
  if (req.mode === 'navigate') {
    event.respondWith(networkFirst(req, SHELL, '/'));
    return;
  }
  event.respondWith(staleWhileRevalidate(req));
});

// Reminders sent by the server (server/src/push.ts): show them, and open the right screen when tapped.
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data && event.data.text() }; }
  event.waitUntil(self.registration.showNotification(data.title || 'Nighttime Ninja', {
    body: data.body || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    data: { url: data.url || '/' },
    tag: data.url || 'nn',
    // A newer one replaces the last with the same tag; still buzz, or a second batch of list news would go unnoticed.
    renotify: true,
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil((async () => {
    for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
      if (new URL(c.url).origin === self.location.origin && 'focus' in c) {
        await c.focus();
        if ('navigate' in c) await c.navigate(url);
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
