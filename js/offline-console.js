/**
 * Signal Ahead! — Colourful Offline Sync & Asset Console
 * Logs styled colour-coded telemetry to both the browser DevTools console
 * and the live Offline Sync Console panel in Test Network (#test-network).
 */

const MAX_LOGS = 40;
const logs = [];
const listeners = new Set();

const TAG_STYLES = {
  CACHED: 'background:#0F766E;color:#fff;padding:1px 6px;border-radius:4px;font-weight:700',
  DOWNLOAD: 'background:#1D63ED;color:#fff;padding:1px 6px;border-radius:4px;font-weight:700',
  WASM: 'background:#7C3AED;color:#fff;padding:1px 6px;border-radius:4px;font-weight:700',
  DEFER: 'background:#B45309;color:#fff;padding:1px 6px;border-radius:4px;font-weight:700',
  OFFLINE: 'background:#B91C1C;color:#fff;padding:1px 6px;border-radius:4px;font-weight:700',
  SYNCED: 'background:#047857;color:#fff;padding:1px 6px;border-radius:4px;font-weight:700',
};

export function logOfflineProcess(tag, target, detail = '') {
  const entry = {
    id: `${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    time: new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    tag: TAG_STYLES[tag] ? tag : 'DOWNLOAD',
    target,
    detail,
  };
  logs.push(entry);
  if (logs.length > MAX_LOGS) logs.shift();

  const style = TAG_STYLES[entry.tag] || TAG_STYLES.DOWNLOAD;
  console.log(
    `%c ${entry.tag} %c ${entry.target} %c${entry.detail ? ` — ${entry.detail}` : ''}`,
    style,
    'color:#0F172A;font-weight:700',
    'color:#475569'
  );

  for (const fn of listeners) {
    try {
      fn(logs);
    } catch {
      // Ignore listener errors
    }
  }
}

export function getOfflineLogs() {
  return logs;
}

export function subscribeOfflineLogs(fn) {
  listeners.add(fn);
  fn(logs);
  return () => listeners.delete(fn);
}

export async function auditOfflineCache() {
  if (typeof caches === 'undefined') {
    logOfflineProcess('OFFLINE', 'CacheStorage', 'Unavailable in this context');
    return;
  }
  try {
    const keys = await caches.keys();
    const activeKey = keys.find((k) => k.startsWith('signal-ahead-shell')) || keys[0];
    if (!activeKey) {
      logOfflineProcess('DOWNLOAD', 'Service Worker', 'Warming shell cache...');
      return;
    }
    const cache = await caches.open(activeKey);
    const reqs = await cache.keys();
    logOfflineProcess('CACHED', activeKey, `${reqs.length} offline files ready`);
    const sample = reqs.slice(0, 6).map((r) => new URL(r.url).pathname.split('/').pop() || 'index.html');
    if (sample.length) {
      logOfflineProcess('SYNCED', 'Offline Bundle', sample.join(', '));
    }
  } catch (err) {
    logOfflineProcess('OFFLINE', 'Cache Audit', err?.message || 'Unable to inspect cache');
  }
}

export function initOfflineConsoleBridge() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      const data = event.data;
      if (data && data.type === 'SW_LOG') {
        logOfflineProcess(data.tag || 'CACHED', data.target || 'sw.js', data.detail || '');
      }
    });
  }
}
