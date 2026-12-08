/**
 * Universal Client-Side Media Decoder for Static Images, Animated GIFs (omggif + disposal), and Short Videos.
 */

import { GifReader } from '../vendor/omggif.mjs';

/**
 * Decode an animated or static GIF89a/87a binary into full composited RGBA frames.
 * Properly implements GIF disposal methods 0/1 (keep), 2 (restore background), and 3 (restore previous).
 *
 * @param {Uint8Array} bytes
 * @param {{ maxFrames?: number }} [opts]
 * @returns {{ kind: 'gif'|'image', width: number, height: number, frames: Array<{ rgba: Uint8ClampedArray, delayMs: number }> }}
 */
export function decodeGifBuffer(bytes, opts = {}) {
  const maxFrames = Math.max(1, Math.min(360, opts.maxFrames ?? 240));
  const reader = new GifReader(bytes);
  const width = reader.width;
  const height = reader.height;
  const rawCount = reader.numFrames();
  if (rawCount <= 0 || width <= 0 || height <= 0) {
    throw new Error('GIF contains no decodable frames');
  }

  const totalPixels = width * height * 4;
  const canvasBuf = new Uint8ClampedArray(totalPixels);
  const prevBuf = new Uint8ClampedArray(totalPixels);
  const frames = [];

  const frameLimit = Math.min(rawCount, maxFrames);
  for (let i = 0; i < frameLimit; i++) {
    const info = reader.frameInfo(i);
    if (info.disposal === 3) {
      prevBuf.set(canvasBuf);
    }

    reader.decodeAndBlitFrameRGBA(i, canvasBuf);

    const delayCs = info.delay > 0 ? info.delay : 8;
    const delayMs = Math.max(20, Math.min(5000, delayCs * 10));
    frames.push({
      rgba: new Uint8ClampedArray(canvasBuf),
      delayMs,
    });

    if (info.disposal === 2) {
      const x0 = Math.max(0, info.x);
      const y0 = Math.max(0, info.y);
      const x1 = Math.min(width, info.x + info.width);
      const y1 = Math.min(height, info.y + info.height);
      for (let y = y0; y < y1; y++) {
        let rowOff = (y * width + x0) * 4;
        for (let x = x0; x < x1; x++) {
          canvasBuf[rowOff] = 0;
          canvasBuf[rowOff + 1] = 0;
          canvasBuf[rowOff + 2] = 0;
          canvasBuf[rowOff + 3] = 0;
          rowOff += 4;
        }
      }
    } else if (info.disposal === 3) {
      canvasBuf.set(prevBuf);
    }
  }

  return {
    kind: frames.length > 1 ? 'gif' : 'image',
    width,
    height,
    frames,
  };
}

function isGifBytes(bytes) {
  return (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  );
}

async function decodeStaticImageFile(file, maxDim = 1400) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image file'));
      el.src = url;
    });

    const rawW = img.naturalWidth || img.width;
    const rawH = img.naturalHeight || img.height;
    if (!rawW || !rawH) throw new Error('Image has zero dimensions');

    const scale = Math.max(rawW, rawH) > maxDim ? maxDim / Math.max(rawW, rawH) : 1;
    const width = Math.max(1, Math.round(rawW * scale));
    const height = Math.max(1, Math.round(rawH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, width, height);
    const data = ctx.getImageData(0, 0, width, height).data;

    return {
      kind: 'image',
      name: file.name || 'image',
      width,
      height,
      frames: [{ rgba: new Uint8ClampedArray(data), delayMs: 100 }],
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function decodeVideoFile(file, opts = {}) {
  const maxDim = opts.maxDim ?? 720;
  const targetFps = opts.fps ?? 12;
  const maxFrames = opts.maxFrames ?? 96;
  const url = URL.createObjectURL(file);

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;

  try {
    await new Promise((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('Unsupported or unreadable video format'));
    });

    const rawW = video.videoWidth || 640;
    const rawH = video.videoHeight || 360;
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? Math.min(video.duration, 10) : 3;

    const scale = Math.max(rawW, rawH) > maxDim ? maxDim / Math.max(rawW, rawH) : 1;
    const width = Math.max(2, Math.round((rawW * scale) / 2) * 2);
    const height = Math.max(2, Math.round((rawH * scale) / 2) * 2);

    const frameCount = Math.max(1, Math.min(maxFrames, Math.round(duration * targetFps)));
    const delayMs = Math.max(20, Math.round((duration * 1000) / frameCount));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const frames = [];
    for (let i = 0; i < frameCount; i++) {
      const t = Math.min(Math.max(0, duration - 0.01), (i / frameCount) * duration);
      await new Promise((resolve) => {
        const onSeeked = () => {
          video.removeEventListener('seeked', onSeeked);
          resolve();
        };
        video.addEventListener('seeked', onSeeked, { once: true });
        video.currentTime = t;
      });
      ctx.drawImage(video, 0, 0, width, height);
      const data = ctx.getImageData(0, 0, width, height).data;
      frames.push({ rgba: new Uint8ClampedArray(data), delayMs });
      if (opts.onProgress) opts.onProgress((i + 1) / frameCount);
    }

    return {
      kind: 'video',
      name: file.name || 'video',
      width,
      height,
      frames,
    };
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

/**
 * Decode an uploaded or pasted browser File (PNG/JPG/WebP/GIF/MP4/WebM) into normalized RGBA frames.
 */
export async function decodeMediaFile(file, opts = {}) {
  const lower = (file.name || '').toLowerCase();
  if (file.type?.startsWith('video/') || /\.(mp4|webm|mov)$/.test(lower)) {
    return decodeVideoFile(file, opts);
  }

  const ab = await file.arrayBuffer();
  const bytes = new Uint8Array(ab);
  if (file.type === 'image/gif' || lower.endsWith('.gif') || isGifBytes(bytes)) {
    const decoded = decodeGifBuffer(bytes, opts);
    return { ...decoded, name: file.name || 'animation.gif' };
  }

  return decodeStaticImageFile(file, opts.maxDim ?? 1400);
}

/**
 * Synthesize a crisp 24-frame animated starter sample (shimmering lit sphere + ring)
 * so the converter is immediately live and testable before the user drops a file.
 */
export function createStarterSample(width = 240, height = 240, frameCount = 24) {
  const frames = [];
  const cx = width * 0.5;
  const cy = height * 0.5;
  const radius = Math.min(width, height) * 0.30;

  for (let f = 0; f < frameCount; f++) {
    const t = (f / frameCount) * Math.PI * 2;
    const rgba = new Uint8ClampedArray(width * height * 4);

    // Moving directional key light
    const lx = Math.cos(t) * 0.65;
    const ly = -0.45 + Math.sin(t) * 0.25;
    const lz = 0.72;
    const lLen = Math.hypot(lx, ly, lz);
    const nlx = lx / lLen;
    const nly = ly / lLen;
    const nlz = lz / lLen;

    const ringTilt = 0.42;
    const ct = Math.cos(t);
    const st = Math.sin(t);

    for (let y = 0; y < height; y++) {
      const dy = (y - cy) / radius;
      for (let x = 0; x < width; x++) {
        const dx = (x - cx) / radius;
        const idx = (y * width + x) * 4;
        const d2 = dx * dx + dy * dy;

        let r = 8;
        let g = 8;
        let b = 10;

        // Subtle outer orbital ring
        const rx = dx * ct - dy * st * 0.3;
        const ry = (dy + dx * 0.28 * st) / ringTilt;
        const rDist = Math.hypot(rx, ry);
        const onRing = Math.abs(rDist - 1.38) < 0.14;
        const ringFront = ry > 0;

        if (onRing && !ringFront) {
          const glow = 1 - Math.abs(rDist - 1.38) / 0.14;
          r = Math.round(60 + glow * 130);
          g = Math.round(130 + glow * 100);
          b = Math.round(190 + glow * 65);
        }

        if (d2 <= 1.0) {
          const nz = Math.sqrt(Math.max(0, 1 - d2));
          const diff = Math.max(0, dx * nlx + dy * nly + nz * nlz);
          const rim = Math.pow(1 - nz, 2.2) * 0.55;
          const spec = Math.pow(Math.max(0, diff), 8) * 0.65;
          const band = 0.5 + 0.5 * Math.sin((dx * ct + nz * st) * 6.0 + dy * 4.0);
          const shade = Math.min(1, 0.12 + diff * 0.82 + rim + spec);
          r = Math.min(255, Math.round((210 + band * 45) * shade + spec * 90));
          g = Math.min(255, Math.round((78 + band * 85) * shade + spec * 80));
          b = Math.min(255, Math.round((130 + (1 - band) * 95) * shade + spec * 95));
        }

        if (onRing && ringFront) {
          const glow = 1 - Math.abs(rDist - 1.38) / 0.14;
          r = Math.min(255, Math.round(115 + glow * 140));
          g = Math.min(255, Math.round(175 + glow * 80));
          b = Math.min(255, Math.round(215 + glow * 40));
        }

        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = 255;
      }
    }

    frames.push({ rgba, delayMs: 67 });
  }

  return {
    kind: 'gif',
    name: 'sample.gif',
    width,
    height,
    frames,
  };
}
