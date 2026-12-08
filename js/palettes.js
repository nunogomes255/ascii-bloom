/**
 * 5-Stop Floral Color Palettes, Custom Palette Builder & Context-Aware ASCII Glyph Mapper.
 */

export const MAT_PETAL = 0;
export const MAT_THROAT = 1;
export const MAT_ANTHER = 2;
export const MAT_STEM = 3;
export const MAT_LEAF = 4;
export const MAT_PAPER = 5;
export const MAT_RIBBON = 6;
export const MAT_HEART = 7;

export const FLORAL_PALETTES = {
  scarlet: {
    throat: [66, 4, 6],
    shadow: [146, 10, 12],
    mid: [218, 20, 24],
    bright: [248, 50, 42],
    edge: [255, 134, 114],
    glow: [236, 26, 26],
    pistil: [255, 214, 96],
    pistilShadow: [158, 86, 22],
  },
  crimson: {
    throat: [62, 12, 28],
    shadow: [152, 24, 58],
    mid: [224, 58, 102],
    bright: [255, 118, 156],
    edge: [255, 206, 222],
    glow: [255, 78, 130],
    pistil: [255, 212, 104],
    pistilShadow: [188, 118, 34],
  },
  blush: {
    throat: [108, 32, 62],
    shadow: [192, 88, 128],
    mid: [242, 142, 178],
    bright: [255, 192, 216],
    edge: [255, 236, 244],
    glow: [255, 148, 192],
    pistil: [255, 224, 138],
    pistilShadow: [194, 134, 62],
  },
  lavender: {
    throat: [46, 24, 88],
    shadow: [108, 66, 176],
    mid: [162, 120, 232],
    bright: [208, 178, 255],
    edge: [242, 230, 255],
    glow: [174, 122, 255],
    pistil: [255, 220, 126],
    pistilShadow: [176, 128, 52],
  },
  sunset: {
    throat: [88, 22, 18],
    shadow: [192, 64, 38],
    mid: [245, 122, 62],
    bright: [255, 182, 92],
    edge: [255, 234, 178],
    glow: [255, 132, 68],
    pistil: [255, 238, 132],
    pistilShadow: [180, 96, 28],
  },
  ivory: {
    throat: [122, 110, 82],
    shadow: [176, 168, 152],
    mid: [222, 216, 204],
    bright: [246, 242, 232],
    edge: [255, 254, 248],
    glow: [255, 236, 186],
    pistil: [255, 206, 72],
    pistilShadow: [178, 120, 24],
  },
  gold: {
    throat: [64, 34, 14],
    shadow: [194, 118, 16],
    mid: [248, 184, 28],
    bright: [255, 224, 72],
    edge: [255, 246, 168],
    glow: [255, 198, 42],
    pistil: [128, 72, 26],
    pistilShadow: [54, 28, 12],
  },
  sakura: {
    throat: [164, 38, 86],
    shadow: [224, 112, 154],
    mid: [252, 174, 204],
    bright: [255, 214, 232],
    edge: [255, 244, 249],
    glow: [255, 168, 206],
    pistil: [255, 226, 118],
    pistilShadow: [196, 116, 56],
  },
  moonlight: {
    throat: [48, 24, 96],
    shadow: [112, 86, 178],
    mid: [182, 168, 228],
    bright: [228, 224, 248],
    edge: [250, 249, 255],
    glow: [176, 152, 255],
    pistil: [248, 232, 148],
    pistilShadow: [148, 122, 74],
  },
  ghost: {
    throat: [46, 44, 72],
    shadow: [122, 142, 162],
    mid: [184, 206, 224],
    bright: [224, 240, 250],
    edge: [246, 252, 255],
    glow: [152, 222, 255],
    pistil: [110, 102, 146],
    pistilShadow: [38, 36, 58],
  },
  cyber: {
    throat: [12, 48, 72],
    shadow: [22, 118, 146],
    mid: [42, 204, 196],
    bright: [122, 248, 226],
    edge: [216, 255, 248],
    glow: [56, 245, 200],
    pistil: [255, 108, 212],
    pistilShadow: [168, 42, 138],
  },
  mono: {
    throat: [24, 62, 44],
    shadow: [44, 128, 86],
    mid: [78, 196, 134],
    bright: [142, 240, 184],
    edge: [218, 255, 232],
    glow: [82, 230, 152],
    pistil: [186, 255, 210],
    pistilShadow: [68, 156, 106],
  },
};

export const FOLIAGE_PALETTE = {
  stemDark: [24, 72, 42],
  stemMid: [54, 136, 78],
  stemBright: [108, 194, 122],
  leafDark: [22, 66, 38],
  leafMid: [48, 126, 72],
  leafBright: [104, 188, 116],
};

export const BOUQUET_ACCENTS = {
  paperDark: [118, 96, 76],
  paperMid: [188, 162, 134],
  paperLight: [238, 220, 196],
  ribbonDark: [126, 24, 52],
  ribbonMid: [218, 52, 96],
  ribbonLight: [255, 138, 172],
  heartBase: [255, 110, 156],
  heartGlow: [255, 196, 218],
};

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function mixRgb(a, b, t) {
  const k = clamp(t, 0, 1);
  return [
    (a[0] + (b[0] - a[0]) * k) | 0,
    (a[1] + (b[1] - a[1]) * k) | 0,
    (a[2] + (b[2] - a[2]) * k) | 0,
  ];
}

export function hexToRgb(hex) {
  const clean = (hex || '#ff5c8a').replace('#', '');
  if (clean.length !== 6) return [255, 92, 138];
  const n = parseInt(clean, 16);
  if (!Number.isFinite(n)) return [255, 92, 138];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function scaleRgb(rgb, f) {
  return [
    clamp(Math.round(rgb[0] * f), 0, 255),
    clamp(Math.round(rgb[1] * f), 0, 255),
    clamp(Math.round(rgb[2] * f), 0, 255),
  ];
}

/**
 * Resolve active floral palette + foliage colors from studio state.
 */
export function resolvePalettes(state, overridePaletteKey = null) {
  if (state.colorMode === 'mono' || (!overridePaletteKey && state.palette === 'mono')) {
    const base = FLORAL_PALETTES.mono;
    return {
      floral: base,
      foliage: {
        stemDark: [20, 56, 38],
        stemMid: [48, 132, 88],
        stemBright: [108, 212, 152],
        leafDark: [24, 64, 44],
        leafMid: [54, 146, 98],
        leafBright: [122, 224, 166],
      },
    };
  }

  if (state.colorMode === 'custom' && !overridePaletteKey) {
    const mid = hexToRgb(state.customPetal);
    const pistil = hexToRgb(state.customPistil);
    const stem = hexToRgb(state.customStem);
    return {
      floral: {
        throat: scaleRgb(mid, 0.28),
        shadow: scaleRgb(mid, 0.62),
        mid,
        bright: mixRgb(mid, [255, 255, 255], 0.36),
        edge: mixRgb(mid, [255, 255, 255], 0.72),
        glow: mid,
        pistil,
        pistilShadow: scaleRgb(pistil, 0.55),
      },
      foliage: {
        stemDark: scaleRgb(stem, 0.48),
        stemMid: stem,
        stemBright: mixRgb(stem, [230, 255, 230], 0.35),
        leafDark: scaleRgb(stem, 0.44),
        leafMid: stem,
        leafBright: mixRgb(stem, [235, 255, 235], 0.38),
      },
    };
  }

  const key = overridePaletteKey || state.palette;
  return {
    floral: FLORAL_PALETTES[key] || FLORAL_PALETTES.crimson,
    foliage: FOLIAGE_PALETTE,
  };
}

/**
 * Sample 5-stop petal gradient with lateral rim highlights.
 * @param {object} pal
 * @param {number} u [0..1] base/throat -> petal tip
 * @param {number} shade [0..1] lighting intensity
 * @param {number} edge [0..1] proximity to lateral margin
 * @returns {[number, number, number]}
 */
export function samplePetalColor(pal, u, shade, edge) {
  let rgb;
  if (u < 0.24) {
    rgb = mixRgb(pal.throat, pal.shadow, u / 0.24);
  } else if (u < 0.56) {
    rgb = mixRgb(pal.shadow, pal.mid, (u - 0.24) / 0.32);
  } else if (u < 0.84) {
    rgb = mixRgb(pal.mid, pal.bright, (u - 0.56) / 0.28);
  } else {
    rgb = mixRgb(pal.bright, pal.edge, (u - 0.84) / 0.16);
  }

  if (edge > 0.52) {
    const rim = ((edge - 0.52) / 0.48) * (0.35 + 0.55 * shade);
    rgb = mixRgb(rgb, pal.edge, rim * 0.72);
  }

  const lumScale = 0.52 + 0.58 * shade;
  return [
    clamp((rgb[0] * lumScale) | 0, 0, 255),
    clamp((rgb[1] * lumScale) | 0, 0, 255),
    clamp((rgb[2] * lumScale) | 0, 0, 255),
  ];
}

const PETAL_EDGE_CODES = [46, 44, 58, 59, 126]; // . , : ; ~
const PETAL_BODY_CODES = [46, 44, 58, 59, 126, 43, 61, 42, 35, 37, 64]; // . , : ; ~ + = * # % @

const RAMP_STRINGS = {
  classic: '.,-~:;=!*#$@',
  minimal: '.:*+#',
  blocks: '░▒▓█',
};

/**
 * Context-aware or ramp-based glyph selector.
 */
export function selectAsciiCode(
  mat,
  shade,
  edge,
  u,
  vein,
  shimmer,
  slopeRatio,
  renderOpts
) {
  const contrast = renderOpts?.contrast ?? 1.0;
  const invert = Boolean(renderOpts?.invert);
  const rampMode = renderOpts?.rampMode || 'botanical';

  // Adjust lighting shade by contrast and invert
  let adjShade = clamp((shade - 0.5) * contrast + 0.5, 0, 1);
  if (invert) adjShade = 1 - adjShade;

  if (mat === MAT_HEART) {
    return 0x2665; // '♥'
  }

  if (rampMode !== 'botanical') {
    const rawStr =
      rampMode === 'custom' && renderOpts?.customRamp
        ? renderOpts.customRamp
        : RAMP_STRINGS[rampMode] || RAMP_STRINGS.classic;
    const rawGlyphs = Array.from(rawStr);
    const glyphs = rawGlyphs.length >= 2 ? rawGlyphs : Array.from(RAMP_STRINGS.classic);
    const idx = clamp(Math.round(adjShade * (glyphs.length - 1)), 0, glyphs.length - 1);
    return glyphs[idx].codePointAt(0);
  }

  // Botanical Smart Glyph Mode (inspired by Bhumika-78/ascii-flowers)
  if (mat === MAT_STEM) {
    if (slopeRatio < -0.32) return 47; // '/'
    if (slopeRatio > 0.32) return 92; // '\'
    if (adjShade > 0.68) return 124; // '|'
    if (adjShade > 0.42) return 33; // '!'
    return 58; // ':'
  }

  if (mat === MAT_ANTHER) {
    if (adjShade > 0.72) return 64; // '@'
    if (adjShade > 0.48) return 35; // '#'
    if (adjShade > 0.25) return 37; // '%'
    return 42; // '*'
  }

  if (mat === MAT_THROAT) {
    const idx = clamp(Math.round(8.2 + (1 - adjShade) * 2.1 + shimmer * 0.4), 7, 10);
    return PETAL_BODY_CODES[idx];
  }

  if (mat === MAT_LEAF) {
    if (edge > 0.80) return shimmer > 0 ? 58 : 46; // ':' or '.'
    if (vein > 0.80) {
      if (slopeRatio < -0.28) return 47; // '/'
      if (slopeRatio > 0.28) return 92; // '\'
      return 126; // '~'
    }
    const density = 8.8 - adjShade * 4.4 + shimmer * 0.4;
    return PETAL_BODY_CODES[clamp(Math.round(density), 2, 9)];
  }

  if (mat === MAT_PAPER || mat === MAT_RIBBON) {
    const ramp = mat === MAT_RIBBON ? ':;+=*#%@' : '.,:-=+*%';
    const idx = clamp(Math.round(adjShade * (ramp.length - 1)), 0, ramp.length - 1);
    return ramp.charCodeAt(idx);
  }

  // MAT_PETAL
  if (edge > 0.74 || (u > 0.88 && adjShade > 0.45)) {
    const edgeIdx = clamp(
      Math.round((1 - edge) * 2.8 + (1 - adjShade) * 1.8 + shimmer * 0.45),
      0,
      PETAL_EDGE_CODES.length - 1
    );
    return PETAL_EDGE_CODES[edgeIdx];
  }

  const centerWeight = Math.max(0, 1 - u / 0.34);
  const shadowWeight = 1 - adjShade;
  const densityScore =
    3.4 + centerWeight * 4.2 + shadowWeight * 3.5 + vein * 1.2 + shimmer * 0.45;
  return PETAL_BODY_CODES[clamp(Math.round(densityScore), 1, 10)];
}
