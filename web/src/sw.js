// Keeps the app itself on the device, so that it opens without a connection.
// The build fills in the list of files. Party data never passes through here.
const FILES = self.__FILES__;
const CACHE = `app-${self.__VERSION__}`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: 'no-cache' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== 'GET' || origin !== self.location.origin || pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    // Every page is the same file, so party addresses are never stored.
    event.respondWith(fetchWithin(request, 4000).catch(() => caches.match('/').then((page) => page ?? fetch(request))));
  } else if (FILES.includes(pathname)) {
    event.respondWith(caches.match(pathname).then((file) => file ?? fetch(request)));
  }
});

function fetchWithin(request, milliseconds) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(reject, milliseconds);
    fetch(request).then((response) => {
      clearTimeout(timer);
      // A proxy may answer with an error page while the server is down.
      if (response.status >= 500) reject();
      else resolve(response);
    }, reject);
  });
}
