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
  'color-bloom': {
    label: 'color bloom',
    patch: {
      engine: 'shape6d',
      cols: 110,
      charset: 'standard',
      colorMode: 'gray',
      bgColor: '#050505',
      dither: 'bayer',
      invert: false,
      bloomEnabled: true,
      bloomRevealMode: 'ascii-to-photo',
      bloomSpread: 'organic-object',
      bloomEdgeStyle: 'spark',
      bloomKeepSubject: true,
      bloomTouchRipple: true,
      bloomTool: 'touch',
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

export const BRUSH_MIN = 1;
export const BRUSH_MAX = 100;

/**
 * Convert UI brush size (1..100) into normalized image radius fraction.
 * 1 -> 0.002 (~2-3px diameter on a 768px mask), 100 -> 0.20 (40% diameter).
 */
export function brushRadiusFrac(maskBrush) {
  const size = Math.max(BRUSH_MIN, Math.min(BRUSH_MAX, Number(maskBrush) || 24));
  return size / 500;
}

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
  maskBrush: 24,
  wandTolerance: 28,
  aiModel: 'rmbg', // 'rmbg' | 'modnet' | 'consensus'
  maskCutoff: 0,
  maskExpand: 0,
  maskFeather: 1,
  maskEdgeSnap: true,

  // Color Bloom ("She Gives Life Color")
  bloomEnabled: false,
  bloomRevealMode: 'ascii-to-photo', // 'ascii-to-photo' | 'ascii-to-rgb-ascii' | 'bw-to-photo'
  bloomSpread: 'organic-object', // 'organic-object' | 'organic' | 'object' | 'radial-object' | 'radial'
  bloomEdgeStyle: 'spark', // 'spark' | 'soft' | 'glow' | 'ink'
  bloomEdgeWidth: 0.1,
  bloomHugStrength: 60,
  bloomTiming: 'simultaneous', // 'simultaneous' | 'staggered'
  bloomKeepSubject: true,
  bloomTouchRipple: true,
  bloomEasing: 'smooth', // 'smooth' | 'swell' | 'linear'
  bloomStartPause: 0.4,
  bloomDuration: 3.0,
  bloomEndHold: 1.2,
  bloomFps: 15,
  bloomRegion: 'target', // 'target' (receive bloom) | 'block' (never bloom / stay ASCII)
  bloomTargetMode: 'only', // 'only' (keep outside ASCII) | 'priority' (fill targets first, then spill)
  bloomTool: 'touch', // 'none' | 'touch' | 'region-sam' | 'region-paint' | 'region-erase' | 'region-lasso' | 'region-wand' | 'flow-fast' | 'flow-slow' | 'flow-erase'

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
