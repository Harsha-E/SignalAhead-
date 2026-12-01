/**
 * Signal Ahead! — Photos View (#photos)
 * Proof-of-delivery capture & upload with Full vs. Tiny canvas compression,
 * preview cards, RBAC upload guard, and gallery inspector.
 */

import { CAPABILITIES, can } from '../rbac.js';
import { getState, showToast, subscribe } from '../state.js';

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

  ctx.fillStyle = '#FFF8F1';
  ctx.fillRect(0, 0, 720, 480);

  ctx.fillStyle = '#F7DEC9';
  ctx.fillRect(0, 320, 720, 160);

  ctx.fillStyle = '#C2552D';
  ctx.fillRect(90, 90, 540, 230);

  ctx.fillStyle = '#E8895A';
  ctx.fillRect(210, 165, 300, 165);

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(265, 195, 190, 90);

  ctx.fillStyle = '#14B8A6';
  ctx.fillRect(280, 210, 58, 18);

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText(`POD ${orderId}`, 280, 258);

  ctx.fillStyle = '#64748B';
  ctx.font = '16px sans-serif';
  ctx.fillText(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), 280, 278);

  return canvas;
}

export function initPhotosView(rootEl) {
  if (!rootEl) return;

  let photos = [];
  let orders = [];
  let stagedUpload = null;
  let uploadStatus = 'Idle · Select or capture a delivery photo';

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
        ? `${user.role.toUpperCase()} · Upload Enabled`
        : 'CUSTOMER · Read-only Gallery';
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
          <div class="gallery-img-wrap">
            <img
              src="${photo.fullUrl || photo.tinyUrl}"
              data-full="${escapeHtml(photo.fullUrl)}"
              data-tiny="${escapeHtml(photo.tinyUrl)}"
              alt="Proof of delivery for ${escapeHtml(photo.orderId)}"
            />
          </div>
          <div class="gallery-body">
            <div class="order-id-row">
              <strong>${escapeHtml(photo.orderId)}</strong>
              <span class="mini-badge">${escapeHtml(photo.status)}</span>
            </div>
            <p class="card-meta">${escapeHtml(photo.caption)}</p>
            <div class="gallery-meta-row">
              <span>Full: ${formatBytes(photo.fullBytes)} · Tiny: ${formatBytes(photo.tinyBytes)}</span>
              <button type="button" class="link-btn" data-toggle-variant="${escapeHtml(photo.id)}">
                Show Tiny
              </button>
            </div>
          </div>
        </article>
      `
      )
      .join('');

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
    const canvas = generateSamplePodCanvas(orderId);
    stagedUpload = await compressImageVariants(canvas);
    if (captionInput && !captionInput.value.trim()) {
      captionInput.value = `Porch drop capture for ${orderId}`;
    }
    uploadStatus = `Sample ready (${formatBytes(stagedUpload.fullBytes)} full / ${formatBytes(stagedUpload.tinyBytes)} tiny)`;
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

  fetchPhotosData();
  return { refresh: fetchPhotosData };
}
