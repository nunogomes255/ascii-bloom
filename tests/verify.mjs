import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_STATE,
  SPECIES_PRESETS,
  VALID_SPECIES,
  VALID_PALETTES,
  VALID_RAMP_MODES,
  VALID_ORCHID_VARIANTS,
  WALLPAPER_DIMENSIONS,
  encodeStateToQuery,
  decodeStateFromQuery,
} from '../js/state.js';

import {
  MAT_PETAL,
  MAT_THROAT,
  MAT_ANTHER,
  MAT_STEM,
  MAT_LEAF,
  MAT_PAPER,
  MAT_RIBBON,
  MAT_HEART,
  resolvePalettes,
  samplePetalColor,
  selectAsciiCode,
} from '../js/palettes.js';

import { AsciiEngine } from '../js/asciiEngine.js';
import { WindSimulation } from '../js/wind.js';
import { buildLocalBasis } from '../js/flowers.js';
import {
  renderScene,
  buildBouquetLayout,
  computePaperCanopyRadius,
  SPECIES_RENDER_REACH,
  getConeRimY,
  getConeRadiusAtY,
} from '../js/bouquet.js';
import {
  encodeRgbaFramesToGif,
  getAnimatedWallpaperSpec,
  computeWallpaperAnimPose,
  isValidMp4Buffer,
  MP4_H264_CODEC_CANDIDATES,
} from '../js/exporter.js';
import { Muxer, ArrayBufferTarget } from '../js/vendor/mp4-muxer.mjs';

test('URL query codec round-trips full state including Unicode gift message and custom colors', () => {
  const custom = {
    ...DEFAULT_STATE,
    ...SPECIES_PRESETS.bouquet,
    bloom: 0.77,
    autoBloom: true,
    petalCount: 11,
    layers: 3,
    petalRatio: 1.25,
    stemCurve: 0.85,
    foliageAmount: 1.35,
    showStem: false,
    showWrapper: false,
    showHearts: true,
    zoom: 1.35,
    density: 1.2,
    rampMode: 'custom',
    customRamp: '.:-=+*#%@',
    contrast: 1.3,
    invert: true,
    glow: 0.45,
    palette: 'scarlet',
    colorMode: 'custom',
    customPetal: '#ff3399',
    customPistil: '#ffe066',
    customStem: '#33aa66',
    bgColor: '#12081c',
    autoRotate: false,
    spinSpeed: -0.85,
    tiltX: 0.44,
    windStrength: 1.1,
    hoverTilt: 0.8,
    message: 'for you ♥ always',
    giftMode: true,
  };

  const query = encodeStateToQuery(custom);
  const decoded = decodeStateFromQuery(`?${query}`);

  assert.equal(decoded.species, 'bouquet');
  assert.equal(decoded.bloom, 0.77);
  assert.equal(decoded.autoBloom, true);
  assert.equal(decoded.petalCount, 11);
  assert.equal(decoded.layers, 3);
  assert.equal(decoded.petalRatio, 1.25);
  assert.equal(decoded.stemCurve, 0.85);
  assert.equal(decoded.foliageAmount, 1.35);
  assert.equal(decoded.showStem, false);
  assert.equal(decoded.showWrapper, false);
  assert.equal(decoded.showHearts, true);
  assert.equal(decoded.zoom, 1.35);
  assert.equal(decoded.density, 1.2);
  assert.equal(decoded.rampMode, 'custom');
  assert.equal(decoded.customRamp, '.:-=+*#%@');
  assert.equal(decoded.contrast, 1.3);
  assert.equal(decoded.invert, true);
  assert.equal(decoded.glow, 0.45);
  assert.equal(decoded.palette, 'scarlet');
  assert.equal(decoded.colorMode, 'custom');
  assert.equal(decoded.customPetal, '#ff3399');
  assert.equal(decoded.customPistil, '#ffe066');
  assert.equal(decoded.customStem, '#33aa66');
  assert.equal(decoded.bgColor, '#12081c');
  assert.equal(decoded.autoRotate, false);
  assert.equal(decoded.spinSpeed, -0.85);
  assert.equal(decoded.tiltX, 0.44);
  assert.equal(decoded.windStrength, 1.1);
  assert.equal(decoded.hoverTilt, 0.8);
  assert.equal(decoded.message, 'for you ♥ always');
  assert.equal(decoded.giftMode, true);
});

test('URL query codec clamps out-of-range parameters and rejects invalid enums safely', () => {
  const decoded = decodeStateFromQuery(
    '?s=invalid&b=99&pc=-5&z=50&rm=bogus&pal=nope&cp=nothex&view=gift'
  );
  assert.equal(decoded.species, 'lily');
  assert.equal(decoded.bloom, 1);
  assert.equal(decoded.petalCount, 4);
  assert.equal(decoded.zoom, 1.6);
  assert.equal(decoded.rampMode, 'botanical');
  assert.equal(decoded.palette, 'crimson');
  assert.equal(decoded.customPetal, DEFAULT_STATE.customPetal);
  assert.equal(decoded.giftMode, true);
});

test('buildLocalBasis is smooth, orthonormal, and singularity-free across uy = 0.92 and entire upper hemisphere', () => {
  let prev = null;
  // Sweep tilt angle smoothly from 0° (vertical) to 110° across the old 0.92 cliff (tilt ~ 0.40 rad)
  for (let i = 0; i <= 110; i++) {
    const tilt = (i / 110) * 1.9;
    const ux = Math.sin(tilt) * Math.cos(0.7);
    const uy = Math.cos(tilt);
    const uz = Math.sin(tilt) * Math.sin(0.7);
    const b = buildLocalBasis(ux, uy, uz, 0.35);

    // Orthonormality checks
    const lenR = Math.hypot(b.rx, b.ry, b.rz);
    const lenU = Math.hypot(b.ux, b.uy, b.uz);
    const lenF = Math.hypot(b.fx, b.fy, b.fz);
    assert.ok(Math.abs(lenR - 1) < 1e-6, `|right| != 1 at step ${i}: ${lenR}`);
    assert.ok(Math.abs(lenU - 1) < 1e-6, `|up| != 1 at step ${i}: ${lenU}`);
    assert.ok(Math.abs(lenF - 1) < 1e-6, `|fwd| != 1 at step ${i}: ${lenF}`);

    const dotRU = b.rx * b.ux + b.ry * b.uy + b.rz * b.uz;
    const dotFU = b.fx * b.ux + b.fy * b.uy + b.fz * b.uz;
    const dotRF = b.rx * b.fx + b.ry * b.fy + b.rz * b.fz;
    assert.ok(Math.abs(dotRU) < 1e-6, `right·up != 0: ${dotRU}`);
    assert.ok(Math.abs(dotFU) < 1e-6, `fwd·up != 0: ${dotFU}`);
    assert.ok(Math.abs(dotRF) < 1e-6, `right·fwd != 0: ${dotRF}`);

    // Continuity check: adjacent steps must never jump or twitch!
    if (prev) {
      const dr = Math.hypot(b.rx - prev.rx, b.ry - prev.ry, b.rz - prev.rz);
      const df = Math.hypot(b.fx - prev.fx, b.fy - prev.fy, b.fz - prev.fz);
      assert.ok(dr < 0.05, `Discontinuous jump in right vector at step ${i} (uy=${uy.toFixed(4)}): dr=${dr}`);
      assert.ok(df < 0.05, `Discontinuous jump in fwd vector at step ${i} (uy=${uy.toFixed(4)}): df=${df}`);
    }
    prev = b;
  }
});

test('All 13 flower presets render cleanly headlessly at bloom 0.0, 0.5, and 1.0', () => {
  const engine = new AsciiEngine(null);
  engine.resize(640, 560, 1, 1.0);
  const wind = new WindSimulation();

  for (const species of VALID_SPECIES) {
    for (const bloom of [0.0, 0.5, 1.0]) {
      const st = {
        ...DEFAULT_STATE,
        ...SPECIES_PRESETS[species],
        bloom,
      };
      renderScene(engine, st, {
        yaw: 0.75,
        pitch: st.tiltX,
        roll: 0,
        bloom,
        time: 1.2,
        windTime: 1.0,
        loopT: 0.35,
        wind,
      });

      assert.ok(
        engine.activeCount > 120,
        `Expected >120 active ASCII cells for ${species} at bloom=${bloom}, got ${engine.activeCount}`
      );

      // Verify zero NaN/Infinity depth and valid char codes
      for (let i = 0; i < engine.activeCount; i++) {
        const idx = engine.activeCells[i];
        const z = engine.zBuf[idx];
        assert.ok(Number.isFinite(z) && z < 1e8, `Invalid z=${z} for ${species}`);
        const code = engine.charBuf[idx];
        assert.ok(code >= 32, `Invalid charCode=${code} for ${species}`);
      }

      const txt = engine.toPlainText();
      assert.ok(txt.length > 100, `Expected non-empty ASCII text output for ${species}`);
    }
  }
});

test('Periodic wind simulation matches seamlessly at t=0 and t=2π', () => {
  const wind = new WindSimulation();
  const s0 = wind.sample(0.25, 0.4, 0.7, 1.0, 0);
  const s1 = wind.sample(0.25, 0.4, 0.7, 1.0, Math.PI * 2);
  assert.ok(Math.abs(s0.wx - s1.wx) < 1e-10, `Wind wx mismatch: ${s0.wx} vs ${s1.wx}`);
  assert.ok(Math.abs(s0.wy - s1.wy) < 1e-10, `Wind wy mismatch: ${s0.wy} vs ${s1.wy}`);
  assert.ok(Math.abs(s0.gust - s1.gust) < 1e-10, `Wind gust mismatch: ${s0.gust} vs ${s1.gust}`);
});

test('All palettes, custom colors, monochrome mode, and ASCII ramp modes produce valid outputs', () => {
  for (const palKey of VALID_PALETTES) {
    const st = { ...DEFAULT_STATE, palette: palKey, colorMode: palKey === 'mono' ? 'mono' : 'palette' };
    const { floral } = resolvePalettes(st);
    const rgb = samplePetalColor(floral, 0.5, 0.7, 0.8);
    assert.equal(rgb.length, 3);
    for (const c of rgb) {
      assert.ok(c >= 0 && c <= 255 && Number.isInteger(c), `Invalid RGB channel ${c}`);
    }
  }

  const customRes = resolvePalettes({ ...DEFAULT_STATE, colorMode: 'custom', customPetal: '#22aaff' });
  assert.deepEqual(customRes.floral.mid, [34, 170, 255]);

  const mats = [MAT_PETAL, MAT_THROAT, MAT_ANTHER, MAT_STEM, MAT_LEAF, MAT_PAPER, MAT_RIBBON, MAT_HEART];
  for (const rampMode of VALID_RAMP_MODES) {
    for (const mat of mats) {
      const code = selectAsciiCode(mat, 0.6, 0.3, 0.5, 0.2, 0.1, 0.4, {
        rampMode,
        customRamp: ' .:-=+*#%@',
        contrast: 1.2,
        invert: false,
      });
      assert.ok(code >= 32, `Expected printable code for ramp=${rampMode}, mat=${mat}, got ${code}`);
    }
  }
});

test('GIF encoder pipeline builds a valid compact multi-frame GIF89a binary', () => {
  const width = 96;
  const height = 96;
  const frames = [];

  for (let f = 0; f < 10; f++) {
    const buf = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const dx = x - 48;
        const dy = y - 48;
        const inside = dx * dx + dy * dy < (18 + f * 2) * (18 + f * 2);
        buf[idx] = inside ? 235 : 9;
        buf[idx + 1] = inside ? 64 + f * 12 : 10;
        buf[idx + 2] = inside ? 115 : 15;
        buf[idx + 3] = 255;
      }
    }
    frames.push(buf);
  }

  const gifBytes = encodeRgbaFramesToGif(frames, width, height, { delayMs: 67, maxColors: 64 });
  assert.ok(gifBytes instanceof Uint8Array);
  const magic = String.fromCharCode(...gifBytes.slice(0, 6));
  assert.equal(magic, 'GIF89a');
  // GIF trailer byte 0x3B
  assert.equal(gifBytes[gifBytes.length - 1], 0x3b);
  // Compact output sanity check (< 40 KB for 10 frames of 96x96)
  assert.ok(gifBytes.byteLength > 200 && gifBytes.byteLength < 40 * 1024, `Unexpected GIF size: ${gifBytes.byteLength}`);
});

test('Watertight triangle Z-buffer cleanly occludes Tulip stamens from outside, while showing them from above', () => {
  const engine = new AsciiEngine(null);
  engine.resize(900, 900, 1, 1.0);
  const wind = new WindSimulation();

  // Count yellow-anther '@' cells (characteristic of Tulip's golden stamens)
  const countYellowAnthers = () => {
    let count = 0;
    for (let i = 0; i < engine.activeCount; i++) {
      const idx = engine.activeCells[i];
      if (engine.charBuf[idx] === 64 && engine.rBuf[idx] > 180 && engine.gBuf[idx] > 175) {
        count++;
      }
    }
    return count;
  };

  // 1. Side-on view (pitch = 0.05): front overlapping Tulip petals must completely occlude inner stamens
  const tulipState = { ...DEFAULT_STATE, ...SPECIES_PRESETS.tulip, bloom: 0.72, zoom: 1.15 };
  renderScene(engine, tulipState, {
    yaw: 0.3,
    pitch: 0.05,
    roll: 0,
    bloom: 0.72,
    time: 0,
    windTime: 0,
    loopT: 0,
    wind,
  });
  const leakedAnthers = countYellowAnthers();
  assert.equal(leakedAnthers, 0, `Expected 0 stamen anthers leaking through front Tulip petal, found ${leakedAnthers}`);

  // 2. Elevated top-down view (pitch = 0.85): looking into the open Tulip goblet reveals the golden center!
  renderScene(engine, tulipState, {
    yaw: 0.3,
    pitch: 0.85,
    roll: 0,
    bloom: 0.85,
    time: 0,
    windTime: 0,
    loopT: 0,
    wind,
  });
  const visibleAnthers = countYellowAnthers();
  assert.ok(visibleAnthers >= 4, `Expected >=4 golden stamen anthers visible looking into open Tulip cup, found ${visibleAnthers}`);
});

test('Bouquet 3D layout has zero flower-to-flower collisions and strict 3D flower-to-paper clearance across sizes 5..14', () => {
  const tieY = -1.24;
  for (let n = 5; n <= 14; n++) {
    const slots = buildBouquetLayout(n);
    assert.equal(slots.length, n);
    const canopyR = computePaperCanopyRadius(slots, tieY);

    for (let i = 0; i < slots.length; i++) {
      const a = slots[i];
      for (let j = i + 1; j < slots.length; j++) {
        const b = slots[j];
        const dist = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
        const minClear = a.colRadius + b.colRadius + 0.04;
        assert.ok(
          dist >= minClear,
          `Collision in ${n}-bloom bouquet between slot ${i} (${a.species}) and ${j} (${b.species}): dist=${dist.toFixed(3)} < ${minClear.toFixed(3)}`
        );
      }

      // 12-point 3D tilted petal-envelope vs pleated paper cone clearance check!
      const reach = a.renderReach || a.scale * (SPECIES_RENDER_REACH[a.species] || 1.56);
      const ca = Math.cos(a.angle);
      const sa = Math.sin(a.angle);
      const upX = ca * Math.sin(a.tiltOut);
      const upY = Math.cos(a.tiltOut);
      const upZ = sa * Math.sin(a.tiltOut);
      const b = buildLocalBasis(upX, upY, upZ, a.angle * 0.5);

      for (let k = 0; k < 12; k++) {
        const phi = (k / 12) * Math.PI * 2;
        const px = a.x + (b.rx * Math.cos(phi) + b.fx * Math.sin(phi)) * reach;
        const py = a.y + (b.ry * Math.cos(phi) + b.fy * Math.sin(phi)) * reach;
        const pz = a.z + (b.rz * Math.cos(phi) + b.fz * Math.sin(phi)) * reach;
        const pAng = Math.atan2(pz, px);
        const rimY = getConeRimY(pAng);
        if (py <= rimY + 0.08) {
          const pr = Math.hypot(px, pz);
          // Subtract max inward paper pleat (0.07) -> bloom petal must stay strictly inside wall!
          const innerWallR = getConeRadiusAtY(py, tieY, canopyR) - 0.07;
          assert.ok(
            pr <= innerWallR - 0.08,
            `Paper clip in ${n}-bloom bouquet for slot ${i} (${a.species}) at y=${py.toFixed(3)}: bloomR=${pr.toFixed(3)} > wall=${(innerWallR - 0.08).toFixed(3)}`
          );
        }
      }
    }

    // Realistic florist wrapping paper rises gracefully in back (~ +1.34) below the crown rose
    const backRimY = getConeRimY(-Math.PI * 0.5);
    assert.ok(backRimY >= 1.15 && backRimY <= 1.55, `Expected realistic florist back paper rim in [1.15..1.55], got ${backRimY}`);
    assert.ok(getConeRadiusAtY(1.2, tieY, canopyR) >= 1.9, 'Paper funnel must cradle bouquet cleanly');
  }
});

test('All 4 Orchid varieties render cleanly and round-trip via URL query codec, and wallpaper presets are valid', () => {
  const engine = new AsciiEngine(null);
  engine.resize(720, 640, 1, 1.0);
  const wind = new WindSimulation();

  for (const variant of VALID_ORCHID_VARIANTS) {
    const st = { ...DEFAULT_STATE, ...SPECIES_PRESETS.orchid, orchidVariant: variant };
    const decoded = decodeStateFromQuery(`?${encodeStateToQuery(st)}`);
    assert.equal(decoded.orchidVariant, variant);

    renderScene(engine, st, {
      yaw: 0.2,
      pitch: st.tiltX,
      roll: 0,
      bloom: 0.9,
      time: 0.5,
      windTime: 0.5,
      loopT: 0.25,
      wind,
    });
    assert.ok(engine.activeCount > 220, `Expected >220 active cells for orchid variety=${variant}, got ${engine.activeCount}`);
  }

  // Verify PC & Phone wallpaper presets
  assert.equal(WALLPAPER_DIMENSIONS['pc-1080'].width, 1920);
  assert.equal(WALLPAPER_DIMENSIONS['pc-1080'].height, 1080);
  assert.equal(WALLPAPER_DIMENSIONS['pc-4k'].width, 3840);
  assert.equal(WALLPAPER_DIMENSIONS['phone-fhd'].width, 1080);
  assert.equal(WALLPAPER_DIMENSIONS['phone-fhd'].height, 2400);
  assert.equal(WALLPAPER_DIMENSIONS['phone-iphone'].width, 1290);
});

test('Bouquet grows monotonically from the ground up as bloom progresses 0.0 -> 0.35 -> 0.65 -> 0.95', () => {
  const engine = new AsciiEngine(null);
  engine.resize(760, 680, 1, 1.0);
  const wind = new WindSimulation();
  const baseState = { ...DEFAULT_STATE, ...SPECIES_PRESETS.bouquet, showHearts: false };

  const measureStage = (bloom) => {
    renderScene(engine, { ...baseState, bloom }, {
      yaw: 0,
      pitch: baseState.tiltX,
      roll: 0,
      bloom,
      time: 0.4,
      windTime: 0.4,
      loopT: 0.1,
      wind,
    });
    let minRow = engine.rows;
    let maxRow = -1;
    for (let i = 0; i < engine.activeCount; i++) {
      const idx = engine.activeCells[i];
      const row = Math.floor(idx / engine.cols);
      if (row < minRow) minRow = row;
      if (row > maxRow) maxRow = row;
    }
    return { count: engine.activeCount, minRow, maxRow };
  };

  const s0 = measureStage(0.0);
  const s35 = measureStage(0.35);
  const s65 = measureStage(0.65);
  const s95 = measureStage(0.95);

  assert.ok(s0.count > 120, `Ground sprout at bloom=0.0 should remain visible (>120 cells), got ${s0.count}`);
  // Smaller row index = higher up on screen, so minRow must decrease strictly as bouquet grows upward!
  assert.ok(s0.minRow > s35.minRow, `Expected bouquet to rise from bloom=0.0 (row ${s0.minRow}) to 0.35 (row ${s35.minRow})`);
  assert.ok(s35.minRow > s65.minRow, `Expected bouquet to rise from bloom=0.35 (row ${s35.minRow}) to 0.65 (row ${s65.minRow})`);
  assert.ok(s65.minRow >= s95.minRow, `Expected full bouquet at 0.95 (row ${s95.minRow}) at or above 0.65 (row ${s65.minRow})`);
  assert.ok(s95.count > s35.count && s35.count > s0.count, `Expected active cells to grow with bouquet: ${s0.count} -> ${s35.count} -> ${s95.count}`);
});

test('Animated GIF and Moving Video wallpaper specs return valid even dimensions and periodic animation poses', () => {
  for (const [key, base] of Object.entries(WALLPAPER_DIMENSIONS)) {
    const vid = getAnimatedWallpaperSpec(key, 'video');
    const wasm = getAnimatedWallpaperSpec(key, 'video-wasm');
    const gif = getAnimatedWallpaperSpec(key, 'gif');
    assert.equal(vid.width % 2, 0, `${key} video width not even: ${vid.width}`);
    assert.equal(vid.height % 2, 0, `${key} video height not even: ${vid.height}`);
    assert.ok(Math.max(vid.width, vid.height) <= 1920, `${key} video maxDim exceeded: ${vid.width}x${vid.height}`);
    assert.equal(vid.fps, 30);

    assert.equal(wasm.width % 2, 0, `${key} wasm width not even: ${wasm.width}`);
    assert.equal(wasm.height % 2, 0, `${key} wasm height not even: ${wasm.height}`);
    assert.ok(Math.max(wasm.width, wasm.height) <= 1280, `${key} wasm maxDim exceeded: ${wasm.width}x${wasm.height}`);
    assert.equal(wasm.fps, 30);

    assert.equal(gif.width % 2, 0, `${key} gif width not even: ${gif.width}`);
    assert.equal(gif.height % 2, 0, `${key} gif height not even: ${gif.height}`);
    assert.ok(Math.max(gif.width, gif.height) <= 720, `${key} gif maxDim exceeded: ${gif.width}x${gif.height}`);
    assert.equal(gif.fps, 15);

    if (base.isPhone) {
      assert.ok(vid.height > vid.width && wasm.height > wasm.width && gif.height > gif.width, `${key} must remain portrait`);
    } else {
      assert.ok(vid.width > vid.height && wasm.width > wasm.height && gif.width > gif.height, `${key} must remain landscape`);
    }
  }

  for (const mode of ['gentle', 'spin', 'bloom', 'both']) {
    const p0 = computeWallpaperAnimPose(0, mode, 0.25, 0.85);
    const p1 = computeWallpaperAnimPose(1, mode, 0.25, 0.85);
    assert.ok(Math.abs(Math.sin(p0.yaw) - Math.sin(p1.yaw)) < 1e-10, `${mode} yaw not periodic`);
    assert.ok(Math.abs(p0.bloom - p1.bloom) < 1e-10, `${mode} bloom not periodic`);
  }
});

test('MP4 muxer produces valid ftyp header and H.264 codec candidates include Level 4.0+ profiles', () => {
  assert.ok(MP4_H264_CODEC_CANDIDATES.length >= 6);
  for (const codec of MP4_H264_CODEC_CANDIDATES) {
    assert.match(codec, /^avc1\.[0-9a-f]{6}$/);
    const levelByte = parseInt(codec.slice(-2), 16);
    assert.ok(levelByte >= 0x28, `Expected Level >= 4.0 (0x28) for ${codec}`);
  }

  // Reject WebM EBML header & empty buffers, accept finalized mp4-muxer binary
  assert.equal(isValidMp4Buffer(new Uint8Array([])), false);
  assert.equal(
    isValidMp4Buffer(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, ...new Array(32).fill(0)])),
    false
  );

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: 'avc', width: 640, height: 360, frameRate: 30 },
    fastStart: 'in-memory',
  });
  muxer.addVideoChunkRaw(
    new Uint8Array([0, 0, 0, 2, 0x65, 0x88]),
    'key',
    0,
    33333,
    {
      decoderConfig: {
        codec: 'avc1.4d0028',
        description: new Uint8Array([1, 0x4d, 0, 0x28, 0xff, 0xe1, 0, 4, 0x67, 0x4d, 0, 0x28, 1, 0, 2, 0x68, 0xce]),
      },
    }
  );
  muxer.finalize();
  const mp4Bytes = new Uint8Array(target.buffer);
  assert.equal(isValidMp4Buffer(mp4Bytes), true, 'Expected valid MP4 ftyp signature from mp4-muxer');
});

test('plotPixel rejects small negative coords & NaN depth, and customRamp preserves astral Unicode code points', () => {
  const engine = new AsciiEngine(null);
  engine.resize(240, 180, 1, 1.0);
  engine.beginFrame();

  engine.plotPixel(-1, -1, 1, 255, 0, 0, 64);
  engine.plotPixel(10, 10, NaN, 255, 0, 0, 64);
  assert.equal(engine.zBuf[0], 1e9, 'Negative coords must not clamp into cell (0,0)');
  assert.equal(engine.activeCount, 0, 'NaN depth or negative coords must not activate cells');

  const flowerState = { ...DEFAULT_STATE, rampMode: 'custom', customRamp: '🌸🌺' };
  const wind = new WindSimulation();
  renderScene(engine, flowerState, { yaw: 0.2, pitch: 0.3, roll: 0, bloom: 0.85, time: 1.0, windTime: null, loopT: 0, wind });
  const text = engine.toPlainText();
  assert.ok(text.includes('🌸') || text.includes('🌺'), 'Expected astral Unicode ramp glyph in serialized ASCII text');
  assert.equal(text.isWellFormed(), true, 'Must not contain lone UTF-16 surrogates');
});
