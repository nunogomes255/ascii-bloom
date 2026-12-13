/**
 * Color Bloom ("She Gives Life Color") Propagation & Compositing Engine.
 *
 * Computes a normalized arrival-time field T(x, y) in [0, 1] from user-placed
 * touch points and contact strokes across 5 distinct spread modes:
 *   - 'organic-object' : edge + color-affinity geodesic flood + turbulent watercolor tendrils
 *   - 'organic'        : pure turbulent watercolor / ink-vein bleed (ignores photo edges)
 *   - 'object'         : pre-smoothed noise-gated geodesic flood + seed-color affinity
 *   - 'radial-object'  : outward radial sweep bent and lingered around real outlines
 *   - 'radial'         : pure geometric concentric radial ripple
 *
 * Supports all 3 content-aware controls simultaneously:
 *   1. Automatic Edge-Guided Flow (`bloomHugStrength` 0..100)
 *   2. Optional SAM "Touched Object First" priority mask (`priorityMask`)
 *   3. Optional manual topography brush (`FlowMap`: fast highways / slow walls)
 *
 * Renders 3 reveal targets (`ascii-to-photo`, `ascii-to-rgb-ascii`, `bw-to-photo`),
 * 4 distinct wave edge styles (`spark`, `soft`, `glow`, `ink`) with adjustable width,
 * simultaneous or per-seed staggered ignition ripples, and full subject-mask modes.
 */

import { convertFrameToAscii } from './engines.js';
import { applyCutoutMaskToRgba } from './selection.js';
import { paintAsciiLayer, resolveBgColor } from './renderer.js';

export const BLOOM_GRID_MAX = 256;

export const VALID_BLOOM_REVEALS = ['ascii-to-photo', 'ascii-to-rgb-ascii', 'bw-to-photo'];
export const VALID_BLOOM_SPREADS = [
  'organic-object',
  'organic',
  'object',
  'radial-object',
  'radial',
];
export const VALID_BLOOM_EDGES = ['spark', 'soft', 'glow', 'ink'];
export const VALID_BLOOM_TIMINGS = ['simultaneous', 'staggered'];
export const VALID_BLOOM_EASINGS = ['smooth', 'swell', 'linear'];
export const VALID_BLOOM_TARGET_MODES = ['only', 'priority'];

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0, edge1, x) {
  const span = edge1 - edge0;
  if (span <= 1e-6) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / span, 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Compute working arrival-field grid dimensions (aspect-preserving, <= BLOOM_GRID_MAX).
 */
export function computeBloomGridDims(srcW, srcH, maxDim = BLOOM_GRID_MAX) {
  const m = Math.max(srcW, srcH, 1);
  const scale = m > maxDim ? maxDim / m : 1;
  return {
    width: Math.max(24, Math.round(srcW * scale)),
    height: Math.max(24, Math.round(srcH * scale)),
  };
}

/**
 * Total synthetic frames and timing breakdown for Color Bloom playback & export.
 */
export function getBloomTimelineSpec(state) {
  const fps = clamp(Math.round(Number(state.bloomFps) || 15), 8, 30);
  const startPause = clamp(Number(state.bloomStartPause ?? 0.4), 0, 2.0);
  const duration = clamp(Number(state.bloomDuration ?? 3.0), 0.5, 10.0);
  const endHold = clamp(Number(state.bloomEndHold ?? 1.2), 0, 4.0);
  const totalSec = Math.max(0.5, startPause + duration + endHold);
  const frameCount = Math.max(4, Math.round(totalSec * fps));
  const delayMs = Math.max(25, Math.round(1000 / fps));
  return { fps, startPause, duration, endHold, totalSec, frameCount, delayMs };
}

/**
 * Evaluate bloom progress (0..1) and ignition ripple parameters at a given time in seconds.
 */
export function evaluateBloomPhase(tSec, state) {
  const spec = getBloomTimelineSpec(state);
  const t = clamp(tSec, 0, spec.totalSec);

  let rawU = 0;
  if (t <= spec.startPause) {
    rawU = 0;
  } else if (t >= spec.startPause + spec.duration) {
    rawU = 1;
  } else {
    rawU = (t - spec.startPause) / Math.max(1e-4, spec.duration);
  }

  let progress = rawU;
  if (state.bloomEasing === 'smooth') {
    progress = rawU < 0.5 ? 4 * rawU * rawU * rawU : 1 - Math.pow(-2 * rawU + 2, 3) / 2;
  } else if (state.bloomEasing === 'swell') {
    const s = Math.pow(rawU, 1.55);
    progress = s * s * (3 - 2 * s);
  }

  // Opening ignition ripple at touch points spans [0 .. startPause + 0.40s]
  const rippleWindow = Math.max(0.45, spec.startPause + 0.4);
  const rippleT = state.bloomTouchRipple && t < rippleWindow ? clamp(t / rippleWindow, 0, 1) : -1;

  return {
    tSec: t,
    rawU,
    progress,
    rippleT,
    spec,
    easing: state.bloomEasing || 'smooth',
    edgeStyle: state.bloomEdgeStyle || 'spark',
    edgeWidth: clamp(Number(state.bloomEdgeWidth ?? 0.1), 0.02, 0.28),
  };
}

/**
 * Analytical inverse of `bloomEasing` so staggered ignition ripples fire on the exact
 * frame the color wave reaches each seed under Smooth, Swell, or Linear easing.
 */
export function invertBloomEasing(progress, easing = 'smooth') {
  const p = clamp(progress, 0, 1);
  if (easing === 'linear') return p;
  if (easing === 'smooth') {
    return p < 0.5 ? Math.cbrt(p / 4) : 1 - Math.cbrt((1 - p) / 4);
  }
  if (easing === 'swell') {
    // Invert smoothstep s^2(3 - 2s) = p, then u = s^(1/1.55)
    const s = 0.5 - Math.sin(Math.asin(clamp(1 - 2 * p, -1, 1)) / 3);
    return clamp(Math.pow(clamp(s, 0, 1), 1 / 1.55), 0, 1);
  }
  return p;
}

/**
 * Paintable topography flow map on the working grid.
 * Values: 128 = neutral (1x cost), >128 = fast highway (down to 0.14x cost),
 *         <128 = slow barrier wall (up to 16x cost).
 */
export class FlowMap {
  constructor(srcW = 256, srcH = 256) {
    this.width = 64;
    this.height = 64;
    this.data = new Uint8Array(this.width * this.height);
    this.hasEdits = false;
    this.resize(srcW, srcH);
  }

  resize(srcW, srcH) {
    const dims = computeBloomGridDims(srcW, srcH);
    this.width = dims.width;
    this.height = dims.height;
    this.data = new Uint8Array(this.width * this.height);
    this.clear();
  }

  clear() {
    this.data.fill(128);
    this.hasEdits = false;
  }

  dab(nx, ny, radiusFrac, mode = 'fast') {
    const cx = nx * this.width;
    const cy = ny * this.height;
    const r = Math.max(2, radiusFrac * Math.min(this.width, this.height));
    const r2 = r * r;
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + r));
    const target = mode === 'fast' ? 255 : mode === 'slow' ? 0 : 128;
    const strength = mode === 'erase' ? 0.6 : 0.48;

    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      const row = y * this.width;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;
        const falloff = 1 - Math.sqrt(d2) / r;
        const w = falloff * falloff * strength;
        const cur = this.data[row + x];
        this.data[row + x] = Math.round(cur + (target - cur) * w);
      }
    }

    if (mode === 'erase') {
      let any = false;
      for (let i = 0; i < this.data.length; i++) {
        if (Math.abs(this.data[i] - 128) > 3) {
          any = true;
          break;
        }
      }
      this.hasEdits = any;
    } else {
      this.hasEdits = true;
    }
  }

  strokeLine(nx0, ny0, nx1, ny1, radiusFrac, mode = 'fast') {
    const dist = Math.hypot((nx1 - nx0) * this.width, (ny1 - ny0) * this.height);
    const r = Math.max(2, radiusFrac * Math.min(this.width, this.height));
    const stepPx = Math.max(1, r * 0.3);
    const steps = Math.max(1, Math.ceil(dist / stepPx));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      this.dab(nx0 + (nx1 - nx0) * t, ny0 + (ny1 - ny0) * t, radiusFrac, mode);
    }
  }

  snapshot() {
    return {
      hasEdits: this.hasEdits,
      width: this.width,
      height: this.height,
      data: this.hasEdits ? new Uint8Array(this.data) : null,
    };
  }

  restore(snap) {
    if (!snap || !snap.hasEdits || !snap.data || snap.width !== this.width || snap.height !== this.height) {
      this.clear();
      return;
    }
    this.data.set(snap.data);
    this.hasEdits = true;
  }
}

/**
 * Deterministic 2D value noise & unit-RMS domain-warped fBm in [-1, 1] for true watercolor tendrils.
 */
function hash2i(ix, iy) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2D(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2i(ix, iy);
  const b = hash2i(ix + 1, iy);
  const c = hash2i(ix, iy + 1);
  const d = hash2i(ix + 1, iy + 1);
  return a + (b - a) * ux + (c + (d - c) * ux - (a + (b - a) * ux)) * uy;
}

function fbm2D(x, y) {
  let sum = 0;
  let amp = 0.54;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < 4; o++) {
    sum += amp * (valueNoise2D(x * freq, y * freq) * 2 - 1);
    norm += amp;
    amp *= 0.52;
    freq *= 2.04;
  }
  return sum / norm;
}

function buildOrganicNoiseField(w, h) {
  const n = w * h;
  const out = new Float32Array(n);
  const minDim = Math.max(1, Math.min(w, h));
  const baseScale = 7.4 / minDim;
  let mean = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const ny = y * baseScale;
    for (let x = 0; x < w; x++) {
      const nx = x * baseScale;
      const wx = fbm2D(nx + 1.7, ny + 9.2);
      const wy = fbm2D(nx + 8.3, ny + 2.8);
      const v = fbm2D(nx + 0.85 * wx, ny + 0.85 * wy);
      out[row + x] = v;
      mean += v;
    }
  }
  mean /= Math.max(1, n);
  let varSum = 0;
  for (let i = 0; i < n; i++) {
    const d = out[i] - mean;
    out[i] = d;
    varSum += d * d;
  }
  // Normalize to unit RMS so noise amplitude is consistent across aspect ratios
  const invStd = 1 / Math.max(0.05, Math.sqrt(varSum / Math.max(1, n)));
  for (let i = 0; i < n; i++) {
    out[i] = clamp(out[i] * invStd * 0.58, -1, 1);
  }
  return out;
}

/**
 * Downsample source RGBA onto (w, h) working grid, apply 3x3 Gaussian pre-smoothing to kill
 * grass/fur micro-grain while preserving real object silhouettes, and compute Sobel edges.
 */
function downsampleRgbaAndEdges(srcRgba, srcW, srcH, w, h) {
  const rawRgb = new Uint8Array(w * h * 3);
  const sxScale = srcW / w;
  const syScale = srcH / h;

  for (let y = 0; y < h; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y + 0.5) * syScale));
    const srcRow = sy * srcW;
    const dstRow = y * w;
    for (let x = 0; x < w; x++) {
      const sx = Math.min(srcW - 1, Math.floor((x + 0.5) * sxScale));
      const so = (srcRow + sx) * 4;
      const ro = (dstRow + x) * 3;
      rawRgb[ro] = srcRgba[so];
      rawRgb[ro + 1] = srcRgba[so + 1];
      rawRgb[ro + 2] = srcRgba[so + 2];
    }
  }

  // 3x3 weighted smooth [1,2,1; 2,4,2; 1,2,1] / 16 to suppress sensor grain & fine texture
  const rgb = new Uint8Array(w * h * 3);
  const luma = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = y > 0 ? y - 1 : 0;
    const y2 = y + 1 < h ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const x0 = x > 0 ? x - 1 : 0;
      const x2 = x + 1 < w ? x + 1 : w - 1;
      const o00 = (y0 * w + x0) * 3;
      const o10 = (y0 * w + x) * 3;
      const o20 = (y0 * w + x2) * 3;
      const o01 = (y * w + x0) * 3;
      const o11 = (y * w + x) * 3;
      const o21 = (y * w + x2) * 3;
      const o02 = (y2 * w + x0) * 3;
      const o12 = (y2 * w + x) * 3;
      const o22 = (y2 * w + x2) * 3;
      const r =
        (rawRgb[o00] + 2 * rawRgb[o10] + rawRgb[o20] +
         2 * rawRgb[o01] + 4 * rawRgb[o11] + 2 * rawRgb[o21] +
         rawRgb[o02] + 2 * rawRgb[o12] + rawRgb[o22]) >> 4;
      const g =
        (rawRgb[o00 + 1] + 2 * rawRgb[o10 + 1] + rawRgb[o20 + 1] +
         2 * rawRgb[o01 + 1] + 4 * rawRgb[o11 + 1] + 2 * rawRgb[o21 + 1] +
         rawRgb[o02 + 1] + 2 * rawRgb[o12 + 1] + rawRgb[o22 + 1]) >> 4;
      const b =
        (rawRgb[o00 + 2] + 2 * rawRgb[o10 + 2] + rawRgb[o20 + 2] +
         2 * rawRgb[o01 + 2] + 4 * rawRgb[o11 + 2] + 2 * rawRgb[o21 + 2] +
         rawRgb[o02 + 2] + 2 * rawRgb[o12 + 2] + rawRgb[o22 + 2]) >> 4;
      const idx = y * w + x;
      rgb[o11] = r;
      rgb[o11 + 1] = g;
      rgb[o11 + 2] = b;
      luma[idx] = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    }
  }

  // Sobel edge magnitude on smoothed RGB/luma (0..1)
  const edge = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    const r0 = (y - 1) * w;
    const r1 = y * w;
    const r2 = (y + 1) * w;
    for (let x = 1; x < w - 1; x++) {
      const gx =
        -luma[r0 + x - 1] + luma[r0 + x + 1] -
        2 * luma[r1 + x - 1] + 2 * luma[r1 + x + 1] -
        luma[r2 + x - 1] + luma[r2 + x + 1];
      const gy =
        -luma[r0 + x - 1] - 2 * luma[r0 + x] - luma[r0 + x + 1] +
        luma[r2 + x - 1] + 2 * luma[r2 + x] + luma[r2 + x + 1];
      // Also capture chromatic boundaries (e.g. red mug on green leaf of equal luminance)
      const oL = (r1 + x - 1) * 3;
      const oR = (r1 + x + 1) * 3;
      const oU = (r0 + x) * 3;
      const oD = (r2 + x) * 3;
      const cx =
        Math.hypot(rgb[oR] - rgb[oL], rgb[oR + 1] - rgb[oL + 1], rgb[oR + 2] - rgb[oL + 2]) / 442;
      const cy =
        Math.hypot(rgb[oD] - rgb[oU], rgb[oD + 1] - rgb[oU + 1], rgb[oD + 2] - rgb[oU + 2]) / 442;
      edge[r1 + x] = Math.min(1, Math.max(Math.hypot(gx, gy) * 0.55, Math.hypot(cx, cy) * 0.9));
    }
  }

  return { rgb, edge };
}

/**
 * Resample a 1-channel Uint8Array mask from (mw, mh) onto (w, h).
 */
export function resampleByteMask(src, mw, mh, w, h) {
  if (!src || !mw || !mh) return null;
  if (mw === w && mh === h) return src;
  const out = new Uint8Array(w * h);
  if (mw >= w && mh >= h) {
    // Area-average downsample so thin brush strokes & walls don't vanish or pinhole-leak
    const scaleX = mw / w;
    const scaleY = mh / h;
    for (let y = 0; y < h; y++) {
      const sy0 = Math.floor(y * scaleY);
      const sy1 = Math.min(mh - 1, Math.max(sy0, Math.ceil((y + 1) * scaleY) - 1));
      const dRow = y * w;
      for (let x = 0; x < w; x++) {
        const sx0 = Math.floor(x * scaleX);
        const sx1 = Math.min(mw - 1, Math.max(sx0, Math.ceil((x + 1) * scaleX) - 1));
        let sum = 0;
        let cnt = 0;
        for (let sy = sy0; sy <= sy1; sy++) {
          const sRow = sy * mw;
          for (let sx = sx0; sx <= sx1; sx++) {
            sum += src[sRow + sx];
            cnt++;
          }
        }
        out[dRow + x] = cnt > 0 ? Math.round(sum / cnt) : 0;
      }
    }
    return out;
  }
  for (let y = 0; y < h; y++) {
    const sy = Math.min(mh - 1, Math.floor(((y + 0.5) * mh) / h));
    const sRow = sy * mw;
    const dRow = y * w;
    for (let x = 0; x < w; x++) {
      const sx = Math.min(mw - 1, Math.floor(((x + 0.5) * mw) / w));
      out[dRow + x] = src[sRow + sx];
    }
  }
  return out;
}

/**
 * Rasterize user touch points & contact lines onto working grid indices with seed ordering.
 */
function rasterizeSeeds(seeds, w, h) {
  const entries = [];
  const seen = new Int32Array(w * h);
  seen.fill(-1);

  const addPixel = (px, py, seedIdx) => {
    const x = clamp(Math.round(px), 0, w - 1);
    const y = clamp(Math.round(py), 0, h - 1);
    const idx = y * w + x;
    if (seen[idx] === -1) {
      seen[idx] = seedIdx;
      entries.push({ idx, x, y, seedIdx });
    }
  };

  for (let s = 0; s < seeds.length; s++) {
    const seed = seeds[s];
    if (!seed) continue;
    if (seed.type === 'stroke' && Array.isArray(seed.points) && seed.points.length > 0) {
      const pts = seed.points;
      addPixel(pts[0].nx * (w - 1), pts[0].ny * (h - 1), s);
      for (let i = 1; i < pts.length; i++) {
        const x0 = pts[i - 1].nx * (w - 1);
        const y0 = pts[i - 1].ny * (h - 1);
        const x1 = pts[i].nx * (w - 1);
        const y1 = pts[i].ny * (h - 1);
        const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
        for (let k = 1; k <= steps; k++) {
          const t = k / steps;
          addPixel(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, s);
        }
      }
    } else if (Number.isFinite(seed.nx) && Number.isFinite(seed.ny)) {
      addPixel(seed.nx * (w - 1), seed.ny * (h - 1), s);
    }
  }

  return entries;
}

/**
 * Lightweight binary min-heap for fast 8-connected Dijkstra on <= 65k grid pixels.
 */
class MinHeap {
  constructor(capacity = 4096) {
    this.keys = new Float64Array(capacity);
    this.vals = new Int32Array(capacity);
    this.size = 0;
  }

  _grow() {
    const nextCap = this.keys.length * 2;
    const nk = new Float64Array(nextCap);
    const nv = new Int32Array(nextCap);
    nk.set(this.keys);
    nv.set(this.vals);
    this.keys = nk;
    this.vals = nv;
  }

  push(key, val) {
    if (this.size >= this.keys.length) this._grow();
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= key) break;
      this.keys[i] = this.keys[p];
      this.vals[i] = this.vals[p];
      i = p;
    }
    this.keys[i] = key;
    this.vals[i] = val;
  }

  popVal() {
    const topVal = this.vals[0];
    const lastIdx = --this.size;
    if (lastIdx > 0) {
      const key = this.keys[lastIdx];
      const val = this.vals[lastIdx];
      let i = 0;
      const half = lastIdx >> 1;
      while (i < half) {
        let c = (i << 1) + 1;
        const r = c + 1;
        if (r < lastIdx && this.keys[r] < this.keys[c]) c = r;
        if (key <= this.keys[c]) break;
        this.keys[i] = this.keys[c];
        this.vals[i] = this.vals[c];
        i = c;
      }
      this.keys[i] = key;
      this.vals[i] = val;
    }
    return topVal;
  }

  peekKey() {
    return this.keys[0];
  }
}

const DX8 = [-1, 1, 0, 0, -1, 1, -1, 1];
const DY8 = [0, 0, -1, 1, -1, -1, 1, 1];
const STEP8 = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];

/**
 * Precompute average reference RGB color right around a seed list on the smoothed working grid.
 */
function sampleSeedRefColors(entries, rgb, w, h) {
  if (!rgb || !entries.length) return [];
  const refs = [];
  const step = Math.max(1, Math.floor(entries.length / 8));
  for (let i = 0; i < entries.length; i += step) {
    const e = entries[i];
    let r = 0;
    let g = 0;
    let b = 0;
    let c = 0;
    for (let dy = -1; dy <= 1; dy++) {
      const py = clamp(e.y + dy, 0, h - 1);
      for (let dx = -1; dx <= 1; dx++) {
        const px = clamp(e.x + dx, 0, w - 1);
        const o = (py * w + px) * 3;
        r += rgb[o];
        g += rgb[o + 1];
        b += rgb[o + 2];
        c++;
      }
    }
    if (c > 0) refs.push([r / c, g / c, b / c]);
  }
  return refs;
}

/**
 * If a user places a touch seed inside a Blocked region, escape to the nearest unblocked rim
 * pixel(s) via BFS so the wave still radiates smoothly outward around the blocked object.
 */
function escapeBlockedSeeds(entries, w, h, blockMask) {
  if (!blockMask || !entries.length) return entries;
  const out = [];
  const seenOut = new Uint8Array(w * h);
  let anyBlocked = false;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (blockMask[e.idx] < 128) {
      if (!seenOut[e.idx]) {
        seenOut[e.idx] = 1;
        out.push(e);
      }
    } else {
      anyBlocked = true;
    }
  }
  if (!anyBlocked) return entries;

  const n = w * h;
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  const qDist = new Int32Array(n);

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (blockMask[e.idx] < 128) continue;
    visited.fill(0);
    let head = 0;
    let tail = 0;
    visited[e.idx] = 1;
    queue[tail] = e.idx;
    qDist[tail] = 0;
    tail++;
    let foundDist = -1;

    while (head < tail) {
      const cur = queue[head];
      const d = qDist[head];
      head++;
      if (foundDist >= 0 && d > foundDist) break;

      const cx = cur % w;
      const cy = (cur - cx) / w;
      for (let k = 0; k < 4; k++) {
        const nx = cx + DX8[k];
        const ny = cy + DY8[k];
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const ni = ny * w + nx;
        if (visited[ni]) continue;
        visited[ni] = 1;
        if (blockMask[ni] < 128) {
          foundDist = d + 1;
          if (!seenOut[ni]) {
            seenOut[ni] = 1;
            out.push({ idx: ni, x: nx, y: ny, seedIdx: e.seedIdx, initDist: (e.initDist || 0) + d + 1 });
          }
        } else if (foundDist < 0) {
          queue[tail] = ni;
          qDist[tail] = d + 1;
          tail++;
        }
      }
    }
  }
  return out;
}

/**
 * Multi-source 8-connected Dijkstra supporting:
 * - Noise-floor gated super-linear image edge walls (`hugStrength01`)
 * - Seed-color region affinity (races across touched object before crossing silhouette!)
 * - Turbulent organic vein/tendril travel modulation (`noiseField`, `turbulence`)
 * - Manual FlowMap highway/barrier multipliers (`flowData`)
 * - Hard Block barriers (`blockMask`, wave flows strictly around like water around a rock,
 *   with automatic high-cost bridge fallback ONLY for completely enclosed unblocked islands)
 * - Soft target-region preference (`preferMask`, prefers staying inside targets while still
 *   bridging across empty space between disconnected target objects)
 */
function runGeodesicDijkstra(
  w,
  h,
  rgb,
  edge,
  initialSeeds,
  hugStrength01,
  flowData = null,
  restrictMask = null,
  noiseField = null,
  turbulence = 0,
  seedRefColors = null,
  blockMask = null,
  preferMask = null,
  baseDist = null
) {
  const n = w * h;
  const dist = baseDist ? new Float64Array(baseDist) : new Float64Array(n);
  if (!baseDist) dist.fill(Infinity);
  const heap = new MinHeap(Math.min(n, 8192));

  // If a target mask (`restrictMask` or `preferMask`) is active, classify pixels into:
  //   0 = outside target (smooth gap travel, no silhouette snag)
  //   1 = 1px outer skin of target (frictionless entry, avoids 3x3 Gaussian bg-blur rim stall)
  //   2 = target interior (full edge hugging & feature awareness)
  const zoneMask = restrictMask || preferMask || null;
  let targetZone = null;
  if (zoneMask) {
    targetZone = new Uint8Array(n);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const idx = row + x;
        if (zoneMask[idx] < 64) continue;
        const onRim =
          (x > 0 && zoneMask[idx - 1] < 64) ||
          (x < w - 1 && zoneMask[idx + 1] < 64) ||
          (y > 0 && zoneMask[idx - w] < 64) ||
          (y < h - 1 && zoneMask[idx + w] < 64);
        targetZone[idx] = onRim ? 1 : 2;
      }
    }
  }

  let flowLut = null;
  if (flowData) {
    flowLut = new Float32Array(256);
    for (let v = 0; v < 256; v++) {
      if (v >= 128) {
        flowLut[v] = Math.pow(0.14, (v - 128) / 127);
      } else {
        flowLut[v] = Math.pow(16.0, (128 - v) / 128);
      }
    }
  }

  // Precompute per-pixel static cost multiplier (affinity + noise turbulence + flowMap + preferMask)
  // so the inner 8-neighbor loop stays blazing fast (~15-30 ms on 256x256).
  const pixelCost = new Float32Array(n);
  pixelCost.fill(1);

  const useAffinity = hugStrength01 > 0.02 && rgb && seedRefColors && seedRefColors.length > 0;
  const affinityGain = useAffinity ? 7.5 * hugStrength01 * hugStrength01 + 2.0 * hugStrength01 : 0;

  for (let i = 0; i < n; i++) {
    let mult = 1;
    const isTargetInterior = !targetZone || targetZone[i] === 2;
    if (useAffinity && isTargetInterior) {
      const o = i * 3;
      const pr = rgb[o];
      const pg = rgb[o + 1];
      const pb = rgb[o + 2];
      let bestDist = Infinity;
      for (let s = 0; s < seedRefColors.length; s++) {
        const ref = seedRefColors[s];
        const dr = pr - ref[0];
        const dg = pg - ref[1];
        const db = pb - ref[2];
        const cd = Math.sqrt(2 * dr * dr + 4 * dg * dg + 3 * db * db) / 765;
        if (cd < bestDist) bestDist = cd;
      }
      // Inside touched object's color family: fast highway (0.45x); outside: clear barrier
      if (bestDist < 0.11) {
        mult *= 0.45 + 0.55 * (bestDist / 0.11);
      } else {
        const ex = bestDist - 0.11;
        mult *= 1 + affinityGain * (ex + ex * ex * 2.2);
      }
    }
    if (noiseField && turbulence > 0) {
      // Exponential turbulence creates genuinely branching watercolor veins & tendrils
      mult *= Math.exp(turbulence * noiseField[i]);
    }
    if (flowLut) {
      mult *= flowLut[flowData[i]];
    }
    if (preferMask && preferMask[i] < 64) {
      // Prefer traveling along selected target bodies before crossing empty background gaps
      mult *= 2.25;
    }
    pixelCost[i] = mult;
  }

  // Steep noise-floor-gated border wall so sharp silhouettes genuinely halt the wave
  const edgeGain = hugStrength01 > 0.02 ? 155 * hugStrength01 * hugStrength01 + 18 * hugStrength01 : 0;

  // Push any pre-existing reached pixels (for connected-island bridging passes)
  if (baseDist) {
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(dist[i])) continue;
      if (blockMask && blockMask[i] >= 128) continue;
      if (restrictMask && restrictMask[i] < 64) continue;
      heap.push(dist[i], i);
    }
  }

  const effectiveSeeds = blockMask && !restrictMask ? escapeBlockedSeeds(initialSeeds, w, h, blockMask) : initialSeeds;
  for (let i = 0; i < effectiveSeeds.length; i++) {
    const s = effectiveSeeds[i];
    if (restrictMask && restrictMask[s.idx] < 64) continue;
    if (blockMask && blockMask[s.idx] >= 128) continue;
    const initD = s.initDist || 0;
    if (initD < dist[s.idx]) {
      dist[s.idx] = initD;
      heap.push(initD, s.idx);
    }
  }

  const relaxHeap = (allowBlockBridge) => {
    while (heap.size > 0) {
      const dCur = heap.peekKey();
      const u = heap.popVal();
      if (dCur > dist[u]) continue;

      const ux = u % w;
      const uy = (u - ux) / w;
      const uo = u * 3;
      const ur = rgb ? rgb[uo] : 0;
      const ug = rgb ? rgb[uo + 1] : 0;
      const ub = rgb ? rgb[uo + 2] : 0;

      for (let k = 0; k < 8; k++) {
        const vx = ux + DX8[k];
        const vy = uy + DY8[k];
        if (vx < 0 || vx >= w || vy < 0 || vy >= h) continue;
        const v = vy * w + vx;
        if (restrictMask && restrictMask[v] < 64) continue;
        const vBlocked = blockMask && blockMask[v] >= 128;
        if (vBlocked && !allowBlockBridge) continue;

        let stepCost = STEP8[k] * pixelCost[v];
        if (vBlocked) {
          stepCost *= 40;
        } else if (edgeGain > 0 && (!targetZone || (targetZone[u] === 2 && targetZone[v] === 2))) {
          const vo = v * 3;
          const dr = ur - rgb[vo];
          const dg = ug - rgb[vo + 1];
          const db = ub - rgb[vo + 2];
          const colorDiff = Math.sqrt(2 * dr * dr + 4 * dg * dg + 3 * db * db) / 765;
          // Couple gradient magnitude to actual u->v step contrast so interior-to-rim steps
          // inside the same object don't stall on the outside silhouette gradient.
          const coupledEdge = Math.min(edge[v], colorDiff * 2.2);
          const rawBarrier = 0.55 * colorDiff + 0.45 * coupledEdge;
          // Gate out low-level ambient texture grain (< 0.09); amplify real object silhouettes
          const excess = rawBarrier > 0.09 ? rawBarrier - 0.09 : 0;
          if (excess > 0) {
            stepCost *= 1 + edgeGain * (excess + excess * excess * 4.5);
          }
        }

        const nd = dCur + stepCost;
        if (nd < dist[v]) {
          dist[v] = nd;
          heap.push(nd, v);
        }
      }
    }
  };

  relaxHeap(false);

  // Fallback bridge ONLY if a closed Block ring completely enclosed an unblocked reachable island
  if (blockMask && !restrictMask) {
    let hasUnreachedAllowed = false;
    for (let i = 0; i < n; i++) {
      if (blockMask[i] >= 128) continue;
      if (preferMask && preferMask[i] < 64) continue;
      if (!Number.isFinite(dist[i])) {
        hasUnreachedAllowed = true;
        break;
      }
    }
    if (hasUnreachedAllowed) {
      for (let i = 0; i < n; i++) {
        if (Number.isFinite(dist[i])) {
          heap.push(dist[i], i);
        }
      }
      relaxHeap(true);
    }
  }

  return dist;
}

/**
 * Robustly normalize a distance field to [0, 1] using 99.2nd percentile across active pixels.
 * When `includeMask` is provided, computes [min, p99.2] strictly over pixels with `includeMask[i] >= 64`.
 * When `balancePacing` is true (geodesic/organic modes), blends 72% linear distance with 28%
 * strictly monotonic percentile rank so dark-shadow seeds never stall the first half of the loop.
 */
function normalizeFieldRobust(field, excludeMask = null, balancePacing = false, includeMask = null) {
  const n = field.length;
  let minV = Infinity;
  let maxV = -Infinity;
  let activeCount = 0;

  for (let i = 0; i < n; i++) {
    const v = field[i];
    if (!Number.isFinite(v)) continue;
    if (includeMask && includeMask[i] < 64) continue;
    if (excludeMask && excludeMask[i] >= 220) continue;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
    activeCount++;
  }

  // Fallback if excludeMask covered everything (only when no includeMask restriction)
  let useExclude = true;
  if ((!Number.isFinite(minV) || !Number.isFinite(maxV) || maxV - minV < 1e-6) && !includeMask) {
    useExclude = false;
    minV = Infinity;
    maxV = -Infinity;
    activeCount = 0;
    for (let i = 0; i < n; i++) {
      const v = field[i];
      if (!Number.isFinite(v)) continue;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
      activeCount++;
    }
  }

  const samples = [];
  const stride = Math.max(1, Math.floor(activeCount / 8192));
  let seen = 0;
  for (let i = 0; i < n; i++) {
    const v = field[i];
    if (!Number.isFinite(v)) continue;
    if (includeMask && includeMask[i] < 64) continue;
    if (useExclude && excludeMask && excludeMask[i] >= 220) continue;
    if (seen % stride === 0) samples.push(v);
    seen++;
  }

  if (!Number.isFinite(minV) || !Number.isFinite(maxV)) {
    const out = new Float32Array(n);
    out.fill(1);
    return out;
  }

  let hi = maxV;
  if (samples.length > 20) {
    samples.sort((a, b) => a - b);
    hi = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.992))];
    if (hi <= minV + 1e-6) hi = maxV;
  }

  const out = new Float32Array(n);
  const invSpan = hi > minV + 1e-6 ? 1 / (hi - minV) : 0;

  // Build 256-bin monotonic CDF lookup from sorted samples when balancePacing is enabled
  let cdfLut = null;
  if (balancePacing && samples.length > 40 && invSpan > 0) {
    const bins = 256;
    const hist = new Uint32Array(bins);
    for (let i = 0; i < samples.length; i++) {
      const lin = clamp((samples[i] - minV) * invSpan, 0, 1);
      const b = Math.min(bins - 1, Math.floor(lin * (bins - 1)));
      hist[b]++;
    }
    cdfLut = new Float32Array(bins);
    let acc = 0;
    const invTotal = 1 / samples.length;
    for (let b = 0; b < bins; b++) {
      acc += hist[b];
      cdfLut[b] = acc * invTotal;
    }
  }

  for (let i = 0; i < n; i++) {
    const v = field[i];
    if (!Number.isFinite(v)) {
      out[i] = 1;
      continue;
    }
    const lin = clamp((v - minV) * invSpan, 0, 1);
    if (cdfLut) {
      const fIdx = lin * 255;
      const b0 = Math.floor(fIdx);
      const b1 = b0 < 255 ? b0 + 1 : 255;
      const rank = cdfLut[b0] + (cdfLut[b1] - cdfLut[b0]) * (fIdx - b0);
      out[i] = clamp(0.72 * lin + 0.28 * rank, 0, 1);
    } else {
      out[i] = lin;
    }
  }
  return out;
}

/**
 * Compute exact Euclidean distance field from rasterized seed pixels (single group).
 */
function computeRadialField(w, h, seedEntries) {
  const n = w * h;
  const dist = new Float32Array(n);

  let pts = seedEntries;
  if (pts.length > 96) {
    const step = pts.length / 96;
    const reduced = [];
    for (let i = 0; i < 96; i++) {
      reduced.push(pts[Math.floor(i * step)]);
    }
    pts = reduced;
  }

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let best = Infinity;
      for (let i = 0; i < pts.length; i++) {
        const d = Math.hypot(x - pts[i].x, y - pts[i].y);
        if (d < best) best = d;
      }
      dist[row + x] = best;
    }
  }
  return dist;
}

/**
 * Sample average real RGB color near each seed point/stroke for the opening touch ripple.
 */
function extractSeedColors(seeds, srcRgba, srcW, srcH) {
  const colors = [];
  for (let s = 0; s < seeds.length; s++) {
    const seed = seeds[s];
    const pts =
      seed.type === 'stroke' && seed.points?.length
        ? seed.points
        : [{ nx: seed.nx, ny: seed.ny }];
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;
    const step = Math.max(1, Math.floor(pts.length / 12));
    for (let i = 0; i < pts.length; i += step) {
      const cx = clamp(Math.round(pts[i].nx * (srcW - 1)), 0, srcW - 1);
      const cy = clamp(Math.round(pts[i].ny * (srcH - 1)), 0, srcH - 1);
      for (let dy = -2; dy <= 2; dy += 2) {
        const py = clamp(cy + dy, 0, srcH - 1);
        for (let dx = -2; dx <= 2; dx += 2) {
          const px = clamp(cx + dx, 0, srcW - 1);
          const o = (py * srcW + px) * 4;
          rSum += srcRgba[o];
          gSum += srcRgba[o + 1];
          bSum += srcRgba[o + 2];
          count++;
        }
      }
    }
    const r = count > 0 ? Math.round(rSum / count) : 255;
    const g = count > 0 ? Math.round(gSum / count) : 200;
    const b = count > 0 ? Math.round(bSum / count) : 160;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const lift = lum < 95 ? 95 / Math.max(25, lum) : 1.08;
    colors.push([
      clamp(Math.round(r * lift), 70, 255),
      clamp(Math.round(g * lift), 70, 255),
      clamp(Math.round(b * lift), 70, 255),
    ]);
  }
  return colors;
}

/**
 * Compute the complete normalized arrival-time field T(x, y) in [0, 1] for Color Bloom,
 * plus exact per-seed ignition offsets (`seedOffsets`) for staggered multi-touch ripples.
 *
 * @param {Uint8ClampedArray|Uint8Array} srcRgba
 * @param {number} srcW
 * @param {number} srcH
 * @param {Array} seeds - [{ type:'point', nx, ny } | { type:'stroke', points:[{nx,ny}] }]
 * @param {object} opts
 * @returns {{ width: number, height: number, field: Float32Array, seedColors: Array<number[]>, seedOffsets: number[] } | null}
 */
export function computeBloomArrivalField(srcRgba, srcW, srcH, seeds, opts = {}) {
  if (!srcRgba || !srcW || !srcH || !seeds || seeds.length === 0) return null;

  const { width: w, height: h } = computeBloomGridDims(srcW, srcH);
  const seedEntries = rasterizeSeeds(seeds, w, h);
  if (seedEntries.length === 0) return null;

  const n = w * h;
  const spread = opts.spread || 'organic-object';
  const hugStrength = clamp(Number(opts.hugStrength ?? 60), 0, 100) / 100;
  const staggered = opts.timing === 'staggered' && seeds.length > 1;
  const flowData =
    opts.flowMap && opts.flowMap.hasEdits
      ? resampleByteMask(opts.flowMap.data, opts.flowMap.width, opts.flowMap.height, w, h)
      : null;
  const subjectMaskGrid =
    opts.keepSubject && opts.subjectAlpha && opts.subjectW && opts.subjectH
      ? resampleByteMask(opts.subjectAlpha, opts.subjectW, opts.subjectH, w, h)
      : null;

  // Support both new `targetAlpha` + `targetMode` and legacy `priorityAlpha` alias
  const rawTargetSrc = opts.targetAlpha || opts.priorityAlpha || null;
  const rawTargetW = opts.targetAlpha ? opts.targetW : opts.priorityW;
  const rawTargetH = opts.targetAlpha ? opts.targetH : opts.priorityH;
  const targetMode =
    opts.targetMode || (opts.priorityAlpha && !opts.targetAlpha ? 'priority' : 'only');
  const rawTargetGrid =
    rawTargetSrc && rawTargetW && rawTargetH
      ? resampleByteMask(rawTargetSrc, rawTargetW, rawTargetH, w, h)
      : null;

  const blockGrid =
    opts.blockAlpha && opts.blockW && opts.blockH
      ? resampleByteMask(opts.blockAlpha, opts.blockW, opts.blockH, w, h)
      : null;

  let hasBlock = false;
  let unblockedCount = n;
  if (blockGrid) {
    unblockedCount = 0;
    for (let i = 0; i < n; i++) {
      if (blockGrid[i] >= 128) hasBlock = true;
      else unblockedCount++;
    }
  }
  const activeBlockMask = hasBlock ? blockGrid : null;

  let hasTargetRaw = false;
  let effectiveTargetCount = 0;
  let effectiveTargetGrid = null;
  if (rawTargetGrid) {
    effectiveTargetGrid = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const tVal = rawTargetGrid[i];
      if (tVal >= 64) {
        hasTargetRaw = true;
        if (!activeBlockMask || activeBlockMask[i] < 128) {
          effectiveTargetGrid[i] = tVal;
          effectiveTargetCount++;
        }
      }
    }
    if (!hasTargetRaw) effectiveTargetGrid = null;
  }

  // Combined normalization exclusion mask: already-colored Subject + Blocked pixels
  let normExcludeMask = subjectMaskGrid;
  if (activeBlockMask) {
    normExcludeMask = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const sVal = subjectMaskGrid ? subjectMaskGrid[i] : 0;
      const bVal = activeBlockMask[i] >= 128 ? 255 : 0;
      normExcludeMask[i] = sVal > bVal ? sVal : bVal;
    }
  }

  // Edge case: every allowed pixel is blocked (or target is 100% blocked in 'only' mode)
  const nothingCanBloom =
    unblockedCount === 0 || (hasTargetRaw && targetMode === 'only' && effectiveTargetCount === 0);
  if (nothingCanBloom) {
    const emptyField = new Float32Array(n);
    emptyField.fill(2.0);
    return {
      width: w,
      height: h,
      field: emptyField,
      seedColors: extractSeedColors(seeds, srcRgba, srcW, srcH),
      seedOffsets: new Array(seeds.length).fill(0),
    };
  }

  const usesObject =
    spread === 'object' || spread === 'organic-object' || spread === 'radial-object';
  const usesOrganic = spread === 'organic' || spread === 'organic-object';

  const { rgb, edge } = usesObject
    ? downsampleRgbaAndEdges(srcRgba, srcW, srcH, w, h)
    : { rgb: null, edge: null };
  const noiseField = usesOrganic ? buildOrganicNoiseField(w, h) : null;

  // Run Dijkstra with smooth interior-following inside `targetRegion` plus automatic bridging
  // across background gaps when the origin lies outside the target or targets are disconnected.
  const runDijkstraWithTargetContinuity = (
    entries,
    rgbArg,
    edgeArg,
    hugArg,
    noiseArg,
    turbArg,
    seedRefsArg,
    targetRegion = null
  ) => {
    if (!targetRegion) {
      return runGeodesicDijkstra(
        w,
        h,
        rgbArg,
        edgeArg,
        entries,
        hugArg,
        flowData,
        null,
        noiseArg,
        turbArg,
        seedRefsArg,
        activeBlockMask,
        null,
        null
      );
    }

    const insideEntries = entries.filter(
      (e) => targetRegion[e.idx] >= 64 && (!activeBlockMask || activeBlockMask[e.idx] < 128)
    );
    let baseDist = null;
    let allTargetReached = false;

    if (insideEntries.length > 0) {
      baseDist = runGeodesicDijkstra(
        w,
        h,
        rgbArg,
        edgeArg,
        insideEntries,
        hugArg,
        flowData,
        targetRegion,
        noiseArg,
        turbArg,
        seedRefsArg,
        activeBlockMask,
        null,
        null
      );
      allTargetReached = true;
      for (let i = 0; i < n; i++) {
        if (targetRegion[i] >= 64 && !Number.isFinite(baseDist[i])) {
          allTargetReached = false;
          break;
        }
      }
      if (allTargetReached) return baseDist;
    }

    // Origin outside target OR multiple disconnected target objects -> bridge across unblocked space
    // while preferring to travel inside target bodies (`preferMask = targetRegion`).
    // Only apply seed-color affinity if at least one seed was actually inside the target region!
    const bridgeRefs = insideEntries.length > 0 ? seedRefsArg : null;
    return runGeodesicDijkstra(
      w,
      h,
      rgbArg,
      edgeArg,
      entries,
      hugArg,
      flowData,
      null,
      noiseArg,
      turbArg,
      bridgeRefs,
      activeBlockMask,
      targetRegion,
      baseDist
    );
  };

  // Build a single normalized arrival field [0..1] from a set of seed entries under `spread`
  const buildFieldForEntries = (
    entries,
    { targetRegion = null, includeMask = null, excludeMask = normExcludeMask } = {}
  ) => {
    const seedRefs = usesObject ? sampleSeedRefColors(entries, rgb, w, h) : null;

    if (spread === 'radial') {
      if (!flowData && !activeBlockMask) {
        return normalizeFieldRobust(computeRadialField(w, h, entries), excludeMask, false, includeMask);
      }
      const gRaw = runGeodesicDijkstra(
        w,
        h,
        null,
        null,
        entries,
        0,
        flowData,
        null,
        null,
        0,
        null,
        activeBlockMask,
        null,
        null
      );
      return normalizeFieldRobust(gRaw, excludeMask, false, includeMask);
    }

    if (spread === 'organic') {
      // Pure turbulent watercolor vein/tendril flood (ignores photo outlines!)
      const gRaw = runDijkstraWithTargetContinuity(
        entries,
        null,
        null,
        0,
        noiseField,
        1.55,
        null,
        targetRegion
      );
      const base = normalizeFieldRobust(gRaw, excludeMask, false, includeMask);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        out[i] = base[i] + 0.14 * noiseField[i];
      }
      return normalizeFieldRobust(out, excludeMask, false, includeMask);
    }

    if (spread === 'object') {
      const gRaw = runDijkstraWithTargetContinuity(
        entries,
        rgb,
        edge,
        hugStrength,
        null,
        0,
        seedRefs,
        targetRegion
      );
      return normalizeFieldRobust(gRaw, excludeMask, true, includeMask);
    }

    if (spread === 'organic-object') {
      const gRaw = runDijkstraWithTargetContinuity(
        entries,
        rgb,
        edge,
        hugStrength,
        noiseField,
        1.25,
        seedRefs,
        targetRegion
      );
      const base = normalizeFieldRobust(gRaw, excludeMask, true, includeMask);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        out[i] = base[i] + 0.12 * noiseField[i];
      }
      return normalizeFieldRobust(out, excludeMask, false, includeMask);
    }

    // 'radial-object': outward radial sweep bent and lingered by real object outlines
    const radNorm =
      !flowData && !activeBlockMask
        ? normalizeFieldRobust(computeRadialField(w, h, entries), excludeMask, false, includeMask)
        : normalizeFieldRobust(
            runGeodesicDijkstra(
              w,
              h,
              null,
              null,
              entries,
              0,
              flowData,
              null,
              null,
              0,
              null,
              activeBlockMask,
              null,
              null
            ),
            excludeMask,
            false,
            includeMask
          );
    const geoNorm = normalizeFieldRobust(
      runDijkstraWithTargetContinuity(entries, rgb, edge, hugStrength, null, 0, seedRefs, targetRegion),
      excludeMask,
      false,
      includeMask
    );
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      out[i] = 0.5 * radNorm[i] + 0.5 * geoNorm[i];
    }
    return normalizeFieldRobust(out, excludeMask, false, includeMask);
  };

  // Multi-seed builder that handles both Simultaneous and true non-swallowed Staggered ignition!
  const seedOffsets = new Array(seeds.length).fill(0);

  const buildMultiSeedField = (entries, fieldOpts = {}) => {
    if (!staggered) {
      return buildFieldForEntries(entries, fieldOpts);
    }

    // Group entries by seedIdx
    const groups = [];
    for (let s = 0; s < seeds.length; s++) {
      const grp = entries.filter((e) => e.seedIdx === s);
      if (grp.length > 0) groups.push({ seedIdx: s, entries: grp });
    }
    if (groups.length <= 1) {
      return buildFieldForEntries(entries, fieldOpts);
    }

    // Compute each seed's normalized field individually so staggered offsets scale accurately
    // regardless of hugStrength or texture density — and cap each seed's start time below
    // when earlier seeds would otherwise swallow it!
    const perSeedFields = groups.map((g) => buildFieldForEntries(g.entries, fieldOpts));
    const K = groups.length;
    const offsets = new Array(K).fill(0);

    for (let k = 1; k < K; k++) {
      const ideal = (k / (K - 1)) * 0.44;
      // Find earliest arrival time at seed k's pixels from any earlier seed 0..k-1
      let earliestIncoming = 1;
      for (const e of groups[k].entries) {
        for (let prev = 0; prev < k; prev++) {
          const arrivalFromPrev = offsets[prev] + (1 - offsets[prev]) * perSeedFields[prev][e.idx];
          if (arrivalFromPrev < earliestIncoming) earliestIncoming = arrivalFromPrev;
        }
      }
      // Guarantee seed k ignites strictly BEFORE earlier waves reach it, yet strictly after seed k-1
      const minStep = offsets[k - 1] + 0.04;
      const safeCap = Math.max(minStep, earliestIncoming * 0.72);
      offsets[k] = clamp(Math.min(ideal, safeCap), minStep, 0.58);
      seedOffsets[groups[k].seedIdx] = offsets[k];
    }

    const combined = new Float32Array(n);
    combined.fill(1);
    for (let k = 0; k < K; k++) {
      const off = offsets[k];
      const scale = 1 - off;
      const f = perSeedFields[k];
      for (let i = 0; i < n; i++) {
        const v = off + scale * f[i];
        if (v < combined[i]) combined[i] = v;
      }
    }
    return normalizeFieldRobust(
      combined,
      fieldOpts.excludeMask || normExcludeMask,
      false,
      fieldOpts.includeMask || null
    );
  };

  let finalField;
  const isPriorityMode = hasTargetRaw && targetMode === 'priority' && effectiveTargetCount > 0;
  const isTargetOnlyMode = hasTargetRaw && targetMode === 'only' && effectiveTargetCount > 0;

  if (isPriorityMode) {
    // Two-stage "Targets first, then spill to bg" propagation:
    // Stage 1 [0.00 .. 0.36]: fill selected target object(s) in order from touch seed(s).
    const stage1Norm = buildFieldForEntries(seedEntries, {
      targetRegion: spread === 'radial' ? null : effectiveTargetGrid,
      includeMask: effectiveTargetGrid,
      excludeMask: normExcludeMask,
    });

    // Stage 2 [0.36 .. 1.00]: spill outward from the entire target rim + outside unblocked seeds
    const stage2Seeds = [];
    const seenOuter = new Uint8Array(n);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const idx = row + x;
        if (effectiveTargetGrid[idx] < 64) continue;
        const isRim =
          (x > 0 && effectiveTargetGrid[idx - 1] < 64) ||
          (x < w - 1 && effectiveTargetGrid[idx + 1] < 64) ||
          (y > 0 && effectiveTargetGrid[idx - w] < 64) ||
          (y < h - 1 && effectiveTargetGrid[idx + w] < 64);
        if (isRim) {
          seenOuter[idx] = 1;
          stage2Seeds.push({ idx, x, y, seedIdx: 0 });
        }
      }
    }
    for (const e of seedEntries) {
      if (
        effectiveTargetGrid[e.idx] < 64 &&
        (!activeBlockMask || activeBlockMask[e.idx] < 128) &&
        !seenOuter[e.idx]
      ) {
        seenOuter[e.idx] = 1;
        stage2Seeds.push(e);
      }
    }

    // Exclude target pixels from Stage 2 normalization so outside bg spans the full [0.36 .. 1.00]
    const stage2Exclude = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const baseEx = normExcludeMask ? normExcludeMask[i] : 0;
      const tEx = effectiveTargetGrid[i] >= 64 ? 255 : 0;
      stage2Exclude[i] = baseEx > tEx ? baseEx : tEx;
    }

    const stage2Norm = buildFieldForEntries(
      stage2Seeds.length > 0 ? stage2Seeds : seedEntries,
      { targetRegion: null, includeMask: null, excludeMask: stage2Exclude }
    );

    const splitT = 0.36;
    finalField = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (effectiveTargetGrid[i] >= 64) {
        finalField[i] = stage1Norm[i] * splitT;
      } else {
        finalField[i] = splitT + stage2Norm[i] * (1 - splitT);
      }
    }
  } else if (isTargetOnlyMode) {
    // "Only selected targets (keep outside ASCII)": wave propagates naturally from origin(s)
    // and normalizes strictly over the selected target pixels (zero dead wait time!).
    finalField = buildMultiSeedField(seedEntries, {
      targetRegion: spread === 'radial' ? null : effectiveTargetGrid,
      includeMask: effectiveTargetGrid,
      excludeMask: normExcludeMask,
    });
  } else {
    finalField = buildMultiSeedField(seedEntries, {
      targetRegion: null,
      includeMask: null,
      excludeMask: normExcludeMask,
    });
  }

  // Smoothly extrapolate nearest unblocked arrival values 1 cell into blocked edges
  // so bilinear sampling right outside a blocked object never picks up a stale/1.0 moat.
  // (Blocked pixels themselves are strictly masked to `beforeBuf` at full resolution in compositing!)
  if (activeBlockMask) {
    const patch = new Float32Array(finalField);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const idx = row + x;
        if (activeBlockMask[idx] < 128) continue;
        let sum = 0;
        let cnt = 0;
        for (let k = 0; k < 8; k++) {
          const nx = x + DX8[k];
          const ny = y + DY8[k];
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const ni = ny * w + nx;
          if (activeBlockMask[ni] < 128 && Number.isFinite(finalField[ni])) {
            sum += finalField[ni];
            cnt++;
          }
        }
        if (cnt > 0) patch[idx] = sum / cnt;
      }
    }
    finalField = patch;
  }

  // Ensure exact seed pixels ignite cleanly, and record exact post-normalization arrival T per seed
  // so staggered ripples synchronize accurately even after priority split or percentile scaling.
  const actualSeedOffsets = new Array(seeds.length).fill(Infinity);
  for (let i = 0; i < seedEntries.length; i++) {
    const e = seedEntries[i];
    const inBlocked = activeBlockMask && activeBlockMask[e.idx] >= 128;
    if (!isPriorityMode && !inBlocked) {
      const off = seedOffsets[e.seedIdx] || 0;
      if (off < finalField[e.idx]) {
        finalField[e.idx] = off;
      }
    }
    const val = inBlocked ? seedOffsets[e.seedIdx] || 0 : finalField[e.idx];
    if (val < actualSeedOffsets[e.seedIdx]) {
      actualSeedOffsets[e.seedIdx] = val;
    }
  }
  for (let s = 0; s < actualSeedOffsets.length; s++) {
    if (!Number.isFinite(actualSeedOffsets[s])) actualSeedOffsets[s] = 0;
  }

  return {
    width: w,
    height: h,
    field: finalField,
    seedColors: extractSeedColors(seeds, srcRgba, srcW, srcH),
    seedOffsets: actualSeedOffsets,
  };
}

/**
 * Pure pixel compositor for a single Color Bloom frame.
 * Takes pre-baked RGBA layers (`beforeBuf`, `afterBuf`, optional `sparkBuf`, optional `photoBuf` & `subjectAlpha`)
 * and writes the animated result into `outBuf` (Uint8ClampedArray of length outW * outH * 4).
 */
export function compositeBloomBuffers(
  outBuf,
  outW,
  outH,
  arrival,
  phase,
  layers,
  opts = {}
) {
  const {
    beforeBuf,
    afterBuf,
    sparkBuf = null,
    photoBuf = null,
    subjectAlpha = null,
    bloomAllowAlpha = null,
    bloomBlockAlpha = null,
  } = layers;
  const edgeStyle = opts.edgeStyle || 'spark';
  const edgeWidth = clamp(Number(opts.edgeWidth ?? 0.1), 0.02, 0.28);
  const revealMode = opts.revealMode || 'ascii-to-photo';
  const maskMode = opts.maskMode || 'keep-subject';
  const transparentBg = Boolean(opts.transparentBg);
  const keepSubject = Boolean(opts.keepSubject && photoBuf && subjectAlpha);

  const applySubjectOverlay = (idx, o, r, g, b, alphaOut) => {
    if (!keepSubject) return [r, g, b, alphaOut];
    // Block ("stay ASCII") strictly overrides Keep subject in color so red-blocked regions
    // are guaranteed to remain in the un-bloomed before state.
    const blk = bloomBlockAlpha ? bloomBlockAlpha[idx] : 0;
    if (blk >= 255) return [r, g, b, alphaOut];
    const blkKeep = blk > 0 ? 1 - blk / 255 : 1;
    const sa = subjectAlpha[idx];
    if (maskMode === 'ascii-only') {
      const outside = (1 - sa / 255) * blkKeep;
      if (outside <= 0) return [r, g, b, alphaOut];
      const inside = 1 - outside;
      const pA = photoBuf[o + 3];
      return [
        r * inside + photoBuf[o] * outside,
        g * inside + photoBuf[o + 1] * outside,
        b * inside + photoBuf[o + 2] * outside,
        transparentBg ? Math.max(alphaOut, pA * outside) : 255,
      ];
    }
    if (sa <= 0) return [r, g, b, alphaOut];
    const a = (sa / 255) * blkKeep;
    const ia = 1 - a;
    const pA = photoBuf[o + 3];
    return [
      r * ia + photoBuf[o] * a,
      g * ia + photoBuf[o + 1] * a,
      b * ia + photoBuf[o + 2] * a,
      transparentBg ? alphaOut * ia + pA * a : 255,
    ];
  };

  if (!arrival || !arrival.field) {
    const total = outW * outH;
    for (let i = 0; i < total; i++) {
      const o = i * 4;
      const baseA = transparentBg ? beforeBuf[o + 3] : 255;
      const [r, g, b, aOut] = applySubjectOverlay(i, o, beforeBuf[o], beforeBuf[o + 1], beforeBuf[o + 2], baseA);
      outBuf[o] = r;
      outBuf[o + 1] = g;
      outBuf[o + 2] = b;
      outBuf[o + 3] = aOut;
    }
    return;
  }

  const gw = arrival.width;
  const gh = arrival.height;
  const field = arrival.field;
  const progress = phase.progress;

  // Map progress 0..1 across [-margin .. 1+margin] so 0 = 0% revealed, 1 = 100% revealed
  const margin = edgeStyle === 'ink' ? edgeWidth * 0.7 : edgeWidth * 1.45;
  const front = -margin + progress * (1 + 2 * margin);
  const invW = edgeWidth > 1e-4 ? 1 / edgeWidth : 50;
  const hasSparkLayer = Boolean(sparkBuf && revealMode === 'ascii-to-photo');

  const sxRatio = (gw - 1) / Math.max(1, outW - 1);
  const syRatio = (gh - 1) / Math.max(1, outH - 1);

  for (let y = 0; y < outH; y++) {
    const gyF = y * syRatio;
    const gy0 = Math.floor(gyF);
    const gy1 = gy0 + 1 < gh ? gy0 + 1 : gy0;
    const fy = gyF - gy0;
    const row0 = gy0 * gw;
    const row1 = gy1 * gw;
    const outRow = y * outW;

    for (let x = 0; x < outW; x++) {
      const gxF = x * sxRatio;
      const gx0 = Math.floor(gxF);
      const gx1 = gx0 + 1 < gw ? gx0 + 1 : gx0;
      const fx = gxF - gx0;

      const t00 = field[row0 + gx0];
      const t10 = field[row0 + gx1];
      const t01 = field[row1 + gx0];
      const t11 = field[row1 + gx1];
      const T = (t00 + (t10 - t00) * fx) * (1 - fy) + (t01 + (t11 - t01) * fx) * fy;

      const idx = outRow + x;
      const o = idx * 4;
      const allow = bloomAllowAlpha ? bloomAllowAlpha[idx] : 255;

      const br = beforeBuf[o];
      const bg = beforeBuf[o + 1];
      const bb = beforeBuf[o + 2];
      const ba = transparentBg ? beforeBuf[o + 3] : 255;

      if (allow === 0) {
        let r = br;
        let g = bg;
        let b = bb;
        let aOut = ba;
        if (keepSubject) {
          [r, g, b, aOut] = applySubjectOverlay(idx, o, r, g, b, aOut);
        }
        outBuf[o] = r;
        outBuf[o + 1] = g;
        outBuf[o + 2] = b;
        outBuf[o + 3] = transparentBg ? clamp(Math.round(aOut), 0, 255) : 255;
        continue;
      }

      const d = front - T;
      const ar = afterBuf[o];
      const ag = afterBuf[o + 1];
      const ab = afterBuf[o + 2];
      const aa = transparentBg ? afterBuf[o + 3] : 255;

      let r;
      let g;
      let b;
      let aOut = 255;

      if (edgeStyle === 'soft') {
        // Silky pure feathered watercolor dissolve — zero glow, zero rim
        const a = smoothstep(-edgeWidth * 1.1, edgeWidth * 1.1, d);
        const ia = 1 - a;
        r = br * ia + ar * a;
        g = bg * ia + ag * a;
        b = bb * ia + ab * a;
        if (transparentBg) aOut = ba * ia + aa * a;
      } else if (edgeStyle === 'ink') {
        // Razor-sharp organic cutout + visible wet-ink pooling rim + outer capillary paper sheen
        const a = smoothstep(-edgeWidth * 0.1, edgeWidth * 0.1, d);
        const ia = 1 - a;
        r = br * ia + ar * a;
        g = bg * ia + ag * a;
        b = bb * ia + ab * a;
        if (transparentBg) aOut = ba * ia + aa * a;

        // Inner wet-pigment meniscus (d in [0 .. +0.65*w]): deepened saturated ink border
        if (d > -edgeWidth * 0.08 && d < edgeWidth * 0.72) {
          const zIn = (d - edgeWidth * 0.16) * invW * 3.2;
          const pool = Math.exp(-zIn * zIn);
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (lum > 38) {
            // Bright photo/glyph: darken & deepen chroma like pooling watercolor pigment
            const sr = lum + (r - lum) * (1 + 0.78 * pool);
            const sg = lum + (g - lum) * (1 + 0.78 * pool);
            const sb = lum + (b - lum) * (1 + 0.78 * pool);
            const dark = 1 - 0.54 * pool;
            r = clamp(sr * dark, 0, 255);
            g = clamp(sg * dark, 0, 255);
            b = clamp(sb * dark, 0, 255);
          } else {
            // Dark ASCII background: crisp ink rim line tinted by incoming hue
            const rimLift = 0.56 * pool;
            r = Math.min(255, r + (ar * 0.72 + 54) * rimLift);
            g = Math.min(255, g + (ag * 0.72 + 54) * rimLift);
            b = Math.min(255, b + (ab * 0.72 + 54) * rimLift);
          }
        } else if (d <= -edgeWidth * 0.08 && d > -edgeWidth * 0.45) {
          // Outer capillary bleed whisper right ahead of the wet ink edge
          const zOut = (d + edgeWidth * 0.16) * invW * 5.0;
          const sheen = Math.exp(-zOut * zOut) * 0.22;
          r = Math.min(255, r + (ar * 0.5 + 36) * sheen);
          g = Math.min(255, g + (ag * 0.5 + 36) * sheen);
          b = Math.min(255, b + (ab * 0.5 + 36) * sheen);
        }
      } else if (edgeStyle === 'spark') {
        // Two-stage RGB-ASCII spark frontier WITHOUT dark-background halo!
        // Stage 1 (leading band): monochrome ASCII strokes ignite into vivid boosted RGB ASCII
        // Stage 2 (trailing band): melts smoothly into full-color real photo
        const a = smoothstep(-edgeWidth * 0.18, edgeWidth * 0.92, d);
        const ia = 1 - a;
        r = br * ia + ar * a;
        g = bg * ia + ag * a;
        b = bb * ia + ab * a;
        if (transparentBg) aOut = ba * ia + aa * a;

        const z = (d + edgeWidth * 0.35) * invW * 1.45;
        if (z > -2.5 && z < 2.5) {
          const bell = Math.exp(-z * z);
          if (hasSparkLayer) {
            const sr0 = sparkBuf[o];
            const sg0 = sparkBuf[o + 1];
            const sb0 = sparkBuf[o + 2];
            const glyphPeak = Math.max(sr0, sg0, sb0) / 255;
            if (glyphPeak > 0.06) {
              // Boost glyph chroma & brightness and lighten-blend ONLY the glyph strokes (never darken empty bg!)
              const sLum = 0.299 * sr0 + 0.587 * sg0 + 0.114 * sb0;
              const sr = clamp((sLum + (sr0 - sLum) * 1.65) * 1.38 + 18, 0, 255);
              const sg = clamp((sLum + (sg0 - sLum) * 1.65) * 1.38 + 18, 0, 255);
              const sb = clamp((sLum + (sb0 - sLum) * 1.65) * 1.38 + 18, 0, 255);
              const k = bell * Math.min(1, glyphPeak * 1.45);
              // Screen-lighten onto base so characters blaze in vivid RGB color over dark ASCII
              r = Math.max(r, r * (1 - k) + sr * k);
              g = Math.max(g, g * (1 - k) + sg * k);
              b = Math.max(b, b * (1 - k) + sb * k);
            }
          } else {
            // Vivid chromatic spark band for ASCII-to-RGB-ASCII and B&W-to-Photo
            const aLum = 0.299 * ar + 0.587 * ag + 0.114 * ab;
            const satR = clamp(aLum + (ar - aLum) * 1.75, 0, 255);
            const satG = clamp(aLum + (ag - aLum) * 1.75, 0, 255);
            const satB = clamp(aLum + (ab - aLum) * 1.75, 0, 255);
            const k = bell * 0.78;
            r = Math.min(255, r * (1 - k) + (satR * 1.28 + 26) * k);
            g = Math.min(255, g * (1 - k) + (satG * 1.28 + 26) * k);
            b = Math.min(255, b * (1 - k) + (satB * 1.28 + 26) * k);
          }
        }
      } else {
        // 'glow' — luminous screen-blended chromatic energy wave front + bright filament crest
        const a = smoothstep(-edgeWidth * 0.55, edgeWidth * 0.95, d);
        const ia = 1 - a;
        r = br * ia + ar * a;
        g = bg * ia + ag * a;
        b = bb * ia + ab * a;
        if (transparentBg) aOut = ba * ia + aa * a;

        const z = d * invW * 1.3;
        if (z > -2.6 && z < 2.6) {
          const bell = Math.exp(-z * z);
          const core = Math.exp(-(z * z) * 5.8);
          const aLum = 0.299 * ar + 0.587 * ag + 0.114 * ab;
          // Rich saturated hue-matched glow color (lifted so dark photos still glow vividly!)
          const gr = clamp(aLum + (ar - aLum) * 1.65 + 58, 58, 255);
          const gg = clamp(aLum + (ag - aLum) * 1.65 + 58, 58, 255);
          const gb = clamp(aLum + (ab - aLum) * 1.65 + 58, 58, 255);
          const gA = bell * 0.58;
          // Screen blend: out = 255 - (255 - base) * (255 - glow) / 255
          r = r + ((255 - r) * (gr * gA)) / 255;
          g = g + ((255 - g) * (gg * gA)) / 255;
          b = b + ((255 - b) * (gb * gA)) / 255;
          // Luminous crest filament
          r = Math.min(255, r + 72 * core);
          g = Math.min(255, g + 72 * core);
          b = Math.min(255, b + 72 * core);
        }
      }

      if (allow < 255) {
        const m = allow / 255;
        const im = 1 - m;
        r = br * im + r * m;
        g = bg * im + g * m;
        b = bb * im + b * m;
        if (transparentBg) aOut = ba * im + aOut * m;
      }

      if (keepSubject) {
        [r, g, b, aOut] = applySubjectOverlay(idx, o, r, g, b, aOut);
      }

      outBuf[o] = r;
      outBuf[o + 1] = g;
      outBuf[o + 2] = b;
      outBuf[o + 3] = transparentBg ? clamp(Math.round(aOut), 0, 255) : 255;
    }
  }
}

/**
 * Draw the touch-point ignition ripple / glow directly onto a 2D canvas context.
 * Supports both Simultaneous (all seeds pulse at frame 0) and Staggered (each seed
 * pulses right as its own staggered wave ignites!).
 */
export function drawBloomIgnitionRipple(
  ctx,
  outW,
  outH,
  seeds,
  seedColors,
  phase,
  seedOffsets = null,
  staggered = false
) {
  if (!seeds || seeds.length === 0 || !phase) return;
  const minDim = Math.min(outW, outH);
  const spec = phase.spec;
  const rippleDur = Math.max(0.45, (spec?.startPause ?? 0.4) + 0.4);
  const tSec = phase.tSec ?? 0;

  ctx.save();
  ctx.globalCompositeOperation = 'screen';

  const margin =
    (phase.edgeStyle || 'spark') === 'ink'
      ? (phase.edgeWidth ?? 0.1) * 0.7
      : (phase.edgeWidth ?? 0.1) * 1.45;
  const easing = phase.easing || 'smooth';

  for (let s = 0; s < seeds.length; s++) {
    let localT;
    const seedT = seedOffsets ? seedOffsets[s] || 0 : 0;
    if (staggered && seedT > 0.005 && spec) {
      // Exact wave ignition time accounting for margin and active bloomEasing
      const targetProgress = clamp((seedT + margin * 0.65) / (1 + 2 * margin), 0, 1);
      const rawU = invertBloomEasing(targetProgress, easing);
      const igniteSec = spec.startPause + rawU * spec.duration;
      localT = (tSec - (igniteSec - 0.14)) / 0.56;
    } else {
      localT = phase.rippleT >= 0 ? phase.rippleT : tSec / rippleDur;
    }
    if (localT < 0 || localT >= 1) continue;

    const ease = 1 - Math.pow(1 - localT, 2.4);
    const fade = Math.sin(Math.min(1, localT) * Math.PI);
    const alpha = fade * 0.85;
    if (alpha < 0.01) continue;

    const seed = seeds[s];
    const [cr, cg, cb] = (seedColors && seedColors[s]) || [255, 220, 190];
    const pts =
      seed.type === 'stroke' && seed.points?.length
        ? seed.points
        : [{ nx: seed.nx, ny: seed.ny }];

    const anchors = [];
    if (pts.length <= 6) {
      anchors.push(...pts);
    } else {
      for (let i = 0; i < 6; i++) {
        anchors.push(pts[Math.floor((i * (pts.length - 1)) / 5)]);
      }
    }

    const glowR = minDim * (0.018 + 0.068 * ease);
    const ringR = minDim * (0.008 + 0.095 * ease);

    for (const p of anchors) {
      const px = p.nx * outW;
      const py = p.ny * outH;

      const grad = ctx.createRadialGradient(px, py, 0, px, py, glowR);
      grad.addColorStop(0, `rgba(255, 255, 255, ${(alpha * 0.65).toFixed(3)})`);
      grad.addColorStop(0.32, `rgba(${cr}, ${cg}, ${cb}, ${(alpha * 0.58).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(px, py, glowR, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(px, py, ringR, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${cr}, ${cg}, ${cb}, ${(alpha * 0.72).toFixed(3)})`;
      ctx.lineWidth = Math.max(1.2, minDim * 0.003 * (1 - localT * 0.55));
      ctx.stroke();
    }
  }

  ctx.restore();
}

/**
 * Render a grayscale (B&W) copy of `srcCanvas` onto a target 2D context.
 */
export function renderGrayscalePhotoLayer(ctx, outW, outH, srcCanvas) {
  ctx.clearRect(0, 0, outW, outH);
  ctx.drawImage(srcCanvas, 0, 0, outW, outH);
  const img = ctx.getImageData(0, 0, outW, outH);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const l = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    d[i] = l;
    d[i + 1] = l;
    d[i + 2] = l;
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * Draw the manual topography flow map overlay on the live preview canvas (never in exports).
 */
export function drawFlowMapOverlay(ctx, outW, outH, flowMap, scratchCanvas) {
  if (!flowMap || !flowMap.hasEdits) return;
  const w = flowMap.width;
  const h = flowMap.height;
  if (scratchCanvas.width !== w || scratchCanvas.height !== h) {
    scratchCanvas.width = w;
    scratchCanvas.height = h;
  }
  const sCtx = scratchCanvas.getContext('2d');
  const img = sCtx.createImageData(w, h);
  const d = img.data;
  const f = flowMap.data;
  for (let i = 0; i < f.length; i++) {
    const v = f[i];
    const diff = v - 128;
    const o = i * 4;
    if (diff > 4) {
      const a = Math.min(180, Math.round((diff / 127) * 180));
      d[o] = 88;
      d[o + 1] = 230;
      d[o + 2] = 210;
      d[o + 3] = a;
    } else if (diff < -4) {
      const a = Math.min(195, Math.round((-diff / 128) * 195));
      d[o] = 240;
      d[o + 1] = 115;
      d[o + 2] = 70;
      d[o + 3] = a;
    } else {
      d[o + 3] = 0;
    }
  }
  sCtx.putImageData(img, 0, 0);
  ctx.save();
  ctx.drawImage(scratchCanvas, 0, 0, outW, outH);
  ctx.restore();
}

/**
 * Draw color-coded Bloom Target (emerald green) & Block (coral red) guide overlays on preview canvas.
 * Block takes visual precedence over Target so overlapping edits stay razor-clear with zero brown mud.
 */
export function drawBloomRegionOverlay(ctx, outW, outH, targetMask, blockMask, scratchCanvas) {
  const hasT = Boolean(targetMask && targetMask.hasStroke);
  const hasB = Boolean(blockMask && blockMask.hasStroke);
  if (!hasT && !hasB) return;

  const tAlpha = hasT ? targetMask.getAlphaBuffer() : null;
  const bAlpha = hasB ? blockMask.getAlphaBuffer() : null;
  const w = hasT ? targetMask.width : blockMask.width;
  const h = hasT ? targetMask.height : blockMask.height;
  if (!w || !h) return;

  const bAligned =
    bAlpha && (blockMask.width === w && blockMask.height === h)
      ? bAlpha
      : bAlpha
        ? resampleByteMask(bAlpha, blockMask.width, blockMask.height, w, h)
        : null;

  if (scratchCanvas.width !== w || scratchCanvas.height !== h) {
    scratchCanvas.width = w;
    scratchCanvas.height = h;
  }
  const sCtx = scratchCanvas.getContext('2d');
  const img = sCtx.createImageData(w, h);
  const d = img.data;
  const n = w * h;

  for (let i = 0; i < n; i++) {
    const ba = bAligned ? bAligned[i] : 0;
    const ta = tAlpha ? tAlpha[i] : 0;
    const o = i * 4;
    if (ba > 12) {
      d[o] = 255;
      d[o + 1] = 88;
      d[o + 2] = 112;
      d[o + 3] = Math.round((ba / 255) * 118);
    } else if (ta > 12) {
      d[o] = 110;
      d[o + 1] = 231;
      d[o + 2] = 183;
      d[o + 3] = Math.round((ta / 255) * 102);
    } else {
      d[o + 3] = 0;
    }
  }
  sCtx.putImageData(img, 0, 0);
  ctx.save();
  ctx.drawImage(scratchCanvas, 0, 0, outW, outH);
  ctx.restore();
}

/**
 * Desaturate an RGBA buffer in-place toward its luminance by `keepSat` (0..1).
 * Used when `colorMode === 'rgb'` in Color Bloom so Full RGB gives a muted low-chroma ASCII
 * starting look distinct from pure B&W Grayscale and Mono tint!
 */
function desaturateRgba(buf, keepSat = 0.35) {
  for (let i = 0; i < buf.length; i += 4) {
    const r = buf[i];
    const g = buf[i + 1];
    const b = buf[i + 2];
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    buf[i] = Math.round(l + (r - l) * keepSat);
    buf[i + 1] = Math.round(l + (g - l) * keepSat);
    buf[i + 2] = Math.round(l + (b - l) * keepSat);
  }
}

/**
 * Pre-bake the RGBA pixel layers needed by Color Bloom at a target pixel resolution (outW x outH).
 * Respects `state.maskEnabled` and all 4 `state.maskMode` values (`keep-subject`, `keep-only`,
 * `remove`, `ascii-only`) as well as all 3 `state.colorMode` values (`gray`, `tint`, `rgb`).
 */
export function bakeBloomLayers(
  outW,
  outH,
  frameRgba,
  srcW,
  srcH,
  srcCanvas,
  state,
  opts = {}
) {
  const scratch = document.createElement('canvas');
  scratch.width = outW;
  scratch.height = outH;
  const sCtx = scratch.getContext('2d', { willReadFrequently: true });

  const mask = opts.mask || null;
  const useMask = Boolean(state.maskEnabled && mask && mask.hasStroke && mask.canvas);
  const maskMode = state.maskMode || 'keep-subject';
  const isCutoutMode = useMask && (maskMode === 'keep-only' || maskMode === 'remove');
  const transparentBg = Boolean(opts.transparentBg);
  const bgColor = resolveBgColor(state);

  // Extract resampled mask alpha once when mask is active
  const extractMaskAlpha = (m) => {
    sCtx.clearRect(0, 0, outW, outH);
    sCtx.drawImage(m.canvas, 0, 0, outW, outH);
    const mData = sCtx.getImageData(0, 0, outW, outH).data;
    const alpha = new Uint8Array(outW * outH);
    for (let i = 0; i < alpha.length; i++) {
      alpha[i] = mData[i * 4 + 3];
    }
    return alpha;
  };

  let subjectAlpha = null;
  if (useMask) {
    subjectAlpha = extractMaskAlpha(mask);
  }

  // Extract Bloom Target (only-targets mode) & Block (stay-ASCII) masks at full output resolution
  const targetMask = opts.targetMask || null;
  const blockMask = opts.blockMask || null;
  const useOnlyTarget = Boolean(
    targetMask && targetMask.hasStroke && targetMask.canvas && (state.bloomTargetMode || 'only') === 'only'
  );
  const useBlock = Boolean(blockMask && blockMask.hasStroke && blockMask.canvas);

  let bloomAllowAlpha = null;
  let bloomBlockAlpha = null;
  if (useOnlyTarget || useBlock) {
    const tAlpha = useOnlyTarget ? extractMaskAlpha(targetMask) : null;
    const bAlpha = useBlock ? extractMaskAlpha(blockMask) : null;
    bloomBlockAlpha = bAlpha;
    bloomAllowAlpha = new Uint8Array(outW * outH);
    for (let i = 0; i < bloomAllowAlpha.length; i++) {
      const t = tAlpha ? tAlpha[i] : 255;
      const b = bAlpha ? bAlpha[i] : 0;
      bloomAllowAlpha[i] = b === 0 ? t : b === 255 ? 0 : Math.round((t * (255 - b)) / 255);
    }
  }

  // 1. Full-color real photo buffer (masked cleanly if keep-only or remove!)
  if (transparentBg && isCutoutMode) {
    sCtx.clearRect(0, 0, outW, outH);
  } else {
    sCtx.fillStyle = bgColor;
    sCtx.fillRect(0, 0, outW, outH);
  }
  if (isCutoutMode) {
    const cut = document.createElement('canvas');
    cut.width = outW;
    cut.height = outH;
    const cCtx = cut.getContext('2d');
    cCtx.drawImage(srcCanvas, 0, 0, outW, outH);
    cCtx.globalCompositeOperation = maskMode === 'remove' ? 'destination-out' : 'destination-in';
    cCtx.drawImage(mask.canvas, 0, 0, outW, outH);
    sCtx.drawImage(cut, 0, 0);
  } else {
    sCtx.drawImage(srcCanvas, 0, 0, outW, outH);
  }
  const photoBuf = new Uint8ClampedArray(sCtx.getImageData(0, 0, outW, outH).data);

  // Prepare masked source RGBA for ASCII conversion when keep-only or remove is active
  let asciiSourceRgba = frameRgba;
  if (isCutoutMode) {
    const alphaBuf = mask.getAlphaBuffer();
    if (alphaBuf) {
      asciiSourceRgba = applyCutoutMaskToRgba(
        frameRgba,
        srcW,
        srcH,
        alphaBuf,
        mask.width,
        mask.height,
        maskMode
      );
    }
  }

  const revealMode = state.bloomRevealMode || 'ascii-to-photo';
  const gridOpts = {
    cellAspect: opts.cellAspect,
    autoBounds: opts.autoBounds,
  };

  // 2. "Before" buffer
  let beforeBuf;
  if (revealMode === 'bw-to-photo') {
    beforeBuf = new Uint8ClampedArray(photoBuf.length);
    for (let i = 0; i < photoBuf.length; i += 4) {
      const l = Math.round(0.299 * photoBuf[i] + 0.587 * photoBuf[i + 1] + 0.114 * photoBuf[i + 2]);
      beforeBuf[i] = l;
      beforeBuf[i + 1] = l;
      beforeBuf[i + 2] = l;
      beforeBuf[i + 3] = transparentBg ? photoBuf[i + 3] : 255;
    }
  } else {
    const beforeGrid =
      opts.beforeGrid || convertFrameToAscii(asciiSourceRgba, srcW, srcH, state, gridOpts);
    paintAsciiLayer(sCtx, outW, outH, beforeGrid, transparentBg, bgColor);
    beforeBuf = new Uint8ClampedArray(sCtx.getImageData(0, 0, outW, outH).data);
    // If user selected Full RGB color mode, mute the "before" ASCII to subtle 32% vintage color
    // so it stays visibly distinct from pure Grayscale AND still blooms dramatically into 100% color!
    if (state.colorMode === 'rgb') {
      desaturateRgba(beforeBuf, 0.32);
    }
  }

  // 3. "After" & optional "Spark" (full-saturation RGB ASCII) buffers
  let rgbAsciiBuf = null;
  const needsRgbAscii =
    revealMode === 'ascii-to-rgb-ascii' ||
    (revealMode === 'ascii-to-photo' && state.bloomEdgeStyle === 'spark');

  if (needsRgbAscii) {
    const rgbState = { ...state, colorMode: 'rgb' };
    const rgbGrid = convertFrameToAscii(asciiSourceRgba, srcW, srcH, rgbState, gridOpts);
    paintAsciiLayer(sCtx, outW, outH, rgbGrid, transparentBg, resolveBgColor(rgbState));
    rgbAsciiBuf = new Uint8ClampedArray(sCtx.getImageData(0, 0, outW, outH).data);
  }

  const afterBuf = revealMode === 'ascii-to-rgb-ascii' ? rgbAsciiBuf : photoBuf;
  const sparkBuf = revealMode === 'ascii-to-photo' ? rgbAsciiBuf : null;

  // Subject alpha overlay only applies to 'keep-subject' (when Keep subject in color is checked)
  // or 'ascii-only' (unmasked photo stays real while bloom runs inside the mask).
  const overlaySubjectAlpha =
    useMask &&
    ((maskMode === 'keep-subject' && state.bloomKeepSubject) || maskMode === 'ascii-only')
      ? subjectAlpha
      : null;

  return {
    width: outW,
    height: outH,
    beforeBuf,
    afterBuf,
    sparkBuf,
    photoBuf,
    subjectAlpha: overlaySubjectAlpha,
    bloomAllowAlpha,
    bloomBlockAlpha,
    maskMode,
    transparentBg,
  };
}

/**
 * Composite a Color Bloom frame onto target `ctx` covering (0, 0, drawW, drawH).
 * Uses `scratchCanvas` so `dpr` transforms on `ctx` are honored cleanly.
 */
export function drawBloomFrameToCanvas(
  ctx,
  drawW,
  drawH,
  layers,
  arrival,
  phase,
  state,
  seeds,
  scratchCanvas
) {
  const pw = layers.width;
  const ph = layers.height;
  if (scratchCanvas.width !== pw || scratchCanvas.height !== ph) {
    scratchCanvas.width = pw;
    scratchCanvas.height = ph;
  }
  const sCtx = scratchCanvas.getContext('2d');
  const imgData = sCtx.createImageData(pw, ph);

  compositeBloomBuffers(imgData.data, pw, ph, arrival, phase, layers, {
    edgeStyle: state.bloomEdgeStyle,
    edgeWidth: state.bloomEdgeWidth,
    revealMode: state.bloomRevealMode,
    keepSubject: Boolean(layers.subjectAlpha),
    maskMode: layers.maskMode || state.maskMode,
    transparentBg: Boolean(layers.transparentBg),
  });

  sCtx.putImageData(imgData, 0, 0);
  if (layers.transparentBg) {
    ctx.clearRect(0, 0, drawW, drawH);
  }
  ctx.drawImage(scratchCanvas, 0, 0, drawW, drawH);

  if (state.bloomTouchRipple && seeds && seeds.length > 0) {
    drawBloomIgnitionRipple(
      ctx,
      drawW,
      drawH,
      seeds,
      arrival?.seedColors || null,
      phase,
      arrival?.seedOffsets || null,
      state.bloomTiming === 'staggered'
    );
  }
}
