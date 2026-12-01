/**
 * Signal Ahead! — Portal, RBAC & Firebase Auth Modal
 * Gives hackathon judges 1-click portal switching (Customer, Driver, Dispatcher, Admin)
 * alongside live Firebase Auth (SDK 13.4.0) and an explicit RBAC Capability Matrix.
 */

import {
  firebaseRegisterEmail,
  firebaseSignInEmail,
  firebaseSignInGuest,
  firebaseSignOutUser,
  getFirebaseSnapshot,
  initFirebaseClient,
} from '../firebase-client.js';
import { CAPABILITIES, ROLE_LIST, ROLE_META, can } from '../rbac.js';
import {
  getState,
  setFirebaseAuthState,
  setUserRole,
  showToast,
  subscribe,
} from '../state.js';

const CAPABILITY_LABELS = [
  [CAPABILITIES.TRACK_OWN_PARCEL, 'Track Waybill & Timeline'],
  [CAPABILITIES.TRACK_ALL_FLEET, 'View Full Fleet Canyon Map'],
  [CAPABILITIES.EDIT_DELIVERY_NOTES, 'Edit Delivery Instructions'],
  [CAPABILITIES.CREATE_SHIPMENT, 'Dispatch / Create Orders'],
  [CAPABILITIES.MARK_DELIVERED, 'Confirm P0 Delivery'],
  [CAPABILITIES.REASSIGN_TRUCK, 'Reassign Route Units'],
  [CAPABILITIES.UPLOAD_POD_PHOTOS, 'Upload POD Photos'],
  [CAPABILITIES.VIEW_AUDIT_LOGS, 'Inspect Audit Trail'],
];

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function initAuthAndPortalUI() {
  const portalTriggerBtn = document.getElementById('nav-portal-btn');
  const portalRoleLabel = document.getElementById('nav-portal-label');
  const modalBackdrop = document.getElementById('auth-modal-backdrop');
  const modalBody = document.getElementById('auth-modal-body');
  const modalCloseBtn = document.getElementById('auth-modal-close');
  const heroRoleBar = document.getElementById('hero-role-bar');

  function openModal() {
    if (!modalBackdrop) return;
    modalBackdrop.hidden = false;
    renderModal();
  }

  function closeModal() {
    if (!modalBackdrop) return;
    modalBackdrop.hidden = true;
    portalTriggerBtn?.focus();
  }

  function renderHeroRoleBar() {
    if (!heroRoleBar) return;
    const { user } = getState();
    heroRoleBar.innerHTML = ROLE_LIST.map((roleId) => {
      const meta = ROLE_META[roleId];
      const active = user.role === roleId;
      return `
        <button
          type="button"
          class="signal-switch-btn"
          data-role-switch="${escapeHtml(roleId)}"
          aria-pressed="${String(active)}"
        >
          <span>${escapeHtml(meta.label)}</span>
        </button>
      `;
    }).join('');

    for (const btn of heroRoleBar.querySelectorAll('[data-role-switch]')) {
      btn.addEventListener('click', () => {
        const nextRole = btn.getAttribute('data-role-switch');
        setUserRole(nextRole);
        showToast(`Switched to ${ROLE_META[nextRole].label} portal`, 'info');
      });
    }
  }

  function renderModal() {
    if (!modalBody) return;
    const { user } = getState();
    const fb = getFirebaseSnapshot();

    modalBody.innerHTML = `
      <div class="modal-section">
        <div class="modal-section-head">
          <h3>1. Instant Judge Portal Switcher (RBAC)</h3>
          <span class="mini-badge">No signup required to explore</span>
        </div>
        <div class="portal-cards-grid">
          ${ROLE_LIST.map((roleId) => {
            const meta = ROLE_META[roleId];
            const active = user.role === roleId;
            return `
              <button
                type="button"
                class="portal-role-card ${active ? 'is-selected' : ''}"
                data-modal-role="${escapeHtml(roleId)}"
              >
                <div class="order-id-row">
                  <strong>${escapeHtml(meta.label)}</strong>
                  <span class="mini-badge">${escapeHtml(meta.badge)}</span>
                </div>
                <p class="card-meta">${escapeHtml(meta.summary)}</p>
              </button>
            `;
          }).join('')}
        </div>
      </div>

      <div class="modal-section">
        <div class="modal-section-head">
          <h3>2. Firebase Authentication (<code>${escapeHtml(fb.projectId)}</code>)</h3>
          <span class="status-badge ${fb.user ? 'badge-healthy' : 'badge-cobalt'}">
            ${fb.user ? `Signed in: ${escapeHtml(fb.user.displayName)}` : 'Quick-Explore Demo Session'}
          </span>
        </div>
        <p class="card-meta">${escapeHtml(user.firebaseStatus)}</p>

        ${
          fb.user
            ? `<div class="toolbar-actions">
                 <button type="button" id="fb-signout-btn" class="btn btn-secondary btn-sm">Sign Out of Firebase</button>
               </div>`
            : `<form id="fb-auth-form" class="fb-auth-form">
                 <div class="form-grid-2">
                   <input name="email" class="pill-input" type="email" placeholder="Email (for Firebase Auth)" required />
                   <input name="password" class="pill-input" type="password" placeholder="Password (6+ chars)" minlength="6" required />
                 </div>
                 <div class="toolbar-actions">
                   <button type="submit" data-fb-action="signin" class="btn btn-primary btn-sm">Sign In</button>
                   <button type="submit" data-fb-action="register" class="btn btn-secondary btn-sm">Create Account</button>
                   <button type="button" id="fb-guest-btn" class="btn btn-secondary btn-sm">Guest Demo Auth</button>
                 </div>
               </form>`
        }
        <p id="fb-auth-feedback" class="card-meta" aria-live="polite"></p>
      </div>

      <div class="modal-section">
        <div class="modal-section-head">
          <h3>3. RBAC Permission Matrix</h3>
          <span class="card-meta">Backed by <code>js/rbac.js</code> &amp; <code>firestore.rules</code></span>
        </div>
        <div class="rbac-table-wrap">
          <table class="rbac-table">
            <thead>
              <tr>
                <th>Capability</th>
                ${ROLE_LIST.map((r) => `<th>${escapeHtml(ROLE_META[r].label)}</th>`).join('')}
              </tr>
            </thead>
            <tbody>
              ${CAPABILITY_LABELS.map(
                ([cap, label]) => `
                <tr>
                  <td>${escapeHtml(label)}</td>
                  ${ROLE_LIST.map((r) => `<td>${can(r, cap) ? 'Yes' : '—'}</td>`).join('')}
                </tr>
              `
              ).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    for (const card of modalBody.querySelectorAll('[data-modal-role]')) {
      card.addEventListener('click', () => {
        const nextRole = card.getAttribute('data-modal-role');
        setUserRole(nextRole);
        showToast(`Active portal: ${ROLE_META[nextRole].label}`, 'info');
        renderModal();
      });
    }

    const fbForm = modalBody.querySelector('#fb-auth-form');
    const feedback = modalBody.querySelector('#fb-auth-feedback');
    let submitAction = 'signin';

    for (const submitter of modalBody.querySelectorAll('[data-fb-action]')) {
      submitter.addEventListener('click', () => {
        submitAction = submitter.getAttribute('data-fb-action') || 'signin';
      });
    }

    fbForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(fbForm);
      const email = String(fd.get('email') || '').trim();
      const password = String(fd.get('password') || '');
      const buttons = fbForm.querySelectorAll('button');
      for (const b of buttons) b.disabled = true;
      if (feedback) feedback.textContent = 'Connecting to Firebase Auth…';
      try {
        if (submitAction === 'register') {
          await firebaseRegisterEmail(email, password);
          showToast(`Firebase account created for ${email}`, 'success');
        } else {
          await firebaseSignInEmail(email, password);
          showToast(`Signed in as ${email}`, 'success');
        }
        renderModal();
      } catch (err) {
        if (feedback) {
          feedback.textContent = err?.message || 'Firebase authentication failed.';
        }
      } finally {
        for (const b of buttons) b.disabled = false;
      }
    });

    const guestBtn = modalBody.querySelector('#fb-guest-btn');
    guestBtn?.addEventListener('click', async () => {
      guestBtn.disabled = true;
      if (feedback) feedback.textContent = 'Starting Firebase anonymous session…';
      try {
        await firebaseSignInGuest();
        showToast('Firebase guest session active', 'success');
        renderModal();
      } catch (err) {
        if (feedback) {
          feedback.textContent = err?.message || 'Anonymous sign-in unavailable; Quick-Explore RBAC remains active.';
        }
        guestBtn.disabled = false;
      }
    });

    modalBody.querySelector('#fb-signout-btn')?.addEventListener('click', async () => {
      await firebaseSignOutUser();
      showToast('Signed out of Firebase; Quick-Explore active', 'info');
      renderModal();
    });
  }

  portalTriggerBtn?.addEventListener('click', openModal);
  modalCloseBtn?.addEventListener('click', closeModal);
  modalBackdrop?.addEventListener('click', (e) => {
    if (e.target === modalBackdrop) closeModal();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modalBackdrop && !modalBackdrop.hidden) {
      closeModal();
    }
  });

  subscribe((state) => {
    if (portalRoleLabel) {
      const label = ROLE_META[state.user.role]?.label || 'Customer';
      portalRoleLabel.textContent =
        state.user.authMode === 'firebase' ? `${label} · Firebase` : `${label} Portal`;
    }
    renderHeroRoleBar();
    if (modalBackdrop && !modalBackdrop.hidden) {
      renderModal();
    }
  });

  initFirebaseClient((snapshot) => {
    setFirebaseAuthState(snapshot);
  });
}
