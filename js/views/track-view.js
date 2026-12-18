/**
 * Signal Ahead! — Minimal Parcel Tracking View (#track)
 * Ultra-sleek, whitespace-led tracking interface:
 *  - Full-width Enter-to-search bar (no navbar, chips, or action buttons)
 *  - 2.5D Canyon Route showing only the active vehicle pin and final destination
 *  - Parcel details showing only Waybill ID, primary ETA, Destination, and vertical stepper
 */

import { initDepthDiorama } from '../hero-parallax.js';
import {
  getState,
  setSelectedOrder,
  setSelectedTruck,
  showToast,
  subscribe,
} from '../state.js';
import {
  evalRouteFallback,
  initWasmEngine,
  sampleRouteSpline,
  wasmEvalTruckFrame,
  wasmStepTruckProgress,
} from '../wasm-engine.js';

const POLL_MS = 3500;

// Final destination stop only (no intermediate hub clutter)
const CANYON_STOPS = [
  { id: 'stop-4', name: 'Mesa Ridge Sector 4', progress: 0.91, side: 'bottom' },
];

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function initTrackView(rootEl) {
  if (!rootEl) return;

  let trucks = [];
  let orders = [];
  let pollTimer = null;
  let dioramaController = null;
  let lastFrameTime = performance.now();
  const visualProgress = new Map();
  const truckNodes = new Map();

  rootEl.innerHTML = `
    <div class="track-minimal-shell">
      <form id="track-search-form" class="waybill-bar waybill-bar--minimal" role="search" aria-label="Search Waybill ID">
        <label for="track-search-input" class="sr-only">Waybill ID</label>
        <input
          id="track-search-input"
          class="track-search-minimal"
          type="search"
          placeholder="Search Waybill ID (e.g. SA-8401) — press Enter"
          autocomplete="off"
        />
      </form>

      <div class="track-layout track-layout--minimal">
        <div class="mini-card map-card map-card--minimal">
          <div class="canyon-map-wrap canyon-map-wrap--minimal">
            <div
              id="route-diorama-stage"
              class="route-diorama-stage"
              role="region"
              aria-label="Canyon route showing active vehicle pin and final destination"
            >
              <div class="route-media-blend">
                <img
                  class="route-fallback-img"
                  src="assets/route-color.webp"
                  width="1200"
                  height="896"
                  alt="3D canyon delivery route"
                />
                <canvas class="diorama-webgl-canvas" aria-hidden="true"></canvas>
              </div>

              <div id="route-stops-layer" class="route-overlay-layer"></div>
              <div id="route-trucks-layer" class="route-overlay-layer"></div>
            </div>
          </div>
        </div>

        <div class="mini-card parcel-card parcel-card--minimal">
          <div id="track-parcel-detail" class="parcel-detail-body parcel-detail-body--minimal">
            <p class="card-meta">Loading…</p>
          </div>
        </div>
      </div>
    </div>
  `;

  const searchForm = rootEl.querySelector('#track-search-form');
  const searchInput = rootEl.querySelector('#track-search-input');
  const routeStageEl = rootEl.querySelector('#route-diorama-stage');
  const stopsLayer = rootEl.querySelector('#route-stops-layer');
  const trucksLayer = rootEl.querySelector('#route-trucks-layer');
  const detailEl = rootEl.querySelector('#track-parcel-detail');

  function getActiveOrder() {
    const state = getState();
    return orders.find((o) => o.id === state.selectedOrderId) || orders[0] || null;
  }

  function getActiveTruck() {
    const state = getState();
    const order = getActiveOrder();
    const targetId = order?.assignedTruck || state.selectedTruckId || 'TRK-02';
    return trucks.find((t) => t.id === targetId) || trucks.find((t) => t.id === 'TRK-02') || trucks[0] || null;
  }

  function positionTruckNode(el, progress, ox, oy, stageWidth, stageHeight, sampleDepth) {
    const { u, v } = sampleRouteSpline(progress);
    const depth = sampleDepth ? sampleDepth(u, v) : 0.45;
    const frame = wasmEvalTruckFrame(
      progress,
      depth,
      ox,
      oy,
      stageWidth,
      stageHeight,
      evalRouteFallback
    );

    el.style.transform = `translate3d(${frame.px.toFixed(2)}px, ${frame.py.toFixed(2)}px, 0) translate(-50%, -50%)`;
  }

  function renderStops() {
    if (!stopsLayer) return;
    stopsLayer.innerHTML = CANYON_STOPS.map((stop) => {
      const { u, v } = sampleRouteSpline(stop.progress);
      return `
        <div
          class="route-stop-pin route-stop-pin--destination"
          style="left: ${(u * 100).toFixed(2)}%; top: ${(v * 100).toFixed(2)}%;"
          data-depth-anchor
          data-u="${u.toFixed(4)}"
          data-v="${v.toFixed(4)}"
          data-label-side="${escapeHtml(stop.side)}"
        >
          <span class="route-stop-dot" aria-hidden="true"></span>
          <span class="route-stop-label">${escapeHtml(stop.name)}</span>
        </div>
      `;
    }).join('');
  }

  function renderMapTrucks() {
    if (!trucksLayer) return;
    const activeTruck = getActiveTruck();

    if (!activeTruck) {
      trucksLayer.innerHTML = '';
      truckNodes.clear();
      return;
    }

    trucksLayer.innerHTML = `
      <div
        class="route-truck-marker is-selected"
        data-truck-select="${escapeHtml(activeTruck.id)}"
        aria-label="Active vehicle ${escapeHtml(activeTruck.id)}"
      >
        <span class="route-truck-halo" aria-hidden="true"></span>
        <span class="route-truck-tag">${escapeHtml(activeTruck.id.replace('TRK-', 'T'))}</span>
        <span class="route-point-dot" aria-hidden="true"></span>
      </div>
    `;

    truckNodes.clear();
    const stageWidth = routeStageEl?.clientWidth || 720;
    const stageHeight = routeStageEl?.clientHeight || 538;
    const offset = dioramaController?.getOffset?.() || { ox: 0, oy: 0 };
    const sampleDepth = dioramaController?.sampleDepth || null;

    const marker = trucksLayer.querySelector('[data-truck-select]');
    if (marker) {
      truckNodes.set(activeTruck.id, marker);
      const prog = visualProgress.get(activeTruck.id) ?? activeTruck.progress;
      positionTruckNode(marker, prog, offset.ox, offset.oy, stageWidth, stageHeight, sampleDepth);
    }
  }

  function renderParcelDetail() {
    if (!detailEl) return;
    const order = getActiveOrder();
    if (!order) {
      detailEl.innerHTML = `<p class="card-meta">No parcel found.</p>`;
      return;
    }

    detailEl.innerHTML = `
      <div class="parcel-header parcel-header--minimal">
        <h3 class="parcel-id parcel-id--minimal">${escapeHtml(order.id)}</h3>
        <strong class="eta-value eta-value--minimal">${escapeHtml(order.eta)}</strong>
      </div>

      <div class="destination-block">
        <span class="meta-label">Destination</span>
        <strong class="destination-value">${escapeHtml(order.destination)}</strong>
      </div>

      <ol class="milestone-list milestone-list--stepper">
        ${order.milestones
          .map(
            (m) => `
            <li class="milestone-item ${m.done ? 'is-done' : ''}">
              <span class="milestone-dot" aria-hidden="true"></span>
              <span class="milestone-title">${escapeHtml(m.title)}</span>
            </li>
          `
          )
          .join('')}
      </ol>
    `;
  }

  async function fetchTrackingData() {
    try {
      const [trucksRes, ordersRes] = await Promise.all([
        fetch('/api/trucks'),
        fetch('/api/orders'),
      ]);
      if (trucksRes.ok) {
        const tData = await trucksRes.json();
        trucks = tData.trucks || [];
      }
      if (ordersRes.ok) {
        const oData = await ordersRes.json();
        orders = oData.orders || [];
      }
      renderStops();
      renderMapTrucks();
      renderParcelDetail();
    } catch {
      // Keep last cached display during offline blackouts
    }
  }

  function schedulePoll() {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = setTimeout(async () => {
      if (getState().route === 'track') {
        await fetchTrackingData();
      }
      schedulePoll();
    }, POLL_MS);
  }

  searchForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const query = searchInput.value.trim().toLowerCase();
    if (!query) return;
    const match = orders.find(
      (o) =>
        o.id.toLowerCase().includes(query) ||
        o.assignedTruck.toLowerCase().includes(query)
    );
    if (match) {
      setSelectedOrder(match.id);
      if (match.assignedTruck) setSelectedTruck(match.assignedTruck);
    } else {
      showToast(`No parcel matched "${searchInput.value.trim()}"`, 'error');
    }
  });

  function updateMovingTrucks({ ox, oy, stageWidth, stageHeight, sampleDepth, reducedMotion, now }) {
    const dt = Math.min(0.1, Math.max(0, (now - lastFrameTime) / 1000));
    lastFrameTime = now;

    const truck = getActiveTruck();
    if (!truck) return;
    const node = truckNodes.get(truck.id);
    if (!node) return;

    let current = visualProgress.get(truck.id) ?? truck.progress;
    const target = truck.progress;

    if (reducedMotion) {
      current = target;
    } else {
      current = wasmStepTruckProgress(current, target, truck.speedKmh || 58, dt, false);
    }

    visualProgress.set(truck.id, current);
    positionTruckNode(node, current, ox, oy, stageWidth, stageHeight, sampleDepth);
  }

  let fallbackRafId = null;
  function startFallbackTruckLoop() {
    if (fallbackRafId) return;
    const tick = (now) => {
      if (dioramaController) {
        fallbackRafId = null;
        return;
      }
      if (getState().route === 'track' && routeStageEl) {
        updateMovingTrucks({
          ox: 0,
          oy: 0,
          stageWidth: routeStageEl.clientWidth || 720,
          stageHeight: routeStageEl.clientHeight || 538,
          sampleDepth: null,
          reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
          now,
        });
      }
      fallbackRafId = requestAnimationFrame(tick);
    };
    fallbackRafId = requestAnimationFrame(tick);
  }

  subscribe((state, prev) => {
    if (
      state.selectedOrderId !== prev.selectedOrderId ||
      state.selectedTruckId !== prev.selectedTruckId
    ) {
      renderMapTrucks();
      renderParcelDetail();
    }
    if (state.route === 'track' && prev.route !== 'track') {
      fetchTrackingData();
    }
  });

  initWasmEngine();
  renderStops();
  fetchTrackingData();
  schedulePoll();

  if (routeStageEl) {
    initDepthDiorama(routeStageEl, {
      interactionScopeEl: routeStageEl,
      colorSrc: 'assets/route-color.webp',
      depthSrc: 'assets/route-depth.webp',
      maxDisplacement: 0.02,
      onFrame: updateMovingTrucks,
    }).then((ctrl) => {
      dioramaController = ctrl;
      if (!ctrl) {
        startFallbackTruckLoop();
      }
    });
  }

  return {
    refresh: fetchTrackingData,
  };
}
