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
        return json({ trucks: await res.json() }, res.status, cors);
      }

      if (pathname === '/api/orders' && request.method === 'GET') {
        const res = await supabaseFetch(env, 'orders?order=created_at.desc');
        return json({ orders: await res.json() }, res.status, cors);
      }

      if (pathname === '/api/orders' && request.method === 'POST') {
        const body = await request.json();
        const res = await supabaseFetch(env, 'orders', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        return json({ order: (await res.json())[0] }, res.status, cors);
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
        return json({ ok: res.ok, order: (await res.json())[0] }, res.status, cors);
      }

      if (pathname === '/api/photos' && request.method === 'GET') {
        const res = await supabaseFetch(env, 'pod_photos?order=created_at.desc');
        return json({ photos: await res.json() }, res.status, cors);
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
        return json({ photo: (await res.json())[0] }, res.status, cors);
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

      return json({ error: 'Route not found' }, 404, cors);
    } catch (err) {
      return json({ error: err?.message || 'Proxy error' }, 500, cors);
    }
  },
};
