/**
 * Multi-Format Exporter for ASCII Media Converter:
 * - Compact looping GIF (vendored gifenc.esm.js with single global quantized palette)
 * - Universal H.264 MP4 (Tier 1 WebCodecs + mp4-muxer, Tier 2 vendored WASM H.264)
 * - High-res PNG (1x / 2x, optional transparent background)
 * - Vector SVG (grouped per-color <tspan> runs)
 * - Plain Unicode Text (.txt & clipboard)
 */

import { GIFEncoder, quantize, applyPalette } from '../vendor/gifenc.esm.js';
import { Muxer, ArrayBufferTarget } from '../vendor/mp4-muxer.mjs';
import {
  MP4_H264_CODEC_CANDIDATES,
  isValidMp4Buffer,
} from '../exporter.js';
import { convertFrameToAscii, gridToPlainText } from './engines.js';
import { applyCutoutMaskToRgba } from './selection.js';
import {
  renderCompositeFrame,
  rgbaFrameToCanvas,
  resolveBgColor,
  MONO_FONT_STACK,
} from './renderer.js';
import {
  getBloomTimelineSpec,
  evaluateBloomPhase,
  bakeBloomLayers,
  drawBloomFrameToCanvas,
} from './colorBloom.js';

function maskFrameRgbaIfNeeded(rgba, width, height, state, mask) {
  if (
    state.maskEnabled &&
    mask &&
    mask.hasStroke &&
    (state.maskMode === 'keep-only' || state.maskMode === 'remove')
  ) {
    const alphaBuf = mask.getAlphaBuffer();
    if (alphaBuf) {
      return applyCutoutMaskToRgba(rgba, width, height, alphaBuf, mask.width, mask.height, state.maskMode);
    }
  }
  return rgba;
}

function nextTick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Streaming, UI-yielding GIF encoder that never retains all full-resolution RGBA frames in RAM.
 */
export async function encodeFramesToGifStreaming(frameCount, renderFrameRgbaAt, width, height, opts = {}) {
  if (!frameCount || frameCount <= 0) {
    throw new Error('encodeFramesToGifStreaming requires at least one frame');
  }
  const delayMs = opts.delayMs ?? 67;
  const maxColors = Math.max(16, Math.min(256, opts.maxColors ?? 80));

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
    await nextTick();
  }

  if (opts.onProgress) opts.onProgress(0.2, 'Quantizing palette...');
  await nextTick();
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
    if (i % 2 === 1) await nextTick();
  }

  gif.finish();
  return gif.bytes();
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

function baseStem(name) {
  const clean = (name || 'ascii').replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return clean || 'ascii';
}

/**
 * Compute clean even output pixel dimensions for GIF/MP4/PNG export matching source aspect ratio.
 */
export function computeExportDimensions(srcW, srcH, maxDimSetting = '480') {
  const maxDim =
    maxDimSetting === '1x'
      ? Math.max(srcW, srcH)
      : Math.max(120, Math.min(1920, Number(maxDimSetting) || 480));
  const rawMax = Math.max(srcW, srcH);
  const scale = rawMax > maxDim ? maxDim / rawMax : 1;
  const toEven = (v) => Math.max(16, Math.round((v * scale) / 2) * 2);
  return {
    width: toEven(srcW),
    height: toEven(srcH),
  };
}

function selectSteppedFrames(frames, step = 1) {
  const s = Math.max(1, Math.round(step || 1));
  const out = [];
  for (let i = 0; i < frames.length; i += s) {
    out.push({
      rgba: frames[i].rgba,
      delayMs: Math.round(frames[i].delayMs * s),
    });
  }
  return out.length > 0 ? out : frames.slice(0, 1);
}

/**
 * Export crisp 1x or 2x PNG snapshot of the current frame.
 */
export function exportConvertedPng(media, frameIndex, state, opts = {}) {
  const scale = state.exportPngScale === 1 ? 1 : 2;
  const baseMax = Math.min(1080, Math.max(480, Math.max(media.width, media.height)));
  const dims = computeExportDimensions(media.width, media.height, String(baseMax));
  const width = dims.width * scale;
  const height = dims.height * scale;

  const srcIdx = media.frames.length <= 1 ? 0 : Math.min(frameIndex, media.frames.length - 1);
  const frame = media.frames[srcIdx];
  const srcCanvas = rgbaFrameToCanvas(frame.rgba, media.width, media.height);
  const outCanvas = document.createElement('canvas');
  outCanvas.width = width;
  outCanvas.height = height;
  const ctx = outCanvas.getContext('2d');

  if (state.bloomEnabled && opts.bloom) {
    const spec = getBloomTimelineSpec(state);
    const bIdx = Math.max(0, Math.min(spec.frameCount - 1, opts.bloom.frameIndex ?? frameIndex));
    const phase = evaluateBloomPhase((bIdx * spec.delayMs) / 1000, state);
    const layers = bakeBloomLayers(width, height, frame.rgba, media.width, media.height, srcCanvas, state, {
      cellAspect: opts.cellAspect,
      autoBounds: opts.autoBounds,
      mask: opts.mask,
      targetMask: opts.bloom.targetMask || null,
      blockMask: opts.bloom.blockMask || null,
      transparentBg: Boolean(state.exportTransparent),
    });
    const scratch = document.createElement('canvas');
    drawBloomFrameToCanvas(ctx, width, height, layers, opts.bloom.arrival, phase, state, opts.bloom.seeds, scratch);
  } else {
    const maskedRgba = maskFrameRgbaIfNeeded(frame.rgba, media.width, media.height, state, opts.mask);
    const grid = convertFrameToAscii(maskedRgba, media.width, media.height, state, {
      cellAspect: opts.cellAspect,
      autoBounds: opts.autoBounds,
    });

    renderCompositeFrame(ctx, width, height, grid, srcCanvas, state, {
      transparentBg: Boolean(state.exportTransparent),
      mask: opts.mask,
    });
  }

  const filename = `${baseStem(media.name)}-${state.bloomEnabled ? 'bloom' : 'ascii'}.png`;
  return new Promise((resolve, reject) => {
    outCanvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Failed to encode PNG'));
        return;
      }
      triggerDownload(blob, filename);
      resolve({ filename, width, height, byteLength: blob.size });
    }, 'image/png');
  });
}

/**
 * Render the current frame as a crisp PNG and write it directly to the system clipboard.
 */
export async function copyConvertedPng(media, frameIndex, state, opts = {}) {
  if (!navigator.clipboard || !navigator.clipboard.write || typeof ClipboardItem === 'undefined') {
    throw new Error('Image clipboard API unavailable in this browser');
  }
  const scale = state.exportPngScale === 1 ? 1 : 2;
  const baseMax = Math.min(1080, Math.max(480, Math.max(media.width, media.height)));
  const dims = computeExportDimensions(media.width, media.height, String(baseMax));
  const width = dims.width * scale;
  const height = dims.height * scale;

  const srcIdx = media.frames.length <= 1 ? 0 : Math.min(frameIndex, media.frames.length - 1);
  const frame = media.frames[srcIdx];
  const srcCanvas = rgbaFrameToCanvas(frame.rgba, media.width, media.height);
  const outCanvas = document.createElement('canvas');
  outCanvas.width = width;
  outCanvas.height = height;
  const ctx = outCanvas.getContext('2d');

  if (state.bloomEnabled && opts.bloom) {
    const spec = getBloomTimelineSpec(state);
    const bIdx = Math.max(0, Math.min(spec.frameCount - 1, opts.bloom.frameIndex ?? frameIndex));
    const phase = evaluateBloomPhase((bIdx * spec.delayMs) / 1000, state);
    const layers = bakeBloomLayers(width, height, frame.rgba, media.width, media.height, srcCanvas, state, {
      cellAspect: opts.cellAspect,
      autoBounds: opts.autoBounds,
      mask: opts.mask,
      targetMask: opts.bloom.targetMask || null,
      blockMask: opts.bloom.blockMask || null,
      transparentBg: Boolean(state.exportTransparent),
    });
    const scratch = document.createElement('canvas');
    drawBloomFrameToCanvas(ctx, width, height, layers, opts.bloom.arrival, phase, state, opts.bloom.seeds, scratch);
  } else {
    const maskedRgba = maskFrameRgbaIfNeeded(frame.rgba, media.width, media.height, state, opts.mask);
    const grid = convertFrameToAscii(maskedRgba, media.width, media.height, state, {
      cellAspect: opts.cellAspect,
      autoBounds: opts.autoBounds,
    });

    renderCompositeFrame(ctx, width, height, grid, srcCanvas, state, {
      transparentBg: Boolean(state.exportTransparent),
      mask: opts.mask,
    });
  }

  const blob = await new Promise((resolve, reject) => {
    outCanvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Failed to encode PNG'))), 'image/png');
  });
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  return { width, height, byteLength: blob.size };
}

/**
 * Export compact animated (or single-frame) GIF using streaming global palette quantization
 * (prevents OOM on long Color Bloom exports and keeps the UI responsive).
 */
export async function exportConvertedGif(media, state, opts = {}, onProgress = null) {
  // Cap GIF 1x at 960px to keep GIF file sizes and memory bounded on large phone photos
  const gifScaleSetting =
    state.exportGifScale === '1x'
      ? String(Math.min(960, Math.max(media.width, media.height)))
      : state.exportGifScale;
  const dims = computeExportDimensions(media.width, media.height, gifScaleSetting);
  const { width, height } = dims;
  const step = Math.max(1, Math.round(state.frameStep || 1));
  const stepped = selectSteppedFrames(media.frames, step);
  const rate = Math.max(0.25, Math.min(2.5, state.playbackRate || 1.0));
  const avgDelayMs = Math.max(
    20,
    Math.round(
      stepped.reduce((acc, f) => acc + f.delayMs / rate, 0) / Math.max(1, stepped.length)
    )
  );

  const outCanvas = document.createElement('canvas');
  outCanvas.width = width;
  outCanvas.height = height;
  const ctx = outCanvas.getContext('2d', { willReadFrequently: true });
  const srcCanvas = document.createElement('canvas');
  const maxColors = Math.max(16, Math.min(256, Number(state.exportGifColors) || 64));

  let totalFrames = stepped.length;
  let effectiveDelayMs = avgDelayMs;
  let renderFrameRgbaAt;

  if (state.bloomEnabled && opts.bloom) {
    const spec = getBloomTimelineSpec(state);
    effectiveDelayMs = spec.delayMs;
    totalFrames = spec.frameCount;
    const scratch = document.createElement('canvas');
    const isStatic = media.frames.length === 1;
    const layerCache = new Map();

    const getLayersForSrc = (srcIdx) => {
      let cached = layerCache.get(srcIdx);
      if (!cached) {
        const f = media.frames[srcIdx];
        rgbaFrameToCanvas(f.rgba, media.width, media.height, srcCanvas);
        cached = bakeBloomLayers(width, height, f.rgba, media.width, media.height, srcCanvas, state, {
          cellAspect: opts.cellAspect,
          autoBounds: opts.autoBounds,
          mask: opts.mask,
          targetMask: opts.bloom.targetMask || null,
          blockMask: opts.bloom.blockMask || null,
        });
        if (layerCache.size > 12) layerCache.clear();
        layerCache.set(srcIdx, cached);
      }
      return cached;
    };

    if (isStatic) getLayersForSrc(0);

    renderFrameRgbaAt = (i) => {
      const srcIdx = isStatic ? 0 : (i * step) % media.frames.length;
      const layers = getLayersForSrc(srcIdx);
      const arrival =
        !isStatic && opts.bloom.getArrivalForSource
          ? opts.bloom.getArrivalForSource(srcIdx)
          : opts.bloom.arrival;
      const phase = evaluateBloomPhase((i * spec.delayMs) / 1000, state);
      drawBloomFrameToCanvas(ctx, width, height, layers, arrival, phase, state, opts.bloom.seeds, scratch);
      return ctx.getImageData(0, 0, width, height).data;
    };
  } else {
    renderFrameRgbaAt = (i) => {
      const f = stepped[i];
      const maskedRgba = maskFrameRgbaIfNeeded(f.rgba, media.width, media.height, state, opts.mask);
      const grid = convertFrameToAscii(maskedRgba, media.width, media.height, state, {
        cellAspect: opts.cellAspect,
        autoBounds: opts.autoBounds,
      });
      rgbaFrameToCanvas(f.rgba, media.width, media.height, srcCanvas);
      renderCompositeFrame(ctx, width, height, grid, srcCanvas, state, {
        transparentBg: false,
        mask: opts.mask,
      });
      return ctx.getImageData(0, 0, width, height).data;
    };
  }

  const bytes = await encodeFramesToGifStreaming(totalFrames, renderFrameRgbaAt, width, height, {
    delayMs: effectiveDelayMs,
    maxColors,
    onProgress,
  });

  const blob = new Blob([bytes], { type: 'image/gif' });
  const filename = `${baseStem(media.name)}-${state.bloomEnabled ? 'bloom' : 'ascii'}-${width}x${height}.gif`;
  const sizeKb = Math.max(1, Math.round(bytes.byteLength / 1024));
  triggerDownload(blob, filename);
  return { blob, filename, sizeKb, width, height };
}

let _hmeLoadPromise = null;
function loadWasmH264() {
  if (globalThis.HME?.createH264MP4Encoder) return Promise.resolve(globalThis.HME);
  if (_hmeLoadPromise) return _hmeLoadPromise;
  const src = new URL('../vendor/h264-mp4-encoder.web.js', import.meta.url).href;
  _hmeLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => {
      if (globalThis.HME?.createH264MP4Encoder) resolve(globalThis.HME);
      else {
        _hmeLoadPromise = null;
        script.remove();
        reject(new Error('WASM H.264 bundle loaded without HME global'));
      }
    };
    script.onerror = () => {
      _hmeLoadPromise = null;
      script.remove();
      reject(new Error('Failed to load h264-mp4-encoder.web.js'));
    };
    document.head.appendChild(script);
  });
  return _hmeLoadPromise;
}

/**
 * Export universal H.264 MP4 video (Tier 1 WebCodecs + mp4-muxer, Tier 2 WASM H.264 fallback).
 */
export async function exportConvertedMp4(media, state, opts = {}, onProgress = null) {
  const rawStepped = selectSteppedFrames(media.frames, state.frameStep);
  const step = Math.max(1, Math.round(state.frameStep || 1));
  const bloomActive = Boolean(state.bloomEnabled && opts.bloom);
  const bloomSpec = bloomActive ? getBloomTimelineSpec(state) : null;
  const rate = Math.max(0.25, Math.min(2.5, state.playbackRate || 1.0));
  const avgDelayMs = Math.max(
    33,
    Math.round(rawStepped.reduce((a, f) => a + f.delayMs / rate, 0) / rawStepped.length)
  );
  const fps = bloomSpec ? bloomSpec.fps : Math.max(6, Math.min(30, Math.round(1000 / avgDelayMs)));
  const sequence = bloomSpec
    ? Array.from({ length: bloomSpec.frameCount }, (_, i) =>
        media.frames[media.frames.length <= 1 ? 0 : (i * step) % media.frames.length]
      )
    : rawStepped.length === 1
      ? Array.from({ length: fps * 2 }, () => rawStepped[0])
      : rawStepped;

  const targetMax = state.exportGifScale === '1x' ? 1280 : Math.min(1280, Math.max(360, Number(state.exportGifScale) || 720));
  const { width, height } = computeExportDimensions(media.width, media.height, String(targetMax));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = width;
  outCanvas.height = height;
  const ctx = outCanvas.getContext('2d', { willReadFrequently: true });
  const srcCanvas = document.createElement('canvas');
  const bloomScratch = bloomActive ? document.createElement('canvas') : null;
  let cachedBloomLayers = null;
  if (bloomActive && media.frames.length === 1) {
    rgbaFrameToCanvas(media.frames[0].rgba, media.width, media.height, srcCanvas);
    cachedBloomLayers = bakeBloomLayers(width, height, media.frames[0].rgba, media.width, media.height, srcCanvas, state, {
      cellAspect: opts.cellAspect,
      autoBounds: opts.autoBounds,
      mask: opts.mask,
      targetMask: opts.bloom.targetMask || null,
      blockMask: opts.bloom.blockMask || null,
    });
  }

  const drawFrameAt = (index) => {
    const f = sequence[index];
    if (bloomActive && bloomSpec) {
      const srcIdx = media.frames.length <= 1 ? 0 : (index * step) % media.frames.length;
      let layers = cachedBloomLayers;
      if (!layers) {
        rgbaFrameToCanvas(f.rgba, media.width, media.height, srcCanvas);
        layers = bakeBloomLayers(width, height, f.rgba, media.width, media.height, srcCanvas, state, {
          cellAspect: opts.cellAspect,
          autoBounds: opts.autoBounds,
          mask: opts.mask,
          targetMask: opts.bloom.targetMask || null,
          blockMask: opts.bloom.blockMask || null,
        });
      }
      const arrival =
        media.frames.length > 1 && opts.bloom.getArrivalForSource
          ? opts.bloom.getArrivalForSource(srcIdx)
          : opts.bloom.arrival;
      const phase = evaluateBloomPhase((index * bloomSpec.delayMs) / 1000, state);
      drawBloomFrameToCanvas(ctx, width, height, layers, arrival, phase, state, opts.bloom.seeds, bloomScratch);
      return;
    }
    const maskedRgba = maskFrameRgbaIfNeeded(f.rgba, media.width, media.height, state, opts.mask);
    const grid = convertFrameToAscii(maskedRgba, media.width, media.height, state, {
      cellAspect: opts.cellAspect,
      autoBounds: opts.autoBounds,
    });
    rgbaFrameToCanvas(f.rgba, media.width, media.height, srcCanvas);
    renderCompositeFrame(ctx, width, height, grid, srcCanvas, state, {
      transparentBg: false,
      mask: opts.mask,
    });
  };

  let mp4Bytes = null;

  // Tier 1: WebCodecs + mp4-muxer
  if (typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined') {
    try {
      let chosenConfig = null;
      for (const hw of ['no-preference', 'prefer-software']) {
        for (const codec of MP4_H264_CODEC_CANDIDATES) {
          const cand = { codec, width, height, bitrate: 4_000_000, framerate: fps, hardwareAcceleration: hw, avc: { format: 'avc' } };
          try {
            const sup = await VideoEncoder.isConfigSupported(cand);
            if (sup?.supported) {
              chosenConfig = { ...cand, ...(sup.config || {}), avc: { format: 'avc' } };
              break;
            }
          } catch {
            // Try next candidate
          }
        }
        if (chosenConfig) break;
      }

      if (chosenConfig) {
        const target = new ArrayBufferTarget();
        const muxer = new Muxer({
          target,
          video: { codec: 'avc', width, height, frameRate: fps },
          fastStart: 'in-memory',
          firstTimestampBehavior: 'offset',
        });
        let encErr = null;
        let chunks = 0;
        const encoder = new VideoEncoder({
          output: (chunk, meta) => {
            chunks++;
            muxer.addVideoChunk(chunk, meta);
          },
          error: (e) => {
            encErr = e instanceof Error ? e : new Error(String(e));
          },
        });
        try {
          encoder.configure(chosenConfig);
          const durUs = Math.round(1_000_000 / fps);
          for (let i = 0; i < sequence.length; i++) {
            if (encErr) throw encErr;
            drawFrameAt(i);
            while (encoder.encodeQueueSize > 6) await nextTick();
            const frame = new VideoFrame(outCanvas, { timestamp: Math.round((i * 1_000_000) / fps), duration: durUs });
            try {
              encoder.encode(frame, { keyFrame: i === 0 || i % (fps * 2) === 0 });
            } finally {
              frame.close();
            }
            if (onProgress && i % 2 === 0) {
              onProgress(0.05 + ((i + 1) / sequence.length) * 0.88, `Encoding MP4 ${i + 1}/${sequence.length}...`);
            }
            if (i % 3 === 2) await nextTick();
          }
          await encoder.flush();
          if (encErr) throw encErr;
          muxer.finalize();
          const buf = new Uint8Array(target.buffer);
          if (chunks > 0 && isValidMp4Buffer(buf)) mp4Bytes = buf;
        } finally {
          try {
            if (encoder.state !== 'closed') encoder.close();
          } catch {
            // ignore
          }
        }
      }
    } catch {
      mp4Bytes = null;
    }
  }

  // Tier 2: Universal WASM H.264 fallback (Firefox/Safari without WebCodecs H.264)
  if (!mp4Bytes) {
    if (onProgress) onProgress(0.04, 'Loading H.264 encoder...');
    const HME = await loadWasmH264();
    const enc = await HME.createH264MP4Encoder();
    const outName = `conv-${Date.now()}.mp4`;
    try {
      enc.outputFilename = outName;
      enc.width = width;
      enc.height = height;
      enc.frameRate = fps;
      enc.quantizationParameter = 20;
      enc.speed = 6;
      enc.groupOfPictures = fps * 2;
      enc.initialize();

      for (let i = 0; i < sequence.length; i++) {
        drawFrameAt(i);
        enc.addFrameRgba(ctx.getImageData(0, 0, width, height).data);
        if (onProgress && i % 2 === 0) {
          onProgress(0.08 + ((i + 1) / sequence.length) * 0.86, `Encoding MP4 (WASM) ${i + 1}/${sequence.length}...`);
        }
        await nextTick();
      }
      if (onProgress) onProgress(0.96, 'Finalizing .mp4...');
      enc.finalize();
      const buf = new Uint8Array(enc.FS.readFile(enc.outputFilename));
      try {
        enc.FS.unlink(enc.outputFilename);
      } catch {
        // ignore
      }
      if (!isValidMp4Buffer(buf)) throw new Error('WASM MP4 output invalid');
      mp4Bytes = buf;
    } finally {
      try {
        enc.delete();
      } catch {
        // ignore
      }
    }
  }

  const blob = new Blob([mp4Bytes], { type: 'video/mp4' });
  const filename = `${baseStem(media.name)}-${bloomActive ? 'bloom' : 'ascii'}-${width}x${height}.mp4`;
  const sizeKb = Math.max(1, Math.round(blob.size / 1024));
  triggerDownload(blob, filename);
  return { blob, filename, sizeKb, width, height };
}

function escapeXml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Build a compact, infinitely scalable vector SVG from an AsciiGrid
 * by grouping consecutive characters of the same quantized color into <tspan> runs.
 */
export function buildAsciiSvg(grid, state, opts = {}) {
  const cellW = 7.2;
  const cellH = 12.8;
  const width = Math.ceil(grid.cols * cellW);
  const height = Math.ceil(grid.rows * cellH);
  const bgColor = resolveBgColor(state);
  const transparent = Boolean(opts.transparentBg);

  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
  ];
  if (!transparent) {
    lines.push(`  <rect width="100%" height="100%" fill="${escapeXml(bgColor)}" />`);
  }
  lines.push(
    `  <g font-family="${escapeXml(MONO_FONT_STACK)}" font-size="11.5" font-weight="600" xml:space="preserve">`
  );

  for (let r = 0; r < grid.rows; r++) {
    const off = r * grid.cols;
    const y = (r * cellH + cellH * 0.78).toFixed(1);
    let spans = '';
    let runColor = null;
    let runText = '';
    let runStartCol = 0;

    const flushRun = () => {
      if (!runText || !runColor) return;
      const x = (runStartCol * cellW).toFixed(1);
      spans += `<tspan x="${x}" fill="${runColor}">${escapeXml(runText)}</tspan>`;
      runText = '';
    };

    for (let c = 0; c < grid.cols; c++) {
      const idx = off + c;
      if (!grid.visible[idx]) {
        flushRun();
        runColor = null;
        continue;
      }
      const qr = Math.min(255, (grid.r[idx] >> 3) * 8 + 4);
      const qg = Math.min(255, (grid.g[idx] >> 3) * 8 + 4);
      const qb = Math.min(255, (grid.b[idx] >> 3) * 8 + 4);
      const colCss = `rgb(${qr},${qg},${qb})`;
      const ch = String.fromCodePoint(grid.codes[idx]);

      if (colCss === runColor) {
        runText += ch;
      } else {
        flushRun();
        runColor = colCss;
        runStartCol = c;
        runText = ch;
      }
    }
    flushRun();
    if (spans) {
      lines.push(`    <text y="${y}">${spans}</text>`);
    }
  }

  lines.push('  </g>');
  lines.push('</svg>');
  return lines.join('\n');
}

export function exportConvertedSvg(media, frameIndex, state, opts = {}) {
  const frame = media.frames[Math.min(frameIndex, media.frames.length - 1)];
  const maskedRgba = maskFrameRgbaIfNeeded(frame.rgba, media.width, media.height, state, opts.mask);
  const grid = convertFrameToAscii(maskedRgba, media.width, media.height, state, {
    cellAspect: opts.cellAspect,
    autoBounds: opts.autoBounds,
  });
  const svg = buildAsciiSvg(grid, state, { transparentBg: Boolean(state.exportTransparent) });
  const filename = `${baseStem(media.name)}-ascii.svg`;
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  triggerDownload(blob, filename);
  return { filename, byteLength: blob.size };
}

export async function copyConvertedText(grid) {
  const text = gridToPlainText(grid);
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

export function downloadConvertedText(grid, mediaName) {
  const text = gridToPlainText(grid);
  const filename = `${baseStem(mediaName)}-ascii.txt`;
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  triggerDownload(blob, filename);
  return { filename, text };
}
