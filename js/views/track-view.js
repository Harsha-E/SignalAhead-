/**
 * Signal Ahead! — Parcel Tracking View (#track)
 *  - Clean Enter-to-search bar
 *  - 2.5D Canyon Route showing only the active vehicle pin
 *  - Minimal parcel details (Waybill ID, ETA, Destination, vertical stepper)
 *  - Bottom Bento Grid with active shipments, corridor telemetry, and architecture cards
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
  isWasmReady,
  sampleRouteSpline,
  wasmEvalTruckFrame,
  wasmStepTruckProgress,
} from '../wasm-engine.js';

const POLL_MS = 3500;
const CANYON_STOPS = [];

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
              aria-label="2.5D canyon delivery corridor with active vehicle pin"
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

      <section id="track-bento-grid" class="track-bento-grid" aria-label="Dispatch overview"></section>
    </div>
  `;

  const searchForm = rootEl.querySelector('#track-search-form');
  const searchInput = rootEl.querySelector('#track-search-input');
  const routeStageEl = rootEl.querySelector('#route-diorama-stage');
  const stopsLayer = rootEl.querySelector('#route-stops-layer');
  const trucksLayer = rootEl.querySelector('#route-trucks-layer');
  const detailEl = rootEl.querySelector('#track-parcel-detail');
  const bentoEl = rootEl.querySelector('#track-bento-grid');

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
    stopsLayer.innerHTML = CANYON_STOPS.map(() => '').join('');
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

  function renderBentoGrid() {
    if (!bentoEl) return;
    const activeOrder = getActiveOrder();
    const activeTruck = getActiveTruck();
    const state = getState();
    const wasmActive = isWasmReady();

    bentoEl.innerHTML = `
      <article class="bento-card bento-card--shipments">
        <div class="bento-card-head">
          <span class="bento-kicker">Active Dispatch Queue</span>
          <span class="bento-count">${orders.length} parcels</span>
        </div>
        <div class="bento-shipment-list">
          ${orders
            .slice(0, 4)
            .map((order) => {
              const isSelected = activeOrder?.id === order.id;
              return `
                <button
                  type="button"
                  class="bento-shipment-row ${isSelected ? 'is-active' : ''}"
                  data-bento-order="${escapeHtml(order.id)}"
                >
                  <span class="bento-shipment-id">${escapeHtml(order.id)}</span>
                  <span class="bento-shipment-dest">${escapeHtml(order.destination)}</span>
                  <span class="bento-shipment-eta">${escapeHtml(order.eta)}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </article>

      <article class="bento-card bento-card--corridor">
        <div class="bento-card-head">
          <span class="bento-kicker">Corridor Telemetry</span>
          <span class="bento-pill">${activeTruck ? escapeHtml(activeTruck.id) : 'Fleet'}</span>
        </div>
        <h3 class="bento-title">${escapeHtml(activeTruck?.routeName || 'Canyon Freight Corridor')}</h3>
        <div class="bento-stat-pair">
          <div class="bento-stat">
            <span>Cruise Speed</span>
            <strong>${activeTruck ? `${activeTruck.speedKmh} km/h` : '—'}</strong>
          </div>
          <div class="bento-stat">
            <span>Prediction Horizon</span>
            <strong>15s DES</strong>
          </div>
        </div>
      </article>

      <article class="bento-card bento-card--compact">
        <span class="bento-kicker">Resilience</span>
        <h3 class="bento-title">P0 Durable Outbox</h3>
        <p class="bento-copy">Delivery confirmations persist in IndexedDB with idempotency keys across dead zones.</p>
      </article>

      <article class="bento-card bento-card--compact">
        <span class="bento-kicker">Kinematics</span>
        <h3 class="bento-title">${wasmActive ? 'Rust/WASM Active' : 'Catmull-Rom Spline'}</h3>
        <p class="bento-copy">1.4 KB analytical spline solver evaluating road tangents at 60fps over 2.5D depth maps.</p>
      </article>

      <a href="index.html#scene-06" class="bento-card bento-card--compact bento-card--link">
        <span class="bento-kicker">Experimentation</span>
        <h3 class="bento-title">WebPulse Network Lab →</h3>
        <p class="bento-copy">Test 6 chaos profiles and compare Standard vs. WebPulse A/B benchmarks (${escapeHtml(state.mode)}).</p>
      </a>
    `;

    for (const row of bentoEl.querySelectorAll('[data-bento-order]')) {
      row.addEventListener('click', () => {
        const orderId = row.getAttribute('data-bento-order');
        const match = orders.find((o) => o.id === orderId);
        if (match) {
          setSelectedOrder(match.id);
          if (match.assignedTruck) setSelectedTruck(match.assignedTruck);
        }
      });
    }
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
      renderBentoGrid();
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
      renderBentoGrid();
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
