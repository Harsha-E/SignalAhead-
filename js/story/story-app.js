/**
 * Signal Ahead! — GSAP Scroll-Scrubbed Movie Orchestrator (story-app.js)
 * Coordinates:
 *  - Lenis inertial cinema scroll + GSAP ScrollTrigger pinned/scrubbed camera choreography
 *  - Opening 2.5D WebGL diorama + scrubbed truck/tunnel SVG path
 *  - Scrubbed telemetry, P0/P1/P2 streams, and Rust/WASM canyon route
 *  - Real WebPulse runtime (chaos-simulator.js) in Scene 06 & app.html in Scene 07
 */

import { initHeroParallax } from '../hero-parallax.js';
import { installMockApi } from '../mock-api.js';
import { initOfflineConsoleBridge } from '../offline-console.js';
import { installP0AutoResume } from '../p0-outbox.js';
import { initTestNetworkAndHud } from '../webpulse/chaos-simulator.js';
import { installPulseScheduler } from '../webpulse/pulse-scheduler.js';
import { startTelemetryProbe } from '../webpulse/telemetry-probe.js';
import { docAudio } from './story-audio.js';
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

async function initMovieChoreography(controllers) {
  splitKineticHeadings();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let lastChapter = '01';
  setupChapterObserver((ch) => {
    if (ch !== lastChapter) {
      lastChapter = ch;
      docAudio.playCue('chapter');
    }
  });

  if (reducedMotion) return;

  try {
    const [{ gsap }, { ScrollTrigger }] = await Promise.all([
      import('https://cdn.jsdelivr.net/npm/gsap@3.12.5/+esm'),
      import('https://cdn.jsdelivr.net/npm/gsap@3.12.5/ScrollTrigger/+esm'),
    ]);
    gsap.registerPlugin(ScrollTrigger);

    // Optional Lenis smooth inertial cinema scroll
    try {
      const { default: Lenis } = await import('https://cdn.jsdelivr.net/npm/lenis@1.1.18/+esm');
      const lenis = new Lenis({ duration: 1.15, smoothWheel: true });
      lenis.on('scroll', ScrollTrigger.update);
      gsap.ticker.add((time) => lenis.raf(time * 1000));
      gsap.ticker.lagSmoothing(0);
    } catch {
      // Native scroll remains smooth if Lenis CDN is unavailable
    }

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

    // Kinetic word-mask reveals on every chapter heading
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
          start: 'top 86%',
          once: true,
        },
      });
    });

    // Scene 01 Camera Dolly + Truck advancing toward Tunnel Sector 4
    const openingTruck = document.getElementById('opening-truck');
    const openingBox = document.getElementById('opening-visual-box');
    if (openingTruck && openingBox) {
      gsap.timeline({
        scrollTrigger: {
          trigger: '#scene-01',
          start: 'top top',
          end: 'bottom top',
          scrub: 0.6,
        },
      })
        .to(openingBox, { scale: 1.07, y: -18, ease: 'none' }, 0)
        .to(openingTruck, { x: 255, y: -32, ease: 'none' }, 0);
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
        once: true,
      },
    });
  } catch {
    // Graceful fallback if CDN is offline
  }
}

function initAudioControls() {
  const btn = document.getElementById('doc-audio-toggle');
  if (!btn) return;

  btn.addEventListener('click', async () => {
    const on = await docAudio.toggle();
    btn.setAttribute('aria-pressed', String(on));
    btn.textContent = on ? 'Sound: On' : 'Sound: Off';
  });
}

function initScene07LiveApp() {
  const iframe = document.getElementById('doc-live-iframe');
  const vpBtns = Array.from(document.querySelectorAll('[data-live-viewport]'));
  if (!iframe) return;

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

  initAudioControls();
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
