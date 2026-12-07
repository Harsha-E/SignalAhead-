/**
 * Signal Ahead! — Documentary Orchestrator (story-app.js)
 * Coordinates:
 *  - GSAP + ScrollTrigger kinetic typography & chapter rail tracking (with IntersectionObserver fallback)
 *  - Real WebPulse runtime (mock-api, pulse-scheduler, telemetry-probe, chaos-simulator) for Scene 06
 *  - Embedded live Dispatcher Console (app.html) for Scene 07
 *  - Restrained Web Audio soundtrack & cues
 */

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
  initScene04PriorityStreams,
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

async function initChoreography() {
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

    document.querySelectorAll('[data-kinetic]').forEach((heading) => {
      const words = heading.querySelectorAll('.k-word');
      if (!words.length) return;
      gsap.from(words, {
        yPercent: 105,
        opacity: 0,
        duration: 0.65,
        ease: 'power3.out',
        stagger: 0.045,
        scrollTrigger: {
          trigger: heading,
          start: 'top 85%',
          once: true,
        },
      });
    });

    // Subtle parallax on Scene 01 SVG sketch
    const sketch = document.getElementById('opening-sketch-svg');
    if (sketch) {
      gsap.to(sketch, {
        y: -18,
        ease: 'none',
        scrollTrigger: {
          trigger: '#scene-01',
          start: 'top top',
          end: 'bottom top',
          scrub: true,
        },
      });
    }
  } catch {
    // Graceful fallback if CDN is offline: all headings remain visible at opacity 1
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

function bootDocumentary() {
  initOfflineConsoleBridge();
  installMockApi();
  installPulseScheduler();

  initAudioControls();
  initScene02ProblemTimeline();
  initScene03TelemetryGraph();
  initScene04PriorityStreams();
  initScene05CanyonWasm();

  // Embed real chaos-simulator & A/B benchmark inside Scene 06
  initTestNetworkAndHud(document.getElementById('story-network-lab'), null);
  initScene07LiveApp();

  startTelemetryProbe();
  installP0AutoResume();
  initChoreography();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootDocumentary);
} else {
  bootDocumentary();
}
