# Signal Ahead! · powered by WebPulse (`SNH-WD-04`)

**Signal Ahead!** is a predictive, network-aware parcel delivery tracking application powered by **WebPulse**. Rather than reacting after connectivity collapses, WebPulse continuously measures RTT slope and jitter variance, warns **10–15 seconds ahead** on degrading precursors, and proactively adapts request scheduling, payload compaction, IndexedDB queuing, and Service Worker asset serving.

> Built with pure Vanilla HTML5, CSS3, ES6+ modules, WebGL depth parallax, SVG/Canvas visualizations, IndexedDB, and Service Workers — zero frameworks and zero build tools required.

---

## Architecture & Fetch Composition Order

Pages (`Track`, `Orders`, `Photos`, `Home`) call plain `window.fetch('/api/...')` and never import `js/webpulse/*` directly. At boot in `js/app.js`, wrappers install in strict deterministic order:

```
Page / Telemetry Probe (fetch('/api/...'))
  └─► 2. pulse-scheduler.js (outer WebPulse P0/P1/P2 priority & IDB queue)
        └─► 1. mock-api.js (innermost /api/* transport reading chaos-simulator.js)
              └─► sw.js (static shell, fonts & hero-low.webp offline/degraded fallback)
```

- **`/api/ping`** is classified in `js/api-config.js` as a dedicated `probe` path (`bypassScheduler: true`) so `pulse-scheduler.js` never distorts telemetry measurements.
- **Live Network Mode** disables fault injection in `mock-api.js` and sends `HEAD` probes to `assets/hero-low.webp?probe=...` so real cellular links and Chrome DevTools throttling (`Slow 3G`, `Fast 3G`, `Offline`) are detected directly.

---

## Folder Structure

```text
WD-04/
├── index.html                    # SPA shell, 5 hash routes, Portal/Firebase modal & HUD
├── story.html                    # Interactive 4-card deck & Google-style scenario FAQ -> index.html
├── sw.js                         # Service Worker (static shell + hero-low.webp fallback)
├── firestore.rules               # Reference Firestore rules template (not active with mock-api.js)
├── .gitignore
├── README.md
├── css/
│   ├── tokens.css                # Design tokens, self-hosted fonts & reactive signal CSS vars
│   ├── base.css                  # Base typography, pill nav, buttons, modals & badges
│   ├── sections.css              # Hero parallax stage, Track, Orders, Photos & Test Network UI
│   └── story.css                 # Card deck, scenario FAQ & popup styles
├── js/
│   ├── app.js                    # Boot sequence, hash router, P0 resume & SW registration
│   ├── story.js                  # Interactive card play, RTT slider & scenario popups
│   ├── state.js                  # Single centralized pub/sub store (signal, mode, portal role, RTT)
│   ├── api-config.js             # Explicit P0 / P1 / P2 / probe route classification
│   ├── mock-api.js               # Innermost /api/* mock transport + chaos parameter hook
│   ├── p0-outbox.js              # IndexedDB durable outbox with idempotency keys & auto-resume
│   ├── rbac.js                   # Client-side demo role policy (Customer, Driver, Dispatcher, Admin)
│   ├── firebase-client.js        # Pinned Firebase SDK 13.4.0 auth integration
│   ├── hero-parallax.js          # WebGL depth parallax + depth-locked tunnel/tower/truck overlays
│   ├── views/
│   │   ├── auth-modal.js         # Judge 1-click portal switcher, Firebase auth & demo role table
│   │   ├── track-view.js         # Paper-cut SVG canyon route map & parcel journey timeline
│   │   ├── orders-view.js        # Shipment dispatch, P0 Mark delivered & Admin audit trail
│   │   └── photos-view.js        # Proof-of-delivery capture with Full & Tiny canvas variants
│   └── webpulse/
│       ├── telemetry-probe.js    # EWMA RTT + slope + 2-of-3 degraded guard & honest accounting
│       ├── pulse-scheduler.js    # P0 compaction/retry, P1 coalescing, P2 IndexedDB queue & boot flush
│       └── chaos-simulator.js    # 6 chaos presets, A/B benchmark, RTT chart & Floating HUD
└── assets/
    ├── hero-color.webp           # Original 1024x1024 color diorama
    ├── hero-depth.webp           # Aligned 1024x1024 depth map (white=near, black=far)
    ├── hero-low.webp             # 48px degraded-mode fallback image
    └── fonts/                    # Self-hosted Plus Jakarta Sans (700 & 800 .woff2)
```

---

## How to Run Locally

Any static HTTP server works (Service Workers and ES modules require `http://localhost` or `https://`):

```bash
# Python 3
python -m http.server 8080 --bind 127.0.0.1

# Or Node.js
npx serve . -l 8080
```

Open `http://127.0.0.1:8080/index.html#home` (or `http://127.0.0.1:8080/story.html` for the interactive playbook).

---

## How WebPulse Works

1. **Global Signal Store (`js/state.js`):** Maintains one canonical `signal` state (`healthy | predicted | degraded`) bound to `:root[data-signal]` CSS tokens (`teal`, `amber`, `coral`) and synced to `sw.js` via `postMessage({ type: 'SIGNAL_STATE', signal, mode })` (persisted by `sw.js` in IndexedDB across worker restarts).
2. **Predictive Telemetry (`telemetry-probe.js`):** Reads `navigator.connection` (when available) and runs 1 Hz micro-pings. Computes EWMA RTT, linear RTT slope (ms/s), and EWMA jitter to project RTT `12s` ahead (`predictedRtt`). Sustained slope (`>= 10 ms/s` across 3 consecutive samples with `projectedRtt >= 285ms`) triggers `predicted`; entering `degraded` requires **2 of the last 3** probes failing or exceeding `420ms` so isolated dropped packets do not flap the signal; returning to `healthy` requires 3 consecutive clean probes with `ewmaRtt <= 210ms`.
3. **Honest Prediction Evaluation:** Slope-triggered transitions into `predicted` open a timed evaluation window (`2.5s–18s`). Entering `degraded` within that window logs a **True Positive** with measured lead time; expiring without degradation logs a **False Positive**; entering `degraded` without a preceding warning (e.g., *Sudden Blackout*) logs a **Missed Event**. **Precision**, **Recall**, **False Positives**, **Missed Events**, and **Average Lead Time** are reported separately and show *"Insufficient evidence"* until real evaluated samples exist.
4. **Priority Scheduling & Durable Outboxes (`pulse-scheduler.js`, `p0-outbox.js`):**
   - **P0 (`/api/deliver`, `POST/PATCH /api/orders`):** FIFO per order ID, JSON payload compaction, idempotency keys, and IndexedDB durability (`signal_ahead_outbox_db`) that auto-resumes pending/failed items at boot and upon recovery to `healthy`.
   - **P1 (`/api/trucks`, `GET /api/orders`):** In-flight request coalescing + adaptive polling cache (`2.2s` → `4.5s` → `8.0s`) + `localStorage` stale fallback during blackouts.
   - **P2 (`/api/photos`, `/api/logs`):** Deferred cleanly into IndexedDB (`signal_ahead_p2_db`) during `predicted` or `degraded` states and automatically flushed in order at boot (when healthy) and upon recovery to `healthy`.
   - **Honest Counters:** `KB Saved` counts bytes actually avoided on the wire (P1 cache/coalescing hits + P0 JSON compaction); deferred P2 uploads are counted under `Requests Offloaded`, not `KB Saved`.

---

## Testing Chaos Presets & Comparing Standard vs. WebPulse

Open **Test Network** (`#test-network`) or expand the **WebPulse HUD** pill at the bottom-right:

- **Stable 5G:** Baseline ~36ms RTT, 0% drops.
- **Tunnel Drop:** Gradual 18s linear latency & jitter ramp (`42ms → 382ms`) warning 10–15s before the 880ms tunnel drop.
- **Congested 3G:** Sustained 255ms (±35ms swell) baseline with 72ms jitter and 8% isolated packet drops (holds steady without flapping to `degraded`).
- **Total Blackout:** 17s linear degrading precursor (`44ms → 380ms`) warning 10–15s before complete blackout and recovery.
- **Sudden Blackout:** Instant drop with zero precursor — honestly recorded as unpredicted (*Missed Event*) to demonstrate P0 outbox and Service Worker offline resilience.
- **Live Network:** Disables fault injection so Chrome DevTools throttling (`Slow 3G` / `Offline`) is measured directly.

Click **Run A/B Benchmark** on `#test-network` to run identical 6-request parcel workloads against the same deterministic Tunnel Drop steps in **Standard Mode** and **WebPulse Mode** side-by-side.

---

## Portal Switcher & Firebase Auth

- Click the **Portal** pill in the top navigation bar (e.g., `Dispatcher Portal`) for 1-click Judge switching across **Customer**, **Driver**, **Dispatcher**, and **Admin** views.
- **Important:** Role permissions in `js/rbac.js` are **demo roles, client-side only** enforced against the local mock UI and `mock-api.js`. `firestore.rules` is included solely as an un-deployed reference template if you later migrate persistence from `mock-api.js` to Cloud Firestore.
- Firebase Auth SDK `13.4.0` (`signalahead-8498a`) is wired in `js/firebase-client.js`; Email/Password and Anonymous sign-in require enabling those providers in the Firebase Console.

---

## Known Limitations

- Arbitrary instantaneous disconnects (like sudden cable loss or *Sudden Blackout*) have no rising RTT precursor and cannot be predicted ahead of time; WebPulse mitigates them via P0/P2 IndexedDB persistence and Service Worker offline caching rather than claiming to predict them.
- Without a live backend server, API routes are served locally by `mock-api.js` (`localStorage` + `IndexedDB`).
- `sw.js` swaps `assets/hero-color.webp` for `assets/hero-low.webp` on network fetches/reloads when `degraded`, rather than replacing an already-decoded WebGL canvas mid-session; `assets/hero-depth.webp` is not precached in `SHELL_ASSETS` and falls back to the static image when offline without a prior visit.
- `navigator.connection` (Network Information API) is only exposed in Chromium-based browsers; Safari/Firefox rely on active micro-ping measurements.

---

## Deployment (GitHub Pages / Netlify)

> **Pre-deploy cleanup:** Move or remove any unused non-app files in `assets/` (`image.webp`, `isometric01.webp`, `tmptm59a6i0.png`, `tmpzmk5_rk9.png`, and `assets/story/`) before publishing if hosting outside Git. (They are already excluded via `.gitignore`.)

- **GitHub Pages:** Push to `https://github.com/Harsha-E/SignalAhead-`, enable **Settings → Pages → Deploy from branch (`main` / root `/`)**. All asset and Service Worker paths (`./sw.js`, `assets/...`) are relative.
- **Netlify:** Drag-and-drop the project root or connect the GitHub repository with an empty build command and publish directory `.`.
