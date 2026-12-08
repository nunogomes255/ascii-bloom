/**
 * Full 3D Rotating ASCII Flower Bouquet & Unified Scene Dispatcher.
 * Collision-free 3D sphere-packed florist arrangement mixing all botanical species,
 * cradled inside tall multi-layered folded kraft + tissue wrapping paper with satin ribbon bow.
 */

import {
  MAT_PAPER,
  MAT_RIBBON,
  BOUQUET_ACCENTS,
  clamp,
  mixRgb,
  resolvePalettes,
  selectAsciiCode,
} from './palettes.js';

import {
  createCamera,
  projectPoint,
  plotDepthPixel,
  setDepthGridVertex,
  computeShade,
  buildLocalBasis,
  drawStemTube,
  drawLeaf3D,
  drawLilyHead,
  drawRoseHead,
  drawTulipHead,
  drawDaisyHead,
  drawSunflowerHead,
  drawSakuraHead,
  drawOrchidHead,
  drawLotusHead,
  drawDaturaHead,
  drawCravoHead,
  renderFloatingHearts,
  renderSingleFlower,
} from './flowers.js';

const TWO_PI = Math.PI * 2;

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

const HARMONY_MAP = {
  scarlet: ['scarlet', 'ivory', 'blush', 'gold', 'sakura', 'crimson', 'ivory', 'scarlet', 'sunset', 'ivory', 'blush', 'gold', 'scarlet', 'ivory'],
  crimson: ['crimson', 'ivory', 'sakura', 'gold', 'blush', 'lavender', 'sunset', 'ivory', 'scarlet', 'sakura', 'gold', 'ivory', 'blush', 'crimson'],
  blush: ['blush', 'ivory', 'crimson', 'sakura', 'gold', 'lavender', 'ivory', 'blush', 'crimson', 'sakura', 'ivory', 'gold', 'blush', 'crimson'],
  sakura: ['sakura', 'ivory', 'blush', 'crimson', 'lavender', 'gold', 'ivory', 'sakura', 'blush', 'ivory', 'crimson', 'lavender', 'sakura', 'ivory'],
  lavender: ['lavender', 'ivory', 'sakura', 'cyber', 'blush', 'gold', 'ivory', 'lavender', 'sakura', 'ivory', 'cyber', 'blush', 'lavender', 'ivory'],
  moonlight: ['moonlight', 'ivory', 'lavender', 'ghost', 'sakura', 'blush', 'ivory', 'moonlight', 'lavender', 'ghost', 'ivory', 'sakura', 'moonlight', 'ivory'],
  ghost: ['ghost', 'moonlight', 'ivory', 'lavender', 'cyber', 'blush', 'ghost', 'ivory', 'moonlight', 'ghost', 'lavender', 'ivory', 'ghost', 'moonlight'],
  sunset: ['sunset', 'ivory', 'gold', 'crimson', 'blush', 'sakura', 'ivory', 'sunset', 'crimson', 'gold', 'ivory', 'blush', 'sunset', 'crimson'],
  gold: ['gold', 'ivory', 'sunset', 'crimson', 'blush', 'sakura', 'ivory', 'gold', 'sunset', 'ivory', 'crimson', 'gold', 'ivory', 'sunset'],
  ivory: ['ivory', 'crimson', 'gold', 'sakura', 'lavender', 'blush', 'sunset', 'ivory', 'crimson', 'sakura', 'gold', 'lavender', 'ivory', 'blush'],
  cyber: ['cyber', 'ivory', 'lavender', 'sakura', 'gold', 'blush', 'ivory', 'cyber', 'lavender', 'ivory', 'sakura', 'cyber', 'ivory', 'lavender'],
  mono: ['mono'],
};

const SPECIES_RADIUS_MULT = {
  rose: 1.06,
  cravo: 1.12,
  tulip: 1.08,
  lily: 1.28,
  daisy: 1.26,
  sunflower: 1.28,
  sakura: 1.26,
  orchid: 1.28,
  lotus: 1.24,
  datura: 1.32,
};

// True worst-case outer petal-tip reach per unit head scale (used to guarantee ZERO paper clipping!)
export const SPECIES_RENDER_REACH = {
  rose: 1.24,
  cravo: 1.32,
  tulip: 1.16,
  lily: 1.72,
  daisy: 1.66,
  sunflower: 1.68,
  sakura: 1.54,
  orchid: 1.56,
  lotus: 1.42,
  datura: 1.58,
};

const ORCHID_CYCLE = ['phalaenopsis', 'cattleya', 'dendrobium', 'paphiopedilum'];

/**
 * Build a collision-free 3D multi-tier florist layout (5..14 blooms, default 10).
 * Runs deterministic 3D sphere-packing relaxation so NO two flower heads ever intersect.
 */
export function buildBouquetLayout(bloomCount) {
  const n = Math.max(5, Math.min(14, Math.round(bloomCount)));
  // Lush florist bloom scale that fills the bouquet richly while clearing the sleek V-cone!
  const sizeFactor = clamp(1.06 - (n - 5) * 0.032, 0.76, 1.06);

  const slots = [];

  // Tier 0: Tall Hero Crown rising proudly above the back paper peaks
  const heroScale = 0.47 * sizeFactor;
  slots.push({
    tier: 0,
    species: 'rose',
    x: 0.02,
    y: 1.94,
    z: 0.02,
    scale: heroScale,
    colRadius: heroScale * SPECIES_RADIUS_MULT.rose,
    hasLeaf: false,
    leafSide: 0,
    orchidVariant: 'phalaenopsis',
  });

  // Tier 1: High inner sculptural trio (120° apart)
  const tier1Specs = [
    { species: 'lily', angle: 0.30, radius: 0.74, y: 1.48, leafSide: 0.25 },
    { species: 'orchid', angle: 2.39, radius: 0.76, y: 1.40, leafSide: -0.25 },
    { species: 'lotus', angle: 4.49, radius: 0.72, y: 1.44, leafSide: 0.24 },
  ];
  const t1Count = Math.min(3, Math.max(2, n - 1));
  for (let i = 0; i < t1Count; i++) {
    const sp = tier1Specs[i];
    const sc = 0.43 * sizeFactor;
    slots.push({
      tier: 1,
      species: sp.species,
      x: Math.cos(sp.angle) * sp.radius,
      y: sp.y,
      z: Math.sin(sp.angle) * sp.radius,
      scale: sc,
      colRadius: sc * (SPECIES_RADIUS_MULT[sp.species] || 1.24),
      hasLeaf: true,
      leafSide: sp.leafSide,
      orchidVariant: ORCHID_CYCLE[i % ORCHID_CYCLE.length],
    });
  }

  const remaining = Math.max(0, n - 1 - t1Count);
  if (remaining > 0) {
    // Tier 2: Mid sweeping ring
    const t2Count = Math.min(4, Math.max(1, Math.ceil(remaining * 0.52)));
    const tier2Species = ['sunflower', 'sakura', 'tulip', 'daisy'];
    for (let j = 0; j < t2Count; j++) {
      const ang = 1.05 + (j / t2Count) * TWO_PI;
      const rad = 1.06 + (j % 2) * 0.06;
      const species = tier2Species[j % tier2Species.length];
      const sc = 0.40 * sizeFactor;
      slots.push({
        tier: 2,
        species,
        x: Math.cos(ang) * rad,
        y: 1.08 + (j % 2 === 0 ? 0.10 : -0.04),
        z: Math.sin(ang) * rad,
        scale: sc,
        colRadius: sc * (SPECIES_RADIUS_MULT[species] || 1.24),
        hasLeaf: true,
        leafSide: j % 2 === 0 ? 0.22 : -0.22,
        orchidVariant: ORCHID_CYCLE[(j + 1) % ORCHID_CYCLE.length],
      });
    }

    // Tier 3: Lower outer cascading collar elevated cleanly inside/above the sleek V-cone
    const t3Count = Math.max(0, remaining - t2Count);
    const tier3Species = ['cravo', 'tulip', 'daisy', 'sakura', 'rose', 'lily'];
    for (let k = 0; k < t3Count; k++) {
      const ang = 0.52 + (k / Math.max(1, t3Count)) * TWO_PI;
      const rad = 1.22 + (k % 2) * 0.05;
      const species = tier3Species[k % tier3Species.length];
      const sc = 0.38 * sizeFactor;
      slots.push({
        tier: 3,
        species,
        x: Math.cos(ang) * rad,
        y: 0.72 + (k % 2 === 0 ? 0.08 : -0.04),
        z: Math.sin(ang) * rad,
        scale: sc,
        colRadius: sc * (SPECIES_RADIUS_MULT[species] || 1.24),
        hasLeaf: k % 2 === 0,
        leafSide: k % 2 === 0 ? -0.20 : 0.20,
        orchidVariant: ORCHID_CYCLE[(k + 2) % ORCHID_CYCLE.length],
      });
    }
  }

  // Deterministic 3D sphere-packing relaxation pass guaranteeing ZERO bloom-to-bloom collisions
  const GAP = 0.07;
  for (let iter = 0; iter < 48; iter++) {
    let moved = false;
    for (let i = 0; i < slots.length; i++) {
      for (let j = i + 1; j < slots.length; j++) {
        const a = slots[i];
        const b = slots[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const dist = Math.hypot(dx, dy, dz) || 1e-4;
        const minDist = a.colRadius + b.colRadius + GAP;
        if (dist < minDist) {
          const push = (minDist - dist) * 0.54;
          const nx = dx / dist;
          const ny = dy / dist;
          const nz = dz / dist;
          if (i === 0) {
            a.y += Math.max(0, -ny * push * 0.35);
            b.x += nx * push * 1.5;
            b.y += ny * push * 1.3;
            b.z += nz * push * 1.5;
          } else {
            a.x -= nx * push;
            a.y -= ny * push * 0.9;
            a.z -= nz * push;
            b.x += nx * push;
            b.y += ny * push * 0.9;
            b.z += nz * push;
          }
          moved = true;
        }
      }
    }
    // Keep outer flowers strictly inside the sleek bouquet envelope & above lower cone taper
    for (let i = 1; i < slots.length; i++) {
      const s = slots[i];
      if (s.y < 0.72) s.y = 0.72;
      if (s.y > 1.80) s.y = 1.80;
      const r = Math.hypot(s.x, s.z);
      if (r > 1.26) {
        const sc = 1.26 / r;
        s.x *= sc;
        s.z *= sc;
      }
    }
    if (!moved) break;
  }

  // Finalize polar coordinates & outward natural tilt from collision-free 3D positions
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    s.radius = Math.hypot(s.x, s.z);
    s.angle = Math.atan2(s.z, s.x);
    s.tiltOut = s.tier === 0 ? 0.06 : clamp(0.14 + s.radius * 0.30, 0.14, 0.52);
    s.renderReach = s.scale * (SPECIES_RENDER_REACH[s.species] || 1.56);
  }

  return slots;
}

/**
 * Compute required outer paper canopy radius so EVERY bloom's full tilted petal envelope
 * clears the pleated kraft wrapping-paper wall (sleek diagonal V-cone with zero clipping!).
 */
export function computePaperCanopyRadius(slots, tieY = -1.24) {
  let req = 1.92;
  const PLEAT_AND_MARGIN = 0.20; // 0.07 pleat inward trough + 0.13 crisp air clearance
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    const reach = s.renderReach || s.scale * (SPECIES_RENDER_REACH[s.species] || 1.56);
    const tilt = s.tiltOut || 0.32;
    const samples = [
      { py: s.y, pr: s.radius + reach },
      { py: s.y - reach * Math.sin(tilt), pr: s.radius + reach * Math.cos(tilt) + 0.04 },
      { py: s.y + reach * 0.35 * Math.cos(tilt), pr: s.radius + reach * 0.94 },
    ];
    for (let kIdx = 0; kIdx < samples.length; kIdx++) {
      const { py, pr } = samples[kIdx];
      // Only enforce wall clearance where paper actually exists near this bloom's azimuth/height!
      const rimAtBloom = getConeRimY(s.angle);
      if (py > rimAtBloom + 0.24) continue;
      const targetR = pr + PLEAT_AND_MARGIN;
      const distFromTie = Math.max(0.35, py - tieY);
      const k = clamp(distFromTie / 1.82, 0.15, 1.0);
      const upperSweep = distFromTie > 1.82 ? (distFromTie - 1.82) * 0.16 : 0;
      const neededAtFull = (targetR - upperSweep - 0.25) / Math.pow(k, 0.88) + 0.25;
      if (neededAtFull > req) req = neededAtFull;
    }
  }
  return req;
}

/**
 * Realistic florist wrapping-paper upper rim profile at azimuth ang.
 * - Front (+Z, sin = +1): graceful open V-collar scoop (~ -0.14) showcasing stems & blooms
 * - Sides (sin = 0): sweeping upward wrap (~ +0.58)
 * - Back (-Z, sin = -1): crisp folded kraft diamond peaks (~ +1.34) below the tall crown rose!
 */
export function getConeRimY(ang) {
  const backFactor = 0.5 - 0.5 * Math.sin(ang);
  const baseRise = -0.14 + Math.pow(backFactor, 0.90) * 1.24;
  const sheetPeak =
    backFactor > 0.35
      ? Math.pow(Math.abs(Math.cos((ang + Math.PI * 0.5) * 1.5)), 2.0) * 0.24 * backFactor
      : 0;
  return baseRise + sheetPeak;
}

/**
 * Evaluate sleek diagonal florist V-cone wrapping-paper radius at height y.
 * Crisp straight-walled cone flare (k^0.88) hugging the arrangement cleanly with zero bloom clipping!
 */
export function getConeRadiusAtY(y, tieY, canopyRadius = 2.04) {
  const distFromTie = y - tieY;
  if (distFromTie < 0) {
    const k = clamp(-distFromTie / 0.96, 0, 1);
    return 0.25 + k * 0.30;
  }
  const k = clamp(distFromTie / 1.82, 0, 1);
  const base = 0.25 + Math.pow(k, 0.88) * (canopyRadius - 0.25);
  const upperSweep = distFromTie > 1.82 ? (distFromTie - 1.82) * 0.16 : 0;
  return base + upperSweep;
}

/**
 * Subtle organic dark mossy earth sprout mound at ground level while the bouquet grows from the ground up.
 * Fades out smoothly once the stems and wrapping cone have fully risen.
 */
function drawGroundSprout(engine, cam, state, groundY, growth, foliage, renderOpts) {
  const fade = 1 - smoothstep(0.45, 0.78, growth);
  if (fade <= 0.02) return;

  const isMono = state.colorMode === 'mono' || state.palette === 'mono';
  const soilDark = isMono ? [16, 44, 32] : [26, 38, 30];
  const soilMid = isMono ? [36, 92, 66] : [52, 78, 52];
  const soilLight = isMono ? [74, 154, 114] : mixRgb(foliage.leafMid, [118, 156, 94], 0.55);

  const radScale = 0.84 + 0.28 * smoothstep(0.0, 0.25, growth);
  const rSteps = 8;
  const aSteps = 32;
  engine.beginGrid(rSteps + 1, aSteps);
  for (let ir = 0; ir <= rSteps; ir++) {
    const u = ir / rSteps;
    const domeH = Math.cos(u * Math.PI * 0.5) * 0.30 * fade;
    for (let ia = 0; ia < aSteps; ia++) {
      const ang = (ia / aSteps) * TWO_PI;
      const organic = 1 + Math.sin(ang * 3 + 0.5) * 0.14 + Math.cos(ang * 5) * 0.08;
      const r = u * 1.18 * radScale * organic;
      const wx = Math.cos(ang) * r;
      const wy = groundY - 0.08 + domeH;
      const wz = Math.sin(ang) * r;
      const proj = projectPoint(wx, wy, wz, cam);
      if (!proj) continue;
      const shade = computeShade(Math.cos(ang) * u * 0.5, 0.85, Math.sin(ang) * u * 0.5, cam, false) * fade;
      const rgb =
        shade < 0.5
          ? mixRgb(soilDark, soilMid, shade * 2)
          : mixRgb(soilMid, soilLight, (shade - 0.5) * 2);
      const code = selectAsciiCode(MAT_PAPER, shade * 0.78, u > 0.8 ? 0.5 : 0.1, u, 0, 0, 0, renderOpts);
      setDepthGridVertex(engine, ir, ia, proj, rgb, code, cam);
    }
  }
  engine.flushGrid(true);

  // Pair of cute tiny emerging ground cotyledon sprout leaflets while stems first push up
  if (fade > 0.25 && state.showStem) {
    const sproutLen = 0.52 * fade;
    drawLeaf3D(engine, cam, [0.10, groundY + 0.16, 0.08], 0.45, 0.52, sproutLen, 0.16 * fade, 0.28, foliage, renderOpts, 0.65);
    drawLeaf3D(engine, cam, [-0.10, groundY + 0.16, -0.06], Math.PI + 0.40, 0.56, sproutLen * 0.92, 0.15 * fade, 0.28, foliage, renderOpts, 0.65);
  }
}

/**
 * Draw the sleek realistic pleated kraft-paper florist wrap with warm muted tones,
 * rising smoothly from the ground base (yBottom) upward as paperGrow animates 0 -> 1.
 */
function drawWrappingCone(engine, cam, state, tieY, canopyRadius, windOffset, renderOpts, paperGrow = 1.0) {
  if (paperGrow <= 0.01) return;

  const isMono = state.colorMode === 'mono' || state.palette === 'mono';
  // Warm understated kraft tones (never brighter than the floral blooms!)
  const paperDark = isMono ? [20, 56, 40] : [64, 48, 38];
  const paperMid = isMono ? [40, 108, 74] : [114, 88, 68];
  const paperLight = isMono ? [88, 178, 128] : [164, 134, 106];
  const rimCrease = isMono ? [136, 224, 174] : [214, 192, 168];

  const yBottom = -2.20;
  const uSteps = Math.max(10, Math.round(40 * (0.25 + 0.75 * paperGrow)));
  const aSteps = 64;

  engine.beginGrid(uSteps + 1, aSteps);
  for (let iu = 0; iu <= uSteps; iu++) {
    const u = iu / uSteps;

    for (let ia = 0; ia < aSteps; ia++) {
      const ang = (ia / aSteps) * TWO_PI;
      const fullRimY = getConeRimY(ang);
      // Sweep cone height smoothly from ground base upward toward the sculpted diagonal rim!
      const activeRimY = yBottom + (fullRimY - yBottom) * paperGrow;
      const y = yBottom + u * (activeRimY - yBottom);
      const distFromTie = y - tieY;
      const baseRadius = getConeRadiusAtY(y, tieY, canopyRadius);
      const sway = Math.max(0, distFromTie / 2.2) * 0.06;

      const isRimEdge = u > 0.945;
      const upperK = clamp(distFromTie / 1.8, 0, 1);
      // Crisp folded florist sheet pleats
      const pleatFreq = 8;
      const pleat = Math.sin(ang * pleatFreq + upperK * 0.65) * 0.068 * Math.pow(upperK, 0.85);
      const radius = baseRadius + pleat;

      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const wx = ca * radius + windOffset.wx * sway;
      const wy = y + Math.cos(ang * pleatFreq) * 0.02 * upperK;
      const wz = sa * radius;

      const pleatSlope = Math.cos(ang * pleatFreq + upperK * 0.65) * 0.42;
      const nx = ca - sa * pleatSlope;
      const ny = distFromTie >= 0 ? -0.32 : 0.28;
      const nz = sa + ca * pleatSlope;

      const proj = projectPoint(wx, wy, wz, cam);
      if (!proj) continue;

      const shade = computeShade(nx, ny, nz, cam, true);
      let rgb =
        shade < 0.5
          ? mixRgb(paperDark, paperMid, shade * 2)
          : mixRgb(paperMid, paperLight, (shade - 0.5) * 2);
      if (isRimEdge) {
        // Delicate cream folded paper border cleanly tracing the rising upper diagonal rim
        rgb = mixRgb(rgb, rimCrease, 0.55);
      }

      const code = selectAsciiCode(MAT_PAPER, shade * 0.88, isRimEdge ? 0.85 : 0.15, u, 0, 0, 0, renderOpts);
      setDepthGridVertex(engine, iu, ia, proj, rgb, code, cam);
    }
  }
  engine.flushGrid(true);
}

/**
 * Draw the satin ribbon collar, volumetric 3D bow loops, knot, and flowing tails at tieY,
 * wrapping & unfurling smoothly as ribbonGrow animates 0 -> 1.
 */
function drawRibbonBow(engine, cam, state, tieY, windOffset, loopT, renderOpts, ribbonGrow = 1.0) {
  if (ribbonGrow <= 0.01) return;

  const { floral } = resolvePalettes(state);
  const isMono = state.colorMode === 'mono' || state.palette === 'mono';
  const ribDark = isMono ? floral.shadow : mixRgb(BOUQUET_ACCENTS.ribbonDark, floral.shadow, 0.55);
  const ribMid = isMono ? floral.mid : mixRgb(BOUQUET_ACCENTS.ribbonMid, floral.mid, 0.55);
  const ribLight = isMono ? floral.edge : mixRgb(BOUQUET_ACCENTS.ribbonLight, floral.bright, 0.55);

  const plotRibbon = (wx, wy, wz, nx, ny, nz, zBias = -0.04) => {
    const proj = projectPoint(wx, wy, wz, cam);
    if (!proj) return;
    const shade = computeShade(nx, ny, nz, cam, true);
    const rgb =
      shade < 0.46
        ? mixRgb(ribDark, ribMid, shade / 0.46)
        : mixRgb(ribMid, ribLight, (shade - 0.46) / 0.54);
    const code = selectAsciiCode(MAT_RIBBON, shade, 0, 0.5, 0, 0, 0, renderOpts);
    plotDepthPixel(engine, proj, rgb, code, cam, zBias);
  };

  const bandGrow = smoothstep(0.0, 0.42, ribbonGrow);
  const knotGrow = smoothstep(0.22, 0.55, ribbonGrow);
  const bowGrow = smoothstep(0.32, 0.84, ribbonGrow);
  const tailGrow = smoothstep(0.42, 1.0, ribbonGrow);

  // 1. Satin collar band wrapping smoothly around the gathered waist
  const bandRadius = 0.315;
  if (bandGrow > 0.02) {
    const halfRows = Math.max(1, Math.round(5 * bandGrow));
    for (let iy = -halfRows; iy <= halfRows; iy++) {
      const y = tieY + iy * 0.030;
      for (let ia = 0; ia < 48; ia++) {
        const ang = (ia / 48) * TWO_PI;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        plotRibbon(ca * bandRadius, y, sa * bandRadius, ca, iy * 0.07, sa, -0.04);
      }
    }
  }

  // 2. Center knot swelling cleanly in front
  const knotZ = bandRadius + 0.07;
  if (knotGrow > 0.02) {
    for (let ix = -4; ix <= 4; ix++) {
      for (let iy = -4; iy <= 4; iy++) {
        const lx = ix * 0.028 * knotGrow;
        const ly = iy * 0.028 * knotGrow;
        const bulge = Math.sqrt(Math.max(0, 1 - (lx * lx + ly * ly) / Math.max(0.002, 0.022 * knotGrow * knotGrow))) * 0.072 * knotGrow;
        plotRibbon(lx, tieY + ly, knotZ + bulge, lx * 4, ly * 4, 1, -0.06);
      }
    }
  }

  // 3. Left & Right volumetric 3D bow loops puffing outward from the knot
  if (bowGrow > 0.03) {
    for (const side of [-1, 1]) {
      const tSteps = 28;
      const wSteps = 7;
      for (let it = 0; it <= tSteps; it++) {
        const t = it / tSteps;
        const theta = t * TWO_PI;
        const loopX = side * (0.04 + (0.03 + Math.sin(theta * 0.5) * 0.50) * bowGrow);
        const loopY = tieY + Math.sin(theta) * 0.22 * bowGrow;
        const loopZ = knotZ + 0.04 + Math.sin(theta * 0.5) * 0.15 * bowGrow;

        for (let iw = -wSteps; iw <= wSteps; iw++) {
          const wFrac = iw / wSteps;
          const width = 0.085 * (0.45 + 0.55 * Math.sin(theta * 0.5)) * bowGrow;
          const wy = loopY + wFrac * width;
          const wz = loopZ + Math.cos(wFrac * Math.PI * 0.5) * 0.038 * bowGrow;
          plotRibbon(loopX, wy, wz, side * 0.4, wFrac * 0.6, 0.85, -0.06);
        }
      }
    }
  }

  // 4. Two fluttering ribbon tails unfurling downward
  if (tailGrow > 0.03) {
    for (const side of [-1, 1]) {
      const tSteps = Math.max(4, Math.round(30 * tailGrow));
      for (let it = 0; it <= tSteps; it++) {
        const t = (it / tSteps) * tailGrow;
        const wave = Math.sin(t * 5.2 + loopT * TWO_PI + side) * 0.055 * (0.4 + state.windStrength * 0.6);
        const tx = side * (0.08 + t * 0.36) + wave + windOffset.wx * t * 0.10;
        const ty = tieY - 0.05 - t * 0.94;
        const tz = knotZ + 0.06 + Math.sin(t * Math.PI) * 0.15 + wave * 0.4;

        const halfW = 0.062 * (1 + t * 0.24);
        for (let iw = -4; iw <= 4; iw++) {
          const v = iw / 4;
          plotRibbon(tx + v * halfW, ty, tz, v * 0.3, 0.15, 0.92, -0.06);
        }
      }
    }
  }
}

/**
 * Render the complete 3D Rotating Multi-Species ASCII Flower Bouquet.
 */
export function renderBouquet(engine, state, frameCtx) {
  const cam = createCamera(engine, state, frameCtx, {
    camDist: 9.8,
    focalScale: 1.54,
    centerYFrac: 0.54,
    depthFog: 0.42,
  });

  const wind = frameCtx.wind;
  const wSample = wind
    ? wind.sample(0, 0.4, 0.2, state.windStrength, frameCtx.windTime ?? null)
    : { wx: 0, wy: 0, gust: 0 };

  const renderOpts = {
    rampMode: state.rampMode,
    customRamp: state.customRamp,
    contrast: state.contrast,
    invert: state.invert,
  };

  const basePalettes = resolvePalettes(state);
  const foliage = basePalettes.foliage;
  const harmony = HARMONY_MAP[state.palette] || HARMONY_MAP.crimson;

  // Map Bouquet Flowers slider (4..16) to 5..14 collision-free blooms (default 10)
  const bloomCount = Math.max(5, Math.min(14, Math.round(5 + ((state.petalCount - 4) / 12) * 9)));
  const slots = buildBouquetLayout(bloomCount);

  const tieY = -1.24;
  const canopyRadius = computePaperCanopyRadius(slots, tieY);
  const stemBottomY = -2.42;
  const growth = clamp(frameCtx.bloom ?? state.bloom, 0, 1);
  const showWrapper = Boolean(state.showWrapper);
  const curveMult = clamp(state.stemCurve ?? 0.45, 0, 1.5);
  const fgAmount = clamp(state.foliageAmount ?? 1.0, 0, 1.5);

  // Stage 0: Organic ground sprout mound while stems emerge from the ground up
  drawGroundSprout(engine, cam, state, stemBottomY, growth, foliage, renderOpts);

  // 1. Render each collision-free stem, unfurling leaf, and emerging bloom growing cleanly from the ground up!
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    const ca = Math.cos(slot.angle);
    const sa = Math.sin(slot.angle);

    // Organic tier stagger: tall central Hero Rose shoots up first, then Tier 1 -> Tier 2 -> Tier 3
    const tierDelay = slot.tier * 0.045 + (i % 3) * 0.015;
    const rawStemT = smoothstep(tierDelay, 0.44 + tierDelay, growth);
    // Keep freshly sprouted green shoots visible even at bloom = 0.00!
    const stemProgress = 0.16 + 0.84 * rawStemT;

    const tierSway = (slot.tier === 0 ? 0.14 : slot.tier === 1 ? 0.11 : slot.tier === 2 ? 0.08 : 0.06) * stemProgress;
    const swayX = wSample.wx * tierSway;
    const swayY = wSample.wy * 0.04 * stemProgress;

    const fx = slot.x + swayX;
    const fz = slot.z + swayX * 0.18;
    const fy = slot.y + swayY;

    const upX = ca * Math.sin(slot.tiltOut * stemProgress) + wSample.wx * 0.06;
    const upY = Math.cos(slot.tiltOut * stemProgress);
    const upZ = sa * Math.sin(slot.tiltOut * stemProgress);
    const basis = buildLocalBasis(upX, upY, upZ, slot.angle * 0.5);

    const calyxX = fx - basis.ux * 0.06;
    const calyxY = fy - basis.uy * 0.06;
    const calyxZ = fz - basis.uz * 0.06;

    const tieRad = slot.tier === 0 ? 0.02 : 0.09;
    const tieX = ca * tieRad;
    const tieZ = sa * tieRad;
    const botRad = slot.tier === 0 ? 0.03 : 0.21;
    const botX = -ca * botRad;
    const botZ = -sa * botRad;

    const stemCurve = (t) => {
      if (t <= 0.34) {
        const k = t / 0.34;
        return [
          botX + (tieX - botX) * k,
          stemBottomY + (tieY - stemBottomY) * k,
          botZ + (tieZ - botZ) * k,
        ];
      }
      const u = (t - 0.34) / 0.66;
      const y = tieY + (calyxY - tieY) * u;
      const flare = Math.pow(u, 1.32);
      // Controllable organic stem curve irregularity scaled by state.stemCurve
      const stemWave = Math.sin(u * Math.PI * 2.0 + i * 1.9) * 0.085 * curveMult * Math.sin(u * Math.PI);
      const latX = -sa;
      const latZ = ca;
      let sx = tieX + (calyxX - tieX) * flare + latX * stemWave;
      let sz = tieZ + (calyxZ - tieZ) * flare + latZ * stemWave;

      // Always keep stems strictly inside the wide pleated paper funnel wall
      if (showWrapper && y > -2.24) {
        const maxInsideR = Math.max(0.05, getConeRadiusAtY(y, tieY, canopyRadius) - 0.24);
        const curR = Math.hypot(sx, sz);
        if (curR > maxInsideR) {
          const clampScale = maxInsideR / curR;
          sx *= clampScale;
          sz *= clampScale;
        }
      }
      return [sx, y, sz];
    };

    if (state.showStem) {
      // Truncated rising stem curve shooting up cleanly from ground (t = 0) to current tip (stemProgress)
      const growingCurve = (t) => stemCurve(t * stemProgress);
      const stemSteps = Math.max(12, Math.round(64 * stemProgress));
      const tipRadius = 0.038 * (0.68 + 0.32 * stemProgress);
      const activeNodes = [0.64, 0.80].filter((nt) => nt < stemProgress).map((nt) => nt / stemProgress);
      drawStemTube(engine, cam, growingCurve, 0.044, tipRadius, stemSteps, foliage, renderOpts, {
        nodeTs: activeNodes,
        nodeBulge: 0.22,
        knotWobble: 0.08,
      });

      if (slot.hasLeaf && fgAmount > 0.08) {
        const leafAz = slot.angle + (slot.leafSide || 0);
        const tLeaf = slot.tier === 1 ? 0.74 : slot.tier === 2 ? 0.78 : 0.82;
        const leafGrow = smoothstep(tLeaf - 0.04, Math.min(1.0, tLeaf + 0.16), stemProgress);
        if (leafGrow > 0.04) {
          const leafOrigin = stemCurve(tLeaf);
          const leafElev = 0.56 + (1 - leafGrow) * 0.42;
          const leafDroop = 0.24 * leafGrow;
          let leafLen = (slot.tier <= 1 ? 0.64 : 0.54) * clamp(0.65 + fgAmount * 0.35, 0.5, 1.25) * leafGrow;

          // Guarantee leaf tip NEVER pierces through the tall wrapping paper wall!
          if (showWrapper) {
            const rimAtLeaf = getConeRimY(leafAz);
            const originR = Math.hypot(leafOrigin[0], leafOrigin[2]);
            const tipY = leafOrigin[1] + leafLen * (Math.sin(leafElev) - leafDroop);
            if (leafOrigin[1] < rimAtLeaf + 0.14 || tipY < rimAtLeaf + 0.10) {
              const safeR = getConeRadiusAtY(Math.min(leafOrigin[1], tipY), tieY, canopyRadius) - 0.26;
              const availOut = (safeR - originR) / Math.max(0.25, Math.cos(leafElev));
              leafLen = Math.min(leafLen, Math.max(0, availOut));
            }
          }

          if (leafLen > 0.20) {
            drawLeaf3D(
              engine,
              cam,
              leafOrigin,
              leafAz,
              leafElev,
              leafLen,
              0.19 * (0.45 + 0.55 * leafGrow),
              leafDroop,
              foliage,
              renderOpts,
              0.72,
              wSample,
              { waveAmp: 0.18, serration: 0.12, twist: 0.26, seed: i * 2.1 }
            );
          }
        }

        // Companion baby nodal leaflet unfurling slightly earlier lower down the rising stem
        if (fgAmount >= 0.55) {
          const tBaby = Math.max(0.58, tLeaf - 0.10);
          const babyGrow = smoothstep(tBaby - 0.04, Math.min(1.0, tBaby + 0.16), stemProgress);
          if (babyGrow > 0.05) {
            const babyOrigin = stemCurve(tBaby);
            const babyAz = leafAz + (i % 2 === 0 ? 0.65 : -0.65);
            const babyElev = 0.70 + (1 - babyGrow) * 0.36;
            const babyDroop = 0.20 * babyGrow;
            let babyLen = (slot.tier <= 1 ? 0.64 : 0.54) * clamp(0.65 + fgAmount * 0.35, 0.5, 1.25) * 0.56 * babyGrow;
            if (showWrapper) {
              const bRim = getConeRimY(babyAz);
              const bOriginR = Math.hypot(babyOrigin[0], babyOrigin[2]);
              const bTipY = babyOrigin[1] + babyLen * (Math.sin(babyElev) - babyDroop);
              if (babyOrigin[1] < bRim + 0.14 || bTipY < bRim + 0.10) {
                const bSafeR = getConeRadiusAtY(Math.min(babyOrigin[1], bTipY), tieY, canopyRadius) - 0.28;
                const bAvail = (bSafeR - bOriginR) / Math.max(0.25, Math.cos(babyElev));
                babyLen = Math.min(babyLen, Math.max(0, bAvail));
              }
            }
            if (babyLen > 0.18) {
              drawLeaf3D(
                engine,
                cam,
                babyOrigin,
                babyAz,
                babyElev,
                babyLen,
                0.13 * (0.45 + 0.55 * babyGrow),
                babyDroop,
                foliage,
                renderOpts,
                0.62,
                wSample,
                { waveAmp: 0.16, serration: 0.10, twist: -0.22, seed: i * 3.7 }
              );
            }
          }
        }
      }
    }

    // Stage 3 & 4: Tight bud appears on the rising stem tip, swells to full size, then blooms in tier cascade!
    const budGrow = smoothstep(0.32 + tierDelay * 0.85, 0.72 + tierDelay * 0.55, growth);
    if (budGrow <= 0.02 && state.showStem) continue;

    const sp = slot.species;
    const overridePalKey =
      state.colorMode === 'palette'
        ? sp === 'sunflower'
          ? 'gold'
          : sp === 'cravo'
            ? 'scarlet'
            : harmony[i % harmony.length]
        : null;
    const { floral } = resolvePalettes(state, overridePalKey);

    const petalUnfurl = smoothstep(0.44 + tierDelay * 0.75, 0.94, growth);
    const localBloom = clamp(0.04 + 0.96 * petalUnfurl * (1.04 - slot.tier * 0.03), 0.04, 1.0);
    const effectiveBud = state.showStem ? budGrow : clamp(0.25 + 0.75 * budGrow, 0.25, 1.0);
    const headScale = slot.scale * (0.24 + 0.76 * effectiveBud);

    // Attach bloom directly to the rising stem tip (or lift smoothly from ground if stems are hidden)
    const stemTip = stemCurve(stemProgress);
    const headOrigin = state.showStem
      ? [
          stemTip[0] + basis.ux * 0.06 * effectiveBud,
          stemTip[1] + basis.uy * 0.06 * effectiveBud,
          stemTip[2] + basis.uz * 0.06 * effectiveBud,
        ]
      : [
          fx * (0.25 + 0.75 * stemProgress),
          stemBottomY + 0.55 + (fy - (stemBottomY + 0.55)) * stemProgress,
          fz * (0.25 + 0.75 * stemProgress),
        ];

    const headOpts = {
      origin: headOrigin,
      basis,
      scale: headScale,
      bloom: localBloom,
      floral,
      foliage,
      sampleScale: clamp(0.52 + state.density * 0.14, 0.50, 0.82),
      loopT: frameCtx.loopT || 0,
      windOffset: wSample,
      petalCountOverride:
        sp === 'sunflower'
          ? 14
          : sp === 'daisy'
            ? 11
            : sp === 'sakura' || sp === 'datura'
              ? 5
              : sp === 'cravo'
                ? 8
                : sp === 'lotus'
                  ? 7
                  : 6,
      layersOverride: sp === 'rose' || sp === 'cravo' ? 3 : sp === 'lotus' ? 2 : 2,
      glowScale: (slot.tier === 0 ? 0.72 : slot.tier === 1 ? 0.36 : 0.20) * effectiveBud,
      variantOverride: slot.orchidVariant || 'phalaenopsis',
    };

    if (sp === 'rose') {
      drawRoseHead(engine, cam, state, headOpts);
    } else if (sp === 'cravo') {
      drawCravoHead(engine, cam, state, headOpts);
    } else if (sp === 'datura') {
      drawDaturaHead(engine, cam, state, headOpts);
    } else if (sp === 'tulip') {
      drawTulipHead(engine, cam, state, headOpts);
    } else if (sp === 'daisy') {
      drawDaisyHead(engine, cam, state, headOpts);
    } else if (sp === 'sunflower') {
      drawSunflowerHead(engine, cam, state, headOpts);
    } else if (sp === 'sakura') {
      drawSakuraHead(engine, cam, state, headOpts);
    } else if (sp === 'orchid') {
      drawOrchidHead(engine, cam, state, headOpts);
    } else if (sp === 'lotus') {
      drawLotusHead(engine, cam, state, headOpts);
    } else {
      drawLilyHead(engine, cam, state, headOpts);
    }
  }

  // 2. Kraft wrapping paper sweeping up from the ground + satin ribbon bow tying at the waist!
  const paperGrow = smoothstep(0.18, 0.68, growth);
  const ribbonGrow = smoothstep(0.36, 0.74, growth);
  if (showWrapper) {
    drawWrappingCone(engine, cam, state, tieY, canopyRadius, wSample, renderOpts, paperGrow);
    drawRibbonBow(engine, cam, state, tieY, wSample, frameCtx.loopT || 0, renderOpts, ribbonGrow);
  }

  // 3. Floating rising ASCII hearts (♥) emerging once the bouquet blooms open
  const heartScale = smoothstep(0.58, 0.86, growth);
  const heartCount = Math.round(14 * heartScale);
  if (heartCount > 0) {
    renderFloatingHearts(engine, cam, state, frameCtx, {
      count: heartCount,
      radiusMin: canopyRadius + 0.15,
      radiusSpan: 1.15,
      yStart: -1.4,
      ySpan: 3.9,
    });
  }
}

/**
 * Unified Scene Entry Point used by both live animation loop and offscreen GIF/PNG exporter.
 */
export function renderScene(engine, state, frameCtx) {
  engine.beginFrame();
  if (state.species === 'bouquet') {
    renderBouquet(engine, state, frameCtx);
  } else {
    renderSingleFlower(engine, state, frameCtx);
  }
}
