// App shell cache. Pages are always fetched from the network first, so a new deployment is
// picked up immediately; the cache is only used when offline. Accounting data is handled by
// Firestore's own offline cache and is never stored here.
const CACHE = 'hisabpro-shell-v1';
// The addresses that all serve the app itself, with their sub-pages (see src/lib/routing.ts).
const APP_PAGE = /^\/((dashboard|accounts|transactions|inventory|reports|more)(\/.*)?)?$/;

// The build writes /asset-list.json (every script and style file of this release). Keeping them all on the
// device means the app opens even with no internet, the first time or the hundredth.
async function assetList() {
  try {
    const response = await fetch('/asset-list.json', { cache: 'no-store' });
    return response.ok ? await response.json() : [];
  } catch {
    return [];
  }
}

async function precache() {
  const cache = await caches.open(CACHE);
  await cache.add('/').catch(() => undefined);
  const wanted = await assetList();
  // Three files at a time, so the page the visitor is using keeps most of the connection.
  const queue = [...wanted];
  const worker = async () => {
    for (let url = queue.shift(); url; url = queue.shift()) {
      try {
        if (!(await cache.match(url))) await cache.add(url);
      } catch {
        // A file that fails is simply fetched from the network when needed.
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}

// Files of older releases are dropped once the new release's list is known.
async function pruneOld() {
  const wanted = new Set(await assetList());
  if (wanted.size === 0) return;
  const cache = await caches.open(CACHE);
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/assets/') && /\.(js|css)$/.test(path) && !wanted.has(path)) await cache.delete(request);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k.startsWith('hisabpro-shell-')).map((k) => caches.delete(k))))
      .then(pruneOld)
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // Same-origin GETs only; never touch Firebase, sign-in handlers or other sites.
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/__/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Only the app itself is kept as the offline page, not the privacy or other static pages.
          if (response.ok && APP_PAGE.test(url.pathname)) {
            const copy = response.clone();
            caches.open(CACHE).then((c) => c.put('/', copy));
          }
          return response;
        })
        .catch(() => caches.match('/'))
    );
    return;
  }

  // Hashed build files and icons never change under the same name.
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(request, { ignoreVary: true }).then(
        (hit) =>
          hit ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE).then((c) => c.put(request, copy));
            }
            return response;
          })
      )
    );
  }
});
