/**
 * Signal Ahead! — Interactive Card Deck & Google-Style Scenario FAQ (story.js)
 * Zero auto-play video lock-in, full user control, short copy, tactile card play,
 * and scenario-driven popups linking straight into the live Signal Ahead! app.
 */

// Subtle optional tactile click SFX (off by default, controlled by user)
class TactileAudio {
  constructor() {
    this.enabled = false;
    this.ctx = null;
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled && !this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.enabled && this.ctx?.state === 'suspended') {
      this.ctx.resume();
    }
    if (this.enabled) this.click(520);
    return this.enabled;
  }

  click(freq = 440) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.06);
  }
}

const SCENARIO_FAQS = [
  {
    id: 'tunnel',
    keywords: 'tunnel drop dead zone truck canyon predict 15s',
    question: 'What happens when a truck approaches a canyon tunnel?',
    shortAnswer:
      'telemetry-probe.js spots rising RTT slope 10–15s before the drop, switches signal to "predicted", pre-caches routes, and holds heavy uploads.',
    tag: 'Predictable · 10–15s Lead',
    tagClass: 'tag--predicted',
    standardOutcome: 'Polls keep firing at full rate, photo upload stalls at 900ms, UI spinner hangs.',
    webpulseOutcome: 'P0 confirmations compacted & protected; P1 slows down; P2 photos park in IndexedDB.',
    appRoute: 'index.html#track',
    appCta: 'Watch Trucks on Map →',
  },
  {
    id: 'p0',
    keywords: 'p0 delivery mark delivered duplicate idempotency lost outbox',
    question: 'How do you guarantee critical deliveries are never lost?',
    shortAnswer:
      'Every "Mark delivered" mutation (/api/deliver) is P0: persisted in IndexedDB (p0-outbox.js) with an idempotency key and bounded retry backoff.',
    tag: 'P0 Reliability · IndexedDB',
    tagClass: 'tag--healthy',
    standardOutcome: 'If a packet drops mid-POST, the confirmation fails or risks duplicate delivery on manual retry.',
    webpulseOutcome: 'Saved in IndexedDB immediately, retried safely, and deduplicated by idempotencyKey.',
    appRoute: 'index.html#orders',
    appCta: 'Test Orders & Outbox →',
  },
  {
    id: 'blackout',
    keywords: 'sudden blackout offline service worker sw.js zero warning',
    question: 'What if the network cuts out instantly with zero warning?',
    shortAnswer:
      'Sudden Blackout cannot be predicted ahead of time—and we report it honestly as a Missed Event. sw.js keeps the shell online while P0/P2 queues hold data.',
    tag: 'Unpredictable · Honest Metrics',
    tagClass: 'tag--degraded',
    standardOutcome: 'Reload fails offline; queued work disappears when the tab closes.',
    webpulseOutcome: 'sw.js serves cached shell + 48px fallback; P0/P2 operations survive reload in IndexedDB.',
    appRoute: 'index.html#test-network',
    appCta: 'Try Sudden Blackout →',
  },
  {
    id: 'photos',
    keywords: 'photos media compression full tiny proof delivery bandwidth kb saved',
    question: 'How does WebPulse handle heavy Proof-of-Delivery photos?',
    shortAnswer:
      'photos-view.js builds Full + Tiny (48px) canvas variants. In predicted or degraded states, heavy uploads defer to IndexedDB and auto-flush on recovery.',
    tag: 'P2 Deferral · 48px Variant',
    tagClass: 'tag--cobalt',
    standardOutcome: 'Full-resolution upload blocks the socket and fails inside congested 3G or tunnels.',
    webpulseOutcome: 'Instant 202 queued state, 0ms UI stall, exact KB saved counted, auto-flushed when healthy.',
    appRoute: 'index.html#photos',
    appCta: 'Try POD Photo Upload →',
  },
  {
    id: 'ab',
    keywords: 'a/b benchmark standard webpulse compare precision recall metrics',
    question: 'How can judges compare Standard Mode vs. WebPulse fairly?',
    shortAnswer:
      'Test Network runs identical 6-request workloads across the exact same deterministic Tunnel Drop steps and reports Precision, Recall, FP, and Missed separately.',
    tag: 'Deterministic A/B Suite',
    tagClass: 'tag--healthy',
    standardOutcome: '6867ms elapsed, 4/6 ok, 2 failed, 3 visible stalls, 0 KB saved.',
    webpulseOutcome: 'All 6 requests succeeded, P0 confirmed, P1 cached & P2 queued safely in IndexedDB.',
    appRoute: 'index.html#test-network',
    appCta: 'Run A/B Benchmark →',
  },
];

function bootPlaybook() {
  const cardEl = document.getElementById('play-card');
  const tabsEl = document.getElementById('deck-tabs');
  const prevBtn = document.getElementById('deck-prev-btn');
  const nextBtn = document.getElementById('deck-next-btn');
  const sfxBtn = document.getElementById('sfx-toggle-btn');

  const faqSearch = document.getElementById('faq-search');
  const faqList = document.getElementById('faq-list');

  const popup = document.getElementById('scenario-popup');
  const popupTag = document.getElementById('popup-tag');
  const popupTitle = document.getElementById('popup-title');
  const popupBody = document.getElementById('popup-body');
  const popupCloseBtn = document.getElementById('popup-close-btn');
  const popupRerunBtn = document.getElementById('popup-rerun-btn');
  const popupLaunchLink = document.getElementById('popup-launch-link');

  const audio = new TactileAudio();

  let activeCard = 0;
  let card1InTunnel = false;
  let card2Rtt = 45;
  let card3Log = 'Click any tier button above to simulate its fetch behavior.';
  let openFaqId = 'tunnel';
  let activeScenarioId = 'tunnel';

  function getSignalForRtt(rtt) {
    if (rtt >= 420) return { state: 'degraded', label: 'Degraded · Offline-First', cls: 'tag--degraded', color: 'var(--coral)' };
    if (rtt >= 260) return { state: 'predicted', label: 'Predicted · Pre-adapting', cls: 'tag--predicted', color: 'var(--amber)' };
    return { state: 'healthy', label: 'Healthy · Stable Link', cls: 'tag--healthy', color: 'var(--teal)' };
  }

  function renderCard(animate = false) {
    if (!cardEl) return;
    if (animate) {
      cardEl.classList.add('is-flipping');
      setTimeout(() => cardEl.classList.remove('is-flipping'), 180);
    }

    if (activeCard === 0) {
      cardEl.innerHTML = `
        <div>
          <div class="card-top-row">
            <span class="tag ${card1InTunnel ? 'tag--degraded' : 'tag--healthy'}">
              ${card1InTunnel ? 'In Tunnel · 920ms' : 'Open Road · 42ms'}
            </span>
            <span class="card-step-num">CARD 01 / 04</span>
          </div>
          <h2 class="card-title" style="margin-top:0.6rem;">Why normal apps freeze</h2>
          <p class="card-short-copy">
            Most apps wait for timeouts before reacting. Test what happens when a truck hits Tunnel Sector 4:
          </p>
        </div>

        <div class="card-sandbox">
          <div class="sandbox-row">
            <strong>Truck TRK-04 Status</strong>
            <button type="button" id="c1-toggle-btn" class="pill-btn pill-btn--primary">
              ${card1InTunnel ? 'Exit Tunnel (Recover)' : 'Enter Tunnel (Drop Signal)'}
            </button>
          </div>
          <div class="mini-log">
            ${
              card1InTunnel
                ? 'Standard app: Spinning 4,000ms → Timeout! | WebPulse: Predicted 12s earlier → 0ms stall.'
                : 'Link steady at 42ms. Click above to send TRK-04 into the tunnel.'
            }
          </div>
        </div>

        <div class="sandbox-row">
          <span class="card-step-num">Reactive → Predictive shift</span>
          <button type="button" class="pill-btn" data-open-scenario="tunnel">Inspect Tunnel Popup</button>
        </div>
      `;

      cardEl.querySelector('#c1-toggle-btn')?.addEventListener('click', () => {
        card1InTunnel = !card1InTunnel;
        audio.click(card1InTunnel ? 240 : 540);
        renderCard(false);
      });
    } else if (activeCard === 1) {
      const sig = getSignalForRtt(card2Rtt);
      const pct = Math.min(100, Math.round((card2Rtt / 900) * 100));
      cardEl.innerHTML = `
        <div>
          <div class="card-top-row">
            <span id="c2-sig-tag" class="tag ${sig.cls}">${sig.label}</span>
            <span class="card-step-num">CARD 02 / 04</span>
          </div>
          <h2 class="card-title" style="margin-top:0.6rem;">Predict 15s before collapse</h2>
          <p class="card-short-copy">
            Drag the latency slider to test how <code>telemetry-probe.js</code> shifts global state before failure:
          </p>
        </div>

        <div class="card-sandbox">
          <div class="sandbox-row">
            <span>Simulated RTT: <strong id="c2-rtt-val">${card2Rtt} ms</strong></span>
            <span class="card-step-num">Threshold: 420 ms</span>
          </div>
          <input id="c2-slider" class="rtt-slider" type="range" min="30" max="900" value="${card2Rtt}" aria-label="Simulate RTT latency" />
          <div class="signal-meter-bar">
            <div id="c2-meter-fill" class="signal-meter-fill" style="width:${pct}%;background:${sig.color};"></div>
          </div>
          <div id="c2-action-log" class="mini-log">
            ${
              sig.state === 'healthy'
                ? 'Normal polling (2.2s). Full POD photos enabled.'
                : sig.state === 'predicted'
                  ? 'Early warning! Pre-fetching shell & holding P2 photos.'
                  : 'Degraded! Serving 48px fallback + P0 IndexedDB protection.'
            }
          </div>
        </div>

        <div class="sandbox-row">
          <span class="card-step-num">EWMA + linear slope + jitter</span>
          <button type="button" class="pill-btn" data-open-scenario="ab">Compare Modes Popup</button>
        </div>
      `;

      const slider = cardEl.querySelector('#c2-slider');
      slider?.addEventListener('input', () => {
        card2Rtt = Number(slider.value);
        const next = getSignalForRtt(card2Rtt);
        const tag = cardEl.querySelector('#c2-sig-tag');
        const val = cardEl.querySelector('#c2-rtt-val');
        const fill = cardEl.querySelector('#c2-meter-fill');
        const log = cardEl.querySelector('#c2-action-log');
        if (tag) {
          tag.className = `tag ${next.cls}`;
          tag.textContent = next.label;
        }
        if (val) val.textContent = `${card2Rtt} ms`;
        if (fill) {
          fill.style.width = `${Math.min(100, Math.round((card2Rtt / 900) * 100))}%`;
          fill.style.background = next.color;
        }
        if (log) {
          log.textContent =
            next.state === 'healthy'
              ? 'Normal polling (2.2s). Full POD photos enabled.'
              : next.state === 'predicted'
                ? 'Early warning! Pre-fetching shell & holding P2 photos.'
                : 'Degraded! Serving 48px fallback + P0 IndexedDB protection.';
        }
      });
    } else if (activeCard === 2) {
      cardEl.innerHTML = `
        <div>
          <div class="card-top-row">
            <span class="tag tag--cobalt">3-Tier Fetch Brain</span>
            <span class="card-step-num">CARD 03 / 04</span>
          </div>
          <h2 class="card-title" style="margin-top:0.6rem;">Control P0, P1 &amp; P2 traffic</h2>
          <p class="card-short-copy">
            Under predicted degradation, each tier adapts automatically. Trigger any request below:
          </p>
        </div>

        <div class="card-sandbox">
          <div class="sandbox-row">
            <button type="button" class="pill-btn pill-btn--teal" data-tier-test="p0">Send P0 Delivery</button>
            <button type="button" class="pill-btn" data-tier-test="p1">Poll P1 Trucks</button>
            <button type="button" class="pill-btn" data-tier-test="p2">Upload P2 Photo</button>
          </div>
          <div id="c3-log" class="mini-log">${card3Log}</div>
        </div>

        <div class="sandbox-row">
          <span class="card-step-num">Zero silent drops</span>
          <button type="button" class="pill-btn" data-open-scenario="p0">P0 Guarantee Popup</button>
        </div>
      `;

      for (const btn of cardEl.querySelectorAll('[data-tier-test]')) {
        btn.addEventListener('click', () => {
          const tier = btn.getAttribute('data-tier-test');
          audio.click(tier === 'p0' ? 620 : tier === 'p1' ? 460 : 320);
          if (tier === 'p0') {
            card3Log = 'P0 (/api/deliver): Compacted JSON + idempotencyKey saved in IndexedDB outbox → Confirmed.';
          } else if (tier === 'p1') {
            card3Log = 'P1 (/api/trucks): Coalesced duplicate GETs; adaptive interval slowed 2.2s → 8.0s.';
          } else {
            card3Log = 'P2 (/api/photos): Deferred 42 KB payload to IndexedDB (202 OK) → auto-flushes on recovery.';
          }
          const logEl = cardEl.querySelector('#c3-log');
          if (logEl) logEl.textContent = card3Log;
        });
      }
    } else {
      cardEl.innerHTML = `
        <div>
          <div class="card-top-row">
            <span class="tag tag--healthy">4-Layer Architecture</span>
            <span class="card-step-num">CARD 04 / 04</span>
          </div>
          <h2 class="card-title" style="margin-top:0.6rem;">Simple stack. Ready to run.</h2>
          <p class="card-short-copy">
            Zero frameworks, zero build step — plain <code>fetch()</code> wrapped cleanly in order:
          </p>
        </div>

        <div class="arch-stack-list">
          <div class="arch-row"><span>1. Pages (Track, Orders, Photos)</span><code>plain fetch('/api/...')</code></div>
          <div class="arch-row"><span>2. Outer Scheduler</span><code>pulse-scheduler.js</code></div>
          <div class="arch-row"><span>3. Inner Transport + Chaos</span><code>mock-api.js</code></div>
          <div class="arch-row"><span>4. Offline Shell + Fallback</span><code>sw.js + hero-low.webp</code></div>
        </div>

        <div class="sandbox-row">
          <button type="button" class="pill-btn" data-open-scenario="blackout">Offline Popup</button>
          <a href="index.html#home" class="pill-btn pill-btn--primary">Enter Live Signal Ahead! →</a>
        </div>
      `;
    }

    for (const btn of cardEl.querySelectorAll('[data-open-scenario]')) {
      btn.addEventListener('click', () => openPopup(btn.getAttribute('data-open-scenario')));
    }

    if (tabsEl) {
      tabsEl.innerHTML = ['01', '02', '03', '04']
        .map(
          (lbl, idx) =>
            `<button type="button" class="deck-tab ${idx === activeCard ? 'is-active' : ''}" data-card-idx="${idx}" role="tab" aria-selected="${String(idx === activeCard)}">${lbl}</button>`
        )
        .join('');

      for (const tab of tabsEl.querySelectorAll('[data-card-idx]')) {
        tab.addEventListener('click', () => {
          activeCard = Number(tab.dataset.cardIdx);
          audio.click(500);
          renderCard(true);
        });
      }
    }

    if (prevBtn) prevBtn.disabled = activeCard === 0;
    if (nextBtn) {
      nextBtn.textContent = activeCard === 3 ? 'Launch App →' : 'Next Card →';
    }
  }

  function renderFaqs() {
    if (!faqList) return;
    const q = (faqSearch?.value || '').trim().toLowerCase();
    const filtered = SCENARIO_FAQS.filter(
      (item) =>
        !q ||
        item.question.toLowerCase().includes(q) ||
        item.shortAnswer.toLowerCase().includes(q) ||
        item.keywords.includes(q)
    );

    if (!filtered.length) {
      faqList.innerHTML = `<div class="mini-log">No scenario matched "${q}".</div>`;
      return;
    }

    faqList.innerHTML = filtered
      .map((item) => {
        const isOpen = openFaqId === item.id;
        return `
          <div class="faq-item ${isOpen ? 'is-open' : ''}">
            <button
              type="button"
              class="faq-question"
              data-faq-toggle="${item.id}"
              aria-expanded="${String(isOpen)}"
            >
              <span>${item.question}</span>
              <span class="faq-chevron" aria-hidden="true">${isOpen ? '−' : '+'}</span>
            </button>
            ${
              isOpen
                ? `<div class="faq-answer">
                    <p>${item.shortAnswer}</p>
                    <div class="sandbox-row">
                      <span class="tag ${item.tagClass}">${item.tag}</span>
                      <button type="button" class="pill-btn pill-btn--primary" data-popup-id="${item.id}">
                        Open Scenario Popup
                      </button>
                    </div>
                  </div>`
                : ''
            }
          </div>
        `;
      })
      .join('');

    for (const btn of faqList.querySelectorAll('[data-faq-toggle]')) {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-faq-toggle');
        openFaqId = openFaqId === id ? null : id;
        audio.click(420);
        renderFaqs();
      });
    }

    for (const btn of faqList.querySelectorAll('[data-popup-id]')) {
      btn.addEventListener('click', () => openPopup(btn.getAttribute('data-popup-id')));
    }
  }

  function openPopup(scenarioId) {
    const item = SCENARIO_FAQS.find((s) => s.id === scenarioId) || SCENARIO_FAQS[0];
    activeScenarioId = item.id;
    audio.click(560);

    if (popupTag) {
      popupTag.className = `tag ${item.tagClass}`;
      popupTag.textContent = item.tag;
    }
    if (popupTitle) popupTitle.textContent = item.question;
    if (popupLaunchLink) {
      popupLaunchLink.href = item.appRoute;
      popupLaunchLink.textContent = item.appCta;
    }

    if (popupBody) {
      popupBody.innerHTML = `
        <p class="card-short-copy">${item.shortAnswer}</p>
        <div class="ab-compare-grid" style="margin-top:0.85rem;">
          <div class="ab-box">
            <strong>Standard Mode (Reactive)</strong>
            <span class="card-short-copy">${item.standardOutcome}</span>
          </div>
          <div class="ab-box ab-box--win">
            <strong>WebPulse Mode (Predictive)</strong>
            <span class="card-short-copy">${item.webpulseOutcome}</span>
          </div>
        </div>
      `;
    }

    if (popup) popup.hidden = false;
  }

  function closePopup() {
    if (popup) popup.hidden = true;
  }

  prevBtn?.addEventListener('click', () => {
    if (activeCard > 0) {
      activeCard -= 1;
      audio.click(380);
      renderCard(true);
    }
  });

  nextBtn?.addEventListener('click', () => {
    if (activeCard < 3) {
      activeCard += 1;
      audio.click(520);
      renderCard(true);
    } else {
      window.location.href = 'index.html#home';
    }
  });

  sfxBtn?.addEventListener('click', () => {
    const on = audio.toggle();
    sfxBtn.textContent = on ? 'SFX: On' : 'SFX: Off';
    sfxBtn.setAttribute('aria-pressed', String(on));
    sfxBtn.classList.toggle('pill-btn--teal', on);
  });

  faqSearch?.addEventListener('input', renderFaqs);
  popupCloseBtn?.addEventListener('click', closePopup);
  popup?.addEventListener('click', (e) => {
    if (e.target === popup) closePopup();
  });
  popupRerunBtn?.addEventListener('click', () => openPopup(activeScenarioId));

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && popup && !popup.hidden) {
      closePopup();
    } else if (e.key === 'ArrowRight' && document.activeElement?.tagName !== 'INPUT') {
      if (activeCard < 3) {
        activeCard += 1;
        renderCard(true);
      }
    } else if (e.key === 'ArrowLeft' && document.activeElement?.tagName !== 'INPUT') {
      if (activeCard > 0) {
        activeCard -= 1;
        renderCard(true);
      }
    }
  });

  renderCard(false);
  renderFaqs();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootPlaybook);
} else {
  bootPlaybook();
}
