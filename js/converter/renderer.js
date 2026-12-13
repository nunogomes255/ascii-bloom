/**
 * Quantized 5-bit RGB ASCII Canvas Renderer & Paintable Subject Mask Compositor.
 */

import { TINT_PRESETS } from './state.js';

export const MONO_FONT_STACK =
  'ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

const charCache = new Map();
for (let i = 32; i < 127; i++) charCache.set(i, String.fromCharCode(i));

function getChar(code) {
  let ch = charCache.get(code);
  if (ch === undefined) {
    ch = String.fromCodePoint(code);
    charCache.set(code, ch);
  }
  return ch;
}

export function resolveBgColor(state) {
  return state.bgColor || '#050505';
}

/**
 * Measure exact cell width / height ratio for monospace rendering in this browser.
 */
export function measureMonoAspect() {
  if (typeof document === 'undefined') return 0.56;
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  if (!ctx) return 0.56;
  ctx.font = `600 20px ${MONO_FONT_STACK}`;
  const w = ctx.measureText('M').width || 12;
  return Math.max(0.45, Math.min(0.72, w / 20));
}

/**
 * Create a canvas holding one RGBA frame for fast drawImage / compare / mask compositing.
 */
export function rgbaFrameToCanvas(rgba, width, height, targetCanvas = null) {
  const c = targetCanvas || document.createElement('canvas');
  if (c.width !== width) c.width = width;
  if (c.height !== height) c.height = height;
  const ctx = c.getContext('2d');
  const imgData = new ImageData(new Uint8ClampedArray(rgba), width, height);
  ctx.putImageData(imgData, 0, 0);
  return c;
}

/**
 * Paintable Subject Mask helper (normalized resolution for crisp soft-edged brushing).
 */
export class SubjectMask {
  constructor(width = 256, height = 256) {
    this.canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    this.ctx = this.canvas ? this.canvas.getContext('2d', { willReadFrequently: true }) : null;
    this.hasStroke = false;
    this._alphaCache = null;
    this.resize(width, height);
  }

  resize(srcW, srcH) {
    const maxDim = 768;
    const scale = Math.max(srcW, srcH) > maxDim ? maxDim / Math.max(srcW, srcH) : 1;
    this.width = Math.max(32, Math.round(srcW * scale));
    this.height = Math.max(32, Math.round(srcH * scale));
    if (this.canvas && this.ctx) {
      this.canvas.width = this.width;
      this.canvas.height = this.height;
    }
    this.clear();
  }

  clear() {
    this._alphaCache = null;
    this.hasStroke = false;
    if (!this.ctx) return;
    this.ctx.clearRect(0, 0, this.width, this.height);
  }

  getAlphaBuffer() {
    if (!this.hasStroke || !this.ctx) return null;
    if (this._alphaCache) return this._alphaCache;
    const data = this.ctx.getImageData(0, 0, this.width, this.height).data;
    const alpha = new Uint8Array(this.width * this.height);
    for (let i = 0; i < alpha.length; i++) {
      alpha[i] = data[i * 4 + 3];
    }
    this._alphaCache = alpha;
    return alpha;
  }

  applyAlphaSelection(alphaBuf, erase = false, replace = false) {
    if (!this.ctx || !alphaBuf || alphaBuf.length !== this.width * this.height) return;
    const img = this.ctx.getImageData(0, 0, this.width, this.height);
    const d = img.data;
    let anyActive = false;

    for (let i = 0; i < alphaBuf.length; i++) {
      const o = i * 4;
      const incoming = alphaBuf[i];
      let nextA;
      if (replace) {
        nextA = incoming;
      } else if (erase) {
        nextA = Math.max(0, d[o + 3] - incoming);
      } else {
        nextA = Math.min(255, Math.max(d[o + 3], incoming));
      }
      d[o] = 255;
      d[o + 1] = 255;
      d[o + 2] = 255;
      d[o + 3] = nextA;
      if (nextA > 8) anyActive = true;
    }

    this.ctx.putImageData(img, 0, 0);
    this.hasStroke = anyActive;
    this._alphaCache = null;
  }

  invertMask() {
    if (!this.ctx) return;
    const img = this.ctx.getImageData(0, 0, this.width, this.height);
    const d = img.data;
    let anyActive = false;
    for (let i = 0; i < this.width * this.height; i++) {
      const o = i * 4;
      const inv = 255 - d[o + 3];
      d[o] = 255;
      d[o + 1] = 255;
      d[o + 2] = 255;
      d[o + 3] = inv;
      if (inv > 8) anyActive = true;
    }
    this.ctx.putImageData(img, 0, 0);
    this.hasStroke = anyActive;
    this._alphaCache = null;
  }

  snapshot() {
    if (!this.ctx || !this.hasStroke) {
      return {
        hasStroke: false,
        width: this.width,
        height: this.height,
        alpha: null,
      };
    }
    const aBuf = this.getAlphaBuffer();
    return {
      hasStroke: true,
      width: this.width,
      height: this.height,
      alpha: aBuf ? new Uint8Array(aBuf) : null,
    };
  }

  restore(snap) {
    this._alphaCache = null;
    if (!this.ctx) {
      this.hasStroke = Boolean(snap?.hasStroke);
      return;
    }
    this.ctx.clearRect(0, 0, this.width, this.height);
    if (snap?.hasStroke && snap.alpha && snap.width === this.width && snap.height === this.height) {
      const img = this.ctx.createImageData(this.width, this.height);
      const d = img.data;
      const a = snap.alpha;
      for (let i = 0; i < a.length; i++) {
        const o = i * 4;
        d[o] = 255;
        d[o + 1] = 255;
        d[o + 2] = 255;
        d[o + 3] = a[i];
      }
      this.ctx.putImageData(img, 0, 0);
      this.hasStroke = true;
    } else {
      this.hasStroke = false;
    }
  }

  /**
   * Paint or erase a soft circle at normalized image coordinates (nx, ny in 0..1).
   */
  dab(nx, ny, radiusFrac, erase = false) {
    if (!this.ctx) return;
    const x = nx * this.width;
    const y = ny * this.height;
    const r = Math.max(1, radiusFrac * Math.min(this.width, this.height));

    this.ctx.save();
    this.ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    const innerFrac = r <= 3 ? 0.8 : 0.65;
    const grad = this.ctx.createRadialGradient(x, y, r * innerFrac, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    this.ctx.fillStyle = grad;
    this.ctx.beginPath();
    this.ctx.arc(x, y, r, 0, Math.PI * 2);
    this.ctx.fill();
    this.ctx.restore();

    if (!erase) this.hasStroke = true;
    this._alphaCache = null;
  }

  strokeLine(nx0, ny0, nx1, ny1, radiusFrac, erase = false) {
    const dist = Math.hypot((nx1 - nx0) * this.width, (ny1 - ny0) * this.height);
    const r = Math.max(1, radiusFrac * Math.min(this.width, this.height));
    const stepPx = Math.max(0.5, r * 0.25);
    const steps = Math.max(1, Math.ceil(dist / stepPx));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      this.dab(nx0 + (nx1 - nx0) * t, ny0 + (ny1 - ny0) * t, radiusFrac, erase);
    }
  }
}

/**
 * Draw an AsciiGrid onto a target 2D canvas context using 5-bit quantized RGB batching.
 */
export function paintAsciiLayer(ctx, outW, outH, grid, transparentBg, bgColor) {
  if (transparentBg) {
    ctx.clearRect(0, 0, outW, outH);
  } else {
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, outW, outH);
  }

  const cellW = outW / grid.cols;
  const cellH = outH / grid.rows;
  const fontSize = Math.max(4, Math.min(cellH * 1.04, cellW * 1.85));

  ctx.font = `600 ${fontSize.toFixed(2)}px ${MONO_FONT_STACK}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  const buckets = new Map();
  const total = grid.cols * grid.rows;
  for (let i = 0; i < total; i++) {
    if (!grid.visible[i]) continue;
    const key = ((grid.r[i] >> 3) << 10) | ((grid.g[i] >> 3) << 5) | (grid.b[i] >> 3);
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(i);
  }

  for (const [key, list] of buckets) {
    const r = Math.min(255, ((key >> 10) & 31) * 8 + 4);
    const g = Math.min(255, ((key >> 5) & 31) * 8 + 4);
    const b = Math.min(255, (key & 31) * 8 + 4);
    ctx.fillStyle = `rgb(${r},${g},${b})`;

    for (let j = 0; j < list.length; j++) {
      const idx = list[j];
      const row = (idx / grid.cols) | 0;
      const col = idx - row * grid.cols;
      const ch = getChar(grid.codes[idx]);
      ctx.fillText(ch, (col + 0.5) * cellW, (row + 0.54) * cellH);
    }
  }
}

let _scratchA = null;
let _scratchB = null;
function getScratch(which, w, h) {
  let c = which === 0 ? _scratchA : _scratchB;
  if (!c) {
    c = document.createElement('canvas');
    if (which === 0) _scratchA = c;
    else _scratchB = c;
  }
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  return c;
}

/**
 * Render the complete composite output (background, optional photo blend, ASCII grid,
 * and optional paintable subject mask) into `ctx` covering (0, 0, outW, outH).
 */
export function renderCompositeFrame(ctx, outW, outH, grid, sourceCanvas, state, opts = {}) {
  const transparentBg = Boolean(opts.transparentBg);
  const bgColor = resolveBgColor(state);
  const mask = opts.mask || null;
  const useMask = Boolean(state.maskEnabled && mask && mask.hasStroke && sourceCanvas);

  ctx.save();

  if (useMask && state.maskMode === 'ascii-only') {
    // Original photo everywhere; brushed mask area becomes ASCII
    if (transparentBg) ctx.clearRect(0, 0, outW, outH);
    else {
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, outW, outH);
    }
    ctx.drawImage(sourceCanvas, 0, 0, outW, outH);

    const asciiCanvas = getScratch(0, outW, outH);
    const aCtx = asciiCanvas.getContext('2d');
    paintAsciiLayer(aCtx, outW, outH, grid, false, bgColor);
    aCtx.globalCompositeOperation = 'destination-in';
    aCtx.drawImage(mask.canvas, 0, 0, outW, outH);
    aCtx.globalCompositeOperation = 'source-over';
    ctx.drawImage(asciiCanvas, 0, 0);
  } else {
    // Standard ASCII layer (with optional subtle photo blend underneath)
    if (transparentBg) {
      ctx.clearRect(0, 0, outW, outH);
    } else {
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, outW, outH);
    }

    if (sourceCanvas && state.photoBlend > 0.01) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, state.photoBlend);
      if (useMask && (state.maskMode === 'keep-only' || state.maskMode === 'remove')) {
        const photoCut = getScratch(1, outW, outH);
        const pCtx = photoCut.getContext('2d');
        pCtx.clearRect(0, 0, outW, outH);
        pCtx.drawImage(sourceCanvas, 0, 0, outW, outH);
        pCtx.globalCompositeOperation = state.maskMode === 'remove' ? 'destination-out' : 'destination-in';
        pCtx.drawImage(mask.canvas, 0, 0, outW, outH);
        pCtx.globalCompositeOperation = 'source-over';
        ctx.drawImage(photoCut, 0, 0);
      } else {
        ctx.drawImage(sourceCanvas, 0, 0, outW, outH);
      }
      ctx.restore();
      paintAsciiLayer(ctx, outW, outH, grid, true, bgColor);
    } else {
      paintAsciiLayer(ctx, outW, outH, grid, transparentBg, bgColor);
    }

    // If mask is active in 'keep-subject' mode, composite original photo pixels over brushed area
    if (useMask && state.maskMode === 'keep-subject') {
      const photoCut = getScratch(1, outW, outH);
      const pCtx = photoCut.getContext('2d');
      pCtx.clearRect(0, 0, outW, outH);
      pCtx.drawImage(sourceCanvas, 0, 0, outW, outH);
      pCtx.globalCompositeOperation = 'destination-in';
      pCtx.drawImage(mask.canvas, 0, 0, outW, outH);
      pCtx.globalCompositeOperation = 'source-over';
      ctx.drawImage(photoCut, 0, 0);
    }
  }

  ctx.restore();
}
