/**
 * Signal Ahead! — WebPulse Telemetry Probe (telemetry-probe.js)
 * Combines navigator.connection (when available) with active micro-pings
 * (HEAD /api/ping in simulated presets, or HEAD assets/hero-low.webp in Live mode).
 * Computes EWMA RTT, short-term RTT slope, jitter variance, and 10-15s ahead projection.
 * Tracks honest evaluation metrics separately: precision, recall, falsePositives,
 * missedEvents, and average lead time.
 */

import {
  SIGNAL_STATES,
  getState,
  pushRttSample,
  setSignal,
  updateCounters,
} from '../state.js';

const PROBE_INTERVAL_MS = 1000;
const PREDICTION_HORIZON_SEC = 12;
const DEGRADED_RTT_MS = 420;
const HEALTHY_RECOVER_RTT_MS = 210;
const PREDICTED_RTT_MS = 285;
const MIN_SLOPE_MS_PER_SEC = 10;
const REQUIRED_RISING_STREAK = 3;
const REQUIRED_HEALTHY_STREAK = 3;
const LEAD_WINDOW_MIN_MS = 2500;
const LEAD_WINDOW_MAX_MS = 18000;

let probeTimer = null;
let running = false;

let ewmaRtt = null;
let ewmaJitter = 0;
let rttWindow = [];
let recentDegradedFlags = [];
let pendingPrediction = null;
let degradedActiveSince = null;
let healthyStreak = 0;
let risingSlopeStreak = 0;

let truePositives = 0;
let falsePositives = 0;
let missedEvents = 0;
let leadTimesSec = [];

export function resetProbeMetrics() {
  ewmaRtt = null;
  ewmaJitter = 0;
  rttWindow = [];
  recentDegradedFlags = [];
  pendingPrediction = null;
  degradedActiveSince = null;
  healthyStreak = 0;
  risingSlopeStreak = 0;
  truePositives = 0;
  falsePositives = 0;
  missedEvents = 0;
  leadTimesSec = [];
  updateCounters({
    precision: null,
    recall: null,
    falsePositives: 0,
    missedEvents: 0,
    avgLeadTimeSec: null,
  });
}

function publishMetrics() {
  const precision =
    truePositives + falsePositives > 0
      ? Math.round((truePositives / (truePositives + falsePositives)) * 100)
      : null;
  const recall =
    truePositives + missedEvents > 0
      ? Math.round((truePositives / (truePositives + missedEvents)) * 100)
      : null;
  const avgLeadTimeSec =
    leadTimesSec.length > 0
      ? Number((leadTimesSec.reduce((a, b) => a + b, 0) / leadTimesSec.length).toFixed(1))
      : null;

  updateCounters({
    precision,
    recall,
    falsePositives,
    missedEvents,
    avgLeadTimeSec,
    truePositives,
    evaluatedPredictions: truePositives + falsePositives + missedEvents,
  });
}

function computeSlopeMsPerSec(samples) {
  if (samples.length < 3) return 0;
  const n = samples.length;
  const t0 = samples[0].t;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;

  for (const s of samples) {
    const x = (s.t - t0) / 1000;
    const y = s.rtt;
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumXX += x * x;
  }

  const denom = n * sumXX - sumX * sumX;
  if (Math.abs(denom) < 1e-6) return 0;
  return (n * sumXY - sumX * sumY) / denom;
}

function getNetworkInformationHint() {
  const conn = navigator?.connection || navigator?.mozConnection || navigator?.webkitConnection;
  if (!conn) return { effectiveType: null, rtt: null, downlink: null };
  return {
    effectiveType: conn.effectiveType || null,
    rtt: typeof conn.rtt === 'number' ? conn.rtt : null,
    downlink: typeof conn.downlink === 'number' ? conn.downlink : null,
  };
}

async function runSingleProbe() {
  const state = getState();
  const isLive = state.preset === 'live';
  const targetUrl = isLive
    ? `assets/hero-low.webp?probe=${Date.now()}`
    : `/api/ping?t=${Date.now()}`;

  const startedAt = performance.now();
  let measuredRtt = 0;
  let failed = false;

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2400);
    const res = await fetch(targetUrl, {
      method: 'HEAD',
      cache: 'no-store',
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    measuredRtt = Math.round(performance.now() - startedAt);
    if (!res.ok && res.status !== 204) {
      failed = true;
    }
  } catch {
    failed = true;
    measuredRtt = Math.round(Math.max(1200, performance.now() - startedAt));
  }

  const now = Date.now();
  const prevEwma = ewmaRtt ?? measuredRtt;
  const diff = Math.abs(measuredRtt - prevEwma);
  ewmaRtt = ewmaRtt === null ? measuredRtt : prevEwma * 0.65 + measuredRtt * 0.35;
  ewmaJitter = ewmaJitter * 0.7 + diff * 0.3;

  rttWindow.push({ t: now, rtt: failed ? Math.max(measuredRtt, 1100) : measuredRtt });
  if (rttWindow.length > 8) {
    rttWindow.shift();
  }

  const slope = computeSlopeMsPerSec(rttWindow);
  if (slope >= MIN_SLOPE_MS_PER_SEC && !failed) {
    risingSlopeStreak += 1;
  } else {
    risingSlopeStreak = 0;
  }
  const netInfo = getNetworkInformationHint();
  const connPenalty =
    netInfo.effectiveType === '2g' || netInfo.effectiveType === 'slow-2g' ? 140 : 0;

  const projectedRtt = Math.round(
    Math.max(
      ewmaRtt,
      ewmaRtt + Math.max(0, slope) * PREDICTION_HORIZON_SEC + ewmaJitter * 0.7 + connPenalty
    )
  );

  // Require 2 of the last 3 probes to be degraded/failed; isolated single drop never flips signal
  const isSampleDegraded = failed || measuredRtt >= DEGRADED_RTT_MS || navigator.onLine === false;
  recentDegradedFlags.push(isSampleDegraded);
  if (recentDegradedFlags.length > 3) {
    recentDegradedFlags.shift();
  }
  const degradedCount = recentDegradedFlags.filter(Boolean).length;
  const isObservedDegraded = degradedCount >= 2;

  const isSlopeWarning = projectedRtt >= PREDICTED_RTT_MS && risingSlopeStreak >= REQUIRED_RISING_STREAK;
  const isCongestedWarning = ewmaRtt >= 235 && ewmaJitter >= 20;
  const isEarlyWarning =
    !isObservedDegraded &&
    (isSlopeWarning ||
      isCongestedWarning ||
      netInfo.effectiveType === '2g' ||
      netInfo.effectiveType === 'slow-2g');

  let nextSignal = state.signal;

  if (isObservedDegraded) {
    healthyStreak = 0;
    if (degradedActiveSince === null) {
      degradedActiveSince = now;
      // Honest prediction verification on entering degraded state
      if (pendingPrediction) {
        const leadMs = now - pendingPrediction.startedAt;
        if (leadMs >= LEAD_WINDOW_MIN_MS && leadMs <= LEAD_WINDOW_MAX_MS) {
          truePositives += 1;
          leadTimesSec.push(leadMs / 1000);
        } else if (leadMs < LEAD_WINDOW_MIN_MS) {
          missedEvents += 1;
        } else {
          falsePositives += 1;
          missedEvents += 1;
        }
        pendingPrediction = null;
        publishMetrics();
      } else {
        // Sudden unpredicted degradation (e.g. Sudden Blackout)
        missedEvents += 1;
        publishMetrics();
      }
    }
    nextSignal = SIGNAL_STATES.DEGRADED;
  } else if (isEarlyWarning) {
    healthyStreak = 0;
    degradedActiveSince = null;
    if (isSlopeWarning && !pendingPrediction && state.signal === SIGNAL_STATES.HEALTHY) {
      pendingPrediction = { startedAt: now, predictedRtt: projectedRtt };
    }
    nextSignal = SIGNAL_STATES.PREDICTED;
  } else {
    degradedActiveSince = null;
    // Hysteresis: return to healthy only after 3 consecutive clean low-RTT probes
    if (!isSampleDegraded && ewmaRtt <= HEALTHY_RECOVER_RTT_MS) {
      healthyStreak += 1;
    } else {
      healthyStreak = 0;
    }
    // Expire pending prediction as false positive if window passes with no drop
    if (pendingPrediction && now - pendingPrediction.startedAt > LEAD_WINDOW_MAX_MS) {
      falsePositives += 1;
      pendingPrediction = null;
      publishMetrics();
    }
    if (healthyStreak >= REQUIRED_HEALTHY_STREAK || state.signal === SIGNAL_STATES.HEALTHY) {
      nextSignal = SIGNAL_STATES.HEALTHY;
    }
  }

  pushRttSample({
    t: now,
    actual: measuredRtt,
    predicted: projectedRtt,
    slope: Number(slope.toFixed(1)),
    jitter: Math.round(ewmaJitter),
    failed,
    signal: nextSignal,
  });

  if (nextSignal !== state.signal) {
    setSignal(nextSignal);
  }
}

export function startTelemetryProbe() {
  if (running) return;
  running = true;

  const loop = async () => {
    if (!running) return;
    await runSingleProbe();
    if (running) {
      probeTimer = setTimeout(loop, PROBE_INTERVAL_MS);
    }
  };

  loop();
}

export function stopTelemetryProbe() {
  running = false;
  if (probeTimer) {
    clearTimeout(probeTimer);
    probeTimer = null;
  }
}

export async function triggerImmediateProbe() {
  return runSingleProbe();
}
