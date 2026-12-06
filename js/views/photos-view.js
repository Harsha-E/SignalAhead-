/**
 * Signal Ahead! — Photos View (#photos)
 * Proof-of-delivery capture & upload with Full vs. Tiny canvas compression,
 * preview cards, RBAC upload guard, and gallery inspector.
 */

import { CAPABILITIES, can } from '../rbac.js';
import { getState, showToast, subscribe } from '../state.js';
import { initWasmEngine, wasmComputeCardTilt } from '../wasm-engine.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  return `${(n / 1024).toFixed(1)} KB`;
}

function dataUrlByteSize(dataUrl) {
  const base64 = (dataUrl.split(',')[1] || '');
  return Math.round((base64.length * 3) / 4);
}

async function compressImageVariants(sourceImage) {
  const maxFullW = 960;
  const scale = Math.min(1, maxFullW / sourceImage.width);
  const fullW = Math.max(1, Math.round(sourceImage.width * scale));
  const fullH = Math.max(1, Math.round(sourceImage.height * scale));

  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = fullW;
  fullCanvas.height = fullH;
  fullCanvas.getContext('2d').drawImage(sourceImage, 0, 0, fullW, fullH);
  const fullUrl = fullCanvas.toDataURL('image/webp', 0.84);

  const tinyW = 48;
  const tinyH = Math.max(1, Math.round((sourceImage.height / sourceImage.width) * tinyW));
  const tinyCanvas = document.createElement('canvas');
  tinyCanvas.width = tinyW;
  tinyCanvas.height = tinyH;
  tinyCanvas.getContext('2d').drawImage(sourceImage, 0, 0, tinyW, tinyH);
  const tinyUrl = tinyCanvas.toDataURL('image/webp', 0.65);

  return {
    fullUrl,
    tinyUrl,
    fullBytes: dataUrlByteSize(fullUrl),
    tinyBytes: dataUrlByteSize(tinyUrl),
  };
}

function generateSamplePodCanvas(orderId) {
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 480;
  const ctx = canvas.getContext('2d');

  // 3D isometric paper-cut porch & parcel diorama
  const bg = ctx.createLinearGradient(0, 0, 0, 480);
  bg.addColorStop(0, '#FFFDF9');
  bg.addColorStop(1, '#F7DEC9');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 720, 480);

  // Terraced porch steps
  ctx.fillStyle = '#F0C4A1';
  ctx.beginPath();
  ctx.moveTo(0, 295);
  ctx.lineTo(720, 265);
  ctx.lineTo(720, 480);
  ctx.lineTo(0, 480);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#E3A076';
  ctx.beginPath();
  ctx.moveTo(0, 355);
  ctx.lineTo(720, 325);
  ctx.lineTo(720, 480);
  ctx.lineTo(0, 480);
  ctx.closePath();
  ctx.fill();

  // Isometric cast shadow
  const cx = 360;
  const cy = 265;
  const s = 112;
  ctx.fillStyle = 'rgba(140, 56, 26, 0.22)';
  ctx.beginPath();
  ctx.ellipse(cx + 14, cy + 96, 128, 38, -0.08, 0, Math.PI * 2);
  ctx.fill();

  // 3D Isometric Parcel Cube
  ctx.fillStyle = '#FFFDF8';
  ctx.beginPath();
  ctx.moveTo(cx, cy - s * 0.9);
  ctx.lineTo(cx + s, cy - s * 0.42);
  ctx.lineTo(cx, cy + s * 0.08);
  ctx.lineTo(cx - s, cy - s * 0.42);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#F2D8C0';
  ctx.beginPath();
  ctx.moveTo(cx - s, cy - s * 0.42);
  ctx.lineTo(cx, cy + s * 0.08);
  ctx.lineTo(cx, cy + s * 0.92);
  ctx.lineTo(cx - s, cy + s * 0.42);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#E0B48F';
  ctx.beginPath();
  ctx.moveTo(cx + s, cy - s * 0.42);
  ctx.lineTo(cx, cy + s * 0.08);
  ctx.lineTo(cx, cy + s * 0.92);
  ctx.lineTo(cx + s, cy + s * 0.42);
  ctx.closePath();
  ctx.fill();

  // Teal Signal Ahead! packing tape strip
  ctx.fillStyle = '#14B8A6';
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.34, cy - s * 0.58);
  ctx.lineTo(cx + s * 0.62, cy - s * 0.12);
  ctx.lineTo(cx + s * 0.38, cy);
  ctx.lineTo(cx - s * 0.58, cy - s * 0.46);
  ctx.closePath();
  ctx.fill();

  // Floating waybill badge
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(44, 42, 236, 74);
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText(`POD ${orderId}`, 62, 78);

  ctx.fillStyle = '#64748B';
  ctx.font = '15px sans-serif';
  ctx.fillText(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), 62, 102);

  return canvas;
}

export function initPhotosView(rootEl) {
  if (!rootEl) return;

  let photos = [];
  let orders = [];
  let stagedUpload = null;
  let uploadStatus = 'Idle: Select or capture a delivery photo';

  rootEl.innerHTML = `
    <div class="section-stack">
      <div class="paper-card section-card">
        <div class="section-header-row">
          <div>
            <span class="section-eyebrow">P2 Deferrable Media &amp; Compression</span>
            <h2 id="photos-heading" class="section-title">Photos</h2>
            <p class="section-subtitle">
              Capture proof-of-delivery images with automatic Full &amp; Tiny variants. Heavy uploads defer cleanly during network drops in WebPulse Mode.
            </p>
          </div>
          <button type="button" id="photos-refresh-btn" class="btn btn-secondary btn-sm">Refresh Gallery</button>
        </div>

        <div class="photos-layout">
          <!-- Upload Panel -->
          <div id="photos-upload-card" class="mini-card upload-card">
            <div class="upload-head">
              <h3>Upload Proof of Delivery</h3>
              <span id="photos-rbac-chip" class="rbac-tag"></span>
            </div>

            <div class="form-grid-2">
              <label class="field-group">
                <span>Order Waybill</span>
                <select id="photos-order-select" class="pill-input"></select>
              </label>
              <label class="field-group">
                <span>Drop Caption</span>
                <input id="photos-caption-input" class="pill-input" type="text" placeholder="e.g. Left inside shaded porch locker" />
              </label>
            </div>

            <div id="photos-dropzone" class="dropzone" tabindex="0">
              <input id="photos-file-input" type="file" accept="image/*" capture="environment" class="sr-only" />
              <p class="dropzone-title">Drop a delivery photo here, or choose from device</p>
              <div class="toolbar-actions">
                <button type="button" id="photos-pick-btn" class="btn btn-secondary btn-sm">Choose File / Camera</button>
                <button type="button" id="photos-sample-btn" class="btn btn-secondary btn-sm">Generate Sample POD Photo</button>
              </div>
            </div>

            <div id="photos-preview-box" class="preview-comparison" hidden></div>

            <div class="upload-footer">
              <span id="photos-upload-status" class="card-meta" aria-live="polite">${escapeHtml(uploadStatus)}</span>
              <button type="button" id="photos-submit-btn" class="btn btn-primary btn-sm" disabled>Upload Photo (P2)</button>
            </div>
          </div>

          <!-- Gallery -->
          <div class="mini-card gallery-card">
            <div class="map-card-header">
              <div>
                <h3 class="card-title">Verified POD Gallery</h3>
                <p class="card-meta">Toggle Full vs. Tiny thumbnails on any capture</p>
              </div>
              <span id="photos-count-badge" class="mini-badge">0 captures</span>
            </div>
            <div id="photos-gallery-grid" class="gallery-grid"></div>
          </div>
        </div>
      </div>
    </div>
  `;

  const rbacChip = rootEl.querySelector('#photos-rbac-chip');
  const orderSelect = rootEl.querySelector('#photos-order-select');
  const captionInput = rootEl.querySelector('#photos-caption-input');
  const fileInput = rootEl.querySelector('#photos-file-input');
  const pickBtn = rootEl.querySelector('#photos-pick-btn');
  const sampleBtn = rootEl.querySelector('#photos-sample-btn');
  const dropzone = rootEl.querySelector('#photos-dropzone');
  const previewBox = rootEl.querySelector('#photos-preview-box');
  const statusEl = rootEl.querySelector('#photos-upload-status');
  const submitBtn = rootEl.querySelector('#photos-submit-btn');
  const galleryEl = rootEl.querySelector('#photos-gallery-grid');
  const countBadge = rootEl.querySelector('#photos-count-badge');
  const refreshBtn = rootEl.querySelector('#photos-refresh-btn');

  function updateRbacUi() {
    const { user } = getState();
    const canUpload = can(user.role, CAPABILITIES.UPLOAD_POD_PHOTOS);
    if (rbacChip) {
      rbacChip.textContent = canUpload
        ? `${user.role} (upload enabled)`
        : 'Customer (read-only)';
    }
    if (pickBtn) pickBtn.disabled = !canUpload;
    if (sampleBtn) sampleBtn.disabled = !canUpload;
    if (submitBtn) submitBtn.disabled = !canUpload || !stagedUpload;
  }

  function renderPreview() {
    if (!previewBox) return;
    if (!stagedUpload) {
      previewBox.hidden = true;
      previewBox.innerHTML = '';
      updateRbacUi();
      return;
    }

    const savingsPct = stagedUpload.fullBytes
      ? Math.max(0, Math.round((1 - stagedUpload.tinyBytes / stagedUpload.fullBytes) * 100))
      : 0;

    previewBox.hidden = false;
    previewBox.innerHTML = `
      <div class="preview-pair">
        <figure class="preview-item">
          <img src="${stagedUpload.fullUrl}" alt="Full resolution preview" />
          <figcaption>Full Variant · <strong>${formatBytes(stagedUpload.fullBytes)}</strong></figcaption>
        </figure>
        <figure class="preview-item">
          <img src="${stagedUpload.tinyUrl}" alt="Tiny fallback preview" class="tiny-img-preview" />
          <figcaption>Tiny Variant (48px) · <strong>${formatBytes(stagedUpload.tinyBytes)}</strong> (${savingsPct}% smaller)</figcaption>
        </figure>
      </div>
    `;
    updateRbacUi();
  }

  function bind3DTilt(cardEl, maxDeg = 10) {
    if (!cardEl) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) return;

    cardEl.addEventListener('pointermove', (e) => {
      const rect = cardEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      const { rx, ry } = wasmComputeCardTilt(nx, ny, maxDeg);
      cardEl.style.setProperty('--tilt-rx', `${rx.toFixed(2)}deg`);
      cardEl.style.setProperty('--tilt-ry', `${ry.toFixed(2)}deg`);
      cardEl.style.setProperty('--sheen-x', `${(((nx + 1) * 0.5) * 100).toFixed(1)}%`);
      cardEl.style.setProperty('--sheen-y', `${(((ny + 1) * 0.5) * 100).toFixed(1)}%`);
    }, { passive: true });

    cardEl.addEventListener('pointerleave', () => {
      cardEl.style.setProperty('--tilt-rx', '0deg');
      cardEl.style.setProperty('--tilt-ry', '0deg');
    }, { passive: true });
  }

  function open3DInspector(photo) {
    let dialog = document.getElementById('photo-3d-dialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'photo-3d-dialog';
      dialog.className = 'photo-3d-dialog';
      document.body.appendChild(dialog);
      dialog.addEventListener('click', (e) => {
        if (e.target === dialog) dialog.close();
      });
    }

    let showingTiny = false;
    dialog.innerHTML = `
      <div class="paper-card photo-3d-modal-card">
        <div class="modal-section-head">
          <div>
            <span class="section-eyebrow">3D Proof-of-Delivery Inspector</span>
            <h3>${escapeHtml(photo.orderId)} (${escapeHtml(photo.status)})</h3>
          </div>
          <button type="button" id="photo-3d-close" class="btn btn-secondary btn-sm">Close</button>
        </div>
        <div class="photo-3d-stage">
          <div id="photo-3d-frame" class="photo-3d-frame">
            <img id="photo-3d-img" src="${photo.fullUrl || photo.tinyUrl}" alt="3D Proof of delivery for ${escapeHtml(photo.orderId)}" />
            <span class="gallery-3d-badge" aria-hidden="true">3D — Tilt to Inspect</span>
          </div>
        </div>
        <div class="gallery-meta-row">
          <span>${escapeHtml(photo.caption)}</span>
          <button type="button" id="photo-3d-toggle" class="btn btn-secondary btn-sm">
            Show Tiny (${formatBytes(photo.tinyBytes)})
          </button>
        </div>
      </div>
    `;

    const frame = dialog.querySelector('#photo-3d-frame');
    const img = dialog.querySelector('#photo-3d-img');
    const toggleBtn = dialog.querySelector('#photo-3d-toggle');
    const closeBtn = dialog.querySelector('#photo-3d-close');

    bind3DTilt(frame, 14);
    closeBtn?.addEventListener('click', () => dialog.close());
    toggleBtn?.addEventListener('click', () => {
      showingTiny = !showingTiny;
      img.classList.toggle('is-tiny-mode', showingTiny);
      img.src = showingTiny ? photo.tinyUrl : photo.fullUrl;
      toggleBtn.textContent = showingTiny
        ? `Show Full (${formatBytes(photo.fullBytes)})`
        : `Show Tiny (${formatBytes(photo.tinyBytes)})`;
    });

    dialog.showModal();
  }

  function renderGallery() {
    if (!galleryEl) return;
    if (countBadge) {
      countBadge.textContent = `${photos.length} ${photos.length === 1 ? 'capture' : 'captures'}`;
    }

    if (!photos.length) {
      galleryEl.innerHTML = `<p class="card-meta">No proof-of-delivery photos yet.</p>`;
      return;
    }

    galleryEl.innerHTML = photos
      .map(
        (photo) => `
        <article class="gallery-item" data-photo-id="${escapeHtml(photo.id)}">
          <div class="gallery-img-wrap" role="button" tabindex="0" aria-label="Inspect ${escapeHtml(photo.orderId)} photo in 3D">
            <img
              src="${photo.fullUrl || photo.tinyUrl}"
              data-full="${escapeHtml(photo.fullUrl)}"
              data-tiny="${escapeHtml(photo.tinyUrl)}"
              alt="Proof of delivery for ${escapeHtml(photo.orderId)}"
            />
            <span class="gallery-3d-badge" aria-hidden="true">3D</span>
          </div>
          <div class="gallery-body">
            <div class="order-id-row">
              <strong>${escapeHtml(photo.orderId)}</strong>
              <span class="mini-badge">${escapeHtml(photo.status)}</span>
            </div>
            <p class="card-meta">${escapeHtml(photo.caption)}</p>
            <div class="gallery-meta-row">
              <span>Full ${formatBytes(photo.fullBytes)}, Tiny ${formatBytes(photo.tinyBytes)}</span>
              <button type="button" class="link-btn" data-toggle-variant="${escapeHtml(photo.id)}">
                Show Tiny
              </button>
            </div>
          </div>
        </article>
      `
      )
      .join('');

    for (const card of galleryEl.querySelectorAll('.gallery-item')) {
      bind3DTilt(card, 10);
      const id = card.getAttribute('data-photo-id');
      const photo = photos.find((p) => p.id === id);
      const wrap = card.querySelector('.gallery-img-wrap');
      if (wrap && photo) {
        wrap.addEventListener('click', () => open3DInspector(photo));
        wrap.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            open3DInspector(photo);
          }
        });
      }
    }

    for (const btn of galleryEl.querySelectorAll('[data-toggle-variant]')) {
      btn.addEventListener('click', () => {
        const card = btn.closest('[data-photo-id]');
        const img = card?.querySelector('img');
        if (!img) return;
        const showingTiny = img.classList.toggle('is-tiny-mode');
        img.src = showingTiny ? img.dataset.tiny : img.dataset.full;
        btn.textContent = showingTiny ? 'Show Full' : 'Show Tiny';
      });
    }
  }

  async function stageFile(file) {
    if (!file) return;
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = async () => {
      try {
        stagedUpload = await compressImageVariants(img);
        uploadStatus = `Ready to upload (${formatBytes(stagedUpload.fullBytes)} full / ${formatBytes(stagedUpload.tinyBytes)} tiny)`;
        statusEl.textContent = uploadStatus;
        renderPreview();
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.src = objectUrl;
  }

  async function stageSamplePhoto() {
    const orderId = orderSelect?.value || 'SA-8401';
    const sampleSrc =
      orderId === 'SA-8402'
        ? 'assets/pod-photo-2.webp'
        : orderId === 'SA-8403'
          ? 'assets/pod-photo-3.webp'
          : 'assets/pod-photo-1.webp';

    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Sample photo load failed'));
        el.src = sampleSrc;
      });
      stagedUpload = await compressImageVariants(img);
    } catch {
      const canvas = generateSamplePodCanvas(orderId);
      stagedUpload = await compressImageVariants(canvas);
    }

    if (captionInput && !captionInput.value.trim()) {
      captionInput.value = `Doorstep POD capture for ${orderId}`;
    }
    uploadStatus = `Photo ready (${formatBytes(stagedUpload.fullBytes)} full / ${formatBytes(stagedUpload.tinyBytes)} tiny)`;
    statusEl.textContent = uploadStatus;
    renderPreview();
  }

  async function submitPhoto() {
    if (!stagedUpload) return;
    const { user } = getState();
    if (!can(user.role, CAPABILITIES.UPLOAD_POD_PHOTOS)) {
      showToast('Switch to Driver, Dispatcher, or Admin role to upload POD photos', 'error');
      return;
    }

    submitBtn.disabled = true;
    statusEl.textContent = 'Uploading proof-of-delivery…';

    try {
      const res = await fetch('/api/photos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: orderSelect?.value || 'SA-8401',
          caption: captionInput?.value || 'Proof of delivery capture',
          capturedBy: `${user.role} (${user.displayName})`,
          fullUrl: stagedUpload.fullUrl,
          tinyUrl: stagedUpload.tinyUrl,
          fullBytes: stagedUpload.fullBytes,
          tinyBytes: stagedUpload.tinyBytes,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      stagedUpload = null;
      if (captionInput) captionInput.value = '';
      if (fileInput) fileInput.value = '';
      statusEl.textContent = 'Uploaded cleanly!';
      showToast('Proof-of-delivery photo saved', 'success');
      renderPreview();
      await fetchPhotosData();
    } catch (err) {
      statusEl.textContent = `Upload interrupted: ${err.message}`;
      showToast('Photo upload failed or deferred', 'error');
      updateRbacUi();
    }
  }

  async function fetchPhotosData() {
    try {
      const [photosRes, ordersRes] = await Promise.all([
        fetch('/api/photos'),
        fetch('/api/orders'),
      ]);
      if (photosRes.ok) {
        photos = (await photosRes.json()).photos || [];
      }
      if (ordersRes.ok) {
        orders = (await ordersRes.json()).orders || [];
        if (orderSelect && orders.length) {
          const current = orderSelect.value || getState().selectedOrderId;
          orderSelect.innerHTML = orders
            .map(
              (o) =>
                `<option value="${escapeHtml(o.id)}" ${o.id === current ? 'selected' : ''}>${escapeHtml(o.id)} — ${escapeHtml(o.customer)}</option>`
            )
            .join('');
        }
      }
      renderGallery();
      updateRbacUi();
    } catch {
      if (statusEl) statusEl.textContent = 'Offline / Blackout — showing cached gallery';
    }
  }

  pickBtn?.addEventListener('click', () => fileInput?.click());
  fileInput?.addEventListener('change', () => stageFile(fileInput.files?.[0]));
  sampleBtn?.addEventListener('click', stageSamplePhoto);
  submitBtn?.addEventListener('click', submitPhoto);
  refreshBtn?.addEventListener('click', fetchPhotosData);

  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('is-dragover');
  });
  dropzone?.addEventListener('dragleave', () => {
    dropzone.classList.remove('is-dragover');
  });
  dropzone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('is-dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) stageFile(file);
  });

  subscribe((state, prev) => {
    if (state.user.role !== prev.user.role) {
      updateRbacUi();
    }
    if (state.route === 'photos' && prev.route !== 'photos') {
      fetchPhotosData();
    }
  });

  initWasmEngine();
  fetchPhotosData();
  return { refresh: fetchPhotosData };
}
