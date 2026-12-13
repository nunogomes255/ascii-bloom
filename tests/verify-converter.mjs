import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createConverterState,
  STYLE_PRESETS,
  VALID_ENGINES,
  VALID_DITHERS,
  VALID_COLOR_MODES,
  VALID_GIF_SCALES,
  resolveActiveCharset,
  brushRadiusFrac,
} from '../js/converter/state.js';
import { decodeGifBuffer, createStarterSample } from '../js/converter/mediaDecoder.js';
import { computeGlobalAutoContrastBounds } from '../js/converter/preprocess.js';
import {
  getCharsetProfiles,
  convertFrameToAscii,
  gridToPlainText,
} from '../js/converter/engines.js';
import {
  computeExportDimensions,
  buildAsciiSvg,
  encodeFramesToGifStreaming,
} from '../js/converter/exporter.js';
import { HistoryStack } from '../js/converter/history.js';
import { applyWheelStep, applyKeyShortcut, stepBrushSize } from '../js/converter/shortcuts.js';
import {
  magicWandFloodFill,
  rasterizePolygonMask,
  applyCutoutMaskToRgba,
} from '../js/converter/selection.js';
import {
  buildGuideLuma,
  fastGuidedFilter,
  morphShiftAlpha,
  combineHybridMatte,
  combineConsensusMatte,
  refineMatteAlpha,
} from '../js/converter/matteRefine.js';
import {
  FlowMap,
  VALID_BLOOM_SPREADS,
  VALID_BLOOM_EDGES,
  getBloomTimelineSpec,
  evaluateBloomPhase,
  invertBloomEasing,
  computeBloomArrivalField,
  compositeBloomBuffers,
} from '../js/converter/colorBloom.js';
import { pickSamMaskIndex } from '../js/converter/bgRemover.js';
import { encodeRgbaFramesToGif } from '../js/exporter.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('GIF round-trip: gifenc multi-frame encode -> omggif decodeGifBuffer preserves dims, frame count, and colors', () => {
  const width = 64;
  const height = 48;
  const frames = [];

  for (let f = 0; f < 6; f++) {
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const movingBar = x >= f * 8 && x < f * 8 + 14;
        rgba[idx] = movingBar ? 240 : 12;
        rgba[idx + 1] = movingBar ? 80 + f * 25 : 14;
        rgba[idx + 2] = movingBar ? 190 : 18;
        rgba[idx + 3] = 255;
      }
    }
    frames.push(rgba);
  }

  const encoded = encodeRgbaFramesToGif(frames, width, height, { delayMs: 80, maxColors: 64 });
  const decoded = decodeGifBuffer(encoded);

  assert.equal(decoded.kind, 'gif');
  assert.equal(decoded.width, width);
  assert.equal(decoded.height, height);
  assert.equal(decoded.frames.length, 6);

  // Verify frame 0 bar is bright on left (x=4) and dark on right (x=50)
  const f0Left = (24 * width + 4) * 4;
  const f0Right = (24 * width + 50) * 4;
  assert.ok(decoded.frames[0].rgba[f0Left] > 180, 'Expected bright red on frame 0 left bar');
  assert.ok(decoded.frames[0].rgba[f0Right] < 40, 'Expected dark background on frame 0 right');

  // Verify frame 5 bar moved right (x=44 bright, x=4 dark)
  const f5Left = (24 * width + 4) * 4;
  const f5Right = (24 * width + 44) * 4;
  assert.ok(decoded.frames[5].rgba[f5Right] > 180, 'Expected bright red on frame 5 shifted bar');
  assert.ok(decoded.frames[5].rgba[f5Left] < 40, 'Expected dark background on frame 5 left');
  assert.ok(decoded.frames[0].delayMs >= 20);
});

test('decodeGifBuffer correctly clears frame regions under GIF disposal=2 (restore to background)', () => {
  // Minimal valid 2-frame 2x2 GIF89a:
  // Frame 0 fills full 2x2 with color index 1 (red) and disposal=2 (clear to transparent after frame 0).
  // Frame 1 only draws a 1x1 sub-rect at (1,1) with color index 0 (green).
  // Under disposal=2, pixel (0,0) in Frame 1 MUST be cleared (alpha=0), not stale red!
  const gif = new Uint8Array([
    // Header GIF89a
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61,
    // Logical screen descriptor: 2x2, GCT flag=1, 2 colors (size=0)
    0x02, 0x00, 0x02, 0x00, 0x80, 0x00, 0x00,
    // Global color table: idx 0 = (0, 255, 0), idx 1 = (255, 0, 0)
    0x00, 0xff, 0x00, 0xff, 0x00, 0x00,
    // Graphic Control Extension for Frame 0: disposal=2 (0x08), delay=10cs
    0x21, 0xf9, 0x04, 0x08, 0x0a, 0x00, 0x00, 0x00,
    // Image Descriptor Frame 0: (0,0) 2x2
    0x2c, 0x00, 0x00, 0x00, 0x00, 0x02, 0x00, 0x02, 0x00, 0x00,
    // LZW min code size=2; codes: clear(4), 1, 1, 1, 1, eoi(5) -> packed 3-bit codes
    // bits LSB-first: 100 | 001 | 001 | 001 | 001 | 101 = 0x44, 0x24, 0x05? Wait: let's compute exact bits:
    // bit0..2=4(100), bit3..5=1(001), bit6..7=01(of 1) -> byte0 = 0b01_001_100 = 0x4C
    // bit8=0(top of 1), bit9..11=1(001), bit12..14=1(001), bit15=1(bit0 of 5=101) -> byte1 = 0b1_001_001_0 = 0x92
    // bit16..17=10(top 2 of 5) -> byte2 = 0x02
    0x02, 0x03, 0x4c, 0x92, 0x02, 0x00,
    // Graphic Control Extension for Frame 1: disposal=1 (0x04), delay=10cs
    0x21, 0xf9, 0x04, 0x04, 0x0a, 0x00, 0x00, 0x00,
    // Image Descriptor Frame 1: (1,1) 1x1
    0x2c, 0x01, 0x00, 0x01, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    // LZW min code size=2; codes: clear(4), 0, eoi(5)
    // bit0..2=100, bit3..5=000, bit6..7=01 -> byte0 = 0b01_000_100 = 0x44
    // bit8=1 -> byte1 = 0x01
    0x02, 0x02, 0x44, 0x01, 0x00,
    // Trailer
    0x3b,
  ]);

  const decoded = decodeGifBuffer(gif);
  assert.equal(decoded.frames.length, 2);
  // Frame 0 pixel (0,0) = red opaque
  assert.equal(decoded.frames[0].rgba[0], 255);
  assert.equal(decoded.frames[0].rgba[3], 255);
  // Frame 1 pixel (0,0) MUST be cleared to transparent by disposal=2
  assert.equal(decoded.frames[1].rgba[3], 0, 'Disposal=2 must clear pixel (0,0) before Frame 1');
  // Frame 1 pixel (1,1) = green opaque
  const p11 = (1 * 2 + 1) * 4;
  assert.equal(decoded.frames[1].rgba[p11 + 1], 255);
  assert.equal(decoded.frames[1].rgba[p11 + 3], 255);
});

test('Starter animated sample & global auto-contrast bounds produce valid animated RGBA frames', () => {
  const sample = createStarterSample(120, 120, 12);
  assert.equal(sample.kind, 'gif');
  assert.equal(sample.width, 120);
  assert.equal(sample.height, 120);
  assert.equal(sample.frames.length, 12);
  assert.equal(sample.frames[0].rgba.length, 120 * 120 * 4);

  // Frames 0 and 6 must differ (rotating light & ring)
  let diffSum = 0;
  for (let i = 0; i < sample.frames[0].rgba.length; i += 4) {
    diffSum += Math.abs(sample.frames[0].rgba[i] - sample.frames[6].rgba[i]);
  }
  assert.ok(diffSum > 5000, `Expected visible animation between starter frames, diffSum=${diffSum}`);

  const bounds = computeGlobalAutoContrastBounds(sample.frames, sample.width, sample.height);
  assert.ok(Number.isFinite(bounds.lo) && Number.isFinite(bounds.hi));
  assert.ok(bounds.lo >= 0 && bounds.lo < bounds.hi && bounds.hi <= 1);
});

test('All 5 engines x 3 color modes x 4 dithers produce valid, well-formed AsciiGrids', () => {
  const sample = createStarterSample(120, 120, 2);
  const autoBounds = computeGlobalAutoContrastBounds(sample.frames, sample.width, sample.height);

  for (const engine of VALID_ENGINES) {
    for (const colorMode of VALID_COLOR_MODES) {
      for (const dither of VALID_DITHERS) {
        const st = createConverterState({
          engine,
          colorMode,
          dither,
          cols: 60,
          autoContrast: true,
        });
        const grid = convertFrameToAscii(sample.frames[0].rgba, sample.width, sample.height, st, {
          cellAspect: 0.56,
          autoBounds,
        });

        assert.equal(grid.cols, 60);
        assert.ok(grid.rows >= 16 && grid.rows <= 80);
        let vis = 0;
        for (let i = 0; i < grid.visible.length; i++) {
          if (grid.visible[i]) {
            vis++;
            if (engine === 'braille') {
              assert.ok(
                grid.codes[i] >= 0x2800 && grid.codes[i] <= 0x28ff,
                `Invalid braille code 0x${grid.codes[i].toString(16)}`
              );
            }
          }
        }
        assert.ok(
          vis > 30,
          `Expected >30 visible cells for engine=${engine}, color=${colorMode}, dither=${dither}, got ${vis}`
        );

        const text = gridToPlainText(grid);
        assert.equal(text.isWellFormed(), true, `Lone UTF-16 surrogate in ${engine}/${colorMode}/${dither}`);
        assert.ok(text.trim().length > 20);
      }
    }
  }
});

test('Sobel edges mode detects directional vertical (|) and horizontal (-) borders cleanly', () => {
  const w = 100;
  const h = 100;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inside = x >= 25 && x <= 75 && y >= 25 && y <= 75;
      const v = inside ? 245 : 10;
      const o = (y * w + x) * 4;
      rgba[o] = v;
      rgba[o + 1] = v;
      rgba[o + 2] = v;
      rgba[o + 3] = 255;
    }
  }
  const st = createConverterState({ engine: 'edges', cols: 50, edgeThreshold: 0.15 });
  const grid = convertFrameToAscii(rgba, w, h, st);
  const text = gridToPlainText(grid);
  assert.ok(text.includes('|'), 'Expected vertical edge glyphs "|" on box border');
  assert.ok(text.includes('-'), 'Expected horizontal edge glyphs "-" on box border');
});

test('Astral Unicode custom ramps preserve full code points without lone surrogates and autoSortRamp sorts by ink', () => {
  const sample = createStarterSample(96, 96, 1);
  for (const engine of ['brightness', 'shape6d', 'sobel']) {
    const st = createConverterState({
      engine,
      cols: 48,
      charset: 'custom',
      customRamp: ' 🌸🌺',
      autoSortRamp: true,
    });
    const grid = convertFrameToAscii(sample.frames[0].rgba, sample.width, sample.height, st);
    const txt = gridToPlainText(grid);
    assert.equal(txt.isWellFormed(), true, `Astral ramp broke UTF-16 in ${engine}`);
    assert.ok(txt.includes('🌸') || txt.includes('🌺'), `Expected astral glyph in ${engine} output`);
  }

  const prof = getCharsetProfiles('@ .#');
  for (let i = 1; i < prof.sorted.length; i++) {
    assert.ok(prof.sorted[i].ink >= prof.sorted[i - 1].ink, 'autoSortRamp profiles must be ink-monotonic');
  }
  assert.ok(resolveActiveCharset(createConverterState({ engine: 'shape6d', charset: 'standard' })).length > 20);
});

test('SVG exporter produces valid escaped XML (including <, >, &, quotes) and computeExportDimensions stays even', () => {
  const sample = createStarterSample(100, 80, 1);
  const st = createConverterState({
    engine: 'brightness',
    cols: 40,
    charset: 'custom',
    customRamp: ' <&>"@',
  });
  const grid = convertFrameToAscii(sample.frames[0].rgba, sample.width, sample.height, st);

  const svgOpaque = buildAsciiSvg(grid, st, { transparentBg: false });
  assert.ok(svgOpaque.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(svgOpaque.endsWith('</svg>'));
  assert.ok(svgOpaque.includes('<rect width="100%" height="100%"'), 'Opaque SVG must include background rect');
  assert.ok(!svgOpaque.includes('\\"'), 'SVG XML attributes must not use backslash-escaped quotes');
  assert.ok(svgOpaque.includes('<tspan'), 'SVG must contain grouped <tspan> runs');

  const svgTrans = buildAsciiSvg(grid, st, { transparentBg: true });
  assert.ok(!svgTrans.includes('<rect '), 'Transparent SVG must omit background rect');

  for (const scale of VALID_GIF_SCALES) {
    for (const [sw, sh] of [[1920, 1080], [333, 555], [240, 240], [100, 61]]) {
      const dims = computeExportDimensions(sw, sh, scale);
      assert.equal(dims.width % 2, 0, `Width not even for ${sw}x${sh} @ ${scale}: ${dims.width}`);
      assert.equal(dims.height % 2, 0, `Height not even for ${sw}x${sh} @ ${scale}: ${dims.height}`);
      if (scale !== '1x') {
        assert.ok(Math.max(dims.width, dims.height) <= Number(scale) + 2);
      }
    }
  }
});

test('DOM contract: all IDs referenced in converter UI/app exist in converter.html with valid <label for>', () => {
  const html = fs.readFileSync(path.join(ROOT, 'converter.html'), 'utf8');
  const uiJs = fs.readFileSync(path.join(ROOT, 'js', 'converter', 'ui.js'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js', 'converter', 'app.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css', 'styles.css'), 'utf8');

  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const labelFors = [...html.matchAll(/\bfor="([^"]+)"/g)].map((m) => m[1]);
  for (const target of labelFors) {
    assert.ok(htmlIds.has(target), `<label for="${target}"> has no matching id in converter.html`);
  }

  const jsIds = new Set([
    ...[...uiJs.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]),
    ...[...appJs.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]),
  ]);
  for (const id of jsIds) {
    assert.ok(htmlIds.has(id), `JS references missing DOM id #${id} in converter.html`);
  }

  // Raw TUI aesthetic guard: zero backdrop-filter glassmorphism, emojis, or parenthetical hype labels
  assert.ok(!/backdrop-filter/i.test(css), 'Raw TUI stylesheet must not contain glassmorphism backdrop-filter');
  assert.ok(!/[\u{1F300}-\u{1FAFF}]/u.test(html), 'converter.html must not contain emojis');
  assert.ok(!/\(sharpest\)|\(stable\)|\(all\)|\(half\)|\(third\)|\(70ch\)/i.test(html), 'converter.html should not contain parenthetical commentary labels');
});

test('HistoryStack supports labeled entries, bounded undo/redo, jumpTo, and clears redo branch on push', () => {
  const h = new HistoryStack(4);
  h.reset({ cols: 100 }, 'Load sample');
  assert.equal(h.canUndo, false);
  assert.equal(h.canRedo, false);

  h.push({ cols: 80 }, 'Columns: 80');
  h.push({ cols: 60 }, 'Columns: 60');
  h.push({ cols: 40 }, 'Columns: 40');
  h.push({ cols: 30 }, 'Columns: 30'); // limit=4 trims oldest ('Load sample')
  assert.equal(h.length, 4);
  assert.equal(h.canUndo, true);
  assert.equal(h.undo().cols, 40);
  assert.equal(h.undo().cols, 60);
  assert.equal(h.undo().cols, 80);
  assert.equal(h.undo(), null);

  assert.equal(h.canRedo, true);
  assert.equal(h.jumpTo(3).cols, 30);
  assert.equal(h.jumpTo(1).cols, 60);
  const items = h.list();
  assert.equal(items[1].isCurrent, true);
  assert.equal(items[2].isFuture, true);
  assert.equal(items[1].label, 'Columns: 60');

  h.push({ cols: 120 }, 'Columns: 120'); // clears redo branch
  assert.equal(h.canRedo, false);
  assert.equal(h.undo().cols, 60);
});

test('Wheel and keyboard shortcuts adjust brush, columns, contrast, blend, engines, and tools with clamping', () => {
  const st = createConverterState({ cols: 100, maskBrush: 28, contrast: 1.05, photoBlend: 0 });

  // Scroll up increases brush size with adaptive stepping (28 -> 30 -> 32 -> 36) and fine 1..12 precision
  const w1 = applyWheelStep(st, { deltaY: -100 });
  assert.equal(st.maskBrush, 30);
  assert.equal(w1.gridDirty, false);
  assert.equal(stepBrushSize(12, -1), 11);
  assert.equal(stepBrushSize(11, 1), 12);
  assert.equal(stepBrushSize(2, -1), 1);
  assert.equal(stepBrushSize(1, -1), 1);
  assert.equal(stepBrushSize(100, 1), 100);
  assert.ok(brushRadiusFrac(1) <= 0.0025, `Minimum brush radius should be micro-fine, got ${brushRadiusFrac(1)}`);

  // Alt+Scroll up increases columns
  const w2 = applyWheelStep(st, { deltaY: -100, altKey: true });
  assert.equal(st.cols, 104);
  assert.equal(w2.gridDirty, true);

  // Shift+Scroll down decreases contrast (both deltaY and Windows Chrome deltaX fallback)
  const w3 = applyWheelStep(st, { deltaY: 100, shiftKey: true });
  assert.equal(st.contrast, 1.0);
  assert.equal(w3.gridDirty, true);

  const w3Win = applyWheelStep(st, { deltaY: 0, deltaX: -120, shiftKey: true });
  assert.equal(st.contrast, 1.05);
  assert.equal(w3Win.gridDirty, true);

  // Shift+Alt+Scroll up increases photo blend
  const w4 = applyWheelStep(st, { deltaY: -100, shiftKey: true, altKey: true });
  assert.equal(st.photoBlend, 0.04);
  assert.equal(w4.gridDirty, false);

  // Ctrl+Scroll is ignored so native browser zoom stays intact
  assert.equal(applyWheelStep(st, { deltaY: -100, ctrlKey: true }), null);

  // Keyboard shortcuts
  assert.equal(applyKeyShortcut(st, { key: '5' }).type, 'state');
  assert.equal(st.engine, 'braille');

  applyKeyShortcut(st, { key: ']' });
  assert.equal(st.maskBrush, 32);
  applyKeyShortcut(st, { key: '[' });
  assert.equal(st.maskBrush, 30);

  applyKeyShortcut(st, { key: '=' });
  assert.equal(st.cols, 110);
  applyKeyShortcut(st, { key: '-' });
  assert.equal(st.cols, 104);

  applyKeyShortcut(st, { key: 'e' });
  assert.equal(st.maskEnabled, true);
  assert.equal(st.maskTool, 'erase');
  applyKeyShortcut(st, { key: 'l' });
  assert.equal(st.maskTool, 'lasso');
  applyKeyShortcut(st, { key: 'w' });
  assert.equal(st.maskTool, 'wand');
  applyKeyShortcut(st, { key: 's' });
  assert.equal(st.maskTool, 'sam');
  applyKeyShortcut(st, { key: 'b' });
  assert.equal(st.maskTool, 'paint');
  applyKeyShortcut(st, { key: 'x' });
  assert.equal(st.maskMode, 'keep-only');
  applyKeyShortcut(st, { key: 'i' });
  assert.equal(st.invert, true);
  applyKeyShortcut(st, { key: 'd' });
  assert.equal(st.dither, 'atkinson');
  applyKeyShortcut(st, { key: 'g' });
  assert.equal(st.colorMode, 'tint');

  assert.deepEqual(applyKeyShortcut(st, { key: 'ArrowLeft' }), { type: 'step-frame', delta: -1 });
  assert.deepEqual(applyKeyShortcut(st, { key: 'ArrowRight' }), { type: 'step-frame', delta: 1 });
  assert.deepEqual(applyKeyShortcut(st, { key: 'q' }), { type: 'toggle-mask-overlay' });
  assert.deepEqual(applyKeyShortcut(st, { key: 'z' }), { type: 'cycle-zoom' });
  assert.deepEqual(applyKeyShortcut(st, { key: '0' }), { type: 'reset-zoom' });
  assert.deepEqual(applyKeyShortcut(st, { key: '?' }), { type: 'toggle-keys' });
  const tAct = applyKeyShortcut(st, { key: 't' });
  assert.equal(tAct.type, 'bloom-touch');
  assert.equal(st.bloomEnabled, true);
  assert.equal(st.bloomTool, 'touch');

  // Verify every style preset produces valid engine, colorMode, and non-empty ASCII grid
  const sample = createStarterSample(96, 96, 1);
  for (const [key, preset] of Object.entries(STYLE_PRESETS)) {
    const pState = createConverterState(preset.patch);
    assert.ok(VALID_ENGINES.includes(pState.engine), `Invalid engine in preset ${key}`);
    assert.ok(VALID_COLOR_MODES.includes(pState.colorMode), `Invalid colorMode in preset ${key}`);
    const g = convertFrameToAscii(sample.frames[0].rgba, sample.width, sample.height, pState);
    assert.ok(g.cols >= 30 && g.rows >= 10, `Preset ${key} failed to convert`);
  }
});

test('Magic Wand flood-fill, Lasso polygon rasterizer, and pre-conversion RGBA cutout masking work cleanly', () => {
  // Synthetic 80x80 image: bright blue background with a centered 30x30 orange subject square
  const w = 80;
  const h = 80;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inSubject = x >= 25 && x < 55 && y >= 25 && y < 55;
      const o = (y * w + x) * 4;
      rgba[o] = inSubject ? 240 : 20;
      rgba[o + 1] = inSubject ? 120 : 60;
      rgba[o + 2] = inSubject ? 30 : 200;
      rgba[o + 3] = 255;
    }
  }

  // 1. Magic Wand clicked on top-left corner selects background but NOT center orange square
  const wand = magicWandFloodFill(rgba, w, h, 80, 80, 0.05, 0.05, 25);
  assert.ok(wand.count > 4500 && wand.count < 5800, `Expected ~5500 bg pixels selected, got ${wand.count}`);
  assert.equal(wand.alpha[4 * 80 + 4], 255, 'Corner bg must be selected');
  assert.equal(wand.alpha[40 * 80 + 40], 0, 'Center subject must NOT be selected by bg wand');

  // 2. Lasso polygon around center square fills inside and leaves corners 0
  const lasso = rasterizePolygonMask(
    [
      { nx: 0.3, ny: 0.3 },
      { nx: 0.7, ny: 0.3 },
      { nx: 0.7, ny: 0.7 },
      { nx: 0.3, ny: 0.7 },
    ],
    80,
    80
  );
  assert.ok(lasso.count > 800, `Expected lasso polygon fill > 800 px, got ${lasso.count}`);
  assert.equal(lasso.alpha[40 * 80 + 40], 255, 'Center inside lasso must be filled');
  assert.equal(lasso.alpha[2 * 80 + 2], 0, 'Outside corner must be empty');

  // 3. Pre-conversion cutout masking ('keep-only' vs 'remove') zeroes alpha cleanly
  const kept = applyCutoutMaskToRgba(rgba, w, h, lasso.alpha, 80, 80, 'keep-only');
  assert.equal(kept[(2 * w + 2) * 4 + 3], 0, 'keep-only must clear alpha outside lasso');
  assert.equal(kept[(40 * w + 40) * 4 + 3], 255, 'keep-only must preserve alpha inside lasso');

  const removed = applyCutoutMaskToRgba(rgba, w, h, wand.alpha, 80, 80, 'remove');
  assert.equal(removed[(4 * w + 4) * 4 + 3], 0, 'remove must clear alpha inside wand selection');
  assert.equal(removed[(40 * w + 40) * 4 + 3], 255, 'remove must keep subject outside wand selection');

  // Verify ASCII engine skips masked-out cells completely (no background glyphs in top-left corner!)
  const grid = convertFrameToAscii(removed, w, h, createConverterState({ engine: 'shape6d', cols: 40 }));
  assert.equal(grid.visible[0], 0, 'Top-left masked-out cell must have visible=0 in ASCII grid');
});

test('Matte refinement (Guided Filter, Consensus fusion, Cutoff/Expand/Feather) and SlimSAM granularity selection work cleanly', () => {
  // 1. SlimSAM prefers whole-object candidate on 1 click when within 0.08 IoU of sub-part
  assert.equal(pickSamMaskIndex([0.96, 0.92, 0.91], [500, 1200, 4200], 1), 2);
  // Multi-point refinement strictly trusts highest IoU score
  assert.equal(pickSamMaskIndex([0.98, 0.92, 0.91], [500, 1200, 4200], 2), 0);

  // 2. Consensus fusion preserves agreed subject pixels and suppresses single-model false positives
  const consensus = combineConsensusMatte(
    new Uint8Array([250, 210, 10]),
    new Uint8Array([245, 20, 15])
  );
  assert.ok(consensus[0] > 235, 'Agreed foreground must remain solid');
  assert.ok(consensus[1] < 45, 'Single-model background bleed must be suppressed');
  assert.ok(consensus[2] < 20, 'Agreed background must stay dark');

  // 3. Hybrid fusion gates out stray blanket blob outside semantic subject while keeping interior holes
  const w = 64;
  const h = 64;
  const panoptic = new Uint8Array(w * h);
  const fine = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x >= 16 && x < 48 && y >= 16 && y < 48) {
        panoptic[y * w + x] = 255;
        fine[y * w + x] = 255;
      }
      if (x < 10 && y >= 52) {
        fine[y * w + x] = 200;
      }
      if (x >= 28 && x < 34 && y >= 28 && y < 34) {
        fine[y * w + x] = 0;
      }
    }
  }
  const fused = combineHybridMatte(panoptic, fine, w, h, 4);
  assert.equal(fused[20 * w + 20], 255, 'Subject interior must remain solid 255');
  assert.equal(fused[31 * w + 31], 0, 'Confident interior hole (fine=0) must remain punched out');
  assert.equal(fused[58 * w + 4], 0, 'Distant blanket false-positive must be gated out to 0');

  // 4. Guided filter + morphShift + refineMatteAlpha preserve bounds and snap cleanly
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const bright = x >= 16 && x < 48 && y >= 16 && y < 48 ? 240 : 15;
      const o = (y * w + x) * 4;
      rgba[o] = bright;
      rgba[o + 1] = bright;
      rgba[o + 2] = bright;
      rgba[o + 3] = 255;
    }
  }
  const guide = buildGuideLuma(rgba, w, h, w, h);
  const guided = fastGuidedFilter(guide, panoptic, w, h, 4, 0.004);
  assert.ok(guided[32 * w + 32] > 230, 'Guided filter must keep interior bright');
  assert.ok(guided[4 * w + 4] < 25, 'Guided filter must keep background dark');

  const eroded = morphShiftAlpha(panoptic, w, h, -3);
  assert.equal(eroded[17 * w + 17], 0, 'Erode by 3px must shrink edge inward');
  assert.equal(eroded[32 * w + 32], 255, 'Erode by 3px must preserve center');

  const refined = refineMatteAlpha(fine, w, h, { edgeSnap: true, cutoff: 20, expand: -1, feather: 1 }, guide);
  assert.equal(refined.length, w * h);
  assert.ok(refined[20 * w + 20] > 220);
});

test('Color Bloom arrival field: all 5 spread modes, object-hugging, SAM priority object, FlowMap, and 4 edge styles', () => {
  // Synthetic 128x128 scene: bright crimson vertical bar (x in [24..64], y in [20..108]) on deep dark navy background
  const w = 128;
  const h = 128;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inObj = x >= 24 && x <= 64 && y >= 20 && y <= 108;
      const o = (y * w + x) * 4;
      rgba[o] = inObj ? 235 : 14;
      rgba[o + 1] = inObj ? 45 : 22;
      rgba[o + 2] = inObj ? 60 : 40;
      rgba[o + 3] = 255;
    }
  }

  // Seed inside the crimson object near its right edge (x = 58, y = 64)
  const seeds = [{ type: 'point', nx: 58 / 128, ny: 64 / 128 }];

  // 1. All 5 spread modes return normalized finite [0..1] fields and seedColors
  for (const spread of VALID_BLOOM_SPREADS) {
    const res = computeBloomArrivalField(rgba, w, h, seeds, { spread, hugStrength: 80 });
    assert.ok(res && res.field.length === res.width * res.height, `Failed spread ${spread}`);
    assert.equal(res.seedColors.length, 1);
    let minV = Infinity;
    let maxV = -Infinity;
    for (let i = 0; i < res.field.length; i++) {
      const v = res.field[i];
      assert.ok(Number.isFinite(v) && v >= 0 && v <= 1, `Out of bounds arrival ${v} in ${spread}`);
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    assert.ok(minV <= 0.01 && maxV >= 0.95, `Spread ${spread} did not span [0..1]: ${minV}..${maxV}`);
  }

  // 2. Object-hugging proof: equidistant pixel INSIDE the crimson object (x=42, d=16px left) arrives
  //    strictly earlier than equidistant pixel ACROSS the high-contrast border (x=74, d=16px right)
  const objRes = computeBloomArrivalField(rgba, w, h, seeds, { spread: 'object', hugStrength: 85 });
  const tInside = objRes.field[64 * objRes.width + 42];
  const tOutside = objRes.field[64 * objRes.width + 74];
  assert.ok(
    tInside < tOutside * 0.6,
    `Object-hugging failed: inside=${tInside.toFixed(3)} should be much smaller than across-edge=${tOutside.toFixed(3)}`
  );

  // 3. SAM Priority Object proof: marked object fills completely in [0..0.36] before outside pixels (>= 0.36)
  const prio = new Uint8Array(w * h);
  for (let y = 20; y <= 108; y++) {
    for (let x = 24; x <= 64; x++) {
      prio[y * w + x] = 255;
    }
  }
  const samRes = computeBloomArrivalField(rgba, w, h, seeds, {
    spread: 'organic-object',
    hugStrength: 60,
    priorityAlpha: prio,
    priorityW: w,
    priorityH: h,
  });
  const tInsideFar = samRes.field[22 * samRes.width + 26]; // far corner of priority object
  const tOutsideNear = samRes.field[64 * samRes.width + 68]; // 4px outside priority object
  assert.ok(tInsideFar <= 0.361, `Priority object far corner should finish <= 0.36, got ${tInsideFar}`);
  assert.ok(tOutsideNear >= 0.359, `Outside pixel should wait >= 0.36, got ${tOutsideNear}`);

  // 4. Manual FlowMap proof: painting a fast highway accelerates arrival vs a slow barrier wall
  const flow = new FlowMap(w, h);
  // Paint fast highway upward from seed and slow barrier downward from seed
  flow.strokeLine(58 / 128, 64 / 128, 58 / 128, 24 / 128, 0.08, 'fast');
  flow.strokeLine(58 / 128, 64 / 128, 58 / 128, 104 / 128, 0.08, 'slow');
  assert.equal(flow.hasEdits, true);
  const flowRes = computeBloomArrivalField(rgba, w, h, seeds, {
    spread: 'object',
    hugStrength: 40,
    flowMap: flow,
  });
  const tFast = flowRes.field[26 * flowRes.width + 58];
  const tSlow = flowRes.field[102 * flowRes.width + 58];
  assert.ok(tFast < tSlow * 0.7, `FlowMap failed: fast=${tFast.toFixed(3)} should beat slow=${tSlow.toFixed(3)}`);

  // 5. Timeline & easing phases (start pause, ignition ripple, bloom progression, end hold)
  const bloomState = createConverterState({
    bloomEnabled: true,
    bloomStartPause: 0.4,
    bloomDuration: 3.0,
    bloomEndHold: 1.2,
    bloomFps: 15,
    bloomEasing: 'smooth',
    bloomTouchRipple: true,
  });
  const spec = getBloomTimelineSpec(bloomState);
  assert.equal(spec.frameCount, Math.round(4.6 * 15));
  const phStart = evaluateBloomPhase(0.2, bloomState);
  assert.equal(phStart.progress, 0);
  assert.ok(phStart.rippleT > 0 && phStart.rippleT < 1, 'Ignition ripple must be active during start pause');
  const phMid = evaluateBloomPhase(1.9, bloomState);
  assert.ok(Math.abs(phMid.progress - 0.5) < 0.02);
  const phEnd = evaluateBloomPhase(4.0, bloomState);
  assert.equal(phEnd.progress, 1);

  // 6. Compositor across all 4 wave edge styles + subject preservation at progress=0 & progress=1
  const outBuf = new Uint8ClampedArray(w * h * 4);
  const beforeBuf = new Uint8ClampedArray(w * h * 4);
  const afterBuf = new Uint8ClampedArray(w * h * 4);
  const sparkBuf = new Uint8ClampedArray(w * h * 4);
  const subjectAlpha = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    beforeBuf[o] = 30; beforeBuf[o + 1] = 30; beforeBuf[o + 2] = 30; beforeBuf[o + 3] = 255;
    afterBuf[o] = 220; afterBuf[o + 1] = 60; afterBuf[o + 2] = 90; afterBuf[o + 3] = 255;
    sparkBuf[o] = 40; sparkBuf[o + 1] = 240; sparkBuf[o + 2] = 220; sparkBuf[o + 3] = 255;
  }
  // Subject pixel at (5, 5)
  subjectAlpha[5 * w + 5] = 255;

  for (const edgeStyle of VALID_BLOOM_EDGES) {
    // At progress=0: background must stay 'before' (30), subject pixel (5,5) stays full-color photo (220)
    compositeBloomBuffers(
      outBuf,
      w,
      h,
      objRes,
      { progress: 0 },
      { beforeBuf, afterBuf, sparkBuf, photoBuf: afterBuf, subjectAlpha },
      { edgeStyle, edgeWidth: 0.1, revealMode: 'ascii-to-photo', keepSubject: true }
    );
    assert.equal(outBuf[(120 * w + 120) * 4], 30, `Unreached bg must stay beforeBuf in ${edgeStyle}`);
    assert.equal(outBuf[(5 * w + 5) * 4], 220, `Subject pixel must stay full-color at t=0 in ${edgeStyle}`);

    // At progress=1: far corner must be 100% 'after' (220)
    compositeBloomBuffers(
      outBuf,
      w,
      h,
      objRes,
      { progress: 1 },
      { beforeBuf, afterBuf, sparkBuf, photoBuf: afterBuf, subjectAlpha },
      { edgeStyle, edgeWidth: 0.1, revealMode: 'ascii-to-photo', keepSubject: true }
    );
    assert.equal(outBuf[(120 * w + 120) * 4], 220, `Reached bg must reach afterBuf at t=1 in ${edgeStyle}`);
  }

  // 7. invertBloomEasing round-trips all 3 easing curves within 1e-3
  for (const easing of ['linear', 'smooth', 'swell']) {
    const stE = createConverterState({ bloomStartPause: 0, bloomDuration: 1, bloomEndHold: 0, bloomEasing: easing });
    for (const u of [0.1, 0.3, 0.5, 0.75, 0.92]) {
      const p = evaluateBloomPhase(u, stE).progress;
      const uBack = invertBloomEasing(p, easing);
      assert.ok(Math.abs(uBack - u) < 0.002, `invertBloomEasing(${easing}) mismatch: ${u} -> ${p} -> ${uBack}`);
    }
  }

  // 8. Transparent PNG alpha preservation in Color Bloom compositor
  const tBefore = new Uint8ClampedArray(beforeBuf);
  const tAfter = new Uint8ClampedArray(afterBuf);
  tBefore[(120 * w + 120) * 4 + 3] = 0;
  tAfter[(120 * w + 120) * 4 + 3] = 0;
  compositeBloomBuffers(
    outBuf,
    w,
    h,
    objRes,
    { progress: 0.5 },
    { beforeBuf: tBefore, afterBuf: tAfter, sparkBuf, photoBuf: tAfter, subjectAlpha },
    { edgeStyle: 'soft', edgeWidth: 0.1, revealMode: 'ascii-to-photo', keepSubject: true, transparentBg: true }
  );
  assert.equal(outBuf[(120 * w + 120) * 4 + 3], 0, 'Transparent background pixel must stay alpha=0');
  assert.equal(outBuf[(5 * w + 5) * 4 + 3], 255, 'Subject pixel must remain opaque alpha=255');
});

test('Streaming GIF encoder builds valid multi-frame GIF89a without buffering all frames', async () => {
  const sample = createStarterSample(64, 64, 6);
  const bytes = await encodeFramesToGifStreaming(
    sample.frames.length,
    (i) => sample.frames[i].rgba,
    64,
    64,
    { delayMs: 80, maxColors: 32 }
  );
  assert.ok(bytes instanceof Uint8Array && bytes.length > 200);
  const decoded = decodeGifBuffer(bytes);
  assert.equal(decoded.width, 64);
  assert.equal(decoded.height, 64);
  assert.equal(decoded.frames.length, 6);
});

test('Color Bloom Receive Targets (only & priority) and Block barriers (water-around-rock + enclosed fallback)', () => {
  const w = 128;
  const h = 128;
  const rgba = new Uint8ClampedArray(w * h * 4);
  // Two separate warm objects: Left obj x in [12..44], Right obj x in [84..116], dark bg in between
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inLeft = x >= 12 && x <= 44 && y >= 24 && y <= 104;
      const inRight = x >= 84 && x <= 116 && y >= 24 && y <= 104;
      const o = (y * w + x) * 4;
      rgba[o] = inLeft ? 235 : inRight ? 210 : 16;
      rgba[o + 1] = inLeft ? 150 : inRight ? 110 : 18;
      rgba[o + 2] = inLeft ? 60 : inRight ? 80 : 24;
      rgba[o + 3] = 255;
    }
  }

  const leftMask = new Uint8Array(w * h);
  const rightMask = new Uint8Array(w * h);
  const bothMask = new Uint8Array(w * h);
  for (let y = 24; y <= 104; y++) {
    for (let x = 12; x <= 44; x++) {
      leftMask[y * w + x] = 255;
      bothMask[y * w + x] = 255;
    }
    for (let x = 84; x <= 116; x++) {
      rightMask[y * w + x] = 255;
      bothMask[y * w + x] = 255;
    }
  }

  // 1. Origin on Left object, Target = Right object ONLY -> sweeps Right from its left edge to right edge!
  const seedOnLeft = [{ type: 'point', nx: 28 / w, ny: 64 / h }];
  const onlyRightField = computeBloomArrivalField(rgba, w, h, seedOnLeft, {
    spread: 'organic-object',
    hugStrength: 65,
    targetAlpha: rightMask,
    targetW: w,
    targetH: h,
    targetMode: 'only',
  });
  assert.ok(onlyRightField, 'Expected valid field when origin lies outside target');
  const tRightNear = onlyRightField.field[64 * w + 86]; // left edge of right obj (closest to origin)
  const tRightMidFar = onlyRightField.field[64 * w + 114]; // middle-right edge (30px from entry)
  const tRightCornerFar = Math.max(
    onlyRightField.field[26 * w + 114],
    onlyRightField.field[102 * w + 114]
  ); // far right corners (~48px from entry)
  assert.ok(
    tRightNear < 0.2 && tRightMidFar > tRightNear + 0.25 && tRightCornerFar > 0.75,
    `Right target should sweep smoothly from left edge (${tRightNear.toFixed(3)}) -> mid-right (${tRightMidFar.toFixed(3)}) -> far corner (${tRightCornerFar.toFixed(3)})`
  );

  // Verify compositor keeps outside background strictly `beforeBuf` at progress=1 across ALL 4 edge styles
  const beforeBuf = new Uint8ClampedArray(w * h * 4);
  const afterBuf = new Uint8ClampedArray(w * h * 4);
  const sparkBuf = new Uint8ClampedArray(w * h * 4);
  const outBuf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    beforeBuf[o] = 24; beforeBuf[o + 1] = 24; beforeBuf[o + 2] = 24; beforeBuf[o + 3] = 255;
    afterBuf[o] = 230; afterBuf[o + 1] = 120; afterBuf[o + 2] = 50; afterBuf[o + 3] = 255;
    sparkBuf[o] = 250; sparkBuf[o + 1] = 200; sparkBuf[o + 2] = 90; sparkBuf[o + 3] = 255;
  }

  for (const edgeStyle of VALID_BLOOM_EDGES) {
    compositeBloomBuffers(
      outBuf,
      w,
      h,
      onlyRightField,
      { progress: 1 },
      { beforeBuf, afterBuf, sparkBuf, photoBuf: afterBuf, bloomAllowAlpha: rightMask },
      { edgeStyle, edgeWidth: 0.12, revealMode: 'ascii-to-photo' }
    );
    // Inside right target -> full color (230)
    assert.equal(outBuf[(64 * w + 100) * 4], 230, `Target center must reach afterBuf in ${edgeStyle}`);
    // Middle gap & top-left background -> strictly beforeBuf (24), zero edge bleed!
    assert.equal(outBuf[(64 * w + 64) * 4], 24, `Middle gap must stay beforeBuf in ${edgeStyle}`);
    assert.equal(outBuf[(4 * w + 4) * 4], 24, `Background corner must stay beforeBuf in ${edgeStyle}`);
  }

  // 2. Two disconnected targets (both cats) with 1 origin on Left -> Left finishes before Right!
  const bothOnlyField = computeBloomArrivalField(rgba, w, h, seedOnLeft, {
    spread: 'object',
    hugStrength: 70,
    targetAlpha: bothMask,
    targetW: w,
    targetH: h,
    targetMode: 'only',
  });
  const tLeftMid = bothOnlyField.field[64 * w + 36];
  const tRightMid = bothOnlyField.field[64 * w + 100];
  assert.ok(
    tLeftMid < tRightMid - 0.15,
    `Disconnected multi-target order failed: left=${tLeftMid.toFixed(3)} vs right=${tRightMid.toFixed(3)}`
  );

  // 3. 'priority' mode with 2 disconnected targets: BOTH finish <= 0.36, background waits >= 0.36
  const bothPrioField = computeBloomArrivalField(rgba, w, h, seedOnLeft, {
    spread: 'object',
    hugStrength: 60,
    targetAlpha: bothMask,
    targetW: w,
    targetH: h,
    targetMode: 'priority',
  });
  assert.ok(
    bothPrioField.field[64 * w + 114] <= 0.361,
    `Second disconnected target must finish in stage 1 (<=0.36), got ${bothPrioField.field[64 * w + 114]}`
  );
  assert.ok(
    bothPrioField.field[64 * w + 64] >= 0.359,
    `Background gap must wait for stage 2 (>=0.36), got ${bothPrioField.field[64 * w + 64]}`
  );

  // 4. Block barrier physics: wave flows AROUND a vertical Block wall (radial & object)
  // Wall at x in [56..68], y in [22..106] (open channels at top y < 22 and bottom y > 106)
  const wallBlock = new Uint8Array(w * h);
  for (let y = 22; y <= 106; y++) {
    for (let x = 56; x <= 68; x++) {
      wallBlock[y * w + x] = 255;
    }
  }
  const seedLeftCenter = [{ type: 'point', nx: 40 / w, ny: 64 / h }];
  const blockField = computeBloomArrivalField(rgba, w, h, seedLeftCenter, {
    spread: 'radial',
    blockAlpha: wallBlock,
    blockW: w,
    blockH: h,
  });
  // Pixel right behind middle of wall (x=76, y=64) has Euclidean dist 36 from (40,64),
  // whereas pixel at top-right gap (x=76, y=18) has Euclidean dist 58 — yet because the wave
  // flows AROUND the wall, the top-right gap MUST arrive strictly EARLIER than behind the wall center!
  const tGapTop = blockField.field[18 * w + 76];
  const tBehindWall = blockField.field[64 * w + 76];
  assert.ok(
    tGapTop < tBehindWall,
    `Wave must flow around block wall: top gap (${tGapTop.toFixed(3)}) must arrive before behind-wall center (${tBehindWall.toFixed(3)})`
  );

  // 5. Enclosed unblocked island (closed Block donut) + seed inside Block stays 100% finite
  const donutBlock = new Uint8Array(w * h);
  for (let y = 30; y <= 98; y++) {
    for (let x = 30; x <= 98; x++) {
      const isBorder = x < 40 || x > 88 || y < 40 || y > 88;
      if (isBorder) donutBlock[y * w + x] = 255;
    }
  }
  const enclosedField = computeBloomArrivalField(rgba, w, h, [{ type: 'point', nx: 34 / w, ny: 64 / h }], {
    spread: 'organic-object',
    hugStrength: 50,
    blockAlpha: donutBlock,
    blockW: w,
    blockH: h,
  });
  assert.ok(enclosedField, 'Enclosed block donut must produce valid field');
  for (let i = 0; i < enclosedField.field.length; i++) {
    assert.ok(Number.isFinite(enclosedField.field[i]), `Non-finite arrival at ${i}`);
  }
  // Center inside enclosed donut must be reachable (<= 1.0)
  assert.ok(enclosedField.field[64 * w + 64] <= 1.0 && enclosedField.field[64 * w + 64] >= 0);

  // 6. Block strictly overrides Keep subject in color (blocked pixel stays beforeBuf even if subjectAlpha=255)
  const subjOverlap = new Uint8Array(w * h);
  subjOverlap[64 * w + 60] = 255;
  const allowAllExceptWall = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) allowAllExceptWall[i] = wallBlock[i] ? 0 : 255;
  compositeBloomBuffers(
    outBuf,
    w,
    h,
    blockField,
    { progress: 1 },
    {
      beforeBuf,
      afterBuf,
      sparkBuf,
      photoBuf: afterBuf,
      subjectAlpha: subjOverlap,
      bloomAllowAlpha: allowAllExceptWall,
      bloomBlockAlpha: wallBlock,
    },
    { edgeStyle: 'spark', edgeWidth: 0.1, revealMode: 'ascii-to-photo', keepSubject: true }
  );
  assert.equal(
    outBuf[(64 * w + 60) * 4],
    24,
    'Blocked pixel must stay beforeBuf even when Keep subject in color overlaps it'
  );

  // 7. Context-aware B/E/L/W/S shortcuts while editing Bloom Region tools
  const stBloom = createConverterState({
    bloomEnabled: true,
    bloomRegion: 'block',
    bloomTool: 'region-sam',
  });
  applyKeyShortcut(stBloom, { key: 'b' });
  assert.equal(stBloom.bloomTool, 'region-paint');
  applyKeyShortcut(stBloom, { key: 'e' });
  assert.equal(stBloom.bloomTool, 'region-erase');
  applyKeyShortcut(stBloom, { key: 'l' });
  assert.equal(stBloom.bloomTool, 'region-lasso');
  applyKeyShortcut(stBloom, { key: 'w' });
  assert.equal(stBloom.bloomTool, 'region-wand');
  applyKeyShortcut(stBloom, { key: 's' });
  assert.equal(stBloom.bloomTool, 'region-sam');
});
