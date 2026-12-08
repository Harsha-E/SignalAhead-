/**
 * Signal Ahead! — WebGL Depth-Based Diorama Parallax
 * Supports any aspect ratio (e.g. 1:1 hero-color.webp or 4:3 route-color.webp)
 * with 1:1 aligned grayscale depth maps (White = near, Black = far).
 * - Displacement capped at MAX_DISPLACEMENT of image width.
 * - Depth-locked static & dynamic overlays use identical per-frame displacement math.
 * - Supports pointer, device orientation tilt, idle drift, reduced motion, and static fallback.
 */

const DEFAULT_MAX_DISPLACEMENT = 0.024;
const DEPTH_SAMPLE_RES = 256;

const VERTEX_SHADER_SRC = `
  attribute vec2 aPosition;
  varying vec2 vUv;
  void main() {
    vUv = vec2(aPosition.x * 0.5 + 0.5, 0.5 - aPosition.y * 0.5);
    gl_Position = vec4(aPosition, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER_SRC = `
  precision mediump float;
  uniform sampler2D uColorMap;
  uniform sampler2D uDepthMap;
  uniform vec2 uOffset;
  varying vec2 vUv;

  void main() {
    float d0 = texture2D(uDepthMap, vUv).r;
    vec2 uv1 = clamp(vUv - uOffset * d0, vec2(0.001), vec2(0.999));
    float d1 = texture2D(uDepthMap, uv1).r;
    float d = mix(d0, d1, 0.5);

    vec2 sampleUv = clamp(vUv - uOffset * d, vec2(0.001), vec2(0.999));
    gl_FragColor = texture2D(uColorMap, sampleUv);
  }
`;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = async () => {
      try {
        if (typeof img.decode === 'function') {
          await img.decode();
        }
      } catch {
        // Ignore decode rejection if image already loaded
      }
      resolve(img);
    };
    img.onerror = () => reject(new Error(`Failed to load image: ${src}`));
    img.src = src;
  });
}

function buildDepthSampler(depthImg) {
  const offscreen = document.createElement('canvas');
  offscreen.width = DEPTH_SAMPLE_RES;
  offscreen.height = DEPTH_SAMPLE_RES;
  const ctx = offscreen.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return () => 0.25;
  }
  ctx.drawImage(depthImg, 0, 0, DEPTH_SAMPLE_RES, DEPTH_SAMPLE_RES);
  const { data } = ctx.getImageData(0, 0, DEPTH_SAMPLE_RES, DEPTH_SAMPLE_RES);

  return (u, v) => {
    const x = Math.min(DEPTH_SAMPLE_RES - 1, Math.max(0, Math.round(u * (DEPTH_SAMPLE_RES - 1))));
    const y = Math.min(DEPTH_SAMPLE_RES - 1, Math.max(0, Math.round(v * (DEPTH_SAMPLE_RES - 1))));
    const idx = (y * DEPTH_SAMPLE_RES + x) * 4;
    return data[idx] / 255;
  };
}

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn('[hero-parallax] Shader compile error:', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(gl) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
  if (!vs || !fs) return null;

  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn('[hero-parallax] Program link error:', gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

function createTexture(gl, image) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  return tex;
}

export async function initDepthDiorama(stageEl, options = {}) {
  if (!stageEl) return null;

  const {
    interactionScopeEl = stageEl,
    colorSrc = 'assets/hero-color.webp',
    depthSrc = 'assets/hero-depth.webp',
    maxDisplacement = DEFAULT_MAX_DISPLACEMENT,
    onFrame = null,
  } = options;

  const canvas = stageEl.querySelector('.hero-webgl-canvas, .diorama-webgl-canvas');
  const anchorNodes = stageEl.querySelectorAll('[data-depth-anchor]');

  const anchors = Array.from(anchorNodes).map((el) => ({
    el,
    u: Number(el.dataset.u ?? 0.5),
    v: Number(el.dataset.v ?? 0.5),
    depth: 0.25,
  }));

  let stageWidth = stageEl.clientWidth || 520;
  let stageHeight = stageEl.clientHeight || 520;

  const updateStageBounds = () => {
    const rect = stageEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      stageWidth = rect.width;
      stageHeight = rect.height;
    }
  };

  let resizeObserver = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(updateStageBounds);
    resizeObserver.observe(stageEl);
  }

  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = reducedMotionQuery.matches;

  const applyAnchorTransforms = (ox, oy) => {
    for (const anchor of anchors) {
      const dx = ox * anchor.depth * stageWidth;
      const dy = oy * anchor.depth * stageHeight;
      anchor.el.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) translate(-50%, -50%)`;
    }
  };

  // Load color and depth images
  let colorImg;
  let depthImg;
  try {
    [colorImg, depthImg] = await Promise.all([
      loadImage(colorSrc),
      loadImage(depthSrc),
    ]);
  } catch (err) {
    console.warn('[depth-diorama] Falling back to static image:', err);
    return null;
  }

  const sampleDepth = buildDepthSampler(depthImg);
  for (const anchor of anchors) {
    anchor.depth = sampleDepth(anchor.u, anchor.v);
  }

  if (!canvas) {
    return null;
  }

  const gl =
    canvas.getContext('webgl', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
    }) ||
    canvas.getContext('experimental-webgl', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: false,
    });

  if (!gl) {
    console.info('[depth-diorama] WebGL unavailable; using static image fallback.');
    return null;
  }

  let program = null;
  let uOffsetLoc = null;
  let rafId = null;
  let contextLost = false;

  const setupWebGL = () => {
    program = createProgram(gl);
    if (!program) return false;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const aspect =
      colorImg.naturalWidth > 0 && colorImg.naturalHeight > 0
        ? colorImg.naturalHeight / colorImg.naturalWidth
        : 1;
    const targetWidth = Math.round(Math.max(512, Math.min(1200, stageWidth * dpr)));
    const targetHeight = Math.round(targetWidth * aspect);
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    gl.viewport(0, 0, canvas.width, canvas.height);

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    gl.useProgram(program);

    const aPos = gl.getAttribLocation(program, 'aPosition');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const colorTex = createTexture(gl, colorImg);
    const depthTex = createTexture(gl, depthImg);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, colorTex);
    gl.uniform1i(gl.getUniformLocation(program, 'uColorMap'), 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, depthTex);
    gl.uniform1i(gl.getUniformLocation(program, 'uDepthMap'), 1);

    uOffsetLoc = gl.getUniformLocation(program, 'uOffset');
    return true;
  };

  if (!setupWebGL()) {
    return null;
  }

  // Pointer, phone tilt/gyro, and idle state
  let pointerX = 0;
  let pointerY = 0;
  let tiltX = 0;
  let tiltY = 0;
  let baseTiltX = null;
  let baseTiltY = null;
  let currentX = 0;
  let currentY = 0;
  let lastOx = 0;
  let lastOy = 0;
  const startTime = performance.now();

  const onPointerMove = (e) => {
    if (reducedMotion) return;
    const rect = interactionScopeEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    pointerX = Math.max(-1, Math.min(1, nx));
    pointerY = Math.max(-1, Math.min(1, ny));
  };

  const onPointerReset = () => {
    pointerX = 0;
    pointerY = 0;
  };

  const getScreenOrientedAxes = (beta, gamma) => {
    const angle =
      (window.screen?.orientation && typeof window.screen.orientation.angle === 'number'
        ? window.screen.orientation.angle
        : typeof window.orientation === 'number'
          ? window.orientation
          : 0) % 360;

    if (angle === 90) {
      return { x: beta, y: -gamma };
    }
    if (angle === 270 || angle === -90) {
      return { x: -beta, y: gamma };
    }
    if (angle === 180) {
      return { x: -gamma, y: -beta };
    }
    return { x: gamma, y: beta };
  };

  let hasOrientationReading = false;
  const onDeviceOrientation = (e) => {
    if (reducedMotion) return;
    if (typeof e.gamma !== 'number' || typeof e.beta !== 'number') return;
    hasOrientationReading = true;

    const { x: rawX, y: rawY } = getScreenOrientedAxes(e.beta, e.gamma);
    if (baseTiltX === null || baseTiltY === null) {
      baseTiltX = rawX;
      baseTiltY = rawY;
    } else {
      // Gently re-center resting grip angle over time
      baseTiltX += (rawX - baseTiltX) * 0.008;
      baseTiltY += (rawY - baseTiltY) * 0.008;
    }

    tiltX = Math.max(-1, Math.min(1, (rawX - baseTiltX) / 18));
    tiltY = Math.max(-1, Math.min(1, (rawY - baseTiltY) / 18));
  };

  if (typeof window !== 'undefined' && 'DeviceOrientationEvent' in window) {
    window.addEventListener('deviceorientation', onDeviceOrientation, { passive: true });
  }

  const needsOrientationPermission =
    typeof DeviceOrientationEvent !== 'undefined' &&
    typeof DeviceOrientationEvent.requestPermission === 'function';

  const onOrientationGesture = async () => {
    if (!needsOrientationPermission || hasOrientationReading) return;
    try {
      await DeviceOrientationEvent.requestPermission();
    } catch {
      // Permission ignored or dismissed; continue with pointer/idle motion
    }
  };

  if (needsOrientationPermission) {
    window.addEventListener('touchend', onOrientationGesture, { once: true, passive: true });
    window.addEventListener('click', onOrientationGesture, { once: true, passive: true });
  }

  interactionScopeEl.addEventListener('pointermove', onPointerMove, { passive: true });
  interactionScopeEl.addEventListener('pointerleave', onPointerReset, { passive: true });
  interactionScopeEl.addEventListener('pointerup', onPointerReset, { passive: true });
  interactionScopeEl.addEventListener('pointercancel', onPointerReset, { passive: true });

  let isStageVisible = true;
  let visibilityObserver = null;

  const shouldAnimate = () =>
    !contextLost && isStageVisible && !document.hidden && (!reducedMotion || typeof onFrame === 'function');

  const scheduleNextFrame = () => {
    if (!rafId && shouldAnimate()) {
      rafId = requestAnimationFrame(renderFrame);
    }
  };

  const renderFrame = (now) => {
    rafId = null;
    if (contextLost) return;

    if (reducedMotion) {
      currentX = 0;
      currentY = 0;
    } else {
      const t = (now - startTime) * 0.001;
      const idleX = Math.sin(t * 0.55) * 0.24;
      const idleY = Math.cos(t * 0.41) * 0.17;
      const targetX = Math.max(-1, Math.min(1, pointerX * 0.72 + tiltX * 0.85 + idleX));
      const targetY = Math.max(-1, Math.min(1, pointerY * 0.72 + tiltY * 0.85 + idleY));
      currentX += (targetX - currentX) * 0.075;
      currentY += (targetY - currentY) * 0.075;
    }

    lastOx = currentX * maxDisplacement;
    lastOy = currentY * maxDisplacement;

    gl.useProgram(program);
    gl.uniform2f(uOffsetLoc, lastOx, lastOy);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    applyAnchorTransforms(lastOx, lastOy);

    if (typeof onFrame === 'function') {
      onFrame({
        ox: lastOx,
        oy: lastOy,
        stageWidth,
        stageHeight,
        sampleDepth,
        reducedMotion,
        now,
      });
    }

    scheduleNextFrame();
  };

  if (typeof IntersectionObserver !== 'undefined') {
    visibilityObserver = new IntersectionObserver(
      (entries) => {
        isStageVisible = entries.some((entry) => entry.isIntersecting);
        if (isStageVisible) {
          scheduleNextFrame();
        } else if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
      },
      { threshold: 0.01 }
    );
    visibilityObserver.observe(stageEl);
  }

  const onVisibilityChange = () => {
    if (!document.hidden) {
      scheduleNextFrame();
    } else if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  const onReducedMotionChange = (e) => {
    reducedMotion = e.matches;
    if (reducedMotion && typeof onFrame !== 'function') {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = null;
      pointerX = 0;
      pointerY = 0;
      tiltX = 0;
      tiltY = 0;
      renderFrame(performance.now());
    } else {
      scheduleNextFrame();
    }
  };

  reducedMotionQuery.addEventListener('change', onReducedMotionChange);

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    contextLost = true;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    stageEl.classList.remove('is-webgl-ready');
    applyAnchorTransforms(0, 0);
  });

  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    if (setupWebGL()) {
      stageEl.classList.add('is-webgl-ready');
      renderFrame(performance.now());
    }
  });

  // Render first frame cleanly, then reveal WebGL canvas over the static fallback
  updateStageBounds();
  renderFrame(performance.now());
  stageEl.classList.add('is-webgl-ready');

  return {
    sampleDepth,
    getOffset: () => ({ ox: lastOx, oy: lastOy, stageWidth, stageHeight }),
    destroy: () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (resizeObserver) resizeObserver.disconnect();
      if (visibilityObserver) visibilityObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      interactionScopeEl.removeEventListener('pointermove', onPointerMove);
      interactionScopeEl.removeEventListener('pointerleave', onPointerReset);
      interactionScopeEl.removeEventListener('pointerup', onPointerReset);
      interactionScopeEl.removeEventListener('pointercancel', onPointerReset);
      window.removeEventListener('deviceorientation', onDeviceOrientation);
      window.removeEventListener('touchend', onOrientationGesture);
      window.removeEventListener('click', onOrientationGesture);
      reducedMotionQuery.removeEventListener('change', onReducedMotionChange);
    },
  };
}

export async function initHeroParallax(stageEl, interactionScopeEl = stageEl) {
  return initDepthDiorama(stageEl, {
    interactionScopeEl,
    colorSrc: 'assets/hero-color.webp',
    depthSrc: 'assets/hero-depth.webp',
  });
}
