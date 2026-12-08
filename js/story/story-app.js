/**
 * Signal Ahead! — Poster-Grade Snap & Kinetic Cinema Orchestrator (story-app.js)
 * Coordinates:
 *  - Two-stage asymmetric typing entrance
 *  - Scroll-snap + GSAP ScrollTrigger multi-axis camera choreography
 *  - Physical 3D out-of-frame hero objects emerging from Scene 01 diorama
 *  - Scrubbed telemetry, P0/P1/P2 streams, and Rust/WASM canyon route
 *  - Real WebPulse runtime (chaos-simulator.js) in Scene 06 & app.html in Scene 07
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

function splitKineticHeadings() {
  const targets = document.querySelectorAll('[data-kinetic]');
  targets.forEach((el) => {
    const raw = el.innerHTML;
    const lines = raw.split(/<br\s*\/?>/i);
    el.innerHTML = lines
      .map((line) => {
        const words = line
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .map((w) => `<span class="k-word">${w}</span>`)
          .join(' ');
        return `<span class="k-line">${words}</span>`;
      })
      .join('');
  });
}

function setupChapterObserver(onActive) {
  const scenes = Array.from(document.querySelectorAll('.doc-scene[data-chapter]'));
  const railLinks = Array.from(document.querySelectorAll('.chapter-rail-link'));

  function setActive(ch) {
    railLinks.forEach((link) => {
      link.classList.toggle('is-active', link.dataset.chapterTarget === ch);
    });
    if (typeof onActive === 'function') onActive(ch);
  }

  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActive(entry.target.dataset.chapter);
          }
        }
      },
      { rootMargin: '-35% 0px -45% 0px', threshold: 0.05 }
    );
    scenes.forEach((s) => io.observe(s));
  }
}

function runCinemaEntrance(onSettled) {
  const overlay = document.getElementById('cinema-entrance');
  const text1El = document.getElementById('entrance-text-1');
  const text2El = document.getElementById('entrance-text-2');
  const caret1 = document.getElementById('entrance-caret-1');
  const caret2 = document.getElementById('entrance-caret-2');
  const stage2El = document.getElementById('entrance-stage-2');
  const skipBtn = document.getElementById('entrance-skip-btn');

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!overlay || !text1El || !text2El || reducedMotion) {
    if (overlay) overlay.classList.add('is-gone');
    onSettled?.();
    return;
  }

  let finished = false;
  let timerId = 0;

  const cleanupListeners = () => {
    overlay.removeEventListener('click', skipNow);
    skipBtn?.removeEventListener('click', skipNow);
    window.removeEventListener('wheel', skipNow);
    window.removeEventListener('touchstart', skipNow);
    window.removeEventListener('keydown', onKeyDown);
  };

  const finishEntrance = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timerId);
    cleanupListeners();
    overlay.classList.add('is-exiting');
    setTimeout(() => {
      overlay.classList.add('is-gone');
      onSettled?.();
    }, 520);
  };

  const skipNow = (e) => {
    if (e?.type === 'click') e.stopPropagation();
    finishEntrance();
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
      finishEntrance();
    }
  };

  overlay.addEventListener('click', skipNow);
  skipBtn?.addEventListener('click', skipNow);
  window.addEventListener('wheel', skipNow, { passive: true, once: true });
  window.addEventListener('touchstart', skipNow, { passive: true, once: true });
  window.addEventListener('keydown', onKeyDown);

  const line1 = 'WHY? WHAT? WHEN SIGNAL VANISHES.';
  const line2 = 'PREDICTIVE TELEMETRY · 15S AHEAD.';

  const typeString = (el, str, speedMs, done) => {
    let idx = 0;
    const step = () => {
      if (finished) return;
      idx += 1;
      el.textContent = str.slice(0, idx);
      if (idx < str.length) {
        const ch = str[idx - 1];
        const pause = ch === '?' || ch === '.' ? speedMs * 4.5 : speedMs;
        timerId = setTimeout(step, pause);
      } else {
        done?.();
      }
    };
    timerId = setTimeout(step, 180);
  };

  typeString(text1El, line1, 30, () => {
    if (finished) return;
    caret1?.classList.add('is-done');
    stage2El?.classList.add('is-active');
    typeString(text2El, line2, 26, () => {
      if (finished) return;
      timerId = setTimeout(() => {
        caret2?.classList.add('is-done');
        finishEntrance();
      }, 540);
    });
  });
}

function spawnHeroOutOfFrameObjects(gsap, ScrollTrigger) {
  const layer = document.getElementById('hero-3d-flight-layer');
  const diorama = document.getElementById('opening-diorama') || document.getElementById('opening-visual-box');
  if (!layer || !diorama) return;

  layer.innerHTML = '';

  const specs = [
    {
      variant: 'cobalt',
      tag: 'P0 // OUTBOX',
      val: '14ms · ACK',
      exitEdge: 'top',
      dx: -240,
      rx: 28,
      ry: -34,
      rz: -16,
      duration: 6.4,
      delay: 0.15,
    },
    {
      variant: 'amber',
      tag: 'EWMA // SLOPE',
      val: '+18.4 ms/s',
      exitEdge: 'top',
      dx: 160,
      rx: -24,
      ry: 32,
      rz: 14,
      duration: 7.2,
      delay: 1.35,
    },
    {
      variant: 'terracotta',
      tag: 'CANYON // SEC 04',
      val: 'OCCLUSION',
      exitEdge: 'bottom',
      dx: -180,
      rx: 34,
      ry: 26,
      rz: -22,
      duration: 6.8,
      delay: 0.75,
    },
    {
      variant: 'obsidian',
      tag: 'IDB // BUFFER',
      val: 'QUEUE 03',
      exitEdge: 'bottom',
      dx: 210,
      rx: -30,
      ry: -28,
      rz: 18,
      duration: 7.5,
      delay: 2.1,
    },
    {
      variant: 'cobalt',
      tag: 'HORIZON // 15S',
      val: 'PRE-STAGE',
      exitEdge: 'top',
      dx: -45,
      rx: 20,
      ry: 38,
      rz: -9,
      duration: 8.1,
      delay: 2.85,
    },
  ];

  const launchShard = (spec, index) => {
    const el = document.createElement('div');
    el.className = `hero-3d-shard hero-3d-shard--${spec.variant}`;
    el.innerHTML = `<span class="hero-3d-shard-tag">${spec.tag}</span><span class="hero-3d-shard-val">${spec.val}</span>`;
    layer.appendChild(el);

    const runCycle = () => {
      const rect = diorama.getBoundingClientRect();
      const originX = rect.left + rect.width * (0.28 + ((index * 0.17) % 0.48));
      const originY = rect.top + rect.height * (0.26 + ((index * 0.19) % 0.44));
      const endY = spec.exitEdge === 'top' ? -220 : window.innerHeight + 220;

      gsap.fromTo(
        el,
        {
          x: originX,
          y: originY,
          z: -160,
          scale: 0.42,
          opacity: 0,
          rotateX: spec.rx * -0.8,
          rotateY: spec.ry * -0.8,
          rotateZ: spec.rz * -0.5,
        },
        {
          x: originX + spec.dx,
          y: endY,
          z: 240,
          scale: 1.08,
          opacity: 1,
          rotateX: spec.rx,
          rotateY: spec.ry,
          rotateZ: spec.rz,
          duration: spec.duration,
          delay: spec.delay,
          ease: 'power1.inOut',
          keyframes: {
            opacity: [0, 0.96, 0.96, 0.85],
          },
          onComplete: () => {
            spec.delay = 0.65;
            if (!layer.classList.contains('is-hidden')) {
              runCycle();
            } else {
              gsap.set(el, { opacity: 0 });
            }
          },
        }
      );
    };

    runCycle();
  };

  specs.forEach(launchShard);

  ScrollTrigger.create({
    trigger: '#scene-01',
    start: 'top top',
    end: 'bottom 30%',
    onLeave: () => layer.classList.add('is-hidden'),
    onEnterBack: () => {
      layer.classList.remove('is-hidden');
    },
  });
}

async function initMovieChoreography(controllers) {
  splitKineticHeadings();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  setupChapterObserver();

  if (reducedMotion) {
    runCinemaEntrance();
    return;
  }

  try {
    const [{ gsap }, { ScrollTrigger }] = await Promise.all([
      import('https://cdn.jsdelivr.net/npm/gsap@3.12.5/+esm'),
      import('https://cdn.jsdelivr.net/npm/gsap@3.12.5/ScrollTrigger/+esm'),
    ]);
    gsap.registerPlugin(ScrollTrigger);

    // Smooth anchor navigation for chapter rail & topbar links
    document.querySelectorAll('a[href^="#scene-"]').forEach((anchor) => {
      anchor.addEventListener('click', (e) => {
        const target = document.querySelector(anchor.getAttribute('href'));
        if (target) {
          e.preventDefault();
          target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    });

    // Global top movie progress hairline
    const progressBar = document.getElementById('movie-progress-bar');
    if (progressBar) {
      gsap.to(progressBar, {
        scaleX: 1,
        ease: 'none',
        scrollTrigger: {
          trigger: document.body,
          start: 'top top',
          end: 'bottom bottom',
          scrub: true,
        },
      });
    }

    // Kinetic word-mask reveals triggered at each chapter snap point
    document.querySelectorAll('[data-kinetic]').forEach((heading) => {
      const words = heading.querySelectorAll('.k-word');
      if (!words.length) return;
      gsap.from(words, {
        yPercent: 108,
        opacity: 0,
        duration: 0.72,
        ease: 'power3.out',
        stagger: 0.04,
        scrollTrigger: {
          trigger: heading,
          start: 'top 84%',
          toggleActions: 'play none none reverse',
        },
      });
    });

    // Multi-axis camera choreography at each chapter snap point
    const cameraRigs = [
      { id: '#camera-scene-02', y: 28, rotateX: 4, rotateY: -2, scale: 0.96 },
      { id: '#camera-scene-03', y: 26, rotateX: -3, rotateY: 2.5, scale: 0.96 },
      { id: '#camera-scene-04', y: 28, rotateX: 3.5, rotateY: 1.5, scale: 0.96 },
      { id: '#story-network-lab', y: 24, rotateX: 2.5, rotateY: -1.5, scale: 0.97 },
    ];
    cameraRigs.forEach((rig) => {
      const el = document.querySelector(rig.id);
      if (!el) return;
      gsap.from(el, {
        y: rig.y,
        rotateX: rig.rotateX,
        rotateY: rig.rotateY,
        scale: rig.scale,
        opacity: 0.88,
        duration: 0.75,
        ease: 'power3.out',
        scrollTrigger: {
          trigger: el,
          start: 'top 78%',
          toggleActions: 'play none none reverse',
        },
      });
    });

    // Scene 01 Camera Dolly into the 2.5D WebGL Diorama
    const openingBox = document.getElementById('opening-visual-box');
    const openingDiorama = document.getElementById('opening-diorama');
    if (openingBox && openingDiorama) {
      gsap.timeline({
        scrollTrigger: {
          trigger: '#scene-01',
          start: 'top top',
          end: 'bottom top',
          scrub: 0.6,
        },
      })
        .to(openingBox, { y: -22, ease: 'none' }, 0)
        .to(openingDiorama, { scale: 1.12, ease: 'none' }, 0);
    }

    // Scene 02 Scrubbed Deterioration Timeline
    let lastPhase = 'healthy';
    ScrollTrigger.create({
      trigger: '#scene-02',
      start: 'top 65%',
      end: 'bottom 35%',
      scrub: true,
      onUpdate: (self) => {
        const p = self.progress;
        const nextPhase = p < 0.34 ? 'healthy' : p < 0.68 ? 'degrading' : 'deadzone';
        if (nextPhase !== lastPhase) {
          lastPhase = nextPhase;
          controllers.scene02?.selectPhase(nextPhase);
        }
      },
    });

    // Scene 03 Scrubbed RTT Projection Curve
    ScrollTrigger.create({
      trigger: '#scene-03',
      start: 'top 65%',
      end: 'bottom 35%',
      scrub: true,
      onUpdate: (self) => {
        controllers.scene03?.setScrubProgress(self.progress);
      },
    });

    // Scene 04 Scrubbed P0/P1/P2 Stream States
    ScrollTrigger.create({
      trigger: '#scene-04',
      start: 'top 65%',
      end: 'bottom 35%',
      scrub: true,
      onUpdate: (self) => {
        controllers.scene04?.setStateFromScroll(self.progress);
      },
    });

    // Scene 05 Camera Push-in + Rust/WASM Truck Scrubbing through Tunnel Sector 4
    const routeStage = document.getElementById('story-route-stage');
    if (routeStage) {
      gsap.fromTo(
        routeStage,
        { scale: 0.96, rotateX: 3 },
        {
          scale: 1.03,
          rotateX: 0,
          ease: 'none',
          scrollTrigger: {
            trigger: '#scene-05',
            start: 'top 75%',
            end: 'bottom 25%',
            scrub: 0.6,
            onUpdate: (self) => {
              controllers.scene05?.setScrollProgress(self.progress);
            },
          },
        }
      );
    }

    // Scene 07 & Scene 08 Camera Reveal
    gsap.from('#camera-scene-07', {
      scale: 0.95,
      y: 28,
      opacity: 0.85,
      ease: 'power2.out',
      scrollTrigger: {
        trigger: '#scene-07',
        start: 'top 80%',
        end: 'top 35%',
        scrub: 0.5,
      },
    });

    gsap.from('#camera-scene-08 .arch-flow-node', {
      y: 22,
      opacity: 0,
      duration: 0.5,
      stagger: 0.06,
      ease: 'power2.out',
      scrollTrigger: {
        trigger: '#camera-scene-08',
        start: 'top 84%',
        toggleActions: 'play none none reverse',
      },
    });

    // Run Two-Stage Entrance, then settle Scene 01 + spawn out-of-frame 3D shards
    runCinemaEntrance(() => {
      gsap.from('#camera-scene-01', {
        y: 24,
        scale: 0.97,
        opacity: 0.88,
        duration: 0.8,
        ease: 'power3.out',
      });
      spawnHeroOutOfFrameObjects(gsap, ScrollTrigger);
    });
  } catch {
    // Graceful fallback if CDN is offline
    runCinemaEntrance();
  }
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
      // Ignore cross-origin or unready iframe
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

  const controllers = {
    scene02: initScene02ProblemTimeline(),
    scene03: initScene03TelemetryGraph(),
    scene04: initScene04Controller(),
    scene05: await initScene05CanyonWasm(),
  };

  initTestNetworkAndHud(document.getElementById('story-network-lab'), null);
  initScene07LiveApp();

  startTelemetryProbe();
  installP0AutoResume();
  initMovieChoreography(controllers);

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootDocumentary);
} else {
  bootDocumentary();
}
