/**
 * Signal Ahead! — Portfolio Showcase Controller
 * Drives:
 *  1. 4-beat Kinetic Video-Edit Intro (with Skip / Replay & reduced-motion support)
 *  2. Click-to-launch Signal Ahead! (app.html) Mini-Player + Desktop/Mobile viewport toggle
 *  3. Engineering Breakdown Tabs + Embedded Live Network Lab (chaos-simulator.js)
 */

import { installMockApi } from './mock-api.js';
import {
  auditOfflineCache,
  initOfflineConsoleBridge,
  logOfflineProcess,
} from './offline-console.js';
import { installP0AutoResume } from './p0-outbox.js';
import { initTestNetworkAndHud } from './webpulse/chaos-simulator.js';
import { installPulseScheduler } from './webpulse/pulse-scheduler.js';
import { startTelemetryProbe } from './webpulse/telemetry-probe.js';

const KINETIC_BEATS = [
  {
    kicker: '01 / TELEMETRY PRECURSOR',
    headline: 'RTT Slope Rising: 42ms → 380ms',
    sub: 'Most delivery apps wait until a TCP socket times out. WebPulse measures EWMA RTT slope and jitter variance every second to spot dead-zone approaches early.',
  },
  {
    kicker: '02 / PREDICTIVE WINDOW',
    headline: '10–15s Early Warning Before Drop',
    sub: 'Sustained latency slope triggers a proactive signal shift before the truck enters Tunnel Sector 4—giving the app time to step down and protect mutations.',
  },
  {
    kicker: '03 / PRIORITY TIERING + RUST WASM',
    headline: 'P0 Protected, P2 Deferred, 60fps Route',
    sub: 'Critical delivery confirmations compact and persist in IndexedDB; heavy Proof-of-Delivery photos park cleanly until recovery; Rust/WASM aligns trucks along the canyon spline.',
  },
  {
    kicker: '04 / SIGNAL AHEAD!',
    headline: 'Keep Every Canyon Delivery Moving.',
    sub: 'Explore the live Dispatcher Console in the mini-player below, inspect the architecture tabs, or stress-test Tunnel Drop and Sudden Blackout in the Live Network Lab.',
  },
];

function initKineticIntro() {
  const stage = document.getElementById('kinetic-stage');
  const stepPills = Array.from(document.querySelectorAll('[data-kinetic-step]'));
  const replayBtn = document.getElementById('kinetic-replay-btn');
  const skipBtn = document.getElementById('kinetic-skip-btn');

  if (!stage) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let currentBeat = reducedMotion ? KINETIC_BEATS.length - 1 : 0;
  let timerId = null;

  function renderBeat(idx) {
    currentBeat = Math.max(0, Math.min(KINETIC_BEATS.length - 1, idx));
    const beat = KINETIC_BEATS[currentBeat];
    stage.innerHTML = `
      <div class="kinetic-beat is-entering">
        <span class="kinetic-kicker">${beat.kicker}</span>
        <h1 class="kinetic-headline">${beat.headline}</h1>
        <p class="kinetic-sub">${beat.sub}</p>
      </div>
    `;
    stepPills.forEach((pill, i) => {
      pill.classList.toggle('is-active', i === currentBeat);
      pill.setAttribute('aria-pressed', String(i === currentBeat));
    });
  }

  function stopAutoPlay() {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function startAutoPlay() {
    stopAutoPlay();
    if (reducedMotion) {
      renderBeat(KINETIC_BEATS.length - 1);
      return;
    }
    renderBeat(0);
    timerId = setInterval(() => {
      if (currentBeat < KINETIC_BEATS.length - 1) {
        renderBeat(currentBeat + 1);
      } else {
        stopAutoPlay();
      }
    }, 2200);
  }

  stepPills.forEach((pill) => {
    pill.addEventListener('click', () => {
      stopAutoPlay();
      renderBeat(Number(pill.dataset.kineticStep));
    });
  });

  replayBtn?.addEventListener('click', startAutoPlay);
  skipBtn?.addEventListener('click', () => {
    stopAutoPlay();
    renderBeat(KINETIC_BEATS.length - 1);
  });

  startAutoPlay();
}

function initMiniPlayer() {
  const launchBtn = document.getElementById('player-launch-btn');
  const previewCard = document.getElementById('player-preview-card');
  const iframeEl = document.getElementById('player-iframe');
  const viewportBtns = Array.from(document.querySelectorAll('[data-player-viewport]'));

  if (!launchBtn || !previewCard || !iframeEl) return;

  launchBtn.addEventListener('click', () => {
    if (!iframeEl.getAttribute('src')) {
      iframeEl.setAttribute('src', 'app.html#track');
    }
    previewCard.hidden = true;
    iframeEl.hidden = false;
    launchBtn.textContent = 'Mini-Player Active';
    launchBtn.disabled = true;
  });

  viewportBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-player-viewport');
      iframeEl.classList.toggle('is-mobile', mode === 'mobile');
      viewportBtns.forEach((b) => {
        b.setAttribute('aria-pressed', String(b === btn));
      });
    });
  });
}

function initEngineeringTabs() {
  const tabBtns = Array.from(document.querySelectorAll('[data-tab-target]'));
  const panels = Array.from(document.querySelectorAll('[data-tab-panel]'));

  function activateTab(id) {
    tabBtns.forEach((btn) => {
      const active = btn.getAttribute('data-tab-target') === id;
      btn.setAttribute('aria-selected', String(active));
    });
    panels.forEach((panel) => {
      panel.hidden = panel.getAttribute('data-tab-panel') !== id;
    });
  }

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      activateTab(btn.getAttribute('data-tab-target'));
    });
  });

  if (window.location.hash === '#network-lab') {
    activateTab('network-lab');
    document.getElementById('engineering-tabs')?.scrollIntoView({ behavior: 'smooth' });
  }
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    if (reg.active) auditOfflineCache();
    navigator.serviceWorker.ready.then(() => auditOfflineCache());
  } catch (err) {
    logOfflineProcess('OFFLINE', 'sw.js', err?.message || 'Registration skipped');
  }
}

function bootPortfolio() {
  initOfflineConsoleBridge();
  logOfflineProcess('DOWNLOAD', 'Portfolio + Network Lab', 'Booting WebPulse telemetry');

  installMockApi();
  installPulseScheduler();

  initKineticIntro();
  initMiniPlayer();
  initEngineeringTabs();

  initTestNetworkAndHud(document.getElementById('portfolio-network-lab'), null);

  startTelemetryProbe();
  installP0AutoResume();
  registerServiceWorker();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootPortfolio);
} else {
  bootPortfolio();
}
