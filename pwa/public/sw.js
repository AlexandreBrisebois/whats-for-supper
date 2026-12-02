importScripts('/pdf-share.js');

self.addEventListener('install', (e) => e.waitUntil(self.skipWaiting()));

self.addEventListener('activate', (e) =>
  e.waitUntil(
    Promise.all([
      self.clients.claim(),
      self.WfsPdfShare.cleanup().catch(() => {}),
      typeof caches !== 'undefined'
        ? caches
            .keys()
            .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
            .catch(() => {})
        : Promise.resolve(),
    ])
  )
);

self.addEventListener('fetch', (e) => {
  if (self.WfsPdfShare.matches(e.request)) {
    e.respondWith(self.WfsPdfShare.handle(e.request));
  }
});
