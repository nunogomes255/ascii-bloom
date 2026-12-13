/**
 * Pure keyboard and mouse-wheel shortcut mappings for `ascii.conv`.
 */

import { VALID_ENGINES, VALID_DITHERS, VALID_COLOR_MODES, BRUSH_MIN, BRUSH_MAX } from './state.js';

export const SHORTCUT_GROUPS = [
  {
    title: 'mouse wheel (on canvas)',
    items: [
      ['scroll', 'brush size'],
      ['alt + scroll', 'columns'],
      ['shift + scroll', 'contrast'],
      ['shift + alt + scroll', 'photo blend'],
    ],
  },
  {
    title: 'brush & cutout mask',
    items: [
      ['m', 'toggle mask tools'],
      ['q', 'quick mask overlay'],
      ['b / e', 'brush / erase tool'],
      ['l / w / s', 'lasso / wand / smart click'],
      ['t', 'color bloom touch tool'],
      ['x', 'cycle mask mode'],
      ['[ / ]', 'brush size - / +'],
    ],
  },
  {
    title: 'engine & tone',
    items: [
      ['1 - 5', 'switch engine'],
      ['- / =', 'columns - / +'],
      ['d', 'cycle dither'],
      ['g', 'cycle color mode'],
      ['i', 'invert luminance'],
    ],
  },
  {
    title: 'view & playback',
    items: [
      ['c', 'split compare curtain'],
      ['z / 0', 'cycle zoom / reset 1×'],
      ['space', 'play / pause'],
      ['← / →  or  , / .', 'prev / next frame'],
      ['o', 'open file'],
      ['ctrl+z / ctrl+shift+z', 'undo / redo'],
      ['?', 'toggle this list'],
    ],
  },
];

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Reversible adaptive step for brush sizing:
 * fine 1-unit steps at 1..12, 2-unit steps at 12..32, 4-unit steps at 32..100.
 */
export function stepBrushSize(current, dir) {
  const cur = Math.round(clamp(Number(current) || 24, BRUSH_MIN, BRUSH_MAX));
  let delta;
  if (dir < 0) {
    delta = cur <= 12 ? 1 : cur <= 32 ? 2 : 4;
  } else {
    delta = cur < 12 ? 1 : cur < 32 ? 2 : 4;
  }
  return clamp(cur + dir * delta, BRUSH_MIN, BRUSH_MAX);
}

/**
 * Apply a wheel delta on the converter stage to `state`.
 * Scroll up (`deltaY < 0`) increases the value; scroll down (`deltaY > 0`) decreases it.
 *
 * @param {object} state
 * @param {{ deltaY: number, altKey?: boolean, shiftKey?: boolean, ctrlKey?: boolean, metaKey?: boolean }} ev
 * @returns {{ changed: boolean, gridDirty: boolean, label: string } | null}
 */
export function applyWheelStep(state, ev) {
  if (!ev || ev.ctrlKey || ev.metaKey) return null;
  // On Windows/Chrome, Shift+Wheel translates vertical wheel into deltaX (deltaY === 0)
  const rawDelta = ev.deltaY || ev.deltaX;
  if (!rawDelta) return null;
  const dir = rawDelta < 0 ? 1 : -1;

  // Shift + Alt + Scroll -> Photo blend
  if (ev.shiftKey && ev.altKey) {
    const next = Math.round(clamp((state.photoBlend || 0) + dir * 0.04, 0, 0.65) * 100) / 100;
    const changed = next !== state.photoBlend;
    state.photoBlend = next;
    return { changed, gridDirty: false, label: `Photo blend: ${next.toFixed(2)}` };
  }

  // Alt + Scroll -> Columns
  if (ev.altKey) {
    const next = clamp((state.cols || 100) + dir * 4, 30, 200);
    const changed = next !== state.cols;
    state.cols = next;
    return { changed, gridDirty: true, label: `Columns: ${next}` };
  }

  // Shift + Scroll -> Contrast
  if (ev.shiftKey) {
    const next = Math.round(clamp((state.contrast || 1.05) + dir * 0.05, 0.4, 2.2) * 100) / 100;
    const changed = next !== state.contrast;
    state.contrast = next;
    return { changed, gridDirty: true, label: `Contrast: ${next.toFixed(2)}` };
  }

  // Plain Scroll -> Brush size
  const next = stepBrushSize(state.maskBrush, dir);
  const changed = next !== state.maskBrush;
  state.maskBrush = next;
  return { changed, gridDirty: false, label: `Brush: ${next}` };
}

/**
 * Apply a single non-modifier keyboard action to `state` or return a UI command descriptor.
 *
 * @param {object} state
 * @param {{ key: string, code?: string }} ev
 * @returns {{ type: string, gridDirty?: boolean, commit?: boolean, debounced?: boolean, label?: string, delta?: number } | null}
 */
export function applyKeyShortcut(state, ev) {
  const key = ev.key || '';
  const lower = key.toLowerCase();

  if (key === 'Escape') return { type: 'close-overlay' };
  if (key === '?' || lower === 'h') return { type: 'toggle-keys' };
  if (ev.code === 'Space' || key === ' ') return { type: 'toggle-play' };
  if (lower === 'c') return { type: 'toggle-compare' };
  if (lower === 'q') return { type: 'toggle-mask-overlay' };
  if (lower === 'z') return { type: 'cycle-zoom' };
  if (key === '0') return { type: 'reset-zoom' };
  if (lower === 'o') return { type: 'open-file' };

  // Frame stepping
  if (key === 'ArrowLeft' || key === ',') return { type: 'step-frame', delta: -1 };
  if (key === 'ArrowRight' || key === '.') return { type: 'step-frame', delta: 1 };

  // Engines 1..5
  if (key >= '1' && key <= '5') {
    const engine = VALID_ENGINES[Number(key) - 1];
    if (engine) {
      state.engine = engine;
      const names = {
        shape6d: '6D Shape',
        brightness: 'Brightness Ramp',
        sobel: 'Sobel Hybrid',
        edges: 'Edges Only',
        braille: '2×4 Braille',
      };
      return { type: 'state', gridDirty: true, commit: true, label: `Engine: ${names[engine]}` };
    }
  }

  // Brush size [ / ]
  if (key === '[' || key === ']') {
    const dir = key === ']' ? 1 : -1;
    state.maskBrush = stepBrushSize(state.maskBrush, dir);
    return { type: 'state', gridDirty: false, debounced: true, label: `Brush: ${state.maskBrush}` };
  }

  // Columns - / = (+)
  if (key === '-' || key === '=' || key === '+') {
    const dir = key === '-' ? -1 : 1;
    state.cols = clamp((state.cols || 100) + dir * 6, 30, 200);
    return { type: 'state', gridDirty: true, debounced: true, label: `Columns: ${state.cols}` };
  }

  // Mask brush toggles
  if (lower === 'm') {
    state.maskEnabled = !state.maskEnabled;
    return {
      type: 'state',
      gridDirty: true,
      commit: true,
      label: state.maskEnabled ? 'Mask: on' : 'Mask: off',
    };
  }
  // Context-aware mask/region tools: when actively editing Bloom Targets/Block, B/E/L/W/S switch Bloom region tools!
  const editingBloomRegion = Boolean(
    state.bloomEnabled && typeof state.bloomTool === 'string' && state.bloomTool.startsWith('region-')
  );
  const regionTag = state.bloomRegion === 'block' ? 'Bloom block' : 'Bloom receive';

  if (lower === 'b') {
    if (editingBloomRegion) {
      state.bloomTool = 'region-paint';
      return { type: 'state', gridDirty: false, commit: false, label: `${regionTag}: brush` };
    }
    const wasOff = !state.maskEnabled;
    state.maskEnabled = true;
    state.maskTool = 'paint';
    state.bloomTool = 'none';
    return { type: 'state', gridDirty: false, commit: wasOff, label: 'Mask tool: brush' };
  }
  if (lower === 'e') {
    if (editingBloomRegion) {
      state.bloomTool = 'region-erase';
      return { type: 'state', gridDirty: false, commit: false, label: `${regionTag}: erase` };
    }
    const wasOff = !state.maskEnabled;
    state.maskEnabled = true;
    state.maskTool = 'erase';
    state.bloomTool = 'none';
    return { type: 'state', gridDirty: false, commit: wasOff, label: 'Mask tool: erase' };
  }
  if (lower === 'l') {
    if (editingBloomRegion) {
      state.bloomTool = 'region-lasso';
      return { type: 'state', gridDirty: false, commit: false, label: `${regionTag}: lasso` };
    }
    const wasOff = !state.maskEnabled;
    state.maskEnabled = true;
    state.maskTool = 'lasso';
    state.bloomTool = 'none';
    return { type: 'state', gridDirty: false, commit: wasOff, label: 'Mask tool: lasso' };
  }
  if (lower === 'w') {
    if (editingBloomRegion) {
      state.bloomTool = 'region-wand';
      return { type: 'state', gridDirty: false, commit: false, label: `${regionTag}: wand` };
    }
    const wasOff = !state.maskEnabled;
    state.maskEnabled = true;
    state.maskTool = 'wand';
    state.bloomTool = 'none';
    return { type: 'state', gridDirty: false, commit: wasOff, label: 'Mask tool: wand' };
  }
  if (lower === 's') {
    if (editingBloomRegion) {
      state.bloomTool = 'region-sam';
      return { type: 'state', gridDirty: false, commit: false, label: `${regionTag}: SAM` };
    }
    const wasOff = !state.maskEnabled;
    state.maskEnabled = true;
    state.maskTool = 'sam';
    state.bloomTool = 'none';
    return { type: 'state', gridDirty: false, commit: wasOff, label: 'Mask tool: smart click' };
  }
  if (lower === 't') {
    const wasOff = !state.bloomEnabled;
    state.bloomEnabled = true;
    state.bloomTool = 'touch';
    return { type: 'bloom-touch', gridDirty: false, commit: wasOff, label: 'Bloom tool: touch' };
  }
  if (lower === 'x') {
    const modes = ['keep-subject', 'keep-only', 'remove', 'ascii-only'];
    const labels = {
      'keep-subject': 'Mask: photo subject + ASCII bg',
      'keep-only': 'Mask: ASCII subject (cut bg)',
      remove: 'Mask: remove masked',
      'ascii-only': 'Mask: ASCII on mask only',
    };
    const next = modes[(modes.indexOf(state.maskMode) + 1) % modes.length];
    state.maskMode = next;
    return {
      type: 'state',
      gridDirty: true,
      commit: true,
      label: labels[next],
    };
  }

  // Invert, dither cycle, color mode cycle
  if (lower === 'i') {
    state.invert = !state.invert;
    return { type: 'state', gridDirty: true, commit: true, label: state.invert ? 'Invert: on' : 'Invert: off' };
  }
  if (lower === 'd') {
    const idx = VALID_DITHERS.indexOf(state.dither);
    state.dither = VALID_DITHERS[(idx + 1) % VALID_DITHERS.length];
    const labels = { bayer: 'Bayer 4×4', atkinson: 'Atkinson', floyd: 'Floyd-Steinberg', none: 'None' };
    return { type: 'state', gridDirty: true, commit: true, label: `Dither: ${labels[state.dither]}` };
  }
  if (lower === 'g') {
    const idx = VALID_COLOR_MODES.indexOf(state.colorMode);
    state.colorMode = VALID_COLOR_MODES[(idx + 1) % VALID_COLOR_MODES.length];
    const labels = { rgb: 'Full RGB', tint: 'Mono tint', gray: 'Grayscale' };
    return { type: 'state', gridDirty: true, commit: true, label: `Color: ${labels[state.colorMode]}` };
  }

  return null;
}
