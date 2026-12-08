/**
 * Entry point for the ASCII Media Converter (`converter.html`).
 * Handles media loading (drop / paste / file picker / animated starter sample),
 * cached ASCII grid conversion, smooth animated GIF/video playback,
 * interactive Subject Mask brushing, compare view, and multi-format export.
 */

import { createConverterState, DEFAULT_CONVERTER_STATE, STYLE_PRESETS } from './state.js';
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
const history = new HistoryStack(40);

const gridCache = new Map();
const srcCanvas = document.createElement('canvas');
let cachedSrcIdx = -1;

let frameIndex = 0;
let isPlaying = true;
let compareMode = false;
let compareSplit = 0.5;
let isDraggingSplit = false;
let maskOverlay = false;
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
let lastGridDimsKey = '';

let cssW = 360;
let cssH = 360;
let dpr = 1;
let dirtyRender = true;

// Brush / Lasso / Smart Click pointer state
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
let mediaVersion = 0;
let pendingCommitTimer = null;
let pendingCommitLabel = 'Edit';

function getGuideLumaForCurrentFrame() {
  const key = `${mediaVersion}:${frameIndex}:${subjectMask.width}x${subjectMask.height}`;
  if (guideLumaCache.key === key && guideLumaCache.data) return guideLumaCache.data;
  const f = media.frames[Math.min(frameIndex, media.frames.length - 1)];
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

function captureSnapshot(reuseMaskSnap = null) {
  return {
    state: { ...state },
    mask: reuseMaskSnap || subjectMask.snapshot(),
    rawMatte: rawAiMatte,
    samPoints: samPoints.map((p) => ({ ...p })),
  };
}

function syncHistoryUI() {
  ui.renderHistory(history.list(), history.canUndo, history.canRedo);
}

function commitHistory(maskChanged = false, label = 'Edit') {
  clearPendingCommit();
  const prev = history.present;
  if (!maskChanged && prev && statesEqual(prev.state, state)) {
    return;
  }
  const snap = captureSnapshot(maskChanged ? null : prev?.mask || null);
  history.push(snap, label);
  syncHistoryUI();
}

function applySnapshot(snap) {
  if (!snap) return;
  Object.assign(state, snap.state);
  subjectMask.restore(snap.mask);
  rawAiMatte = snap.rawMatte || null;
  samPoints = (snap.samPoints || []).map((p) => ({ ...p }));
  ui.syncFromState();
  syncHistoryUI();
  invalidateGridCache();
}

function performUndo() {
  if (pendingCommitTimer !== null) {
    clearPendingCommit();
    commitHistory(false, pendingCommitLabel);
  }
  const prev = history.undo();
  if (!prev) return;
  applySnapshot(prev);
  ui.showToast(`Undo: ${prev.label}`, 1100);
}

function performRedo() {
  clearPendingCommit();
  const next = history.redo();
  if (!next) return;
  applySnapshot(next);
  ui.showToast(`Redo: ${next.label}`, 1100);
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
  dirtyRender = true;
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
  const idx = Math.max(0, Math.min(media.frames.length - 1, frameIndex));
  const frame = media.frames[idx];

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const grid = getGridForFrame(idx);
  const dimKey = `${mediaVersion}:${grid.cols}x${grid.rows}`;
  if (dimKey !== lastGridDimsKey) {
    lastGridDimsKey = dimKey;
    ui.updateGridMeta(media, grid.cols, grid.rows);
  }

  if (compareMode) {
    const sc = getSourceCanvasForFrame(idx);
    renderCompositeFrame(ctx, cssW, cssH, grid, sc, state, {
      transparentBg: false,
      mask: subjectMask,
    });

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

    // Crisp 1px vertical TUI divider + corner tags
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(splitX + 0.5, 0);
    ctx.lineTo(splitX + 0.5, cssH);
    ctx.stroke();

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
      ctx.fillStyle = 'rgba(5,5,5,0.82)';
      ctx.fillRect(cssW - 48, 6, 42, 16);
      ctx.fillStyle = '#e8e8e8';
      ctx.textAlign = 'right';
      ctx.fillText('ascii', cssW - 11, 9);
    }
    ctx.restore();
  } else if (maskOverlay && state.maskEnabled) {
    const sc = getSourceCanvasForFrame(idx);
    renderQuickMaskView(sc);
  } else {
    const needsSource = state.photoBlend > 0.01 || (state.maskEnabled && subjectMask.hasStroke);
    const sc = needsSource ? getSourceCanvasForFrame(idx) : null;
    renderCompositeFrame(ctx, cssW, cssH, grid, sc, state, {
      transparentBg: false,
      mask: subjectMask,
    });
  }

  // Live hover brush reticle (preview only; never rendered in exports)
  const isBrushTool = state.maskTool === 'paint' || state.maskTool === 'erase';
  if (state.maskEnabled && !compareMode && isBrushTool && hoverBrushPt) {
    const rad = Math.max(3, (state.maskBrush / 200) * Math.min(cssW, cssH));
    ctx.save();
    ctx.beginPath();
    ctx.arc(hoverBrushPt.nx * cssW, hoverBrushPt.ny * cssH, rad, 0, Math.PI * 2);
    ctx.strokeStyle = state.maskTool === 'erase' ? '#ff6b6b' : '#ffffff';
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 3]);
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
  if (state.maskEnabled && !compareMode && state.maskTool === 'sam' && samPoints.length > 0) {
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

  ui.updateTimeline(idx, media.frames.length, frame.delayMs);
  dirtyRender = false;
}

function applyNewMedia(nextMedia) {
  media = nextMedia;
  mediaVersion++;
  autoBounds = computeGlobalAutoContrastBounds(media.frames, media.width, media.height);
  subjectMask.resize(media.width, media.height);
  rawAiMatte = null;
  samPoints = [];
  guideLumaCache = { key: null, data: null };
  clearSmartClickCache();
  gridCache.clear();
  cachedSrcIdx = -1;
  frameIndex = 0;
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
  ui.setPlaying(isPlaying);
  ui.setCompare(false);
  ui.setMaskOverlay(false);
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
    const hadMask = subjectMask.hasStroke || samPoints.length > 0;
    Object.assign(state, DEFAULT_CONVERTER_STATE);
    subjectMask.clear();
    rawAiMatte = null;
    samPoints = [];
    compareMode = false;
    compareSplit = 0.5;
    maskOverlay = false;
    viewZoom = 1;
    applyCanvasTransform();
    ui.syncFromState();
    ui.setCompare(false);
    ui.setMaskOverlay(false);
    invalidateGridCache();
    commitHistory(hadMask, 'Reset defaults');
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

  onToggleCompare() {
    compareMode = !compareMode;
    ui.setCompare(compareMode);
    dirtyRender = true;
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
    ui.syncFromState();
    invalidateGridCache();
    commitHistory(false, `Preset: ${preset.label}`);
    ui.showToast(`Preset: ${preset.label}`, 1200);
  },

  onTogglePlay() {
    if (media.frames.length <= 1) return;
    isPlaying = !isPlaying;
    accumMs = 0;
    ui.setPlaying(isPlaying);
  },

  onStepFrame(delta) {
    if (media.frames.length <= 1) return;
    isPlaying = false;
    ui.setPlaying(false);
    frameIndex = (frameIndex + delta + media.frames.length) % media.frames.length;
    dirtyRender = true;
  },

  onScrubFrame(idx) {
    if (media.frames.length <= 1) return;
    isPlaying = false;
    ui.setPlaying(false);
    frameIndex = Math.max(0, Math.min(media.frames.length - 1, idx));
    dirtyRender = true;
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
    invalidateGridCache();
    commitHistory(true, 'Invert mask');
    ui.showToast('Mask inverted');
  },

  onClearMask() {
    const hadMask = subjectMask.hasStroke || samPoints.length > 0;
    subjectMask.clear();
    rawAiMatte = null;
    samPoints = [];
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
    isRunningAi = true;
    ui.setAiProgress(true, 0.03, `Loading ${state.aiModel}...`);
    try {
      const sc = getSourceCanvasForFrame(frameIndex);
      const guide = getGuideLumaForCurrentFrame();
      const res = await runAiSubjectDetection(
        sc,
        subjectMask.width,
        subjectMask.height,
        state.aiModel,
        (frac, msg) => ui.setAiProgress(true, frac, msg),
        guide
      );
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
    isExporting = true;
    ui.setExportProgress(true, 0.02, 'Preparing GIF...');
    try {
      const res = await exportConvertedGif(
        media,
        state,
        { cellAspect, autoBounds, mask: subjectMask },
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
    isExporting = true;
    ui.setExportProgress(true, 0.02, 'Preparing MP4...');
    try {
      const res = await exportConvertedMp4(
        media,
        state,
        { cellAspect, autoBounds, mask: subjectMask },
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
      const res = await exportConvertedPng(media, frameIndex, state, {
        cellAspect,
        autoBounds,
        mask: subjectMask,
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
      const res = await copyConvertedPng(media, frameIndex, state, {
        cellAspect,
        autoBounds,
        mask: subjectMask,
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
      const res = exportConvertedSvg(media, frameIndex, state, {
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
      const grid = getGridForFrame(frameIndex);
      await copyConvertedText(grid);
      ui.showToast(`Copied ${grid.cols}×${grid.rows} ASCII text`);
    } catch (err) {
      console.error(err);
      ui.showToast('Clipboard copy blocked');
    }
  },

  onDownloadText() {
    const grid = getGridForFrame(frameIndex);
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
  if (state.maskEnabled && !compareMode && state.maskTool === 'sam') {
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
    canvas.setPointerCapture(e.pointerId);
    return;
  }

  // Draggable split-curtain compare slider
  if (compareMode && e.button === 0) {
    const pt = pointerToNormalized(e);
    if (!pt) return;
    isDraggingSplit = true;
    compareSplit = pt.nx;
    canvas.setPointerCapture(e.pointerId);
    dirtyRender = true;
    return;
  }

  const allowRightClickSam = state.maskTool === 'sam' && e.button === 2;
  if (!state.maskEnabled || compareMode || (e.button !== 0 && !allowRightClickSam)) return;
  const pt = pointerToNormalized(e);
  if (!pt) return;

  // Interactive Smart Click (SlimSAM: left-click = + subject, right-click or Alt+click = - exclude)
  if (state.maskTool === 'sam') {
    if (isRunningAi || isExporting) return;
    isRunningAi = true;
    const isPositive = e.button === 0 && !e.altKey;
    samPoints.push({ nx: pt.nx, ny: pt.ny, label: isPositive ? 1 : 0 });
    dirtyRender = true;
    ui.setAiProgress(true, 0.05, 'Running SlimSAM...');
    try {
      const sc = getSourceCanvasForFrame(frameIndex);
      const frameKey = `${mediaVersion}:${frameIndex}`;
      const res = await runSmartClickSegment(
        sc,
        frameKey,
        samPoints,
        subjectMask.width,
        subjectMask.height,
        (frac, msg) => ui.setAiProgress(true, frac, msg)
      );
      rawAiMatte = { alpha: res.alpha, width: res.width, height: res.height };
      applyRefinedRawMatte();
      commitHistory(true, `Smart click (${samPoints.length}pt)`);
      ui.showToast(
        `Smart click ${isPositive ? '+' : '-'} (IoU ${(res.score * 100).toFixed(0)}%)`,
        1600
      );
    } catch (err) {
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
    const f = media.frames[Math.min(frameIndex, media.frames.length - 1)];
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
    canvas.setPointerCapture(e.pointerId);
    dirtyRender = true;
    return;
  }

  // Brush / Erase start
  isBrushing = true;
  didMutateMask = true;
  rawAiMatte = null;
  lastBrushPt = pt;
  hoverBrushPt = pt;
  canvas.setPointerCapture(e.pointerId);
  subjectMask.dab(pt.nx, pt.ny, state.maskBrush / 200, state.maskTool === 'erase');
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
      state.maskBrush / 200,
      state.maskTool === 'erase'
    );
    lastBrushPt = pt;
    if (isCutoutMaskMode()) invalidateGridCache();
    else dirtyRender = true;
    return;
  }
  dirtyRender = true;
});

const stopBrushing = () => {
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
  if (isBrushing && didMutateMask) {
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
  if (state.maskEnabled) dirtyRender = true;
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
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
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

// --- Wheel Shortcuts on Stage (Scroll: brush size, Alt+Scroll: columns, Shift+Scroll: contrast) ---
stageEl.addEventListener(
  'wheel',
  (e) => {
    if (!keysOverlay.hidden || e.ctrlKey || e.metaKey) return;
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
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
    if (e.key === 'Escape' && !keysOverlay.hidden) setKeysOpen(false);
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
    if (media.frames.length > 1) {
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
    if (media.frames.length > 1) {
      isPlaying = false;
      ui.setPlaying(false);
      frameIndex = (frameIndex + action.delta + media.frames.length) % media.frames.length;
      dirtyRender = true;
    }
    return;
  }
  if (action.type === 'state') {
    ui.syncFromState();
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

  if (isPlaying && !isExporting && media.frames.length > 1) {
    const step = Math.max(1, state.frameStep || 1);
    const frameDelay = (media.frames[frameIndex].delayMs * step) / Math.max(0.25, state.playbackRate || 1);
    accumMs += dt;
    if (accumMs >= frameDelay) {
      accumMs %= frameDelay;
      frameIndex = (frameIndex + step) % media.frames.length;
      dirtyRender = true;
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
