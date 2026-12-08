/**
 * Signal Ahead! — Rust/WebAssembly 3D Canyon & Card Tilt Engine Bridge
 * Loads assets/canyon_engine.wasm (compiled from rust-engine/src/lib.rs)
 * with an identical pure-JS fallback so zero visual quality is ever lost.
 */

import { logOfflineProcess } from './offline-console.js';

let wasmExports = null;
let wasmOutView = null;
let loadPromise = null;

export async function initWasmEngine() {
  if (wasmExports) return true;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      logOfflineProcess('DOWNLOAD', 'assets/canyon_engine.wasm', 'Fetching Rust WASM binary');
      const response = await fetch('assets/canyon_engine.wasm');
      if (!response.ok) return false;

      let instance;
      if (typeof WebAssembly.instantiateStreaming === 'function') {
        try {
          ({ instance } = await WebAssembly.instantiateStreaming(response));
        } catch {
          const bytes = await (await fetch('assets/canyon_engine.wasm')).arrayBuffer();
          ({ instance } = await WebAssembly.instantiate(bytes));
        }
      } else {
        const bytes = await response.arrayBuffer();
        ({ instance } = await WebAssembly.instantiate(bytes));
      }

      wasmExports = instance.exports;
      const ptr = wasmExports.out_ptr();
      wasmOutView = new Float32Array(wasmExports.memory.buffer, ptr, 8);
      logOfflineProcess('WASM', 'canyon_engine.wasm', 'Rust 3D spline & tilt engine active');
      return true;
    } catch (err) {
      console.warn('[wasm-engine] Using JS fallback:', err);
      return false;
    }
  })();

  return loadPromise;
}

export function isWasmReady() {
  return Boolean(wasmExports && wasmOutView);
}

export function wasmStepTruckProgress(current, target, speedKmh, dt, paused) {
  if (wasmExports) {
    return wasmExports.step_truck_progress(current, target, speedKmh, dt, paused ? 1 : 0);
  }
  if (paused) return current;
  let delta = target - current;
  if (delta < -0.5) delta += 0.88;
  const cruiseStep = (0.018 / 3.5) * (speedKmh / 58) * dt;
  let next = current + delta * Math.min(1, dt * 2.4) + cruiseStep * 0.35;
  if (next > 0.96) next = 0.08 + (next - 0.96);
  return Math.max(0, Math.min(1, next));
}

export function wasmEvalTruckFrame(progress, depth, ox, oy, stageW, stageH, jsFallbackFn = evalRouteFallback) {
  if (wasmExports && wasmOutView) {
    wasmExports.eval_truck_frame(progress, depth, ox, oy, stageW, stageH);
    return {
      u: wasmOutView[0],
      v: wasmOutView[1],
      angleDeg: wasmOutView[2],
      inTunnel: wasmOutView[3] > 0.5,
      px: wasmOutView[4],
      py: wasmOutView[5],
    };
  }
  return jsFallbackFn(progress, depth, ox, oy, stageW, stageH);
}

// Calibrated 16-point canyon road centerline (identical to rust-engine/src/lib.rs)
export const ROUTE_SPLINE_POINTS = Object.freeze([
  { t: 0.0, u: 0.378, v: 0.728 },
  { t: 0.08, u: 0.432, v: 0.688 },
  { t: 0.16, u: 0.456, v: 0.635 },
  { t: 0.25, u: 0.415, v: 0.580 },
  { t: 0.34, u: 0.354, v: 0.525 },
  { t: 0.42, u: 0.345, v: 0.460 },
  { t: 0.49, u: 0.405, v: 0.435 },
  { t: 0.56, u: 0.488, v: 0.478 },
  { t: 0.62, u: 0.555, v: 0.532 },
  { t: 0.66, u: 0.628, v: 0.542 },
  { t: 0.71, u: 0.705, v: 0.506 },
  { t: 0.75, u: 0.756, v: 0.462 },
  { t: 0.82, u: 0.865, v: 0.340 },
  { t: 0.86, u: 0.858, v: 0.285 },
  { t: 0.91, u: 0.798, v: 0.228 },
  { t: 1.0, u: 0.642, v: 0.132 },
]);

function catmullRom(p0, p1, p2, p3, s) {
  const s2 = s * s;
  const s3 = s2 * s;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * s +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * s2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * s3)
  );
}

function catmullRomDeriv(p0, p1, p2, p3, s) {
  const s2 = s * s;
  return (
    0.5 *
    (-p0 +
      p2 +
      2 * (2 * p0 - 5 * p1 + 4 * p2 - p3) * s +
      3 * (-p0 + 3 * p1 - 3 * p2 + p3) * s2)
  );
}

export function sampleRouteSpline(progress) {
  const p = Math.max(0, Math.min(1, progress));
  let idx = 0;
  while (idx < ROUTE_SPLINE_POINTS.length - 2 && p > ROUTE_SPLINE_POINTS[idx + 1].t) {
    idx += 1;
  }

  const p0 = ROUTE_SPLINE_POINTS[Math.max(0, idx - 1)];
  const p1 = ROUTE_SPLINE_POINTS[idx];
  const p2 = ROUTE_SPLINE_POINTS[Math.min(ROUTE_SPLINE_POINTS.length - 1, idx + 1)];
  const p3 = ROUTE_SPLINE_POINTS[Math.min(ROUTE_SPLINE_POINTS.length - 1, idx + 2)];

  const span = Math.max(0.0001, p2.t - p1.t);
  const localS = Math.max(0, Math.min(1, (p - p1.t) / span));

  const u = catmullRom(p0.u, p1.u, p2.u, p3.u, localS);
  const v = catmullRom(p0.v, p1.v, p2.v, p3.v, localS);

  const du = catmullRomDeriv(p0.u, p1.u, p2.u, p3.u, localS);
  const dv = catmullRomDeriv(p0.v, p1.v, p2.v, p3.v, localS);
  const angleDeg = (Math.atan2(dv, du) * 180) / Math.PI;
  const inTunnel = p >= 0.735 && p <= 0.812;

  return { u, v, angleDeg, inTunnel };
}

export function evalRouteFallback(progress, depth, ox, oy, stageW, stageH) {
  const { u, v, angleDeg, inTunnel } = sampleRouteSpline(progress);
  return {
    u,
    v,
    angleDeg,
    inTunnel,
    px: u * stageW + ox * depth * stageW,
    py: v * stageH + oy * depth * stageH,
  };
}

export function wasmComputeCardTilt(nx, ny, maxDeg = 12) {
  if (wasmExports && wasmOutView) {
    wasmExports.compute_card_tilt(nx, ny, maxDeg);
    return { rx: wasmOutView[6], ry: wasmOutView[7] };
  }
  const cx = Math.max(-1, Math.min(1, nx));
  const cy = Math.max(-1, Math.min(1, ny));
  return { rx: -cy * maxDeg, ry: cx * maxDeg };
}
