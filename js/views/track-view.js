/**
 * Signal Ahead! — Track View (#track)
 * Interactive SVG paper-cut canyon route, live moving trucks, waybill lookup,
 * milestone journey timeline, and RBAC-aware delivery instructions editor.
 */

import { CAPABILITIES, can } from '../rbac.js';
import {
  getState,
  setSelectedOrder,
  setSelectedTruck,
  showToast,
  subscribe,
} from '../state.js';

const POLL_MS = 3500;

const CANYON_STOPS = [
  { id: 'stop-1', name: 'Canyon North Hub', progress: 0.08, detail: 'Dispatch & manifests' },
  { id: 'stop-2', name: 'Red Rock Hub', progress: 0.34, detail: 'Mid-gorge relay' },
  { id: 'stop-3', name: 'Sector 4 Gate', progress: 0.65, detail: 'Dead-zone buffer (10–15s lead)' },
  { id: 'stop-4', name: 'Mesa Ridge Sector 4', progress: 0.91, detail: 'Final drop zone' },
];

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
            <button type="button" id="track-poll-toggle" class="btn btn-secondary btn-sm" aria-pressed="true">
              Pause Live Map
            </button>
            <button type="button" id="track-refresh-btn" class="btn btn-primary btn-sm">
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
          <!-- Interactive SVG Paper-Cut Canyon Map -->
          <div class="mini-card map-card">
            <div class="map-card-header">
              <div>
                <h3 class="card-title">Paper-Cut Canyon Route</h3>
                <p class="card-meta">Click any truck or hub pin to inspect live parcel telemetry</p>
              </div>
              <span class="status-pill status-pill--signal">
                <span class="signal-dot" aria-hidden="true"></span>
                <span id="track-map-signal">Live Telemetry</span>
              </span>
            </div>

            <div class="canyon-map-wrap">
              <svg
                id="canyon-route-svg"
                class="canyon-map-svg"
                viewBox="0 0 760 400"
                role="img"
                aria-label="Interactive canyon delivery route map showing four stops, Tunnel Sector 4, and moving trucks"
              >
                <defs>
                  <filter id="paperShadow" x="-10%" y="-10%" width="120%" height="125%">
                    <feDropShadow dx="0" dy="6" stdDeviation="6" flood-opacity="0.12" />
                  </filter>
                </defs>

                <!-- Layered Paper-Cut Canyon Terraces -->
                <path
                  class="map-layer-1"
                  d="M0,70 Q180,25 360,82 T760,54 L760,400 L0,400 Z"
                  filter="url(#paperShadow)"
                />
                <path
                  class="map-layer-2"
                  d="M0,145 Q210,95 400,152 T760,126 L760,400 L0,400 Z"
                  filter="url(#paperShadow)"
                />
                <path
                  class="map-layer-3"
                  d="M0,235 Q190,192 430,248 T760,210 L760,400 L0,400 Z"
                  filter="url(#paperShadow)"
                />
                <path
                  class="map-layer-4"
                  d="M0,315 Q250,285 490,332 T760,295 L760,400 L0,400 Z"
                />

                <!-- Tunnel Sector 4 Dead-Zone Highlight -->
                <g class="map-tunnel-zone" transform="translate(470, 118)">
                  <rect x="-56" y="-26" width="112" height="58" rx="22" class="map-tunnel-halo" />
                  <path d="M-38,24 L-38,-2 A38,32 0 0,1 38,-2 L38,24 Z" class="map-tunnel-arch" />
                  <text x="0" y="-34" text-anchor="middle" class="map-zone-label">Tunnel Sector 4</text>
                </g>

                <!-- Canyon Highway Track -->
                <path
                  id="canyon-road-casing"
                  class="map-road-casing"
                  d="M 65 295 C 165 290, 200 185, 295 190 C 385 195, 415 125, 495 130 C 575 135, 610 245, 695 232"
                  fill="none"
                />
                <path
                  id="canyon-road-path"
                  class="map-road-surface"
                  d="M 65 295 C 165 290, 200 185, 295 190 C 385 195, 415 125, 495 130 C 575 135, 610 245, 695 232"
                  fill="none"
                />
                <path
                  class="map-road-centerline"
                  d="M 65 295 C 165 290, 200 185, 295 190 C 385 195, 415 125, 495 130 C 575 135, 610 245, 695 232"
                  fill="none"
                />

                <g id="map-stops-layer"></g>
                <g id="map-trucks-layer"></g>
              </svg>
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
  const roadPath = rootEl.querySelector('#canyon-road-path');
  const stopsLayer = rootEl.querySelector('#map-stops-layer');
  const trucksLayer = rootEl.querySelector('#map-trucks-layer');
  const fleetCardsEl = rootEl.querySelector('#track-fleet-cards');
  const detailEl = rootEl.querySelector('#track-parcel-detail');

  function getPointAt(progress) {
    if (!roadPath || typeof roadPath.getTotalLength !== 'function') {
      return { x: 80 + progress * 600, y: 200 };
    }
    const total = roadPath.getTotalLength();
    const clamped = Math.max(0, Math.min(1, progress));
    return roadPath.getPointAtLength(total * clamped);
  }

  function renderStops() {
    if (!stopsLayer) return;
    stopsLayer.innerHTML = CANYON_STOPS.map((stop) => {
      const pt = getPointAt(stop.progress);
      return `
        <g class="map-stop-pin" transform="translate(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})">
          <circle r="11" class="map-stop-ring" />
          <circle r="5" class="map-stop-dot" />
          <text y="24" text-anchor="middle" class="map-stop-label">${escapeHtml(stop.name)}</text>
        </g>
      `;
    }).join('');
  }

  function renderMapTrucks() {
    if (!trucksLayer) return;
    const { selectedTruckId } = getState();

    trucksLayer.innerHTML = trucks
      .map((truck) => {
        const pt = getPointAt(truck.progress);
        const isSelected = truck.id === selectedTruckId;
        const statusClass =
          truck.status === 'approaching-tunnel'
            ? 'is-tunnel'
            : truck.status === 'out-for-delivery'
              ? 'is-near-drop'
              : 'is-steady';

        return `
          <g
            class="map-truck-marker ${statusClass} ${isSelected ? 'is-selected' : ''}"
            transform="translate(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})"
            role="button"
            tabindex="0"
            data-truck-select="${escapeHtml(truck.id)}"
            aria-label="Select ${escapeHtml(truck.id)} carrying ${escapeHtml(truck.activeOrderId)}"
          >
            <circle r="${isSelected ? 22 : 17}" class="truck-halo" />
            <rect x="-15" y="-11" width="30" height="22" rx="8" class="truck-pill" />
            <text y="4" text-anchor="middle" class="truck-code">${escapeHtml(truck.id.replace('TRK-', 'T'))}</text>
          </g>
        `;
      })
      .join('');

    for (const marker of trucksLayer.querySelectorAll('[data-truck-select]')) {
      const selectFn = () => {
        const id = marker.getAttribute('data-truck-select');
        const found = trucks.find((t) => t.id === id);
        if (found) {
          setSelectedTruck(found.id);
          if (found.activeOrderId) setSelectedOrder(found.activeOrderId);
        }
      };
      marker.addEventListener('click', selectFn);
      marker.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          selectFn();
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
        <div class="toolbar-actions">
          <a href="#orders" class="btn btn-secondary btn-sm">Open in Orders</a>
          <a href="#photos" class="btn btn-secondary btn-sm">View POD Photos</a>
        </div>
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

  pollToggleBtn?.addEventListener('click', () => {
    pollingActive = !pollingActive;
    pollToggleBtn.setAttribute('aria-pressed', String(pollingActive));
    pollToggleBtn.textContent = pollingActive ? 'Pause Live Map' : 'Resume Live Map';
    if (pollingActive) {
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

  renderStops();
  fetchTrackingData();
  schedulePoll();

  return {
    refresh: fetchTrackingData,
  };
}
