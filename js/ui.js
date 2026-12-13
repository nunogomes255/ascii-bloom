/**
 * Studio UI Controller: Binds all sliders, toggles, presets, Gift Mode, Share URLs & Exports.
 */

import {
  DEFAULT_STATE,
  SPECIES_PRESETS,
  VALID_SPECIES,
  VALID_PALETTES,
  VALID_ORCHID_VARIANTS,
  encodeStateToQuery,
} from './state.js';

import {
  exportGif,
  exportPng,
  exportWallpaper,
  exportAnimatedWallpaperGif,
  exportMovingWallpaperVideo,
  copyAsciiText,
  downloadAsciiText,
} from './exporter.js';

/**
 * Initialize and wire up all studio controls.
 * @param {object} ctx
 * @param {typeof DEFAULT_STATE} ctx.state
 * @param {() => void} ctx.onResizeNeeded
 * @param {() => void} ctx.onReplayBloom
 * @param {() => void} ctx.onResetOrbit
 * @param {() => boolean} ctx.onTogglePause
 * @param {() => { yaw: number, pitch: number, engine: import('./asciiEngine.js').AsciiEngine }} ctx.getRenderSnapshot
 */
export function initUi(ctx) {
  const { state } = ctx;
  const $ = (id) => document.getElementById(id);

  const el = {
    app: $('app'),
    captionWrap: $('stage-caption'),
    captionText: $('caption-text'),
    toast: $('toast'),

    btnPlay: $('btn-play'),
    iconPlay: $('icon-play'),
    btnReplayBloom: $('btn-replay-bloom'),
    btnShare: $('btn-share'),
    btnGiftMode: $('btn-gift-mode'),
    labelGiftMode: $('label-gift-mode'),
    btnExitGift: $('btn-exit-gift'),
    btnRandomize: $('btn-randomize'),
    btnReset: $('btn-reset'),

    speciesPills: Array.from(document.querySelectorAll('.species-pill[data-species]')),
    palChips: Array.from(document.querySelectorAll('.pal-chip[data-palette]')),

    // Geometry
    bloom: $('ctrl-bloom'),
    valBloom: $('val-bloom'),
    autoBloom: $('ctrl-auto-bloom'),
    rowPetals: $('row-petals'),
    labelPetals: $('label-petals'),
    petals: $('ctrl-petals'),
    valPetals: $('val-petals'),
    rowOrchidVariant: $('row-orchid-variant'),
    orchidVariant: $('ctrl-orchid-variant'),
    rowLayers: $('row-layers'),
    layers: $('ctrl-layers'),
    valLayers: $('val-layers'),
    ratio: $('ctrl-ratio'),
    valRatio: $('val-ratio'),
    stemCurve: $('ctrl-stem-curve'),
    valStemCurve: $('val-stem-curve'),
    foliageAmount: $('ctrl-foliage'),
    valFoliage: $('val-foliage'),
    zoom: $('ctrl-zoom'),
    valZoom: $('val-zoom'),
    stem: $('ctrl-stem'),
    hearts: $('ctrl-hearts'),
    wrapWrapper: $('wrap-wrapper-toggle'),
    wrapper: $('ctrl-wrapper'),

    // ASCII
    density: $('ctrl-density'),
    valDensity: $('val-density'),
    rampMode: $('ctrl-ramp-mode'),
    rowCustomRamp: $('row-custom-ramp'),
    customRamp: $('ctrl-custom-ramp'),
    contrast: $('ctrl-contrast'),
    valContrast: $('val-contrast'),
    glow: $('ctrl-glow'),
    valGlow: $('val-glow'),
    invert: $('ctrl-invert'),

    // Colors & Message
    colorMode: $('ctrl-color-mode'),
    paletteGrid: $('palette-grid'),
    customColorsGrid: $('custom-colors-grid'),
    customPetal: $('ctrl-custom-petal'),
    customPistil: $('ctrl-custom-pistil'),
    customStem: $('ctrl-custom-stem'),
    bgColor: $('ctrl-bg-color'),
    message: $('ctrl-message'),

    // Physics
    autoRotate: $('ctrl-auto-rotate'),
    spin: $('ctrl-spin'),
    valSpin: $('val-spin'),
    tilt: $('ctrl-tilt'),
    valTilt: $('val-tilt'),
    wind: $('ctrl-wind'),
    valWind: $('val-wind'),
    hover: $('ctrl-hover'),
    valHover: $('val-hover'),

    // Export
    exportSize: $('ctrl-export-size'),
    exportLoop: $('ctrl-export-loop'),
    exportFrames: $('ctrl-export-frames'),
    valExportFrames: $('val-export-frames'),
    exportFps: $('ctrl-export-fps'),
    btnExportGif: $('btn-export-gif'),
    exportProgress: $('export-progress'),
    progressFill: $('progress-fill'),
    exportStatus: $('export-status'),
    pngTransparent: $('ctrl-png-transparent'),
    btnExportPng: $('btn-export-png'),
    btnCopyTxt: $('btn-copy-txt'),
    btnDownloadTxt: $('btn-download-txt'),
    btnCopyGiftLink: $('btn-copy-gift-link'),
    wallpaperPreset: $('ctrl-wallpaper-preset'),
    wallpaperAnim: $('ctrl-wallpaper-anim'),
    btnExportWallpaper: $('btn-export-wallpaper'),
    btnExportWallpaperVideo: $('btn-export-wallpaper-video'),
    btnExportWallpaperGif: $('btn-export-wallpaper-gif'),
  };

  let toastTimer = null;
  function showToast(msg) {
    if (!el.toast) return;
    el.toast.textContent = msg;
    el.toast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.hidden = true;
    }, 2800);
  }

  async function copyTextSafe(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  }

  function buildShareUrl(forceGiftMode = false) {
    const query = encodeStateToQuery(state, { forceGiftMode });
    const base = `${window.location.origin}${window.location.pathname}`;
    return `${base}?${query}`;
  }

  function applyGiftModeClass() {
    el.app.classList.toggle('gift-mode', Boolean(state.giftMode));
    el.btnExitGift.hidden = !state.giftMode;
    el.labelGiftMode.textContent = state.giftMode ? 'controls' : 'gift';
    // Schedule resize after layout transition
    requestAnimationFrame(() => ctx.onResizeNeeded());
    setTimeout(() => ctx.onResizeNeeded(), 260);
  }

  function syncUiFromState() {
    // Species pills
    for (const btn of el.speciesPills) {
      const active = btn.dataset.species === state.species;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    // Geometry
    el.bloom.value = String(state.bloom);
    el.valBloom.textContent = state.bloom.toFixed(2);
    el.autoBloom.checked = Boolean(state.autoBloom);

    el.petals.value = String(state.petalCount);
    el.valPetals.textContent = String(state.petalCount);
    if (el.labelPetals) {
      el.labelPetals.textContent =
        state.species === 'bouquet'
          ? 'Flowers'
          : state.species === 'lily_of_valley'
            ? 'Bells'
            : state.species === 'datura'
              ? 'Points'
              : 'Petals';
    }
    if (el.rowOrchidVariant && el.orchidVariant) {
      el.rowOrchidVariant.hidden = state.species !== 'orchid';
      el.orchidVariant.value = state.orchidVariant || 'phalaenopsis';
    }
    el.rowPetals.hidden = state.species === 'orchid' || state.species === 'ghost_flower';
    el.layers.value = String(state.layers);
    el.valLayers.textContent = String(state.layers);
    el.rowLayers.hidden =
      state.species === 'tulip' ||
      state.species === 'sakura' ||
      state.species === 'orchid' ||
      state.species === 'datura' ||
      state.species === 'lily_of_valley' ||
      state.species === 'ghost_flower' ||
      state.species === 'bouquet';

    el.ratio.value = String(state.petalRatio);
    el.valRatio.textContent = state.petalRatio.toFixed(2);
    if (el.stemCurve && el.valStemCurve) {
      el.stemCurve.value = String(state.stemCurve ?? 0.45);
      el.valStemCurve.textContent = (state.stemCurve ?? 0.45).toFixed(2);
    }
    if (el.foliageAmount && el.valFoliage) {
      el.foliageAmount.value = String(state.foliageAmount ?? 1.0);
      el.valFoliage.textContent = (state.foliageAmount ?? 1.0).toFixed(2);
    }
    el.zoom.value = String(state.zoom);
    el.valZoom.textContent = state.zoom.toFixed(2);

    el.stem.checked = Boolean(state.showStem);
    el.hearts.checked = Boolean(state.showHearts);
    el.wrapper.checked = Boolean(state.showWrapper);
    el.wrapWrapper.hidden = state.species !== 'bouquet';

    // ASCII
    el.density.value = String(state.density);
    el.valDensity.textContent = state.density.toFixed(2);
    el.rampMode.value = state.rampMode;
    el.rowCustomRamp.hidden = state.rampMode !== 'custom';
    el.customRamp.value = state.customRamp;
    el.contrast.value = String(state.contrast);
    el.valContrast.textContent = state.contrast.toFixed(2);
    el.glow.value = String(state.glow);
    el.valGlow.textContent = state.glow.toFixed(2);
    el.invert.checked = Boolean(state.invert);

    // Colors & Message
    el.colorMode.value = state.colorMode;
    el.paletteGrid.hidden = state.colorMode !== 'palette';
    el.customColorsGrid.hidden = state.colorMode !== 'custom';
    for (const chip of el.palChips) {
      const active = chip.dataset.palette === state.palette;
      chip.classList.toggle('active', active);
      chip.setAttribute('aria-pressed', String(active));
    }
    el.customPetal.value = state.customPetal;
    el.customPistil.value = state.customPistil;
    el.customStem.value = state.customStem;
    el.bgColor.value = state.bgColor;
    el.message.value = state.message;

    // Stage caption
    const trimmed = (state.message || '').trim();
    el.captionText.textContent = trimmed;
    el.captionText.hidden = trimmed.length === 0;

    // Physics
    el.autoRotate.checked = Boolean(state.autoRotate);
    el.spin.value = String(state.spinSpeed);
    el.valSpin.textContent = state.spinSpeed.toFixed(2);
    el.tilt.value = String(state.tiltX);
    el.valTilt.textContent = state.tiltX.toFixed(2);
    el.wind.value = String(state.windStrength);
    el.valWind.textContent = state.windStrength.toFixed(2);
    el.hover.value = String(state.hoverTilt);
    el.valHover.textContent = state.hoverTilt.toFixed(2);

    // Export
    el.exportSize.value = state.exportSize;
    el.exportLoop.value = state.exportLoop;
    el.exportFrames.value = String(state.exportFrames);
    el.valExportFrames.textContent = String(state.exportFrames);
    el.exportFps.value = String(state.exportFps);
    el.pngTransparent.checked = Boolean(state.exportTransparentPng);
    if (el.wallpaperPreset) {
      el.wallpaperPreset.value = state.wallpaperPreset || 'pc-1080';
    }
    if (el.wallpaperAnim) {
      el.wallpaperAnim.value = state.wallpaperAnim || 'gentle';
    }

    applyGiftModeClass();
  }

  // --- Wire Species Pills ---
  for (const btn of el.speciesPills) {
    btn.addEventListener('click', () => {
      const sp = btn.dataset.species;
      if (!SPECIES_PRESETS[sp]) return;
      Object.assign(state, SPECIES_PRESETS[sp]);
      syncUiFromState();
      ctx.onReplayBloom();
    });
  }

  // --- Wire Palette Chips ---
  for (const chip of el.palChips) {
    chip.addEventListener('click', () => {
      state.palette = chip.dataset.palette;
      state.colorMode = 'palette';
      syncUiFromState();
    });
  }

  // --- Wire Range Helpers ---
  const bindRange = (inputEl, outEl, key, digits = 2, onAfter = null) => {
    inputEl.addEventListener('input', () => {
      const v = Number(inputEl.value);
      state[key] = v;
      outEl.textContent = digits === 0 ? String(Math.round(v)) : v.toFixed(digits);
      if (onAfter) onAfter(v);
    });
  };

  bindRange(el.bloom, el.valBloom, 'bloom', 2, () => {
    // Manual bloom scrub cancels auto-bloom & replay animation
    if (state.autoBloom) {
      state.autoBloom = false;
      el.autoBloom.checked = false;
    }
    ctx.onManualBloom?.();
  });
  bindRange(el.petals, el.valPetals, 'petalCount', 0);
  bindRange(el.layers, el.valLayers, 'layers', 0);
  bindRange(el.ratio, el.valRatio, 'petalRatio', 2);
  if (el.stemCurve && el.valStemCurve) bindRange(el.stemCurve, el.valStemCurve, 'stemCurve', 2);
  if (el.foliageAmount && el.valFoliage) bindRange(el.foliageAmount, el.valFoliage, 'foliageAmount', 2);
  bindRange(el.zoom, el.valZoom, 'zoom', 2);
  bindRange(el.density, el.valDensity, 'density', 2, () => ctx.onResizeNeeded());
  bindRange(el.contrast, el.valContrast, 'contrast', 2);
  bindRange(el.glow, el.valGlow, 'glow', 2);
  bindRange(el.spin, el.valSpin, 'spinSpeed', 2);
  bindRange(el.tilt, el.valTilt, 'tiltX', 2);
  bindRange(el.wind, el.valWind, 'windStrength', 2);
  bindRange(el.hover, el.valHover, 'hoverTilt', 2);
  bindRange(el.exportFrames, el.valExportFrames, 'exportFrames', 0);

  // --- Wire Checkboxes ---
  el.autoBloom.addEventListener('change', () => { state.autoBloom = el.autoBloom.checked; });
  el.stem.addEventListener('change', () => { state.showStem = el.stem.checked; });
  el.hearts.addEventListener('change', () => { state.showHearts = el.hearts.checked; });
  el.wrapper.addEventListener('change', () => { state.showWrapper = el.wrapper.checked; });
  el.invert.addEventListener('change', () => { state.invert = el.invert.checked; });
  el.autoRotate.addEventListener('change', () => { state.autoRotate = el.autoRotate.checked; });
  el.pngTransparent.addEventListener('change', () => { state.exportTransparentPng = el.pngTransparent.checked; });

  // --- Wire Selects & Text/Color Inputs ---
  el.rampMode.addEventListener('change', () => {
    state.rampMode = el.rampMode.value;
    el.rowCustomRamp.hidden = state.rampMode !== 'custom';
  });

  el.customRamp.addEventListener('input', () => {
    const val = el.customRamp.value;
    if (val.length >= 2) state.customRamp = val;
  });

  el.colorMode.addEventListener('change', () => {
    state.colorMode = el.colorMode.value;
    if (state.colorMode === 'palette' && state.palette === 'mono') {
      state.palette = 'crimson';
    }
    syncUiFromState();
  });

  el.customPetal.addEventListener('input', () => { state.customPetal = el.customPetal.value; });
  el.customPistil.addEventListener('input', () => { state.customPistil = el.customPistil.value; });
  el.customStem.addEventListener('input', () => { state.customStem = el.customStem.value; });
  el.bgColor.addEventListener('input', () => { state.bgColor = el.bgColor.value; });

  el.message.addEventListener('input', () => {
    state.message = el.message.value;
    const trimmed = state.message.trim();
    el.captionText.textContent = trimmed;
    el.captionText.hidden = trimmed.length === 0;
  });

  el.exportSize.addEventListener('change', () => { state.exportSize = el.exportSize.value; });
  el.exportLoop.addEventListener('change', () => { state.exportLoop = el.exportLoop.value; });
  el.exportFps.addEventListener('change', () => { state.exportFps = Number(el.exportFps.value) || 15; });
  el.orchidVariant?.addEventListener('change', () => {
    state.orchidVariant = el.orchidVariant.value;
    ctx.onReplayBloom();
  });
  el.wallpaperPreset?.addEventListener('change', () => {
    state.wallpaperPreset = el.wallpaperPreset.value;
  });
  el.wallpaperAnim?.addEventListener('change', () => {
    state.wallpaperAnim = el.wallpaperAnim.value;
  });

  // --- Wire HUD & Header Actions ---
  el.btnPlay.addEventListener('click', () => {
    const paused = ctx.onTogglePause();
    el.iconPlay.textContent = paused ? 'play' : 'pause';
  });

  el.btnReplayBloom.addEventListener('click', () => {
    ctx.onReplayBloom();
  });

  el.btnShare.addEventListener('click', async () => {
    try {
      await copyTextSafe(buildShareUrl(false));
      showToast('Copied link');
    } catch {
      showToast('Could not copy link');
    }
  });

  el.btnCopyGiftLink.addEventListener('click', async () => {
    try {
      await copyTextSafe(buildShareUrl(true));
      showToast('Copied gift link');
    } catch {
      showToast('Could not copy gift link');
    }
  });

  const toggleGift = () => {
    state.giftMode = !state.giftMode;
    applyGiftModeClass();
  };
  el.btnGiftMode.addEventListener('click', toggleGift);
  el.btnExitGift.addEventListener('click', toggleGift);

  el.btnRandomize.addEventListener('click', () => {
    const sp = VALID_SPECIES[Math.floor(Math.random() * VALID_SPECIES.length)];
    const pal = VALID_PALETTES[Math.floor(Math.random() * (VALID_PALETTES.length - 1))]; // prefer vibrant color
    Object.assign(state, SPECIES_PRESETS[sp]);
    if (sp === 'orchid') {
      state.orchidVariant = VALID_ORCHID_VARIANTS[Math.floor(Math.random() * VALID_ORCHID_VARIANTS.length)];
    }
    state.palette = pal;
    state.colorMode = 'palette';
    state.petalRatio = Number((0.8 + Math.random() * 0.45).toFixed(2));
    state.glow = Number((0.45 + Math.random() * 0.45).toFixed(2));
    state.showHearts = Math.random() > 0.3;
    syncUiFromState();
    ctx.onReplayBloom();
  });

  el.btnReset.addEventListener('click', () => {
    Object.assign(state, DEFAULT_STATE);
    ctx.onResetOrbit();
    syncUiFromState();
    ctx.onReplayBloom();
    showToast('Reset to defaults');
  });

  // --- Wire Export Actions ---
  let exporting = false;
  const setExportBusy = (busy) => {
    exporting = busy;
    el.btnExportGif.disabled = busy;
    if (el.btnExportWallpaperVideo) el.btnExportWallpaperVideo.disabled = busy;
    if (el.btnExportWallpaperGif) el.btnExportWallpaperGif.disabled = busy;
  };

  async function runTimedExport(initialLabel, runner, failMsg) {
    if (exporting) return;
    setExportBusy(true);
    el.exportProgress.hidden = false;
    el.progressFill.style.width = '4%';
    el.exportStatus.textContent = initialLabel;

    try {
      const snap = ctx.getRenderSnapshot();
      const result = await runner(snap, (pct, label) => {
        el.progressFill.style.width = `${Math.max(4, Math.min(100, Math.round(pct * 100)))}%`;
        el.exportStatus.textContent = label;
      });
      el.progressFill.style.width = '100%';
      el.exportStatus.textContent = `Ready · ${result.sizeKb} KB (${result.filename})`;
      showToast(`Exported ${result.filename} (${result.sizeKb} KB)`);
    } catch (err) {
      console.error('Export failed:', err);
      el.exportStatus.textContent = failMsg;
      showToast(failMsg);
    } finally {
      setExportBusy(false);
    }
  }

  el.btnExportGif.addEventListener('click', () =>
    runTimedExport(
      'Rendering frames...',
      (snap, onProg) => exportGif(state, snap.yaw, snap.pitch, onProg),
      'GIF export failed'
    )
  );

  el.btnExportPng.addEventListener('click', async () => {
    try {
      const snap = ctx.getRenderSnapshot();
      const res = await exportPng(state, snap.yaw, snap.pitch);
      showToast(`Saved ${res.filename}`);
    } catch (err) {
      console.error(err);
      showToast('PNG export failed');
    }
  });

  el.btnExportWallpaper?.addEventListener('click', async () => {
    try {
      const snap = ctx.getRenderSnapshot();
      const res = await exportWallpaper(state, snap.yaw, snap.pitch);
      showToast(`Saved wallpaper ${res.width}×${res.height}`);
    } catch (err) {
      console.error(err);
      showToast('Wallpaper PNG export failed');
    }
  });

  el.btnExportWallpaperVideo?.addEventListener('click', () =>
    runTimedExport(
      'Encoding MP4...',
      (snap, onProg) => exportMovingWallpaperVideo(state, snap.yaw, snap.pitch, onProg),
      'Video export failed'
    )
  );

  el.btnExportWallpaperGif?.addEventListener('click', () =>
    runTimedExport(
      'Rendering wallpaper GIF...',
      (snap, onProg) => exportAnimatedWallpaperGif(state, snap.yaw, snap.pitch, onProg),
      'Wallpaper GIF export failed'
    )
  );

  el.btnCopyTxt.addEventListener('click', async () => {
    try {
      const snap = ctx.getRenderSnapshot();
      await copyAsciiText(snap.engine, state.message);
      showToast('Copied ASCII');
    } catch {
      showToast('Could not copy ASCII text');
    }
  });

  el.btnDownloadTxt.addEventListener('click', () => {
    const snap = ctx.getRenderSnapshot();
    const res = downloadAsciiText(snap.engine, state.species, state.message);
    showToast(`Saved ${res.filename}`);
  });

  // Initial sync
  syncUiFromState();

  return {
    syncUiFromState,
    showToast,
    setPausedIcon(paused) {
      el.iconPlay.textContent = paused ? 'play' : 'pause';
    },
  };
}
