/**
 * Signal Ahead! — Durable P0 Delivery Outbox (IndexedDB)
 * Persists critical delivery confirmation operations with idempotency keys
 * and bounded exponential-backoff retry metadata across reloads.
 */

const DB_NAME = 'signal_ahead_outbox_db';
const DB_VERSION = 1;
const STORE_NAME = 'p0_deliveries';
const MAX_RETRIES = 4;

let dbPromise = null;

function openOutboxDb() {
  if (dbPromise) return dbPromise;
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }

  dbPromise = new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'idempotencyKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });

  return dbPromise;
}

export async function saveP0Operation(record) {
  const db = await openOutboxDb();
  if (!db) return record;

  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve(record);
    tx.onerror = () => resolve(record);
  });
}

export async function listP0Operations() {
  const db = await openOutboxDb();
  if (!db) return [];

  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
    req.onerror = () => resolve([]);
  });
}

export async function executeWithP0Durability({ orderId, actor }) {
  const idempotencyKey = `idem-${orderId}-${Date.now()}`;
  const baseRecord = {
    idempotencyKey,
    orderId,
    actor,
    status: 'pending',
    attempts: 0,
    lastError: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  await saveP0Operation(baseRecord);

  let delayMs = 280;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
    baseRecord.attempts = attempt;
    baseRecord.updatedAt = new Date().toISOString();
    await saveP0Operation({ ...baseRecord });

    try {
      const res = await fetch('/api/deliver', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, idempotencyKey, actor }),
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const data = await res.json();
      baseRecord.status = 'confirmed';
      baseRecord.lastError = null;
      baseRecord.updatedAt = new Date().toISOString();
      await saveP0Operation({ ...baseRecord });
      return { ok: true, record: baseRecord, order: data.order };
    } catch (err) {
      baseRecord.lastError = err?.message || 'Transport error';
      if (attempt < MAX_RETRIES) {
        await new Promise((r) => setTimeout(r, delayMs));
        delayMs = Math.min(2400, delayMs * 2);
      }
    }
  }

  baseRecord.status = 'failed';
  baseRecord.updatedAt = new Date().toISOString();
  await saveP0Operation({ ...baseRecord });
  return { ok: false, record: baseRecord };
}

export async function retryFailedP0Operation(idempotencyKey) {
  const ops = await listP0Operations();
  const target = ops.find((op) => op.idempotencyKey === idempotencyKey);
  if (!target) return null;

  target.status = 'pending';
  target.updatedAt = new Date().toISOString();
  await saveP0Operation(target);

  try {
    const res = await fetch('/api/deliver', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderId: target.orderId,
        idempotencyKey: target.idempotencyKey,
        actor: target.actor,
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    target.status = 'confirmed';
    target.lastError = null;
    target.updatedAt = new Date().toISOString();
    await saveP0Operation(target);
    return { ok: true, record: target, order: data.order };
  } catch (err) {
    target.status = 'failed';
    target.lastError = err?.message || 'Retry failed';
    target.updatedAt = new Date().toISOString();
    await saveP0Operation(target);
    return { ok: false, record: target };
  }
}
