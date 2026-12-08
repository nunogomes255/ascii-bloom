/**
 * Central Studio State, Species Presets & URL Query Codec.
 */

export const VALID_SPECIES = [
  'lily',
  'rose',
  'tulip',
  'daisy',
  'sunflower',
  'sakura',
  'orchid',
  'lotus',
  'datura',
  'lily_of_valley',
  'ghost_flower',
  'cravo',
  'bouquet',
];
export const VALID_PALETTES = [
  'scarlet',
  'crimson',
  'blush',
  'sakura',
  'lavender',
  'moonlight',
  'ghost',
  'sunset',
  'gold',
  'ivory',
  'cyber',
  'mono',
];
export const VALID_RAMP_MODES = ['botanical', 'classic', 'minimal', 'blocks', 'custom'];
export const VALID_COLOR_MODES = ['palette', 'custom', 'mono'];
export const VALID_EXPORT_SIZES = ['small', 'medium', 'wide'];
export const VALID_EXPORT_LOOPS = ['spin', 'bloom', 'both'];
export const VALID_ORCHID_VARIANTS = ['phalaenopsis', 'cattleya', 'paphiopedilum', 'dendrobium'];
export const VALID_WALLPAPER_PRESETS = ['pc-1080', 'pc-4k', 'pc-ultrawide', 'phone-fhd', 'phone-iphone'];

export const EXPORT_DIMENSIONS = {
  small: { width: 360, height: 360 },
  medium: { width: 480, height: 480 },
  wide: { width: 540, height: 360 },
};

export const WALLPAPER_DIMENSIONS = {
  'pc-1080': { width: 1920, height: 1080, label: 'PC HD (1920×1080)', isPhone: false },
  'pc-4k': { width: 3840, height: 2160, label: 'PC 4K (3840×2160)', isPhone: false },
  'pc-ultrawide': { width: 2560, height: 1080, label: 'Ultrawide (2560×1080)', isPhone: false },
  'phone-fhd': { width: 1080, height: 2400, label: 'Phone Portrait (1080×2400)', isPhone: true },
  'phone-iphone': { width: 1290, height: 2796, label: 'iPhone Pro (1290×2796)', isPhone: true },
};

export const DEFAULT_STATE = {
  // Flower & Geometry
  species: 'lily',
  bloom: 0.85,
  autoBloom: false,
  petalCount: 6,
  layers: 2,
  petalRatio: 1.0,
  stemCurve: 0.45,
  foliageAmount: 1.0,
  orchidVariant: 'phalaenopsis',
  showStem: true,
  showWrapper: true,
  showHearts: true,
  zoom: 1.0,

  // ASCII Rendering
  density: 1.0,
  rampMode: 'botanical',
  customRamp: '.,-~:;=!*#$@',
  contrast: 1.0,
  invert: false,
  glow: 0.65,

  // Colors & Message
  palette: 'crimson',
  colorMode: 'palette',
  customPetal: '#ff5c8a',
  customPistil: '#ffd166',
  customStem: '#4ea86a',
  bgColor: '#050505',

  // Animation & Physics
  autoRotate: true,
  spinSpeed: 0.45,
  tiltX: 0.42,
  windStrength: 0.55,
  hoverTilt: 0.6,
  message: 'for you ♥',
  giftMode: false,

  // Export
  exportSize: 'small',
  exportLoop: 'spin',
  exportFps: 15,
  exportFrames: 36,
  exportTransparentPng: false,
  wallpaperPreset: 'pc-1080',
  wallpaperAnim: 'gentle',
};

export const SPECIES_PRESETS = {
  lily: {
    species: 'lily',
    petalCount: 6,
    layers: 2,
    petalRatio: 1.0,
    bloom: 0.86,
    palette: 'crimson',
    tiltX: 0.42,
    showStem: true,
    showHearts: true,
    zoom: 1.04,
  },
  rose: {
    species: 'rose',
    petalCount: 7,
    layers: 4,
    petalRatio: 1.08,
    bloom: 0.82,
    palette: 'blush',
    tiltX: 0.48,
    showStem: true,
    showHearts: true,
    zoom: 1.08,
  },
  tulip: {
    species: 'tulip',
    petalCount: 6,
    layers: 2,
    petalRatio: 1.05,
    bloom: 0.66,
    palette: 'sunset',
    tiltX: 0.22,
    showStem: true,
    showHearts: false,
    zoom: 1.02,
  },
  daisy: {
    species: 'daisy',
    petalCount: 13,
    layers: 2,
    petalRatio: 0.95,
    bloom: 0.92,
    palette: 'ivory',
    tiltX: 0.56,
    showStem: true,
    showHearts: true,
    zoom: 1.02,
  },
  sunflower: {
    species: 'sunflower',
    petalCount: 16,
    layers: 2,
    petalRatio: 1.05,
    bloom: 0.92,
    palette: 'gold',
    tiltX: 0.54,
    showStem: true,
    showHearts: false,
    zoom: 1.02,
  },
  sakura: {
    species: 'sakura',
    petalCount: 5,
    layers: 1,
    petalRatio: 1.05,
    bloom: 0.88,
    palette: 'sakura',
    tiltX: 0.48,
    showStem: true,
    showHearts: true,
    zoom: 1.05,
  },
  orchid: {
    species: 'orchid',
    petalCount: 5,
    layers: 2,
    petalRatio: 1.0,
    bloom: 0.9,
    palette: 'lavender',
    tiltX: 0.14,
    showStem: true,
    showHearts: true,
    zoom: 1.02,
  },
  lotus: {
    species: 'lotus',
    petalCount: 8,
    layers: 3,
    petalRatio: 1.0,
    bloom: 0.86,
    palette: 'blush',
    tiltX: 0.46,
    showStem: true,
    showHearts: true,
    zoom: 1.04,
  },
  datura: {
    species: 'datura',
    petalCount: 5,
    layers: 1,
    petalRatio: 1.0,
    bloom: 0.90,
    palette: 'moonlight',
    tiltX: 0.24,
    showStem: true,
    showHearts: false,
    zoom: 0.96,
  },
  lily_of_valley: {
    species: 'lily_of_valley',
    petalCount: 8,
    layers: 1,
    petalRatio: 1.0,
    bloom: 0.88,
    palette: 'ivory',
    tiltX: 0.16,
    showStem: true,
    showHearts: true,
    zoom: 0.96,
  },
  ghost_flower: {
    species: 'ghost_flower',
    petalCount: 6,
    layers: 1,
    petalRatio: 1.0,
    bloom: 0.86,
    palette: 'ghost',
    tiltX: 0.18,
    showStem: true,
    showHearts: false,
    zoom: 0.98,
  },
  cravo: {
    species: 'cravo',
    petalCount: 10,
    layers: 4,
    petalRatio: 1.05,
    bloom: 0.90,
    palette: 'scarlet',
    tiltX: 0.34,
    showStem: true,
    showHearts: true,
    zoom: 1.04,
  },
  bouquet: {
    species: 'bouquet',
    petalCount: 10,
    layers: 2,
    petalRatio: 1.0,
    bloom: 0.9,
    palette: 'crimson',
    tiltX: 0.34,
    showStem: true,
    showWrapper: true,
    showHearts: true,
    zoom: 0.94,
  },
};

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function parseBool(val, fallback) {
  if (val === '1' || val === 'true') return true;
  if (val === '0' || val === 'false') return false;
  return fallback;
}

function parseHex(val, fallback) {
  if (typeof val !== 'string') return fallback;
  const cleaned = val.startsWith('#') ? val : `#${val}`;
  return /^#[0-9a-fA-F]{6}$/.test(cleaned) ? cleaned.toLowerCase() : fallback;
}

/**
 * Encode current state into a compact URL query string.
 * @param {typeof DEFAULT_STATE} state
 * @param {{ forceGiftMode?: boolean }} [opts]
 * @returns {string}
 */
export function encodeStateToQuery(state, opts = {}) {
  const p = new URLSearchParams();
  p.set('s', state.species);
  p.set('b', state.bloom.toFixed(2));
  if (state.autoBloom) p.set('ab', '1');
  p.set('pc', String(state.petalCount));
  p.set('ly', String(state.layers));
  p.set('pr', state.petalRatio.toFixed(2));
  if (Math.abs((state.stemCurve ?? 0.45) - 0.45) > 0.01) p.set('sc', state.stemCurve.toFixed(2));
  if (Math.abs((state.foliageAmount ?? 1.0) - 1.0) > 0.01) p.set('fg', state.foliageAmount.toFixed(2));
  if (state.species === 'orchid' && state.orchidVariant && state.orchidVariant !== 'phalaenopsis') {
    p.set('ov', state.orchidVariant);
  }
  if (!state.showStem) p.set('st', '0');
  if (!state.showWrapper) p.set('wr', '0');
  if (!state.showHearts) p.set('ht', '0');
  p.set('z', state.zoom.toFixed(2));

  p.set('dn', state.density.toFixed(2));
  p.set('rm', state.rampMode);
  if (state.rampMode === 'custom') p.set('cr', state.customRamp);
  p.set('ct', state.contrast.toFixed(2));
  if (state.invert) p.set('iv', '1');
  p.set('gl', state.glow.toFixed(2));

  p.set('pal', state.palette);
  p.set('cm', state.colorMode);
  if (state.colorMode === 'custom') {
    p.set('cp', state.customPetal.slice(1));
    p.set('ci', state.customPistil.slice(1));
    p.set('cs', state.customStem.slice(1));
  }
  if (state.bgColor.toLowerCase() !== DEFAULT_STATE.bgColor) {
    p.set('bg', state.bgColor.slice(1));
  }

  if (!state.autoRotate) p.set('ar', '0');
  p.set('sp', state.spinSpeed.toFixed(2));
  p.set('tx', state.tiltX.toFixed(2));
  p.set('wd', state.windStrength.toFixed(2));
  p.set('hv', state.hoverTilt.toFixed(2));
  p.set('msg', state.message);

  if (opts.forceGiftMode || state.giftMode) {
    p.set('view', 'gift');
  }

  return p.toString();
}

/**
 * Decode URL query string into a sanitized state object merged over DEFAULT_STATE.
 * @param {string} search
 * @returns {typeof DEFAULT_STATE}
 */
export function decodeStateFromQuery(search) {
  const out = { ...DEFAULT_STATE };
  if (!search) return out;
  const p = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);

  const sp = p.get('s') || p.get('preset');
  if (sp && VALID_SPECIES.includes(sp)) {
    Object.assign(out, SPECIES_PRESETS[sp]);
  }

  if (p.has('b')) out.bloom = clampNum(p.get('b'), 0, 1, out.bloom);
  if (p.has('ab')) out.autoBloom = parseBool(p.get('ab'), out.autoBloom);
  if (p.has('pc')) out.petalCount = Math.round(clampNum(p.get('pc'), 4, 16, out.petalCount));
  if (p.has('ly')) out.layers = Math.round(clampNum(p.get('ly'), 1, 4, out.layers));
  if (p.has('pr')) out.petalRatio = clampNum(p.get('pr'), 0.6, 1.5, out.petalRatio);
  if (p.has('sc')) out.stemCurve = clampNum(p.get('sc'), 0, 1.5, out.stemCurve);
  if (p.has('fg')) out.foliageAmount = clampNum(p.get('fg'), 0, 1.5, out.foliageAmount);
  const ov = p.get('ov');
  if (ov && VALID_ORCHID_VARIANTS.includes(ov)) out.orchidVariant = ov;
  if (p.has('st')) out.showStem = parseBool(p.get('st'), out.showStem);
  if (p.has('wr')) out.showWrapper = parseBool(p.get('wr'), out.showWrapper);
  if (p.has('ht')) out.showHearts = parseBool(p.get('ht'), out.showHearts);
  if (p.has('z')) out.zoom = clampNum(p.get('z'), 0.6, 1.6, out.zoom);

  if (p.has('dn')) out.density = clampNum(p.get('dn'), 0.6, 1.6, out.density);
  const rm = p.get('rm');
  if (rm && VALID_RAMP_MODES.includes(rm)) out.rampMode = rm;
  if (p.has('cr')) {
    const cr = p.get('cr').slice(0, 32);
    if (cr.length >= 2) out.customRamp = cr;
  }
  if (p.has('ct')) out.contrast = clampNum(p.get('ct'), 0.6, 1.6, out.contrast);
  if (p.has('iv')) out.invert = parseBool(p.get('iv'), out.invert);
  if (p.has('gl')) out.glow = clampNum(p.get('gl'), 0, 1, out.glow);

  const pal = p.get('pal') || p.get('palette');
  if (pal && VALID_PALETTES.includes(pal)) out.palette = pal;
  const cm = p.get('cm');
  if (cm && VALID_COLOR_MODES.includes(cm)) out.colorMode = cm;
  if (p.has('cp')) out.customPetal = parseHex(p.get('cp'), out.customPetal);
  if (p.has('ci')) out.customPistil = parseHex(p.get('ci'), out.customPistil);
  if (p.has('cs')) out.customStem = parseHex(p.get('cs'), out.customStem);
  if (p.has('bg')) out.bgColor = parseHex(p.get('bg'), out.bgColor);

  if (p.has('ar')) out.autoRotate = parseBool(p.get('ar'), out.autoRotate);
  if (p.has('sp')) out.spinSpeed = clampNum(p.get('sp'), -2, 2, out.spinSpeed);
  if (p.has('tx')) out.tiltX = clampNum(p.get('tx'), -0.6, 0.9, out.tiltX);
  if (p.has('wd')) out.windStrength = clampNum(p.get('wd'), 0, 1.5, out.windStrength);
  if (p.has('hv')) out.hoverTilt = clampNum(p.get('hv'), 0, 1.5, out.hoverTilt);
  if (p.has('msg')) out.message = p.get('msg').slice(0, 48);
  if (p.get('view') === 'gift') out.giftMode = true;

  return out;
}
