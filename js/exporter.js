/**
 * Client-Side Compact GIF, 2x PNG & Plain-Text ASCII Exporter.
 * Uses vendored gifenc with a single global quantized palette for crisp, tiny, flicker-free loops.
 */

import { GIFEncoder, quantize, applyPalette } from './vendor/gifenc.esm.js';
import { Muxer, ArrayBufferTarget } from './vendor/mp4-muxer.mjs';
import { EXPORT_DIMENSIONS, WALLPAPER_DIMENSIONS } from './state.js';
import { resolvePalettes } from './palettes.js';
import { AsciiEngine } from './asciiEngine.js';
import { WindSimulation } from './wind.js';
import { renderScene } from './bouquet.js';

const TWO_PI = Math.PI * 2;

export const MP4_H264_CODEC_CANDIDATES = [
  'avc1.64002a',
  'avc1.640028',
  'avc1.4d002a',
  'avc1.4d0028',
  'avc1.42e02a',
  'avc1.42e028',
  'avc1.42002a',
  'avc1.420028',
  'avc1.640033',
  'avc1.4d0033',
  'avc1.420033',
];

/**
 * Verify that an encoded binary starts with an ISO BMFF `ftyp` header box.
 */
export function isValidMp4Buffer(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength <= 24) return false;
  return (
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  );
}

function nextTick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Pure GIF encoder helper taking an array of RGBA Uint8Array/Uint8ClampedArray frames.
 * Computes one global quantized palette across evenly spaced keyframes for tiny file size & zero flicker.
 *
 * @param {Array<Uint8Array|Uint8ClampedArray>} rgbaFrames
 * @param {number} width
 * @param {number} height
 * @param {{ delayMs?: number, maxColors?: number, onFrameEncoded?: (idx: number, total: number) => void }} [opts]
 * @returns {Uint8Array}
 */
export function encodeRgbaFramesToGif(rgbaFrames, width, height, opts = {}) {
  if (!rgbaFrames || rgbaFrames.length === 0) {
    throw new Error('encodeRgbaFramesToGif requires at least one frame');
  }
  const delayMs = opts.delayMs ?? 67;
  const maxColors = Math.max(16, Math.min(256, opts.maxColors ?? 80));

  // Build representative sample buffer across up to 8 keyframes (stride 2 pixels)
  const keyCount = Math.min(rgbaFrames.length, 8);
  const pixelCount = width * height;
  const stride = pixelCount > 60000 ? 3 : 2;
  const perFrameSamples = Math.ceil(pixelCount / stride);
  const sampleBuf = new Uint8Array(keyCount * perFrameSamples * 4);

  let writePos = 0;
  for (let k = 0; k < keyCount; k++) {
    const frameIdx = Math.floor((k / keyCount) * rgbaFrames.length);
    const src = rgbaFrames[frameIdx];
    for (let p = 0; p < pixelCount; p += stride) {
      const si = p * 4;
      sampleBuf[writePos++] = src[si];
      sampleBuf[writePos++] = src[si + 1];
      sampleBuf[writePos++] = src[si + 2];
      sampleBuf[writePos++] = 255;
    }
  }

  const palette = quantize(sampleBuf.subarray(0, writePos).slice(), maxColors, { format: 'rgb565' });
  const gif = GIFEncoder();

  for (let i = 0; i < rgbaFrames.length; i++) {
    const rgba = rgbaFrames[i];
    // Ensure tight backing buffer for gifenc's Uint32Array view
    const tightRgba =
      rgba.byteOffset === 0 && rgba.byteLength === rgba.buffer.byteLength
        ? rgba
        : rgba.slice();
    const index = applyPalette(tightRgba, palette, 'rgb565');

    if (i === 0) {
      gif.writeFrame(index, width, height, {
        palette,
        delay: delayMs,
        repeat: 0,
      });
    } else {
      gif.writeFrame(index, width, height, {
        delay: delayMs,
      });
    }
    if (opts.onFrameEncoded) opts.onFrameEncoded(i, rgbaFrames.length);
  }

  gif.finish();
  return gif.bytes();
}

/**
 * Streaming, UI-yielding GIF encoder that never retains all full-resolution RGBA frames in RAM.
 * Renders up to 8 evenly spaced keyframes to build the global palette, then streams each frame
 * through `applyPalette` + LZW yielding regularly so the browser never freezes or OOMs.
 */
export async function encodeFramesToGifStreaming(frameCount, renderFrameRgbaAt, width, height, opts = {}) {
  if (!frameCount || frameCount <= 0) {
    throw new Error('encodeFramesToGifStreaming requires at least one frame');
  }
  const delayMs = opts.delayMs ?? 67;
  const maxColors = Math.max(16, Math.min(256, opts.maxColors ?? 80));
  const yieldTick = () => new Promise((resolve) => setTimeout(resolve, 0));

  const keyCount = Math.min(frameCount, 8);
  const pixelCount = width * height;
  const stride = pixelCount > 60000 ? 3 : 2;
  const perFrameSamples = Math.ceil(pixelCount / stride);
  const sampleBuf = new Uint8Array(keyCount * perFrameSamples * 4);

  let writePos = 0;
  for (let k = 0; k < keyCount; k++) {
    const frameIdx = Math.floor((k / keyCount) * frameCount);
    const src = await renderFrameRgbaAt(frameIdx);
    for (let p = 0; p < pixelCount; p += stride) {
      const si = p * 4;
      sampleBuf[writePos++] = src[si];
      sampleBuf[writePos++] = src[si + 1];
      sampleBuf[writePos++] = src[si + 2];
      sampleBuf[writePos++] = 255;
    }
    if (opts.onProgress) {
      opts.onProgress(0.04 + ((k + 1) / keyCount) * 0.14, `Sampling palette ${k + 1}/${keyCount}...`);
    }
    await yieldTick();
  }

  if (opts.onProgress) opts.onProgress(0.2, 'Quantizing palette...');
  await yieldTick();
  const palette = quantize(sampleBuf.subarray(0, writePos).slice(), maxColors, { format: 'rgb565' });
  const gif = GIFEncoder();

  for (let i = 0; i < frameCount; i++) {
    const rgba = await renderFrameRgbaAt(i);
    const tightRgba =
      rgba.byteOffset === 0 && rgba.byteLength === rgba.buffer.byteLength
        ? rgba
        : rgba.slice();
    const index = applyPalette(tightRgba, palette, 'rgb565');

    if (i === 0) {
      gif.writeFrame(index, width, height, {
        palette,
        delay: delayMs,
        repeat: 0,
      });
    } else {
      gif.writeFrame(index, width, height, {
        delay: delayMs,
      });
    }
    if (opts.onProgress && (i % 2 === 0 || i === frameCount - 1)) {
      opts.onProgress(0.22 + ((i + 1) / frameCount) * 0.76, `Encoding GIF ${i + 1}/${frameCount}...`);
    }
    if (i % 2 === 1) await yieldTick();
  }

  gif.finish();
  return gif.bytes();
}

/**
 * Render and export a seamless compact looping GIF from the current studio state.
 */
export async function exportGif(state, startYaw = 0, startPitch = null, onProgress = null) {
  const dims = EXPORT_DIMENSIONS[state.exportSize] || EXPORT_DIMENSIONS.small;
  const { width, height } = dims;

  const totalFrames = Math.max(12, Math.min(72, Math.round(state.exportFrames || 36)));
  const fps = Math.max(6, Math.min(30, Number(state.exportFps) || 15));
  const delayMs = Math.round(1000 / fps);

  const offCanvas = document.createElement('canvas');
  const offEngine = new AsciiEngine(offCanvas);
  offEngine.resize(width, height, 1, state.density);

  const wind = new WindSimulation();
  const { floral } = resolvePalettes(state);
  const captionColor = `rgba(${floral.edge[0]}, ${floral.edge[1]}, ${floral.edge[2]}, 0.94)`;
  const pitch = startPitch !== null ? startPitch : state.tiltX;
  const loopMode = state.exportLoop || 'spin';

  const rgbaFrames = [];

  for (let f = 0; f < totalFrames; f++) {
    const t = f / totalFrames;
    const angle = t * TWO_PI;

    let yaw = startYaw;
    let bloom = state.bloom;

    if (loopMode === 'spin') {
      yaw = startYaw + angle;
    } else if (loopMode === 'bloom') {
      yaw = startYaw + Math.sin(angle) * 0.16;
      bloom = 0.06 + 0.94 * (0.5 - 0.5 * Math.cos(angle));
    } else {
      // both: full 360° spin + smooth full bloom cycle
      yaw = startYaw + angle;
      bloom = 0.06 + 0.94 * (0.5 - 0.5 * Math.cos(angle));
    }

    renderScene(offEngine, state, {
      yaw,
      pitch,
      roll: 0,
      bloom,
      time: t * 4.0,
      windTime: angle, // exact 2π periodic wind
      loopT: t,        // exact 0..1 periodic floating hearts
      wind,
    });

    offEngine.flush({
      bgColor: state.bgColor,
      transparentBg: false,
      glowStrength: state.glow,
      caption: state.message,
      captionColor,
    });

    const imgData = offEngine.ctx.getImageData(0, 0, width, height);
    rgbaFrames.push(imgData.data);

    if (onProgress) {
      onProgress((f + 1) / totalFrames * 0.72, `Rendering frame ${f + 1}/${totalFrames}...`);
    }
    if (f % 2 === 1) await nextTick();
  }

  if (onProgress) onProgress(0.76, 'Quantizing palette...');
  await nextTick();

  const bytes = encodeRgbaFramesToGif(rgbaFrames, width, height, {
    delayMs,
    maxColors: 76,
    onFrameEncoded(idx, total) {
      if (onProgress && idx % 6 === 0) {
        onProgress(0.78 + ((idx + 1) / total) * 0.2, `Encoding GIF ${idx + 1}/${total}...`);
      }
    },
  });

  const blob = new Blob([bytes], { type: 'image/gif' });
  const filename = `ascii-${state.species}-${width}x${height}.gif`;
  const sizeKb = Math.max(1, Math.round(bytes.byteLength / 1024));

  triggerDownload(blob, filename);
  return { blob, filename, sizeKb, byteLength: bytes.byteLength };
}

/**
 * Render and download a crisp 2x PNG snapshot (supports transparent background).
 */
export function exportPng(state, yaw = 0, pitch = null) {
  const baseDims = EXPORT_DIMENSIONS[state.exportSize] || EXPORT_DIMENSIONS.small;
  const width = baseDims.width >= 500 ? 1080 : 900;
  const height = baseDims.width >= 500 ? 720 : 900;

  const offCanvas = document.createElement('canvas');
  const offEngine = new AsciiEngine(offCanvas);
  offEngine.resize(width, height, 1, state.density);

  const wind = new WindSimulation();
  const { floral } = resolvePalettes(state);
  const captionColor = `rgba(${floral.edge[0]}, ${floral.edge[1]}, ${floral.edge[2]}, 0.96)`;

  renderScene(offEngine, state, {
    yaw,
    pitch: pitch !== null ? pitch : state.tiltX,
    roll: 0,
    bloom: state.bloom,
    time: 0,
    windTime: 0,
    loopT: 0.35,
    wind,
  });

  offEngine.flush({
    bgColor: state.bgColor,
    transparentBg: Boolean(state.exportTransparentPng),
    glowStrength: state.glow,
    caption: state.message,
    captionColor,
  });

  const filename = `ascii-${state.species}.png`;
  return new Promise((resolve, reject) => {
    offCanvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Failed to encode PNG'));
        return;
      }
      triggerDownload(blob, filename);
      resolve({ filename });
    }, 'image/png');
  });
}

/**
 * Compute output dimensions & timing for Animated GIF or Moving MP4 Video wallpapers.
 */
export function getAnimatedWallpaperSpec(presetKey, kind = 'video') {
  const base = WALLPAPER_DIMENSIONS[presetKey] || WALLPAPER_DIMENSIONS['pc-1080'];
  const maxDim = kind === 'gif' ? 720 : kind === 'video-wasm' ? 1280 : 1920;
  const rawMax = Math.max(base.width, base.height);
  const scale = rawMax > maxDim ? maxDim / rawMax : 1;
  const toEven = (v) => Math.max(2, Math.round((v * scale) / 2) * 2);
  return {
    width: toEven(base.width),
    height: toEven(base.height),
    isPhone: Boolean(base.isPhone),
    fps: kind === 'gif' ? 15 : 30,
  };
}

/**
 * Compute seamless periodic camera yaw & bloom for wallpaper loops.
 */
export function computeWallpaperAnimPose(t, animMode = 'gentle', startYaw = 0, baseBloom = 0.9) {
  const angle = t * TWO_PI;
  if (animMode === 'spin') {
    return { yaw: startYaw + angle, bloom: baseBloom };
  }
  if (animMode === 'bloom') {
    return {
      yaw: startYaw + Math.sin(angle) * 0.16,
      bloom: 0.04 + 0.96 * (0.5 - 0.5 * Math.cos(angle)),
    };
  }
  if (animMode === 'both') {
    return {
      yaw: startYaw + angle,
      bloom: 0.04 + 0.96 * (0.5 - 0.5 * Math.cos(angle)),
    };
  }
  // 'gentle': calm breathing sway ideal for an everyday desktop/phone live wallpaper
  return {
    yaw: startYaw + Math.sin(angle) * 0.28,
    bloom: baseBloom,
  };
}

/**
 * Shared wallpaper frame renderer with safe-zone framing, subtle radial vignette & proportional caption.
 */
function renderWallpaperFrame(offEngine, wpState, spec, frameParams, captionColor) {
  const { width, height, isPhone } = spec;
  renderScene(offEngine, wpState, {
    ...frameParams,
    centerYFracOverride: isPhone ? 0.58 : 0.52,
  });

  offEngine.flush({
    bgColor: wpState.bgColor,
    transparentBg: false,
    glowStrength: wpState.glow,
    caption: '',
  });

  const ctx = offEngine.ctx;
  if (!ctx) return;

  const cx = width * 0.5;
  const cy = height * (isPhone ? 0.56 : 0.50);
  const maxR = Math.hypot(width, height) * 0.62;
  const vig = ctx.createRadialGradient(cx, cy, maxR * 0.42, cx, cy, maxR);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.44)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, width, height);

  const trimmed = (wpState.message || '').trim();
  if (trimmed) {
    const capSize = Math.round(Math.min(width, height) * (isPhone ? 0.036 : 0.028));
    ctx.font = `600 ${capSize}px "SFMono-Regular", ui-monospace, Menlo, Monaco, Consolas, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = captionColor;
    const bottomMargin = isPhone ? height * 0.085 : height * 0.065;
    ctx.fillText(trimmed, width * 0.5, height - bottomMargin);
  }
}

/**
 * Render and download a high-resolution PC or Phone Wallpaper PNG with safe-zone framing & subtle vignette.
 */
export function exportWallpaper(state, yaw = 0, pitch = null) {
  const spec = WALLPAPER_DIMENSIONS[state.wallpaperPreset] || WALLPAPER_DIMENSIONS['pc-1080'];
  const { width, height, isPhone } = spec;

  const offCanvas = document.createElement('canvas');
  const offEngine = new AsciiEngine(offCanvas);
  // Crisp high-res ASCII density tailored to desktop monitors vs portrait phone lock screens
  const wpDensity = Math.max(0.75, Math.min(1.75, state.density * (isPhone ? 0.95 : 1.12)));
  offEngine.resize(width, height, 1, wpDensity);

  const wind = new WindSimulation();
  const { floral } = resolvePalettes(state);
  const captionColor = `rgba(${floral.edge[0]}, ${floral.edge[1]}, ${floral.edge[2]}, 0.92)`;

  const wpState = {
    ...state,
    zoom: Math.max(0.65, Math.min(1.5, state.zoom * (isPhone ? 0.92 : 0.96))),
  };

  renderWallpaperFrame(
    offEngine,
    wpState,
    spec,
    {
      yaw,
      pitch: pitch !== null ? pitch : state.tiltX,
      roll: 0,
      bloom: state.bloom,
      time: 0,
      windTime: 0,
      loopT: 0.35,
      wind,
    },
    captionColor
  );

  const filename = `ascii-${state.species}-wallpaper-${width}x${height}.png`;
  return new Promise((resolve, reject) => {
    offCanvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Failed to encode wallpaper PNG'));
        return;
      }
      triggerDownload(blob, filename);
      resolve({ filename, width, height });
    }, 'image/png');
  });
}

/**
 * Render and download a looping Animated Wallpaper GIF framed for PC or Phone.
 */
export async function exportAnimatedWallpaperGif(state, startYaw = 0, startPitch = null, onProgress = null) {
  const spec = getAnimatedWallpaperSpec(state.wallpaperPreset, 'gif');
  const { width, height, isPhone, fps } = spec;
  const totalFrames = 36;
  const delayMs = Math.round(1000 / fps);

  const offCanvas = document.createElement('canvas');
  const offEngine = new AsciiEngine(offCanvas);
  const wpDensity = Math.max(0.75, Math.min(1.5, state.density * (isPhone ? 0.95 : 1.05)));
  offEngine.resize(width, height, 1, wpDensity);

  const wind = new WindSimulation();
  const { floral } = resolvePalettes(state);
  const captionColor = `rgba(${floral.edge[0]}, ${floral.edge[1]}, ${floral.edge[2]}, 0.92)`;
  const pitch = startPitch !== null ? startPitch : state.tiltX;
  const animMode = state.wallpaperAnim || 'gentle';

  const wpState = {
    ...state,
    zoom: Math.max(0.65, Math.min(1.5, state.zoom * (isPhone ? 0.92 : 0.96))),
  };

  const rgbaFrames = [];
  for (let f = 0; f < totalFrames; f++) {
    const t = f / totalFrames;
    const angle = t * TWO_PI;
    const pose = computeWallpaperAnimPose(t, animMode, startYaw, state.bloom);

    renderWallpaperFrame(
      offEngine,
      wpState,
      spec,
      {
        yaw: pose.yaw,
        pitch,
        roll: 0,
        bloom: pose.bloom,
        time: t * 4.0,
        windTime: angle,
        loopT: t,
        wind,
      },
      captionColor
    );

    const imgData = offEngine.ctx.getImageData(0, 0, width, height);
    rgbaFrames.push(imgData.data);

    if (onProgress) {
      onProgress((f + 1) / totalFrames * 0.72, `Wallpaper frame ${f + 1}/${totalFrames}...`);
    }
    if (f % 2 === 1) await nextTick();
  }

  if (onProgress) onProgress(0.76, 'Quantizing wallpaper palette...');
  await nextTick();

  const bytes = encodeRgbaFramesToGif(rgbaFrames, width, height, {
    delayMs,
    maxColors: 72,
    onFrameEncoded(idx, total) {
      if (onProgress && idx % 6 === 0) {
        onProgress(0.78 + ((idx + 1) / total) * 0.20, `Encoding GIF ${idx + 1}/${total}...`);
      }
    },
  });

  const blob = new Blob([bytes], { type: 'image/gif' });
  const filename = `ascii-${state.species}-wallpaper-${width}x${height}.gif`;
  const sizeKb = Math.max(1, Math.round(bytes.byteLength / 1024));
  triggerDownload(blob, filename);
  return { blob, filename, sizeKb, width, height };
}

let hmeLoadPromise = null;

/**
 * Lazy-load the vendored single-threaded H.264 WASM encoder once per browser session.
 */
function loadWasmH264Encoder() {
  if (globalThis.HME?.createH264MP4Encoder) {
    return Promise.resolve(globalThis.HME);
  }
  if (hmeLoadPromise) return hmeLoadPromise;

  const src = new URL('./vendor/h264-mp4-encoder.web.js', import.meta.url).href;
  hmeLoadPromise = new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      hmeLoadPromise = null;
      reject(new Error('WASM H.264 encoder requires a browser document context'));
      return;
    }
    const existing = document.querySelector(`script[data-hme-src="${src}"]`);
    if (existing) {
      if (globalThis.HME?.createH264MP4Encoder) {
        resolve(globalThis.HME);
        return;
      }
      existing.addEventListener('load', () => {
        if (globalThis.HME?.createH264MP4Encoder) {
          resolve(globalThis.HME);
        } else {
          hmeLoadPromise = null;
          existing.remove();
          reject(new Error('H.264 encoder bundle loaded without HME global'));
        }
      }, { once: true });
      existing.addEventListener('error', () => {
        hmeLoadPromise = null;
        existing.remove();
        reject(new Error('Failed to load WASM H.264 encoder'));
      }, { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.dataset.hmeSrc = src;
    script.onload = () => {
      if (globalThis.HME?.createH264MP4Encoder) {
        resolve(globalThis.HME);
      } else {
        hmeLoadPromise = null;
        script.remove();
        reject(new Error('H.264 encoder bundle loaded without HME global'));
      }
    };
    script.onerror = () => {
      hmeLoadPromise = null;
      script.remove();
      reject(new Error('Failed to load vendored h264-mp4-encoder.web.js'));
    };
    document.head.appendChild(script);
  });
  return hmeLoadPromise;
}

function createWallpaperRenderContext(state, spec, densityCap, startPitch) {
  const { width, height, isPhone } = spec;
  const offCanvas = document.createElement('canvas');
  const offEngine = new AsciiEngine(offCanvas);
  const wpDensity = Math.max(0.75, Math.min(densityCap, state.density * (isPhone ? 0.95 : 1.08)));
  offEngine.resize(width, height, 1, wpDensity);

  const wind = new WindSimulation();
  const { floral } = resolvePalettes(state);
  const captionColor = `rgba(${floral.edge[0]}, ${floral.edge[1]}, ${floral.edge[2]}, 0.92)`;
  const pitch = startPitch !== null ? startPitch : state.tiltX;
  const wpState = {
    ...state,
    zoom: Math.max(0.65, Math.min(1.5, state.zoom * (isPhone ? 0.92 : 0.96))),
  };
  return { offCanvas, offEngine, wind, captionColor, pitch, wpState };
}

function drawAnimatedWallpaperFrame(renderCtx, spec, animMode, startYaw, baseBloom, f, totalFrames) {
  const t = f / totalFrames;
  const angle = t * TWO_PI;
  const pose = computeWallpaperAnimPose(t, animMode, startYaw, baseBloom);
  renderWallpaperFrame(
    renderCtx.offEngine,
    renderCtx.wpState,
    spec,
    {
      yaw: pose.yaw,
      pitch: renderCtx.pitch,
      roll: 0,
      bloom: pose.bloom,
      time: t * 4.0,
      windTime: angle,
      loopT: t,
      wind: renderCtx.wind,
    },
    renderCtx.captionColor
  );
}

async function findWebCodecsConfigForMode(width, height, fps, hardwareAcceleration) {
  for (const codec of MP4_H264_CODEC_CANDIDATES) {
    const candidate = {
      codec,
      width,
      height,
      bitrate: 6_000_000,
      framerate: fps,
      hardwareAcceleration,
      avc: { format: 'avc' },
    };
    try {
      const support = await VideoEncoder.isConfigSupported(candidate);
      if (support?.supported) {
        return { ...candidate, ...(support.config || {}), avc: { format: 'avc' } };
      }
    } catch {
      // Try next profile/level
    }
  }
  return null;
}

async function runWebCodecsPass(config, state, startYaw, startPitch, animMode, totalFrames, spec, hwMode, onProgress) {
  const { width, height, fps } = spec;
  const renderCtx = createWallpaperRenderContext(state, spec, 1.65, startPitch);
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: 'avc', width, height, frameRate: fps },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });

  let encoderError = null;
  let chunkCount = 0;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      chunkCount += 1;
      muxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  try {
    encoder.configure(config);
    const frameDurUs = Math.round(1_000_000 / fps);
    for (let f = 0; f < totalFrames; f++) {
      if (encoderError) throw encoderError;
      drawAnimatedWallpaperFrame(renderCtx, spec, animMode, startYaw, state.bloom, f, totalFrames);

      while (encoder.encodeQueueSize > 6) {
        if (encoderError) throw encoderError;
        await nextTick();
      }

      const timestamp = Math.round((f * 1_000_000) / fps);
      const frame = new VideoFrame(renderCtx.offCanvas, { timestamp, duration: frameDurUs });
      try {
        encoder.encode(frame, { keyFrame: f === 0 || f % (fps * 2) === 0 });
      } finally {
        frame.close();
      }

      if (encoderError) throw encoderError;
      if (onProgress && f % 4 === 0) {
        onProgress(0.05 + ((f + 1) / totalFrames) * 0.88, `Encoding MP4 ${f + 1}/${totalFrames}...`);
      }
      if (f % 3 === 2) await nextTick();
    }

    await encoder.flush();
    if (encoderError) throw encoderError;
    muxer.finalize();
    const mp4Bytes = new Uint8Array(target.buffer);
    if (chunkCount === 0 || !isValidMp4Buffer(mp4Bytes)) {
      throw new Error('WebCodecs emitted an empty or invalid MP4 buffer');
    }
    return {
      mp4Bytes,
      width,
      height,
      encoderBackend: hwMode === 'prefer-software' ? 'webcodecs-sw' : 'webcodecs',
    };
  } finally {
    try {
      if (encoder.state !== 'closed') encoder.close();
    } catch {
      // Ignore cleanup errors
    }
  }
}

async function encodeWallpaperWithWebCodecsMp4(state, startYaw, startPitch, animMode, totalFrames, spec, onProgress) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    throw new Error('WebCodecs VideoEncoder unavailable');
  }
  const { width, height, fps } = spec;
  let lastError = null;
  for (const hwMode of ['no-preference', 'prefer-software']) {
    const config = await findWebCodecsConfigForMode(width, height, fps, hwMode);
    if (!config) continue;
    try {
      return await runWebCodecsPass(
        config,
        state,
        startYaw,
        startPitch,
        animMode,
        totalFrames,
        spec,
        hwMode,
        onProgress
      );
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('No supported WebCodecs H.264 configuration found');
}

async function encodeWallpaperWithWasmH264Mp4(state, startYaw, startPitch, animMode, totalFrames, onProgress) {
  if (onProgress) onProgress(0.03, 'Loading universal H.264 MP4 encoder...');
  const HME = await loadWasmH264Encoder();
  const spec = getAnimatedWallpaperSpec(state.wallpaperPreset, 'video-wasm');
  const { width, height, fps } = spec;
  const renderCtx = createWallpaperRenderContext(state, spec, 1.55, startPitch);

  const encoder = await HME.createH264MP4Encoder();
  const outName = `ascii-wp-${Date.now()}.mp4`;
  try {
    encoder.outputFilename = outName;
    encoder.width = width;
    encoder.height = height;
    encoder.frameRate = fps;
    encoder.quantizationParameter = 20;
    encoder.speed = 6;
    encoder.groupOfPictures = fps * 2;
    encoder.initialize();

    for (let f = 0; f < totalFrames; f++) {
      drawAnimatedWallpaperFrame(renderCtx, spec, animMode, startYaw, state.bloom, f, totalFrames);
      const imgData = renderCtx.offEngine.ctx.getImageData(0, 0, width, height);
      encoder.addFrameRgba(imgData.data);
      if (onProgress && f % 3 === 0) {
        onProgress(0.06 + ((f + 1) / totalFrames) * 0.88, `Encoding MP4 (WASM) ${f + 1}/${totalFrames}...`);
      }
      await nextTick();
    }

    if (onProgress) onProgress(0.96, 'Finalizing .mp4 video...');
    encoder.finalize();
    // Copy encoded MP4 bytes out of Emscripten heap before deleting the encoder instance
    const mp4Bytes = new Uint8Array(encoder.FS.readFile(encoder.outputFilename));
    try {
      encoder.FS.unlink(encoder.outputFilename);
    } catch {
      // Ignore temporary VFS cleanup errors
    }
    if (!isValidMp4Buffer(mp4Bytes)) {
      throw new Error('WASM H.264 encoder emitted an invalid MP4 buffer');
    }
    return {
      mp4Bytes,
      width,
      height,
      encoderBackend: 'wasm-h264',
    };
  } finally {
    try {
      encoder.delete();
    } catch {
      // Ignore cleanup errors
    }
  }
}

/**
 * Render and download a smooth 30 fps Moving Live Wallpaper H.264 MP4 video across all browsers.
 */
export async function exportMovingWallpaperVideo(state, startYaw = 0, startPitch = null, onProgress = null) {
  if (typeof HTMLCanvasElement === 'undefined') {
    throw new Error('Video export requires a browser canvas context');
  }

  const spec = getAnimatedWallpaperSpec(state.wallpaperPreset, 'video');
  const animMode = state.wallpaperAnim || 'gentle';
  const durationSec = animMode === 'both' ? 8 : 6;
  const totalFrames = durationSec * spec.fps;

  const forceWasm =
    typeof globalThis.location !== 'undefined' &&
    new URLSearchParams(globalThis.location.search || '').get('mp4backend') === 'wasm';

  let encoded = null;
  if (forceWasm) {
    encoded = await encodeWallpaperWithWasmH264Mp4(
      state,
      startYaw,
      startPitch,
      animMode,
      totalFrames,
      onProgress
    );
  } else {
    try {
      encoded = await encodeWallpaperWithWebCodecsMp4(
        state,
        startYaw,
        startPitch,
        animMode,
        totalFrames,
        spec,
        onProgress
      );
    } catch (webCodecsErr) {
      console.warn('WebCodecs H.264 MP4 unavailable; falling back to universal WASM H.264:', webCodecsErr);
      encoded = await encodeWallpaperWithWasmH264Mp4(
        state,
        startYaw,
        startPitch,
        animMode,
        totalFrames,
        onProgress
      );
    }
  }

  if (onProgress) onProgress(0.98, 'Preparing .mp4 download...');
  const { mp4Bytes, width, height, encoderBackend } = encoded;
  const blob = new Blob([mp4Bytes], { type: 'video/mp4' });
  const filename = `ascii-${state.species}-live-wallpaper-${width}x${height}.mp4`;
  const sizeKb = Math.max(1, Math.round(blob.size / 1024));
  triggerDownload(blob, filename);
  return { blob, filename, sizeKb, width, height, ext: 'mp4', encoderBackend };
}

/**
 * Format current ASCII frame buffer with optional centered gift message.
 */
function buildFormattedAscii(engine, message) {
  const art = engine.toPlainText();
  const trimmed = (message || '').trim();
  if (!trimmed) return art;
  const lines = art.split('\n');
  const maxLen = lines.reduce((m, l) => Math.max(m, l.length), trimmed.length);
  const pad = Math.max(0, Math.floor((maxLen - trimmed.length) / 2));
  return `${art}\n\n${' '.repeat(pad)}${trimmed}\n`;
}

/**
 * Copy current ASCII frame to clipboard.
 */
export async function copyAsciiText(engine, message = '') {
  const text = buildFormattedAscii(engine, message);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(text);
  } else {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  }
  return text;
}

/**
 * Download current ASCII frame as a .txt file.
 */
export function downloadAsciiText(engine, species = 'flower', message = '') {
  const text = buildFormattedAscii(engine, message);
  const filename = `ascii-${species}.txt`;
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  triggerDownload(blob, filename);
  return { filename, text };
}
