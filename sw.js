/**
 * Signal Ahead! — Service Worker (sw.js)
 * Handles static assets ONLY (app shell, fonts, hero-low.webp, images).
 * All /api/* traffic remains exclusively in the page's fetch layer.
 * Receives explicit { type: 'SIGNAL_STATE', signal, mode } messages and
 * persists them in IndexedDB so wake-ups preserve current adaptation state.
 */

const CACHE_NAME = 'signal-ahead-shell-v31';
const SW_DB_NAME = 'signal_ahead_sw_meta';
const SW_STORE = 'sw_state';

const SHELL_ASSETS = [
  './',
  './index.html',
  './app.html',
  './css/tokens.css',
  './css/base.css',
  './css/sections.css',
  './css/story-doc.css',
  './js/app.js',
  './js/story/story-app.js',
  './js/story/story-scenes.js',
  './js/story/story-voice.js',
  './js/state.js',
  './js/api-config.js',
  './js/rbac.js',
  './js/hero-parallax.js',
  './js/offline-console.js',
  './js/wasm-engine.js',
  './js/mock-api.js',
  './js/p0-outbox.js',
  './js/views/track-view.js',
  './js/views/orders-view.js',
  './js/views/photos-view.js',
  './js/webpulse/telemetry-probe.js',
  './js/webpulse/pulse-scheduler.js',
  './js/webpulse/chaos-simulator.js',
  './assets/hero-low.webp',
  './assets/hero-depth.webp',
  './assets/route-low.webp',
  './assets/route-depth.webp',
  './assets/pod-photo-1-tiny.webp',
  './assets/pod-photo-2-tiny.webp',
  './assets/pod-photo-3-tiny.webp',
  './assets/canyon_engine.wasm',
  './assets/fonts/plus-jakarta-sans-700.woff2',
  './assets/fonts/plus-jakarta-sans-800.woff2',
];

let swState = { signal: 'healthy', mode: 'webpulse' };

function openSwDb() {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    const req = indexedDB.open(SW_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SW_STORE)) {
        db.createObjectStore(SW_STORE, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

async function persistSwState(next) {
  swState = { ...swState, ...next };
  const db = await openSwDb();
  if (!db) return;
  await new Promise((resolve) => {
    const tx = db.transaction(SW_STORE, 'readwrite');
    tx.objectStore(SW_STORE).put({ key: 'signal_state', ...swState });
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

async function restoreSwState() {
  const db = await openSwDb();
  if (!db) return swState;
  return new Promise((resolve) => {
    const tx = db.transaction(SW_STORE, 'readonly');
    const req = tx.objectStore(SW_STORE).get('signal_state');
    req.onsuccess = () => {
      if (req.result) {
        swState = {
          signal: req.result.signal || 'healthy',
          mode: req.result.mode || 'webpulse',
        };
      }
      resolve(swState);
    };
    req.onerror = () => resolve(swState);
  });
}

async function broadcastSwLog(tag, target, detail) {
  try {
    const allClients = await self.clients.matchAll({ includeUncontrolled: true });
    for (const client of allClients) {
      client.postMessage({ type: 'SW_LOG', tag, target, detail });
    }
  } catch {
    // Ignore broadcast errors
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => broadcastSwLog('DOWNLOAD', CACHE_NAME, `Precached ${SHELL_ASSETS.length} offline files`))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => restoreSwState())
      .then(() => broadcastSwLog('SYNCED', 'Service Worker', `${CACHE_NAME} active`))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (data && data.type === 'SIGNAL_STATE') {
    event.waitUntil(
      persistSwState({
        signal: data.signal || 'healthy',
        mode: data.mode || 'webpulse',
      })
    );
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' && request.method !== 'HEAD') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept /api/* or live probe pings
  if (url.pathname.startsWith('/api/') || url.searchParams.has('probe')) {
    return;
  }

  // Navigation fallback for offline resilience (preserve separate index.html vs app.html routes)
  if (request.mode === 'navigate') {
    const navCacheKey = url.pathname.endsWith('/app.html') ? './app.html' : './index.html';
    event.respondWith(
      fetch(request, { cache: 'no-cache' })
        .then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(navCacheKey, clone));
          }
          return res;
        })
        .catch(() => caches.match(navCacheKey))
    );
    return;
  }

  // Low-res diorama fallback when WebPulse Mode is degraded or offline
  const lowFallback = url.pathname.endsWith('/assets/hero-color.webp')
    ? './assets/hero-low.webp'
    : url.pathname.endsWith('/assets/route-color.webp')
      ? './assets/route-low.webp'
      : null;

  if (lowFallback) {
    event.respondWith(
      (async () => {
        const state = await restoreSwState();
        if (state.mode === 'webpulse' && state.signal === 'degraded') {
          const low = await caches.match(lowFallback);
          if (low) return low;
        }
        const cached = await caches.match(request);
        if (cached) {
          event.waitUntil(
            fetch(request)
              .then((res) => {
                if (res.ok) caches.open(CACHE_NAME).then((c) => c.put(request, res));
              })
              .catch(() => {})
          );
          return cached;
        }
        try {
          const networkRes = await fetch(request);
          if (networkRes.ok) {
            const copy = networkRes.clone();
            caches.open(CACHE_NAME).then((c) => c.put(request, copy));
          }
          return networkRes;
        } catch {
          return (await caches.match(lowFallback)) || Response.error();
        }
      })()
    );
    return;
  }

  // Network-first with HTTP revalidation and offline cache fallback
  event.respondWith(
    fetch(request, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok && request.method === 'GET') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return res;
      })
      .catch(async () => (await caches.match(request)) || Response.error())
  );
});
