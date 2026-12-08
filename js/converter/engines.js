/**
 * Four Client-Side Conversion Engines:
 * 1. Brightness Ramp (Rec. 709 + optional ink-density auto-sort)
 * 2. 6D Shape-Matching (Alex Harri staggered 6-zone shape vectors — sharpest for portraits)
 * 3. Sobel Edge Hybrid & Edges-Only (directional | - / \ contours)
 * 4. 2x4 Unicode Braille (U+2800..U+28FF, 8x spatial resolution)
 */

import { resolveActiveCharset, hexToRgb, TINT_PRESETS } from './state.js';
import { sampleDownsampledGrid, applyDither } from './preprocess.js';

const FONT_STACK =
  'ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

// Analytical fallback 6D vectors [tl, tr, ml, mr, bl, br] for headless Node execution
const ANALYTICAL_6D = {
  ' ': [0, 0, 0, 0, 0, 0],
  '.': [0, 0, 0, 0, 0.22, 0.22],
  ',': [0, 0, 0, 0, 0.30, 0.25],
  "'": [0.24, 0.24, 0, 0, 0, 0],
  '`': [0.26, 0.10, 0, 0, 0, 0],
  ':': [0.20, 0.20, 0.10, 0.10, 0.20, 0.20],
  ';': [0.20, 0.20, 0.12, 0.12, 0.28, 0.22],
  '-': [0, 0, 0.45, 0.45, 0, 0],
  '_': [0, 0, 0, 0, 0.55, 0.55],
  '=': [0.15, 0.15, 0.52, 0.52, 0.15, 0.15],
  '+': [0.12, 0.12, 0.55, 0.55, 0.12, 0.12],
  '*': [0.42, 0.42, 0.48, 0.48, 0.15, 0.15],
  '/': [0.10, 0.55, 0.38, 0.38, 0.55, 0.10],
  '\\': [0.55, 0.10, 0.38, 0.38, 0.10, 0.55],
  '|': [0.35, 0.35, 0.45, 0.45, 0.35, 0.35],
  '(': [0.45, 0.10, 0.55, 0.08, 0.45, 0.10],
  ')': [0.10, 0.45, 0.08, 0.55, 0.10, 0.45],
  '[': [0.52, 0.15, 0.55, 0.05, 0.52, 0.15],
  ']': [0.15, 0.52, 0.05, 0.55, 0.15, 0.52],
  '^': [0.42, 0.42, 0.20, 0.20, 0, 0],
  'v': [0.15, 0.15, 0.45, 0.45, 0.35, 0.35],
  '~': [0.20, 0.20, 0.42, 0.42, 0.05, 0.05],
  '#': [0.58, 0.58, 0.78, 0.78, 0.58, 0.58],
  '%': [0.68, 0.30, 0.45, 0.45, 0.30, 0.68],
  '@': [0.78, 0.78, 0.92, 0.92, 0.75, 0.75],
  'M': [0.85, 0.85, 0.78, 0.78, 0.70, 0.70],
  'W': [0.70, 0.70, 0.78, 0.78, 0.85, 0.85],
  '8': [0.75, 0.75, 0.78, 0.78, 0.75, 0.75],
  'B': [0.82, 0.68, 0.82, 0.72, 0.82, 0.68],
  'O': [0.68, 0.68, 0.65, 0.65, 0.68, 0.68],
  '0': [0.68, 0.68, 0.70, 0.70, 0.68, 0.68],
  'T': [0.72, 0.72, 0.40, 0.40, 0.32, 0.32],
  'L': [0.42, 0.05, 0.45, 0.05, 0.72, 0.55],
  'J': [0.10, 0.48, 0.10, 0.52, 0.55, 0.65],
  'Y': [0.58, 0.58, 0.42, 0.42, 0.32, 0.32],
  'V': [0.55, 0.55, 0.48, 0.48, 0.35, 0.35],
  'X': [0.60, 0.60, 0.55, 0.55, 0.60, 0.60],
  'Z': [0.65, 0.65, 0.45, 0.45, 0.65, 0.65],
  'C': [0.65, 0.42, 0.62, 0.10, 0.65, 0.42],
  'U': [0.55, 0.55, 0.58, 0.58, 0.68, 0.68],
  'd': [0.10, 0.55, 0.55, 0.65, 0.62, 0.68],
  'b': [0.55, 0.10, 0.65, 0.55, 0.68, 0.62],
  'p': [0.10, 0.10, 0.68, 0.58, 0.62, 0.20],
  'q': [0.10, 0.10, 0.58, 0.68, 0.20, 0.62],
  'o': [0.08, 0.08, 0.55, 0.55, 0.58, 0.58],
  'c': [0.06, 0.06, 0.52, 0.25, 0.55, 0.32],
  'n': [0.05, 0.05, 0.58, 0.58, 0.52, 0.52],
  'u': [0.05, 0.05, 0.52, 0.52, 0.58, 0.58],
  'a': [0.08, 0.08, 0.55, 0.58, 0.62, 0.62],
  'e': [0.08, 0.08, 0.62, 0.58, 0.58, 0.45],
  's': [0.08, 0.08, 0.52, 0.52, 0.52, 0.52],
  'r': [0.08, 0.08, 0.48, 0.32, 0.42, 0.10],
  'i': [0.35, 0.35, 0.32, 0.32, 0.35, 0.35],
  'l': [0.42, 0.42, 0.42, 0.42, 0.45, 0.45],
  '1': [0.40, 0.45, 0.38, 0.42, 0.52, 0.52],
  '7': [0.65, 0.65, 0.25, 0.48, 0.42, 0.20],
  '░': [0.25, 0.25, 0.25, 0.25, 0.25, 0.25],
  '▒': [0.50, 0.50, 0.50, 0.50, 0.50, 0.50],
  '▓': [0.75, 0.75, 0.75, 0.75, 0.75, 0.75],
  '█': [1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
};

// Staggered 6-circle sampling centers inside the glyph cap/x-height box [0..1] x [0..1]
// (Alex Harri's staggered layout breaks symmetry without dipping into descender space)
const ZONE_CENTERS = [
  [0.30, 0.25], // tl
  [0.70, 0.30], // tr
  [0.30, 0.49], // ml
  [0.70, 0.54], // mr
  [0.30, 0.72], // bl
  [0.70, 0.76], // br
];

const glyphProfileCache = new Map();

/**
 * Measure and cache per-glyph ink density & normalized 6D shape vectors for a charset string.
 * Runs once per unique charset via a tiny offscreen canvas (or analytical fallback in Node).
 */
export function getCharsetProfiles(charsetStr) {
  const key = charsetStr || ' .:-=+*#%@';
  const cached = glyphProfileCache.get(key);
  if (cached) return cached;

  const uniqueGlyphs = Array.from(new Set(Array.from(key)));
  if (uniqueGlyphs.length < 2) {
    return getCharsetProfiles(' .:-=+*#%@');
  }

  const profiles = [];
  const hasDomCanvas = typeof document !== 'undefined';

  if (hasDomCanvas) {
    const cw = 20;
    const ch = 36;
    const off = document.createElement('canvas');
    off.width = cw;
    off.height = ch;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.font = `600 28px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';

    const rad = cw * 0.32;
    const rad2 = rad * rad;

    const maxPerZone = new Float32Array(6).fill(0.001);
    for (const glyph of uniqueGlyphs) {
      ctx.clearRect(0, 0, cw, ch);
      ctx.fillText(glyph, cw * 0.5, ch * 0.52);
      const data = ctx.getImageData(0, 0, cw, ch).data;

      let totalAlpha = 0;
      const vec = new Float32Array(6);

      for (let z = 0; z < 6; z++) {
        const zx = ZONE_CENTERS[z][0] * cw;
        const zy = ZONE_CENTERS[z][1] * ch;
        let zSum = 0;
        let zCount = 0;
        const y0 = Math.max(0, Math.floor(zy - rad));
        const y1 = Math.min(ch - 1, Math.ceil(zy + rad));
        const x0 = Math.max(0, Math.floor(zx - rad));
        const x1 = Math.min(cw - 1, Math.ceil(zx + rad));
        for (let y = y0; y <= y1; y++) {
          const dy = y + 0.5 - zy;
          for (let x = x0; x <= x1; x++) {
            const dx = x + 0.5 - zx;
            if (dx * dx + dy * dy <= rad2) {
              zSum += data[(y * cw + x) * 4 + 3] / 255;
              zCount++;
            }
          }
        }
        const val = zCount > 0 ? zSum / zCount : 0;
        vec[z] = val;
        if (val > maxPerZone[z]) maxPerZone[z] = val;
      }

      for (let i = 3; i < data.length; i += 4) totalAlpha += data[i] / 255;
      const ink = totalAlpha / (cw * ch);

      profiles.push({
        glyph,
        code: glyph.codePointAt(0),
        ink,
        vec,
      });
    }

    // Per-dimension normalization (Alex Harri step 3) so dense glyphs (@, #, M, W, B, 8)
    // compete evenly across all 6 zones without a descender tail dominating bright flat fills
    for (const p of profiles) {
      for (let z = 0; z < 6; z++) {
        p.vec[z] = Math.min(1, p.vec[z] / maxPerZone[z]);
      }
    }
  } else {
    // Deterministic headless fallback for Node unit tests
    for (let i = 0; i < uniqueGlyphs.length; i++) {
      const glyph = uniqueGlyphs[i];
      const fallback = ANALYTICAL_6D[glyph];
      const rank = i / Math.max(1, uniqueGlyphs.length - 1);
      const vec = new Float32Array(
        fallback || [rank, rank, rank, rank, rank, rank]
      );
      const ink = (vec[0] + vec[1] + vec[2] + vec[3] + vec[4] + vec[5]) / 6;
      profiles.push({
        glyph,
        code: glyph.codePointAt(0),
        ink,
        vec,
      });
    }
  }

  // Also compute an ink-sorted copy for autoSortRamp
  const sorted = [...profiles].sort((a, b) => a.ink - b.ink);
  const result = { ordered: profiles, sorted };
  glyphProfileCache.set(key, result);
  return result;
}

function resolveCellColor(mode, r, g, b, lum, tintRgb) {
  if (mode === 'rgb') {
    // Gentle floor so very dim strokes stay legible on pure black
    return [r, g, b];
  }
  if (mode === 'gray') {
    const v = Math.min(255, Math.max(24, Math.round(lum * 245)));
    return [v, v, v];
  }
  // 'tint' monochrome / duotone
  const k = 0.22 + lum * 0.78;
  return [
    Math.min(255, Math.round(tintRgb[0] * k)),
    Math.min(255, Math.round(tintRgb[1] * k)),
    Math.min(255, Math.round(tintRgb[2] * k)),
  ];
}

function getTintRgb(state) {
  if (state.tintPreset === 'custom') return hexToRgb(state.fgColor);
  const p = TINT_PRESETS[state.tintPreset] || TINT_PRESETS.white;
  return hexToRgb(p.fg);
}

/**
 * Convert a single RGBA frame into an AsciiGrid using the active engine in `state`.
 *
 * @param {Uint8ClampedArray} rgba
 * @param {number} srcW
 * @param {number} srcH
 * @param {object} state
 * @param {{ cellAspect?: number, autoBounds?: {lo:number, hi:number} }} [opts]
 * @returns {{ cols: number, rows: number, codes: Uint32Array, r: Uint8Array, g: Uint8Array, b: Uint8Array, visible: Uint8Array }}
 */
export function convertFrameToAscii(rgba, srcW, srcH, state, opts = {}) {
  const cellAspect = opts.cellAspect ?? 0.56; // cellW / cellH for monospace
  const cols = Math.max(16, Math.min(240, Math.round(state.cols || 100)));
  const rows = Math.max(8, Math.min(200, Math.round(cols * (srcH / srcW) * cellAspect)));
  const total = cols * rows;

  const codes = new Uint32Array(total);
  const rBuf = new Uint8Array(total);
  const gBuf = new Uint8Array(total);
  const bBuf = new Uint8Array(total);
  const visible = new Uint8Array(total);

  const preOpts = {
    brightness: state.brightness,
    contrast: state.contrast,
    gamma: state.gamma,
    autoContrast: state.autoContrast,
    bounds: opts.autoBounds || null,
    blur: state.blur,
    invert: state.invert,
  };

  const colorMode = state.colorMode || 'rgb';
  const tintRgb = getTintRgb(state);
  const cutoutThresh = (state.bgCutout || 0) / 255;

  // --- Mode 4: 2x4 Unicode Braille ---
  if (state.engine === 'braille') {
    const subW = cols * 2;
    const subH = rows * 4;
    const sub = sampleDownsampledGrid(rgba, srcW, srcH, subW, subH, preOpts);
    const thresh = (state.brailleThreshold ?? 128) / 255;
    const bitsGrid = applyDither(sub.lum, subW, subH, 2, state.dither || 'bayer', thresh);

    // Braille dot bitmasks for (dx, dy) in 2x4 cell
    const DOT_MASK = [
      [0x01, 0x08],
      [0x02, 0x10],
      [0x04, 0x20],
      [0x40, 0x80],
    ];

    for (let cy = 0; cy < rows; cy++) {
      const sy0 = cy * 4;
      for (let cx = 0; cx < cols; cx++) {
        const sx0 = cx * 2;
        let mask = 0;
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let lSum = 0;
        let aMax = 0;

        for (let dy = 0; dy < 4; dy++) {
          const sRow = (sy0 + dy) * subW + sx0;
          for (let dx = 0; dx < 2; dx++) {
            const si = sRow + dx;
            if (bitsGrid[si] >= 0.5 && sub.a[si] >= 24) {
              mask |= DOT_MASK[dy][dx];
            }
            rSum += sub.r[si];
            gSum += sub.g[si];
            bSum += sub.b[si];
            lSum += sub.lum[si];
            if (sub.a[si] > aMax) aMax = sub.a[si];
          }
        }

        const idx = cy * cols + cx;
        const avgLum = lSum * 0.125;
        if (aMax < 24 || (cutoutThresh > 0 && avgLum < cutoutThresh) || mask === 0) {
          codes[idx] = 0x2800; // blank braille (preserves width in .txt!)
          visible[idx] = 0;
          continue;
        }

        codes[idx] = 0x2800 | mask;
        const [cr, cg, cb] = resolveCellColor(colorMode, rSum >> 3, gSum >> 3, bSum >> 3, avgLum, tintRgb);
        rBuf[idx] = cr;
        gBuf[idx] = cg;
        bBuf[idx] = cb;
        visible[idx] = 1;
      }
    }

    return { cols, rows, codes, r: rBuf, g: gBuf, b: bBuf, visible };
  }

  // --- Shared base cell grid (colors + luminance) ---
  const base = sampleDownsampledGrid(rgba, srcW, srcH, cols, rows, preOpts);
  const charsetStr = resolveActiveCharset(state);
  const profileSet = getCharsetProfiles(charsetStr);
  const glyphs = state.autoSortRamp ? profileSet.sorted : profileSet.ordered;
  const gLen = glyphs.length;

  // --- Mode 2: 6D Shape-Matching (Alex Harri) ---
  if (state.engine === 'shape6d') {
    const subW = cols * 2;
    const subH = rows * 3;
    const sub = sampleDownsampledGrid(rgba, srcW, srcH, subW, subH, preOpts);
    // Optional gentle cell-level (not sub-cell!) dithering so smooth gradients never alias into vertical bars
    const cellDither =
      state.dither && state.dither !== 'none'
        ? applyDither(base.lum, cols, rows, 32, state.dither)
        : base.lum;

    const exp = Math.max(1.0, Math.min(4.0, state.shapeContrast ?? 2.0));
    const sVec = new Float32Array(6);

    for (let cy = 0; cy < rows; cy++) {
      const sy0 = cy * 3;
      for (let cx = 0; cx < cols; cx++) {
        const idx = cy * cols + cx;
        const lum = base.lum[idx];
        if (base.a[idx] < 24 || (cutoutThresh > 0 && lum < cutoutThresh)) {
          codes[idx] = 0x20;
          visible[idx] = 0;
          continue;
        }

        const sx0 = cx * 2;
        const ditherDelta = cellDither[idx] - lum;
        sVec[0] = Math.max(0, Math.min(1, sub.lum[sy0 * subW + sx0] + ditherDelta));
        sVec[1] = Math.max(0, Math.min(1, sub.lum[sy0 * subW + sx0 + 1] + ditherDelta));
        sVec[2] = Math.max(0, Math.min(1, sub.lum[(sy0 + 1) * subW + sx0] + ditherDelta));
        sVec[3] = Math.max(0, Math.min(1, sub.lum[(sy0 + 1) * subW + sx0 + 1] + ditherDelta));
        sVec[4] = Math.max(0, Math.min(1, sub.lum[(sy0 + 2) * subW + sx0] + ditherDelta));
        sVec[5] = Math.max(0, Math.min(1, sub.lum[(sy0 + 2) * subW + sx0 + 1] + ditherDelta));

        // Alex Harri directional contrast enhancement within each 6D cell (only on true intra-cell edges)
        let maxV = 0;
        let minV = 1;
        for (let z = 0; z < 6; z++) {
          if (sVec[z] > maxV) maxV = sVec[z];
          if (sVec[z] < minV) minV = sVec[z];
        }
        if (maxV > 0.001 && maxV - minV > 0.04 && exp > 1.01) {
          const invM = 1 / maxV;
          for (let z = 0; z < 6; z++) {
            sVec[z] = Math.pow(sVec[z] * invM, exp) * maxV;
          }
        }

        let bestCode = 0x20;
        let bestDist = Infinity;
        for (let k = 0; k < gLen; k++) {
          const gv = glyphs[k].vec;
          const d0 = sVec[0] - gv[0];
          const d1 = sVec[1] - gv[1];
          const d2 = sVec[2] - gv[2];
          const d3 = sVec[3] - gv[3];
          const d4 = sVec[4] - gv[4];
          const d5 = sVec[5] - gv[5];
          const dist = d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3 + d4 * d4 + d5 * d5;
          if (dist < bestDist) {
            bestDist = dist;
            bestCode = glyphs[k].code;
          }
        }

        codes[idx] = bestCode;
        if (bestCode === 0x20) {
          visible[idx] = 0;
        } else {
          const [cr, cg, cb] = resolveCellColor(colorMode, base.r[idx], base.g[idx], base.b[idx], lum, tintRgb);
          rBuf[idx] = cr;
          gBuf[idx] = cg;
          bBuf[idx] = cb;
          visible[idx] = 1;
        }
      }
    }

    return { cols, rows, codes, r: rBuf, g: gBuf, b: bBuf, visible };
  }

  // --- Modes 1 & 3: Brightness Ramp, Sobel Hybrid, and Edges-Only ---
  const ditheredLum = applyDither(base.lum, cols, rows, gLen, state.dither || 'bayer');
  const useSobel = state.engine === 'sobel' || state.engine === 'edges';
  const edgesOnly = state.engine === 'edges';
  const edgeThresh = Math.max(0.03, state.edgeThreshold ?? 0.24);

  for (let cy = 0; cy < rows; cy++) {
    const rowOff = cy * cols;
    for (let cx = 0; cx < cols; cx++) {
      const idx = rowOff + cx;
      const lum = base.lum[idx];
      if (base.a[idx] < 24 || (cutoutThresh > 0 && lum < cutoutThresh)) {
        codes[idx] = 0x20;
        visible[idx] = 0;
        continue;
      }

      let code = 0x20;
      let isEdge = false;

      if (useSobel && cx > 0 && cx < cols - 1 && cy > 0 && cy < rows - 1) {
        const tl = base.lum[idx - cols - 1];
        const tc = base.lum[idx - cols];
        const tr = base.lum[idx - cols + 1];
        const ml = base.lum[idx - 1];
        const mr = base.lum[idx + 1];
        const bl = base.lum[idx + cols - 1];
        const bc = base.lum[idx + cols];
        const br = base.lum[idx + cols + 1];

        const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
        const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
        const mag = Math.hypot(gx, gy) * 0.25;

        if (mag >= edgeThresh) {
          isEdge = true;
          // Edge stroke runs perpendicular to intensity gradient (gx, gy)
          let deg = (Math.atan2(gy, gx) * 180) / Math.PI;
          if (deg < 0) deg += 180;
          if (deg < 22.5 || deg >= 157.5) {
            code = 124; // '|' (horizontal gradient -> vertical edge)
          } else if (deg < 67.5) {
            code = 47; // '/'
          } else if (deg < 112.5) {
            code = 45; // '-' (vertical gradient -> horizontal edge)
          } else {
            code = 92; // '\'
          }
        }
      }

      if (!isEdge && !edgesOnly) {
        const gIdx = Math.max(0, Math.min(gLen - 1, Math.round(ditheredLum[idx] * (gLen - 1))));
        code = glyphs[gIdx].code;
      }

      codes[idx] = code;
      if (code === 0x20) {
        visible[idx] = 0;
      } else {
        const [cr, cg, cb] = resolveCellColor(colorMode, base.r[idx], base.g[idx], base.b[idx], lum, tintRgb);
        rBuf[idx] = cr;
        gBuf[idx] = cg;
        bBuf[idx] = cb;
        visible[idx] = 1;
      }
    }
  }

  return { cols, rows, codes, r: rBuf, g: gBuf, b: bBuf, visible };
}

/**
 * Serialize an AsciiGrid to trimmed, well-formed Unicode plain text.
 */
export function gridToPlainText(grid) {
  const lines = [];
  for (let r = 0; r < grid.rows; r++) {
    let line = '';
    const off = r * grid.cols;
    for (let c = 0; c < grid.cols; c++) {
      const code = grid.codes[off + c];
      line += code ? String.fromCodePoint(code) : ' ';
    }
    lines.push(line.replace(/[ \t]+$/, ''));
  }
  return lines.join('\n');
}
