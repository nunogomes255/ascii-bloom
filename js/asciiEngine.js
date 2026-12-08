/**
 * Zero-GC TypedArray 2D Canvas ASCII Z-Buffer Rasterizer.
 * Adapted & upgraded from Bhumika-78/ascii-flowers with Unicode glyph support,
 * configurable grid density, transparent PNG rendering, and plain-text export.
 */

const FONT_STACK =
  '"SFMono-Regular", ui-monospace, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

export class AsciiEngine {
  /**
   * @param {HTMLCanvasElement|null} canvas Optional canvas (pass null for headless unit tests)
   */
  constructor(canvas = null) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d', { alpha: true }) : null;

    if (typeof document !== 'undefined' && canvas) {
      this.glowCanvas = document.createElement('canvas');
      this.glowCtx = this.glowCanvas.getContext('2d');
    } else {
      this.glowCanvas = null;
      this.glowCtx = null;
    }

    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.cols = 0;
    this.rows = 0;
    this.cellW = 7;
    this.cellH = 11;
    this.fontSize = 11;
    this.fontStr = `500 11px ${FONT_STACK}`;

    // Per-cell buffers
    this.zBuf = new Float32Array(0);
    this.rBuf = new Uint8Array(0);
    this.gBuf = new Uint8Array(0);
    this.bBuf = new Uint8Array(0);
    this.charBuf = new Uint32Array(0);
    this.activeCells = new Int32Array(0);
    this.activeCount = 0;

    /** @type {Array<{x:number, y:number, r:number, g:number, b:number, radius:number, intensity:number}>} */
    this.glowLights = [];

    // Quantized RGB bucket pooling (zero GC churn per frame)
    this.colorCssCache = new Map();
    this.buckets = new Map();
    this.bucketPool = [];

    // Fast char string cache
    this.charCache = new Map();
    for (let i = 32; i < 127; i++) {
      this.charCache.set(i, String.fromCharCode(i));
    }
    this.charCache.set(0x2665, '♥');
    this.charCache.set(0x2661, '♡');
    this.charCache.set(0x2591, '░');
    this.charCache.set(0x2592, '▒');
    this.charCache.set(0x2593, '▓');
    this.charCache.set(0x2588, '█');

    // Reusable zero-GC parametric mesh vertex scratch buffers for watertight triangle rasterization
    this._gU = 0;
    this._gV = 0;
    this._gCap = 0;
    this._gX = new Float32Array(0);
    this._gY = new Float32Array(0);
    this._gZ = new Float32Array(0);
    this._gR = new Uint8Array(0);
    this._gG = new Uint8Array(0);
    this._gB = new Uint8Array(0);
    this._gC = new Uint32Array(0);
    this._gOk = new Uint8Array(0);
  }

  /**
   * Configure dimensions, DPR, and density multiplier.
   */
  resize(width, height, dpr = 1, density = 1.0) {
    this.dpr = Math.max(1, Math.min(dpr, 2));
    this.width = Math.max(64, Math.floor(width));
    this.height = Math.max(64, Math.floor(height));

    if (this.canvas && this.ctx) {
      this.canvas.width = Math.max(1, Math.floor(this.width * this.dpr));
      this.canvas.height = Math.max(1, Math.floor(this.height * this.dpr));
      if (this.canvas.style) {
        this.canvas.style.width = `${this.width}px`;
        this.canvas.style.height = `${this.height}px`;
      }
    }

    const minDim = Math.min(this.width, this.height);
    let baseFont;
    if (minDim < 420) {
      baseFont = Math.max(6.8, minDim / 46);
    } else if (minDim < 760) {
      baseFont = Math.max(8.2, minDim / 64);
    } else {
      baseFont = Math.max(9.6, Math.min(11.6, minDim / 76));
    }

    // Higher density => smaller font => more columns & rows
    this.fontSize = Math.max(5.5, Math.min(18, baseFont / Math.max(0.5, density)));
    this.fontStr = `600 ${this.fontSize.toFixed(1)}px ${FONT_STACK}`;

    let measuredW = this.fontSize * 0.6;
    if (this.ctx) {
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.ctx.font = this.fontStr;
      const m = this.ctx.measureText('M');
      if (m && m.width > 0) measuredW = m.width;
    }

    this.cellW = Math.max(4.0, measuredW * 1.02);
    this.cellH = Math.max(6.4, this.fontSize * 0.96);

    this.cols = Math.max(24, Math.ceil(this.width / this.cellW));
    this.rows = Math.max(18, Math.ceil(this.height / this.cellH));

    const total = this.cols * this.rows;
    if (this.zBuf.length !== total) {
      this.zBuf = new Float32Array(total);
      this.rBuf = new Uint8Array(total);
      this.gBuf = new Uint8Array(total);
      this.bBuf = new Uint8Array(total);
      this.charBuf = new Uint32Array(total);
      this.activeCells = new Int32Array(total);
    }

    if (this.glowCanvas) {
      this.glowCanvas.width = Math.max(1, Math.floor(this.width * 0.25));
      this.glowCanvas.height = Math.max(1, Math.floor(this.height * 0.25));
    }
  }

  /**
   * Reset depth buffer and active cell tracking at the start of a frame.
   */
  beginFrame() {
    this.zBuf.fill(1e9);
    this.activeCount = 0;
    this.glowLights.length = 0;
  }

  /**
   * Register a radial floral center glow light for this frame.
   */
  addGlowLight(x, y, r, g, b, radius, intensity) {
    if (intensity <= 0.01 || radius <= 1) return;
    this.glowLights.push({ x, y, r, g, b, radius, intensity });
  }

  /**
   * Plot a character into the cell corresponding to screen pixel (px, py) if closer than zBuf.
   * Smaller z means closer to camera.
   */
  plotPixel(px, py, z, r, g, b, charCode) {
    if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(z)) return;
    const col = Math.floor(px / this.cellW);
    const row = Math.floor(py / this.cellH);
    if (col < 0 || col >= this.cols || row < 0 || row >= this.rows) return;

    const idx = row * this.cols + col;
    if (z >= this.zBuf[idx]) return;

    if (this.zBuf[idx] === 1e9) {
      this.activeCells[this.activeCount++] = idx;
    }

    this.zBuf[idx] = z;
    this.rBuf[idx] = r;
    this.gBuf[idx] = g;
    this.bBuf[idx] = b;
    this.charBuf[idx] = charCode;
  }

  /**
   * Plot directly by cell coordinates (col, row).
   */
  plotCell(col, row, z, r, g, b, charCode) {
    if (col < 0 || col >= this.cols || row < 0 || row >= this.rows) return;
    const idx = row * this.cols + col;
    if (z >= this.zBuf[idx]) return;

    if (this.zBuf[idx] === 1e9) {
      this.activeCells[this.activeCount++] = idx;
    }

    this.zBuf[idx] = z;
    this.rBuf[idx] = r;
    this.gBuf[idx] = g;
    this.bBuf[idx] = b;
    this.charBuf[idx] = charCode;
  }

  /**
   * Prepare reusable vertex grid buffers for a watertight uCount x vCount parametric surface.
   */
  beginGrid(uCount, vCount) {
    this._gU = uCount;
    this._gV = vCount;
    const needed = uCount * vCount;
    if (needed > this._gCap) {
      const cap = Math.max(needed, 2048);
      this._gCap = cap;
      this._gX = new Float32Array(cap);
      this._gY = new Float32Array(cap);
      this._gZ = new Float32Array(cap);
      this._gR = new Uint8Array(cap);
      this._gG = new Uint8Array(cap);
      this._gB = new Uint8Array(cap);
      this._gC = new Uint32Array(cap);
      this._gOk = new Uint8Array(cap);
    }
    this._gOk.fill(0, 0, needed);
  }

  /**
   * Record one projected vertex into the active parametric surface grid.
   */
  setGridVertex(iu, iv, px, py, z, r, g, b, charCode) {
    const idx = iu * this._gV + iv;
    this._gX[idx] = px;
    this._gY[idx] = py;
    this._gZ[idx] = z;
    this._gR[idx] = r;
    this._gG[idx] = g;
    this._gB[idx] = b;
    this._gC[idx] = charCode;
    this._gOk[idx] = 1;
  }

  /**
   * Rasterize a single 3D triangle onto the ASCII Z-buffer with exact per-cell depth interpolation,
   * smooth RGB color interpolation, and crisp dominant-vertex glyph selection (zero pinholes).
   */
  fillTriangle(x0, y0, z0, r0, g0, b0, c0, x1, y1, z1, r1, g1, b1, c1, x2, y2, z2, r2, g2, b2, c2) {
    const invCW = 1 / this.cellW;
    const invCH = 1 / this.cellH;
    const ax = x0 * invCW;
    const ay = y0 * invCH;
    const bx = x1 * invCW;
    const by = y1 * invCH;
    const cx = x2 * invCW;
    const cy = y2 * invCH;

    const minC = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
    const maxC = Math.min(this.cols - 1, Math.floor(Math.max(ax, bx, cx)));
    if (minC > maxC) return;
    const minR = Math.max(0, Math.floor(Math.min(ay, by, cy)));
    const maxR = Math.min(this.rows - 1, Math.floor(Math.max(ay, by, cy)));
    if (minR > maxR) return;

    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const absArea = Math.abs(area);

    // Grazing / sub-cell thin triangles: plot continuous edge samples so side-on petals never blink out
    if (absArea < 0.18) {
      this.plotPixel(x0, y0, z0, r0, g0, b0, c0);
      this.plotPixel(x1, y1, z1, r1, g1, b1, c1);
      this.plotPixel(x2, y2, z2, r2, g2, b2, c2);
      const midX = (x0 + x1 + x2) * 0.333333;
      const midY = (y0 + y1 + y2) * 0.333333;
      const midZ = (z0 + z1 + z2) * 0.333333;
      this.plotPixel(midX, midY, midZ, (r0 + r1 + r2) / 3 | 0, (g0 + g1 + g2) / 3 | 0, (b0 + b1 + b2) / 3 | 0, c1);
      if (absArea < 1e-4) return;
    }

    const invArea = 1 / area;
    const cols = this.cols;
    const zBuf = this.zBuf;
    const rBuf = this.rBuf;
    const gBuf = this.gBuf;
    const bBuf = this.bBuf;
    const charBuf = this.charBuf;
    const activeCells = this.activeCells;

    for (let row = minR; row <= maxR; row++) {
      const py = row + 0.5;
      const rowBase = row * cols;
      for (let col = minC; col <= maxC; col++) {
        const px = col + 0.5;
        const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) * invArea;
        if (w0 < -0.02) continue;
        const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) * invArea;
        if (w1 < -0.02) continue;
        const w2 = 1 - w0 - w1;
        if (w2 < -0.02) continue;

        const z = w0 * z0 + w1 * z1 + w2 * z2;
        const idx = rowBase + col;
        if (z >= zBuf[idx]) continue;

        if (zBuf[idx] === 1e9) {
          activeCells[this.activeCount++] = idx;
        }
        zBuf[idx] = z;

        // Clamp slightly negative edge-epsilon weights before RGB mix
        const cl0 = w0 < 0 ? 0 : w0 > 1 ? 1 : w0;
        const cl1 = w1 < 0 ? 0 : w1 > 1 ? 1 : w1;
        const cl2 = w2 < 0 ? 0 : w2 > 1 ? 1 : w2;
        const invSum = 1 / (cl0 + cl1 + cl2 || 1);
        const k0 = cl0 * invSum;
        const k1 = cl1 * invSum;
        const k2 = cl2 * invSum;

        rBuf[idx] = (k0 * r0 + k1 * r1 + k2 * r2) | 0;
        gBuf[idx] = (k0 * g0 + k1 * g1 + k2 * g2) | 0;
        bBuf[idx] = (k0 * b0 + k1 * b1 + k2 * b2) | 0;
        charBuf[idx] = k0 >= k1 && k0 >= k2 ? c0 : k1 >= k2 ? c1 : c2;
      }
    }
  }

  /**
   * Triangulate and watertight-rasterize all valid quads in the current vertex grid.
   * @param {boolean} [wrapV=false] Wrap last v-column back to 0 for closed cylinders/cones.
   */
  flushGrid(wrapV = false) {
    const uN = this._gU;
    const vN = this._gV;
    if (uN < 2 || vN < 2) return;

    const gX = this._gX;
    const gY = this._gY;
    const gZ = this._gZ;
    const gR = this._gR;
    const gG = this._gG;
    const gB = this._gB;
    const gC = this._gC;
    const gOk = this._gOk;

    const vLim = wrapV ? vN : vN - 1;
    for (let iu = 0; iu < uN - 1; iu++) {
      const row0 = iu * vN;
      const row1 = (iu + 1) * vN;
      for (let iv = 0; iv < vLim; iv++) {
        const ivNext = iv + 1 < vN ? iv + 1 : 0;
        const i00 = row0 + iv;
        const i01 = row0 + ivNext;
        const i10 = row1 + iv;
        const i11 = row1 + ivNext;

        const ok00 = gOk[i00];
        const ok01 = gOk[i01];
        const ok10 = gOk[i10];
        const ok11 = gOk[i11];

        if (ok00 && ok10 && ok11) {
          this.fillTriangle(
            gX[i00], gY[i00], gZ[i00], gR[i00], gG[i00], gB[i00], gC[i00],
            gX[i10], gY[i10], gZ[i10], gR[i10], gG[i10], gB[i10], gC[i10],
            gX[i11], gY[i11], gZ[i11], gR[i11], gG[i11], gB[i11], gC[i11]
          );
        }
        if (ok00 && ok11 && ok01) {
          this.fillTriangle(
            gX[i00], gY[i00], gZ[i00], gR[i00], gG[i00], gB[i00], gC[i00],
            gX[i11], gY[i11], gZ[i11], gR[i11], gG[i11], gB[i11], gC[i11],
            gX[i01], gY[i01], gZ[i01], gR[i01], gG[i01], gB[i01], gC[i01]
          );
        }
      }
    }
  }

  /**
   * Render background, optional soft radial glow, quantized batched ASCII cells, and optional embedded caption.
   * @param {{ bgColor?: string, transparentBg?: boolean, glowStrength?: number, caption?: string, captionColor?: string }} [opts]
   */
  flush(opts = {}) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const bgColor = opts.bgColor || '#050505';
    const transparentBg = Boolean(opts.transparentBg);
    const glowStrength = opts.glowStrength ?? 0.65;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    if (transparentBg) {
      ctx.clearRect(0, 0, this.width, this.height);
    } else {
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    // 1. Soft quarter-res floral center glow
    if (!transparentBg && glowStrength > 0.01 && this.glowLights.length > 0 && this.glowCtx && this.glowCanvas) {
      const gCtx = this.glowCtx;
      const gw = this.glowCanvas.width;
      const gh = this.glowCanvas.height;
      gCtx.clearRect(0, 0, gw, gh);
      gCtx.globalCompositeOperation = 'lighter';

      for (let i = 0; i < this.glowLights.length; i++) {
        const L = this.glowLights[i];
        const gx = L.x * 0.25;
        const gy = L.y * 0.25;
        const gr = Math.max(4, L.radius * 0.25);
        const alpha = Math.min(0.42, L.intensity * glowStrength * 0.28);
        const grad = gCtx.createRadialGradient(gx, gy, 0, gx, gy, gr);
        grad.addColorStop(0, `rgba(${L.r},${L.g},${L.b},${alpha.toFixed(3)})`);
        grad.addColorStop(0.5, `rgba(${L.r},${L.g},${L.b},${(alpha * 0.35).toFixed(3)})`);
        grad.addColorStop(1, `rgba(${L.r},${L.g},${L.b},0)`);
        gCtx.fillStyle = grad;
        gCtx.fillRect(gx - gr, gy - gr, gr * 2, gr * 2);
      }

      gCtx.globalCompositeOperation = 'source-over';
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.drawImage(this.glowCanvas, 0, 0, this.width, this.height);
      ctx.restore();
    }

    // 2. Bucket active cells by quantized 5-bit RGB (32 levels/channel)
    for (let i = 0; i < this.activeCount; i++) {
      const idx = this.activeCells[i];
      const qr = this.rBuf[idx] >> 3;
      const qg = this.gBuf[idx] >> 3;
      const qb = this.bBuf[idx] >> 3;
      const key = (qr << 10) | (qg << 5) | qb;

      let list = this.buckets.get(key);
      if (!list) {
        list = this.bucketPool.length > 0 ? this.bucketPool.pop() : [];
        this.buckets.set(key, list);
      }
      list.push(idx);
    }

    // 3. Draw batched characters
    ctx.font = this.fontStr;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';

    for (const [key, list] of this.buckets) {
      let css = this.colorCssCache.get(key);
      if (!css) {
        const r = Math.min(255, ((key >> 10) & 31) * 8 + 4);
        const g = Math.min(255, ((key >> 5) & 31) * 8 + 4);
        const b = Math.min(255, (key & 31) * 8 + 4);
        css = `rgb(${r},${g},${b})`;
        this.colorCssCache.set(key, css);
      }
      ctx.fillStyle = css;

      for (let j = 0; j < list.length; j++) {
        const idx = list[j];
        const code = this.charBuf[idx];
        let ch = this.charCache.get(code);
        if (ch === undefined) {
          ch = String.fromCodePoint(code);
          this.charCache.set(code, ch);
        }
        const row = (idx / this.cols) | 0;
        const col = idx - row * this.cols;
        ctx.fillText(ch, col * this.cellW, row * this.cellH);
      }

      list.length = 0;
      this.bucketPool.push(list);
    }
    this.buckets.clear();

    // 4. Optional baked caption for offscreen GIF/PNG exports
    if (opts.caption && opts.caption.trim()) {
      const capSize = Math.max(12, Math.round(this.height * 0.042));
      ctx.font = `600 ${capSize}px ${FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = opts.captionColor || 'rgba(255, 224, 236, 0.94)';
      ctx.fillText(opts.caption.trim(), this.width * 0.5, this.height - Math.max(12, this.height * 0.04));
      ctx.textAlign = 'left';
    }
  }

  /**
   * Serialize the current ASCII frame buffer to a trimmed plain-text string.
   */
  toPlainText() {
    const lines = [];
    for (let r = 0; r < this.rows; r++) {
      let line = '';
      const base = r * this.cols;
      for (let c = 0; c < this.cols; c++) {
        const idx = base + c;
        if (this.zBuf[idx] === 1e9) {
          line += ' ';
        } else {
          const code = this.charBuf[idx];
          line += this.charCache.get(code) || String.fromCodePoint(code);
        }
      }
      lines.push(line.replace(/\s+$/, ''));
    }
    // Trim leading/trailing empty rows
    while (lines.length > 0 && lines[0] === '') lines.shift();
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    return lines.join('\n');
  }
}
