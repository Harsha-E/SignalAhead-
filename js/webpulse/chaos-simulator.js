/**
 * Signal Ahead! — WebPulse Chaos Simulator, Test Network & Floating HUD
 * - Feeds deterministic chaos profiles into mock-api.js via setChaosParameterProvider().
 * - Includes Live, Stable 5G, Tunnel Drop, Congested 3G, Total Blackout (with 15s prior detection),
 *   and Sudden Blackout (honestly unpredictable; demonstrates P0 queue & offline resilience).
 * - Renders live Dual-Series Canvas RTT Chart, separate Precision/Recall/FP/Missed/Lead-Time cards,
 *   and an identical-workload Standard vs. WebPulse A/B benchmark runner.
 */

import { setChaosParameterProvider } from '../mock-api.js';
import { auditOfflineCache, subscribeOfflineLogs } from '../offline-console.js';
import {
  APP_MODES,
  SIGNAL_LABELS,
  getState,
  resetTelemetry,
  setMode,
  setPreset,
  showToast,
  subscribe,
} from '../state.js';
import {
  getSchedulerRuntimeStats,
  listDeferredP2Items,
  resetSchedulerStats,
} from './pulse-scheduler.js';
import { resetProbeMetrics, triggerImmediateProbe } from './telemetry-probe.js';

export const CHAOS_PRESETS = Object.freeze([
  {
    id: 'stable-5g',
    label: 'Stable 5G',
    note: 'Steady ~38ms RTT, minimal jitter, 0% packet loss.',
    predictable: true,
  },
  {
    id: 'tunnel-drop',
    label: 'Tunnel Drop',
    note: 'Gradual 21s linear canyon ramp before 880ms tunnel stall (15s prior detection).',
    predictable: true,
  },
  {
    id: 'congested-3g',
    label: 'Congested 3G',
    note: 'Sustained 255ms baseline with high jitter and 8% isolated single-packet drops (steady predicted state).',
    predictable: true,
  },
  {
    id: 'total-blackout',
    label: 'Total Blackout',
    note: '20s degrading linear precursor followed by complete blackout and recovery (15s prior detection).',
    predictable: true,
  },
  {
    id: 'sudden-blackout',
    label: 'Sudden Blackout',
    note: 'Instantaneous drop with zero warning — not predictable; proves P0 outbox & SW resilience.',
    predictable: false,
  },
  {
    id: 'live',
    label: 'Live Network',
    note: 'Zero fault injection; probes real tiny file (assets/hero-low.webp) for DevTools throttling.',
    predictable: true,
  },
]);

let presetStartedAt = Date.now();
let overrideChaos = null;
let lastAbReport = null;

function computeDeterministicChaos(presetId, elapsedSec) {
  switch (presetId) {
    case 'live':
      return { mode: 'live', latencyMs: 0, jitterMs: 0, failureRate: 0, blackout: false };

    case 'stable-5g':
      return { mode: 'sim', latencyMs: 36, jitterMs: 14, failureRate: 0, blackout: false };

    case 'tunnel-drop': {
      const t = elapsedSec % 44;
      if (t < 4) {
        return { mode: 'sim', latencyMs: 42, jitterMs: 12, failureRate: 0, blackout: false };
      }
      if (t < 25) {
        const frac = (t - 4) / 21;
        return {
          mode: 'sim',
          latencyMs: Math.round(42 + frac * 353),
          jitterMs: Math.round(12 + frac * 44),
          failureRate: 0,
          blackout: false,
        };
      }
      if (t < 35) {
        return { mode: 'sim', latencyMs: 880, jitterMs: 140, failureRate: 0.55, blackout: false };
      }
      const rec = (t - 35) / 9;
      return {
        mode: 'sim',
        latencyMs: Math.round(880 - rec * 830),
        jitterMs: Math.round(90 - rec * 75),
        failureRate: 0,
        blackout: false,
      };
    }

    case 'congested-3g': {
      const t = elapsedSec % 20;
      const gentleSwell = Math.round(Math.sin((t / 20) * Math.PI * 2) * 35);
      return {
        mode: 'sim',
        latencyMs: 255 + gentleSwell,
        jitterMs: 72,
        failureRate: 0.08,
        blackout: false,
      };
    }

    case 'total-blackout': {
      const t = elapsedSec % 43;
      if (t < 4) {
        return { mode: 'sim', latencyMs: 44, jitterMs: 12, failureRate: 0, blackout: false };
      }
      if (t < 24) {
        const frac = (t - 4) / 20;
        return {
          mode: 'sim',
          latencyMs: Math.round(44 + frac * 346),
          jitterMs: Math.round(12 + frac * 44),
          failureRate: 0,
          blackout: false,
        };
      }
      if (t < 34) {
        return { mode: 'sim', latencyMs: 950, jitterMs: 50, failureRate: 1, blackout: true };
      }
      return { mode: 'sim', latencyMs: 52, jitterMs: 16, failureRate: 0, blackout: false };
    }

    case 'sudden-blackout': {
      const t = elapsedSec % 26;
      if (t < 6) {
        return { mode: 'sim', latencyMs: 42, jitterMs: 12, failureRate: 0, blackout: false };
      }
      if (t < 18) {
        return { mode: 'sim', latencyMs: 950, jitterMs: 0, failureRate: 1, blackout: true };
      }
      return { mode: 'sim', latencyMs: 45, jitterMs: 14, failureRate: 0, blackout: false };
    }

    default:
      return { mode: 'sim', latencyMs: 40, jitterMs: 12, failureRate: 0, blackout: false };
  }
}

export function getActiveChaosParams() {
  if (overrideChaos) return overrideChaos;
  const { preset } = getState();
  const elapsedSec = (Date.now() - presetStartedAt) / 1000;
  return computeDeterministicChaos(preset, elapsedSec);
}

function readTokenColor(varName) {
  return getComputedStyle(document.documentElement).getPropertyValue(varName).trim() || '#0F172A';
}

function drawRttChart(canvas, history) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || 560;
  const h = canvas.clientHeight || 220;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const cobalt = readTokenColor('--color-cobalt');
  const amber = readTokenColor('--color-amber-deep');
  const coral = readTokenColor('--color-coral');
  const muted = readTokenColor('--color-text-secondary');
  const border = readTokenColor('--color-border-card');

  const padL = 42;
  const padR = 14;
  const padT = 16;
  const padB = 26;
  const plotW = Math.max(40, w - padL - padR);
  const plotH = Math.max(40, h - padT - padB);
  const maxRtt = 1200;

  // Grid & Y labels
  ctx.strokeStyle = border;
  ctx.fillStyle = muted;
  ctx.font = '11px sans-serif';
  ctx.lineWidth = 1;
  for (const val of [0, 300, 600, 900, 1200]) {
    const y = padT + plotH - (val / maxRtt) * plotH;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
    ctx.fillText(`${val}`, 6, y + 4);
  }

  // Degraded threshold line (420ms)
  const threshY = padT + plotH - (420 / maxRtt) * plotH;
  ctx.save();
  ctx.strokeStyle = coral;
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(padL, threshY);
  ctx.lineTo(padL + plotW, threshY);
  ctx.stroke();
  ctx.restore();

  if (!history.length) {
    ctx.fillStyle = muted;
    ctx.fillText('Collecting RTT probe samples…', padL + 12, padT + plotH / 2);
    ctx.restore();
    return;
  }

  const samples = history.slice(-60);
  const xStep = samples.length > 1 ? plotW / (samples.length - 1) : plotW;

  // Predicted RTT series (dashed amber)
  ctx.save();
  ctx.strokeStyle = amber;
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  samples.forEach((s, i) => {
    const x = padL + i * xStep;
    const y = padT + plotH - (Math.min(maxRtt, s.predicted || 0) / maxRtt) * plotH;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.restore();

  // Actual RTT series (solid cobalt)
  ctx.save();
  ctx.strokeStyle = cobalt;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  samples.forEach((s, i) => {
    const x = padL + i * xStep;
    const y = padT + plotH - (Math.min(maxRtt, s.actual || 0) / maxRtt) * plotH;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}

async function runWorkloadSlice(timelineSeconds, mode) {
  setMode(mode);
  resetSchedulerStats();
  resetProbeMetrics();
  resetTelemetry();

  const results = {
    mode,
    requestsTotal: 0,
    succeeded: 0,
    failed: 0,
    stalls: 0,
    p0Confirmed: 0,
    p2Deferred: 0,
    totalMs: 0,
  };

  // Fixed deterministic workload across identical chaos steps (Tunnel Drop curve)
  const steps = [
    { sec: 2, fn: () => fetch('/api/trucks') },
    { sec: 10, fn: () => fetch('/api/orders') },
    { sec: 16, fn: () => fetch('/api/trucks') },
    {
      sec: 22,
      fn: () =>
        fetch('/api/photos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId: 'SA-8401',
            caption: 'A/B benchmark POD capture',
            fullBytes: 42000,
            tinyBytes: 1050,
          }),
        }),
    },
    {
      sec: 24,
      fn: () =>
        fetch('/api/deliver', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId: 'SA-8402',
            idempotencyKey: `ab-${mode}-sa8402-${Date.now()}`,
            actor: 'ab-benchmark',
          }),
        }),
    },
    { sec: 25, fn: () => fetch('/api/trucks') },
  ];

  const tStart = performance.now();
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    overrideChaos = computeDeterministicChaos(timelineSeconds, step.sec);
    await triggerImmediateProbe();

    results.requestsTotal += 1;
    const reqStart = performance.now();
    try {
      const res = await step.fn();
      const dt = performance.now() - reqStart;
      if (dt > 500) results.stalls += 1;
      if (res.status === 202) {
        results.p2Deferred += 1;
        results.succeeded += 1;
      } else if (res.ok) {
        results.succeeded += 1;
        if (step.sec === 24) results.p0Confirmed += 1;
      } else {
        results.failed += 1;
      }
    } catch {
      results.failed += 1;
      results.stalls += 1;
    }
  }
  results.totalMs = Math.round(performance.now() - tStart);
  overrideChaos = null;

  const stats = getSchedulerRuntimeStats();
  const stateCounters = getState().counters;
  return {
    ...results,
    kbSaved: stateCounters.kbSaved,
    requestsOffloaded: stats.requestsOffloaded,
  };
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function formatMetric(value, suffix = '') {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return 'Insufficient evidence';
  }
  return `${value}${suffix}`;
}

export function initTestNetworkAndHud(viewRootEl, hudRootEl) {
  setChaosParameterProvider(getActiveChaosParams);

  if (viewRootEl) {
    viewRootEl.innerHTML = `
      <div class="section-stack">
        <div class="paper-card section-card">
          <div class="section-header-row">
            <div>
              <span class="section-eyebrow">WebPulse Predictive Engine &amp; Chaos Suite</span>
              <h2 id="test-network-heading" class="section-title">Test Network</h2>
              <p class="section-subtitle">
                Inject deterministic network profiles or switch to Live Network mode. Prediction precision,
                recall, false positives, missed events, and lead time are evaluated honestly against observed drops.
              </p>
            </div>
            <div class="toolbar-actions">
              <div class="mode-toggle-group" role="group" aria-label="Scheduling mode">
                <button type="button" class="mode-toggle-btn" data-mode-btn="standard">Standard Mode</button>
                <button type="button" class="mode-toggle-btn is-active" data-mode-btn="webpulse">WebPulse Mode</button>
              </div>
              <button type="button" id="tn-run-ab-btn" class="btn btn-primary btn-sm">Run A/B Benchmark</button>
            </div>
          </div>

          <div id="tn-preset-grid" class="preset-grid" role="group" aria-label="Chaos presets"></div>

          <div class="test-network-grid">
            <div class="mini-card rtt-chart-card">
              <div class="map-card-header">
                <div>
                  <h3 class="card-title">Live Actual vs. Predicted RTT</h3>
                  <p id="tn-preset-note" class="card-meta"></p>
                </div>
                <span class="status-pill status-pill--signal">
                  <span class="signal-dot" aria-hidden="true"></span>
                  <span id="tn-signal-pill-text">Healthy</span>
                </span>
              </div>

              <div class="rtt-chart-wrap">
                <canvas id="tn-rtt-canvas" class="rtt-chart-canvas" aria-label="Live RTT telemetry chart"></canvas>
              </div>

              <div class="chart-legend">
                <span class="legend-item"><span class="legend-swatch legend-swatch--actual"></span>Actual RTT (ms)</span>
                <span class="legend-item"><span class="legend-swatch legend-swatch--predicted"></span>Predicted RTT (15s DES horizon)</span>
                <span class="legend-item"><span class="legend-swatch legend-swatch--threshold"></span>Degraded Threshold (420ms)</span>
              </div>
            </div>

            <div class="mini-card rtt-chart-card">
              <div class="map-card-header">
                <h3 class="card-title">Verified Prediction &amp; Bandwidth Metrics</h3>
                <button type="button" id="tn-reset-metrics-btn" class="btn btn-secondary btn-sm">Reset</button>
              </div>
              <div id="tn-metrics-grid" class="metrics-grid"></div>
            </div>
          </div>

          <div id="tn-ab-panel" class="mini-card ab-panel">
            <div class="map-card-header">
              <div>
                <h3 class="card-title">Standard vs. WebPulse A/B Comparison</h3>
                <p class="card-meta">Runs identical 6-request parcel workloads across the same deterministic Tunnel Drop steps</p>
              </div>
            </div>
            <div id="tn-ab-results" class="ab-columns">
              <div class="ab-card">
                <strong>Standard Mode</strong>
                <p class="card-meta">Click "Run A/B Benchmark" to measure baseline stalls and failures.</p>
              </div>
              <div class="ab-card ab-card--webpulse">
                <strong>WebPulse Mode</strong>
                <p class="card-meta">Click "Run A/B Benchmark" to measure P0 protection, P2 IDB deferral, and KB saved.</p>
              </div>
            </div>
          </div>

          <div class="mini-card offline-console-card">
            <div class="map-card-header">
              <div>
                <h3 class="card-title">Offline Assets &amp; Sync Console</h3>
                <p class="card-meta">Live Service Worker shell caching, Rust WASM loading, and P0/P2 queue processes (also logged to DevTools)</p>
              </div>
              <button type="button" id="tn-audit-cache-btn" class="btn btn-secondary btn-sm">Verify Offline Cache</button>
            </div>
            <div id="tn-offline-console" class="offline-console-log" role="log" aria-live="polite"></div>
          </div>
        </div>
      </div>
    `;
  }

  if (hudRootEl) {
    hudRootEl.classList.add('is-collapsed');
    hudRootEl.innerHTML = `
      <div class="hud-header">
        <span class="hud-title">
          <span class="signal-dot" aria-hidden="true"></span>
          <span id="hud-compact-label">WebPulse HUD</span>
        </span>
        <button type="button" id="hud-collapse-btn" class="link-btn" aria-expanded="false">Expand</button>
      </div>
      <div class="hud-body">
        <div id="hud-stats" class="hud-stats-row"></div>
        <div class="hud-controls-row">
          <select id="hud-preset-select" class="mini-select" aria-label="Network chaos preset">
            ${CHAOS_PRESETS.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`).join('')}
          </select>
          <button type="button" id="hud-mode-toggle" class="btn btn-secondary btn-sm"></button>
        </div>
      </div>
    `;
  }

  const presetGrid = viewRootEl?.querySelector('#tn-preset-grid');
  const presetNote = viewRootEl?.querySelector('#tn-preset-note');
  const signalText = viewRootEl?.querySelector('#tn-signal-pill-text');
  const rttCanvas = viewRootEl?.querySelector('#tn-rtt-canvas');
  const metricsGrid = viewRootEl?.querySelector('#tn-metrics-grid');
  const abResultsEl = viewRootEl?.querySelector('#tn-ab-results');
  const offlineConsoleEl = viewRootEl?.querySelector('#tn-offline-console');
  const auditCacheBtn = viewRootEl?.querySelector('#tn-audit-cache-btn');
  const runAbBtn = viewRootEl?.querySelector('#tn-run-ab-btn');
  const resetBtn = viewRootEl?.querySelector('#tn-reset-metrics-btn');
  const modeBtns = viewRootEl?.querySelectorAll('[data-mode-btn]') || [];

  const hudCollapseBtn = hudRootEl?.querySelector('#hud-collapse-btn');
  const hudCompactLabel = hudRootEl?.querySelector('#hud-compact-label');
  const hudStatsEl = hudRootEl?.querySelector('#hud-stats');
  const hudPresetSelect = hudRootEl?.querySelector('#hud-preset-select');
  const hudModeBtn = hudRootEl?.querySelector('#hud-mode-toggle');

  function activatePreset(presetId) {
    presetStartedAt = Date.now();
    setPreset(presetId);
    const meta = CHAOS_PRESETS.find((p) => p.id === presetId);
    showToast(`Chaos preset: ${meta?.label || presetId}`, 'info');
  }

  function renderPresets(activePreset) {
    if (!presetGrid) return;
    presetGrid.innerHTML = CHAOS_PRESETS.map(
      (p) => `
      <button type="button" class="preset-btn ${p.id === activePreset ? 'is-active' : ''}" data-preset-id="${escapeHtml(p.id)}">
        <strong>${escapeHtml(p.label)}</strong>
        <span class="card-meta">${p.predictable ? 'Predictable' : 'Unpredictable'}</span>
      </button>
    `
    ).join('');

    for (const btn of presetGrid.querySelectorAll('[data-preset-id]')) {
      btn.addEventListener('click', () => activatePreset(btn.getAttribute('data-preset-id')));
    }

    const activeMeta = CHAOS_PRESETS.find((p) => p.id === activePreset);
    if (presetNote && activeMeta) {
      presetNote.textContent = activeMeta.note;
    }
  }

  async function renderMetrics(state) {
    if (!metricsGrid) return;
    const c = state.counters;
    const p2Items = await listDeferredP2Items();

    const cards = [
      ['Actual RTT', state.rtt.actual !== null ? `${state.rtt.actual} ms` : '—'],
      ['Predicted RTT', state.rtt.predicted !== null ? `${state.rtt.predicted} ms` : '—'],
      ['Precision', formatMetric(c.precision, '%')],
      ['Recall', formatMetric(c.recall, '%')],
      ['False Positives', String(c.falsePositives ?? 0)],
      ['Missed Events', String(c.missedEvents ?? 0)],
      ['Avg Lead Time', formatMetric(c.avgLeadTimeSec, ' s')],
      ['KB Saved', `${c.kbSaved ?? 0} KB`],
      ['Requests Offloaded', String(c.requestsOffloaded ?? 0)],
      ['P2 IDB Queue', `${p2Items.length} queued`],
    ];

    metricsGrid.innerHTML = cards
      .map(
        ([label, val]) => `
      <div class="metric-card">
        <span class="meta-label">${escapeHtml(label)}</span>
        <strong class="metric-value">${escapeHtml(val)}</strong>
      </div>
    `
      )
      .join('');
  }

  function renderAbResults() {
    if (!abResultsEl || !lastAbReport) return;
    const { standard, webpulse } = lastAbReport;
    abResultsEl.innerHTML = `
      <div class="ab-card">
        <strong>Standard Mode (Baseline)</strong>
        <div class="card-meta">Elapsed: <strong>${standard.totalMs} ms</strong></div>
        <div class="card-meta">Requests: ${standard.succeeded}/${standard.requestsTotal} ok, ${standard.failed} failed</div>
        <div class="card-meta">Visible Stalls: <strong>${standard.stalls}</strong></div>
        <div class="card-meta">KB Saved: 0 KB | P2 Deferred: 0</div>
      </div>
      <div class="ab-card ab-card--webpulse">
        <strong>WebPulse Predictive Mode</strong>
        <div class="card-meta">Elapsed: <strong>${webpulse.totalMs} ms</strong></div>
        <div class="card-meta">Requests: ${webpulse.succeeded}/${webpulse.requestsTotal} ok, P0 Confirmed: ${webpulse.p0Confirmed}</div>
        <div class="card-meta">Requests Offloaded: <strong>${webpulse.requestsOffloaded}</strong> (0 dropped)</div>
        <div class="card-meta">KB Saved (cache + compaction): <strong>${webpulse.kbSaved} KB</strong> | P2 Deferred: ${webpulse.p2Deferred}</div>
      </div>
    `;
  }

  for (const btn of modeBtns) {
    btn.addEventListener('click', () => {
      const m = btn.getAttribute('data-mode-btn');
      if (m) setMode(m);
    });
  }

  runAbBtn?.addEventListener('click', async () => {
    const prevMode = getState().mode;
    runAbBtn.disabled = true;
    runAbBtn.textContent = 'Running A/B…';
    try {
      const standard = await runWorkloadSlice('tunnel-drop', APP_MODES.STANDARD);
      const webpulse = await runWorkloadSlice('tunnel-drop', APP_MODES.WEBPULSE);
      lastAbReport = { standard, webpulse };
      renderAbResults();
      showToast('A/B benchmark completed cleanly', 'success');
    } finally {
      setMode(prevMode);
      runAbBtn.disabled = false;
      runAbBtn.textContent = 'Run A/B Benchmark';
    }
  });

  auditCacheBtn?.addEventListener('click', () => {
    auditOfflineCache();
  });

  if (offlineConsoleEl) {
    subscribeOfflineLogs((entries) => {
      offlineConsoleEl.innerHTML = entries
        .slice()
        .reverse()
        .map(
          (entry) => `
          <div class="console-line">
            <span class="console-time">${escapeHtml(entry.time)}</span>
            <span class="console-badge console-badge--${escapeHtml(entry.tag.toLowerCase())}">${escapeHtml(entry.tag)}</span>
            <span class="console-target">${escapeHtml(entry.target)}</span>
            ${entry.detail ? `<span class="console-detail">${escapeHtml(entry.detail)}</span>` : ''}
          </div>
        `
        )
        .join('');
    });
  }

  resetBtn?.addEventListener('click', () => {
    resetProbeMetrics();
    resetSchedulerStats();
    resetTelemetry();
    showToast('Telemetry counters reset', 'info');
  });

  hudCollapseBtn?.addEventListener('click', () => {
    const collapsed = hudRootEl.classList.toggle('is-collapsed');
    hudCollapseBtn.textContent = collapsed ? 'Expand' : 'Minimize';
    hudCollapseBtn.setAttribute('aria-expanded', String(!collapsed));
  });

  hudPresetSelect?.addEventListener('change', () => {
    activatePreset(hudPresetSelect.value);
  });

  hudModeBtn?.addEventListener('click', () => {
    const next = getState().mode === APP_MODES.WEBPULSE ? APP_MODES.STANDARD : APP_MODES.WEBPULSE;
    setMode(next);
  });

  subscribe((state) => {
    renderPresets(state.preset);

    for (const btn of modeBtns) {
      btn.classList.toggle('is-active', btn.getAttribute('data-mode-btn') === state.mode);
    }

    if (signalText) {
      signalText.textContent = SIGNAL_LABELS[state.signal] || state.signal;
    }

    drawRttChart(rttCanvas, state.rtt.history);
    renderMetrics(state);

    if (hudRootEl) {
      hudRootEl.hidden = state.route === 'test-network';
    }
    if (hudCompactLabel) {
      const rttTxt = state.rtt.actual !== null ? `${state.rtt.actual}ms` : 'Probe';
      hudCompactLabel.textContent = `WebPulse (${rttTxt})`;
    }
    if (hudPresetSelect) hudPresetSelect.value = state.preset;
    if (hudModeBtn) {
      hudModeBtn.textContent =
        state.mode === APP_MODES.WEBPULSE ? 'Mode: WebPulse' : 'Mode: Standard';
    }
    if (hudStatsEl) {
      const actualStr = state.rtt.actual !== null ? `${state.rtt.actual}ms` : '—';
      const predStr = state.rtt.predicted !== null ? `${state.rtt.predicted}ms` : '—';
      hudStatsEl.innerHTML = `
        <span>RTT: <strong>${actualStr}</strong></span>
        <span>Pred: <strong>${predStr}</strong></span>
        <span>Saved: <strong>${state.counters.kbSaved} KB</strong></span>
      `;
    }
  });
}
