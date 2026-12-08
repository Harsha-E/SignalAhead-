/**
 * Signal Ahead! — Cloudflare Worker API Proxy for Supabase
 * Keeps SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY completely off GitHub Pages.
 */

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGIN || '*').split(',').map((s) => s.trim());
  const isLocal = origin.startsWith('http://127.0.0.1') || origin.startsWith('http://localhost');
  const allowOrigin =
    allowed.includes('*') || allowed.includes(origin) || isLocal
      ? origin || '*'
      : allowed[0];

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Idempotency-Key',
    'Vary': 'Origin',
  };
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function mapTruckRow(row) {
  if (!row) return row;
  return {
    id: row.id,
    driver: row.driver,
    routeName: row.route_name,
    progress: Number(row.progress ?? 0.1),
    speedKmh: Number(row.speed_kmh ?? 58),
    status: row.status,
    signalDbm: Number(row.signal_dbm ?? -68),
    activeOrderId: row.active_order_id,
    etaMinutes: Number(row.eta_minutes ?? 10),
    nextStop: row.next_stop,
  };
}

function mapOrderRow(row) {
  if (!row) return row;
  return {
    id: row.id,
    customer: row.customer,
    destination: row.destination,
    serviceTier: row.service_tier,
    weightKg: Number(row.weight_kg ?? 2.5),
    assignedTruck: row.assigned_truck,
    status: row.status,
    eta: row.eta,
    etaMinutes: Number(row.eta_minutes ?? 12),
    instructions: row.instructions || '',
    p0SyncState: row.p0_sync_state || 'confirmed',
    idempotencyKey: row.idempotency_key || null,
    deliveredAt: row.delivered_at || null,
    milestones: Array.isArray(row.milestones) ? row.milestones : [],
  };
}

function mapPhotoRow(row) {
  if (!row) return row;
  return {
    id: row.id,
    orderId: row.order_id,
    capturedBy: row.captured_by,
    caption: row.caption,
    timestamp: row.created_at,
    status: row.status,
    fullBytes: Number(row.full_bytes ?? 0),
    tinyBytes: Number(row.tiny_bytes ?? 0),
    fullUrl: row.full_url,
    tinyUrl: row.tiny_url,
  };
}

async function supabaseFetch(env, path, options = {}) {
  const url = `${env.SUPABASE_URL.replace(/\/$/, '')}/rest/v1/${path}`;
  return fetch(url, {
    ...options,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: options.prefer || 'return=representation',
      ...(options.headers || {}),
    },
  });
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === '/api/ping') {
      return new Response(null, { status: 204, headers: cors });
    }

    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
      return json({ error: 'Worker secrets not configured' }, 503, cors);
    }

    try {
      if (pathname === '/api/trucks' && request.method === 'GET') {
        const res = await supabaseFetch(env, 'trucks?order=id.asc');
        const rows = await res.json();
        return json({ trucks: Array.isArray(rows) ? rows.map(mapTruckRow) : [] }, res.status, cors);
      }

      if (pathname === '/api/trucks/reassign' && request.method === 'POST') {
        const body = await request.json();
        const { orderId, truckId } = body || {};
        if (!orderId || !truckId) {
          return json({ error: 'orderId and truckId are required' }, 400, cors);
        }
        const [orderRes, truckRes] = await Promise.all([
          supabaseFetch(env, `orders?id=eq.${encodeURIComponent(orderId)}`, {
            method: 'PATCH',
            body: JSON.stringify({ assigned_truck: truckId }),
          }),
          supabaseFetch(env, `trucks?id=eq.${encodeURIComponent(truckId)}`, {
            method: 'PATCH',
            body: JSON.stringify({ active_order_id: orderId }),
          }),
        ]);
        const orderRows = await orderRes.json();
        const truckRows = await truckRes.json();
        return json(
          { order: mapOrderRow(orderRows[0]), truck: mapTruckRow(truckRows[0]) },
          orderRes.ok && truckRes.ok ? 200 : 500,
          cors
        );
      }

      if (pathname === '/api/orders' && request.method === 'GET') {
        const res = await supabaseFetch(env, 'orders?order=created_at.desc');
        const rows = await res.json();
        return json({ orders: Array.isArray(rows) ? rows.map(mapOrderRow) : [] }, res.status, cors);
      }

      if (pathname === '/api/orders' && request.method === 'POST') {
        const body = await request.json();
        const payload = {
          id: body.id || `SA-${Date.now().toString().slice(-4)}`,
          customer: body.customer || 'Walk-in Customer',
          destination: body.destination || 'Canyon Corridor',
          service_tier: body.serviceTier || 'Priority Express',
          weight_kg: Number(body.weightKg) || 2.5,
          assigned_truck: body.assignedTruck || 'TRK-01',
          status: body.status || 'in-transit',
          eta: body.eta || 'Pending',
          eta_minutes: Number(body.etaMinutes) || 15,
          instructions: body.instructions || '',
          p0_sync_state: 'confirmed',
          idempotency_key: body.idempotencyKey || null,
          milestones: Array.isArray(body.milestones) ? body.milestones : [],
        };
        const res = await supabaseFetch(env, 'orders', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        const rows = await res.json();
        return json({ order: mapOrderRow(rows[0]) }, res.status, cors);
      }

      if (pathname === '/api/orders' && request.method === 'PATCH') {
        const body = await request.json();
        if (!body?.orderId) {
          return json({ error: 'orderId is required' }, 400, cors);
        }
        const res = await supabaseFetch(env, `orders?id=eq.${encodeURIComponent(body.orderId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ instructions: String(body.instructions || '').trim() }),
        });
        const rows = await res.json();
        return json({ order: mapOrderRow(rows[0]) }, res.status, cors);
      }

      if (pathname === '/api/deliver' && request.method === 'POST') {
        const body = await request.json();
        const id = body.orderId || body.o;
        const idemKey = body.idempotencyKey || body.k || null;
        const res = await supabaseFetch(env, `orders?id=eq.${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: 'delivered',
            eta: 'Delivered',
            eta_minutes: 0,
            p0_sync_state: 'confirmed',
            idempotency_key: idemKey,
            delivered_at: new Date().toISOString(),
          }),
        });
        const rows = await res.json();
        return json({ ok: res.ok, order: mapOrderRow(rows[0]) }, res.status, cors);
      }

      if (pathname === '/api/photos' && request.method === 'GET') {
        const res = await supabaseFetch(env, 'pod_photos?order=created_at.desc');
        const rows = await res.json();
        return json({ photos: Array.isArray(rows) ? rows.map(mapPhotoRow) : [] }, res.status, cors);
      }

      if (pathname === '/api/photos' && request.method === 'POST') {
        const body = await request.json();
        // Strictly allow only POD photo fields — never benchmark payloads
        const payload = {
          id: body.id || `POD-${Date.now().toString().slice(-4)}`,
          order_id: body.orderId,
          captured_by: body.capturedBy || 'Dispatcher',
          caption: body.caption || 'Proof of delivery capture',
          status: 'uploaded',
          full_bytes: Number(body.fullBytes) || 0,
          tiny_bytes: Number(body.tinyBytes) || 0,
          full_url: body.fullUrl,
          tiny_url: body.tinyUrl,
        };
        const res = await supabaseFetch(env, 'pod_photos', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        const rows = await res.json();
        return json({ photo: mapPhotoRow(rows[0]) }, res.status, cors);
      }

      if (pathname === '/api/logs' && request.method === 'GET') {
        const res = await supabaseFetch(env, 'audit_logs?order=created_at.desc&limit=40');
        const rows = await res.json();
        const logs = Array.isArray(rows)
          ? rows.map((r) => ({
              id: r.id,
              actor: r.actor,
              action: r.action,
              detail: r.detail,
              timestamp: r.created_at,
            }))
          : [];
        return json({ logs }, res.status, cors);
      }

      if (pathname === '/api/logs' && request.method === 'POST') {
        const body = await request.json();
        const payload = {
          id: body.id || `LOG-${Date.now()}`,
          actor: body.actor || 'system',
          action: body.action || 'EVENT',
          detail: body.detail || '',
        };
        const res = await supabaseFetch(env, 'audit_logs', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        const rows = await res.json();
        return json({ entry: rows[0] }, res.status, cors);
      }

      if (pathname === '/api/benchmarks' && request.method === 'POST') {
        const body = await request.json();
        const res = await supabaseFetch(env, 'ab_benchmarks', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        return json({ benchmark: (await res.json())[0] }, res.status, cors);
      }

      if (pathname === '/api/telemetry' && request.method === 'POST') {
        const body = await request.json();
        const res = await supabaseFetch(env, 'telemetry_logs', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        return json({ log: (await res.json())[0] }, res.status, cors);
      }

      if (pathname === '/api/tts' && request.method === 'POST') {
        if (!env.ELEVENLABS_API_KEY) {
          return json({ error: 'ELEVENLABS_API_KEY secret not configured' }, 503, cors);
        }
        const body = await request.json();
        const text = String(body?.text || '').trim().slice(0, 600);
        if (!text) {
          return json({ error: 'text is required' }, 400, cors);
        }
        const voiceId = env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM';
        const ttsRes = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
          {
            method: 'POST',
            headers: {
              'xi-api-key': env.ELEVENLABS_API_KEY,
              'Content-Type': 'application/json',
              Accept: 'audio/mpeg',
            },
            body: JSON.stringify({
              text,
              model_id: 'eleven_turbo_v2_5',
              voice_settings: { stability: 0.55, similarity_boost: 0.75 },
            }),
          }
        );
        if (!ttsRes.ok) {
          return json({ error: 'ElevenLabs TTS upstream error' }, ttsRes.status, cors);
        }
        return new Response(ttsRes.body, {
          status: 200,
          headers: {
            'Content-Type': 'audio/mpeg',
            'Cache-Control': 'public, max-age=3600',
            ...cors,
          },
        });
      }

      return json({ error: 'Route not found' }, 404, cors);
    } catch (err) {
      return json({ error: err?.message || 'Proxy error' }, 500, cors);
    }
  },
};
