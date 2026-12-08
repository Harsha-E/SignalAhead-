/**
 * Signal Ahead! — WebPulse Telemetry Probe (telemetry-probe.js)
 * Combines navigator.connection (when available) with active micro-pings
 * (HEAD /api/ping in simulated presets, or HEAD assets/hero-low.webp in Live mode).
 * Uses Holt's Double Exponential Smoothing (DES) + Kalman-inspired adaptive gain
 * to project RTT 15 seconds ahead and track precision, recall, FP, missed events,
 * and average lead time.
 */

import {
  SIGNAL_STATES,
  getState,
  pushRttSample,
  setSignal,
  updateCounters,
} from '../state.js';

const PROBE_INTERVAL_MS = 1000;
const PREDICTION_HORIZON_SEC = 15;
const DEGRADED_RTT_MS = 420;
const HEALTHY_RECOVER_RTT_MS = 210;
const PREDICTED_RTT_MS = 275;
const MIN_SLOPE_MS_PER_SEC = 9;
const REQUIRED_RISING_STREAK = 2;
const REQUIRED_HEALTHY_STREAK = 3;
const LEAD_WINDOW_MIN_MS = 2500;
const LEAD_WINDOW_MAX_MS = 22000;

let probeTimer = null;
let running = false;

let levelRtt = null;
let trendMsPerSec = 0;
let lastSampleTime = null;
let ewmaJitter = 0;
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
  levelRtt = null;
  trendMsPerSec = 0;
  lastSampleTime = null;
  ewmaJitter = 0;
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

export function getProbeDiagnostics() {
  return {
    running,
    levelRtt: levelRtt !== null ? Math.round(levelRtt) : null,
    trendMsPerSec: Number(trendMsPerSec.toFixed(2)),
    ewmaJitter: Math.round(ewmaJitter),
    risingSlopeStreak,
    healthyStreak,
    predictionHorizonSec: PREDICTION_HORIZON_SEC,
    pendingPrediction: pendingPrediction ? { ...pendingPrediction } : null,
  };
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
  const sampleRtt = failed ? Math.max(measuredRtt, 1100) : measuredRtt;

  if (levelRtt === null || lastSampleTime === null) {
    levelRtt = sampleRtt;
    trendMsPerSec = 0;
    ewmaJitter = 0;
    lastSampleTime = now;
  } else {
    const dtSec = Math.max(0.25, Math.min(5, (now - lastSampleTime) / 1000));
    const prevForecast = levelRtt + trendMsPerSec * dtSec;
    const innovation = sampleRtt - prevForecast;
    const absInnovation = Math.abs(innovation);

    // Kalman-inspired adaptive gain: boost alpha/beta on sudden ramp onset
    const adaptiveBoost = !failed && absInnovation > Math.max(25, ewmaJitter * 2);
    const alpha = adaptiveBoost ? 0.68 : 0.35;
    const beta = adaptiveBoost ? 0.45 : 0.2;

    const prevLevel = levelRtt;
    levelRtt = alpha * sampleRtt + (1 - alpha) * prevForecast;
    const instantSlope = (levelRtt - prevLevel) / dtSec;
    trendMsPerSec = failed
      ? trendMsPerSec * 0.5
      : beta * instantSlope + (1 - beta) * trendMsPerSec;

    ewmaJitter = ewmaJitter * 0.7 + absInnovation * 0.3;
    lastSampleTime = now;
  }

  const slope = trendMsPerSec;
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
      levelRtt,
      levelRtt + Math.max(0, slope) * PREDICTION_HORIZON_SEC + ewmaJitter * 0.7 + connPenalty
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
  const isCongestedWarning = levelRtt >= 235 && ewmaJitter >= 20;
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
    if (!isSampleDegraded && levelRtt <= HEALTHY_RECOVER_RTT_MS) {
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
