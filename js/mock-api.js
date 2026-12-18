/**
 * Signal Ahead! — Mock API Transport Layer (Innermost fetch wrapper)
 * Wraps window.fetch for /api/* routes only through a single mockTransport() function.
 * Designed so pulse-scheduler.js (Phase 3) wraps outside it and chaos-simulator.js (Phase 4)
 * feeds latency, jitter, packet drop, and blackout parameters into it.
 */

const STORAGE_KEY = 'signal_ahead_mock_db_v3';

let chaosProvider = () => ({
  mode: 'live-sim',
  latencyMs: 45,
  jitterMs: 18,
  failureRate: 0,
  blackout: false,
});

export function setChaosParameterProvider(fn) {
  if (typeof fn === 'function') {
    chaosProvider = fn;
  }
}

function createSamplePhotoDataUrl(label, accentColor, width = 480, height = 320) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // 3D isometric paper-cut porch & parcel diorama for seeded POD photos
  const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
  bgGrad.addColorStop(0, '#FFFDF9');
  bgGrad.addColorStop(1, '#F7DEC9');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Terraced paper-cut porch floor
  ctx.fillStyle = '#F0C4A1';
  ctx.beginPath();
  ctx.moveTo(0, height * 0.62);
  ctx.lineTo(width, height * 0.56);
  ctx.lineTo(width, height);
  ctx.lineTo(0, height);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#E3A076';
  ctx.beginPath();
  ctx.moveTo(0, height * 0.74);
  ctx.lineTo(width, height * 0.68);
  ctx.lineTo(width, height);
  ctx.lineTo(0, height);
  ctx.closePath();
  ctx.fill();

  // Soft isometric cast shadow under parcel cube
  const cx = width * 0.5;
  const cy = height * 0.56;
  const s = width * 0.16;
  ctx.fillStyle = 'rgba(140, 56, 26, 0.22)';
  ctx.beginPath();
  ctx.ellipse(cx + s * 0.12, cy + s * 0.88, s * 1.15, s * 0.36, -0.1, 0, Math.PI * 2);
  ctx.fill();

  // 3D Isometric Parcel Cube: Top face
  ctx.fillStyle = '#FFFDF8';
  ctx.beginPath();
  ctx.moveTo(cx, cy - s * 0.9);
  ctx.lineTo(cx + s, cy - s * 0.42);
  ctx.lineTo(cx, cy + s * 0.08);
  ctx.lineTo(cx - s, cy - s * 0.42);
  ctx.closePath();
  ctx.fill();

  // Left shaded face
  ctx.fillStyle = '#F2D8C0';
  ctx.beginPath();
  ctx.moveTo(cx - s, cy - s * 0.42);
  ctx.lineTo(cx, cy + s * 0.08);
  ctx.lineTo(cx, cy + s * 0.92);
  ctx.lineTo(cx - s, cy + s * 0.42);
  ctx.closePath();
  ctx.fill();

  // Right deeper shaded face
  ctx.fillStyle = '#E0B48F';
  ctx.beginPath();
  ctx.moveTo(cx + s, cy - s * 0.42);
  ctx.lineTo(cx, cy + s * 0.08);
  ctx.lineTo(cx, cy + s * 0.92);
  ctx.lineTo(cx + s, cy + s * 0.42);
  ctx.closePath();
  ctx.fill();

  // Accent packing tape strip across top
  ctx.fillStyle = accentColor;
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.34, cy - s * 0.58);
  ctx.lineTo(cx + s * 0.62, cy - s * 0.12);
  ctx.lineTo(cx + s * 0.38, cy);
  ctx.lineTo(cx - s * 0.58, cy - s * 0.46);
  ctx.closePath();
  ctx.fill();

  // Waybill tag pill
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(width * 0.07, height * 0.1, width * 0.36, height * 0.15);
  ctx.fillStyle = '#0F172A';
  ctx.font = `700 ${Math.max(10, Math.round(width * 0.042))}px sans-serif`;
  ctx.fillText(label, width * 0.1, height * 0.2);

  return canvas.toDataURL('image/webp', 0.84);
}

function createSeedDb() {
  const now = Date.now();
  const minsAgo = (m) => new Date(now - m * 60000).toISOString();
  const minsAhead = (m) => new Date(now + m * 60000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

  return {
    trucks: [
      {
        id: 'TRK-02',
        driver: 'Ananya Iyer',
        routeName: 'Red Rock Gorge → Mesa Ridge Sector 4',
        progress: 0.84,
        speedKmh: 58,
        status: 'out-for-delivery',
        signalDbm: -71,
        activeOrderId: 'SA-8401',
        etaMinutes: 6,
        nextStop: 'Mesa Ridge Sector 4',
      },
      {
        id: 'TRK-01',
        driver: 'Aarav Sharma',
        routeName: 'Canyon North Depot → Sandstone Gate',
        progress: 0.28,
        speedKmh: 64,
        status: 'in-transit',
        signalDbm: -64,
        activeOrderId: 'SA-8402',
        etaMinutes: 14,
        nextStop: 'Red Rock Hub',
      },
      {
        id: 'TRK-04',
        driver: 'Priya Nair',
        routeName: 'Tunnel Sector 4 → Rim Overlook',
        progress: 0.62,
        speedKmh: 46,
        status: 'approaching-tunnel',
        signalDbm: -88,
        activeOrderId: 'SA-8403',
        etaMinutes: 4,
        nextStop: 'RA Puram #74',
      },
      {
        id: 'TRK-03',
        driver: 'Rohan Kulkarni',
        routeName: 'South Basin → Valley Station',
        progress: 0.44,
        speedKmh: 61,
        status: 'in-transit',
        signalDbm: -69,
        activeOrderId: 'SA-8404',
        etaMinutes: 11,
        nextStop: 'Tunnel West Portal',
      },
    ],
    orders: [
      {
        id: 'SA-8401',
        customer: 'Kavita Deshmukh',
        destination: '42 Indiranagar 100ft Rd, Bengaluru',
        serviceTier: 'Priority Express',
        weightKg: 3.4,
        assignedTruck: 'TRK-02',
        status: 'approaching-tunnel',
        eta: minsAhead(6),
        etaMinutes: 6,
        instructions: 'Leave at shaded veranda doorstep; call intercom #4412.',
        p0SyncState: 'confirmed',
        idempotencyKey: null,
        deliveredAt: null,
        milestones: [
          { title: 'Parcel manifested', place: 'Canyon North Hub', time: minsAgo(75), done: true },
          { title: 'Loaded onto TRK-02', place: 'Red Rock Bay 2', time: minsAgo(48), done: true },
          { title: 'Entering Tunnel Sector 4 buffer', place: 'Mile 12 Canyon Pass', time: minsAgo(2), done: true },
          { title: 'Out for doorstep delivery', place: 'Indiranagar, Bengaluru', time: 'Pending', done: false },
        ],
      },
      {
        id: 'SA-8402',
        customer: 'Vikramaditya Rao',
        destination: '18 Banjara Hills Rd 12, Hyderabad',
        serviceTier: 'Cold-Chain Medical',
        weightKg: 1.8,
        assignedTruck: 'TRK-01',
        status: 'in-transit',
        eta: minsAhead(14),
        etaMinutes: 14,
        instructions: 'Signature required at clinic reception desk (2–8°C).',
        p0SyncState: 'confirmed',
        idempotencyKey: null,
        deliveredAt: null,
        milestones: [
          { title: 'Parcel manifested', place: 'Canyon North Hub', time: minsAgo(55), done: true },
          { title: 'Dispatched with TRK-01', place: 'Red Rock Bay 5', time: minsAgo(24), done: true },
          { title: 'Passing Red Rock Hub', place: 'Mile 6 Highway', time: 'En route', done: false },
        ],
      },
      {
        id: 'SA-8403',
        customer: 'Meera Krishnan',
        destination: '74 Boat Club Rd, RA Puram, Chennai',
        serviceTier: 'Priority Express',
        weightKg: 5.1,
        assignedTruck: 'TRK-04',
        status: 'out-for-delivery',
        eta: minsAhead(4),
        etaMinutes: 4,
        instructions: 'Place on shaded granite porch shelf; ring bell once.',
        p0SyncState: 'confirmed',
        idempotencyKey: null,
        deliveredAt: null,
        milestones: [
          { title: 'Parcel manifested', place: 'Canyon North Hub', time: minsAgo(90), done: true },
          { title: 'Cleared Tunnel Sector 4', place: 'East Ridge Exit', time: minsAgo(15), done: true },
          { title: 'Out for final drop', place: 'RA Puram, Chennai', time: minsAgo(3), done: true },
        ],
      },
      {
        id: 'SA-8404',
        customer: 'Siddharth Joshi',
        destination: '19 Koregaon Park Lane 6, Pune',
        serviceTier: 'Standard Ground',
        weightKg: 8.6,
        assignedTruck: 'TRK-03',
        status: 'in-transit',
        eta: minsAhead(11),
        etaMinutes: 11,
        instructions: 'Hand over to society security gate desk.',
        p0SyncState: 'confirmed',
        idempotencyKey: null,
        deliveredAt: null,
        milestones: [
          { title: 'Parcel manifested', place: 'South Basin Depot', time: minsAgo(62), done: true },
          { title: 'In transit on TRK-03', place: 'Mile 8 Switchback', time: minsAgo(19), done: true },
        ],
      },
      {
        id: 'SA-8405',
        customer: 'Nandini Chatterjee',
        destination: '105 Park Street, Kolkata',
        serviceTier: 'Priority Express',
        weightKg: 2.2,
        assignedTruck: 'TRK-04',
        status: 'delivered',
        eta: 'Delivered',
        etaMinutes: 0,
        instructions: 'Delivered at apartment sandstone doorstep.',
        p0SyncState: 'confirmed',
        idempotencyKey: 'idem-seed-8405',
        deliveredAt: minsAgo(18),
        milestones: [
          { title: 'Parcel manifested', place: 'Canyon North Hub', time: minsAgo(110), done: true },
          { title: 'Cleared Tunnel Sector 4', place: 'East Ridge Exit', time: minsAgo(32), done: true },
          { title: 'Confirmed delivered (P0)', place: '105 Park Street, Kolkata', time: minsAgo(18), done: true },
        ],
      },
    ],
    photos: [
      {
        id: 'POD-901',
        orderId: 'SA-8405',
        capturedBy: 'Ananya Iyer (Driver)',
        caption: 'Sandstone apartment doorstep drop — sealed intact',
        timestamp: minsAgo(17),
        status: 'uploaded',
        fullBytes: 42800,
        tinyBytes: 1120,
        fullUrl: 'assets/pod-photo-1.webp',
        tinyUrl: 'assets/pod-photo-1-tiny.webp',
      },
      {
        id: 'POD-902',
        orderId: 'SA-8402',
        capturedBy: 'Aarav Sharma (Driver)',
        caption: 'Cold-chain medical box delivered at clinic reception',
        timestamp: minsAgo(9),
        status: 'uploaded',
        fullBytes: 39400,
        tinyBytes: 1040,
        fullUrl: 'assets/pod-photo-2.webp',
        tinyUrl: 'assets/pod-photo-2-tiny.webp',
      },
      {
        id: 'POD-903',
        orderId: 'SA-8403',
        capturedBy: 'Ananya Iyer (Driver)',
        caption: 'Shaded granite porch shelf drop — ring bell confirmed',
        timestamp: minsAgo(4),
        status: 'uploaded',
        fullBytes: 41200,
        tinyBytes: 980,
        fullUrl: 'assets/pod-photo-3.webp',
        tinyUrl: 'assets/pod-photo-3-tiny.webp',
      },
    ],
    logs: [
      {
        id: 'LOG-1',
        actor: 'system',
        action: 'SEED_INITIALIZED',
        detail: 'Mock canyon logistics fleet & orders initialized.',
        timestamp: minsAgo(20),
      },
    ],
    idempotencyCache: {},
  };
}

function loadDb() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.trucks) && Array.isArray(parsed.orders)) {
        return parsed;
      }
    }
  } catch {
    // Fallback to fresh seed
  }
  const seed = createSeedDb();
  saveDb(seed);
  return seed;
}

function saveDb(db) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    // Ignore storage quota errors
  }
}

let db = loadDb();

function ensureSeedPhotoPreviews() {
  if (typeof document === 'undefined') return;
  let dirty = false;
  for (const photo of db.photos) {
    if (!photo.fullUrl) {
      photo.fullUrl = createSamplePhotoDataUrl(photo.orderId, '#14B8A6', 480, 320);
      photo.tinyUrl = createSamplePhotoDataUrl(photo.orderId, '#14B8A6', 48, 32);
      dirty = true;
    }
  }
  if (dirty) saveDb(db);
}

function advanceTruckSimulation() {
  for (const truck of db.trucks) {
    truck.progress += 0.018;
    if (truck.progress > 0.96) {
      truck.progress = 0.08;
    }
    if (truck.progress >= 0.56 && truck.progress <= 0.74) {
      truck.status = 'approaching-tunnel';
      truck.signalDbm = -91;
    } else if (truck.progress > 0.8) {
      truck.status = 'out-for-delivery';
      truck.signalDbm = -68;
    } else {
      truck.status = 'in-transit';
      truck.signalDbm = -64;
    }
    truck.etaMinutes = Math.max(1, Math.round((1 - truck.progress) * 18));

    const linkedOrder = db.orders.find((o) => o.id === truck.activeOrderId);
    if (linkedOrder && linkedOrder.status !== 'delivered') {
      linkedOrder.status = truck.status;
      linkedOrder.etaMinutes = truck.etaMinutes;
    }
  }
  saveDb(db);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'X-Mock-Transport': 'SignalAhead-MockAPI',
    },
  });
}

async function handleApiRoute(pathname, method, init) {
  ensureSeedPhotoPreviews();

  let body = null;
  if (init?.body && typeof init.body === 'string') {
    try {
      body = JSON.parse(init.body);
    } catch {
      body = null;
    }
  }

  // Dedicated micro-ping route
  if (pathname === '/api/ping') {
    return new Response(null, {
      status: 204,
      headers: { 'X-Ping-Ts': String(Date.now()) },
    });
  }

  // Trucks telemetry
  if (pathname === '/api/trucks' && method === 'GET') {
    advanceTruckSimulation();
    return jsonResponse({ trucks: db.trucks, serverTime: new Date().toISOString() });
  }

  if (pathname === '/api/trucks/reassign' && method === 'POST') {
    const { orderId, truckId } = body || {};
    const order = db.orders.find((o) => o.id === orderId);
    const truck = db.trucks.find((t) => t.id === truckId);
    if (!order || !truck) {
      return jsonResponse({ error: 'Order or truck not found' }, 404);
    }
    order.assignedTruck = truck.id;
    truck.activeOrderId = order.id;
    db.logs.unshift({
      id: `LOG-${Date.now()}`,
      actor: body?.actor || 'dispatcher',
      action: 'TRUCK_REASSIGNED',
      detail: `${order.id} assigned to ${truck.id}`,
      timestamp: new Date().toISOString(),
    });
    saveDb(db);
    return jsonResponse({ order, truck });
  }

  // Orders list / create / update instructions
  if (pathname === '/api/orders' && method === 'GET') {
    return jsonResponse({ orders: db.orders, serverTime: new Date().toISOString() });
  }

  if (pathname === '/api/orders' && method === 'POST') {
    const newId = `SA-${8406 + db.orders.length}`;
    const truckId = body?.assignedTruck || 'TRK-01';
    const order = {
      id: newId,
      customer: (body?.customer || 'Walk-in Customer').trim(),
      destination: (body?.destination || 'Mesa Sector 2').trim(),
      serviceTier: body?.serviceTier || 'Priority Express',
      weightKg: Number(body?.weightKg) || 2.5,
      assignedTruck: truckId,
      status: 'in-transit',
      eta: new Date(Date.now() + 15 * 60000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      etaMinutes: 15,
      instructions: (body?.instructions || 'Standard porch drop').trim(),
      p0SyncState: 'confirmed',
      idempotencyKey: body?.idempotencyKey || null,
      deliveredAt: null,
      milestones: [
        {
          title: 'Parcel manifested',
          place: 'Canyon Dispatch Portal',
          time: new Date().toISOString(),
          done: true,
        },
        {
          title: `Assigned to ${truckId}`,
          place: 'Red Rock Loading Bay',
          time: new Date().toISOString(),
          done: true,
        },
      ],
    };
    db.orders.unshift(order);
    db.logs.unshift({
      id: `LOG-${Date.now()}`,
      actor: body?.actor || 'dispatcher',
      action: 'ORDER_CREATED',
      detail: `Created shipment ${order.id} for ${order.customer}`,
      timestamp: new Date().toISOString(),
    });
    saveDb(db);
    return jsonResponse({ order }, 201);
  }

  if (pathname === '/api/orders' && method === 'PATCH') {
    const order = db.orders.find((o) => o.id === body?.orderId);
    if (!order) return jsonResponse({ error: 'Order not found' }, 404);
    if (typeof body?.instructions === 'string') {
      order.instructions = body.instructions.trim();
    }
    db.logs.unshift({
      id: `LOG-${Date.now()}`,
      actor: body?.actor || 'customer',
      action: 'INSTRUCTIONS_UPDATED',
      detail: `Updated delivery notes for ${order.id}`,
      timestamp: new Date().toISOString(),
    });
    saveDb(db);
    return jsonResponse({ order });
  }

  // Critical P0 Delivery Confirmation (idempotent)
  if (pathname === '/api/deliver' && method === 'POST') {
    const { orderId, idempotencyKey, actor } = body || {};
    if (!orderId) {
      return jsonResponse({ error: 'orderId is required' }, 400);
    }
    if (idempotencyKey && db.idempotencyCache[idempotencyKey]) {
      return jsonResponse({
        order: db.idempotencyCache[idempotencyKey],
        deduplicated: true,
      });
    }
    const order = db.orders.find((o) => o.id === orderId);
    if (!order) {
      return jsonResponse({ error: `Order ${orderId} not found` }, 404);
    }
    const timestamp = new Date().toISOString();
    order.status = 'delivered';
    order.eta = 'Delivered';
    order.etaMinutes = 0;
    order.deliveredAt = timestamp;
    order.p0SyncState = 'confirmed';
    order.idempotencyKey = idempotencyKey || `idem-${Date.now()}`;
    order.milestones.forEach((m) => {
      m.done = true;
    });
    order.milestones.push({
      title: 'Confirmed delivered (P0)',
      place: order.destination,
      time: timestamp,
      done: true,
    });

    if (idempotencyKey) {
      db.idempotencyCache[idempotencyKey] = order;
    }
    db.logs.unshift({
      id: `LOG-${Date.now()}`,
      actor: actor || 'driver',
      action: 'P0_DELIVERY_CONFIRMED',
      detail: `${order.id} marked delivered (${order.idempotencyKey})`,
      timestamp,
    });
    saveDb(db);
    return jsonResponse({ order, deduplicated: false });
  }

  // Photos (P2)
  if (pathname === '/api/photos' && method === 'GET') {
    return jsonResponse({ photos: db.photos });
  }

  if (pathname === '/api/photos' && method === 'POST') {
    const photo = {
      id: `POD-${900 + db.photos.length + 1}`,
      orderId: body?.orderId || 'SA-8401',
      capturedBy: body?.capturedBy || 'Field Operator',
      caption: (body?.caption || 'Proof of delivery capture').trim(),
      timestamp: new Date().toISOString(),
      status: 'uploaded',
      fullBytes: Number(body?.fullBytes) || 0,
      tinyBytes: Number(body?.tinyBytes) || 0,
      fullUrl: body?.fullUrl || '',
      tinyUrl: body?.tinyUrl || '',
    };
    db.photos.unshift(photo);
    db.logs.unshift({
      id: `LOG-${Date.now()}`,
      actor: body?.capturedBy || 'driver',
      action: 'POD_UPLOADED',
      detail: `${photo.id} attached to ${photo.orderId} (${Math.round(photo.fullBytes / 1024)} KB)`,
      timestamp: photo.timestamp,
    });
    saveDb(db);
    return jsonResponse({ photo }, 201);
  }

  // Audit logs (P2)
  if (pathname === '/api/logs' && method === 'GET') {
    return jsonResponse({ logs: db.logs.slice(0, 40) });
  }

  if (pathname === '/api/logs' && method === 'POST') {
    const entry = {
      id: `LOG-${Date.now()}`,
      actor: body?.actor || 'system',
      action: body?.action || 'EVENT',
      detail: body?.detail || '',
      timestamp: new Date().toISOString(),
    };
    db.logs.unshift(entry);
    saveDb(db);
    return jsonResponse({ entry }, 201);
  }

  // Isolated A/B Benchmark results (never mixed with pod_photos)
  if (pathname === '/api/benchmarks' && method === 'GET') {
    return jsonResponse({ benchmarks: db.abBenchmarks || [] });
  }

  if (pathname === '/api/benchmarks' && method === 'POST') {
    db.abBenchmarks = db.abBenchmarks || [];
    const entry = {
      id: `AB-${Date.now()}`,
      ...(body || {}),
      createdAt: new Date().toISOString(),
    };
    db.abBenchmarks.unshift(entry);
    db.abBenchmarks = db.abBenchmarks.slice(0, 20);
    saveDb(db);
    return jsonResponse({ benchmark: entry }, 201);
  }

  return jsonResponse({ error: `Unknown API route: ${pathname}` }, 404);
}

/**
 * Single mock transport entry point.
 * All /api/* traffic passes through this function and reads chaos simulator settings.
 */
export async function mockTransport(input, init = {}, nativeFetch = null) {
  const urlStr = typeof input === 'string' ? input : input?.url || '';
  const method = (init?.method || (typeof input !== 'string' && input?.method) || 'GET').toUpperCase();
  const parsedUrl = new URL(urlStr, window.location.origin);

  const remoteBase = typeof window !== 'undefined' ? window.SIGNAL_AHEAD_API_BASE : '';
  const chaos = chaosProvider();

  if (remoteBase && nativeFetch && parsedUrl.pathname !== '/api/ping' && chaos.mode === 'live') {
    try {
      const res = await nativeFetch(`${remoteBase.replace(/\/$/, '')}${parsedUrl.pathname}`, {
        method,
        headers: init?.headers || { 'Content-Type': 'application/json' },
        body: init?.body,
      });
      if (res.status < 500) return res;
    } catch {
      // Fallback cleanly to local offline/mock DB on network or 5xx error
    }
  }

  const baseLatency = Math.max(0, Number(chaos.latencyMs) || 0);
  const jitter = Math.max(0, Number(chaos.jitterMs) || 0);
  const delay = baseLatency + Math.random() * jitter;

  await sleep(delay);

  if (chaos.blackout) {
    throw new TypeError('NetworkError: Simulated network blackout');
  }

  if (chaos.failureRate > 0 && Math.random() < chaos.failureRate) {
    throw new TypeError('NetworkError: Simulated packet drop');
  }

  return handleApiRoute(parsedUrl.pathname, method, init);
}

let mockInstalled = false;

export function installMockApi() {
  if (mockInstalled || typeof window === 'undefined') return;
  mockInstalled = true;
  const underlyingFetch = window.fetch.bind(window);

  window.fetch = async (input, init = {}) => {
    const urlStr = typeof input === 'string' ? input : input?.url || '';
    let parsed = null;
    try {
      parsed = new URL(urlStr, window.location.origin);
    } catch {
      parsed = null;
    }

    if (parsed && parsed.origin === window.location.origin && parsed.pathname.startsWith('/api/')) {
      return mockTransport(input, init, underlyingFetch);
    }

    return underlyingFetch(input, init);
  };
}

export function resetMockDb() {
  db = createSeedDb();
  ensureSeedPhotoPreviews();
  saveDb(db);
}
