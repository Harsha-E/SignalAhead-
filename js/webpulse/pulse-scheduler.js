/**
 * Signal Ahead! — WebPulse Priority Fetch Scheduler (pulse-scheduler.js)
 * Installed OUTSIDE installMockApi() in app.js.
 * - /api/ping bypasses scheduling & deferral completely.
 * - Standard Mode: transparent pass-through while accurately recording baseline stalls/bytes.
 * - WebPulse Mode:
 *   - P0 (/api/deliver, POST/PATCH /api/orders): FIFO queue, payload compaction, bounded retries.
 *   - P1 (/api/trucks, GET /api/orders): in-flight coalescing + adaptive polling cache.
 *   - P2 (/api/photos, /api/logs): deferred to IndexedDB during predicted/degraded and auto-flushed on recovery.
 */

import { PRIORITY_TIERS, classifyApiRequest } from '../api-config.js';
import { APP_MODES, SIGNAL_STATES, getState, subscribe, updateCounters } from '../state.js';

const P2_DB_NAME = 'signal_ahead_p2_db';
const P2_STORE = 'p2_queue';
const P1_SNAPSHOT_KEY = 'webpulse_p1_snapshot_v1';

let schedulerInstalled = false;
let p2DbPromise = null;
let flushingP2 = false;

const p1Cache = new Map();
const p1InFlight = new Map();
const p0Tails = new Map();

function hydrateP1Cache() {
  try {
    const raw = localStorage.getItem(P1_SNAPSHOT_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.bodyText === 'string') {
        p1Cache.set(k, v);
      }
    }
  } catch {
    // Ignore storage error
  }
}

function persistP1Cache() {
  try {
    const obj = {};
    for (const [k, v] of p1Cache.entries()) {
      obj[k] = v;
    }
    localStorage.setItem(P1_SNAPSHOT_KEY, JSON.stringify(obj));
  } catch {
    // Ignore storage error
  }
}

hydrateP1Cache();

const runtimeStats = {
  kbSavedBytes: 0,
  requestsOffloaded: 0,
  standardStalls: 0,
  standardRequests: 0,
  webpulseRequests: 0,
  deferredCount: 0,
};

function openP2Db() {
  if (p2DbPromise) return p2DbPromise;
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);

  p2DbPromise = new Promise((resolve) => {
    const req = indexedDB.open(P2_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(P2_STORE)) {
        db.createObjectStore(P2_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
  return p2DbPromise;
}

async function enqueueP2Item(item) {
  const db = await openP2Db();
  if (!db) return item;
  return new Promise((resolve) => {
    const tx = db.transaction(P2_STORE, 'readwrite');
    tx.objectStore(P2_STORE).put(item);
    tx.oncomplete = () => resolve(item);
    tx.onerror = () => resolve(item);
  });
}

export async function listDeferredP2Items() {
  const db = await openP2Db();
  if (!db) return [];
  return new Promise((resolve) => {
    const tx = db.transaction(P2_STORE, 'readonly');
    const req = tx.objectStore(P2_STORE).getAll();
    req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
    req.onerror = () => resolve([]);
  });
}

async function removeP2Item(id) {
  const db = await openP2Db();
  if (!db) return;
  return new Promise((resolve) => {
    const tx = db.transaction(P2_STORE, 'readwrite');
    tx.objectStore(P2_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

function recordBytesSaved(bytes) {
  if (bytes <= 0) return;
  runtimeStats.kbSavedBytes += bytes;
  updateCounters({
    kbSaved: Number((runtimeStats.kbSavedBytes / 1024).toFixed(1)),
  });
}

function recordRequestOffloaded(count = 1) {
  runtimeStats.requestsOffloaded += count;
  updateCounters({
    requestsOffloaded: runtimeStats.requestsOffloaded,
  });
}

export function resetSchedulerStats() {
  runtimeStats.kbSavedBytes = 0;
  runtimeStats.requestsOffloaded = 0;
  runtimeStats.standardStalls = 0;
  runtimeStats.standardRequests = 0;
  runtimeStats.webpulseRequests = 0;
  runtimeStats.deferredCount = 0;
  p1Cache.clear();
  updateCounters({
    kbSaved: 0,
    requestsOffloaded: 0,
  });
}

export function getSchedulerRuntimeStats() {
  return { ...runtimeStats };
}

function compactJsonBody(bodyStr) {
  if (typeof bodyStr !== 'string') return { compacted: bodyStr, savedBytes: 0 };
  try {
    const parsed = JSON.parse(bodyStr);
    const cleaned = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v !== null && v !== undefined && v !== '') {
        cleaned[k] = v;
      }
    }
    const compacted = JSON.stringify(cleaned);
    return {
      compacted,
      savedBytes: Math.max(0, bodyStr.length - compacted.length),
    };
  } catch {
    return { compacted: bodyStr, savedBytes: 0 };
  }
}

function getP1AdaptiveWindowMs(signal) {
  if (signal === SIGNAL_STATES.DEGRADED) return 8000;
  if (signal === SIGNAL_STATES.PREDICTED) return 4500;
  return 2200;
}

export async function flushDeferredP2Queue(underlyingFetch) {
  if (flushingP2) return 0;
  const items = await listDeferredP2Items();
  if (!items.length) return 0;

  flushingP2 = true;
  let flushed = 0;
  try {
    for (const item of items) {
      if (getState().signal === SIGNAL_STATES.DEGRADED) break;
      try {
        const res = await underlyingFetch(item.url, {
          method: item.method,
          headers: item.headers,
          body: item.body,
        });
        if (res.ok) {
          await removeP2Item(item.id);
          flushed += 1;
        }
      } catch {
        break;
      }
    }
  } finally {
    flushingP2 = false;
    const remaining = await listDeferredP2Items();
    runtimeStats.deferredCount = remaining.length;
  }
  return flushed;
}

export function installPulseScheduler() {
  if (schedulerInstalled || typeof window === 'undefined') return;
  schedulerInstalled = true;

  const innerFetch = window.fetch.bind(window);

  // Auto-flush deferred P2 queue at boot (if healthy) and whenever signal recovers to healthy
  subscribe((state, prev) => {
    if (
      state.mode === APP_MODES.WEBPULSE &&
      state.signal === SIGNAL_STATES.HEALTHY &&
      prev.signal !== SIGNAL_STATES.HEALTHY
    ) {
      flushDeferredP2Queue(innerFetch);
    }
  });

  if (getState().mode === APP_MODES.WEBPULSE && getState().signal === SIGNAL_STATES.HEALTHY) {
    flushDeferredP2Queue(innerFetch);
  }

  window.fetch = async (input, init = {}) => {
    const urlStr = typeof input === 'string' ? input : input?.url || '';
    const method = (init?.method || (typeof input !== 'string' && input?.method) || 'GET').toUpperCase();
    const policy = classifyApiRequest(urlStr, method);

    // Non-API requests and /api/ping probes ALWAYS bypass scheduler
    if (!policy.pathname.startsWith('/api/') || policy.bypassScheduler) {
      return innerFetch(input, init);
    }

    const state = getState();

    // Standard Mode: transparent pass-through (no deferral/throttling/retry)
    if (state.mode === APP_MODES.STANDARD) {
      runtimeStats.standardRequests += 1;
      const t0 = performance.now();
      try {
        const res = await innerFetch(input, init);
        if (performance.now() - t0 > 900) {
          runtimeStats.standardStalls += 1;
        }
        return res;
      } catch (err) {
        runtimeStats.standardStalls += 1;
        throw err;
      }
    }

    // WebPulse Predictive Mode
    runtimeStats.webpulseRequests += 1;

    // P2: Defer heavy writes during predicted or degraded states
    if (policy.tier === PRIORITY_TIERS.P2 && method === 'POST') {
      if (state.signal === SIGNAL_STATES.PREDICTED || state.signal === SIGNAL_STATES.DEGRADED) {
        const bodyStr = typeof init?.body === 'string' ? init.body : '';
        const item = {
          id: `p2-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          url: policy.pathname,
          method,
          headers: init?.headers || { 'Content-Type': 'application/json' },
          body: bodyStr,
          createdAt: new Date().toISOString(),
        };
        await enqueueP2Item(item);
        const queue = await listDeferredP2Items();
        runtimeStats.deferredCount = queue.length;
        // Deferred bytes are uploaded after recovery, so only count the request as offloaded (not saved KB)
        recordRequestOffloaded(1);

        return new Response(
          JSON.stringify({
            deferred: true,
            queuedId: item.id,
            queuedCount: queue.length,
            message: 'Deferred to IndexedDB until link recovers',
          }),
          {
            status: 202,
            headers: {
              'Content-Type': 'application/json',
              'X-WebPulse-Tier': 'P2-Deferred',
            },
          }
        );
      }
    }

    // P1: Coalescing & adaptive cache window
    if (policy.tier === PRIORITY_TIERS.P1 && method === 'GET') {
      const cacheKey = policy.pathname;
      const cached = p1Cache.get(cacheKey);
      const adaptiveWindow = getP1AdaptiveWindowMs(state.signal);

      if (cached && Date.now() - cached.ts < adaptiveWindow) {
        recordBytesSaved(cached.bodyText.length);
        if (state.signal !== SIGNAL_STATES.HEALTHY) {
          recordRequestOffloaded(1);
        }
        return new Response(cached.bodyText, {
          status: cached.status,
          headers: {
            'Content-Type': 'application/json',
            'X-WebPulse-Tier': 'P1-AdaptiveCache',
          },
        });
      }

      if (p1InFlight.has(cacheKey)) {
        const shared = await p1InFlight.get(cacheKey);
        recordBytesSaved(shared.bodyText.length);
        return new Response(shared.bodyText, {
          status: shared.status,
          headers: {
            'Content-Type': 'application/json',
            'X-WebPulse-Tier': 'P1-Coalesced',
          },
        });
      }

      const promise = (async () => {
        try {
          const res = await innerFetch(input, init);
          const bodyText = await res.clone().text();
          p1Cache.set(cacheKey, { ts: Date.now(), status: res.status, bodyText });
          persistP1Cache();
          return { status: res.status, bodyText };
        } catch (err) {
          // Serve stale cached telemetry cleanly when degraded
          if (cached) {
            recordRequestOffloaded(1);
            return { status: cached.status, bodyText: cached.bodyText };
          }
          throw err;
        } finally {
          p1InFlight.delete(cacheKey);
        }
      })();

      p1InFlight.set(cacheKey, promise);
      const outcome = await promise;
      return new Response(outcome.bodyText, {
        status: outcome.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // P0: Preserved per-order ordering + payload compaction + bounded retry
    if (policy.tier === PRIORITY_TIERS.P0) {
      const { compacted, savedBytes } = compactJsonBody(init?.body);
      if (savedBytes > 0) recordBytesSaved(savedBytes);

      const nextInit = compacted !== undefined ? { ...init, body: compacted } : init;
      let orderKey = policy.pathname;
      try {
        const parsed = JSON.parse(compacted || '{}');
        if (parsed.orderId) orderKey = `${policy.pathname}:${parsed.orderId}`;
      } catch {
        // Ignore parse error
      }

      const prevTail = p0Tails.get(orderKey) || Promise.resolve();
      const job = prevTail.catch(() => {}).then(async () => {
        let lastErr = null;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            const res = await innerFetch(input, nextInit);
            if (attempt > 0) recordRequestOffloaded(1);
            return res;
          } catch (err) {
            lastErr = err;
            await new Promise((r) => setTimeout(r, 220 * (attempt + 1)));
          }
        }
        throw lastErr;
      });

      p0Tails.set(orderKey, job);
      return job;
    }

    return innerFetch(input, init);
  };
}
