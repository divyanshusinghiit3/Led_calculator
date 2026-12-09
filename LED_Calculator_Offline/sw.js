/*
 * Migration worker.
 *
 * Earlier builds shipped a Workbox service worker that cached the whole UI.
 * An installed PWA could then keep serving an old index.html and old JS even
 * after a new EXE was deployed, which made every calculation fix look like it
 * had not been applied.
 *
 * This worker replaces that old cache-first worker, removes itself and clears
 * every cache for the origin. New builds do not register a service worker at
 * all; the app is served by the local EXE, so offline caching is redundant.
 */
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      await self.registration.unregister();
    } catch {
      // Ignore: the worker may already be shutting down.
    }
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    } catch {
      // Ignore cache API failures; the important part is unregistering.
    }
    try {
      // Reload any window that was showing the old cached bundle so it picks
      // up the freshly served index and JS immediately.
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      await Promise.all(clients.map((client) => client.navigate(client.url).catch(() => undefined)));
    } catch {
      // Ignore navigation failures.
    }
  })());
});
