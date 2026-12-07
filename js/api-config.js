/**
 * Signal Ahead! — API Route Priority Classification
 * Explicitly maps every backend/mock endpoint to a WebPulse tier or dedicated probe path.
 * Pages must never import js/webpulse/* directly; pulse-scheduler reads this configuration.
 */

export const PRIORITY_TIERS = Object.freeze({
  P0: 'P0',
  P1: 'P1',
  P2: 'P2',
  PROBE: 'probe',
});

export const ROUTE_POLICIES = Object.freeze([
  {
    pattern: /^\/api\/ping(?:$|\?)/,
    tier: PRIORITY_TIERS.PROBE,
    bypassScheduler: true,
    description: 'Dedicated telemetry micro-ping probe; bypasses scheduler/deferral.',
  },
  {
    pattern: /^\/api\/deliver(?:$|\?)/,
    tier: PRIORITY_TIERS.P0,
    methods: ['POST'],
    idempotent: true,
    durable: true,
    description: 'Critical delivery confirmation mutation; never dropped, persisted in IndexedDB.',
  },
  {
    pattern: /^\/api\/orders(?:$|\?)/,
    tier: PRIORITY_TIERS.P0,
    methods: ['POST', 'PATCH'],
    idempotent: true,
    durable: true,
    description: 'Order creation or instruction mutation.',
  },
  {
    pattern: /^\/api\/orders(?:$|\?)/,
    tier: PRIORITY_TIERS.P1,
    methods: ['GET'],
    description: 'Order list read; adaptive refresh.',
  },
  {
    pattern: /^\/api\/trucks(?:$|\/|\?)/,
    tier: PRIORITY_TIERS.P1,
    description: 'Live fleet telemetry; adaptive polling & coalescing.',
  },
  {
    pattern: /^\/api\/photos(?:$|\?)/,
    tier: PRIORITY_TIERS.P2,
    deferrable: true,
    description: 'Proof-of-delivery photo operations; deferred during predicted/degraded states.',
  },
  {
    pattern: /^\/api\/logs(?:$|\?)/,
    tier: PRIORITY_TIERS.P2,
    deferrable: true,
    description: 'Diagnostic & audit log writes; deferred/batched during degradation.',
  },
  {
    pattern: /^\/api\/benchmarks(?:$|\?)/,
    tier: PRIORITY_TIERS.P2,
    deferrable: true,
    description: 'Standard vs. WebPulse A/B benchmark persistence (isolated from POD photos).',
  },
  {
    pattern: /^\/api\/telemetry(?:$|\?)/,
    tier: PRIORITY_TIERS.P2,
    deferrable: true,
    description: 'Telemetry prediction accuracy snapshot persistence.',
  },
]);

export function classifyApiRequest(url, method = 'GET') {
  const normalizedMethod = String(method || 'GET').toUpperCase();
  let pathname = url;
  try {
    pathname = new URL(url, window.location.origin).pathname;
  } catch {
    pathname = String(url || '');
  }

  for (const rule of ROUTE_POLICIES) {
    if (!rule.pattern.test(pathname)) continue;
    if (rule.methods && !rule.methods.includes(normalizedMethod)) continue;
    return {
      pathname,
      method: normalizedMethod,
      ...rule,
    };
  }

  return {
    pathname,
    method: normalizedMethod,
    tier: PRIORITY_TIERS.P1,
    description: 'Default important route.',
  };
}
