/**
 * DOM bindings, state synchronization, conditional panels, progress bar, and toast controller
 * for the ASCII Media Converter (`converter.html`).
 */

import { TINT_PRESETS } from './state.js';

const $ = (id) => document.getElementById(id);

export function createConverterUI(state, handlers) {
  const els = {
    stage: $('stage'),
    fileInput: $('file-input'),
    btnOpen: $('btn-open'),
    btnCompare: $('btn-compare'),
    btnZoom: $('btn-zoom'),
    btnPlay: $('btn-play'),
    iconPlay: $('icon-play'),
    btnUndo: $('btn-undo'),
    btnRedo: $('btn-redo'),
    btnLoadSample: $('btn-load-sample'),
    btnReset: $('btn-reset'),
    toast: $('toast'),

    drawerScroll: $('drawer-scroll'),
    secEngine: $('sec-engine'),
    secColor: $('sec-color'),
    secExport: $('sec-export'),
    mobileJumpBtns: Array.from(document.querySelectorAll('.mobile-jump-btn')),
    presetBtns: Array.from(document.querySelectorAll('#preset-strip .preset-btn')),

    convTimeline: $('conv-timeline'),
    btnPrevFrame: $('btn-prev-frame'),
    btnNextFrame: $('btn-next-frame'),
    ctrlFrameScrub: $('ctrl-frame-scrub'),
    timelineMeta: $('timeline-meta'),
    mediaMeta: $('media-meta'),
    rowAnimControls: $('row-anim-controls'),
    ctrlFrameStep: $('ctrl-frame-step'),
    ctrlSpeed: $('ctrl-speed'),
    valSpeed: $('val-speed'),

    ctrlEngine: $('ctrl-engine'),
    ctrlCols: $('ctrl-cols'),
    valCols: $('val-cols'),
    rowCharset: $('row-charset'),
    ctrlCharset: $('ctrl-charset'),
    rowCustomRamp: $('row-custom-ramp'),
    ctrlCustomRamp: $('ctrl-custom-ramp'),
    wrapAutoSort: $('wrap-auto-sort'),
    ctrlAutoSort: $('ctrl-auto-sort'),
    rowShapeContrast: $('row-shape-contrast'),
    ctrlShapeContrast: $('ctrl-shape-contrast'),
    valShapeContrast: $('val-shape-contrast'),
    rowEdgeThresh: $('row-edge-thresh'),
    ctrlEdgeThresh: $('ctrl-edge-thresh'),
    valEdgeThresh: $('val-edge-thresh'),
    rowBrailleThresh: $('row-braille-thresh'),
    ctrlBrailleThresh: $('ctrl-braille-thresh'),
    valBrailleThresh: $('val-braille-thresh'),

    ctrlBrightness: $('ctrl-brightness'),
    valBrightness: $('val-brightness'),
    ctrlContrast: $('ctrl-contrast'),
    valContrast: $('val-contrast'),
    ctrlGamma: $('ctrl-gamma'),
    valGamma: $('val-gamma'),
    ctrlBlur: $('ctrl-blur'),
    valBlur: $('val-blur'),
    ctrlDither: $('ctrl-dither'),
    ctrlAutoContrast: $('ctrl-auto-contrast'),
    ctrlInvert: $('ctrl-invert'),

    ctrlColorMode: $('ctrl-color-mode'),
    tintGrid: $('tint-grid'),
    tintChips: Array.from(document.querySelectorAll('#tint-grid .pal-chip')),
    rowCustomFg: $('row-custom-fg'),
    ctrlFgColor: $('ctrl-fg-color'),
    ctrlBgColor: $('ctrl-bg-color'),
    ctrlBgCutout: $('ctrl-bg-cutout'),
    valBgCutout: $('val-bg-cutout'),
    ctrlPhotoBlend: $('ctrl-photo-blend'),
    valPhotoBlend: $('val-photo-blend'),

    ctrlMaskEnabled: $('ctrl-mask-enabled'),
    maskPanel: $('mask-panel'),
    ctrlMaskMode: $('ctrl-mask-mode'),
    btnMaskPaint: $('btn-mask-paint'),
    btnMaskErase: $('btn-mask-erase'),
    btnMaskLasso: $('btn-mask-lasso'),
    btnMaskWand: $('btn-mask-wand'),
    btnMaskSam: $('btn-mask-sam'),
    rowMaskBrush: $('row-mask-brush'),
    ctrlMaskBrush: $('ctrl-mask-brush'),
    valMaskBrush: $('val-mask-brush'),
    rowWandTol: $('row-wand-tol'),
    ctrlWandTol: $('ctrl-wand-tol'),
    valWandTol: $('val-wand-tol'),
    ctrlAiModel: $('ctrl-ai-model'),
    btnAutoBg: $('btn-auto-bg'),
    aiProgress: $('ai-progress'),
    aiProgressFill: $('ai-progress-fill'),
    aiStatus: $('ai-status'),
    ctrlMaskCutoff: $('ctrl-mask-cutoff'),
    valMaskCutoff: $('val-mask-cutoff'),
    ctrlMaskExpand: $('ctrl-mask-expand'),
    valMaskExpand: $('val-mask-expand'),
    ctrlMaskFeather: $('ctrl-mask-feather'),
    valMaskFeather: $('val-mask-feather'),
    ctrlMaskEdgeSnap: $('ctrl-mask-edgesnap'),
    ctrlMaskOverlay: $('ctrl-mask-overlay'),
    btnMaskInvert: $('btn-mask-invert'),
    btnMaskClear: $('btn-mask-clear'),
    maskHint: $('mask-hint'),

    secBloom: $('sec-bloom'),
    ctrlBloomEnabled: $('ctrl-bloom-enabled'),
    bloomPanel: $('bloom-panel'),
    ctrlBloomReveal: $('ctrl-bloom-reveal'),
    ctrlBloomSpread: $('ctrl-bloom-spread'),
    ctrlBloomEdge: $('ctrl-bloom-edge'),
    ctrlBloomTiming: $('ctrl-bloom-timing'),
    ctrlBloomEdgeWidth: $('ctrl-bloom-edge-width'),
    valBloomEdgeWidth: $('val-bloom-edge-width'),
    rowBloomHug: $('row-bloom-hug'),
    ctrlBloomHug: $('ctrl-bloom-hug'),
    valBloomHug: $('val-bloom-hug'),
    btnBloomTouch: $('btn-bloom-touch'),
    ctrlBloomTargetMode: $('ctrl-bloom-target-mode'),
    btnBloomLayerTarget: $('btn-bloom-layer-target'),
    btnBloomLayerBlock: $('btn-bloom-layer-block'),
    btnBloomSam: $('btn-bloom-sam'),
    btnBloomBrush: $('btn-bloom-brush'),
    btnBloomErase: $('btn-bloom-erase'),
    btnBloomLasso: $('btn-bloom-lasso'),
    btnBloomWand: $('btn-bloom-wand'),
    btnBloomAuto: $('btn-bloom-auto'),
    btnBloomSamNext: $('btn-bloom-sam-next'),
    rowBloomBrush: $('row-bloom-brush'),
    ctrlBloomBrush: $('ctrl-bloom-brush'),
    valBloomBrush: $('val-bloom-brush'),
    rowBloomWand: $('row-bloom-wand'),
    ctrlBloomWand: $('ctrl-bloom-wand'),
    valBloomWand: $('val-bloom-wand'),
    btnBloomFlowFast: $('btn-bloom-flow-fast'),
    btnBloomFlowSlow: $('btn-bloom-flow-slow'),
    btnBloomFlowErase: $('btn-bloom-flow-erase'),
    bloomAiProgress: $('bloom-ai-progress'),
    bloomAiProgressFill: $('bloom-ai-progress-fill'),
    bloomAiStatus: $('bloom-ai-status'),
    bloomHint: $('bloom-hint'),
    btnBloomReplay: $('btn-bloom-replay'),
    btnBloomClearSeeds: $('btn-bloom-clear-seeds'),
    btnBloomFromSubject: $('btn-bloom-from-subject'),
    btnBloomClearTarget: $('btn-bloom-clear-target'),
    btnBloomClearBlock: $('btn-bloom-clear-block'),
    btnBloomClearFlow: $('btn-bloom-clear-flow'),
    ctrlBloomKeepSubject: $('ctrl-bloom-keep-subject'),
    ctrlBloomRipple: $('ctrl-bloom-ripple'),
    ctrlBloomShowFlow: $('ctrl-bloom-show-flow'),
    ctrlBloomPause: $('ctrl-bloom-pause'),
    valBloomPause: $('val-bloom-pause'),
    ctrlBloomDuration: $('ctrl-bloom-duration'),
    valBloomDuration: $('val-bloom-duration'),
    ctrlBloomHold: $('ctrl-bloom-hold'),
    valBloomHold: $('val-bloom-hold'),
    ctrlBloomFps: $('ctrl-bloom-fps'),
    ctrlBloomEasing: $('ctrl-bloom-easing'),

    histCount: $('hist-count'),
    historyList: $('history-list'),

    rowGifOptions: $('row-gif-options'),
    ctrlExportScale: $('ctrl-export-scale'),
    ctrlExportColors: $('ctrl-export-colors'),
    btnExportGif: $('btn-export-gif'),
    exportProgress: $('export-progress'),
    progressFill: $('progress-fill'),
    exportStatus: $('export-status'),
    ctrlExportTransparent: $('ctrl-export-transparent'),
    btnExportMp4: $('btn-export-mp4'),
    btnExportPng: $('btn-export-png'),
    btnCopyPng: $('btn-copy-png'),
    btnExportSvg: $('btn-export-svg'),
    btnCopyTxt: $('btn-copy-txt'),
    btnDownloadTxt: $('btn-download-txt'),
  };

  let toastTimer = null;

  function showToast(msg, durationMs = 2400) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, durationMs);
  }

  function syncFromState() {
    els.ctrlFrameStep.value = String(state.frameStep);
    els.ctrlSpeed.value = String(state.playbackRate);
    els.valSpeed.textContent = `${state.playbackRate.toFixed(2)}×`;

    els.ctrlEngine.value = state.engine;
    els.ctrlCols.value = String(state.cols);
    els.valCols.textContent = String(state.cols);
    els.ctrlCharset.value = state.charset;
    els.ctrlCustomRamp.value = state.customRamp;
    els.ctrlAutoSort.checked = Boolean(state.autoSortRamp);

    const usesCharset = state.engine !== 'braille' && state.engine !== 'edges';
    const isBwPhotoBloom = Boolean(state.bloomEnabled && state.bloomRevealMode === 'bw-to-photo');
    els.rowCharset.hidden = !usesCharset;
    els.rowCustomRamp.hidden = !usesCharset || state.charset !== 'custom';
    els.wrapAutoSort.hidden = !usesCharset;

    els.ctrlEngine.disabled = isBwPhotoBloom;
    els.ctrlEngine.title = isBwPhotoBloom ? 'Only used in ASCII transition modes' : '';
    els.ctrlCharset.disabled = isBwPhotoBloom;
    els.ctrlCharset.title = isBwPhotoBloom ? 'Only used in ASCII transition modes' : '';
    els.ctrlCustomRamp.disabled = isBwPhotoBloom;
    els.ctrlAutoSort.disabled = isBwPhotoBloom;
    els.ctrlDither.disabled = isBwPhotoBloom || state.engine === 'edges';
    els.ctrlDither.title = isBwPhotoBloom
      ? 'Only used in ASCII transition modes'
      : state.engine === 'edges'
        ? 'Not used in Edges Only mode'
        : '';
    els.ctrlColorMode.disabled = isBwPhotoBloom;
    els.ctrlColorMode.title = isBwPhotoBloom ? 'Only used in ASCII transition modes' : '';

    els.rowShapeContrast.hidden = state.engine !== 'shape6d';
    els.ctrlShapeContrast.value = String(state.shapeContrast);
    els.valShapeContrast.textContent = state.shapeContrast.toFixed(1);

    els.rowEdgeThresh.hidden = state.engine !== 'sobel' && state.engine !== 'edges';
    els.ctrlEdgeThresh.value = String(state.edgeThreshold);
    els.valEdgeThresh.textContent = state.edgeThreshold.toFixed(2);

    els.rowBrailleThresh.hidden = state.engine !== 'braille';
    els.ctrlBrailleThresh.value = String(state.brailleThreshold);
    els.valBrailleThresh.textContent = String(state.brailleThreshold);

    els.ctrlBrightness.value = String(state.brightness);
    els.valBrightness.textContent = String(state.brightness);
    els.ctrlContrast.value = String(state.contrast);
    els.valContrast.textContent = state.contrast.toFixed(2);
    els.ctrlGamma.value = String(state.gamma);
    els.valGamma.textContent = state.gamma.toFixed(2);
    els.ctrlBlur.value = String(state.blur);
    els.valBlur.textContent = String(state.blur);
    els.ctrlDither.value = state.dither;
    els.ctrlAutoContrast.checked = Boolean(state.autoContrast);
    els.ctrlInvert.checked = Boolean(state.invert);

    els.ctrlColorMode.value = state.colorMode;
    els.tintGrid.hidden = state.colorMode !== 'tint';
    els.rowCustomFg.hidden = state.colorMode !== 'tint' || state.tintPreset !== 'custom';
    for (const chip of els.tintChips) {
      const isAct = chip.dataset.tint === state.tintPreset;
      chip.classList.toggle('active', isAct);
      chip.setAttribute('aria-pressed', String(isAct));
    }
    els.ctrlFgColor.value = state.fgColor;
    els.ctrlBgColor.value = state.bgColor;

    els.ctrlBgCutout.value = String(state.bgCutout);
    els.valBgCutout.textContent = String(state.bgCutout);
    els.ctrlPhotoBlend.value = String(state.photoBlend);
    els.valPhotoBlend.textContent = state.photoBlend.toFixed(2);

    els.ctrlMaskEnabled.checked = Boolean(state.maskEnabled);
    els.maskPanel.hidden = !state.maskEnabled;
    const bloomToolActive = Boolean(state.bloomEnabled && state.bloomTool && state.bloomTool !== 'none');
    els.stage.classList.toggle('mask-cursor', Boolean(state.maskEnabled && !bloomToolActive));
    els.stage.classList.toggle('bloom-cursor', bloomToolActive);
    els.ctrlMaskMode.value = state.maskMode;
    els.btnMaskPaint.classList.toggle('active-tool', !bloomToolActive && state.maskTool === 'paint');
    els.btnMaskErase.classList.toggle('active-tool', !bloomToolActive && state.maskTool === 'erase');
    els.btnMaskLasso.classList.toggle('active-tool', !bloomToolActive && state.maskTool === 'lasso');
    els.btnMaskWand.classList.toggle('active-tool', !bloomToolActive && state.maskTool === 'wand');
    els.btnMaskSam.classList.toggle('active-tool', !bloomToolActive && state.maskTool === 'sam');

    const isBrushTool = state.maskTool === 'paint' || state.maskTool === 'erase';
    els.rowMaskBrush.hidden = !isBrushTool;
    els.rowWandTol.hidden = state.maskTool !== 'wand';
    els.ctrlMaskBrush.value = String(state.maskBrush);
    els.valMaskBrush.textContent = String(state.maskBrush);
    els.ctrlWandTol.value = String(state.wandTolerance);
    els.valWandTol.textContent = String(state.wandTolerance);
    els.ctrlAiModel.value = state.aiModel;

    els.ctrlMaskCutoff.value = String(state.maskCutoff);
    els.valMaskCutoff.textContent = String(state.maskCutoff);
    els.ctrlMaskExpand.value = String(state.maskExpand);
    els.valMaskExpand.textContent = String(state.maskExpand);
    els.ctrlMaskFeather.value = String(state.maskFeather);
    els.valMaskFeather.textContent = String(state.maskFeather);
    els.ctrlMaskEdgeSnap.checked = Boolean(state.maskEdgeSnap);

    const isTouchUi =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(max-width: 820px), (pointer: coarse)')?.matches);
    const toolHints = isTouchUi
      ? {
          paint: 'drag to brush · use slider to resize',
          erase: 'drag to erase · use slider to resize',
          lasso: 'drag loop around subject',
          wand: 'tap region to select',
          sam: 'tap subject to select',
        }
      : {
          paint: 'drag to brush · scroll resizes · q show mask',
          erase: 'drag to erase · scroll resizes · q show mask',
          lasso: 'drag loop around subject · alt+drag subtracts',
          wand: 'click region to select · alt+click subtracts',
          sam: 'left-click + subject · right-click / alt - bg',
        };
    els.maskHint.textContent = toolHints[state.maskTool] || toolHints.paint;

    // Color Bloom controls
    els.ctrlBloomEnabled.checked = Boolean(state.bloomEnabled);
    els.bloomPanel.hidden = !state.bloomEnabled;
    els.ctrlBloomReveal.value = state.bloomRevealMode;
    els.ctrlBloomSpread.value = state.bloomSpread;
    els.ctrlBloomEdge.value = state.bloomEdgeStyle;
    els.ctrlBloomTiming.value = state.bloomTiming;
    els.ctrlBloomEdgeWidth.value = String(state.bloomEdgeWidth);
    els.valBloomEdgeWidth.textContent = Number(state.bloomEdgeWidth).toFixed(2);
    const usesHug =
      state.bloomSpread === 'object' ||
      state.bloomSpread === 'organic-object' ||
      state.bloomSpread === 'radial-object';
    els.rowBloomHug.hidden = !usesHug;
    els.ctrlBloomHug.value = String(state.bloomHugStrength);
    els.valBloomHug.textContent = String(state.bloomHugStrength);

    els.ctrlBloomTargetMode.value = state.bloomTargetMode || 'only';
    const isTargetLayer = (state.bloomRegion || 'target') !== 'block';
    els.btnBloomLayerTarget.classList.toggle('active-target', isTargetLayer);
    els.btnBloomLayerTarget.setAttribute('aria-selected', String(isTargetLayer));
    els.btnBloomLayerBlock.classList.toggle('active-block', !isTargetLayer);
    els.btnBloomLayerBlock.setAttribute('aria-selected', String(!isTargetLayer));

    els.btnBloomTouch.classList.toggle('active-tool', bloomToolActive && state.bloomTool === 'touch');
    els.btnBloomSam.classList.toggle('active-tool', bloomToolActive && state.bloomTool === 'region-sam');
    els.btnBloomBrush.classList.toggle('active-tool', bloomToolActive && state.bloomTool === 'region-paint');
    els.btnBloomErase.classList.toggle('active-tool', bloomToolActive && state.bloomTool === 'region-erase');
    els.btnBloomLasso.classList.toggle('active-tool', bloomToolActive && state.bloomTool === 'region-lasso');
    els.btnBloomWand.classList.toggle('active-tool', bloomToolActive && state.bloomTool === 'region-wand');
    els.btnBloomFlowFast.classList.toggle('active-tool', bloomToolActive && state.bloomTool === 'flow-fast');
    els.btnBloomFlowSlow.classList.toggle('active-tool', bloomToolActive && state.bloomTool === 'flow-slow');
    els.btnBloomFlowErase.classList.toggle('active-tool', bloomToolActive && state.bloomTool === 'flow-erase');

    const bloomNeedsBrush =
      bloomToolActive &&
      (state.bloomTool === 'region-paint' ||
        state.bloomTool === 'region-erase' ||
        state.bloomTool.startsWith('flow-'));
    els.rowBloomBrush.hidden = !bloomNeedsBrush;
    els.ctrlBloomBrush.value = String(state.maskBrush);
    els.valBloomBrush.textContent = String(state.maskBrush);
    els.rowBloomWand.hidden = !(bloomToolActive && state.bloomTool === 'region-wand');
    els.ctrlBloomWand.value = String(state.wandTolerance);
    els.valBloomWand.textContent = String(state.wandTolerance);
    if (!(bloomToolActive && state.bloomTool === 'region-sam')) {
      els.btnBloomSamNext.hidden = true;
    }

    const layerWord = isTargetLayer ? 'receive' : 'block';
    const bloomHints = isTouchUi
      ? {
          touch: 'tap origin points or drag contact line',
          'region-sam': `tap object to add to ${layerWord}`,
          'region-paint': `drag to paint ${layerWord} · use slider to resize`,
          'region-erase': `drag to erase ${layerWord} · use slider to resize`,
          'region-lasso': `drag loop for ${layerWord}`,
          'region-wand': `tap region for ${layerWord}`,
          'flow-fast': 'drag fast color highway (cyan)',
          'flow-slow': 'drag slow barrier wall (amber)',
          'flow-erase': 'drag to erase painted flow back to neutral',
          none: 'pick Receive/Block tools or Touch to edit bloom',
        }
      : {
          touch: 'click origin points or drag contact line · right-click removes',
          'region-sam': `left + ${layerWord} · right / alt - · shift+click adds next object`,
          'region-paint': `drag to paint ${layerWord} · scroll resizes · ctrl+z undo`,
          'region-erase': `drag to erase ${layerWord} · scroll resizes · ctrl+z undo`,
          'region-lasso': `drag loop for ${layerWord} · alt+drag subtracts`,
          'region-wand': `click region for ${layerWord} · alt+click subtracts`,
          'flow-fast': 'drag fast color highway (cyan) · scroll resizes',
          'flow-slow': 'drag slow barrier wall (amber) · scroll resizes',
          'flow-erase': 'drag to erase painted flow back to neutral',
          none: 'pick Touch, Receive/Block tools, or Flow brush to edit bloom',
        };
    els.bloomHint.textContent = bloomHints[state.bloomTool] || bloomHints.touch;

    els.ctrlBloomKeepSubject.checked = Boolean(state.bloomKeepSubject);
    els.ctrlBloomRipple.checked = Boolean(state.bloomTouchRipple);
    els.ctrlBloomPause.value = String(state.bloomStartPause);
    els.valBloomPause.textContent = `${Number(state.bloomStartPause).toFixed(1)}s`;
    els.ctrlBloomDuration.value = String(state.bloomDuration);
    els.valBloomDuration.textContent = `${Number(state.bloomDuration).toFixed(1)}s`;
    els.ctrlBloomHold.value = String(state.bloomEndHold);
    els.valBloomHold.textContent = `${Number(state.bloomEndHold).toFixed(1)}s`;
    els.ctrlBloomFps.value = String(state.bloomFps);
    els.ctrlBloomEasing.value = state.bloomEasing;

    els.ctrlExportScale.value = String(state.exportGifScale);
    els.ctrlExportColors.value = String(state.exportGifColors);
    els.ctrlExportTransparent.checked = Boolean(state.exportTransparent);
  }

  function updateMediaInfo(media, gridCols = null, gridRows = null) {
    const isAnim = media.frames.length > 1;
    const gridTag = gridCols && gridRows ? ` · ${gridCols}×${gridRows}ch` : '';
    els.mediaMeta.textContent = isAnim
      ? `${media.name} · ${media.width}×${media.height} · ${media.frames.length}f${gridTag}`
      : `${media.name} · ${media.width}×${media.height}${gridTag}`;
    els.convTimeline.hidden = !isAnim;
    els.btnPlay.hidden = !isAnim;
    els.rowAnimControls.hidden = !isAnim;
    els.stage.classList.toggle('static-media', !isAnim);
    els.ctrlFrameScrub.max = String(Math.max(0, media.frames.length - 1));
    els.ctrlFrameScrub.value = '0';
  }

  function updateGridMeta(media, gridCols, gridRows) {
    const isAnim = media.frames.length > 1;
    els.mediaMeta.textContent = isAnim
      ? `${media.name} · ${media.width}×${media.height} · ${media.frames.length}f · ${gridCols}×${gridRows}ch`
      : `${media.name} · ${media.width}×${media.height} · ${gridCols}×${gridRows}ch`;
  }

  function updateTimeline(frameIndex, frameCount, delayMs) {
    if (frameCount <= 1) return;
    const pad = frameCount >= 100 ? 3 : 2;
    const cur = String(frameIndex + 1).padStart(pad, '0');
    const tot = String(frameCount).padStart(pad, '0');
    const fps = Math.max(1, Math.round(1000 / Math.max(20, delayMs / Math.max(0.25, state.playbackRate))));
    els.ctrlFrameScrub.value = String(frameIndex);
    els.timelineMeta.textContent = `${cur}/${tot} · ${fps} fps`;
  }

  function setPlaying(playing) {
    els.iconPlay.textContent = playing ? 'pause' : 'play';
    els.btnPlay.setAttribute('aria-pressed', String(!playing));
  }

  function setCompare(active) {
    els.btnCompare.classList.toggle('active', active);
    els.btnCompare.setAttribute('aria-pressed', String(active));
    els.stage.classList.toggle('compare-cursor', active);
  }

  function setZoom(zoom) {
    els.btnZoom.textContent = `${zoom}×`;
    els.btnZoom.classList.toggle('active', zoom > 1);
  }

  function setMaskOverlay(active) {
    els.ctrlMaskOverlay.checked = Boolean(active);
  }

  function setBloomFlowOverlay(active) {
    els.ctrlBloomShowFlow.checked = Boolean(active);
  }

  function setBloomRegionStatus({ hasTarget = false, hasBlock = false, samPointCount = 0 } = {}) {
    els.btnBloomLayerTarget.classList.toggle('has-mask', Boolean(hasTarget));
    els.btnBloomLayerBlock.classList.toggle('has-mask', Boolean(hasBlock));
    const showNext = Boolean(
      state.bloomEnabled && state.bloomTool === 'region-sam' && samPointCount > 0
    );
    els.btnBloomSamNext.hidden = !showNext;
  }

  function openBloomSection(collapseOthers = false) {
    if (els.secBloom) els.secBloom.open = true;
    if (collapseOthers) {
      if (els.secEngine) els.secEngine.open = false;
      if (els.secColor) els.secColor.open = false;
    }
    if (els.secBloom && els.drawerScroll) {
      requestAnimationFrame(() => {
        els.secBloom.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }

  function setActivePreset(presetKey) {
    for (const btn of els.presetBtns) {
      const match = Boolean(presetKey && btn.dataset.preset === presetKey);
      btn.classList.toggle('active', match);
      btn.setAttribute('aria-pressed', String(match));
    }
  }

  function setExportMode(isAnimated) {
    if (els.rowGifOptions) els.rowGifOptions.hidden = !isAnimated;
    els.btnExportGif.classList.toggle('primary-btn', isAnimated);
    els.btnExportGif.classList.toggle('export-cta-top', isAnimated);
    els.btnExportGif.classList.toggle('secondary-btn', !isAnimated);

    els.btnExportPng.classList.toggle('primary-btn', !isAnimated);
    els.btnExportPng.classList.toggle('export-cta-top', !isAnimated);
    els.btnExportPng.classList.toggle('secondary-btn', isAnimated);
  }

  function setTimelineFrames(frameCount, hasMediaAnim = false) {
    const isAnim = frameCount > 1;
    els.convTimeline.hidden = !isAnim;
    els.btnPlay.hidden = !isAnim;
    els.rowAnimControls.hidden = !hasMediaAnim;
    els.stage.classList.toggle('static-media', !isAnim);
    els.ctrlFrameScrub.max = String(Math.max(0, frameCount - 1));
    setExportMode(Boolean(state.bloomEnabled || hasMediaAnim || isAnim));
  }

  function setUndoState(canUndo, canRedo = false) {
    els.btnUndo.disabled = !canUndo;
    if (els.btnRedo) els.btnRedo.disabled = !canRedo;
  }

  function renderHistory(items, canUndo, canRedo) {
    setUndoState(canUndo, canRedo);
    els.histCount.textContent = String(items.length);
    els.historyList.textContent = '';

    let activeEl = null;
    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hist-item';
      if (item.isCurrent) btn.classList.add('active');
      if (item.isFuture) btn.classList.add('future');
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', String(item.isCurrent));

      const num = document.createElement('span');
      num.className = 'hist-step-num';
      num.textContent = String(item.index + 1).padStart(2, '0');

      const lbl = document.createElement('span');
      lbl.className = 'hist-step-label';
      lbl.textContent = item.label;

      btn.append(num, lbl);
      btn.addEventListener('click', () => handlers.onJumpHistory(item.index));
      els.historyList.appendChild(btn);
      if (item.isCurrent) activeEl = btn;
    }

    if (activeEl) {
      const list = els.historyList;
      const top = activeEl.offsetTop;
      const bottom = top + activeEl.offsetHeight;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (bottom > list.scrollTop + list.clientHeight) {
        list.scrollTop = bottom - list.clientHeight;
      }
    }
  }

  function setAiProgress(visible, fraction = 0, label = '') {
    const pct = `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`;
    els.aiProgress.hidden = !visible;
    els.aiProgressFill.style.width = pct;
    if (label) els.aiStatus.textContent = label;
    els.btnAutoBg.disabled = visible;
    if (els.bloomAiProgress) {
      els.bloomAiProgress.hidden = !visible;
      els.bloomAiProgressFill.style.width = pct;
      if (label) els.bloomAiStatus.textContent = label;
      els.btnBloomSam.disabled = visible;
      if (els.btnBloomAuto) els.btnBloomAuto.disabled = visible;
    }
  }

  function setExportProgress(visible, fraction = 0, label = '') {
    els.exportProgress.hidden = !visible;
    els.progressFill.style.width = `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`;
    if (label) els.exportStatus.textContent = label;
    const exportBtns = [
      els.btnExportGif,
      els.btnExportMp4,
      els.btnExportPng,
      els.btnCopyPng,
      els.btnExportSvg,
      els.btnCopyTxt,
      els.btnDownloadTxt,
    ];
    for (const b of exportBtns) b.disabled = visible;
  }

  // Bind range helper (live preview on input, single labeled undo commit on change)
  const bindRange = (el, key, parse, onMutate, labelFn, commitFn = null) => {
    el.addEventListener('input', () => {
      const prevVal = state[key];
      state[key] = parse(el.value);
      syncFromState();
      onMutate(prevVal);
    });
    el.addEventListener('change', () => {
      const lbl = labelFn ? labelFn(state[key]) : key;
      if (commitFn) commitFn(lbl);
      else handlers.onCommitHistory(lbl);
    });
  };

  // Top HUD & file triggers
  const triggerOpen = () => els.fileInput.click();
  els.btnOpen.addEventListener('click', triggerOpen);
  els.fileInput.addEventListener('change', () => {
    const file = els.fileInput.files?.[0];
    els.fileInput.value = '';
    if (file) handlers.onLoadFile(file);
  });

  els.btnCompare.addEventListener('click', () => handlers.onToggleCompare());
  els.btnZoom.addEventListener('click', () => handlers.onCycleZoom());
  els.btnPlay.addEventListener('click', () => handlers.onTogglePlay());
  els.btnUndo.addEventListener('click', () => handlers.onUndo());
  els.btnRedo.addEventListener('click', () => handlers.onRedo());
  els.btnLoadSample.addEventListener('click', () => handlers.onLoadSample());
  els.btnReset.addEventListener('click', () => handlers.onReset());

  for (const btn of els.mobileJumpBtns) {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.dataset.jump);
      if (!target || !els.drawerScroll) return;
      target.open = true;
      for (const b of els.mobileJumpBtns) b.classList.toggle('active', b === btn);
      requestAnimationFrame(() => {
        const containerRect = els.drawerScroll.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        const top = targetRect.top - containerRect.top + els.drawerScroll.scrollTop;
        els.drawerScroll.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
      });
    });
  }

  for (const btn of els.presetBtns) {
    btn.addEventListener('click', () => handlers.onApplyPreset(btn.dataset.preset));
  }

  // Timeline
  els.btnPrevFrame.addEventListener('click', () => handlers.onStepFrame(-1));
  els.btnNextFrame.addEventListener('click', () => handlers.onStepFrame(1));
  els.ctrlFrameScrub.addEventListener('input', () => {
    handlers.onScrubFrame(Number(els.ctrlFrameScrub.value));
  });

  // Media controls
  els.ctrlFrameStep.addEventListener('change', () => {
    state.frameStep = Number(els.ctrlFrameStep.value) || 1;
    handlers.onRenderOnly();
    handlers.onCommitHistory(`Frame step: ${state.frameStep}×`);
  });
  bindRange(els.ctrlSpeed, 'playbackRate', parseFloat, () => handlers.onRenderOnly(), (v) => `Speed: ${v.toFixed(2)}×`);

  // Engine controls (invalidate AsciiGrid cache)
  els.ctrlEngine.addEventListener('change', () => {
    state.engine = els.ctrlEngine.value;
    syncFromState();
    handlers.onGridParamsChange();
    handlers.onCommitHistory(`Engine: ${els.ctrlEngine.selectedOptions[0]?.text || state.engine}`);
  });
  bindRange(els.ctrlCols, 'cols', (v) => parseInt(v, 10), () => handlers.onGridParamsChange(), (v) => `Columns: ${v}`);
  els.ctrlCharset.addEventListener('change', () => {
    state.charset = els.ctrlCharset.value;
    syncFromState();
    handlers.onGridParamsChange();
    handlers.onCommitHistory(`Charset: ${state.charset}`);
  });
  els.ctrlCustomRamp.addEventListener('input', () => {
    state.customRamp = els.ctrlCustomRamp.value;
    handlers.onGridParamsChange();
  });
  els.ctrlCustomRamp.addEventListener('change', () => {
    handlers.onCommitHistory('Custom ramp');
  });
  els.ctrlAutoSort.addEventListener('change', () => {
    state.autoSortRamp = els.ctrlAutoSort.checked;
    handlers.onGridParamsChange();
    handlers.onCommitHistory(`Auto-sort: ${state.autoSortRamp ? 'on' : 'off'}`);
  });
  bindRange(els.ctrlShapeContrast, 'shapeContrast', parseFloat, () => handlers.onGridParamsChange(), (v) => `Shape contrast: ${v.toFixed(1)}`);
  bindRange(els.ctrlEdgeThresh, 'edgeThreshold', parseFloat, () => handlers.onGridParamsChange(), (v) => `Edge thresh: ${v.toFixed(2)}`);
  bindRange(els.ctrlBrailleThresh, 'brailleThreshold', (v) => parseInt(v, 10), () => handlers.onGridParamsChange(), (v) => `Dot thresh: ${v}`);

  // Preprocess controls (invalidate AsciiGrid cache)
  bindRange(els.ctrlBrightness, 'brightness', (v) => parseInt(v, 10), () => handlers.onGridParamsChange(), (v) => `Brightness: ${v}`);
  bindRange(els.ctrlContrast, 'contrast', parseFloat, () => handlers.onGridParamsChange(), (v) => `Contrast: ${v.toFixed(2)}`);
  bindRange(els.ctrlGamma, 'gamma', parseFloat, () => handlers.onGridParamsChange(), (v) => `Gamma: ${v.toFixed(2)}`);
  bindRange(els.ctrlBlur, 'blur', (v) => parseInt(v, 10), () => handlers.onGridParamsChange(), (v) => `Pre-blur: ${v}`);
  els.ctrlDither.addEventListener('change', () => {
    state.dither = els.ctrlDither.value;
    handlers.onGridParamsChange();
    handlers.onCommitHistory(`Dither: ${state.dither}`);
  });
  els.ctrlAutoContrast.addEventListener('change', () => {
    state.autoContrast = els.ctrlAutoContrast.checked;
    handlers.onGridParamsChange();
    handlers.onCommitHistory(`Auto-contrast: ${state.autoContrast ? 'on' : 'off'}`);
  });
  els.ctrlInvert.addEventListener('change', () => {
    state.invert = els.ctrlInvert.checked;
    handlers.onGridParamsChange();
    handlers.onCommitHistory(`Invert: ${state.invert ? 'on' : 'off'}`);
  });

  // Color & mask controls
  els.ctrlColorMode.addEventListener('change', () => {
    state.colorMode = els.ctrlColorMode.value;
    if (state.colorMode === 'tint' && state.tintPreset !== 'custom') {
      const p = TINT_PRESETS[state.tintPreset];
      if (p) {
        state.fgColor = p.fg;
        state.bgColor = p.bg;
      }
    }
    syncFromState();
    handlers.onGridParamsChange();
    handlers.onCommitHistory(`Color: ${state.colorMode}`);
  });

  for (const chip of els.tintChips) {
    chip.addEventListener('click', () => {
      const key = chip.dataset.tint;
      state.tintPreset = key;
      if (key !== 'custom' && TINT_PRESETS[key]) {
        state.fgColor = TINT_PRESETS[key].fg;
        state.bgColor = TINT_PRESETS[key].bg;
      }
      syncFromState();
      handlers.onGridParamsChange();
      handlers.onCommitHistory(`Tint: ${key}`);
    });
  }

  els.ctrlFgColor.addEventListener('input', () => {
    state.fgColor = els.ctrlFgColor.value;
    state.tintPreset = 'custom';
    syncFromState();
    handlers.onGridParamsChange();
  });
  els.ctrlFgColor.addEventListener('change', () => {
    handlers.onCommitHistory(`Tint: ${state.fgColor}`);
  });

  els.ctrlBgColor.addEventListener('input', () => {
    state.bgColor = els.ctrlBgColor.value;
    handlers.onBloomLayersChange();
  });
  els.ctrlBgColor.addEventListener('change', () => {
    handlers.onCommitHistory(`Bg: ${state.bgColor}`);
  });

  bindRange(els.ctrlBgCutout, 'bgCutout', (v) => parseInt(v, 10), () => handlers.onGridParamsChange(), (v) => `Bg cutout: ${v}`);
  bindRange(els.ctrlPhotoBlend, 'photoBlend', parseFloat, () => handlers.onRenderOnly(), (v) => `Photo blend: ${v.toFixed(2)}`);

  els.ctrlMaskEnabled.addEventListener('change', () => {
    state.maskEnabled = els.ctrlMaskEnabled.checked;
    syncFromState();
    handlers.onGridParamsChange();
    handlers.onCommitHistory(`Mask: ${state.maskEnabled ? 'on' : 'off'}`);
  });
  els.ctrlMaskMode.addEventListener('change', () => {
    state.maskMode = els.ctrlMaskMode.value;
    handlers.onGridParamsChange();
    handlers.onCommitHistory(`Mask: ${els.ctrlMaskMode.selectedOptions[0]?.text || state.maskMode}`);
  });
  els.btnMaskPaint.addEventListener('click', () => {
    state.maskTool = 'paint';
    state.bloomTool = 'none';
    syncFromState();
    handlers.onRenderOnly();
  });
  els.btnMaskErase.addEventListener('click', () => {
    state.maskTool = 'erase';
    state.bloomTool = 'none';
    syncFromState();
    handlers.onRenderOnly();
  });
  els.btnMaskLasso.addEventListener('click', () => {
    state.maskTool = 'lasso';
    state.bloomTool = 'none';
    syncFromState();
    handlers.onRenderOnly();
  });
  els.btnMaskWand.addEventListener('click', () => {
    state.maskTool = 'wand';
    state.bloomTool = 'none';
    syncFromState();
    handlers.onRenderOnly();
  });
  els.btnMaskSam.addEventListener('click', () => {
    state.maskTool = 'sam';
    state.bloomTool = 'none';
    syncFromState();
    handlers.onRenderOnly();
  });
  bindRange(els.ctrlMaskBrush, 'maskBrush', (v) => parseInt(v, 10), () => handlers.onRenderOnly(), (v) => `Brush: ${v}`);
  bindRange(els.ctrlWandTol, 'wandTolerance', (v) => parseInt(v, 10), () => {}, (v) => `Wand tol: ${v}`);
  els.ctrlAiModel.addEventListener('change', () => {
    state.aiModel = els.ctrlAiModel.value;
    handlers.onCommitHistory(`AI model: ${state.aiModel}`);
  });
  els.btnAutoBg.addEventListener('click', () => handlers.onAutoRemoveBg());
  bindRange(els.ctrlMaskCutoff, 'maskCutoff', (v) => parseInt(v, 10), () => handlers.onRefineMatte(), (v) => `Cutoff: ${v}`, (l) => handlers.onCommitMaskHistory(l));
  bindRange(els.ctrlMaskExpand, 'maskExpand', (v) => parseInt(v, 10), () => handlers.onRefineMatte(), (v) => `Edge: ${v}`, (l) => handlers.onCommitMaskHistory(l));
  bindRange(els.ctrlMaskFeather, 'maskFeather', (v) => parseInt(v, 10), () => handlers.onRefineMatte(), (v) => `Feather: ${v}`, (l) => handlers.onCommitMaskHistory(l));
  els.ctrlMaskEdgeSnap.addEventListener('change', () => {
    state.maskEdgeSnap = els.ctrlMaskEdgeSnap.checked;
    handlers.onRefineMatte();
    handlers.onCommitMaskHistory(`Edge snap: ${state.maskEdgeSnap ? 'on' : 'off'}`);
  });
  els.ctrlMaskOverlay.addEventListener('change', () => {
    handlers.onSetMaskOverlay(els.ctrlMaskOverlay.checked);
  });
  els.btnMaskInvert.addEventListener('click', () => handlers.onInvertMask());
  els.btnMaskClear.addEventListener('click', () => handlers.onClearMask());

  // Color Bloom controls
  els.ctrlBloomEnabled.addEventListener('change', () => {
    state.bloomEnabled = els.ctrlBloomEnabled.checked;
    if (state.bloomEnabled && (!state.bloomTool || state.bloomTool === 'none')) {
      state.bloomTool = 'touch';
    }
    syncFromState();
    handlers.onBloomToggle();
    handlers.onCommitHistory(`Color bloom: ${state.bloomEnabled ? 'on' : 'off'}`);
  });
  els.ctrlBloomReveal.addEventListener('change', () => {
    state.bloomRevealMode = els.ctrlBloomReveal.value;
    syncFromState();
    handlers.onBloomLayersChange();
    handlers.onCommitHistory(`Bloom: ${els.ctrlBloomReveal.selectedOptions[0]?.text || state.bloomRevealMode}`);
  });
  els.ctrlBloomSpread.addEventListener('change', () => {
    state.bloomSpread = els.ctrlBloomSpread.value;
    syncFromState();
    handlers.onBloomFieldChange(true);
    handlers.onCommitHistory(`Spread: ${els.ctrlBloomSpread.selectedOptions[0]?.text || state.bloomSpread}`);
  });
  els.ctrlBloomEdge.addEventListener('change', () => {
    state.bloomEdgeStyle = els.ctrlBloomEdge.value;
    syncFromState();
    handlers.onBloomEdgeChange();
    handlers.onCommitHistory(`Wave edge: ${state.bloomEdgeStyle}`);
  });
  els.ctrlBloomTiming.addEventListener('change', () => {
    state.bloomTiming = els.ctrlBloomTiming.value;
    handlers.onBloomFieldChange(true);
    handlers.onCommitHistory(`Multi-touch: ${state.bloomTiming}`);
  });
  bindRange(
    els.ctrlBloomEdgeWidth,
    'bloomEdgeWidth',
    parseFloat,
    () => handlers.onBloomEdgeChange(false),
    (v) => `Edge width: ${v.toFixed(2)}`
  );
  bindRange(
    els.ctrlBloomHug,
    'bloomHugStrength',
    (v) => parseInt(v, 10),
    () => handlers.onBloomFieldChange(false),
    (v) => `Hug strength: ${v}`
  );

  els.ctrlBloomTargetMode.addEventListener('change', () => {
    state.bloomTargetMode = els.ctrlBloomTargetMode.value;
    syncFromState();
    handlers.onBloomTargetModeChange();
    handlers.onCommitHistory(
      `Bloom targets: ${state.bloomTargetMode === 'only' ? 'only selected' : 'first then spill'}`
    );
  });

  const pickBloomLayer = (layer) => {
    state.bloomEnabled = true;
    const changed = state.bloomRegion !== layer;
    state.bloomRegion = layer;
    if (!state.bloomTool || !state.bloomTool.startsWith('region-')) {
      state.bloomTool = 'region-sam';
    }
    syncFromState();
    handlers.onBloomRegionChange(layer, changed);
  };
  els.btnBloomLayerTarget.addEventListener('click', () => pickBloomLayer('target'));
  els.btnBloomLayerBlock.addEventListener('click', () => pickBloomLayer('block'));

  const pickBloomTool = (tool) => {
    state.bloomEnabled = true;
    // Clicking an already-active bloom tool toggles it off cleanly so pins/overlays hide for clean preview
    state.bloomTool = state.bloomTool === tool ? 'none' : tool;
    syncFromState();
    handlers.onBloomToolChange(state.bloomTool);
  };
  els.btnBloomTouch.addEventListener('click', () => pickBloomTool('touch'));
  els.btnBloomSam.addEventListener('click', () => pickBloomTool('region-sam'));
  els.btnBloomBrush.addEventListener('click', () => pickBloomTool('region-paint'));
  els.btnBloomErase.addEventListener('click', () => pickBloomTool('region-erase'));
  els.btnBloomLasso.addEventListener('click', () => pickBloomTool('region-lasso'));
  els.btnBloomWand.addEventListener('click', () => pickBloomTool('region-wand'));
  els.btnBloomAuto.addEventListener('click', () => handlers.onBloomAutoDetect());
  els.btnBloomSamNext.addEventListener('click', () => handlers.onBloomSamNextObject());
  els.btnBloomFlowFast.addEventListener('click', () => pickBloomTool('flow-fast'));
  els.btnBloomFlowSlow.addEventListener('click', () => pickBloomTool('flow-slow'));
  els.btnBloomFlowErase.addEventListener('click', () => pickBloomTool('flow-erase'));

  bindRange(els.ctrlBloomBrush, 'maskBrush', (v) => parseInt(v, 10), () => handlers.onRenderOnly(), (v) => `Brush: ${v}`);
  bindRange(els.ctrlBloomWand, 'wandTolerance', (v) => parseInt(v, 10), () => {}, (v) => `Wand tol: ${v}`);

  els.btnBloomReplay.addEventListener('click', () => handlers.onBloomReplay());
  els.btnBloomClearSeeds.addEventListener('click', () => handlers.onBloomClearSeeds());
  els.btnBloomFromSubject.addEventListener('click', () => handlers.onBloomFromSubject());
  els.btnBloomClearTarget.addEventListener('click', () => handlers.onBloomClearTarget());
  els.btnBloomClearBlock.addEventListener('click', () => handlers.onBloomClearBlock());
  els.btnBloomClearFlow.addEventListener('click', () => handlers.onBloomClearFlow());

  els.ctrlBloomKeepSubject.addEventListener('change', () => {
    state.bloomKeepSubject = els.ctrlBloomKeepSubject.checked;
    handlers.onBloomFieldChange();
    handlers.onBloomLayersChange();
    handlers.onCommitHistory(`Keep subject color: ${state.bloomKeepSubject ? 'on' : 'off'}`);
  });
  els.ctrlBloomRipple.addEventListener('change', () => {
    state.bloomTouchRipple = els.ctrlBloomRipple.checked;
    handlers.onBloomRippleChange();
    handlers.onCommitHistory(`Touch ripple: ${state.bloomTouchRipple ? 'on' : 'off'}`);
  });
  els.ctrlBloomShowFlow.addEventListener('change', () => {
    handlers.onSetBloomFlowOverlay(els.ctrlBloomShowFlow.checked);
  });

  const computeBloomTotalWith = (pause, dur, hold, fps) =>
    Math.max(4, Math.round(Math.max(0.5, Number(pause) + Number(dur) + Number(hold)) * (Number(fps) || 15)));

  bindRange(
    els.ctrlBloomPause,
    'bloomStartPause',
    parseFloat,
    (prevVal) =>
      handlers.onBloomTimingChange(
        computeBloomTotalWith(prevVal, state.bloomDuration, state.bloomEndHold, state.bloomFps)
      ),
    (v) => `Start pause: ${v.toFixed(1)}s`
  );
  bindRange(
    els.ctrlBloomDuration,
    'bloomDuration',
    parseFloat,
    (prevVal) =>
      handlers.onBloomTimingChange(
        computeBloomTotalWith(state.bloomStartPause, prevVal, state.bloomEndHold, state.bloomFps)
      ),
    (v) => `Bloom duration: ${v.toFixed(1)}s`
  );
  bindRange(
    els.ctrlBloomHold,
    'bloomEndHold',
    parseFloat,
    (prevVal) =>
      handlers.onBloomTimingChange(
        computeBloomTotalWith(state.bloomStartPause, state.bloomDuration, prevVal, state.bloomFps)
      ),
    (v) => `End hold: ${v.toFixed(1)}s`
  );
  els.ctrlBloomFps.addEventListener('change', () => {
    const oldFps = state.bloomFps;
    const prevTotal = computeBloomTotalWith(
      state.bloomStartPause,
      state.bloomDuration,
      state.bloomEndHold,
      oldFps
    );
    state.bloomFps = Number(els.ctrlBloomFps.value) || 15;
    handlers.onBloomTimingChange(prevTotal);
    handlers.onCommitHistory(`Bloom FPS: ${state.bloomFps}`);
  });
  els.ctrlBloomEasing.addEventListener('change', () => {
    state.bloomEasing = els.ctrlBloomEasing.value;
    handlers.onBloomEasingChange();
    handlers.onCommitHistory(`Easing: ${state.bloomEasing}`);
  });

  // Export controls
  els.ctrlExportScale.addEventListener('change', () => {
    state.exportGifScale = els.ctrlExportScale.value;
  });
  els.ctrlExportColors.addEventListener('change', () => {
    state.exportGifColors = Number(els.ctrlExportColors.value) || 64;
  });
  els.ctrlExportTransparent.addEventListener('change', () => {
    state.exportTransparent = els.ctrlExportTransparent.checked;
  });

  els.btnExportGif.addEventListener('click', () => handlers.onExportGif());
  els.btnExportMp4.addEventListener('click', () => handlers.onExportMp4());
  els.btnExportPng.addEventListener('click', () => handlers.onExportPng());
  els.btnCopyPng.addEventListener('click', () => handlers.onCopyPng());
  els.btnExportSvg.addEventListener('click', () => handlers.onExportSvg());
  els.btnCopyTxt.addEventListener('click', () => handlers.onCopyText());
  els.btnDownloadTxt.addEventListener('click', () => handlers.onDownloadText());

  syncFromState();

  return {
    els,
    syncFromState,
    updateMediaInfo,
    updateGridMeta,
    updateTimeline,
    setPlaying,
    setCompare,
    setZoom,
    setMaskOverlay,
    setBloomFlowOverlay,
    setBloomRegionStatus,
    openBloomSection,
    setActivePreset,
    setExportMode,
    setTimelineFrames,
    setUndoState,
    renderHistory,
    setAiProgress,
    setExportProgress,
    showToast,
  };
}
