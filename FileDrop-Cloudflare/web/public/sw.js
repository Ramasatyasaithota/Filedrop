// FileDrop service worker: app opens offline, and files saved for offline are served from cache.
const SHELL = 'fd-shell-v1';
const FILES = 'fd-files';

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/', '/manifest.webmanifest', '/icon-192.png'])));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (k !== SHELL && k !== FILES) await caches.delete(k);
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // API always goes to the network

  // Files saved for offline: stream straight from cache as a download.
  if (url.pathname.startsWith('/offline/')) {
    e.respondWith(
      (async () => {
        const hit = await (await caches.open(FILES)).match(url.pathname);
        if (!hit) return new Response('This file is not saved on this device.', { status: 404 });
        const h = new Headers(hit.headers);
        const name = url.searchParams.get('n') || 'file';
        const safe = encodeURIComponent(name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
        h.set('content-disposition', `attachment; filename*=UTF-8''${safe}`);
        return new Response(hit.body, { headers: h });
      })()
    );
    return;
  }

  // Page loads: network first, fall back to the cached app shell when offline.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(SHELL).then((c) => c.put('/', copy));
          return res;
        })
        .catch(() => caches.match('/'))
    );
    return;
  }

  // Built assets (hashed filenames): cache first.
  e.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(SHELL).then((c) => c.put(req, copy));
          }
          return res;
        })
    )
  );
});
