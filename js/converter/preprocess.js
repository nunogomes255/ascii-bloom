/**
 * Aspect-correct box-filter downsampling, cross-frame global auto-contrast,
 * tone/gamma adjustment, pre-blur, and ordered / error-diffusion dithering.
 */

const BAYER_4X4 = new Float32Array([
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
]).map((v) => (v + 0.5) / 16 - 0.5);

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Compute global 2nd / 98th percentile luminance bounds across up to 8 keyframes
 * so animated GIF auto-contrast never flickers between frames.
 */
export function computeGlobalAutoContrastBounds(frames, width, height) {
  if (!frames || frames.length === 0) return { lo: 0, hi: 1 };
  const hist = new Uint32Array(256);
  const keyCount = Math.min(frames.length, 8);
  const pixelCount = width * height;
  const stride = pixelCount > 80000 ? 4 : pixelCount > 25000 ? 2 : 1;
  let total = 0;

  for (let k = 0; k < keyCount; k++) {
    const idx = Math.floor((k / keyCount) * frames.length);
    const rgba = frames[idx].rgba;
    for (let p = 0; p < pixelCount; p += stride) {
      const o = p * 4;
      if (rgba[o + 3] < 16) continue;
      const lum = Math.min(255, Math.round(0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2]));
      hist[lum]++;
      total++;
    }
  }

  if (total < 16) return { lo: 0, hi: 1 };
  const loTarget = total * 0.02;
  const hiTarget = total * 0.98;
  let acc = 0;
  let loBin = 0;
  let hiBin = 255;

  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= loTarget) {
      loBin = i;
      break;
    }
  }
  acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= hiTarget) {
      hiBin = i;
      break;
    }
  }

  if (hiBin - loBin < 8) return { lo: 0, hi: 1 };
  return { lo: loBin / 255, hi: hiBin / 255 };
}

/**
 * Fast separable 1D box blur on a Float32Array luminance grid.
 */
function blurLuminance(src, w, h, radius) {
  const r = Math.min(3, Math.max(0, Math.round(radius)));
  if (r <= 0) return src;
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let count = 0;
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w - 1, x + r);
      for (let kx = x0; kx <= x1; kx++) {
        sum += src[row + kx];
        count++;
      }
      tmp[row + x] = sum / count;
    }
  }

  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let count = 0;
      for (let ky = y0; ky <= y1; ky++) {
        sum += tmp[ky * w + x];
        count++;
      }
      out[y * w + x] = sum / count;
    }
  }
  return out;
}

/**
 * Box-filter downsample RGBA frame into an (outW x outH) grid with tone adjustments.
 *
 * @param {Uint8ClampedArray} rgba
 * @param {number} srcW
 * @param {number} srcH
 * @param {number} outW
 * @param {number} outH
 * @param {{ brightness?: number, contrast?: number, gamma?: number, autoContrast?: boolean, bounds?: {lo:number, hi:number}, blur?: number, invert?: boolean }} [opts]
 */
export function sampleDownsampledGrid(rgba, srcW, srcH, outW, outH, opts = {}) {
  const total = outW * outH;
  const lum = new Float32Array(total);
  const rOut = new Uint8Array(total);
  const gOut = new Uint8Array(total);
  const bOut = new Uint8Array(total);
  const aOut = new Uint8Array(total);

  const scaleX = srcW / outW;
  const scaleY = srcH / outH;

  for (let gy = 0; gy < outH; gy++) {
    const y0 = Math.floor(gy * scaleY);
    const y1 = Math.max(y0 + 1, Math.min(srcH, Math.ceil((gy + 1) * scaleY)));
    for (let gx = 0; gx < outW; gx++) {
      const x0 = Math.floor(gx * scaleX);
      const x1 = Math.max(x0 + 1, Math.min(srcW, Math.ceil((gx + 1) * scaleX)));

      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;
      let n = 0;

      for (let y = y0; y < y1; y++) {
        let o = (y * srcW + x0) * 4;
        for (let x = x0; x < x1; x++) {
          const a = rgba[o + 3];
          const af = a / 255;
          rSum += rgba[o] * af;
          gSum += rgba[o + 1] * af;
          bSum += rgba[o + 2] * af;
          aSum += a;
          n++;
          o += 4;
        }
      }

      const idx = gy * outW + gx;
      const invN = n > 0 ? 1 / n : 1;
      const rAvg = rSum * invN;
      const gAvg = gSum * invN;
      const bAvg = bSum * invN;
      const aAvg = aSum * invN;

      rOut[idx] = Math.min(255, Math.round(rAvg));
      gOut[idx] = Math.min(255, Math.round(gAvg));
      bOut[idx] = Math.min(255, Math.round(bAvg));
      aOut[idx] = Math.min(255, Math.round(aAvg));
      lum[idx] = (0.2126 * rAvg + 0.7152 * gAvg + 0.0722 * bAvg) / 255;
    }
  }

  let procLum = opts.blur > 0 ? blurLuminance(lum, outW, outH, opts.blur) : lum;

  const brightnessOff = (opts.brightness ?? 0) / 255;
  const contrast = opts.contrast ?? 1.0;
  const gamma = Math.max(0.2, opts.gamma ?? 1.0);
  const invGamma = 1 / gamma;
  const invert = Boolean(opts.invert);
  const useAuto = Boolean(opts.autoContrast && opts.bounds);
  const lo = useAuto ? opts.bounds.lo : 0;
  const invSpan = useAuto ? 1 / Math.max(0.02, opts.bounds.hi - lo) : 1;

  for (let i = 0; i < total; i++) {
    let v = procLum[i];
    if (useAuto) {
      v = clamp01((v - lo) * invSpan);
    }
    if (invGamma !== 1) {
      v = Math.pow(clamp01(v), invGamma);
    }
    v = clamp01((v - 0.5) * contrast + 0.5 + brightnessOff);
    if (invert) v = 1 - v;
    procLum[i] = v;
  }

  return {
    width: outW,
    height: outH,
    lum: procLum,
    r: rOut,
    g: gOut,
    b: bOut,
    a: aOut,
  };
}

/**
 * Apply dithering to a [0..1] Float32Array luminance grid, returning quantized [0..1] levels.
 *
 * @param {Float32Array} lum
 * @param {number} w
 * @param {number} h
 * @param {number} levels Number of discrete tonal levels (>= 2)
 * @param {'none'|'bayer'|'atkinson'|'floyd'} mode
 * @param {number} [threshold=0.5] Only used when levels === 2 (Braille)
 * @returns {Float32Array}
 */
export function applyDither(lum, w, h, levels, mode = 'none', threshold = 0.5) {
  const n = w * h;
  const out = new Float32Array(n);
  const steps = Math.max(1, levels - 1);

  if (mode === 'none') {
    if (levels === 2) {
      for (let i = 0; i < n; i++) out[i] = lum[i] >= threshold ? 1 : 0;
    } else {
      out.set(lum);
    }
    return out;
  }

  if (mode === 'bayer') {
    const spread = 1 / levels;
    for (let y = 0; y < h; y++) {
      const by = (y & 3) << 2;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const bVal = BAYER_4X4[by | (x & 3)] * spread;
        const v = clamp01(lum[row + x] + bVal);
        out[row + x] = levels === 2 ? (v >= threshold ? 1 : 0) : v;
      }
    }
    return out;
  }

  // Error diffusion (Floyd-Steinberg or Atkinson)
  const buf = new Float32Array(lum);
  const isAtkinson = mode === 'atkinson';

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      const oldV = clamp01(buf[idx]);
      const newV =
        levels === 2
          ? oldV >= threshold
            ? 1
            : 0
          : Math.round(oldV * steps) / steps;
      out[idx] = newV;
      const err = oldV - newV;

      if (isAtkinson) {
        const e = err * 0.125; // 1/8 to 6 neighbors (6/8 diffused -> punchy highlights)
        if (x + 1 < w) buf[idx + 1] += e;
        if (x + 2 < w) buf[idx + 2] += e;
        if (y + 1 < h) {
          if (x > 0) buf[idx + w - 1] += e;
          buf[idx + w] += e;
          if (x + 1 < w) buf[idx + w + 1] += e;
        }
        if (y + 2 < h) buf[idx + w * 2] += e;
      } else {
        // Floyd-Steinberg
        if (x + 1 < w) buf[idx + 1] += err * (7 / 16);
        if (y + 1 < h) {
          if (x > 0) buf[idx + w - 1] += err * (3 / 16);
          buf[idx + w] += err * (5 / 16);
          if (x + 1 < w) buf[idx + w + 1] += err * (1 / 16);
        }
      }
    }
  }

  return out;
}
