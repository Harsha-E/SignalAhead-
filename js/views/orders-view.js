/**
 * Signal Ahead! — Orders View (#orders)
 * Professional parcel order list, shipment creation, truck reassignment,
 * P0 durable delivery confirmations (IndexedDB outbox + idempotency keys),
 * chain-of-custody receipt inspector, and RBAC-gated Admin audit feed.
 */

import { executeWithP0Durability, listP0Operations, retryFailedP0Operation } from '../p0-outbox.js';
import { CAPABILITIES, can, getRoleMeta } from '../rbac.js';
import { getState, setSelectedOrder, setSelectedTruck, showToast, subscribe } from '../state.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function statusChipClass(status) {
  if (status === 'delivered') return 'badge-healthy';
  if (status === 'approaching-tunnel') return 'badge-predicted';
  return 'badge-cobalt';
}

function statusText(status) {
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

export function initOrdersView(rootEl) {
  if (!rootEl) return;

  let orders = [];
  let trucks = [];
  let p0Ops = [];
  let auditLogs = [];
  let statusFilter = 'all';
  let searchQuery = '';
  let inspectedOrderId = null;

  rootEl.innerHTML = `
    <div class="section-stack">
      <div class="paper-card section-card">
        <div class="section-header-row">
          <div>
            <span class="section-eyebrow">P0 Critical Mutations &amp; Dispatch</span>
            <h2 id="orders-heading" class="section-title">Orders</h2>
            <p id="orders-role-banner" class="section-subtitle"></p>
          </div>
          <div class="toolbar-actions">
            <button type="button" id="orders-new-toggle" class="btn btn-primary btn-sm">
              + New Shipment
            </button>
            <button type="button" id="orders-refresh-btn" class="btn btn-secondary btn-sm">
              Refresh
            </button>
          </div>
        </div>

        <!-- RBAC Create Shipment Form (Dispatcher & Admin) -->
        <form id="orders-create-form" class="mini-card create-order-panel" hidden>
          <div class="create-order-head">
            <h3>Create Parcel Shipment</h3>
            <button type="button" id="orders-create-cancel" class="btn btn-secondary btn-sm">Close</button>
          </div>
          <div class="form-grid-4">
            <label class="field-group">
              <span>Customer Name</span>
              <input name="customer" class="pill-input" type="text" required placeholder="e.g. Arjun Mehta" />
            </label>
            <label class="field-group">
              <span>Destination</span>
              <input name="destination" class="pill-input" type="text" required placeholder="e.g. 24 Koramangala 4th Block, Bengaluru" />
            </label>
            <label class="field-group">
              <span>Assigned Truck</span>
              <select name="assignedTruck" class="pill-input">
                <option value="TRK-04">TRK-04 (Priya Nair)</option>
                <option value="TRK-01">TRK-01 (Aarav Sharma)</option>
                <option value="TRK-02">TRK-02 (Ananya Iyer)</option>
                <option value="TRK-03">TRK-03 (Rohan Kulkarni)</option>
              </select>
            </label>
            <label class="field-group">
              <span>Service Tier</span>
              <select name="serviceTier" class="pill-input">
                <option value="Priority Express">Priority Express</option>
                <option value="Cold-Chain Medical">Cold-Chain Medical</option>
                <option value="Standard Ground">Standard Ground</option>
              </select>
            </label>
          </div>
          <div class="create-order-footer">
            <input name="instructions" class="pill-input" type="text" placeholder="Delivery instructions (optional)…" />
            <button type="submit" class="btn btn-primary btn-sm">Dispatch Parcel (P0)</button>
          </div>
        </form>

        <!-- Search & Filter Bar -->
        <div class="orders-controls">
          <input
            id="orders-search"
            class="pill-input"
            type="search"
            placeholder="Filter by Order ID, customer, destination, or truck…"
            aria-label="Filter orders"
          />
          <div class="filter-pills" role="group" aria-label="Filter orders by status">
            <button type="button" class="filter-pill is-active" data-order-filter="all">All</button>
            <button type="button" class="filter-pill" data-order-filter="in-transit">In Transit</button>
            <button type="button" class="filter-pill" data-order-filter="approaching-tunnel">Near Tunnel</button>
            <button type="button" class="filter-pill" data-order-filter="delivered">Delivered</button>
          </div>
        </div>

        <!-- Durable P0 IndexedDB Outbox Bar -->
        <div id="orders-p0-outbox" class="outbox-strip" aria-live="polite"></div>

        <!-- Orders List -->
        <div id="orders-list" class="orders-grid"></div>

        <!-- Order Receipt / Chain-of-Custody Modal -->
        <div id="orders-receipt-panel" class="mini-card receipt-drawer" hidden></div>

        <!-- Admin / Dispatcher Audit Trail -->
        <div id="orders-audit-panel" class="mini-card audit-panel" hidden></div>
      </div>
    </div>
  `;

  const roleBannerEl = rootEl.querySelector('#orders-role-banner');
  const newToggleBtn = rootEl.querySelector('#orders-new-toggle');
  const refreshBtn = rootEl.querySelector('#orders-refresh-btn');
  const createForm = rootEl.querySelector('#orders-create-form');
  const createCancelBtn = rootEl.querySelector('#orders-create-cancel');
  const searchInput = rootEl.querySelector('#orders-search');
  const filterBtns = rootEl.querySelectorAll('[data-order-filter]');
  const outboxEl = rootEl.querySelector('#orders-p0-outbox');
  const listEl = rootEl.querySelector('#orders-list');
  const receiptEl = rootEl.querySelector('#orders-receipt-panel');
  const auditEl = rootEl.querySelector('#orders-audit-panel');

  function renderOutbox() {
    if (!outboxEl) return;
    if (!p0Ops.length) {
      outboxEl.innerHTML = `
        <span class="outbox-title">P0 Delivery Outbox (IndexedDB)</span>
        <span class="card-meta">No pending mutations (idempotency protection ready)</span>
      `;
      return;
    }

    const latest = p0Ops.slice(-4).reverse();
    outboxEl.innerHTML = `
      <span class="outbox-title">P0 Delivery Outbox (IndexedDB)</span>
      <div class="outbox-chips">
        ${latest
          .map(
            (op) => `
            <span class="outbox-chip outbox-chip--${escapeHtml(op.status)}">
              <strong>${escapeHtml(op.orderId)}</strong>: ${escapeHtml(op.status)}
              ${
                op.status === 'failed'
                  ? `<button type="button" class="link-btn" data-retry-p0="${escapeHtml(op.idempotencyKey)}">Retry</button>`
                  : ''
              }
            </span>
          `
          )
          .join('')}
      </div>
    `;

    for (const btn of outboxEl.querySelectorAll('[data-retry-p0]')) {
      btn.addEventListener('click', async () => {
        const key = btn.getAttribute('data-retry-p0');
        const res = await retryFailedP0Operation(key);
        if (res?.ok) {
          showToast(`P0 confirmation recovered for ${res.record.orderId}`, 'success');
        } else {
          showToast('Retry failed; operation remains safely queued in IndexedDB', 'error');
        }
        await refreshOrders();
      });
    }
  }

  function renderReceipt() {
    if (!receiptEl) return;
    const order = orders.find((o) => o.id === inspectedOrderId);
    if (!order) {
      receiptEl.hidden = true;
      return;
    }

    receiptEl.hidden = false;
    receiptEl.innerHTML = `
      <div class="receipt-head">
        <div>
          <span class="mini-badge">Chain-of-Custody Receipt</span>
          <h3>${escapeHtml(order.id)} — ${escapeHtml(order.customer)}</h3>
        </div>
        <button type="button" id="receipt-close-btn" class="btn btn-secondary btn-sm">Close</button>
      </div>
      <p class="card-meta">
        Destination: ${escapeHtml(order.destination)} | Weight: ${escapeHtml(order.weightKg)} kg |
        Idempotency Key: <code>${escapeHtml(order.idempotencyKey || 'not-yet-committed')}</code>
      </p>
      <ol class="milestone-list">
        ${order.milestones
          .map(
            (m) => `
          <li class="milestone-item ${m.done ? 'is-done' : ''}">
            <span class="milestone-dot" aria-hidden="true"></span>
            <div>
              <div class="milestone-title">${escapeHtml(m.title)}</div>
              <div class="milestone-meta">${escapeHtml(m.place)} · ${escapeHtml(m.time)}</div>
            </div>
          </li>
        `
          )
          .join('')}
      </ol>
    `;

    receiptEl.querySelector('#receipt-close-btn')?.addEventListener('click', () => {
      inspectedOrderId = null;
      renderReceipt();
    });
  }

  function renderAuditPanel() {
    if (!auditEl) return;
    const { user } = getState();
    if (!can(user.role, CAPABILITIES.VIEW_AUDIT_LOGS)) {
      auditEl.hidden = true;
      return;
    }

    auditEl.hidden = false;
    auditEl.innerHTML = `
      <div class="receipt-head">
        <div>
          <span class="rbac-tag">RBAC: Dispatcher / Admin Audit Trail</span>
          <h3>Recent Logistics Events</h3>
        </div>
      </div>
      <ul class="audit-list">
        ${auditLogs
          .slice(0, 6)
          .map(
            (log) => `
          <li class="audit-item">
            <span class="audit-action">${escapeHtml(log.action)}</span>
            <span>${escapeHtml(log.detail)}</span>
            <span class="card-meta">${escapeHtml(log.actor)} · ${new Date(log.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
          </li>
        `
          )
          .join('')}
      </ul>
    `;
  }

  function renderOrdersList() {
    if (!listEl) return;
    const { user } = getState();
    const roleMeta = getRoleMeta(user.role);
    const canDeliver = can(user.role, CAPABILITIES.MARK_DELIVERED);
    const canCreate = can(user.role, CAPABILITIES.CREATE_SHIPMENT);
    const canReassign = can(user.role, CAPABILITIES.REASSIGN_TRUCK);

    if (roleBannerEl) {
      roleBannerEl.textContent = `${roleMeta.label} Portal — ${roleMeta.summary}`;
    }

    if (newToggleBtn) {
      newToggleBtn.disabled = !canCreate;
      newToggleBtn.title = canCreate
        ? 'Create a new parcel shipment'
        : 'Switch to Dispatcher or Admin role to dispatch new shipments';
    }
    if (!canCreate && createForm) {
      createForm.hidden = true;
    }

    const filtered = orders.filter((order) => {
      if (statusFilter !== 'all' && order.status !== statusFilter) return false;
      if (searchQuery) {
        const hay = `${order.id} ${order.customer} ${order.destination} ${order.assignedTruck}`.toLowerCase();
        if (!hay.includes(searchQuery)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      listEl.innerHTML = `<div class="mini-card empty-card">No matching orders found.</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map((order) => {
        const latestOp = [...p0Ops].reverse().find((op) => op.orderId === order.id);
        const p0State = latestOp?.status || order.p0SyncState || 'confirmed';
        const isDelivered = order.status === 'delivered';

        return `
          <article class="mini-card order-card" data-order-id="${escapeHtml(order.id)}">
            <div class="order-card-top">
              <div>
                <div class="order-id-row">
                  <strong class="order-id">${escapeHtml(order.id)}</strong>
                  <span class="status-badge ${statusChipClass(order.status)}">${escapeHtml(statusText(order.status))}</span>
                  <span class="p0-badge p0-badge--${escapeHtml(p0State)}">P0: ${escapeHtml(p0State)}</span>
                </div>
                <div class="order-customer">${escapeHtml(order.customer)}</div>
                <div class="card-meta">${escapeHtml(order.destination)}</div>
              </div>
              <div class="order-eta-col">
                <span class="meta-label">ETA</span>
                <strong>${escapeHtml(order.eta)}</strong>
                <span class="card-meta">${escapeHtml(order.serviceTier)} · ${escapeHtml(order.weightKg)} kg</span>
              </div>
            </div>

            <div class="order-card-footer">
              <div class="order-truck-assign">
                <span class="meta-label">Unit:</span>
                ${
                  canReassign && !isDelivered
                    ? `<select id="reassign-${escapeHtml(order.id)}" name="reassign-${escapeHtml(order.id)}" class="mini-select" data-reassign-order="${escapeHtml(order.id)}" aria-label="Reassign truck for ${escapeHtml(order.id)}">
                        ${trucks
                          .map(
                            (t) =>
                              `<option value="${escapeHtml(t.id)}" ${t.id === order.assignedTruck ? 'selected' : ''}>${escapeHtml(t.id)} (${escapeHtml(t.driver)})</option>`
                          )
                          .join('')}
                      </select>`
                    : `<strong>${escapeHtml(order.assignedTruck)}</strong>`
                }
              </div>

              <div class="toolbar-actions">
                <button type="button" class="btn btn-secondary btn-sm" data-track-order="${escapeHtml(order.id)}">
                  Track
                </button>
                <button type="button" class="btn btn-secondary btn-sm" data-inspect-order="${escapeHtml(order.id)}">
                  Receipt
                </button>
                ${
                  isDelivered
                    ? `<span class="delivered-pill">Confirmed Delivered</span>`
                    : canDeliver
                      ? `<button type="button" class="btn btn-primary btn-sm" data-deliver-order="${escapeHtml(order.id)}">
                          Mark delivered
                        </button>`
                      : `<span class="rbac-tag">Driver/Dispatcher action</span>`
                }
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    // Wire per-order buttons
    for (const btn of listEl.querySelectorAll('[data-track-order]')) {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-track-order');
        const order = orders.find((o) => o.id === id);
        if (order) {
          setSelectedOrder(order.id);
          if (order.assignedTruck) setSelectedTruck(order.assignedTruck);
          window.location.hash = '#track';
        }
      });
    }

    for (const btn of listEl.querySelectorAll('[data-inspect-order]')) {
      btn.addEventListener('click', () => {
        inspectedOrderId = btn.getAttribute('data-inspect-order');
        renderReceipt();
      });
    }

    for (const sel of listEl.querySelectorAll('[data-reassign-order]')) {
      sel.addEventListener('change', async () => {
        const orderId = sel.getAttribute('data-reassign-order');
        const truckId = sel.value;
        try {
          const res = await fetch('/api/trucks/reassign', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId, truckId, actor: user.role }),
          });
          if (!res.ok) throw new Error('Reassign failed');
          showToast(`Reassigned ${orderId} to ${truckId}`, 'success');
          await refreshOrders();
        } catch (err) {
          showToast(err.message || 'Unable to reassign truck', 'error');
        }
      });
    }

    for (const btn of listEl.querySelectorAll('[data-deliver-order]')) {
      btn.addEventListener('click', async () => {
        const orderId = btn.getAttribute('data-deliver-order');
        btn.disabled = true;
        btn.textContent = 'Confirming (P0)…';

        const result = await executeWithP0Durability({
          orderId,
          actor: `${user.role}:${user.displayName}`,
        });

        p0Ops = await listP0Operations();
        renderOutbox();

        if (result.ok) {
          showToast(`P0 Delivery confirmed for ${orderId}`, 'success');
          await refreshOrders();
        } else {
          showToast(`Delivery pending in IndexedDB outbox for ${orderId}`, 'error');
          btn.disabled = false;
          btn.textContent = 'Mark delivered';
        }
      });
    }
  }

  async function refreshOrders() {
    try {
      const { user } = getState();
      const fetches = [fetch('/api/orders'), fetch('/api/trucks'), listP0Operations()];
      if (can(user.role, CAPABILITIES.VIEW_AUDIT_LOGS)) {
        fetches.push(fetch('/api/logs'));
      }
      const [ordersRes, trucksRes, ops, logsRes] = await Promise.all(fetches);
      if (ordersRes.ok) {
        orders = (await ordersRes.json()).orders || [];
      }
      if (trucksRes.ok) {
        trucks = (await trucksRes.json()).trucks || [];
      }
      p0Ops = ops || [];
      if (logsRes && logsRes.ok) {
        auditLogs = (await logsRes.json()).logs || [];
      }
      renderOutbox();
      renderOrdersList();
      renderReceipt();
      renderAuditPanel();
    } catch {
      // Network blackout in Standard mode: preserve last rendered list cleanly
    }
  }

  newToggleBtn?.addEventListener('click', () => {
    if (!can(getState().user.role, CAPABILITIES.CREATE_SHIPMENT)) return;
    createForm.hidden = !createForm.hidden;
  });

  createCancelBtn?.addEventListener('click', () => {
    createForm.hidden = true;
  });

  createForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const formData = new FormData(createForm);
    const payload = {
      customer: formData.get('customer'),
      destination: formData.get('destination'),
      assignedTruck: formData.get('assignedTruck'),
      serviceTier: formData.get('serviceTier'),
      instructions: formData.get('instructions'),
      idempotencyKey: `idem-create-${Date.now()}`,
      actor: getState().user.role,
    };

    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error('Could not create shipment');
      const data = await res.json();
      createForm.reset();
      createForm.hidden = true;
      showToast(`Created shipment ${data.order.id}`, 'success');
      await refreshOrders();
    } catch (err) {
      showToast(err.message || 'Create shipment failed', 'error');
    }
  });

  searchInput?.addEventListener('input', () => {
    searchQuery = searchInput.value.trim().toLowerCase();
    renderOrdersList();
  });

  for (const btn of filterBtns) {
    btn.addEventListener('click', () => {
      statusFilter = btn.getAttribute('data-order-filter') || 'all';
      for (const b of filterBtns) {
        b.classList.toggle('is-active', b === btn);
      }
      renderOrdersList();
    });
  }

  refreshBtn?.addEventListener('click', refreshOrders);

  subscribe((state, prev) => {
    if (state.user.role !== prev.user.role) {
      refreshOrders();
    }
    if (state.route === 'orders' && prev.route !== 'orders') {
      refreshOrders();
    }
  });

  window.addEventListener('p0-outbox-updated', refreshOrders);

  refreshOrders();

  return { refresh: refreshOrders };
}
