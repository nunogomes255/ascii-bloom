/**
 * Entry point for the ASCII Media Converter (`converter.html`).
 * Handles media loading (drop / paste / file picker / animated starter sample),
 * cached ASCII grid conversion, smooth animated GIF/video playback,
 * interactive Subject Mask brushing, compare view, and multi-format export.
 */

import {
  createConverterState,
  DEFAULT_CONVERTER_STATE,
  STYLE_PRESETS,
  brushRadiusFrac,
} from './state.js';
import { HistoryStack } from './history.js';
import { SHORTCUT_GROUPS, applyWheelStep, applyKeyShortcut } from './shortcuts.js';
import { decodeMediaFile, createStarterSample } from './mediaDecoder.js';
import { computeGlobalAutoContrastBounds } from './preprocess.js';
import { convertFrameToAscii } from './engines.js';
import {
  magicWandFloodFill,
  rasterizePolygonMask,
  applyCutoutMaskToRgba,
} from './selection.js';
import { buildGuideLuma, refineMatteAlpha } from './matteRefine.js';
import {
  runAiSubjectDetection,
  runSmartClickSegment,
  clearSmartClickCache,
} from './bgRemover.js';
import {
  measureMonoAspect,
  rgbaFrameToCanvas,
  SubjectMask,
  renderCompositeFrame,
} from './renderer.js';
import {
  exportConvertedPng,
  copyConvertedPng,
  exportConvertedGif,
  exportConvertedMp4,
  exportConvertedSvg,
  copyConvertedText,
  downloadConvertedText,
} from './exporter.js';
import {
  FlowMap,
  getBloomTimelineSpec,
  evaluateBloomPhase,
  computeBloomArrivalField,
  bakeBloomLayers,
  drawBloomFrameToCanvas,
  drawFlowMapOverlay,
  drawBloomRegionOverlay,
} from './colorBloom.js';
import { createConverterUI } from './ui.js';

const state = createConverterState();
const cellAspect = measureMonoAspect();

const canvas = document.getElementById('conv-canvas');
const ctx = canvas.getContext('2d', { alpha: false });
const viewportEl = document.getElementById('conv-viewport');
const stageEl = document.getElementById('stage');
const dropOverlay = document.getElementById('drop-overlay');
const btnKeys = document.getElementById('btn-keys');
const keysOverlay = document.getElementById('keys-overlay');
const btnCloseKeys = document.getElementById('btn-close-keys');
const keysGrid = document.getElementById('keys-grid');

// Populate shortcuts dialog from SHORTCUT_GROUPS
for (const group of SHORTCUT_GROUPS) {
  const sec = document.createElement('div');
  sec.className = 'keys-group';
  const title = document.createElement('div');
  title.className = 'keys-group-title';
  title.textContent = group.title;
  sec.appendChild(title);
  for (const [combo, desc] of group.items) {
    const row = document.createElement('div');
    row.className = 'keys-row';
    const kbd = document.createElement('kbd');
    kbd.textContent = combo;
    const span = document.createElement('span');
    span.textContent = desc;
    row.append(kbd, span);
    sec.appendChild(row);
  }
  keysGrid.appendChild(sec);
}

function setKeysOpen(open) {
  keysOverlay.hidden = !open;
  btnKeys.classList.toggle('active', open);
  btnKeys.setAttribute('aria-pressed', String(open));
}

btnKeys.addEventListener('click', () => setKeysOpen(keysOverlay.hidden));
btnCloseKeys.addEventListener('click', () => setKeysOpen(false));
keysOverlay.addEventListener('click', (e) => {
  if (e.target === keysOverlay) setKeysOpen(false);
});

let media = createStarterSample(240, 240, 24);
let autoBounds = computeGlobalAutoContrastBounds(media.frames, media.width, media.height);
const subjectMask = new SubjectMask(media.width, media.height);
const bloomTargetMask = new SubjectMask(media.width, media.height);
const bloomBlockMask = new SubjectMask(media.width, media.height);
const bloomFlowMap = new FlowMap(media.width, media.height);
const history = new HistoryStack(40);

const gridCache = new Map();
const srcCanvas = document.createElement('canvas');
let cachedSrcIdx = -1;

let frameIndex = 0;
let bloomFrameIdx = 0;
let isPlaying = true;
let compareMode = false;
let compareSplit = 0.5;
let isDraggingSplit = false;
let maskOverlay = false;
let bloomShowFlowOverlay = false;
let viewZoom = 1;
let panX = 0;
let panY = 0;
let isPanning = false;
let panStart = null;
let isExporting = false;
let isRunningAi = false;
let lastTickMs = performance.now();
let accumMs = 0;

const overlayScratch = document.createElement('canvas');
const bloomScratch = document.createElement('canvas');
const flowOverlayScratch = document.createElement('canvas');
const samOverlayScratch = document.createElement('canvas');
let lastGridDimsKey = '';

let cssW = 360;
let cssH = 360;
let dpr = 1;
let dirtyRender = true;

// Brush / Lasso / Smart Click / Color Bloom pointer state
let isBrushing = false;
let didMutateMask = false;
let lastBrushPt = null;
let hoverBrushPt = null;
let isLassoing = false;
let lassoErase = false;
let lassoPoints = [];
let samPoints = [];
let rawAiMatte = null; // { alpha: Uint8Array, width, height } for non-destructive edge refinement
let guideLumaCache = { key: null, data: null };

let bloomSeeds = []; // [{ type: 'point', nx, ny } | { type: 'stroke', points: [{nx, ny}] }]
let bloomSamPoints = [];
let bloomSamRegion = 'target';
let bloomSamBaseAlpha = null; // Uint8Array snapshot before current SAM object session
let bloomSamBlockBaseAlpha = null; // Uint8Array snapshot of bloomBlockMask when refining Receive SAM
let isDrawingTouch = false;
let activeTouchPts = [];
let isPaintingFlow = false;
let didMutateFlow = false;
let lastFlowPt = null;
let isBrushingBloomRegion = false;
let didMutateBloomRegion = false;
let lastBloomBrushPt = null;
let isLassoingBloomRegion = false;
let bloomLassoErase = false;
let bloomLassoPoints = [];
let bloomFieldVer = 0;
let bloomLayersVer = 0;
let bloomArrivalCache = { key: null, data: null };
let bloomLayersCache = { key: null, data: null };

let mediaVersion = 0;
let resetVersion = 0;
let activePreset = null;
let pendingCommitTimer = null;
let pendingCommitLabel = 'Edit';

function safeSetCapture(pointerId) {
  try {
    canvas.setPointerCapture(pointerId);
  } catch {
    // Ignore on synthetic or unsupported touch pointers
  }
}

function isBrushActiveForResizing() {
  if (compareMode) return false;
  const bloomOwns = isBloomToolActive() && !maskOverlay;
  if (bloomOwns) {
    return (
      state.bloomTool.startsWith('flow-') ||
      state.bloomTool === 'region-paint' ||
      state.bloomTool === 'region-erase'
    );
  }
  return Boolean(state.maskEnabled && (state.maskTool === 'paint' || state.maskTool === 'erase'));
}

function getActiveBloomMask() {
  return state.bloomRegion === 'block' ? bloomBlockMask : bloomTargetMask;
}

function pruneMaskIfEmpty(mask) {
  if (!mask || !mask.hasStroke) return;
  const buf = mask.getAlphaBuffer();
  if (!buf) {
    mask.clear();
    return;
  }
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] > 8) return;
  }
  mask.clear();
}

function resetBloomSamSession() {
  bloomSamPoints = [];
  bloomSamBaseAlpha = null;
  bloomSamBlockBaseAlpha = null;
  if (typeof ui !== 'undefined' && ui?.setBloomRegionStatus) {
    ui.setBloomRegionStatus({
      hasTarget: bloomTargetMask.hasStroke,
      hasBlock: bloomBlockMask.hasStroke,
      samPointCount: 0,
    });
  }
}

function syncBloomRegionUI() {
  if (typeof ui !== 'undefined' && ui?.setBloomRegionStatus) {
    ui.setBloomRegionStatus({
      hasTarget: bloomTargetMask.hasStroke,
      hasBlock: bloomBlockMask.hasStroke,
      samPointCount: bloomSamPoints.length,
    });
  }
}

function invalidateBloomMasks() {
  invalidateBloomLayers();
  invalidateBloomField();
  syncBloomRegionUI();
}

function getActiveSourceFrameIndex() {
  if (!media || media.frames.length <= 1) return 0;
  if (state.bloomEnabled) {
    const step = Math.max(1, state.frameStep || 1);
    return (bloomFrameIdx * step) % media.frames.length;
  }
  return Math.max(0, Math.min(media.frames.length - 1, frameIndex));
}

function cloneBloomSeeds(seeds) {
  return (seeds || []).map((s) =>
    s.type === 'stroke'
      ? { type: 'stroke', points: (s.points || []).map((p) => ({ nx: p.nx, ny: p.ny })) }
      : { type: 'point', nx: s.nx, ny: s.ny }
  );
}

function invalidateBloomField() {
  bloomFieldVer++;
  bloomArrivalCache = { key: null, data: null };
  dirtyRender = true;
}

function invalidateBloomLayers() {
  bloomLayersVer++;
  bloomLayersCache = { key: null, data: null };
  dirtyRender = true;
}

function getEffectiveFrameCount() {
  if (state.bloomEnabled && bloomSeeds.length > 0) {
    return getBloomTimelineSpec(state).frameCount;
  }
  return media.frames.length;
}

function syncTimelineVisibility(prevTotal = null) {
  const hadStatic = stageEl.classList.contains('static-media');
  const total = getEffectiveFrameCount();
  ui.setTimelineFrames(total, media.frames.length > 1);
  if (state.bloomEnabled) {
    if (bloomSeeds.length === 0) {
      bloomFrameIdx = 0;
    } else if (prevTotal && prevTotal > 1 && total > 1) {
      bloomFrameIdx = Math.max(
        0,
        Math.min(total - 1, Math.round((bloomFrameIdx / (prevTotal - 1)) * (total - 1)))
      );
    } else if (bloomFrameIdx >= total) {
      bloomFrameIdx = Math.max(0, total - 1);
    }
  }
  const hasStatic = stageEl.classList.contains('static-media');
  if (hadStatic !== hasStatic) {
    fitCanvasToViewport();
  }
}

/**
 * Make sure changing a Color Bloom dropdown or slider produces immediate visible feedback
 * instead of sitting invisibly in startPause (p=0) or endHold (p=1).
 */
function ensureBloomVisibleFrame(kind = 'field', replayIfPlaying = true) {
  if (!state.bloomEnabled || bloomSeeds.length === 0) return;
  const spec = getBloomTimelineSpec(state);
  const curPhase = evaluateBloomPhase((bloomFrameIdx * spec.delayMs) / 1000, state);

  if (kind === 'ripple') {
    const rippleFrame = Math.min(
      spec.frameCount - 1,
      Math.max(1, Math.round(Math.max(0.2, spec.startPause * 0.55) * spec.fps))
    );
    bloomFrameIdx = rippleFrame;
    accumMs = 0;
    dirtyRender = true;
    return;
  }

  if (kind === 'easing') {
    if (isPlaying) {
      bloomFrameIdx = Math.min(spec.frameCount - 1, Math.floor(spec.startPause * spec.fps));
      accumMs = 0;
    } else {
      // Jump to rawU ~ 0.28 where smooth (0.09), swell (0.06), and linear (0.28) differ maximally
      const targetSec = spec.startPause + spec.duration * 0.28;
      bloomFrameIdx = Math.min(spec.frameCount - 1, Math.max(0, Math.round(targetSec * spec.fps)));
    }
    dirtyRender = true;
    return;
  }

  if (isPlaying) {
    if (replayIfPlaying || curPhase.progress <= 0.03 || curPhase.progress >= 0.96) {
      // Start right as the sweep begins (or frame 0 when replaying multi-touch timing)
      const startSec = kind === 'timing' ? 0 : spec.startPause;
      bloomFrameIdx = Math.min(spec.frameCount - 1, Math.max(0, Math.floor(startSec * spec.fps)));
      accumMs = 0;
    }
  } else if (curPhase.progress <= 0.04 || curPhase.progress >= 0.96) {
    // Paused in dead startPause/endHold zone -> jump cleanly to mid-bloom (~42%) so user sees the frontier!
    const midSec = spec.startPause + spec.duration * 0.42;
    bloomFrameIdx = Math.min(spec.frameCount - 1, Math.max(0, Math.round(midSec * spec.fps)));
  }
  dirtyRender = true;
}

function isBloomToolActive() {
  return Boolean(state.bloomEnabled && state.bloomTool && state.bloomTool !== 'none');
}

function getGuideLumaForCurrentFrame() {
  const srcIdx = getActiveSourceFrameIndex();
  const key = `${mediaVersion}:${srcIdx}:${subjectMask.width}x${subjectMask.height}`;
  if (guideLumaCache.key === key && guideLumaCache.data) return guideLumaCache.data;
  const f = media.frames[srcIdx];
  const data = buildGuideLuma(f.rgba, media.width, media.height, subjectMask.width, subjectMask.height);
  guideLumaCache = { key, data };
  return data;
}

function applyRefinedRawMatte() {
  if (!rawAiMatte || rawAiMatte.width !== subjectMask.width || rawAiMatte.height !== subjectMask.height) {
    return false;
  }
  const guide = state.maskEdgeSnap ? getGuideLumaForCurrentFrame() : null;
  const refined = refineMatteAlpha(
    rawAiMatte.alpha,
    rawAiMatte.width,
    rawAiMatte.height,
    {
      edgeSnap: state.maskEdgeSnap,
      cutoff: state.maskCutoff,
      expand: state.maskExpand,
      feather: state.maskFeather,
    },
    guide
  );
  subjectMask.applyAlphaSelection(refined, false, true);
  invalidateBloomLayers();
  invalidateBloomField();
  if (isCutoutMaskMode()) invalidateGridCache();
  else dirtyRender = true;
  return true;
}

function clearPendingCommit() {
  if (pendingCommitTimer !== null) {
    clearTimeout(pendingCommitTimer);
    pendingCommitTimer = null;
  }
}

function scheduleHistoryCommit(label = 'Edit', delayMs = 350) {
  clearPendingCommit();
  pendingCommitLabel = label;
  pendingCommitTimer = setTimeout(() => {
    pendingCommitTimer = null;
    commitHistory(false, pendingCommitLabel);
  }, delayMs);
}

function isCutoutMaskMode() {
  return state.maskMode === 'keep-only' || state.maskMode === 'remove';
}

function statesEqual(a, b) {
  if (!a || !b) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (a[k] !== b[k]) return false;
  }
  return true;
}

function captureSnapshot(reuseMaskSnap = null, reuseBloomSnaps = null) {
  return {
    state: { ...state },
    activePreset,
    mask: reuseMaskSnap || subjectMask.snapshot(),
    rawMatte: rawAiMatte,
    samPoints: samPoints.map((p) => ({ ...p })),
    bloomSeeds: cloneBloomSeeds(bloomSeeds),
    bloomSamPoints: bloomSamPoints.map((p) => ({ ...p })),
    bloomSamRegion,
    bloomSamBaseAlpha,
    bloomSamBlockBaseAlpha,
    bloomTarget: reuseBloomSnaps?.bloomTarget || bloomTargetMask.snapshot(),
    bloomBlock: reuseBloomSnaps?.bloomBlock || bloomBlockMask.snapshot(),
    bloomFlow: reuseBloomSnaps?.bloomFlow || bloomFlowMap.snapshot(),
  };
}

function syncHistoryUI() {
  ui.renderHistory(history.list(), history.canUndo, history.canRedo);
}

function commitHistory(maskChanged = false, label = 'Edit', bloomDataChanged = false) {
  clearPendingCommit();
  const prev = history.present;
  if (!maskChanged && !bloomDataChanged && prev && statesEqual(prev.state, state)) {
    return;
  }
  const snap = captureSnapshot(
    maskChanged ? null : prev?.mask || null,
    bloomDataChanged
      ? null
      : prev
        ? {
            bloomTarget: prev.bloomTarget,
            bloomBlock: prev.bloomBlock,
            bloomFlow: prev.bloomFlow,
          }
        : null
  );
  history.push(snap, label);
  syncHistoryUI();
}

function applySnapshot(snap) {
  if (!snap) return;
  resetVersion++;
  Object.assign(state, snap.state);
  activePreset = snap.activePreset || null;
  subjectMask.restore(snap.mask);
  rawAiMatte = snap.rawMatte || null;
  samPoints = (snap.samPoints || []).map((p) => ({ ...p }));
  bloomSeeds = cloneBloomSeeds(snap.bloomSeeds);
  bloomSamPoints = (snap.bloomSamPoints || []).map((p) => ({ ...p }));
  bloomSamRegion = snap.bloomSamRegion || 'target';
  bloomSamBaseAlpha = snap.bloomSamBaseAlpha || null;
  bloomSamBlockBaseAlpha = snap.bloomSamBlockBaseAlpha || null;
  bloomTargetMask.restore(snap.bloomTarget);
  bloomBlockMask.restore(snap.bloomBlock);
  bloomFlowMap.restore(snap.bloomFlow);
  ui.syncFromState();
  ui.setActivePreset(activePreset);
  syncBloomRegionUI();
  syncTimelineVisibility();
  if (getEffectiveFrameCount() <= 1) {
    isPlaying = false;
    accumMs = 0;
  }
  ui.setPlaying(isPlaying);
  syncHistoryUI();
  invalidateBloomField();
  invalidateGridCache();
}

function performUndo() {
  if (pendingCommitTimer !== null) {
    clearPendingCommit();
    commitHistory(false, pendingCommitLabel);
  }
  const undoneLabel = history.present?.label;
  const prev = history.undo();
  if (!prev) return;
  applySnapshot(prev);
  ui.showToast(`Undid: ${undoneLabel || prev.label}`, 1200);
}

function performRedo() {
  clearPendingCommit();
  const next = history.redo();
  if (!next) return;
  applySnapshot(next);
  ui.showToast(`Redid: ${next.label}`, 1200);
}

function jumpToHistory(index) {
  if (pendingCommitTimer !== null) {
    clearPendingCommit();
    commitHistory(false, pendingCommitLabel);
  }
  const target = history.jumpTo(index);
  if (!target) return;
  applySnapshot(target);
  ui.showToast(`History #${String(index + 1).padStart(2, '0')}: ${target.label}`, 1100);
}

function invalidateGridCache() {
  gridCache.clear();
  invalidateBloomLayers();
  dirtyRender = true;
}

function getBloomArrivalField(srcIdx = 0) {
  const fIdx = Math.max(0, Math.min(media.frames.length - 1, srcIdx));
  const useSubjForNorm = Boolean(
    state.bloomKeepSubject && state.maskEnabled && subjectMask.hasStroke && state.maskMode === 'keep-subject'
  );
  const key = [
    mediaVersion,
    fIdx,
    bloomFieldVer,
    state.bloomSpread,
    state.bloomHugStrength,
    state.bloomTiming,
    state.bloomTargetMode || 'only',
    bloomTargetMask.hasStroke ? 1 : 0,
    bloomBlockMask.hasStroke ? 1 : 0,
    useSubjForNorm ? 1 : 0,
  ].join(':');
  if (bloomArrivalCache.key === key) return bloomArrivalCache.data;
  const f = media.frames[fIdx];
  const data = computeBloomArrivalField(f.rgba, media.width, media.height, bloomSeeds, {
    spread: state.bloomSpread,
    hugStrength: state.bloomHugStrength,
    timing: state.bloomTiming,
    flowMap: bloomFlowMap,
    keepSubject: useSubjForNorm,
    subjectAlpha: useSubjForNorm ? subjectMask.getAlphaBuffer() : null,
    subjectW: subjectMask.width,
    subjectH: subjectMask.height,
    targetAlpha: bloomTargetMask.hasStroke ? bloomTargetMask.getAlphaBuffer() : null,
    targetW: bloomTargetMask.width,
    targetH: bloomTargetMask.height,
    targetMode: state.bloomTargetMode || 'only',
    blockAlpha: bloomBlockMask.hasStroke ? bloomBlockMask.getAlphaBuffer() : null,
    blockW: bloomBlockMask.width,
    blockH: bloomBlockMask.height,
  });
  bloomArrivalCache = { key, data };
  return data;
}

function getBloomLayers(srcIdx, w, h) {
  const fIdx = Math.max(0, Math.min(media.frames.length - 1, srcIdx));
  const key = [
    mediaVersion,
    fIdx,
    w,
    h,
    bloomLayersVer,
    state.engine,
    state.cols,
    state.charset,
    state.charset === 'custom' ? state.customRamp : '',
    state.autoSortRamp ? 1 : 0,
    state.shapeContrast,
    state.edgeThreshold,
    state.brailleThreshold,
    state.brightness,
    state.contrast,
    state.gamma,
    state.autoContrast ? 1 : 0,
    state.blur,
    state.dither,
    state.invert ? 1 : 0,
    state.colorMode,
    state.tintPreset,
    state.fgColor,
    state.bgColor,
    state.bgCutout,
    state.maskEnabled ? 1 : 0,
    state.maskMode,
    subjectMask.hasStroke ? 1 : 0,
    state.bloomRevealMode,
    state.bloomEdgeStyle,
    state.bloomKeepSubject ? 1 : 0,
    state.bloomTargetMode || 'only',
    bloomTargetMask.hasStroke ? 1 : 0,
    bloomBlockMask.hasStroke ? 1 : 0,
  ].join(':');
  if (bloomLayersCache.key === key && bloomLayersCache.data) return bloomLayersCache.data;
  const f = media.frames[fIdx];
  const sc = getSourceCanvasForFrame(fIdx);
  const beforeGrid =
    state.bloomRevealMode !== 'bw-to-photo' ? getGridForFrame(fIdx) : null;
  const data = bakeBloomLayers(w, h, f.rgba, media.width, media.height, sc, state, {
    cellAspect,
    autoBounds,
    mask: subjectMask,
    targetMask: bloomTargetMask,
    blockMask: bloomBlockMask,
    beforeGrid,
  });
  bloomLayersCache = { key, data };
  return data;
}

function drawBloomSeedMarkers() {
  ctx.save();
  const invZ = 1 / viewZoom;
  for (let i = 0; i < bloomSeeds.length; i++) {
    const s = bloomSeeds[i];
    if (s.type === 'stroke' && s.points?.length) {
      ctx.beginPath();
      ctx.moveTo(s.points[0].nx * cssW, s.points[0].ny * cssH);
      for (let j = 1; j < s.points.length; j++) {
        ctx.lineTo(s.points[j].nx * cssW, s.points[j].ny * cssH);
      }
      ctx.strokeStyle = '#050505';
      ctx.lineWidth = 4 * invZ;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.strokeStyle = '#72f1b8';
      ctx.lineWidth = 2 * invZ;
      ctx.stroke();
      const head = s.points[0];
      const hx = head.nx * cssW;
      const hy = head.ny * cssH;
      ctx.beginPath();
      ctx.arc(hx, hy, 7 * invZ, 0, Math.PI * 2);
      ctx.fillStyle = '#050505';
      ctx.fill();
      ctx.lineWidth = 1.5 * invZ;
      ctx.strokeStyle = '#72f1b8';
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 ${Math.max(8, 9.5 * invZ)}px ui-monospace, Menlo, Consolas, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), hx, hy + 0.5 * invZ);
    } else {
      const px = s.nx * cssW;
      const py = s.ny * cssH;
      ctx.beginPath();
      ctx.arc(px, py, 7.5 * invZ, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(5, 5, 5, 0.85)';
      ctx.fill();
      ctx.lineWidth = 1.5 * invZ;
      ctx.strokeStyle = '#72f1b8';
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 ${Math.max(8, 9.5 * invZ)}px ui-monospace, Menlo, Consolas, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), px, py + 0.5 * invZ);
    }
  }

  if (isDrawingTouch && activeTouchPts.length >= 2) {
    ctx.beginPath();
    ctx.moveTo(activeTouchPts[0].nx * cssW, activeTouchPts[0].ny * cssH);
    for (let j = 1; j < activeTouchPts.length; j++) {
      ctx.lineTo(activeTouchPts[j].nx * cssW, activeTouchPts[j].ny * cssH);
    }
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2 * invZ;
    ctx.setLineDash([4 * invZ, 3 * invZ]);
    ctx.stroke();
  }
  ctx.restore();
}

function getGridForFrame(idx) {
  let grid = gridCache.get(idx);
  if (!grid) {
    const f = media.frames[idx];
    let frameRgba = f.rgba;
    if (state.maskEnabled && subjectMask.hasStroke && isCutoutMaskMode()) {
      const alphaBuf = subjectMask.getAlphaBuffer();
      if (alphaBuf) {
        frameRgba = applyCutoutMaskToRgba(
          f.rgba,
          media.width,
          media.height,
          alphaBuf,
          subjectMask.width,
          subjectMask.height,
          state.maskMode
        );
      }
    }
    grid = convertFrameToAscii(frameRgba, media.width, media.height, state, {
      cellAspect,
      autoBounds,
    });
    if (gridCache.size > 120) gridCache.clear();
    gridCache.set(idx, grid);
  }
  return grid;
}

function getSourceCanvasForFrame(idx) {
  if (cachedSrcIdx !== idx) {
    const f = media.frames[idx];
    rgbaFrameToCanvas(f.rgba, media.width, media.height, srcCanvas);
    cachedSrcIdx = idx;
  }
  return srcCanvas;
}

function applyCanvasTransform() {
  if (viewZoom <= 1) {
    panX = 0;
    panY = 0;
    canvas.style.transform = '';
  } else {
    const maxX = Math.max(0, (cssW * (viewZoom - 1)) * 0.5 + 80);
    const maxY = Math.max(0, (cssH * (viewZoom - 1)) * 0.5 + 80);
    panX = Math.max(-maxX, Math.min(maxX, panX));
    panY = Math.max(-maxY, Math.min(maxY, panY));
    canvas.style.transform = `translate(${Math.round(panX)}px, ${Math.round(panY)}px) scale(${viewZoom})`;
  }
  ui.setZoom(viewZoom);
}

function fitCanvasToViewport() {
  const rect = viewportEl.getBoundingClientRect();
  const availW = Math.max(120, rect.width - 36);
  const availH = Math.max(120, rect.height - 52);
  const aspect = media.width / Math.max(1, media.height);

  let w = availW;
  let h = w / aspect;
  if (h > availH) {
    h = availH;
    w = h * aspect;
  }

  cssW = Math.max(120, Math.floor(w));
  cssH = Math.max(120, Math.floor(h));
  dpr = Math.min(window.devicePixelRatio || 1, 2);

  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  const bw = Math.round(cssW * dpr);
  const bh = Math.round(cssH * dpr);
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  applyCanvasTransform();
  dirtyRender = true;
}

function renderQuickMaskView(sc) {
  ctx.clearRect(0, 0, cssW, cssH);
  ctx.drawImage(sc, 0, 0, cssW, cssH);

  // Translucent ruby tint over unmasked background so stray halos/leaks pop out clearly
  if (overlayScratch.width !== cssW || overlayScratch.height !== cssH) {
    overlayScratch.width = cssW;
    overlayScratch.height = cssH;
  }
  const oCtx = overlayScratch.getContext('2d');
  oCtx.clearRect(0, 0, cssW, cssH);
  oCtx.fillStyle = 'rgba(224, 36, 68, 0.52)';
  oCtx.fillRect(0, 0, cssW, cssH);
  if (subjectMask.hasStroke) {
    oCtx.globalCompositeOperation = 'destination-out';
    oCtx.drawImage(subjectMask.canvas, 0, 0, cssW, cssH);
    oCtx.globalCompositeOperation = 'source-over';
  }
  ctx.drawImage(overlayScratch, 0, 0, cssW, cssH);
}

function renderCurrentFrame() {
  if (!media || media.frames.length === 0) return;
  const bloomSpec = state.bloomEnabled ? getBloomTimelineSpec(state) : null;
  const hasBloomAnim = Boolean(bloomSpec && bloomSeeds.length > 0);
  const playIdx = hasBloomAnim
    ? Math.max(0, Math.min(bloomSpec.frameCount - 1, bloomFrameIdx))
    : Math.max(0, Math.min(media.frames.length - 1, frameIndex));
  const srcIdx = getActiveSourceFrameIndex();
  const frame = media.frames[srcIdx];

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const grid = getGridForFrame(srcIdx);
  const dimKey = `${mediaVersion}:${grid.cols}x${grid.rows}`;
  if (dimKey !== lastGridDimsKey) {
    lastGridDimsKey = dimKey;
    ui.updateGridMeta(media, grid.cols, grid.rows);
  }

  const drawMainOutput = () => {
    if (state.bloomEnabled && bloomSpec) {
      const arrival = getBloomArrivalField(srcIdx);
      const layers = getBloomLayers(srcIdx, cssW, cssH);
      const phase = evaluateBloomPhase((playIdx * bloomSpec.delayMs) / 1000, state);
      drawBloomFrameToCanvas(ctx, cssW, cssH, layers, arrival, phase, state, bloomSeeds, bloomScratch);
    } else {
      const needsSource = state.photoBlend > 0.01 || (state.maskEnabled && subjectMask.hasStroke);
      const sc = needsSource ? getSourceCanvasForFrame(srcIdx) : null;
      renderCompositeFrame(ctx, cssW, cssH, grid, sc, state, {
        transparentBg: false,
        mask: subjectMask,
      });
    }
  };

  if (compareMode) {
    const sc = getSourceCanvasForFrame(srcIdx);
    drawMainOutput();

    // Left curtain = original source photo, Right = live ASCII/composite output
    const splitX = Math.round(Math.max(0, Math.min(1, compareSplit)) * cssW);
    if (splitX > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitX, cssH);
      ctx.clip();
      ctx.drawImage(sc, 0, 0, cssW, cssH);
      ctx.restore();
    }

    // Crisp 1px vertical TUI divider + centered drag grip + corner tags
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(splitX + 0.5, 0);
    ctx.lineTo(splitX + 0.5, cssH);
    ctx.stroke();

    const gripW = 22;
    const gripH = 18;
    const gripX = Math.round(splitX - gripW * 0.5);
    const gripY = Math.round(cssH * 0.5 - gripH * 0.5);
    ctx.fillStyle = '#080808';
    ctx.fillRect(gripX, gripY, gripW, gripH);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.strokeRect(gripX + 0.5, gripY + 0.5, gripW - 1, gripH - 1);
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 10px ui-monospace, Menlo, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('‹›', splitX + 0.5, cssH * 0.5 + 0.5);

    ctx.font = '600 10px ui-monospace, Menlo, Consolas, monospace';
    ctx.textBaseline = 'top';
    if (splitX > 46) {
      ctx.fillStyle = 'rgba(5,5,5,0.82)';
      ctx.fillRect(6, 6, 36, 16);
      ctx.fillStyle = '#e8e8e8';
      ctx.textAlign = 'left';
      ctx.fillText('orig', 11, 9);
    }
    if (cssW - splitX > 52) {
      const rightLbl = state.bloomEnabled ? 'bloom' : 'ascii';
      ctx.fillStyle = 'rgba(5,5,5,0.82)';
      ctx.fillRect(cssW - 48, 6, 42, 16);
      ctx.fillStyle = '#e8e8e8';
      ctx.textAlign = 'right';
      ctx.fillText(rightLbl, cssW - 11, 9);
    }
    ctx.restore();
  } else if (maskOverlay && state.maskEnabled) {
    const sc = getSourceCanvasForFrame(srcIdx);
    renderQuickMaskView(sc);
  } else {
    drawMainOutput();
  }

  // Color Bloom preview overlays (never rendered in exports)
  const bloomActiveTool = isBloomToolActive() && !maskOverlay;
  if (state.bloomEnabled && !compareMode && !maskOverlay) {
    if (bloomShowFlowOverlay || state.bloomTool.startsWith('flow-')) {
      drawFlowMapOverlay(ctx, cssW, cssH, bloomFlowMap, flowOverlayScratch);
    }
    if (
      (bloomShowFlowOverlay || state.bloomTool.startsWith('region-')) &&
      (bloomTargetMask.hasStroke || bloomBlockMask.hasStroke)
    ) {
      drawBloomRegionOverlay(ctx, cssW, cssH, bloomTargetMask, bloomBlockMask, samOverlayScratch);
    }
    // Show numbered touch pins when editing/paused or actively drawing; hide during unobstructed playback
    if (state.bloomTool === 'touch' && (!isPlaying || isDrawingTouch || bloomSeeds.length === 0)) {
      drawBloomSeedMarkers();
    }
    if (state.bloomTool === 'region-sam' && bloomSamPoints.length > 0) {
      ctx.save();
      const posCol = state.bloomRegion === 'block' ? '#ff5c72' : '#6ee7b7';
      for (const pt of bloomSamPoints) {
        const px = pt.nx * cssW;
        const py = pt.ny * cssH;
        ctx.beginPath();
        ctx.arc(px, py, 5 / viewZoom, 0, Math.PI * 2);
        ctx.fillStyle = pt.label ? posCol : '#ffb454';
        ctx.fill();
        ctx.lineWidth = 1.5 / viewZoom;
        ctx.strokeStyle = '#050505';
        ctx.stroke();
      }
      ctx.restore();
    }
    if (isLassoingBloomRegion && bloomLassoPoints.length >= 2) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(bloomLassoPoints[0].nx * cssW, bloomLassoPoints[0].ny * cssH);
      for (let i = 1; i < bloomLassoPoints.length; i++) {
        ctx.lineTo(bloomLassoPoints[i].nx * cssW, bloomLassoPoints[i].ny * cssH);
      }
      ctx.closePath();
      const isBlockLayer = state.bloomRegion === 'block';
      ctx.fillStyle = bloomLassoErase
        ? 'rgba(255, 180, 84, 0.16)'
        : isBlockLayer
          ? 'rgba(255, 92, 114, 0.16)'
          : 'rgba(110, 231, 183, 0.16)';
      ctx.fill();
      ctx.strokeStyle = bloomLassoErase ? '#ffb454' : isBlockLayer ? '#ff5c72' : '#6ee7b7';
      ctx.lineWidth = 1.25 / viewZoom;
      ctx.setLineDash([5 / viewZoom, 3 / viewZoom]);
      ctx.stroke();
      ctx.restore();
    }
    if (bloomSeeds.length === 0 && bloomActiveTool) {
      ctx.save();
      const msg = state.bloomTool.startsWith('region-')
        ? `select ${state.bloomRegion === 'block' ? 'blocked' : 'target'} objects · press T to drop origin`
        : 'click or drag origin point to grow color';
      ctx.font = '600 11px ui-monospace, Menlo, Consolas, monospace';
      const tw = ctx.measureText(msg).width;
      const bw = tw + 18;
      const bh = 24;
      const bx = (cssW - bw) * 0.5;
      const by = cssH - bh - 12;
      ctx.fillStyle = 'rgba(5, 5, 5, 0.86)';
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = '#404040';
      ctx.lineWidth = 1;
      ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
      ctx.fillStyle = '#e8e8e8';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(msg, cssW * 0.5, by + bh * 0.5);
      ctx.restore();
    }
  }

  // Live hover brush reticle (for Subject Mask brush/erase OR Color Bloom region/flow brush)
  const isMaskBrush = state.maskEnabled && !bloomActiveTool && (state.maskTool === 'paint' || state.maskTool === 'erase');
  const isFlowBrush = bloomActiveTool && state.bloomTool.startsWith('flow-');
  const isBloomRegionBrush =
    bloomActiveTool && (state.bloomTool === 'region-paint' || state.bloomTool === 'region-erase');
  if (!compareMode && hoverBrushPt && (isMaskBrush || isFlowBrush || isBloomRegionBrush)) {
    const rad = Math.max(1.5 / viewZoom, brushRadiusFrac(state.maskBrush) * Math.min(cssW, cssH));
    const screenRad = rad * viewZoom;
    let strokeCol = '#ffffff';
    if (isFlowBrush) {
      strokeCol =
        state.bloomTool === 'flow-fast'
          ? '#58e6d2'
          : state.bloomTool === 'flow-slow'
            ? '#f07346'
            : '#ff6b6b';
    } else if (isBloomRegionBrush) {
      strokeCol =
        state.bloomTool === 'region-erase'
          ? '#ffb454'
          : state.bloomRegion === 'block'
            ? '#ff5c72'
            : '#6ee7b7';
    } else if (state.maskTool === 'erase') {
      strokeCol = '#ff6b6b';
    }
    ctx.save();
    ctx.beginPath();
    ctx.arc(hoverBrushPt.nx * cssW, hoverBrushPt.ny * cssH, rad, 0, Math.PI * 2);
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 1.25 / viewZoom;
    if (screenRad >= 6) {
      ctx.setLineDash([4 / viewZoom, 3 / viewZoom]);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Live Lasso marquee overlay
  if (isLassoing && lassoPoints.length >= 2) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(lassoPoints[0].nx * cssW, lassoPoints[0].ny * cssH);
    for (let i = 1; i < lassoPoints.length; i++) {
      ctx.lineTo(lassoPoints[i].nx * cssW, lassoPoints[i].ny * cssH);
    }
    ctx.closePath();
    ctx.fillStyle = lassoErase ? 'rgba(255, 107, 107, 0.14)' : 'rgba(255, 255, 255, 0.12)';
    ctx.fill();
    ctx.strokeStyle = lassoErase ? '#ff6b6b' : '#ffffff';
    ctx.lineWidth = 1.25;
    ctx.setLineDash([5, 3]);
    ctx.stroke();
    ctx.restore();
  }

  // Smart Click (SlimSAM) prompt markers (preview only; never rendered in exports)
  if (state.maskEnabled && !bloomActiveTool && !compareMode && state.maskTool === 'sam' && samPoints.length > 0) {
    ctx.save();
    for (const pt of samPoints) {
      const px = pt.nx * cssW;
      const py = pt.ny * cssH;
      ctx.beginPath();
      ctx.arc(px, py, 5, 0, Math.PI * 2);
      ctx.fillStyle = pt.label ? '#6ee7b7' : '#ff6b6b';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#050505';
      ctx.stroke();
    }
    ctx.restore();
  }

  const tlCount = hasBloomAnim ? bloomSpec.frameCount : media.frames.length;
  const tlDelay = hasBloomAnim ? bloomSpec.delayMs : frame.delayMs;
  ui.updateTimeline(playIdx, tlCount, tlDelay);
  dirtyRender = false;
}

function applyNewMedia(nextMedia) {
  media = nextMedia;
  mediaVersion++;
  autoBounds = computeGlobalAutoContrastBounds(media.frames, media.width, media.height);
  subjectMask.resize(media.width, media.height);
  bloomTargetMask.resize(media.width, media.height);
  bloomBlockMask.resize(media.width, media.height);
  bloomFlowMap.resize(media.width, media.height);
  rawAiMatte = null;
  samPoints = [];
  bloomSeeds = [];
  resetBloomSamSession();
  bloomShowFlowOverlay = false;
  guideLumaCache = { key: null, data: null };
  clearSmartClickCache();
  gridCache.clear();
  invalidateBloomField();
  invalidateBloomLayers();
  cachedSrcIdx = -1;
  frameIndex = 0;
  bloomFrameIdx = 0;
  accumMs = 0;
  isPlaying = media.frames.length > 1;
  compareMode = false;
  compareSplit = 0.5;
  maskOverlay = false;
  viewZoom = 1;
  panX = 0;
  panY = 0;
  lastGridDimsKey = '';

  ui.updateMediaInfo(media);
  activePreset = null;
  ui.setActivePreset(null);
  syncTimelineVisibility();
  ui.setPlaying(isPlaying);
  ui.setCompare(false);
  ui.setMaskOverlay(false);
  ui.setBloomFlowOverlay(false);
  clearPendingCommit();
  history.reset(captureSnapshot(), `Load ${media.name}`);
  syncHistoryUI();
  fitCanvasToViewport();
  renderCurrentFrame();
}

async function handleLoadFile(file) {
  if (!file) return;
  try {
    ui.showToast(`Loading ${file.name || 'media'}...`, 5000);
    const decoded = await decodeMediaFile(file, {
      onProgress(frac) {
        ui.setExportProgress(true, frac, `Decoding video ${Math.round(frac * 100)}%...`);
      },
    });
    ui.setExportProgress(false);
    applyNewMedia(decoded);
    ui.showToast(
      decoded.frames.length > 1
        ? `Loaded ${decoded.name} (${decoded.frames.length} frames)`
        : `Loaded ${decoded.name} (${decoded.width}×${decoded.height})`
    );
  } catch (err) {
    ui.setExportProgress(false);
    console.error(err);
    ui.showToast(`Load failed: ${err.message || 'Unsupported file'}`, 3500);
  }
}

const ui = createConverterUI(state, {
  onLoadFile: handleLoadFile,

  onLoadSample() {
    applyNewMedia(createStarterSample(240, 240, 24));
    ui.showToast('Loaded animated sample');
  },

  onReset() {
    resetVersion++;
    const hadMask = subjectMask.hasStroke || samPoints.length > 0;
    const hadBloom =
      bloomSeeds.length > 0 ||
      bloomSamPoints.length > 0 ||
      bloomTargetMask.hasStroke ||
      bloomBlockMask.hasStroke ||
      bloomFlowMap.hasEdits;
    Object.assign(state, DEFAULT_CONVERTER_STATE);
    subjectMask.clear();
    bloomTargetMask.clear();
    bloomBlockMask.clear();
    bloomFlowMap.clear();
    rawAiMatte = null;
    samPoints = [];
    bloomSeeds = [];
    resetBloomSamSession();
    bloomShowFlowOverlay = false;
    frameIndex = 0;
    bloomFrameIdx = 0;
    accumMs = 0;
    isPlaying = media.frames.length > 1;
    compareMode = false;
    compareSplit = 0.5;
    maskOverlay = false;
    viewZoom = 1;
    applyCanvasTransform();
    ui.syncFromState();
    activePreset = null;
    ui.setActivePreset(null);
    syncTimelineVisibility();
    ui.setPlaying(isPlaying);
    ui.setCompare(false);
    ui.setMaskOverlay(false);
    ui.setBloomFlowOverlay(false);
    invalidateBloomField();
    invalidateGridCache();
    commitHistory(hadMask, 'Reset defaults', hadBloom);
    ui.showToast('Reset converter settings');
  },

  onUndo() {
    performUndo();
  },

  onRedo() {
    performRedo();
  },

  onJumpHistory(idx) {
    jumpToHistory(idx);
  },

  onCommitHistory(label) {
    commitHistory(false, label || 'Edit');
  },

  onCommitMaskHistory(label) {
    commitHistory(true, label || 'Refine mask');
  },

  onToggleCompare() {
    compareMode = !compareMode;
    ui.setCompare(compareMode);
    dirtyRender = true;
    renderCurrentFrame();
  },

  onCycleZoom() {
    viewZoom = viewZoom === 1 ? 2 : viewZoom === 2 ? 3 : 1;
    applyCanvasTransform();
    ui.showToast(`Zoom: ${viewZoom}×`, 900);
  },

  onSetMaskOverlay(active) {
    maskOverlay = Boolean(active);
    ui.setMaskOverlay(maskOverlay);
    dirtyRender = true;
  },

  onApplyPreset(presetKey) {
    const preset = STYLE_PRESETS[presetKey];
    if (!preset) return;
    Object.assign(state, preset.patch);
    activePreset = presetKey;
    ui.setActivePreset(activePreset);
    if (presetKey === 'color-bloom') {
      ui.openBloomSection(true);
      maskOverlay = false;
      ui.setMaskOverlay(false);
      bloomFrameIdx = 0;
      accumMs = 0;
      isPlaying = bloomSeeds.length > 0 || media.frames.length > 1;
      ui.setPlaying(isPlaying);
    } else if (presetKey === 'photo-ascii') {
      if (ui.els.secColor) ui.els.secColor.open = true;
    }
    ui.syncFromState();
    syncTimelineVisibility();
    invalidateBloomField();
    invalidateGridCache();
    commitHistory(false, `Preset: ${preset.label}`);
    ui.showToast(
      presetKey === 'color-bloom' && bloomSeeds.length === 0
        ? 'Color bloom on · pick objects or click origin (T)'
        : `Preset: ${preset.label}`,
      1800
    );
  },

  onTogglePlay() {
    if (getEffectiveFrameCount() <= 1) return;
    isPlaying = !isPlaying;
    accumMs = 0;
    ui.setPlaying(isPlaying);
  },

  onStepFrame(delta) {
    const total = getEffectiveFrameCount();
    if (total <= 1) return;
    isPlaying = false;
    ui.setPlaying(false);
    if (state.bloomEnabled) {
      bloomFrameIdx = (bloomFrameIdx + delta + total) % total;
    } else {
      frameIndex = (frameIndex + delta + total) % total;
    }
    dirtyRender = true;
  },

  onScrubFrame(idx) {
    const total = getEffectiveFrameCount();
    if (total <= 1) return;
    isPlaying = false;
    ui.setPlaying(false);
    const clamped = Math.max(0, Math.min(total - 1, idx));
    if (state.bloomEnabled) bloomFrameIdx = clamped;
    else frameIndex = clamped;
    dirtyRender = true;
  },

  onBloomToggle() {
    syncTimelineVisibility();
    if (state.bloomEnabled) {
      ui.openBloomSection(true);
      maskOverlay = false;
      ui.setMaskOverlay(false);
      bloomFrameIdx = 0;
      accumMs = 0;
      isPlaying = bloomSeeds.length > 0 || media.frames.length > 1;
      ui.setPlaying(isPlaying);
      invalidateBloomField();
      invalidateBloomLayers();
      if (bloomSeeds.length === 0) {
        ui.showToast('Pick objects or click origin (T) on canvas', 2200);
      }
    } else {
      isPlaying = media.frames.length > 1;
      ui.setPlaying(isPlaying);
      dirtyRender = true;
    }
  },

  onBloomLayersChange() {
    invalidateBloomLayers();
    ensureBloomVisibleFrame('edge', true);
  },

  onBloomFieldChange(isTiming = false) {
    invalidateBloomField();
    ensureBloomVisibleFrame(isTiming ? 'timing' : 'field', Boolean(isTiming));
  },

  onBloomEdgeChange(isDropdown = true) {
    invalidateBloomLayers();
    ensureBloomVisibleFrame('edge', Boolean(isDropdown));
  },

  onBloomEasingChange() {
    ensureBloomVisibleFrame('easing', true);
  },

  onBloomRippleChange() {
    ensureBloomVisibleFrame('ripple', true);
  },

  onBloomTimingChange(prevTotal = null) {
    syncTimelineVisibility(prevTotal);
    dirtyRender = true;
  },

  onBloomTargetModeChange() {
    invalidateBloomMasks();
    ensureBloomVisibleFrame('field', true);
  },

  onBloomRegionChange(layer, changed) {
    if (maskOverlay) {
      maskOverlay = false;
      ui.setMaskOverlay(false);
    }
    if (changed) {
      resetBloomSamSession();
    } else {
      syncBloomRegionUI();
    }
    dirtyRender = true;
    ui.showToast(
      layer === 'block' ? 'Editing Block layer (stays ASCII)' : 'Editing Receive layer (blooms)',
      1200
    );
  },

  onBloomToolChange(tool) {
    if (tool && tool !== 'none' && maskOverlay) {
      maskOverlay = false;
      ui.setMaskOverlay(false);
    }
    if (tool !== 'region-sam' && bloomSamPoints.length > 0) {
      resetBloomSamSession();
    } else {
      syncBloomRegionUI();
    }
    if (tool && tool.startsWith('flow-') && !bloomShowFlowOverlay) {
      bloomShowFlowOverlay = true;
      ui.setBloomFlowOverlay(true);
    }
    dirtyRender = true;
  },

  onBloomSamNextObject() {
    if (bloomSamPoints.length === 0) return;
    resetBloomSamSession();
    dirtyRender = true;
    ui.showToast('Object locked · click another object to add', 1500);
  },

  async onBloomAutoDetect() {
    if (isRunningAi || isExporting) return;
    const runMediaVer = mediaVersion;
    const runResetVer = resetVersion;
    const region = state.bloomRegion === 'block' ? 'block' : 'target';
    const destMask = region === 'block' ? bloomBlockMask : bloomTargetMask;
    isRunningAi = true;
    ui.setAiProgress(true, 0.03, `Detecting ${region === 'block' ? 'block' : 'receive'} objects...`);
    try {
      const srcIdx = getActiveSourceFrameIndex();
      const sc = getSourceCanvasForFrame(srcIdx);
      const guide = getGuideLumaForCurrentFrame();
      const res = await runAiSubjectDetection(
        sc,
        destMask.width,
        destMask.height,
        state.aiModel,
        (frac, msg) => ui.setAiProgress(true, frac, msg),
        guide
      );
      if (mediaVersion !== runMediaVer || resetVersion !== runResetVer) return;
      const refined = refineMatteAlpha(
        res.alpha,
        res.width,
        res.height,
        { edgeSnap: true, cutoff: 0, expand: 0, feather: 1 },
        guide
      );
      resetBloomSamSession();
      destMask.applyAlphaSelection(refined, false, false);
      if (region === 'target' && bloomBlockMask.hasStroke) {
        bloomBlockMask.applyAlphaSelection(refined, true, false);
        pruneMaskIfEmpty(bloomBlockMask);
      }
      state.bloomEnabled = true;
      if (!state.bloomTool || !state.bloomTool.startsWith('region-')) {
        state.bloomTool = 'region-sam';
      }
      ui.syncFromState();
      invalidateBloomMasks();
      ensureBloomVisibleFrame('field', false);
      commitHistory(false, `Bloom AI ${region === 'block' ? 'block' : 'receive'}`, true);
      ui.showToast(
        region === 'block'
          ? `Blocked detected subject (${res.device})`
          : `Added detected subject to Receive (${res.device})`,
        2200
      );
    } catch (err) {
      if (mediaVersion !== runMediaVer || resetVersion !== runResetVer) return;
      console.error(err);
      const msg = err?.message || String(err || 'model error');
      ui.showToast(`AI failed: ${msg}`, 3500);
    } finally {
      ui.setAiProgress(false);
      isRunningAi = false;
      dirtyRender = true;
    }
  },

  onSetBloomFlowOverlay(active) {
    bloomShowFlowOverlay = Boolean(active);
    ui.setBloomFlowOverlay(bloomShowFlowOverlay);
    dirtyRender = true;
  },

  onBloomReplay() {
    if (!state.bloomEnabled) {
      state.bloomEnabled = true;
      ui.syncFromState();
      syncTimelineVisibility();
    }
    if (maskOverlay) {
      maskOverlay = false;
      ui.setMaskOverlay(false);
    }
    bloomFrameIdx = 0;
    accumMs = 0;
    isPlaying = bloomSeeds.length > 0 || media.frames.length > 1;
    ui.setPlaying(isPlaying);
    if (bloomSeeds.length === 0) {
      ui.showToast('Click or drag touch point(s) on canvas first', 2000);
    }
    dirtyRender = true;
  },

  onBloomClearSeeds() {
    if (bloomSeeds.length === 0) return;
    bloomSeeds = [];
    bloomFrameIdx = 0;
    accumMs = 0;
    isPlaying = media.frames.length > 1;
    ui.setPlaying(isPlaying);
    syncTimelineVisibility();
    invalidateBloomField();
    commitHistory(false, 'Clear touch points', true);
    ui.showToast('Touch points cleared', 1100);
  },

  onBloomFromSubject() {
    if (!subjectMask.hasStroke) {
      ui.showToast('Create a subject mask in Color & Mask first', 2000);
      return;
    }
    const alpha = subjectMask.getAlphaBuffer();
    if (!alpha) return;
    const region = state.bloomRegion === 'block' ? 'block' : 'target';
    const destMask = getActiveBloomMask();
    resetBloomSamSession();
    destMask.applyAlphaSelection(alpha, false, false);
    if (region === 'target' && bloomBlockMask.hasStroke) {
      bloomBlockMask.applyAlphaSelection(alpha, true, false);
      pruneMaskIfEmpty(bloomBlockMask);
    }
    state.bloomEnabled = true;
    ui.syncFromState();
    invalidateBloomMasks();
    ensureBloomVisibleFrame('field', false);
    const layerLbl = region === 'block' ? 'block' : 'receive';
    commitHistory(false, `Copy subject → ${layerLbl}`, true);
    ui.showToast(`Copied subject mask to ${layerLbl}`, 1500);
  },

  onBloomClearTarget() {
    if (!bloomTargetMask.hasStroke && !(bloomSamRegion === 'target' && bloomSamPoints.length > 0)) return;
    bloomTargetMask.clear();
    if (bloomSamRegion === 'target') resetBloomSamSession();
    invalidateBloomMasks();
    ensureBloomVisibleFrame('field', false);
    commitHistory(false, 'Clear bloom receive', true);
    ui.showToast('Receive objects cleared (blooms whole image)', 1400);
  },

  onBloomClearBlock() {
    if (!bloomBlockMask.hasStroke && !(bloomSamRegion === 'block' && bloomSamPoints.length > 0)) return;
    bloomBlockMask.clear();
    if (bloomSamRegion === 'block') resetBloomSamSession();
    invalidateBloomMasks();
    ensureBloomVisibleFrame('field', false);
    commitHistory(false, 'Clear bloom block', true);
    ui.showToast('Blocked objects cleared', 1200);
  },

  onBloomClearFlow() {
    if (!bloomFlowMap.hasEdits) return;
    bloomFlowMap.clear();
    invalidateBloomField();
    commitHistory(false, 'Clear flow map', true);
    ui.showToast('Topography flow cleared', 1100);
  },

  onGridParamsChange() {
    invalidateGridCache();
  },

  onRenderOnly() {
    dirtyRender = true;
  },

  onInvertMask() {
    subjectMask.invertMask();
    if (rawAiMatte) {
      const inv = new Uint8Array(rawAiMatte.alpha.length);
      for (let i = 0; i < inv.length; i++) inv[i] = 255 - rawAiMatte.alpha[i];
      rawAiMatte = { ...rawAiMatte, alpha: inv };
    }
    invalidateBloomField();
    invalidateGridCache();
    commitHistory(true, 'Invert mask');
    ui.showToast('Mask inverted');
  },

  onClearMask() {
    const hadMask = subjectMask.hasStroke || samPoints.length > 0;
    subjectMask.clear();
    rawAiMatte = null;
    samPoints = [];
    invalidateBloomField();
    invalidateGridCache();
    if (hadMask) commitHistory(true, 'Clear mask');
    ui.showToast('Subject mask cleared');
  },

  onRefineMatte() {
    if (!rawAiMatte && subjectMask.hasStroke) {
      const cur = subjectMask.getAlphaBuffer();
      if (cur) {
        rawAiMatte = { alpha: new Uint8Array(cur), width: subjectMask.width, height: subjectMask.height };
      }
    }
    if (!applyRefinedRawMatte()) {
      dirtyRender = true;
    }
  },

  async onAutoRemoveBg() {
    if (isRunningAi || isExporting) return;
    const runMediaVer = mediaVersion;
    const runResetVer = resetVersion;
    isRunningAi = true;
    ui.setAiProgress(true, 0.03, `Loading ${state.aiModel}...`);
    try {
      const srcIdx = getActiveSourceFrameIndex();
      const sc = getSourceCanvasForFrame(srcIdx);
      const guide = getGuideLumaForCurrentFrame();
      const res = await runAiSubjectDetection(
        sc,
        subjectMask.width,
        subjectMask.height,
        state.aiModel,
        (frac, msg) => ui.setAiProgress(true, frac, msg),
        guide
      );
      if (mediaVersion !== runMediaVer || resetVersion !== runResetVer) return;
      samPoints = [];
      rawAiMatte = { alpha: res.alpha, width: res.width, height: res.height };
      state.maskEnabled = true;
      if (state.maskMode !== 'keep-subject' && state.maskMode !== 'keep-only') {
        state.maskMode = 'keep-subject';
      }
      applyRefinedRawMatte();
      ui.syncFromState();
      const tag = res.labels?.length ? ` (${res.labels.slice(0, 2).join(', ')})` : '';
      commitHistory(true, `AI: ${state.aiModel}${tag}`);
      ui.showToast(`Detected${tag || ' subject'} (${res.device})`, 2600);
    } catch (err) {
      if (mediaVersion !== runMediaVer || resetVersion !== runResetVer) return;
      console.error(err);
      const msg = err?.message || String(err || 'model error');
      ui.showToast(`AI failed: ${msg}`, 3800);
    } finally {
      ui.setAiProgress(false);
      isRunningAi = false;
    }
  },

  async onExportGif() {
    if (isExporting) return;
    if (state.bloomEnabled && bloomSeeds.length === 0) {
      ui.showToast('Click a touch point on the canvas first', 2400);
      return;
    }
    isExporting = true;
    ui.setExportProgress(true, 0.02, 'Preparing GIF...');
    try {
      const bloomOpt = state.bloomEnabled
        ? {
            seeds: bloomSeeds,
            arrival: getBloomArrivalField(0),
            getArrivalForSource: (sIdx) => getBloomArrivalField(sIdx),
            targetMask: bloomTargetMask,
            blockMask: bloomBlockMask,
            frameIndex: bloomFrameIdx,
          }
        : null;
      const res = await exportConvertedGif(
        media,
        state,
        { cellAspect, autoBounds, mask: subjectMask, bloom: bloomOpt },
        (frac, msg) => ui.setExportProgress(true, frac, msg)
      );
      ui.showToast(`Saved ${res.filename} (${res.sizeKb} KB)`);
    } catch (err) {
      console.error(err);
      ui.showToast(`GIF failed: ${err.message || 'error'}`, 3500);
    } finally {
      ui.setExportProgress(false);
      isExporting = false;
    }
  },

  async onExportMp4() {
    if (isExporting) return;
    if (state.bloomEnabled && bloomSeeds.length === 0) {
      ui.showToast('Click a touch point on the canvas first', 2400);
      return;
    }
    isExporting = true;
    ui.setExportProgress(true, 0.02, 'Preparing MP4...');
    try {
      const bloomOpt = state.bloomEnabled
        ? {
            seeds: bloomSeeds,
            arrival: getBloomArrivalField(0),
            getArrivalForSource: (sIdx) => getBloomArrivalField(sIdx),
            targetMask: bloomTargetMask,
            blockMask: bloomBlockMask,
            frameIndex: bloomFrameIdx,
          }
        : null;
      const res = await exportConvertedMp4(
        media,
        state,
        { cellAspect, autoBounds, mask: subjectMask, bloom: bloomOpt },
        (frac, msg) => ui.setExportProgress(true, frac, msg)
      );
      ui.showToast(`Saved ${res.filename} (${res.sizeKb} KB)`);
    } catch (err) {
      console.error(err);
      ui.showToast(`MP4 failed: ${err.message || 'error'}`, 3500);
    } finally {
      ui.setExportProgress(false);
      isExporting = false;
    }
  },

  async onExportPng() {
    if (isExporting) return;
    isExporting = true;
    try {
      const srcIdx = getActiveSourceFrameIndex();
      const bloomOpt = state.bloomEnabled
        ? {
            seeds: bloomSeeds,
            arrival: getBloomArrivalField(srcIdx),
            targetMask: bloomTargetMask,
            blockMask: bloomBlockMask,
            frameIndex: bloomFrameIdx,
          }
        : null;
      const res = await exportConvertedPng(media, srcIdx, state, {
        cellAspect,
        autoBounds,
        mask: subjectMask,
        bloom: bloomOpt,
      });
      ui.showToast(`Saved ${res.filename} (${res.width}×${res.height})`);
    } catch (err) {
      console.error(err);
      ui.showToast(`PNG failed: ${err.message || 'error'}`, 3500);
    } finally {
      isExporting = false;
    }
  },

  async onCopyPng() {
    if (isExporting) return;
    isExporting = true;
    try {
      const srcIdx = getActiveSourceFrameIndex();
      const bloomOpt = state.bloomEnabled
        ? {
            seeds: bloomSeeds,
            arrival: getBloomArrivalField(srcIdx),
            targetMask: bloomTargetMask,
            blockMask: bloomBlockMask,
            frameIndex: bloomFrameIdx,
          }
        : null;
      const res = await copyConvertedPng(media, srcIdx, state, {
        cellAspect,
        autoBounds,
        mask: subjectMask,
        bloom: bloomOpt,
      });
      ui.showToast(`Copied PNG (${res.width}×${res.height})`);
    } catch (err) {
      console.error(err);
      ui.showToast(`Copy PNG failed: ${err.message || 'blocked'}`, 3200);
    } finally {
      isExporting = false;
    }
  },

  onExportSvg() {
    if (isExporting) return;
    try {
      const res = exportConvertedSvg(media, getActiveSourceFrameIndex(), state, {
        cellAspect,
        autoBounds,
        mask: subjectMask,
      });
      ui.showToast(`Saved ${res.filename} (${Math.max(1, Math.round(res.byteLength / 1024))} KB)`);
    } catch (err) {
      console.error(err);
      ui.showToast(`SVG failed: ${err.message || 'error'}`, 3500);
    }
  },

  async onCopyText() {
    try {
      const grid = getGridForFrame(getActiveSourceFrameIndex());
      await copyConvertedText(grid);
      ui.showToast(`Copied ${grid.cols}×${grid.rows} ASCII text`);
    } catch (err) {
      console.error(err);
      ui.showToast('Clipboard copy blocked');
    }
  },

  onDownloadText() {
    const grid = getGridForFrame(getActiveSourceFrameIndex());
    const res = downloadConvertedText(grid, media.name);
    ui.showToast(`Saved ${res.filename}`);
  },
});

// --- Pointer Brushing for Subject Mask ---
function pointerToNormalized(e) {
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
  return { nx, ny };
}

canvas.addEventListener('contextmenu', (e) => {
  const bloomOwns = isBloomToolActive() && !maskOverlay;
  const bloomRightClick = bloomOwns && (state.bloomTool === 'touch' || state.bloomTool === 'region-sam');
  const maskRightClick = state.maskEnabled && !bloomOwns && state.maskTool === 'sam';
  if (!compareMode && (bloomRightClick || maskRightClick)) {
    e.preventDefault();
  }
});

canvas.addEventListener('dblclick', () => {
  if (compareMode) {
    compareSplit = 0.5;
    dirtyRender = true;
  }
});

canvas.addEventListener('pointerdown', async (e) => {
  // Middle-mouse drag pans when zoomed in
  if (e.button === 1 && viewZoom > 1) {
    e.preventDefault();
    isPanning = true;
    panStart = { x: e.clientX, y: e.clientY, panX, panY };
    stageEl.classList.add('panning');
    safeSetCapture(e.pointerId);
    return;
  }

  // Draggable split-curtain compare slider
  if (compareMode && e.button === 0) {
    e.preventDefault();
    const pt = pointerToNormalized(e);
    if (!pt) return;
    isDraggingSplit = true;
    compareSplit = pt.nx;
    safeSetCapture(e.pointerId);
    dirtyRender = true;
    return;
  }

  // --- Color Bloom interactive canvas tools ---
  if (isBloomToolActive() && !compareMode && !maskOverlay) {
    if (e.button === 0 || e.button === 2) e.preventDefault();
    const pt = pointerToNormalized(e);
    if (!pt) return;

    // 1. Touch point / contact stroke placement (left-click/drag adds; right-click removes nearest)
    if (state.bloomTool === 'touch') {
      if (e.button === 2) {
        if (bloomSeeds.length === 0) return;
        // Remove nearest seed within 0.08 normalized distance, or last seed otherwise
        let bestIdx = bloomSeeds.length - 1;
        let bestD = Infinity;
        for (let i = 0; i < bloomSeeds.length; i++) {
          const s = bloomSeeds[i];
          const pts = s.type === 'stroke' && s.points?.length ? s.points : [{ nx: s.nx, ny: s.ny }];
          for (const p of pts) {
            const d = Math.hypot(p.nx - pt.nx, p.ny - pt.ny);
            if (d < bestD) {
              bestD = d;
              bestIdx = i;
            }
          }
        }
        const removeIdx = bestD < 0.12 ? bestIdx : bloomSeeds.length - 1;
        bloomSeeds.splice(removeIdx, 1);
        if (bloomSeeds.length === 0) {
          bloomFrameIdx = 0;
          isPlaying = media.frames.length > 1;
          ui.setPlaying(isPlaying);
        }
        syncTimelineVisibility();
        invalidateBloomField();
        commitHistory(false, `Remove touch #${removeIdx + 1}`, true);
        ui.showToast(`Removed touch #${removeIdx + 1} (${bloomSeeds.length} left)`, 1100);
        return;
      }
      if (e.button !== 0) return;
      isDrawingTouch = true;
      activeTouchPts = [pt];
      safeSetCapture(e.pointerId);
      dirtyRender = true;
      return;
    }

    // 2. Bloom Region Smart Click (SAM) — supports Receive & Block layers + multi-object Shift+Click!
    if (state.bloomTool === 'region-sam') {
      if (e.button !== 0 && e.button !== 2) return;
      if (isRunningAi || isExporting) return;
      const runMediaVer = mediaVersion;
      const runResetVer = resetVersion;
      const region = state.bloomRegion === 'block' ? 'block' : 'target';
      const destMask = getActiveBloomMask();
      const isPositive = e.button === 0 && !e.altKey;

      // Shift+Left-click (or switching layer) locks previous SAM object and starts a new additive object
      const startingFresh =
        bloomSamPoints.length === 0 ||
        bloomSamRegion !== region ||
        (isPositive && e.shiftKey);
      const prevPoints = bloomSamPoints.slice();
      const prevRegion = bloomSamRegion;
      const prevBase = bloomSamBaseAlpha;
      const prevBlockBase = bloomSamBlockBaseAlpha;

      if (startingFresh) {
        bloomSamRegion = region;
        bloomSamPoints = [];
        const curBuf = destMask.getAlphaBuffer();
        bloomSamBaseAlpha = curBuf ? new Uint8Array(curBuf) : null;
        const curBlockBuf = region === 'target' ? bloomBlockMask.getAlphaBuffer() : null;
        bloomSamBlockBaseAlpha = curBlockBuf ? new Uint8Array(curBlockBuf) : null;
      }

      isRunningAi = true;
      bloomSamPoints.push({ nx: pt.nx, ny: pt.ny, label: isPositive ? 1 : 0 });
      syncBloomRegionUI();
      dirtyRender = true;
      ui.setAiProgress(
        true,
        0.05,
        `Running SAM (${region === 'block' ? 'block' : 'receive'})...`
      );
      try {
        const srcIdx = getActiveSourceFrameIndex();
        const sc = getSourceCanvasForFrame(srcIdx);
        const frameKey = `${mediaVersion}:${srcIdx}`;
        const res = await runSmartClickSegment(
          sc,
          frameKey,
          bloomSamPoints,
          destMask.width,
          destMask.height,
          (frac, msg) => ui.setAiProgress(true, frac, msg)
        );
        if (mediaVersion !== runMediaVer || resetVersion !== runResetVer) return;
        const guide = getGuideLumaForCurrentFrame();
        const refined = refineMatteAlpha(
          res.alpha,
          res.width,
          res.height,
          { edgeSnap: true, cutoff: 0, expand: 0, feather: 1 },
          guide
        );
        // Combine cleanly with any previously locked objects / brush strokes in `bloomSamBaseAlpha`
        const combined = new Uint8Array(refined.length);
        if (bloomSamBaseAlpha && bloomSamBaseAlpha.length === refined.length) {
          for (let i = 0; i < refined.length; i++) {
            const a = bloomSamBaseAlpha[i];
            const b = refined[i];
            combined[i] = a > b ? a : b;
          }
        } else {
          combined.set(refined);
        }
        destMask.applyAlphaSelection(combined, false, true);
        // Adding to Receive clears Block underneath (restoring from pre-session snapshot first so refinement stays clean)
        if (region === 'target') {
          if (bloomSamBlockBaseAlpha && bloomSamBlockBaseAlpha.length === refined.length) {
            bloomBlockMask.applyAlphaSelection(bloomSamBlockBaseAlpha, false, true);
            bloomBlockMask.applyAlphaSelection(refined, true, false);
            pruneMaskIfEmpty(bloomBlockMask);
          } else if (bloomBlockMask.hasStroke) {
            bloomBlockMask.applyAlphaSelection(refined, true, false);
            pruneMaskIfEmpty(bloomBlockMask);
          }
        }
        invalidateBloomMasks();
        ensureBloomVisibleFrame('field', false);
        const layerLbl = region === 'block' ? 'block' : 'receive';
        commitHistory(false, `Bloom SAM ${layerLbl} (${bloomSamPoints.length}pt)`, true);
        ui.showToast(
          `${region === 'block' ? 'Blocked' : 'Receive'} ${isPositive ? '+' : '-'} (IoU ${(res.score * 100).toFixed(0)}%)`,
          1700
        );
      } catch (err) {
        if (mediaVersion !== runMediaVer || resetVersion !== runResetVer) return;
        bloomSamPoints = prevPoints;
        bloomSamRegion = prevRegion;
        bloomSamBaseAlpha = prevBase;
        bloomSamBlockBaseAlpha = prevBlockBase;
        syncBloomRegionUI();
        console.error(err);
        const msg = err?.message || String(err || 'error');
        ui.showToast(`SlimSAM failed: ${msg}`, 3500);
      } finally {
        ui.setAiProgress(false);
        isRunningAi = false;
        dirtyRender = true;
      }
      return;
    }

    // 2b. Bloom Region Magic Wand (click adds contiguous region; Alt+click subtracts)
    if (state.bloomTool === 'region-wand') {
      if (e.button !== 0) return;
      const destMask = getActiveBloomMask();
      const region = state.bloomRegion === 'block' ? 'block' : 'target';
      const f = media.frames[getActiveSourceFrameIndex()];
      const { alpha, count } = magicWandFloodFill(
        f.rgba,
        media.width,
        media.height,
        destMask.width,
        destMask.height,
        pt.nx,
        pt.ny,
        state.wandTolerance
      );
      const subtract = Boolean(e.altKey);
      resetBloomSamSession();
      destMask.applyAlphaSelection(alpha, subtract, false);
      if (subtract) pruneMaskIfEmpty(destMask);
      if (!subtract && region === 'target' && bloomBlockMask.hasStroke) {
        bloomBlockMask.applyAlphaSelection(alpha, true, false);
        pruneMaskIfEmpty(bloomBlockMask);
      }
      invalidateBloomMasks();
      ensureBloomVisibleFrame('field', false);
      const pct = Math.max(1, Math.round((count / (destMask.width * destMask.height)) * 100));
      const layerLbl = region === 'block' ? 'block' : 'receive';
      commitHistory(false, `Bloom wand ${subtract ? '-' : '+'} ${layerLbl}`, true);
      ui.showToast(`${subtract ? 'Subtracted' : 'Selected'} ${pct}% (${layerLbl})`, 1200);
      return;
    }

    // 2c. Bloom Region Freehand Lasso (drag loop adds; Alt+drag subtracts)
    if (state.bloomTool === 'region-lasso') {
      if (e.button !== 0) return;
      resetBloomSamSession();
      isLassoingBloomRegion = true;
      bloomLassoErase = Boolean(e.altKey);
      bloomLassoPoints = [pt];
      safeSetCapture(e.pointerId);
      dirtyRender = true;
      return;
    }

    // 2d. Bloom Region Brush / Erase
    if (state.bloomTool === 'region-paint' || state.bloomTool === 'region-erase') {
      if (e.button !== 0) return;
      const destMask = getActiveBloomMask();
      const erase = state.bloomTool === 'region-erase';
      resetBloomSamSession();
      isBrushingBloomRegion = true;
      didMutateBloomRegion = true;
      lastBloomBrushPt = pt;
      hoverBrushPt = pt;
      safeSetCapture(e.pointerId);
      const rad = brushRadiusFrac(state.maskBrush);
      destMask.dab(pt.nx, pt.ny, rad, erase);
      if (!erase && state.bloomRegion !== 'block' && bloomBlockMask.hasStroke) {
        bloomBlockMask.dab(pt.nx, pt.ny, rad, true);
      }
      invalidateBloomMasks();
      return;
    }

    // 3. Manual Topography Flow Brush (Flow + / Flow - / Neutral)
    if (state.bloomTool.startsWith('flow-')) {
      if (e.button !== 0) return;
      const flowMode =
        state.bloomTool === 'flow-fast'
          ? 'fast'
          : state.bloomTool === 'flow-slow'
            ? 'slow'
            : 'erase';
      isPaintingFlow = true;
      didMutateFlow = true;
      lastFlowPt = pt;
      hoverBrushPt = pt;
      safeSetCapture(e.pointerId);
      bloomFlowMap.dab(pt.nx, pt.ny, brushRadiusFrac(state.maskBrush), flowMode);
      invalidateBloomField();
      return;
    }
  }

  const allowRightClickSam = state.maskTool === 'sam' && e.button === 2;
  if (!state.maskEnabled || compareMode || (e.button !== 0 && !allowRightClickSam)) return;
  e.preventDefault();
  const pt = pointerToNormalized(e);
  if (!pt) return;

  // Interactive Smart Click (SlimSAM: left-click = + subject, right-click or Alt+click = - exclude)
  if (state.maskTool === 'sam') {
    if (isRunningAi || isExporting) return;
    const runMediaVer = mediaVersion;
    const runResetVer = resetVersion;
    isRunningAi = true;
    const isPositive = e.button === 0 && !e.altKey;
    samPoints.push({ nx: pt.nx, ny: pt.ny, label: isPositive ? 1 : 0 });
    dirtyRender = true;
    ui.setAiProgress(true, 0.05, 'Running SlimSAM...');
    try {
      const srcIdx = getActiveSourceFrameIndex();
      const sc = getSourceCanvasForFrame(srcIdx);
      const frameKey = `${mediaVersion}:${srcIdx}`;
      const res = await runSmartClickSegment(
        sc,
        frameKey,
        samPoints,
        subjectMask.width,
        subjectMask.height,
        (frac, msg) => ui.setAiProgress(true, frac, msg)
      );
      if (mediaVersion !== runMediaVer || resetVersion !== runResetVer) return;
      rawAiMatte = { alpha: res.alpha, width: res.width, height: res.height };
      applyRefinedRawMatte();
      commitHistory(true, `Smart click (${samPoints.length}pt)`);
      ui.showToast(
        `Smart click ${isPositive ? '+' : '-'} (IoU ${(res.score * 100).toFixed(0)}%)`,
        1600
      );
    } catch (err) {
      if (mediaVersion !== runMediaVer || resetVersion !== runResetVer) return;
      samPoints.pop();
      console.error(err);
      const msg = err?.message || String(err || 'error');
      ui.showToast(`SlimSAM failed: ${msg}`, 3500);
    } finally {
      ui.setAiProgress(false);
      isRunningAi = false;
      dirtyRender = true;
    }
    return;
  }

  // Magic Wand click-to-select contiguous color region
  if (state.maskTool === 'wand') {
    const f = media.frames[getActiveSourceFrameIndex()];
    const { alpha, count } = magicWandFloodFill(
      f.rgba,
      media.width,
      media.height,
      subjectMask.width,
      subjectMask.height,
      pt.nx,
      pt.ny,
      state.wandTolerance
    );
    const subtract = Boolean(e.altKey);
    subjectMask.applyAlphaSelection(alpha, subtract, false);
    rawAiMatte = null;
    invalidateBloomLayers();
    invalidateBloomField();
    if (isCutoutMaskMode()) invalidateGridCache();
    else dirtyRender = true;
    const pct = Math.max(1, Math.round((count / (subjectMask.width * subjectMask.height)) * 100));
    commitHistory(true, subtract ? 'Wand subtract' : 'Wand select');
    ui.showToast(`${subtract ? 'Subtracted' : 'Selected'} ${pct}%`, 1200);
    return;
  }

  // Freehand Lasso start
  if (state.maskTool === 'lasso') {
    isLassoing = true;
    lassoErase = Boolean(e.altKey);
    lassoPoints = [pt];
    safeSetCapture(e.pointerId);
    dirtyRender = true;
    return;
  }

  // Brush / Erase start
  isBrushing = true;
  didMutateMask = true;
  rawAiMatte = null;
  lastBrushPt = pt;
  hoverBrushPt = pt;
  safeSetCapture(e.pointerId);
  subjectMask.dab(pt.nx, pt.ny, brushRadiusFrac(state.maskBrush), state.maskTool === 'erase');
  invalidateBloomLayers();
  invalidateBloomField();
  if (isCutoutMaskMode()) invalidateGridCache();
  else dirtyRender = true;
});

canvas.addEventListener('pointermove', (e) => {
  if (isPanning && panStart) {
    panX = panStart.panX + (e.clientX - panStart.x);
    panY = panStart.panY + (e.clientY - panStart.y);
    applyCanvasTransform();
    return;
  }

  if (isDraggingSplit && compareMode) {
    const pt = pointerToNormalized(e);
    if (pt) {
      compareSplit = pt.nx;
      dirtyRender = true;
    }
    return;
  }

  if (isDrawingTouch) {
    const pt = pointerToNormalized(e);
    if (pt) {
      const prev = activeTouchPts[activeTouchPts.length - 1];
      if (!prev || Math.hypot(pt.nx - prev.nx, pt.ny - prev.ny) > 0.006) {
        activeTouchPts.push(pt);
      }
      dirtyRender = true;
    }
    return;
  }

  if (isLassoingBloomRegion) {
    const pt = pointerToNormalized(e);
    if (pt) {
      const prev = bloomLassoPoints[bloomLassoPoints.length - 1];
      if (!prev || Math.hypot(pt.nx - prev.nx, pt.ny - prev.ny) > 0.005) {
        bloomLassoPoints.push(pt);
      }
      dirtyRender = true;
    }
    return;
  }

  if (isBrushingBloomRegion && lastBloomBrushPt) {
    const pt = pointerToNormalized(e);
    if (pt) {
      hoverBrushPt = pt;
      const destMask = getActiveBloomMask();
      const erase = state.bloomTool === 'region-erase';
      const rad = brushRadiusFrac(state.maskBrush);
      didMutateBloomRegion = true;
      destMask.strokeLine(lastBloomBrushPt.nx, lastBloomBrushPt.ny, pt.nx, pt.ny, rad, erase);
      if (!erase && state.bloomRegion !== 'block' && bloomBlockMask.hasStroke) {
        bloomBlockMask.strokeLine(lastBloomBrushPt.nx, lastBloomBrushPt.ny, pt.nx, pt.ny, rad, true);
      }
      lastBloomBrushPt = pt;
      invalidateBloomMasks();
    }
    return;
  }

  if (isPaintingFlow && lastFlowPt) {
    const pt = pointerToNormalized(e);
    if (pt) {
      hoverBrushPt = pt;
      const flowMode =
        state.bloomTool === 'flow-fast'
          ? 'fast'
          : state.bloomTool === 'flow-slow'
            ? 'slow'
            : 'erase';
      didMutateFlow = true;
      bloomFlowMap.strokeLine(
        lastFlowPt.nx,
        lastFlowPt.ny,
        pt.nx,
        pt.ny,
        brushRadiusFrac(state.maskBrush),
        flowMode
      );
      lastFlowPt = pt;
      invalidateBloomField();
    }
    return;
  }

  if (isBloomToolActive() && !compareMode && !maskOverlay) {
    const pt = pointerToNormalized(e);
    if (
      pt &&
      (state.bloomTool.startsWith('flow-') ||
        state.bloomTool === 'region-paint' ||
        state.bloomTool === 'region-erase')
    ) {
      hoverBrushPt = pt;
      dirtyRender = true;
    }
    return;
  }

  if (!state.maskEnabled || compareMode) return;
  const pt = pointerToNormalized(e);
  if (!pt) return;

  if (isLassoing) {
    const prev = lassoPoints[lassoPoints.length - 1];
    if (!prev || Math.hypot(pt.nx - prev.nx, pt.ny - prev.ny) > 0.005) {
      lassoPoints.push(pt);
    }
    dirtyRender = true;
    return;
  }

  hoverBrushPt = pt;
  if (isBrushing && lastBrushPt) {
    didMutateMask = true;
    subjectMask.strokeLine(
      lastBrushPt.nx,
      lastBrushPt.ny,
      pt.nx,
      pt.ny,
      brushRadiusFrac(state.maskBrush),
      state.maskTool === 'erase'
    );
    lastBrushPt = pt;
    invalidateBloomLayers();
    invalidateBloomField();
    if (isCutoutMaskMode()) invalidateGridCache();
    else dirtyRender = true;
    return;
  }
  dirtyRender = true;
});

const stopBrushing = (e) => {
  if (e?.pointerType === 'touch') {
    hoverBrushPt = null;
  }
  if (isPanning) {
    isPanning = false;
    panStart = null;
    stageEl.classList.remove('panning');
  }
  isDraggingSplit = false;
  if (isLassoing) {
    const pts = lassoPoints;
    const subtract = lassoErase;
    isLassoing = false;
    lassoPoints = [];
    if (pts.length >= 3) {
      const { alpha, count } = rasterizePolygonMask(pts, subjectMask.width, subjectMask.height);
      if (count > 0) {
        subjectMask.applyAlphaSelection(alpha, subtract, false);
        rawAiMatte = null;
        invalidateBloomLayers();
        invalidateBloomField();
        if (isCutoutMaskMode()) invalidateGridCache();
        else dirtyRender = true;
        commitHistory(true, subtract ? 'Lasso erase' : 'Lasso select');
        ui.showToast(subtract ? 'Lasso subtracted' : 'Lasso filled', 1100);
      } else {
        dirtyRender = true;
      }
    } else {
      dirtyRender = true;
    }
  }
  if (isDrawingTouch) {
    const pts = activeTouchPts;
    isDrawingTouch = false;
    activeTouchPts = [];
    if (pts.length > 0) {
      let pathLen = 0;
      for (let i = 1; i < pts.length; i++) {
        pathLen += Math.hypot(pts[i].nx - pts[i - 1].nx, pts[i].ny - pts[i - 1].ny);
      }
      if (pts.length >= 2 && pathLen >= 0.015) {
        bloomSeeds.push({ type: 'stroke', points: pts });
      } else {
        bloomSeeds.push({ type: 'point', nx: pts[0].nx, ny: pts[0].ny });
      }
      invalidateBloomField();
      syncTimelineVisibility();
      bloomFrameIdx = 0;
      accumMs = 0;
      isPlaying = true;
      ui.setPlaying(true);
      commitHistory(false, `Touch #${bloomSeeds.length}`, true);
      ui.showToast(`Touch #${bloomSeeds.length} placed · blooming`, 1200);
    }
  }
  if (isLassoingBloomRegion) {
    const pts = bloomLassoPoints;
    const subtract = bloomLassoErase;
    isLassoingBloomRegion = false;
    bloomLassoPoints = [];
    if (pts.length >= 3) {
      const destMask = getActiveBloomMask();
      const region = state.bloomRegion === 'block' ? 'block' : 'target';
      const { alpha, count } = rasterizePolygonMask(pts, destMask.width, destMask.height);
      if (count > 0) {
        destMask.applyAlphaSelection(alpha, subtract, false);
        if (subtract) pruneMaskIfEmpty(destMask);
        if (!subtract && region === 'target' && bloomBlockMask.hasStroke) {
          bloomBlockMask.applyAlphaSelection(alpha, true, false);
          pruneMaskIfEmpty(bloomBlockMask);
        }
        invalidateBloomMasks();
        ensureBloomVisibleFrame('field', false);
        const layerLbl = region === 'block' ? 'block' : 'receive';
        commitHistory(false, `Bloom lasso ${subtract ? '-' : '+'} ${layerLbl}`, true);
        ui.showToast(`Lasso ${subtract ? 'subtracted' : 'added'} (${layerLbl})`, 1100);
      } else {
        dirtyRender = true;
      }
    } else {
      dirtyRender = true;
    }
  }
  if (isBrushingBloomRegion && didMutateBloomRegion) {
    const destMask = getActiveBloomMask();
    const erase = state.bloomTool === 'region-erase';
    const region = state.bloomRegion === 'block' ? 'block' : 'target';
    if (erase) pruneMaskIfEmpty(destMask);
    else if (region === 'target' && bloomBlockMask.hasStroke) pruneMaskIfEmpty(bloomBlockMask);
    invalidateBloomMasks();
    ensureBloomVisibleFrame('field', false);
    const layerLbl = region === 'block' ? 'block' : 'receive';
    commitHistory(false, `Bloom ${erase ? 'erase' : 'brush'} ${layerLbl}`, true);
  }
  isBrushingBloomRegion = false;
  didMutateBloomRegion = false;
  lastBloomBrushPt = null;
  if (isPaintingFlow && didMutateFlow) {
    const lbl =
      state.bloomTool === 'flow-fast'
        ? 'Flow + highway'
        : state.bloomTool === 'flow-slow'
          ? 'Flow - barrier'
          : 'Flow erase';
    commitHistory(false, lbl, true);
  }
  isPaintingFlow = false;
  didMutateFlow = false;
  lastFlowPt = null;
  if (isBrushing && didMutateMask) {
    invalidateBloomLayers();
    invalidateBloomField();
    commitHistory(true, state.maskTool === 'erase' ? 'Erase stroke' : 'Brush stroke');
  }
  isBrushing = false;
  didMutateMask = false;
  lastBrushPt = null;
};
canvas.addEventListener('pointerup', stopBrushing);
canvas.addEventListener('pointercancel', stopBrushing);
canvas.addEventListener('pointerleave', () => {
  hoverBrushPt = null;
  if (state.maskEnabled || isBloomToolActive()) dirtyRender = true;
});

// --- Drag & Drop ---
let dragDepth = 0;
stageEl.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  dropOverlay.hidden = false;
});
stageEl.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
});
stageEl.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.hidden = true;
});
stageEl.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.hidden = true;
  const file = e.dataTransfer?.files?.[0];
  if (file) handleLoadFile(file);
});

// --- Clipboard Paste (Ctrl+V) ---
window.addEventListener('paste', (e) => {
  const active = document.activeElement;
  const isText =
    active &&
    (active.tagName === 'TEXTAREA' ||
      (active.tagName === 'INPUT' && (active.type === 'text' || active.type === 'search')));
  if (isText) return;
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.kind === 'file') {
      const f = item.getAsFile();
      if (f) {
        e.preventDefault();
        handleLoadFile(f);
        return;
      }
    }
  }
});

// --- Wheel Shortcuts on Canvas (Scroll: brush size, Alt+Scroll: columns, Shift+Scroll: contrast) ---
canvas.addEventListener(
  'wheel',
  (e) => {
    if (!keysOverlay.hidden || e.ctrlKey || e.metaKey) return;
    // Plain scroll (no modifiers) only resizes brush when a brush tool is actually active
    if (!e.altKey && !e.shiftKey && !isBrushActiveForResizing()) return;
    // Ignore ASCII-only wheel shortcuts in B&W photo bloom mode
    if (state.bloomEnabled && state.bloomRevealMode === 'bw-to-photo' && (e.altKey || e.shiftKey)) {
      return;
    }
    const res = applyWheelStep(state, e);
    if (!res) return;
    e.preventDefault();
    if (!res.changed) return;
    ui.syncFromState();
    if (res.gridDirty) invalidateGridCache();
    else dirtyRender = true;
    scheduleHistoryCommit(res.label, 350);
    ui.showToast(res.label, 900);
  },
  { passive: false }
);

// --- Keyboard Shortcuts ---
window.addEventListener('keydown', (e) => {
  const active = document.activeElement;
  const isTextInput =
    active &&
    (active.tagName === 'TEXTAREA' ||
      (active.tagName === 'INPUT' && (active.type === 'text' || active.type === 'search')));

  if ((e.ctrlKey || e.metaKey) && !e.altKey && !isTextInput) {
    const k = e.key.toLowerCase();
    if (k === 'z') {
      e.preventDefault();
      if (e.shiftKey) performRedo();
      else performUndo();
      return;
    }
    if (k === 'y') {
      e.preventDefault();
      performRedo();
      return;
    }
  }

  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = active?.tagName;
  if (isTextInput || tag === 'SELECT') {
    if (e.key === 'Escape' && !keysOverlay.hidden) setKeysOpen(false);
    return;
  }
  // When focused on a range slider, preserve native ArrowLeft/ArrowRight scrubbing
  if (tag === 'INPUT' && active.type === 'range' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    return;
  }
  // Guard brush-size [ / ] when no brush tool is active, and ASCII-only keys during B&W photo bloom
  if ((e.key === '[' || e.key === ']') && !isBrushActiveForResizing()) return;
  const lowerKey = (e.key || '').toLowerCase();
  if (
    state.bloomEnabled &&
    state.bloomRevealMode === 'bw-to-photo' &&
    ((e.key >= '1' && e.key <= '5') ||
      e.key === '-' ||
      e.key === '=' ||
      e.key === '+' ||
      lowerKey === 'd' ||
      lowerKey === 'g' ||
      lowerKey === 'i')
  ) {
    return;
  }

  const action = applyKeyShortcut(state, e);
  if (!action) return;
  e.preventDefault();

  if (action.type === 'close-overlay') {
    if (!keysOverlay.hidden) setKeysOpen(false);
    return;
  }
  if (action.type === 'toggle-keys') {
    setKeysOpen(keysOverlay.hidden);
    return;
  }
  if (action.type === 'toggle-play') {
    if (getEffectiveFrameCount() > 1) {
      isPlaying = !isPlaying;
      accumMs = 0;
      ui.setPlaying(isPlaying);
    }
    return;
  }
  if (action.type === 'toggle-compare') {
    compareMode = !compareMode;
    ui.setCompare(compareMode);
    dirtyRender = true;
    renderCurrentFrame();
    return;
  }
  if (action.type === 'toggle-mask-overlay') {
    if (!state.maskEnabled) {
      state.maskEnabled = true;
      ui.syncFromState();
    }
    maskOverlay = !maskOverlay;
    ui.setMaskOverlay(maskOverlay);
    dirtyRender = true;
    ui.showToast(maskOverlay ? 'Quick mask: on' : 'Quick mask: off', 950);
    return;
  }
  if (action.type === 'cycle-zoom') {
    viewZoom = viewZoom === 1 ? 2 : viewZoom === 2 ? 3 : 1;
    applyCanvasTransform();
    ui.showToast(`Zoom: ${viewZoom}×`, 900);
    return;
  }
  if (action.type === 'reset-zoom') {
    if (viewZoom !== 1 || panX !== 0 || panY !== 0) {
      viewZoom = 1;
      applyCanvasTransform();
      ui.showToast('Zoom: 1×', 900);
    }
    return;
  }
  if (action.type === 'open-file') {
    ui.els.fileInput.click();
    return;
  }
  if (action.type === 'step-frame') {
    const total = getEffectiveFrameCount();
    if (total > 1) {
      isPlaying = false;
      ui.setPlaying(false);
      if (state.bloomEnabled) {
        bloomFrameIdx = (bloomFrameIdx + action.delta + total) % total;
      } else {
        frameIndex = (frameIndex + action.delta + total) % total;
      }
      dirtyRender = true;
    }
    return;
  }
  if (action.type === 'bloom-touch') {
    if (bloomSamPoints.length > 0) resetBloomSamSession();
    ui.openBloomSection();
    if (maskOverlay) {
      maskOverlay = false;
      ui.setMaskOverlay(false);
    }
    ui.syncFromState();
    syncBloomRegionUI();
    syncTimelineVisibility();
    if (action.commit) {
      bloomFrameIdx = 0;
      accumMs = 0;
      isPlaying = bloomSeeds.length > 0 || media.frames.length > 1;
      ui.setPlaying(isPlaying);
      invalidateBloomField();
      invalidateBloomLayers();
      commitHistory(false, action.label || 'Bloom tool: touch');
    }
    dirtyRender = true;
    ui.showToast(action.label || 'Bloom tool: touch', 950);
    return;
  }
  if (action.type === 'state') {
    if (state.bloomTool !== 'region-sam' && bloomSamPoints.length > 0) {
      resetBloomSamSession();
    }
    ui.syncFromState();
    syncBloomRegionUI();
    if (action.gridDirty) invalidateGridCache();
    else dirtyRender = true;
    if (action.commit) commitHistory(false, action.label || 'Edit');
    else if (action.debounced) scheduleHistoryCommit(action.label || 'Edit', 350);
    if (action.label) ui.showToast(action.label, 950);
  }
});

// --- Resize Handling ---
const ro = new ResizeObserver(() => fitCanvasToViewport());
ro.observe(viewportEl);
window.addEventListener('resize', () => fitCanvasToViewport());

// --- Animation Loop ---
function tick(now) {
  const dt = Math.min(250, Math.max(0, now - lastTickMs));
  lastTickMs = now;

  if (isPlaying && !isExporting) {
    if (state.bloomEnabled && bloomSeeds.length > 0) {
      const spec = getBloomTimelineSpec(state);
      accumMs += dt;
      if (accumMs >= spec.delayMs) {
        accumMs %= spec.delayMs;
        bloomFrameIdx = (bloomFrameIdx + 1) % spec.frameCount;
        dirtyRender = true;
      }
    } else if (media.frames.length > 1) {
      const step = Math.max(1, state.frameStep || 1);
      const frameDelay = (media.frames[frameIndex].delayMs * step) / Math.max(0.25, state.playbackRate || 1);
      accumMs += dt;
      if (accumMs >= frameDelay) {
        accumMs %= frameDelay;
        frameIndex = (frameIndex + step) % media.frames.length;
        dirtyRender = true;
      }
    }
  }

  if (dirtyRender) {
    renderCurrentFrame();
  }

  requestAnimationFrame(tick);
}

// Boot with starter animated sample
applyNewMedia(media);
requestAnimationFrame(tick);
