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

export function wasmEvalTruckFrame(progress, depth, ox, oy, stageW, stageH, jsFallbackFn) {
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

export function wasmComputeCardTilt(nx, ny, maxDeg = 12) {
  if (wasmExports && wasmOutView) {
    wasmExports.compute_card_tilt(nx, ny, maxDeg);
    return { rx: wasmOutView[6], ry: wasmOutView[7] };
  }
  const cx = Math.max(-1, Math.min(1, nx));
  const cy = Math.max(-1, Math.min(1, ny));
  return { rx: -cy * maxDeg, ry: cx * maxDeg };
}
