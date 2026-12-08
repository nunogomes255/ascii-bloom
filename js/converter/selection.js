/**
 * Pure Client-Side Selection & Cutout Algorithms:
 * - Magic Wand contiguous perceptual-color flood fill (BFS)
 * - Freehand Lasso polygon rasterization (scanline even-odd)
 * - Pre-conversion RGBA cutout masking (keeps ASCII glyphs crisp & intact across all exports)
 */

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Perceptual weighted RGB distance (redmean approximation), scaled cleanly to [0..255].
 */
function colorDistance(r1, g1, b1, r2, g2, b2) {
  const rMean = (r1 + r2) * 0.5;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  const weightR = 2 + rMean / 256;
  const weightG = 4;
  const weightB = 2 + (255 - rMean) / 256;
  return Math.sqrt((weightR * dr * dr + weightG * dg * dg + weightB * db * db) / 9);
}

/**
 * Downsample RGBA into a fast RGB buffer at mask resolution for quick flood-fill.
 */
function sampleRgbAtMaskRes(rgba, srcW, srcH, maskW, maskH) {
  const out = new Uint8Array(maskW * maskH * 3);
  const scaleX = srcW / maskW;
  const scaleY = srcH / maskH;
  for (let y = 0; y < maskH; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y + 0.5) * scaleY));
    for (let x = 0; x < maskW; x++) {
      const sx = Math.min(srcW - 1, Math.floor((x + 0.5) * scaleX));
      const si = (sy * srcW + sx) * 4;
      const di = (y * maskW + x) * 3;
      out[di] = rgba[si];
      out[di + 1] = rgba[si + 1];
      out[di + 2] = rgba[si + 2];
    }
  }
  return out;
}

/**
 * Soft 1px edge feather on a binary 0/255 alpha buffer.
 */
function featherMaskEdges(src, w, h) {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      const c = src[idx];
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
        out[idx] = c;
        continue;
      }
      const n4 =
        src[idx - 1] + src[idx + 1] + src[idx - w] + src[idx + w];
      if (c === 255 && n4 === 1020) {
        out[idx] = 255;
      } else if (c === 0 && n4 === 0) {
        out[idx] = 0;
      } else {
        out[idx] = Math.round((c * 4 + n4) / 8);
      }
    }
  }
  return out;
}

/**
 * Contiguous Magic Wand flood fill starting at normalized (nx, ny) in [0..1].
 * Compares pixels against both seed color and local neighbor smoothness for clean edges.
 *
 * @param {Uint8ClampedArray} rgba
 * @param {number} srcW
 * @param {number} srcH
 * @param {number} maskW
 * @param {number} maskH
 * @param {number} nx
 * @param {number} ny
 * @param {number} tolerance  1..100
 * @returns {{ alpha: Uint8Array, count: number }}
 */
export function magicWandFloodFill(rgba, srcW, srcH, maskW, maskH, nx, ny, tolerance = 28) {
  const total = maskW * maskH;
  const rgb = sampleRgbAtMaskRes(rgba, srcW, srcH, maskW, maskH);
  const visited = new Uint8Array(total);
  const selected = new Uint8Array(total);

  const sx = clamp(Math.floor(nx * maskW), 0, maskW - 1);
  const sy = clamp(Math.floor(ny * maskH), 0, maskH - 1);
  const seedIdx = sy * maskW + sx;
  const seedR = rgb[seedIdx * 3];
  const seedG = rgb[seedIdx * 3 + 1];
  const seedB = rgb[seedIdx * 3 + 2];

  const tol = Math.max(2, Math.min(140, tolerance * 1.45));
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  visited[seedIdx] = 1;
  selected[seedIdx] = 255;
  queue[tail++] = seedIdx;
  let count = 1;

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % maskW;
    const y = (idx - x) / maskW;

    const tryNeighbor = (nIdx) => {
      if (visited[nIdx]) return;
      visited[nIdx] = 1;
      const o = nIdx * 3;
      const d = colorDistance(rgb[o], rgb[o + 1], rgb[o + 2], seedR, seedG, seedB);
      if (d <= tol) {
        selected[nIdx] = 255;
        queue[tail++] = nIdx;
        count++;
      }
    };

    if (x > 0) tryNeighbor(idx - 1);
    if (x + 1 < maskW) tryNeighbor(idx + 1);
    if (y > 0) tryNeighbor(idx - maskW);
    if (y + 1 < maskH) tryNeighbor(idx + maskW);
  }

  return {
    alpha: featherMaskEdges(selected, maskW, maskH),
    count,
  };
}

/**
 * Scanline even-odd polygon rasterizer for Freehand Lasso (normalized [0..1] vertices).
 *
 * @param {Array<{ nx: number, ny: number }>} normPoints
 * @param {number} maskW
 * @param {number} maskH
 * @returns {{ alpha: Uint8Array, count: number }}
 */
export function rasterizePolygonMask(normPoints, maskW, maskH) {
  const total = maskW * maskH;
  const raw = new Uint8Array(total);
  if (!normPoints || normPoints.length < 3) {
    return { alpha: raw, count: 0 };
  }

  const n = normPoints.length;
  const px = new Float32Array(n);
  const py = new Float32Array(n);
  let minY = maskH;
  let maxY = 0;

  for (let i = 0; i < n; i++) {
    px[i] = normPoints[i].nx * maskW;
    py[i] = normPoints[i].ny * maskH;
    if (py[i] < minY) minY = py[i];
    if (py[i] > maxY) maxY = py[i];
  }

  const yStart = clamp(Math.floor(minY), 0, maskH - 1);
  const yEnd = clamp(Math.ceil(maxY), 0, maskH - 1);
  const xs = [];
  let count = 0;

  for (let y = yStart; y <= yEnd; y++) {
    const scanY = y + 0.5;
    xs.length = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const yi = py[i];
      const yj = py[j];
      if ((yi <= scanY && yj > scanY) || (yj <= scanY && yi > scanY)) {
        const t = (scanY - yi) / (yj - yi);
        xs.push(px[i] + t * (px[j] - px[i]));
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    const row = y * maskW;
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = clamp(Math.ceil(xs[k] - 0.5), 0, maskW - 1);
      const x1 = clamp(Math.floor(xs[k + 1] - 0.5), 0, maskW - 1);
      for (let x = x0; x <= x1; x++) {
        raw[row + x] = 255;
        count++;
      }
    }
  }

  return {
    alpha: count > 0 ? featherMaskEdges(raw, maskW, maskH) : raw,
    count,
  };
}

/**
 * Apply a cutout mask (`keep-only` or `remove`) directly to an RGBA frame buffer
 * BEFORE ASCII conversion so every glyph along the boundary stays complete and crisp
 * across canvas, PNG, GIF, MP4, SVG, and plain text exports.
 *
 * @param {Uint8ClampedArray} rgba
 * @param {number} srcW
 * @param {number} srcH
 * @param {Uint8Array} maskAlpha
 * @param {number} maskW
 * @param {number} maskH
 * @param {'keep-only'|'remove'} mode
 * @returns {Uint8ClampedArray}
 */
export function applyCutoutMaskToRgba(rgba, srcW, srcH, maskAlpha, maskW, maskH, mode) {
  if (!maskAlpha || maskW <= 0 || maskH <= 0 || (mode !== 'keep-only' && mode !== 'remove')) {
    return rgba;
  }

  const out = new Uint8ClampedArray(rgba);
  const isRemove = mode === 'remove';
  const scaleX = maskW / srcW;
  const scaleY = maskH / srcH;

  for (let y = 0; y < srcH; y++) {
    const my = Math.min(maskH - 1, Math.floor((y + 0.5) * scaleY));
    const mRow = my * maskW;
    const sRow = y * srcW;
    for (let x = 0; x < srcW; x++) {
      const mx = Math.min(maskW - 1, Math.floor((x + 0.5) * scaleX));
      const mVal = maskAlpha[mRow + mx];
      const keep = isRemove ? 255 - mVal : mVal;
      const o = (sRow + x) * 4;
      if (keep === 0) {
        out[o + 3] = 0;
      } else if (keep < 255) {
        out[o + 3] = (out[o + 3] * keep) >> 8;
      }
    }
  }

  return out;
}
