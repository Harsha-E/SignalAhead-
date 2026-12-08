/**
 * Signal Ahead! — 8-Slide Fixed-Viewport Fade Presentation (story-app.js)
 * - Every scroll/wheel/swipe/key fades out the current slide and fades in the next
 *   without scrolling the page.
 * - Each slide has its own colour-theory palette and asymmetric "WHAT? / WHY?" typing intro.
 * - Integrates ElevenLabs / Browser reading voice (story-voice.js), physical 3D out-of-frame
 *   hero objects, 2.5D WebGL + Rust/WASM, live Network Lab, and synced app.html iframe.
 */

import { initHeroParallax } from '../hero-parallax.js';
import { installMockApi } from '../mock-api.js';
import { initOfflineConsoleBridge } from '../offline-console.js';
import { installP0AutoResume } from '../p0-outbox.js';
import { getState, subscribe } from '../state.js';
import { initTestNetworkAndHud } from '../webpulse/chaos-simulator.js';
import { installPulseScheduler } from '../webpulse/pulse-scheduler.js';
import { startTelemetryProbe } from '../webpulse/telemetry-probe.js';
import {
  initScene02ProblemTimeline,
  initScene03TelemetryGraph,
  initScene04Controller,
  initScene05CanyonWasm,
} from './story-scenes.js';
import { storyVoice } from './story-voice.js';

const HERO_SHARDS = [
  { label: 'P0 · SA-8401', tone: 'cobalt', dir: 'top', startX: 54, startY: 54, endX: 16, endY: -18, rot: -16 },
  { label: 'DES 15.0s Lead', tone: 'amber', dir: 'top', startX: 66, startY: 46, endX: 84, endY: -16, rot: 14 },
  { label: 'IDB Outbox', tone: 'terracotta', dir: 'bottom', startX: 60, startY: 62, endX: 30, endY: 114, rot: 18 },
  { label: 'WASM 1.4 KB', tone: 'obsidian', dir: 'bottom', startX: 72, startY: 58, endX: 90, endY: 112, rot: -14 },
  { label: 'Wire-ACK', tone: 'cobalt', dir: 'top', startX: 62, startY: 50, endX: 48, endY: -15, rot: 8 },
];

let flightLoopActive = false;
let typingCancelToken = 0;

function spawnHeroOutOfFrameObjects() {
  const layer = document.getElementById('hero-3d-flight-layer');
  if (!layer) return;

  layer.innerHTML = '';
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reducedMotion || flightLoopActive) return;

  flightLoopActive = true;
  const nowBase = performance.now();
  const nodes = HERO_SHARDS.map((spec, idx) => {
    const el = document.createElement('div');
    el.className = `hero-3d-shard hero-3d-shard--${spec.tone}`;
    el.innerHTML = `<span class="hero-3d-dot"></span><span>${spec.label}</span>`;
    layer.appendChild(el);
    return { el, spec, delay: idx * 780, duration: 4800 + idx * 320 };
  });

  const tick = (now) => {
    const isSlide01 = document.documentElement.dataset.activeSlide === '01';
    if (!isSlide01 || document.hidden) {
      layer.style.opacity = '0';
      flightLoopActive = false;
      return;
    }
    layer.style.opacity = '1';

    const vw = window.innerWidth;
    const vh = window.innerHeight;

    nodes.forEach((item) => {
      const elapsed = now - nowBase - item.delay;
      if (elapsed < 0) {
        item.el.style.opacity = '0';
        return;
      }
      const t = (elapsed % item.duration) / item.duration;
      const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const x = (item.spec.startX + (item.spec.endX - item.spec.startX) * ease) * (vw / 100);
      const y = (item.spec.startY + (item.spec.endY - item.spec.startY) * ease) * (vh / 100);
      const z = Math.sin(t * Math.PI) * 90;
      const rotY = item.spec.rot * Math.sin(t * Math.PI);
      const rotX = (item.spec.dir === 'top' ? 14 : -14) * t;
      const opacity = t < 0.14 ? t / 0.14 : t > 0.84 ? (1 - t) / 0.16 : 0.96;

      item.el.style.opacity = opacity.toFixed(2);
      item.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, ${z.toFixed(1)}px) rotateX(${rotX.toFixed(1)}deg) rotateY(${rotY.toFixed(1)}deg)`;
    });

    requestAnimationFrame(tick);
  };

  requestAnimationFrame(tick);
}

async function typeIntoElement(el, text, speedMs, token) {
  if (!el) return;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) {
    el.textContent = text;
    return;
  }

  el.innerHTML = '';
  const textSpan = document.createElement('span');
  const caret = document.createElement('span');
  caret.className = 'type-caret';
  el.appendChild(textSpan);
  el.appendChild(caret);

  for (let i = 1; i <= text.length; i += 1) {
    if (typingCancelToken !== token) return;
    textSpan.textContent = text.slice(0, i);
    await new Promise((r) => setTimeout(r, speedMs));
  }
  if (typingCancelToken === token) {
    caret.remove();
  }
}

async function animateSlideTyping(sceneEl) {
  if (!sceneEl) return;
  typingCancelToken += 1;
  const token = typingCancelToken;

  const leftEl = sceneEl.querySelector('[data-type-left]');
  const rightEl = sceneEl.querySelector('[data-type-right]');
  const leftText = leftEl?.getAttribute('data-type-left') || '';
  const rightText = rightEl?.getAttribute('data-type-right') || '';

  if (rightEl) rightEl.textContent = '';
  await typeIntoElement(leftEl, leftText, 18, token);
  if (typingCancelToken !== token) return;
  await typeIntoElement(rightEl, rightText, 15, token);
}

function initDeckController() {
  const scenes = Array.from(document.querySelectorAll('.doc-scene[data-chapter]'));
  const railLinks = Array.from(document.querySelectorAll('.chapter-rail-link'));
  const progressBar = document.getElementById('movie-progress-bar');

  let activeIndex = 0;
  let lastTransitionAt = 0;
  let touchStartY = null;

  function goToSlide(nextIndex, { updateHash = true } = {}) {
    const clamped = Math.max(0, Math.min(scenes.length - 1, nextIndex));
    if (clamped === activeIndex && scenes[clamped].classList.contains('is-active')) {
      return;
    }

    activeIndex = clamped;
    const activeScene = scenes[activeIndex];
    const ch = activeScene.dataset.chapter || '01';

    document.documentElement.dataset.activeSlide = ch;
    scenes.forEach((s, i) => {
      const isMatch = i === activeIndex;
      s.classList.toggle('is-active', isMatch);
      s.setAttribute('aria-hidden', String(!isMatch));
    });

    railLinks.forEach((link) => {
      link.classList.toggle('is-active', link.dataset.chapterTarget === ch);
    });

    if (progressBar) {
      progressBar.style.transform = `scaleX(${((activeIndex + 1) / scenes.length).toFixed(4)})`;
    }

    if (updateHash && window.location.hash !== `#${activeScene.id}`) {
      history.replaceState(null, '', `#${activeScene.id}`);
    }

    animateSlideTyping(activeScene);
    storyVoice.speakChapter(ch);

    if (ch !== '01') {
      document.getElementById('voice-circular-tip')?.classList.add('is-dismissed');
    }

    if (ch === '01') {
      spawnHeroOutOfFrameObjects();
    }
  }

  function stepSlide(delta) {
    const now = performance.now();
    if (now - lastTransitionAt < 580) return;
    lastTransitionAt = now;
    goToSlide(activeIndex + delta);
  }

  // Wheel / Trackpad: fade between slides without scrolling the page
  window.addEventListener(
    'wheel',
    (e) => {
      if (Math.abs(e.deltaY) < 12) return;
      const scrollable = e.target.closest('#story-network-lab, .slide-inner--scrollable');
      if (scrollable && scrollable.scrollHeight > scrollable.clientHeight + 4) {
        const atTop = scrollable.scrollTop <= 2;
        const atBottom = scrollable.scrollTop + scrollable.clientHeight >= scrollable.scrollHeight - 2;
        if ((e.deltaY < 0 && !atTop) || (e.deltaY > 0 && !atBottom)) {
          return;
        }
      }
      e.preventDefault();
      stepSlide(e.deltaY > 0 ? 1 : -1);
    },
    { passive: false }
  );

  // Touch swipe navigation
  window.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length === 1) touchStartY = e.touches[0].clientY;
    },
    { passive: true }
  );

  window.addEventListener(
    'touchend',
    (e) => {
      if (touchStartY === null || !e.changedTouches.length) return;
      const dy = touchStartY - e.changedTouches[0].clientY;
      touchStartY = null;
      if (Math.abs(dy) > 44) {
        stepSlide(dy > 0 ? 1 : -1);
      }
    },
    { passive: true }
  );

  // Keyboard navigation
  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') {
      e.preventDefault();
      stepSlide(1);
    } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
      e.preventDefault();
      stepSlide(-1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      goToSlide(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      goToSlide(scenes.length - 1);
    }
  });

  // Rail & Jump links
  railLinks.forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const idx = scenes.findIndex((s) => s.dataset.chapter === link.dataset.chapterTarget);
      if (idx >= 0) goToSlide(idx);
    });
  });

  document.querySelectorAll('[data-slide-jump]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      const target = el.getAttribute('data-slide-jump');
      const idx = scenes.findIndex((s) => s.dataset.chapter === target);
      if (idx >= 0) goToSlide(idx);
    });
  });

  document.querySelectorAll('[data-slide-next]').forEach((el) => {
    el.addEventListener('click', () => stepSlide(1));
  });

  window.addEventListener('hashchange', () => {
    const id = window.location.hash.replace('#', '');
    const idx = scenes.findIndex((s) => s.id === id);
    if (idx >= 0) goToSlide(idx, { updateHash: false });
  });

  // Initial slide from URL hash (or 01)
  const initialId = window.location.hash.replace('#', '');
  const initialIdx = Math.max(0, scenes.findIndex((s) => s.id === initialId));
  activeIndex = -1;
  goToSlide(initialIdx, { updateHash: false });

  return {
    getActiveChapter: () => scenes[activeIndex]?.dataset.chapter || '01',
    goToSlide,
  };
}

function initVoiceControls(deckApi) {
  const btn = document.getElementById('doc-voice-toggle');
  const labelEl = document.getElementById('doc-voice-label');
  const tipEl = document.getElementById('voice-circular-tip');
  const permModal = document.getElementById('voice-permission-modal');
  const allowBtn = document.getElementById('voice-allow-btn');
  const muteBtn = document.getElementById('voice-mute-btn');
  if (!btn) return;

  const renderLabel = (on) => {
    btn.setAttribute('aria-pressed', String(on));
    if (labelEl) labelEl.textContent = on ? 'Voice: On' : 'Voice: Off';
    if (on && tipEl) {
      tipEl.classList.add('is-dismissed');
    }
  };

  const dismissVoiceTip = () => {
    tipEl?.classList.add('is-dismissed');
  };

  storyVoice.onStateChange = renderLabel;
  btn.addEventListener('click', () => {
    const on = storyVoice.toggle(deckApi.getActiveChapter());
    renderLabel(on);
    dismissVoiceTip();
  });
  btn.addEventListener('blur', dismissVoiceTip);
  window.addEventListener('wheel', dismissVoiceTip, { once: true, passive: true });
  window.addEventListener('touchstart', dismissVoiceTip, { once: true, passive: true });

  const closePermModal = (enableVoice) => {
    if (permModal) permModal.classList.add('is-hidden');
    if (enableVoice && !storyVoice.isEnabled()) {
      const on = storyVoice.toggle(deckApi.getActiveChapter());
      renderLabel(on);
    }
  };

  allowBtn?.addEventListener('click', () => closePermModal(true));
  muteBtn?.addEventListener('click', () => closePermModal(false));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && permModal && !permModal.classList.contains('is-hidden')) {
      closePermModal(false);
    }
  });
}

function initScene07LiveApp() {
  const iframe = document.getElementById('doc-live-iframe');
  const vpBtns = Array.from(document.querySelectorAll('[data-live-viewport]'));
  if (!iframe) return;

  const pushStateToIframe = (state) => {
    try {
      iframe.contentWindow?.postMessage(
        {
          type: 'WEBPULSE_PARENT_SYNC',
          signal: state.signal,
          mode: state.mode,
          preset: state.preset,
        },
        window.location.origin
      );
    } catch {
      // Ignore unready iframe
    }
  };

  iframe.addEventListener('load', () => pushStateToIframe(getState()));
  subscribe((state) => pushStateToIframe(state));

  vpBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.liveViewport;
      iframe.classList.toggle('is-mobile', mode === 'mobile');
      vpBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    });
  });
}

async function bootDocumentary() {
  initOfflineConsoleBridge();
  installMockApi();
  installPulseScheduler();

  const openingDiorama = document.getElementById('opening-diorama');
  if (openingDiorama) {
    initHeroParallax(openingDiorama, document.getElementById('opening-visual-box') || openingDiorama);
  }

  initScene02ProblemTimeline();
  initScene03TelemetryGraph();
  initScene04Controller();
  await initScene05CanyonWasm();

  initTestNetworkAndHud(document.getElementById('story-network-lab'), null);
  initScene07LiveApp();

  const deckApi = initDeckController();
  initVoiceControls(deckApi);

  startTelemetryProbe();
  installP0AutoResume();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootDocumentary);
} else {
  bootDocumentary();
}
