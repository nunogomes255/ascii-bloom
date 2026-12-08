/**
 * Central state, presets, charsets & color palettes for the ASCII Media Converter.
 */

export const CHARSET_PRESETS = {
  standard: ' .:-=+*#%@',
  detailed: " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$",
  blocks: ' ░▒▓█',
  minimal: ' .:*+#',
  shape: " .'`^\",:;!i~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$",
};

export const TINT_PRESETS = {
  white: { fg: '#e8e8e8', bg: '#050505' },
  green: { fg: '#72f1b8', bg: '#040a07' },
  amber: { fg: '#ffb454', bg: '#0a0703' },
  crimson: { fg: '#ff5c8a', bg: '#090407' },
  sakura: { fg: '#ffb7d5', bg: '#080507' },
  ice: { fg: '#9ce0ff', bg: '#04080b' },
};

export const VALID_ENGINES = ['shape6d', 'brightness', 'sobel', 'edges', 'braille'];
export const VALID_DITHERS = ['none', 'bayer', 'atkinson', 'floyd'];
export const VALID_COLOR_MODES = ['rgb', 'tint', 'gray'];
export const VALID_GIF_SCALES = ['360', '480', '720', '1x'];

export const STYLE_PRESETS = {
  'photo-ascii': {
    label: 'photo+ascii',
    patch: {
      engine: 'shape6d',
      cols: 110,
      charset: 'standard',
      colorMode: 'gray',
      bgColor: '#050505',
      dither: 'bayer',
      invert: false,
      maskEnabled: true,
      maskMode: 'keep-subject',
    },
  },
  'crt-rgb': {
    label: 'crt rgb',
    patch: {
      engine: 'shape6d',
      cols: 100,
      charset: 'standard',
      colorMode: 'rgb',
      bgColor: '#050505',
      dither: 'bayer',
      invert: false,
    },
  },
  braille: {
    label: 'braille',
    patch: {
      engine: 'braille',
      cols: 110,
      colorMode: 'rgb',
      bgColor: '#050505',
      dither: 'bayer',
      invert: false,
    },
  },
  terminal: {
    label: 'terminal',
    patch: {
      engine: 'brightness',
      cols: 100,
      charset: 'standard',
      colorMode: 'tint',
      tintPreset: 'green',
      fgColor: '#72f1b8',
      bgColor: '#040a07',
      dither: 'bayer',
      invert: false,
    },
  },
  blueprint: {
    label: 'blueprint',
    patch: {
      engine: 'sobel',
      cols: 110,
      charset: 'minimal',
      colorMode: 'tint',
      tintPreset: 'ice',
      fgColor: '#9ce0ff',
      bgColor: '#04080b',
      edgeThreshold: 0.2,
      dither: 'none',
      invert: false,
    },
  },
};

export const DEFAULT_CONVERTER_STATE = {
  // Engine
  engine: 'shape6d',
  cols: 100,
  charset: 'standard',
  customRamp: ' .:-=+*#%@',
  autoSortRamp: false,
  shapeContrast: 2.0,
  edgeThreshold: 0.24,
  brailleThreshold: 128,

  // Preprocess
  brightness: 0,
  contrast: 1.05,
  gamma: 1.0,
  autoContrast: false,
  blur: 0,
  dither: 'bayer',
  invert: false,

  // Color & Subject Mask
  colorMode: 'rgb',
  tintPreset: 'white',
  fgColor: '#e8e8e8',
  bgColor: '#050505',
  bgCutout: 0,
  photoBlend: 0,
  maskEnabled: false,
  maskMode: 'keep-subject', // 'keep-subject' | 'keep-only' | 'remove' | 'ascii-only'
  maskTool: 'paint', // 'paint' | 'erase' | 'lasso' | 'wand' | 'sam'
  maskBrush: 28,
  wandTolerance: 28,
  aiModel: 'rmbg', // 'rmbg' | 'modnet' | 'consensus'
  maskCutoff: 0,
  maskExpand: 0,
  maskFeather: 1,
  maskEdgeSnap: true,

  // Playback / Media
  frameStep: 1,
  playbackRate: 1.0,

  // Export
  exportGifScale: '480',
  exportGifColors: 64,
  exportPngScale: 2,
  exportTransparent: false,
};

export function createConverterState(overrides = {}) {
  return { ...DEFAULT_CONVERTER_STATE, ...overrides };
}

export function resolveActiveCharset(state) {
  if (state.charset === 'custom') {
    const raw = Array.from(state.customRamp || '');
    if (raw.length >= 2) return state.customRamp;
  }
  if (state.engine === 'shape6d' && state.charset === 'standard') {
    return CHARSET_PRESETS.shape;
  }
  return CHARSET_PRESETS[state.charset] || CHARSET_PRESETS.standard;
}

export function hexToRgb(hex) {
  const clean = (hex || '#e8e8e8').replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return [232, 232, 232];
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
