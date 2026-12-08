/**
 * Pure Client-Side Matte Refinement & Multi-Model Fusion Pipeline:
 * - Fast Guided Image Filter (He, Sun & Tang) to snap mask edges onto photographic contours
 * - Dual-Model Consensus Fusion (`RMBG-1.4` × `ORMBG`) to suppress single-model background bleed
 * - Hybrid Semantic × Fine-Matte Fusion
 * - Real-time non-destructive Cutoff / Tighten, Morphological Edge Shift (erode/dilate), and Feather
 */

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Extract normalized [0..1] luminance guide array at (maskW x maskH) from source RGBA.
 */
export function buildGuideLuma(rgba, srcW, srcH, maskW, maskH) {
  const out = new Float32Array(maskW * maskH);
  const scaleX = srcW / maskW;
  const scaleY = srcH / maskH;
  for (let y = 0; y < maskH; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y + 0.5) * scaleY));
    const row = y * maskW;
    for (let x = 0; x < maskW; x++) {
      const sx = Math.min(srcW - 1, Math.floor((x + 0.5) * scaleX));
      const o = (sy * srcW + sx) * 4;
      out[row + x] = (0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2]) / 255;
    }
  }
  return out;
}

/**
 * O(N) separable 2D box mean filter on a Float32Array using sliding window sums.
 */
function boxMeanFloat(src, w, h, radius) {
  const r = Math.max(0, Math.round(radius));
  if (r === 0) return new Float32Array(src);

  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    let count = 0;
    const initEnd = Math.min(w - 1, r);
    for (let x = 0; x <= initEnd; x++) {
      sum += src[row + x];
      count++;
    }
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / count;
      const addX = x + r + 1;
      const remX = x - r;
      if (addX < w) {
        sum += src[row + addX];
        count++;
      }
      if (remX >= 0) {
        sum -= src[row + remX];
        count--;
      }
    }
  }

  for (let x = 0; x < w; x++) {
    let sum = 0;
    let count = 0;
    const initEnd = Math.min(h - 1, r);
    for (let y = 0; y <= initEnd; y++) {
      sum += tmp[y * w + x];
      count++;
    }
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / count;
      const addY = y + r + 1;
      const remY = y - r;
      if (addY < h) {
        sum += tmp[addY * w + x];
        count++;
      }
      if (remY >= 0) {
        sum -= tmp[remY * w + x];
        count--;
      }
    }
  }

  return out;
}

/**
 * Fast Guided Image Filter (He, Sun & Tang) on an alpha matte using source luminance as guide.
 */
export function fastGuidedFilter(guideLuma, srcAlpha, w, h, radius = 6, eps = 0.004) {
  const n = w * h;
  const p = new Float32Array(n);
  const ip = new Float32Array(n);
  const ii = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const g = guideLuma[i];
    const pv = srcAlpha[i] / 255;
    p[i] = pv;
    ip[i] = g * pv;
    ii[i] = g * g;
  }

  const meanI = boxMeanFloat(guideLuma, w, h, radius);
  const meanP = boxMeanFloat(p, w, h, radius);
  const meanIP = boxMeanFloat(ip, w, h, radius);
  const meanII = boxMeanFloat(ii, w, h, radius);

  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const varI = meanII[i] - meanI[i] * meanI[i];
    const covIP = meanIP[i] - meanI[i] * meanP[i];
    const ai = covIP / (varI + eps);
    a[i] = ai;
    b[i] = meanP[i] - ai * meanI[i];
  }

  const meanA = boxMeanFloat(a, w, h, radius);
  const meanB = boxMeanFloat(b, w, h, radius);

  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const q = meanA[i] * guideLuma[i] + meanB[i];
    out[i] = Math.round(clamp(q, 0, 1) * 255);
  }
  return out;
}

/**
 * Separable 1D morphological erode (shiftPx < 0) or dilate (shiftPx > 0) on a Uint8Array mask.
 */
export function morphShiftAlpha(src, w, h, shiftPx) {
  const r = Math.min(24, Math.abs(Math.round(shiftPx || 0)));
  if (r === 0) return new Uint8Array(src);
  const dilate = shiftPx > 0;
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w - 1, x + r);
      let best = dilate ? 0 : 255;
      for (let kx = x0; kx <= x1; kx++) {
        const v = src[row + kx];
        if (dilate ? v > best : v < best) best = v;
      }
      tmp[row + x] = best;
    }
  }

  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r);
      const y1 = Math.min(h - 1, y + r);
      let best = dilate ? 0 : 255;
      for (let ky = y0; ky <= y1; ky++) {
        const v = tmp[ky * w + x];
        if (dilate ? v > best : v < best) best = v;
      }
      out[y * w + x] = best;
    }
  }

  return out;
}

/**
 * Dual-Model Consensus Fusion (`RMBG-1.4` × `ORMBG`):
 * Computes a confidence-weighted geometric consensus across two independent matting models.
 * Pixels where both models agree (>0.72) stay solid; single-model background bleed is suppressed.
 */
export function combineConsensusMatte(alphaA, alphaB) {
  if (!alphaA || !alphaB || alphaA.length !== alphaB.length) return alphaA || alphaB;
  const n = alphaA.length;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const a = alphaA[i] / 255;
    const b = alphaB[i] / 255;
    const geom = Math.sqrt(a * b);
    const minV = a < b ? a : b;
    const consensus = minV > 0.72 ? Math.min(1, geom * 1.08) : geom * Math.min(1, minV * 1.45 + 0.15);
    out[i] = Math.round(clamp(consensus, 0, 1) * 255);
  }
  return out;
}

/**
 * Hybrid Semantic × High-Res Matting Fusion (preserves confident interior holes).
 */
export function combineHybridMatte(panopticAlpha, fineAlpha, w, h, bandPx = null, guideLuma = null) {
  const n = w * h;
  const radius = bandPx ?? Math.max(5, Math.round(Math.min(w, h) * 0.02));

  const sharpPanoptic =
    guideLuma && guideLuma.length === n
      ? fastGuidedFilter(guideLuma, panopticAlpha, w, h, Math.max(4, Math.round(radius * 0.65)), 0.004)
      : panopticAlpha;

  const dilated = morphShiftAlpha(sharpPanoptic, w, h, radius);
  const dilatedFloat = new Float32Array(n);
  for (let i = 0; i < n; i++) dilatedFloat[i] = dilated[i] / 255;
  const softGate = boxMeanFloat(dilatedFloat, w, h, Math.max(2, Math.round(radius * 0.5)));

  const eroded = morphShiftAlpha(sharpPanoptic, w, h, -Math.max(3, Math.round(radius * 0.6)));
  const erodedFloat = new Float32Array(n);
  for (let i = 0; i < n; i++) erodedFloat[i] = eroded[i] / 255;
  const softCore = boxMeanFloat(erodedFloat, w, h, Math.max(2, Math.round(radius * 0.35)));

  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const fine = fineAlpha[i] / 255;
    const gate = softGate[i];
    const core = softCore[i];
    const gated = fine * gate;
    const rescue = fine > 0.12 ? core * Math.min(1, fine * 1.35 + 0.35) : 0;
    const fused = Math.max(gated, rescue);
    out[i] = Math.round(clamp(fused, 0, 1) * 255);
  }
  return out;
}

/**
 * Full real-time non-destructive matte refinement pass:
 * 1. Optional Guided Edge Polish
 * 2. Cutoff / Tighten (-60..+60)
 * 3. Morphological Edge Shift (-6..+6 px)
 * 4. Separable Box Feather (0..6 px)
 */
export function refineMatteAlpha(rawAlpha, w, h, opts = {}, guideLuma = null) {
  if (!rawAlpha || rawAlpha.length !== w * h) return rawAlpha;
  const n = w * h;

  let cur =
    opts.edgeSnap && guideLuma && guideLuma.length === n
      ? fastGuidedFilter(guideLuma, rawAlpha, w, h, 5, 0.004)
      : new Uint8Array(rawAlpha);

  const cutoff = opts.cutoff || 0;
  if (cutoff !== 0) {
    const mid = clamp(0.5 + cutoff / 160, 0.12, 0.88);
    const slope = 1 + Math.abs(cutoff) / 28;
    const next = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const x = cur[i] / 255;
      const y = clamp((x - mid) * slope + 0.5, 0, 1);
      next[i] = Math.round(y * 255);
    }
    cur = next;
  }

  const expand = Math.round(opts.expand || 0);
  if (expand !== 0) {
    cur = morphShiftAlpha(cur, w, h, expand);
  }

  const feather = Math.max(0, Math.min(8, Math.round(opts.feather || 0)));
  if (feather > 0) {
    const fBuf = new Float32Array(n);
    for (let i = 0; i < n; i++) fBuf[i] = cur[i] / 255;
    const blurred = boxMeanFloat(fBuf, w, h, feather);
    const next = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      next[i] = Math.round(clamp(blurred[i], 0, 1) * 255);
    }
    cur = next;
  }

  return cur;
}
