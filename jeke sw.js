const CACHE_VERSION = 'jeke-pwa-v2';
const APP_SHELL = ['./', './index.html', './manifest.json'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => Promise.allSettled(APP_SHELL.map((url) => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      if (self.registration.navigationPreload) {
        try { await self.registration.navigationPreload.enable(); } catch {}
      }
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('jeke-pwa-') && key !== CACHE_VERSION)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

const isCacheableResponse = (res) => {
  return Boolean(res && res.ok && res.type === 'basic');
};

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never intercept or cache cross-origin traffic (iframes, Supabase, proxy worker, CDNs)
  if (url.origin !== self.location.origin) return;

  // Never cache the admin console
  if (/\/admin(\.html)?$/i.test(url.pathname)) return;

  // Network-first for HTML navigations so updates ship immediately, with shell fallback offline
  if (request.mode === 'navigate' || /\/(index\.html)?$/i.test(url.pathname)) {
    event.respondWith(
      (async () => {
        try {
          const preload = event.preloadResponse ? await event.preloadResponse : null;
          const response = preload || (await fetch(request));
          if (isCacheableResponse(response)) {
            const cache = await caches.open(CACHE_VERSION);
            cache.put('./index.html', response.clone()).catch(() => {});
          }
          return response;
        } catch {
          const cached = (await caches.match(request)) || (await caches.match('./index.html'));
          if (cached) return cached;
          return new Response('Offline', {
            status: 503,
            statusText: 'Service Unavailable',
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          });
        }
      })()
    );
    return;
  }

  // Stale-while-revalidate for same-origin static shell assets (e.g. manifest.json)
  if (url.pathname.endsWith('/manifest.json') || /\.(png|svg|webp|ico|css|js)$/i.test(url.pathname)) {
    // Do not serve stale sw.js
    if (url.pathname.endsWith('/sw.js')) return;
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_VERSION);
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (isCacheableResponse(response)) {
              cache.put(request, response.clone()).catch(() => {});
            }
            return response;
          })
          .catch(() => null);

        if (cached) return cached;
        return (await networkPromise) || new Response('', { status: 504 });
      })()
    );
  }
});
