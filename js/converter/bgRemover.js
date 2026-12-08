/**
 * Multi-Model Client-Side Subject Detection & Matting Engine (Transformers.js v3.8.1, WebGPU + WASM):
 * 1. `rmbg`      — briaai/RMBG-1.4 (q8, 44 MB BRIA matting; WebGPU with inference-time WASM fallback)
 * 2. `modnet`    — Xenova/modnet (q8, 6.3 MB ultra-light portrait matting; WebGPU -> WASM fallback)
 * 3. `consensus` — Dual-architecture RMBG-1.4 × MODNet consensus fusion (suppresses single-model background bleed)
 * 4. `slimsam`   — Xenova/slimsam-77-uniform (q8, 13.2 MB interactive + / - click-to-segment with cached embeddings)
 */

import { combineConsensusMatte } from './matteRefine.js';

const TRANSFORMERS_CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/+esm';

let _tfPromise = null;
const _modelCache = new Map();
const _forceWasm = new Set();

// SlimSAM cached image embedding per source frame key
let _samEmbedCache = { key: null, rawImage: null, imageInputs: null, imageEmbeddings: null };

async function getTransformers(onProgress) {
  if (_tfPromise) return _tfPromise;
  _tfPromise = (async () => {
    if (onProgress) onProgress(0.03, 'Loading Transformers.js...');
    const tf = await import(/* @vite-ignore */ TRANSFORMERS_CDN);
    tf.env.allowLocalModels = false;
    if (tf.env.backends?.onnx?.wasm && !globalThis.crossOriginIsolated) {
      tf.env.backends.onnx.wasm.numThreads = 1;
    }

    let hasWebGpu = false;
    if (typeof navigator !== 'undefined' && navigator.gpu) {
      try {
        const adapter = await navigator.gpu.requestAdapter();
        if (adapter) hasWebGpu = true;
      } catch {
        hasWebGpu = false;
      }
    }
    return { tf, hasWebGpu };
  })().catch((err) => {
    _tfPromise = null;
    throw err;
  });
  return _tfPromise;
}

function makeProgressAdapter(onProgress, labelPrefix, startFrac = 0.06, spanFrac = 0.72) {
  return (info) => {
    if (!onProgress || !info) return;
    if (info.status === 'progress' && Number.isFinite(info.progress)) {
      const pct = Math.max(0, Math.min(100, Math.round(info.progress)));
      onProgress(startFrac + (pct / 100) * spanFrac, `${labelPrefix} (${pct}%)...`);
    } else if (info.status === 'ready') {
      onProgress(startFrac + spanFrac, `Initializing ${labelPrefix}...`);
    }
  };
}

function rawImageToAlphaBuffer(rawImg, targetW, targetH) {
  const total = targetW * targetH;
  const alpha = new Uint8Array(total);
  const ch = Math.max(1, rawImg.channels || Math.round(rawImg.data.length / total));
  const offset = ch === 4 ? 3 : 0; // RGBA -> alpha channel, grayscale -> channel 0
  for (let i = 0; i < total; i++) {
    alpha[i] = rawImg.data[i * ch + offset];
  }
  return alpha;
}

/**
 * Run a model loader + inference function with automatic inference-time WebGPU -> WASM fallback.
 */
async function execWithFallback(cacheKey, preferWebGpu, loadFn, inferFn, onProgress) {
  const { tf, hasWebGpu } = await getTransformers(onProgress);
  const tryGpu = preferWebGpu && hasWebGpu && !_forceWasm.has(cacheKey);
  const devices = tryGpu ? ['webgpu', 'wasm'] : ['wasm'];

  let lastErr = null;
  for (const dev of devices) {
    try {
      let entry = _modelCache.get(cacheKey);
      if (!entry || entry.device !== dev) {
        entry = await loadFn(tf, dev);
        _modelCache.set(cacheKey, entry);
      }
      return await inferFn(entry);
    } catch (err) {
      lastErr = err;
      _modelCache.delete(cacheKey);
      if (dev === 'webgpu') {
        _forceWasm.add(cacheKey);
        if (onProgress) onProgress(0.25, `WebGPU fallback -> WASM (${cacheKey})...`);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

// --- 1. RMBG-1.4 (q8, ~44 MB) ---
async function runRmbg(sourceCanvas, targetW, targetH, onProgress, startFrac = 0.06, spanFrac = 0.72) {
  const report = makeProgressAdapter(onProgress, 'RMBG-1.4', startFrac, spanFrac);
  return execWithFallback(
    'rmbg',
    true,
    async (tf, dev) => {
      const model = await tf.AutoModel.from_pretrained('briaai/RMBG-1.4', {
        device: dev,
        dtype: 'q8',
        config: { model_type: 'custom' },
        progress_callback: report,
      });
      const processor = await tf.AutoProcessor.from_pretrained('briaai/RMBG-1.4', {
        config: {
          do_normalize: true,
          do_pad: false,
          do_rescale: true,
          do_resize: true,
          image_mean: [0.5, 0.5, 0.5],
          feature_extractor_type: 'ImageFeatureExtractor',
          image_std: [1, 1, 1],
          resample: 2,
          rescale_factor: 0.00392156862745098,
          size: { width: 1024, height: 1024 },
        },
      });
      return { model, processor, RawImage: tf.RawImage, device: dev };
    },
    async ({ model, processor, RawImage, device }) => {
      if (onProgress) onProgress(Math.min(0.92, startFrac + spanFrac + 0.06), `Segmenting RMBG-1.4 (${device})...`);
      const image = RawImage.fromCanvas(sourceCanvas);
      const { pixel_values } = await processor(image);
      const { output } = await model({ input: pixel_values });
      const matteImg = await (await RawImage.fromTensor(output[0].mul(255).to('uint8'))).resize(targetW, targetH);
      return {
        alpha: rawImageToAlphaBuffer(matteImg, targetW, targetH),
        width: targetW,
        height: targetH,
        device,
        labels: [],
      };
    },
    onProgress
  );
}

// --- 2. MODNet (Xenova/modnet, q8, 6.3 MB ultra-light portrait & subject matting) ---
async function runModnet(sourceCanvas, targetW, targetH, onProgress, startFrac = 0.06, spanFrac = 0.72) {
  const report = makeProgressAdapter(onProgress, 'MODNet', startFrac, spanFrac);
  return execWithFallback(
    'modnet',
    true,
    async (tf, dev) => {
      const model = await tf.AutoModel.from_pretrained('Xenova/modnet', {
        device: dev,
        dtype: 'q8',
        progress_callback: report,
      });
      const processor = await tf.AutoProcessor.from_pretrained('Xenova/modnet');
      return { model, processor, RawImage: tf.RawImage, device: dev };
    },
    async ({ model, processor, RawImage, device }) => {
      if (onProgress) onProgress(Math.min(0.92, startFrac + spanFrac + 0.06), `Segmenting MODNet (${device})...`);
      const image = RawImage.fromCanvas(sourceCanvas);
      const { pixel_values } = await processor(image);
      const res = await model({ input: pixel_values });
      const outTensor = res.output || Object.values(res)[0];
      const matteImg = await (await RawImage.fromTensor(outTensor[0].mul(255).to('uint8'))).resize(targetW, targetH);
      return {
        alpha: rawImageToAlphaBuffer(matteImg, targetW, targetH),
        width: targetW,
        height: targetH,
        device,
        labels: [],
      };
    },
    onProgress
  );
}

// --- 3. Dual-Model Consensus (RMBG-1.4 × MODNet) ---
async function runConsensus(sourceCanvas, targetW, targetH, onProgress) {
  const rmbgRes = await runRmbg(sourceCanvas, targetW, targetH, onProgress, 0.05, 0.45);
  const modRes = await runModnet(sourceCanvas, targetW, targetH, onProgress, 0.54, 0.34);
  if (onProgress) onProgress(0.95, 'Fusing RMBG + MODNet...');
  const alpha = combineConsensusMatte(rmbgRes.alpha, modRes.alpha);
  const dev = rmbgRes.device === modRes.device ? rmbgRes.device : `${rmbgRes.device}+${modRes.device}`;
  return {
    alpha,
    width: targetW,
    height: targetH,
    device: dev,
    labels: ['consensus'],
  };
}

/**
 * Run automatic subject matting with the chosen model:
 * `'rmbg' | 'modnet' | 'consensus'`
 */
export async function runAiSubjectDetection(
  sourceCanvas,
  targetW,
  targetH,
  modelMode = 'rmbg',
  onProgress = null
) {
  let result;
  if (modelMode === 'modnet') {
    result = await runModnet(sourceCanvas, targetW, targetH, onProgress);
  } else if (modelMode === 'consensus') {
    result = await runConsensus(sourceCanvas, targetW, targetH, onProgress);
  } else {
    result = await runRmbg(sourceCanvas, targetW, targetH, onProgress);
  }
  if (onProgress) onProgress(1.0, 'Done');
  return result;
}

export async function runAiBackgroundRemoval(sourceCanvas, targetW, targetH, onProgress = null) {
  return runAiSubjectDetection(sourceCanvas, targetW, targetH, 'rmbg', onProgress);
}

// --- 5. Interactive Smart Click (SlimSAM q8, 13.2 MB on WASM — cached image embeddings!) ---
export function clearSmartClickCache() {
  _samEmbedCache = { key: null, rawImage: null, imageInputs: null, imageEmbeddings: null };
}

/**
 * Choose best SlimSAM candidate mask from the 3 predicted granularities.
 * On a single positive click, prefers the whole-object mask among high-IoU candidates
 * instead of collapsing onto a tiny sub-part (e.g. a single fur stripe).
 */
export function pickSamMaskIndex(scores, areas, pointCount) {
  const n = scores.length;
  if (n <= 1) return 0;
  let maxScore = -Infinity;
  let bestScoreIdx = 0;
  for (let i = 0; i < n; i++) {
    if (scores[i] > maxScore) {
      maxScore = scores[i];
      bestScoreIdx = i;
    }
  }
  if (pointCount === 1 && Array.isArray(areas) && areas.length === n) {
    let bestWholeIdx = bestScoreIdx;
    let bestWholeArea = areas[bestScoreIdx];
    for (let i = 0; i < n; i++) {
      if (scores[i] >= maxScore - 0.08 && areas[i] > bestWholeArea) {
        bestWholeArea = areas[i];
        bestWholeIdx = i;
      }
    }
    return bestWholeIdx;
  }
  return bestScoreIdx;
}

/**
 * Run interactive SlimSAM segmentation for normalized prompt points:
 * `points = [{ nx: 0..1, ny: 0..1, label: 1 | 0 }, ...]`
 * Caches vision encoder embeddings per `frameKey` so follow-up +/- clicks run in < 500ms.
 */
export async function runSmartClickSegment(sourceCanvas, frameKey, points, targetW, targetH, onProgress = null) {
  if (!points || points.length === 0) {
    return { alpha: new Uint8Array(targetW * targetH), width: targetW, height: targetH, score: 0, device: 'none' };
  }

  const report = makeProgressAdapter(onProgress, 'SlimSAM', 0.05, 0.72);
  return execWithFallback(
    'slimsam',
    false,
    async (tf, dev) => {
      const model = await tf.SamModel.from_pretrained('Xenova/slimsam-77-uniform', {
        device: dev,
        dtype: 'q8',
        progress_callback: report,
      });
      const processor = await tf.AutoProcessor.from_pretrained('Xenova/slimsam-77-uniform');
      return { model, processor, RawImage: tf.RawImage, device: dev };
    },
    async ({ model, processor, RawImage, device }) => {
      let rawImage;
      let imageInputs;
      let imageEmbeddings;

      if (_samEmbedCache.key === frameKey && _samEmbedCache.imageEmbeddings) {
        rawImage = _samEmbedCache.rawImage;
        imageInputs = _samEmbedCache.imageInputs;
        imageEmbeddings = _samEmbedCache.imageEmbeddings;
      } else {
        if (onProgress) onProgress(0.84, `Encoding image (${device})...`);
        rawImage = RawImage.fromCanvas(sourceCanvas);
        imageInputs = await processor(rawImage);
        imageEmbeddings = await model.get_image_embeddings(imageInputs);
        _samEmbedCache = { key: frameKey, rawImage, imageInputs, imageEmbeddings };
      }

      if (onProgress) onProgress(0.93, 'Decoding mask...');
      const { tf } = await getTransformers();
      const rawPoints = [
        [points.map((p) => [p.nx * rawImage.width, p.ny * rawImage.height])],
      ];
      const input_points = processor.reshape_input_points(
        rawPoints,
        imageInputs.original_sizes,
        imageInputs.reshaped_input_sizes
      );
      const input_labels = new tf.Tensor(
        'int64',
        BigInt64Array.from(points.map((p) => BigInt(p.label ? 1 : 0))),
        [1, 1, points.length]
      );

      const outputs = await model({
        ...imageEmbeddings,
        input_points,
        input_labels,
      });

      const masks = await processor.post_process_masks(
        outputs.pred_masks,
        imageInputs.original_sizes,
        imageInputs.reshaped_input_sizes
      );

      const maskTensor = masks[0];
      const dims = maskTensor.dims;
      const h = dims[dims.length - 2];
      const w = dims[dims.length - 1];
      const stride = w * h;
      const scores = Array.from(outputs.iou_scores?.data || [1]);
      const areas = scores.map((_, idx) => {
        let c = 0;
        const off = idx * stride;
        for (let i = 0; i < stride; i += 4) if (maskTensor.data[off + i]) c++;
        return c;
      });
      const bestIdx = pickSamMaskIndex(scores, areas, points.length);

      const offset = bestIdx * stride;
      const rawMaskData = new Uint8ClampedArray(stride);
      for (let i = 0; i < stride; i++) {
        rawMaskData[i] = maskTensor.data[offset + i] ? 255 : 0;
      }

      const maskImg = await new RawImage(rawMaskData, w, h, 1).resize(targetW, targetH);
      const alpha = rawImageToAlphaBuffer(maskImg, targetW, targetH);

      if (onProgress) onProgress(1.0, 'Done');
      return {
        alpha,
        width: targetW,
        height: targetH,
        score: Number(scores[bestIdx] || 0),
        device,
      };
    },
    onProgress
  );
}
