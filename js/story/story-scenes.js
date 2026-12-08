/**
 * Signal Ahead! — Interactive Documentary Scenes (story-scenes.js)
 * Powers:
 *  - Scene 02: Interactive Problem Deterioration Timeline
 *  - Scene 03: Measured vs. 15s Projected RTT Graph (real telemetry-probe thresholds)
 *  - Scene 04: Three-Tier P0/P1/P2 Stream Reaction & Recovery Simulator
 *  - Scene 05: Real 2.5D WebGL Canyon Route + Rust/WASM (canyon_engine.wasm) Truck Kinematics
 */

import { initDepthDiorama } from '../hero-parallax.js';
import {
  evalRouteFallback,
  initWasmEngine,
  isWasmReady,
  sampleRouteSpline,
  wasmEvalTruckFrame,
  wasmStepTruckProgress,
} from '../wasm-engine.js';

export function initScene02ProblemTimeline() {
  const btns = Array.from(document.querySelectorAll('[data-problem-phase]'));
  const titleEl = document.getElementById('problem-phase-title');
  const descEl = document.getElementById('problem-phase-desc');
  const rttEl = document.getElementById('problem-stat-rtt');
  const p0El = document.getElementById('problem-stat-p0');
  const podEl = document.getElementById('problem-stat-pod');
  const dotEl = document.getElementById('problem-signal-dot');

  const PHASES = {
    healthy: {
      title: '1. Open Canyon Road — Healthy Link',
      desc: 'Requests succeed in ~45ms. Conventional apps poll at full speed and upload multi-megabyte photos immediately.',
      rtt: '45 ms',
      p0: '200 OK',
      pod: 'Uploading 42 KB',
      cls: '',
    },
    degrading: {
      title: '2. Tunnel Approach — Silent Degradation',
      desc: 'RTT climbs past 300ms with rising jitter. Standard apps keep firing 1 Hz polls and heavy uploads—blind to the slope until sockets hang.',
      rtt: '340 ms (climbing)',
      p0: 'Pending / Stalled',
      pod: 'Saturating link',
      cls: 'is-predicted',
    },
    deadzone: {
      title: '3. Inside Tunnel Sector 4 — Dead Zone',
      desc: 'Requests time out after 5–30s. Delivery confirmations fail or risk duplicate retries; heavy POD uploads crash mid-flight.',
      rtt: 'Timeout (> 900 ms)',
      p0: 'Failed / Risk of duplicate',
      pod: 'Aborted (lost)',
      cls: 'is-degraded',
    },
  };

  function selectPhase(key) {
    const data = PHASES[key] || PHASES.healthy;
    if (titleEl) titleEl.textContent = data.title;
    if (descEl) descEl.textContent = data.desc;
    if (rttEl) rttEl.textContent = data.rtt;
    if (p0El) p0El.textContent = data.p0;
    if (podEl) podEl.textContent = data.pod;
    if (dotEl) {
      dotEl.className = `signal-indicator ${data.cls}`;
    }
    btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.problemPhase === key)));
  }

  btns.forEach((btn) => {
    btn.addEventListener('click', () => selectPhase(btn.dataset.problemPhase));
  });

  return { selectPhase };
}

export function initScene03TelemetryGraph() {
  const canvas = document.getElementById('doc-telemetry-canvas');
  const scenarioBtns = Array.from(document.querySelectorAll('[data-telemetry-demo]'));
  const statusEl = document.getElementById('doc-telemetry-status');
  const slopeEl = document.getElementById('doc-telemetry-slope');
  const projEl = document.getElementById('doc-telemetry-projected');
  const outcomeEl = document.getElementById('doc-telemetry-outcome');

  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  let mode = 'tunnel';
  let step = 0;
  let timer = null;

  // Illustrative step sequences matching telemetry-probe.js DES thresholds
  // (DES Slope >= 9 ms/s across 2 samples & Projected >= 275ms -> Predicted; 2-of-3 >= 420ms -> Degraded)
  const TUNNEL_MEASURED = [44, 48, 56, 72, 95, 126, 162, 205, 248, 294, 342, 392, 445, 520, 640];
  const SUDDEN_MEASURED = [42, 44, 43, 45, 42, 44, 43, 880, 900, 920, 910, 46, 44, 42, 42];

  function computeSeries(arr, count) {
    const measured = arr.slice(0, count);
    const projected = measured.map((val, i) => {
      if (i < 2) return val;
      const slope = (measured[i] - measured[i - 2]) / 2;
      return Math.min(950, Math.max(0, Math.round(val + slope * 15)));
    });
    return { measured, projected };
  }

  function draw() {
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const series = mode === 'tunnel' ? TUNNEL_MEASURED : SUDDEN_MEASURED;
    const { measured, projected } = computeSeries(series, Math.max(2, step));
    const maxY = 950;
    const padX = 42;
    const padY = 22;
    const plotW = w - padX * 2;
    const plotH = h - padY * 2;

    const toY = (val) => padY + plotH - (Math.min(maxY, val) / maxY) * plotH;
    const toX = (idx) => padX + (idx / (series.length - 1)) * plotW;

    // Reference threshold lines (420ms Degraded, 275ms Predicted)
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(185, 28, 28, 0.45)';
    ctx.beginPath();
    ctx.moveTo(padX, toY(420));
    ctx.lineTo(w - padX, toY(420));
    ctx.stroke();

    ctx.strokeStyle = 'rgba(180, 83, 9, 0.45)';
    ctx.beginPath();
    ctx.moveTo(padX, toY(275));
    ctx.lineTo(w - padX, toY(275));
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#1D63ED';
    ctx.font = '11px monospace';
    ctx.fillText('15s Projected RTT', padX + 4, padY + 10);
    ctx.fillStyle = '#475569';
    ctx.fillText('DES Slope (>= 9 ms/s)', padX + 140, padY + 10);
    ctx.fillText('420ms Degraded', padX + 4, toY(420) - 5);
    ctx.fillText('275ms Predicted', padX + 4, toY(275) - 5);

    // Projected RTT (dashed electric blue)
    ctx.strokeStyle = '#1D63ED';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    projected.forEach((v, i) => {
      const x = toX(i);
      const y = toY(v);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);

    // Measured RTT (solid dark ink)
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    measured.forEach((v, i) => {
      const x = toX(i);
      const y = toY(v);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    const lastIdx = measured.length - 1;
    const lastVal = measured[lastIdx];
    const lastProj = projected[lastIdx];
    const slope = lastIdx >= 2 ? Math.round((measured[lastIdx] - measured[lastIdx - 2]) / 2) : 0;

    if (slopeEl) slopeEl.textContent = `${slope >= 0 ? '+' : ''}${slope} ms/s`;
    if (projEl) projEl.textContent = `${lastProj} ms`;

    if (mode === 'tunnel') {
      const stateLabel =
        lastVal >= 420 ? 'Degraded (2-of-3 guard)' : lastProj >= 275 && slope >= 9 ? 'Predicted (15s DES Early Warning)' : 'Healthy';
      if (statusEl) statusEl.textContent = stateLabel;
      if (outcomeEl) outcomeEl.textContent = lastProj >= 275 ? 'True Positive Precursor (15s)' : 'Monitoring 1 Hz';
    } else {
      const stateLabel = lastVal >= 420 ? 'Degraded (Instant Drop)' : 'Healthy';
      if (statusEl) statusEl.textContent = stateLabel;
      if (outcomeEl) outcomeEl.textContent = lastVal >= 420 ? 'Missed Event (Zero Precursor)' : 'Baseline 42ms';
    }
  }

  function runAnimation(selectedMode) {
    mode = selectedMode;
    if (timer) clearInterval(timer);
    step = 2;
    draw();
    timer = setInterval(() => {
      step += 1;
      if (step > TUNNEL_MEASURED.length) {
        clearInterval(timer);
        timer = null;
        return;
      }
      draw();
    }, 360);
  }

  scenarioBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      scenarioBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      runAnimation(btn.dataset.telemetryDemo);
    });
  });

  runAnimation('tunnel');
  return {
    setScrubProgress: (ratio) => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      step = Math.max(2, Math.min(TUNNEL_MEASURED.length, Math.round(2 + ratio * (TUNNEL_MEASURED.length - 2))));
      draw();
    },
  };
}

export function initScene04PriorityStreams() {
  const btns = Array.from(document.querySelectorAll('[data-stream-state]'));
  const p0Status = document.getElementById('stream-p0-status');
  const p1Status = document.getElementById('stream-p1-status');
  const p2Status = document.getElementById('stream-p2-status');
  const p0Packet = document.getElementById('stream-p0-packet');
  const p1Packet = document.getElementById('stream-p1-packet');
  const p2Packet = document.getElementById('stream-p2-packet');

  let state = 'healthy';
  let pos = { p0: 0, p1: 0, p2: 0 };
  let rafId = null;
  let isVisible = true;

  const LABELS = {
    healthy: {
      p0: 'Active — Compact JSON + Idempotency',
      p1: 'Active — 2.2s Fleet Polling',
      p2: 'Active — Uploading POD Photos',
    },
    predicted: {
      p0: 'Prioritized — Protected & Compacted',
      p1: 'Adapted — Slowed to 4.5s + Coalesced',
      p2: 'Deferred — Queuing to IndexedDB',
    },
    degraded: {
      p0: 'Queued — Durable IndexedDB Outbox',
      p1: 'Paused — Serving Stale Cache Fallback',
      p2: 'Parked — Waiting in signal_ahead_p2_db',
    },
    recover: {
      p0: 'Auto-Resuming FIFO Outbox → 200 OK',
      p1: 'Restored — Refreshing Fleet State',
      p2: 'Flushing Ordered P2 Queue',
    },
  };

  function setStreamState(next) {
    state = next;
    const text = LABELS[next] || LABELS.healthy;
    if (p0Status) p0Status.textContent = text.p0;
    if (p1Status) p1Status.textContent = text.p1;
    if (p2Status) p2Status.textContent = text.p2;
    btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.streamState === next)));
  }

  function tick() {
    if (!isVisible) {
      rafId = null;
      return;
    }
    const speedP0 = state === 'degraded' ? 0 : state === 'recover' ? 3.2 : 2.4;
    const speedP1 = state === 'degraded' ? 0 : state === 'predicted' ? 0.9 : 1.8;
    const speedP2 = state === 'degraded' || state === 'predicted' ? 0 : state === 'recover' ? 2.2 : 1.5;

    const advance = (key, speed, el) => {
      if (!el) return;
      const trackW = Math.max(120, (el.parentElement?.clientWidth || 300) - 40);
      if (speed > 0) {
        pos[key] = (pos[key] + speed) % trackW;
      }
      el.style.transform = `translateX(${pos[key].toFixed(1)}px)`;
      el.style.opacity = speed === 0 ? '0.38' : '1';
    };

    advance('p0', speedP0, p0Packet);
    advance('p1', speedP1, p1Packet);
    advance('p2', speedP2, p2Packet);

    rafId = requestAnimationFrame(tick);
  }

  btns.forEach((btn) => {
    btn.addEventListener('click', () => setStreamState(btn.dataset.streamState));
  });

  setStreamState('healthy');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const sceneEl = document.getElementById('scene-04');
  let io = null;
  if (!reduced) {
    if (sceneEl && 'IntersectionObserver' in window) {
      io = new IntersectionObserver(
        (entries) => {
          isVisible = entries.some((e) => e.isIntersecting);
          if (isVisible && !rafId) {
            rafId = requestAnimationFrame(tick);
          } else if (!isVisible && rafId) {
            cancelAnimationFrame(rafId);
            rafId = null;
          }
        },
        { threshold: 0.05 }
      );
      io.observe(sceneEl);
    } else {
      rafId = requestAnimationFrame(tick);
    }
  }
  return () => {
    if (rafId) cancelAnimationFrame(rafId);
    if (io) io.disconnect();
  };
}

export function initScene04Controller() {
  const api = initScene04PriorityStreams();
  return {
    destroy: api,
    setStateFromScroll: (ratio) => {
      const target =
        ratio < 0.25 ? 'healthy' : ratio < 0.52 ? 'predicted' : ratio < 0.78 ? 'degraded' : 'recover';
      const btn = document.querySelector(`[data-stream-state="${target}"]`);
      if (btn && btn.getAttribute('aria-pressed') !== 'true') {
        btn.click();
      }
    },
  };
}

export async function initScene05CanyonWasm() {
  const stageEl = document.getElementById('story-route-stage');
  const truckEl = document.getElementById('story-wasm-truck');
  const rigEl = document.getElementById('story-wasm-rig');
  const progOut = document.getElementById('wasm-readout-progress');
  const uvOut = document.getElementById('wasm-readout-uv');
  const angleOut = document.getElementById('wasm-readout-angle');
  const tunnelOut = document.getElementById('wasm-readout-tunnel');
  const engineOut = document.getElementById('wasm-readout-engine');

  if (!stageEl || !truckEl) return;

  await initWasmEngine();
  if (engineOut) {
    engineOut.textContent = isWasmReady() ? 'canyon_engine.wasm (Rust Active)' : 'JS Fallback';
  }

  let progress = 0.08;
  let scrollOverrideProgress = null;
  let lastNow = performance.now();
  let wasInTunnel = false;

  initDepthDiorama(stageEl, {
    interactionScopeEl: stageEl,
    colorSrc: 'assets/route-color.webp',
    depthSrc: 'assets/route-depth.webp',
    maxDisplacement: 0.02,
    onFrame: ({ ox, oy, stageWidth, stageHeight, sampleDepth, reducedMotion, now }) => {
      const dt = Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
      lastNow = now;

      if (scrollOverrideProgress !== null) {
        progress = scrollOverrideProgress;
      } else if (!reducedMotion) {
        const target = progress + 0.065 * dt > 0.96 ? 0.08 : progress + 0.065 * dt;
        progress = wasmStepTruckProgress(progress, target, 62, dt, false);
      }

      const { u, v } = sampleRouteSpline(progress);
      const depth = sampleDepth ? sampleDepth(u, v) : 0.45;
      const frame = wasmEvalTruckFrame(progress, depth, ox, oy, stageWidth, stageHeight, evalRouteFallback);

      truckEl.style.transform = `translate3d(${frame.px.toFixed(1)}px, ${frame.py.toFixed(1)}px, 0) translate(-50%, -60%)`;
      truckEl.classList.toggle('is-in-tunnel', frame.inTunnel);

      if (rigEl) {
        const flipY = Math.abs(frame.angleDeg) > 90 ? -1 : 1;
        rigEl.style.transform = `rotate(${frame.angleDeg.toFixed(1)}deg) scaleY(${flipY})`;
      }

      if (frame.inTunnel !== wasInTunnel) {
        wasInTunnel = frame.inTunnel;
      }

      if (progOut) progOut.textContent = `${Math.round(progress * 100)}%`;
      if (uvOut) uvOut.textContent = `(${frame.u.toFixed(3)}, ${frame.v.toFixed(3)})`;
      if (angleOut) angleOut.textContent = `${frame.angleDeg.toFixed(1)}°`;
      if (tunnelOut) tunnelOut.textContent = frame.inTunnel ? 'Inside Tunnel Sector 4' : 'Open Corridor';
    },
  });

  return {
    setScrollProgress: (ratio) => {
      scrollOverrideProgress = 0.08 + Math.max(0, Math.min(1, ratio)) * 0.86;
    },
  };
}
