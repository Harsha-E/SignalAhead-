/**
 * Signal Ahead! — Track View (#track)
 * Interactive 3D depth-mapped Paper-Cut Canyon Route, 60fps smooth-moving trucks
 * along a calibrated UV spline, waybill lookup, milestone journey timeline,
 * and RBAC-aware delivery instructions editor.
 */

import { initDepthDiorama } from '../hero-parallax.js';
import { CAPABILITIES, can } from '../rbac.js';
import {
  getState,
  setSelectedOrder,
  setSelectedTruck,
  showToast,
  subscribe,
} from '../state.js';
import {
  initWasmEngine,
  wasmEvalTruckFrame,
  wasmStepTruckProgress,
} from '../wasm-engine.js';

const POLL_MS = 3500;

const CANYON_STOPS = [
  { id: 'stop-1', name: 'Canyon North Hub', progress: 0.08, detail: 'Dispatch & manifests', side: 'left' },
  { id: 'stop-2', name: 'Red Rock Hub', progress: 0.34, detail: 'Mid-gorge relay', side: 'left' },
  { id: 'stop-3', name: 'Sector 4 Gate', progress: 0.65, detail: 'Dead-zone buffer (10–15s lead)', side: 'bottom' },
  { id: 'stop-4', name: 'Mesa Ridge Sector 4', progress: 0.91, detail: 'Final drop zone', side: 'bottom' },
];

// Calibrated UV waypoints tracing the cream ribbon road in assets/route-color.webp
const ROUTE_SPLINE_POINTS = [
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
];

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

function sampleRouteSpline(progress) {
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

function formatStatusLabel(status) {
  switch (status) {
    case 'approaching-tunnel':
      return 'Approaching Tunnel';
    case 'out-for-delivery':
      return 'Out for Delivery';
    case 'delivered':
      return 'Delivered';
    default:
      return 'In Transit';
  }
}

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
  let pollingActive = true;
  let pollTimer = null;
  let alertsEnabled = true;
  let dioramaController = null;
  let lastFrameTime = performance.now();
  const visualProgress = new Map();
  const truckNodes = new Map();

  rootEl.innerHTML = `
    <div class="section-stack">
      <div class="paper-card section-card">
        <div class="section-header-row">
          <div>
            <span class="section-eyebrow">Live Canyon Corridor</span>
            <h2 id="track-heading" class="section-title">Track</h2>
            <p class="section-subtitle">
              Follow active canyon couriers, inspect tunnel dead-zone buffers, or look up any parcel by Waybill ID.
            </p>
          </div>
          <div class="toolbar-actions">
            <button type="button" id="track-poll-toggle" class="btn btn-secondary btn-sm">
              Pause Live Map
            </button>
            <button type="button" id="track-refresh-btn" class="btn btn-secondary btn-sm">
              Refresh Fleet
            </button>
          </div>
        </div>

        <form id="track-search-form" class="waybill-bar" role="search" aria-label="Track parcel by Waybill ID">
          <label for="track-search-input" class="sr-only">Waybill or Tracking ID</label>
          <input
            id="track-search-input"
            class="pill-input"
            type="text"
            placeholder="Search Waybill ID or Customer (e.g. SA-8401)…"
            autocomplete="off"
          />
          <button type="submit" class="btn btn-primary btn-sm">Track Parcel</button>
          <button type="button" id="track-share-btn" class="btn btn-secondary btn-sm">Copy Share Link</button>
        </form>

        <div id="track-quick-chips" class="chip-row" aria-label="Sample waybills"></div>

        <div class="track-layout">
          <!-- Interactive 3D Depth-Mapped Paper-Cut Canyon Route -->
          <div class="mini-card map-card">
            <div class="map-card-header">
              <div>
                <h3 class="card-title">Paper-Cut Canyon Route</h3>
                <p class="card-meta">Move cursor over the 3D canyon or click any moving truck or hub pin</p>
              </div>
              <span class="status-pill status-pill--signal">
                <span class="signal-dot" aria-hidden="true"></span>
                <span id="track-map-signal">Live Telemetry</span>
              </span>
            </div>

            <div class="canyon-map-wrap">
              <div
                id="route-diorama-stage"
                class="route-diorama-stage"
                role="region"
                aria-label="Interactive 3D depth-mapped canyon delivery route showing four stops, Tunnel Sector 4, and moving trucks"
              >
                <div class="route-media-blend">
                  <img
                    class="route-fallback-img"
                    src="assets/route-color.webp"
                    width="1200"
                    height="896"
                    alt="3D paper-cut terracotta canyon delivery route diorama"
                  />
                  <canvas class="diorama-webgl-canvas" aria-hidden="true"></canvas>
                </div>

                <!-- Depth-locked Tunnel Sector 4 mouth glow -->
                <div
                  class="route-tunnel-glow"
                  data-depth-anchor
                  data-u="0.742"
                  data-v="0.442"
                  aria-hidden="true"
                ></div>

                <!-- Depth-locked Relay Tower pulsing signal beacon -->
                <div
                  class="route-tower-beacon"
                  data-depth-anchor
                  data-u="0.718"
                  data-v="0.212"
                  aria-hidden="true"
                >
                  <svg class="beacon-svg" viewBox="0 0 80 80">
                    <circle class="beacon-halo" cx="40" cy="40" r="14"></circle>
                    <circle class="beacon-ring" cx="40" cy="40" r="15"></circle>
                    <circle class="beacon-ring beacon-ring--delayed" cx="40" cy="40" r="15"></circle>
                    <circle class="beacon-core" cx="40" cy="40" r="4.5"></circle>
                  </svg>
                </div>

                <div id="route-stops-layer" class="route-overlay-layer"></div>
                <div id="route-trucks-layer" class="route-overlay-layer"></div>
              </div>
            </div>

            <div id="track-fleet-cards" class="fleet-mini-grid"></div>
          </div>

          <!-- Selected Parcel Journey & Details -->
          <div class="mini-card parcel-card">
            <div id="track-parcel-detail" class="parcel-detail-body">
              <p class="card-meta">Loading parcel telemetry…</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  const searchForm = rootEl.querySelector('#track-search-form');
  const searchInput = rootEl.querySelector('#track-search-input');
  const shareBtn = rootEl.querySelector('#track-share-btn');
  const pollToggleBtn = rootEl.querySelector('#track-poll-toggle');
  const refreshBtn = rootEl.querySelector('#track-refresh-btn');
  const chipsEl = rootEl.querySelector('#track-quick-chips');
  const routeStageEl = rootEl.querySelector('#route-diorama-stage');
  const stopsLayer = rootEl.querySelector('#route-stops-layer');
  const trucksLayer = rootEl.querySelector('#route-trucks-layer');
  const fleetCardsEl = rootEl.querySelector('#track-fleet-cards');
  const detailEl = rootEl.querySelector('#track-parcel-detail');

  function jsEvalFallback(progress, depth, ox, oy, stageWidth, stageHeight) {
    const { u, v, angleDeg, inTunnel } = sampleRouteSpline(progress);
    return {
      u,
      v,
      angleDeg,
      inTunnel,
      px: u * stageWidth + ox * depth * stageWidth,
      py: v * stageHeight + oy * depth * stageHeight,
    };
  }

  function positionTruckNode(el, truck, progress, ox, oy, stageWidth, stageHeight, sampleDepth) {
    const { u, v } = sampleRouteSpline(progress);
    const depth = sampleDepth ? sampleDepth(u, v) : 0.45;
    const frame = wasmEvalTruckFrame(
      progress,
      depth,
      ox,
      oy,
      stageWidth,
      stageHeight,
      jsEvalFallback
    );

    el.style.transform = `translate3d(${frame.px.toFixed(2)}px, ${frame.py.toFixed(2)}px, 0) translate(-50%, -62%)`;
    el.classList.toggle('is-in-tunnel', frame.inTunnel);

    const rig = el.querySelector('.route-truck-rig');
    if (rig) {
      const deg = frame.angleDeg;
      const flipY = Math.abs(deg) > 90 ? -1 : 1;
      rig.style.transform = `rotate(${deg.toFixed(1)}deg) scaleY(${flipY})`;
    }
  }

  function renderStops() {
    if (!stopsLayer) return;
    stopsLayer.innerHTML = CANYON_STOPS.map((stop) => {
      const { u, v } = sampleRouteSpline(stop.progress);
      return `
        <button
          type="button"
          class="route-stop-pin"
          style="left: ${(u * 100).toFixed(2)}%; top: ${(v * 100).toFixed(2)}%;"
          data-depth-anchor
          data-u="${u.toFixed(4)}"
          data-v="${v.toFixed(4)}"
          data-label-side="${escapeHtml(stop.side || 'bottom')}"
          data-stop-id="${escapeHtml(stop.id)}"
          aria-label="${escapeHtml(stop.name)} — ${escapeHtml(stop.detail)}"
        >
          <span class="route-stop-dot" aria-hidden="true"></span>
          <span class="route-stop-label">${escapeHtml(stop.name)}</span>
        </button>
      `;
    }).join('');

    for (const btn of stopsLayer.querySelectorAll('[data-stop-id]')) {
      btn.addEventListener('click', () => {
        const stopId = btn.getAttribute('data-stop-id');
        const stop = CANYON_STOPS.find((s) => s.id === stopId);
        if (stop) {
          showToast(`${stop.name} · ${stop.detail}`, 'info');
        }
      });
    }
  }

  function syncTruckTargets() {
    for (const truck of trucks) {
      if (!visualProgress.has(truck.id)) {
        visualProgress.set(truck.id, truck.progress);
      }
    }
  }

  function renderMapTrucks() {
    if (!trucksLayer) return;
    syncTruckTargets();
    const { selectedTruckId } = getState();

    trucksLayer.innerHTML = trucks
      .map((truck) => {
        const isSelected = truck.id === selectedTruckId;
        const statusClass =
          truck.status === 'approaching-tunnel'
            ? 'is-tunnel'
            : truck.status === 'out-for-delivery'
              ? 'is-near-drop'
              : 'is-steady';

        return `
          <button
            type="button"
            class="route-truck-marker ${statusClass} ${isSelected ? 'is-selected' : ''}"
            data-truck-select="${escapeHtml(truck.id)}"
            aria-label="Select ${escapeHtml(truck.id)} carrying ${escapeHtml(truck.activeOrderId)} (${escapeHtml(formatStatusLabel(truck.status))})"
          >
            <span class="route-truck-halo" aria-hidden="true"></span>
            <span class="route-truck-tag">${escapeHtml(truck.id.replace('TRK-', 'T'))}</span>
            <span class="route-truck-rig" aria-hidden="true">
              <svg class="route-truck-3d" viewBox="0 0 46 26" width="38" height="22">
                <ellipse cx="22" cy="19" rx="17" ry="5" fill="rgba(15,23,42,0.22)" />
                <rect x="4" y="6" width="24" height="12" rx="2.5" fill="#FFFDF8" stroke="#D8C3AE" stroke-width="1" />
                <rect x="6" y="8" width="20" height="4" rx="1" fill="#F2DEC9" />
                <rect x="27" y="7" width="12" height="10" rx="2.5" class="truck-cab-front" />
                <rect x="29" y="8.5" width="7" height="4" rx="1" class="truck-cab-roof" />
                <rect x="36" y="9" width="2.5" height="6" rx="1" fill="#BAE6FD" />
                <circle cx="11" cy="18" r="2.6" fill="#0F172A" />
                <circle cx="33" cy="18" r="2.6" fill="#0F172A" />
                <circle cx="39" cy="10" r="1.2" fill="#FACC15" />
                <circle cx="39" cy="14" r="1.2" fill="#FACC15" />
              </svg>
            </span>
          </button>
        `;
      })
      .join('');

    truckNodes.clear();
    const stageWidth = routeStageEl?.clientWidth || 720;
    const stageHeight = routeStageEl?.clientHeight || 538;
    const offset = dioramaController?.getOffset?.() || { ox: 0, oy: 0 };
    const sampleDepth = dioramaController?.sampleDepth || null;

    for (const marker of trucksLayer.querySelectorAll('[data-truck-select]')) {
      const id = marker.getAttribute('data-truck-select');
      const truck = trucks.find((t) => t.id === id);
      if (truck) {
        truckNodes.set(id, marker);
        const prog = visualProgress.get(id) ?? truck.progress;
        positionTruckNode(marker, truck, prog, offset.ox, offset.oy, stageWidth, stageHeight, sampleDepth);
      }

      marker.addEventListener('click', () => {
        if (truck) {
          setSelectedTruck(truck.id);
          if (truck.activeOrderId) setSelectedOrder(truck.activeOrderId);
        }
      });
    }
  }

  function renderFleetCards() {
    if (!fleetCardsEl) return;
    const { selectedTruckId } = getState();
    fleetCardsEl.innerHTML = trucks
      .map((truck) => {
        const isSelected = truck.id === selectedTruckId;
        return `
          <button
            type="button"
            class="fleet-mini-btn ${isSelected ? 'is-selected' : ''}"
            data-fleet-card="${escapeHtml(truck.id)}"
          >
            <div class="fleet-mini-top">
              <strong>${escapeHtml(truck.id)}</strong>
              <span class="mini-badge">${escapeHtml(truck.etaMinutes)}m ETA</span>
            </div>
            <div class="fleet-mini-meta">${escapeHtml(truck.activeOrderId)} · ${escapeHtml(formatStatusLabel(truck.status))}</div>
          </button>
        `;
      })
      .join('');

    for (const btn of fleetCardsEl.querySelectorAll('[data-fleet-card]')) {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-fleet-card');
        const truck = trucks.find((t) => t.id === id);
        if (truck) {
          setSelectedTruck(truck.id);
          if (truck.activeOrderId) setSelectedOrder(truck.activeOrderId);
        }
      });
    }
  }

  function renderQuickChips() {
    if (!chipsEl) return;
    const { selectedOrderId } = getState();
    chipsEl.innerHTML = orders
      .slice(0, 5)
      .map(
        (order) => `
          <button
            type="button"
            class="waybill-chip ${order.id === selectedOrderId ? 'is-active' : ''}"
            data-waybill-chip="${escapeHtml(order.id)}"
          >
            <span>${escapeHtml(order.id)}</span>
            <span class="chip-sub">${escapeHtml(order.customer.split(' ')[0])}</span>
          </button>
        `
      )
      .join('');

    for (const chip of chipsEl.querySelectorAll('[data-waybill-chip]')) {
      chip.addEventListener('click', () => {
        const orderId = chip.getAttribute('data-waybill-chip');
        const order = orders.find((o) => o.id === orderId);
        if (order) {
          setSelectedOrder(order.id);
          if (order.assignedTruck) setSelectedTruck(order.assignedTruck);
        }
      });
    }
  }

  function renderParcelDetail() {
    if (!detailEl) return;
    const state = getState();
    const order = orders.find((o) => o.id === state.selectedOrderId) || orders[0];
    if (!order) {
      detailEl.innerHTML = `<p class="card-meta">No active parcels found.</p>`;
      return;
    }
    const truck = trucks.find((t) => t.id === order.assignedTruck);
    const canEditNotes = can(state.user.role, CAPABILITIES.EDIT_DELIVERY_NOTES);

    detailEl.innerHTML = `
      <div class="parcel-header">
        <div>
          <span class="mini-badge">${escapeHtml(order.serviceTier)}</span>
          <h3 class="parcel-id">${escapeHtml(order.id)}</h3>
          <p class="card-meta">Recipient: <strong>${escapeHtml(order.customer)}</strong></p>
        </div>
        <div class="parcel-eta-box">
          <span class="eta-label">Estimated Arrival</span>
          <strong class="eta-value">${escapeHtml(order.eta)}</strong>
          <span class="card-meta">${order.status === 'delivered' ? 'Completed' : `${order.etaMinutes} min away`}</span>
        </div>
      </div>

      <div class="parcel-meta-grid">
        <div class="meta-tile">
          <span class="meta-label">Destination</span>
          <strong>${escapeHtml(order.destination)}</strong>
        </div>
        <div class="meta-tile">
          <span class="meta-label">Courier Unit</span>
          <strong>${escapeHtml(order.assignedTruck)} ${truck ? `(${escapeHtml(truck.driver)})` : ''}</strong>
        </div>
        <div class="meta-tile">
          <span class="meta-label">Status</span>
          <strong>${escapeHtml(formatStatusLabel(order.status))}</strong>
        </div>
        <div class="meta-tile">
          <span class="meta-label">Signal / Weight</span>
          <strong>${truck ? `${truck.signalDbm} dBm` : 'N/A'} · ${escapeHtml(order.weightKg)} kg</strong>
        </div>
      </div>

      <div class="timeline-block">
        <h4 class="sub-heading">Shipment Journey</h4>
        <ol class="milestone-list">
          ${order.milestones
            .map(
              (m) => `
              <li class="milestone-item ${m.done ? 'is-done' : ''}">
                <span class="milestone-dot" aria-hidden="true"></span>
                <div>
                  <div class="milestone-title">${escapeHtml(m.title)}</div>
                  <div class="milestone-meta">${escapeHtml(m.place)} · ${escapeHtml(
                    m.time.includes('T') ? new Date(m.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : m.time
                  )}</div>
                </div>
              </li>
            `
            )
            .join('')}
        </ol>
      </div>

      <form id="track-notes-form" class="notes-form">
        <div class="notes-header">
          <label for="track-notes-input" class="sub-heading">Delivery Instructions</label>
          <span class="rbac-tag">${canEditNotes ? 'Editable' : 'Read-only in Driver portal'}</span>
        </div>
        <div class="notes-row">
          <input
            id="track-notes-input"
            class="pill-input"
            type="text"
            value="${escapeHtml(order.instructions)}"
            ${canEditNotes ? '' : 'disabled'}
          />
          ${
            canEditNotes
              ? `<button type="submit" class="btn btn-secondary btn-sm">Save</button>`
              : ''
          }
        </div>
      </form>

      <div class="parcel-footer-actions">
        <label class="toggle-inline">
          <input id="track-alert-checkbox" type="checkbox" ${alertsEnabled ? 'checked' : ''} />
          <span>Tunnel approach &amp; delivery notifications</span>
        </label>
      </div>
    `;

    const notesForm = detailEl.querySelector('#track-notes-form');
    const notesInput = detailEl.querySelector('#track-notes-input');
    if (notesForm && canEditNotes) {
      notesForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const res = await fetch('/api/orders', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              orderId: order.id,
              instructions: notesInput.value,
              actor: state.user.role,
            }),
          });
          if (!res.ok) throw new Error('Update failed');
          showToast(`Saved delivery instructions for ${order.id}`, 'success');
          await fetchTrackingData();
        } catch (err) {
          showToast(err.message || 'Unable to save instructions', 'error');
        }
      });
    }

    const alertCb = detailEl.querySelector('#track-alert-checkbox');
    if (alertCb) {
      alertCb.addEventListener('change', () => {
        alertsEnabled = alertCb.checked;
        showToast(
          alertsEnabled
            ? `Alerts enabled for ${order.id} (tunnel & doorstep milestones)`
            : `Alerts muted for ${order.id}`,
          'info'
        );
      });
    }
  }

  const mapSignalEl = rootEl.querySelector('#track-map-signal');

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
      if (mapSignalEl) mapSignalEl.textContent = 'Live Telemetry';
      renderStops();
      renderMapTrucks();
      renderFleetCards();
      renderQuickChips();
      renderParcelDetail();
    } catch {
      if (mapSignalEl) mapSignalEl.textContent = 'Link Dropped · Cached View';
    }
  }

  function schedulePoll() {
    if (pollTimer) clearTimeout(pollTimer);
    if (!pollingActive) return;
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
        o.customer.toLowerCase().includes(query) ||
        o.assignedTruck.toLowerCase().includes(query)
    );
    if (match) {
      setSelectedOrder(match.id);
      if (match.assignedTruck) setSelectedTruck(match.assignedTruck);
      showToast(`Focused parcel ${match.id}`, 'success');
    } else {
      showToast(`No parcel matched "${searchInput.value.trim()}"`, 'error');
    }
  });

  shareBtn?.addEventListener('click', async () => {
    const orderId = getState().selectedOrderId;
    const url = `${window.location.origin}${window.location.pathname}#track?id=${encodeURIComponent(orderId)}`;
    try {
      await navigator.clipboard?.writeText(url);
      showToast(`Copied tracking link for ${orderId}`, 'success');
    } catch {
      showToast(`Tracking URL ready: #track?id=${orderId}`, 'info');
    }
  });

  function updateMovingTrucks({ ox, oy, stageWidth, stageHeight, sampleDepth, reducedMotion, now }) {
    const dt = Math.min(0.1, Math.max(0, (now - lastFrameTime) / 1000));
    lastFrameTime = now;

    for (const truck of trucks) {
      const node = truckNodes.get(truck.id);
      if (!node) continue;

      let current = visualProgress.get(truck.id) ?? truck.progress;
      const target = truck.progress;

      if (reducedMotion) {
        current = target;
      } else {
        current = wasmStepTruckProgress(
          current,
          target,
          truck.speedKmh || 58,
          dt,
          !pollingActive
        );
      }

      visualProgress.set(truck.id, current);
      positionTruckNode(node, truck, current, ox, oy, stageWidth, stageHeight, sampleDepth);
    }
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

  pollToggleBtn?.addEventListener('click', () => {
    pollingActive = !pollingActive;
    pollToggleBtn.textContent = pollingActive ? 'Pause Live Map' : 'Resume Live Map';
    if (pollingActive) {
      lastFrameTime = performance.now();
      schedulePoll();
    } else if (pollTimer) {
      clearTimeout(pollTimer);
    }
  });

  refreshBtn?.addEventListener('click', () => {
    fetchTrackingData();
  });

  subscribe((state, prev) => {
    if (
      state.selectedOrderId !== prev.selectedOrderId ||
      state.selectedTruckId !== prev.selectedTruckId ||
      state.user.role !== prev.user.role
    ) {
      renderMapTrucks();
      renderFleetCards();
      renderQuickChips();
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
