/**
 * Signal Ahead! — Main Application Entry
 *
 * Strict Fetch Wrapper Composition Order:
 *   1. installMockApi()       — innermost wrapper for /api/* via mockTransport()
 *   2. installPulseScheduler() — outer WebPulse priority queue, coalescing & IDB deferral
 * Pages and telemetry-probe call plain fetch(). Pages never import js/webpulse/*.
 */

import { installMockApi } from './mock-api.js';
import { initHeroParallax } from './hero-parallax.js';
import {
  auditOfflineCache,
  initOfflineConsoleBridge,
  logOfflineProcess,
} from './offline-console.js';
import { installP0AutoResume } from './p0-outbox.js';
import {
  SIGNAL_LABELS,
  SIGNAL_STATES,
  getState,
  setRoute,
  setSelectedOrder,
  subscribe,
  syncServiceWorkerState,
} from './state.js';
import { initAuthAndPortalUI } from './views/auth-modal.js';
import { initOrdersView } from './views/orders-view.js';
import { initPhotosView } from './views/photos-view.js';
import { initTrackView } from './views/track-view.js';
import { initTestNetworkAndHud } from './webpulse/chaos-simulator.js';
import { installPulseScheduler } from './webpulse/pulse-scheduler.js';
import { startTelemetryProbe } from './webpulse/telemetry-probe.js';

const ROUTES = ['home', 'track', 'orders', 'photos', 'test-network'];

function parseHashLocation() {
  const rawHash = window.location.hash.replace(/^#\/?/, '').trim();
  const [pathPart, queryPart] = rawHash.split('?');
  const route = ROUTES.includes((pathPart || '').toLowerCase())
    ? pathPart.toLowerCase()
    : 'home';
  const params = new URLSearchParams(queryPart || '');
  return { route, id: params.get('id') };
}

function updateActiveView(activeRoute) {
  const sections = document.querySelectorAll('.view-section');
  for (const section of sections) {
    const isMatch = section.dataset.route === activeRoute;
    section.classList.toggle('is-active', isMatch);
    section.hidden = !isMatch;
  }

  const navLinks = document.querySelectorAll('[data-nav-route]');
  for (const link of navLinks) {
    const isMatch = link.dataset.navRoute === activeRoute;
    link.classList.toggle('is-active', isMatch);
    if (isMatch) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  }
}

function bindNavigation() {
  const handleHashChange = () => {
    const { route, id } = parseHashLocation();
    if (id) {
      setSelectedOrder(id.toUpperCase());
    }
    setRoute(route);
    updateActiveView(route);
  };

  window.addEventListener('hashchange', handleHashChange);

  if (!window.location.hash) {
    history.replaceState(null, '', '#home');
  }
  handleHashChange();
}

function bindSignalAndToastUI() {
  const navSignalLabel = document.getElementById('nav-signal-label');
  const homeStatRtt = document.getElementById('home-stat-rtt');
  const homeStatSaved = document.getElementById('home-stat-saved');
  const homeStatOffloaded = document.getElementById('home-stat-offloaded');
  const toastEl = document.getElementById('app-toast');

  subscribe((state) => {
    const label = SIGNAL_LABELS[state.signal] || SIGNAL_LABELS[SIGNAL_STATES.HEALTHY];
    if (navSignalLabel) navSignalLabel.textContent = label;
    if (homeStatRtt) {
      homeStatRtt.textContent = state.rtt.actual !== null ? `${state.rtt.actual} ms` : '—';
    }
    if (homeStatSaved) {
      homeStatSaved.textContent = `${state.counters.kbSaved ?? 0} KB`;
    }
    if (homeStatOffloaded) {
      homeStatOffloaded.textContent = String(state.counters.requestsOffloaded ?? 0);
    }

    if (toastEl) {
      if (state.toast) {
        toastEl.hidden = false;
        toastEl.dataset.tone = state.toast.tone || 'info';
        toastEl.textContent = state.toast.message;
      } else {
        toastEl.hidden = true;
      }
    }
  });
}

function bindHeroInteractions() {
  const waybillForm = document.getElementById('hero-waybill-form');
  const waybillInput = document.getElementById('hero-waybill-input');
  const quickBtns = document.querySelectorAll('[data-hero-track]');

  waybillForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = (waybillInput?.value || '').trim().toUpperCase();
    const targetId = raw || getState().selectedOrderId || 'SA-8401';
    setSelectedOrder(targetId);
    window.location.hash = `#track?id=${encodeURIComponent(targetId)}`;
  });

  for (const btn of quickBtns) {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-hero-track');
      if (!id) return;
      setSelectedOrder(id);
      window.location.hash = `#track?id=${encodeURIComponent(id)}`;
    });
  }
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    if (reg.active) {
      syncServiceWorkerState();
      auditOfflineCache();
    }
    navigator.serviceWorker.ready.then(() => {
      syncServiceWorkerState();
      auditOfflineCache();
    });
  } catch (err) {
    logOfflineProcess('OFFLINE', 'sw.js', err?.message || 'Registration skipped');
  }
}

function boot() {
  initOfflineConsoleBridge();
  logOfflineProcess('DOWNLOAD', 'Signal Ahead!', 'Booting WebPulse transport & 3D stages');
  // Strict Fetch Composition Order:
  // 1. Innermost mock transport for /api/*
  installMockApi();
  // 2. Outer WebPulse priority queue & deferral layer
  installPulseScheduler();

  bindNavigation();
  bindSignalAndToastUI();
  initAuthAndPortalUI();
  bindHeroInteractions();

  initTrackView(document.getElementById('view-track'));
  initOrdersView(document.getElementById('view-orders'));
  initPhotosView(document.getElementById('view-photos'));
  initTestNetworkAndHud(
    document.getElementById('view-test-network'),
    document.getElementById('floating-network-hud')
  );

  const heroFrame = document.querySelector('.hero-frame');
  const dioramaStage = document.getElementById('hero-diorama-stage');
  if (dioramaStage) {
    initHeroParallax(dioramaStage, heroFrame || dioramaStage);
  }

  updateActiveView(getState().route);
  startTelemetryProbe();
  installP0AutoResume();
  registerServiceWorker();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
