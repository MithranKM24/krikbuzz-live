// The service worker: keeps the app's own files, so that the page opens without a connection.
// vite.config.ts puts two lines in front of this: FILES, everything the build made, and VERSION, which changes with any of them.
// Only those files are ever answered or saved here. Requests to /api go past it, and WebSockets never come to a service worker.
const OURS = 'krikbuzz-';
const CACHE = OURS + VERSION;
const saved = (path) => caches.match(path, { cacheName: CACHE }).catch(() => {}); // undefined: not there, or the storage is broken

// All files, or this version is thrown away and the one before stays. A complete one waits until no page uses the one before.
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES))));

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((names) => Promise.all(names.filter((n) => n.startsWith(OURS) && n !== CACHE).map((n) => caches.delete(n)))));
});

self.addEventListener('fetch', (e) => {
  const { origin, pathname } = new URL(e.request.url);
  if (e.request.method !== 'GET' || origin !== location.origin || !FILES.includes(pathname)) return;
  e.respondWith(e.request.mode === 'navigate' ? newest(e.request, pathname) : saved(pathname).then((file) => file ?? fetch(e.request)));
});

/** The page itself comes from the server whenever it answers within 5 s, so nobody is left with an old version. */
async function newest(request, path) {
  const online = fetch(request);
  const answer = await Promise.race([online.catch(() => {}), new Promise((late) => setTimeout(late, 5_000))]);
  return answer?.ok ? answer : (await saved(path)) ?? online;
}
