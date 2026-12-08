/**
 * 3D Parametric Botanical Flower Geometry & ASCII Surface Rasterizers.
 * Implements Lily, Rose, Tulip, and Daisy species plus stems, leaves, and floating hearts.
 */

import {
  MAT_PETAL,
  MAT_THROAT,
  MAT_ANTHER,
  MAT_STEM,
  MAT_LEAF,
  MAT_HEART,
  BOUQUET_ACCENTS,
  clamp,
  mixRgb,
  resolvePalettes,
  samplePetalColor,
  selectAsciiCode,
} from './palettes.js';

const TWO_PI = Math.PI * 2;

// Key & fill directional lights in camera space
const L1X = -0.40;
const L1Y = 0.72;
const L1Z = 0.57;
const L2X = 0.56;
const L2Y = -0.22;
const L2Z = 0.80;

/**
 * Create precomputed camera transform parameters for the current frame.
 */
export function createCamera(engine, state, frameCtx, opts = {}) {
  const minDim = Math.min(engine.width, engine.height);
  const zoom = clamp(state.zoom || 1.0, 0.5, 2.0);
  const camDist = opts.camDist ?? 7.4;
  const focal = minDim * (opts.focalScale ?? 1.52) * zoom;

  const yaw = frameCtx.yaw || 0;
  const pitch = frameCtx.pitch || 0;
  const roll = frameCtx.roll || 0;

  return {
    cx: engine.width * 0.5,
    cy: engine.height * (frameCtx.centerYFracOverride ?? opts.centerYFrac ?? 0.50),
    camDist,
    focal,
    minDim,
    cyaw: Math.cos(yaw),
    syaw: Math.sin(yaw),
    cpitch: Math.cos(pitch),
    spitch: Math.sin(pitch),
    croll: Math.cos(roll),
    sroll: Math.sin(roll),
    depthFog: opts.depthFog ?? 0.0,
  };
}

/**
 * Plot a projected pixel with optional front-to-back atmospheric 3D depth cueing.
 * Foreground points (rz > 0) stay crisp and luminous while rear points (rz < 0) recede softly.
 */
export function plotDepthPixel(engine, proj, rgb, code, cam, depthBias = 0) {
  if (cam.depthFog > 0) {
    const f = clamp(0.95 + (proj.rz / 1.85) * cam.depthFog, 0.45, 1.16);
    engine.plotPixel(
      proj.px,
      proj.py,
      proj.depth + depthBias,
      Math.min(255, (rgb[0] * f) | 0),
      Math.min(255, (rgb[1] * f) | 0),
      Math.min(255, (rgb[2] * f) | 0),
      code
    );
  } else {
    engine.plotPixel(proj.px, proj.py, proj.depth + depthBias, rgb[0], rgb[1], rgb[2], code);
  }
}

/**
 * Record one projected vertex into AsciiEngine's watertight triangle mesh grid with optional depth fog.
 */
export function setDepthGridVertex(engine, iu, iv, proj, rgb, code, cam, depthBias = 0) {
  if (cam.depthFog > 0) {
    const f = clamp(0.95 + (proj.rz / 1.85) * cam.depthFog, 0.45, 1.16);
    engine.setGridVertex(
      iu,
      iv,
      proj.px,
      proj.py,
      proj.depth + depthBias,
      Math.min(255, (rgb[0] * f) | 0),
      Math.min(255, (rgb[1] * f) | 0),
      Math.min(255, (rgb[2] * f) | 0),
      code
    );
  } else {
    engine.setGridVertex(iu, iv, proj.px, proj.py, proj.depth + depthBias, rgb[0], rgb[1], rgb[2], code);
  }
}

/**
 * Compute camera-space transformed coordinates and screen projection.
 * Returns null if behind camera near plane.
 */
export function projectPoint(wx, wy, wz, cam) {
  // Yaw around Y
  const x1 = wx * cam.cyaw - wz * cam.syaw;
  const z1 = wx * cam.syaw + wz * cam.cyaw;
  // Pitch around X (positive tilts top toward viewer)
  const y2 = wy * cam.cpitch - z1 * cam.spitch;
  const z2 = wy * cam.spitch + z1 * cam.cpitch;
  // Roll around Z
  const rx = x1 * cam.croll - y2 * cam.sroll;
  const ry = x1 * cam.sroll + y2 * cam.croll;
  const rz = z2;

  const depth = cam.camDist - rz;
  if (depth < 0.75) return null;

  const inv = cam.focal / depth;
  return {
    px: cam.cx + rx * inv,
    py: cam.cy - ry * inv,
    depth,
    rx,
    ry,
    rz,
    inv,
  };
}

/**
 * Compute two-sided translucent lighting shade in camera space.
 */
export function computeShade(nx, ny, nz, cam, translucent = true) {
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-6) return 0.55;
  const ix = nx / len;
  const iy = ny / len;
  const iz = nz / len;

  const x1 = ix * cam.cyaw - iz * cam.syaw;
  const z1 = ix * cam.syaw + iz * cam.cyaw;
  const y2 = iy * cam.cpitch - z1 * cam.spitch;
  const z2 = iy * cam.spitch + z1 * cam.cpitch;
  const rnx = x1 * cam.croll - y2 * cam.sroll;
  const rny = x1 * cam.sroll + y2 * cam.croll;
  const rnz = z2;

  const d1 = rnx * L1X + rny * L1Y + rnz * L1Z;
  const diff1 = d1 > 0 ? d1 : 0;
  const back1 = translucent && d1 < 0 ? -d1 * 0.54 : 0;

  const d2 = rnx * L2X + rny * L2Y + rnz * L2Z;
  const diff2 = d2 > 0 ? d2 * 0.34 : translucent ? -d2 * 0.16 : 0;

  const absZ = Math.abs(rnz);
  const fresnel = translucent ? Math.pow(1 - Math.min(1, absZ), 1.8) * 0.24 : 0;

  return clamp(0.16 + diff1 * 0.66 + back1 * 0.44 + diff2 + fresnel, 0.05, 1.0);
}

/**
 * Build a smooth, singularity-free orthonormal 3D frame (right, up, fwd) aligned to up.
 * Uses shortest-arc rotation from (0, 1, 0) -> up so there is ZERO pole jump or twitching
 * anywhere in the upper hemisphere (all the way down to uy = -0.999).
 */
export function buildLocalBasis(upX, upY, upZ, twistAngle = 0) {
  const len = Math.hypot(upX, upY, upZ) || 1;
  const ux = upX / len;
  const uy = upY / len;
  const uz = upZ / len;

  let rx;
  let ry;
  let rz;
  let fx;
  let fy;
  let fz;

  if (uy > -0.999) {
    const k = 1 / (1 + uy);
    rx = 1 - ux * ux * k;
    ry = -ux;
    rz = -ux * uz * k;
    fx = -ux * uz * k;
    fy = -uz;
    fz = 1 - uz * uz * k;
  } else {
    rx = 1;
    ry = 0;
    rz = 0;
    fx = 0;
    fy = 0;
    fz = -1;
  }

  // Apply axial twist around up
  if (Math.abs(twistAngle) > 1e-5) {
    const ct = Math.cos(twistAngle);
    const st = Math.sin(twistAngle);
    const nrx = rx * ct + fx * st;
    const nry = ry * ct + fy * st;
    const nrz = rz * ct + fz * st;
    const nfx = -rx * st + fx * ct;
    const nfy = -ry * st + fy * ct;
    const nfz = -rz * st + fz * ct;
    rx = nrx;
    ry = nry;
    rz = nrz;
    fx = nfx;
    fy = nfy;
    fz = nfz;
  }

  return { rx, ry, rz, ux, uy, uz, fx, fy, fz };
}

/**
 * Helper: plot a world-space point with normal shading and material glyph selection.
 */
function plotWorldSample(
  engine,
  cam,
  wx,
  wy,
  wz,
  nx,
  ny,
  nz,
  mat,
  rgb,
  edge,
  u,
  vein,
  shimmer,
  slopeRatio,
  renderOpts,
  translucent = true
) {
  const proj = projectPoint(wx, wy, wz, cam);
  if (!proj) return;
  const shade = computeShade(nx, ny, nz, cam, translucent);
  const code = selectAsciiCode(mat, shade, edge, u, vein, shimmer, slopeRatio, renderOpts);
  engine.plotPixel(proj.px, proj.py, proj.depth, rgb[0], rgb[1], rgb[2], code);
}

/**
 * Plot a continuous, gap-free curved 3D stem tube between points evaluated by curveFn(t) -> [x, y, z].
 * Optional organicOpts: { nodeTs?: number[], nodeBulge?: number, knotWobble?: number } for natural joints & bark texture.
 */
export function drawStemTube(engine, cam, curveFn, radiusStart, radiusEnd, steps, foliage, renderOpts, organicOpts = null) {
  const denseSteps = Math.max(steps, 64);
  const ringSteps = 8;
  const nodeTs = organicOpts?.nodeTs || null;
  const nodeBulge = organicOpts?.nodeBulge ?? 0.32;
  const knotWobble = organicOpts?.knotWobble ?? 0.08;
  let prevX = 0;
  let prevY = 0;
  let prevZ = 0;
  let prevProj = null;

  for (let i = 0; i <= denseSteps; i++) {
    const t = i / denseSteps;
    const p = curveFn(t);
    const dt = 1 / denseSteps;
    const pNext = curveFn(Math.min(1, t + dt));
    const tx = i === denseSteps ? p[0] - prevX : pNext[0] - p[0];
    const ty = i === denseSteps ? p[1] - prevY : pNext[1] - p[1];
    const tz = i === denseSteps ? p[2] - prevZ : pNext[2] - p[2];
    prevX = p[0];
    prevY = p[1];
    prevZ = p[2];

    const basis = buildLocalBasis(tx, ty, tz, 0);
    let rad = radiusStart + (radiusEnd - radiusStart) * t;
    // Organic stem micro-irregularity + swollen botanical joint nodes (nós)
    let nodeGlow = 0;
    if (knotWobble > 0) {
      rad *= 1 + Math.sin(t * 23.0 + 0.7) * knotWobble * 0.65 + Math.cos(t * 41.0) * knotWobble * 0.35;
    }
    if (nodeTs) {
      for (let n = 0; n < nodeTs.length; n++) {
        const d = (t - nodeTs[n]) / 0.026;
        if (Math.abs(d) < 3.0) {
          const bump = Math.exp(-d * d);
          rad *= 1 + bump * nodeBulge;
          if (bump > nodeGlow) nodeGlow = bump;
        }
      }
    }

    // Smooth, singularity-free screen-projected slope ratio (no flip near horizontal)
    const projA = projectPoint(p[0], p[1], p[2], cam);
    const projB = projectPoint(p[0] + tx, p[1] + ty, p[2] + tz, cam);
    let slopeRatio = 0;
    if (projA && projB) {
      const dx = projB.px - projA.px;
      const dy = projB.py - projA.py;
      slopeRatio = clamp((dx * dy) / (dy * dy + 0.14), -1.2, 1.2);
    }

    // Solid screen-space centerline bridge so thin/diagonal stems NEVER have gaps or dashed dots
    if (projA) {
      const coreCode = selectAsciiCode(MAT_STEM, 0.78, 0, t, 0, 0, slopeRatio, renderOpts);
      const coreRgb = mixRgb(foliage.stemMid, foliage.stemBright, 0.32 + nodeGlow * 0.38);
      if (prevProj) {
        const dist = Math.hypot(projA.px - prevProj.px, projA.py - prevProj.py);
        const minCell = Math.max(3, Math.min(engine.cellW, engine.cellH) * 0.55);
        const bridgeN = Math.min(12, Math.ceil(dist / minCell));
        for (let b = 1; b <= bridgeN; b++) {
          const frac = b / bridgeN;
          const bProj = {
            px: prevProj.px + (projA.px - prevProj.px) * frac,
            py: prevProj.py + (projA.py - prevProj.py) * frac,
            depth: prevProj.depth + (projA.depth - prevProj.depth) * frac,
            rz: prevProj.rz + (projA.rz - prevProj.rz) * frac,
          };
          plotDepthPixel(engine, bProj, coreRgb, coreCode, cam);
        }
      } else {
        plotDepthPixel(engine, projA, coreRgb, coreCode, cam);
      }
      prevProj = projA;
    } else {
      prevProj = null;
    }

    // Cylindrical 3D surface shading around stem perimeter
    for (let j = 0; j < ringSteps; j++) {
      const ang = (j / ringSteps) * TWO_PI;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const nrmX = basis.rx * ca + basis.fx * sa;
      const nrmY = basis.ry * ca + basis.fy * sa;
      const nrmZ = basis.rz * ca + basis.fz * sa;

      const wx = p[0] + nrmX * rad;
      const wy = p[1] + nrmY * rad;
      const wz = p[2] + nrmZ * rad;

      const proj = projectPoint(wx, wy, wz, cam);
      if (!proj) continue;

      const shade = clamp(computeShade(nrmX, nrmY, nrmZ, cam, false) + nodeGlow * 0.16, 0.08, 1.0);
      const rgb =
        shade < 0.5
          ? mixRgb(foliage.stemDark, foliage.stemMid, shade * 2)
          : mixRgb(foliage.stemMid, foliage.stemBright, (shade - 0.5) * 2);

      const code = selectAsciiCode(MAT_STEM, shade, 0, t, 0, 0, slopeRatio, renderOpts);
      plotDepthPixel(engine, proj, rgb, code, cam);
    }
  }
}

/**
 * Draw a 3D botanical leaf attached at origin with organic lateral sway, twist, and optional edge serration.
 */
export function drawLeaf3D(
  engine,
  cam,
  origin,
  azimuth,
  elevation,
  length,
  maxWidth,
  droop,
  foliage,
  renderOpts,
  sampleScale = 1.0,
  windOffset = null,
  leafOpts = null
) {
  const ca = Math.cos(azimuth);
  const sa = Math.sin(azimuth);
  const dirX = ca;
  const dirZ = sa;
  const latX = -sa;
  const latZ = ca;

  const wxBend = windOffset ? windOffset.wx * 0.18 : 0;
  const wyBend = windOffset ? windOffset.wy * 0.08 : 0;
  const waveAmp = leafOpts?.waveAmp ?? 0.14;
  const serration = leafOpts?.serration ?? 0.0;
  const twistAmt = leafOpts?.twist ?? 0.22;
  const seed = leafOpts?.seed ?? (azimuth * 2.3);

  const uSteps = Math.max(10, Math.round(18 * sampleScale));
  const vSteps = Math.max(6, Math.round(10 * sampleScale));

  engine.beginGrid(uSteps + 1, vSteps + 1);
  for (let iu = 0; iu <= uSteps; iu++) {
    const u = iu / uSteps;
    const widthProfile = Math.sin(Math.pow(u, 0.72) * Math.PI);
    let halfW = maxWidth * Math.pow(Math.max(0, widthProfile), 0.78);
    if (serration > 0 && u > 0.14 && u < 0.94) {
      // Sawtooth botanical leaf edge serration
      halfW *= 1 - serration * Math.abs(Math.sin(u * 20.0 + seed));
    }

    const rOut = u * length * Math.cos(elevation);
    const yRise = u * length * Math.sin(elevation) - droop * u * u * length;
    const swayU = u * u;
    // Gentle organic S-curve sideways sway along the midrib so leaves don't look ruler-straight
    const latDrift = Math.sin(u * Math.PI * 1.35 + seed) * waveAmp * length * u;

    const spineX = origin[0] + dirX * rOut + latX * latDrift + wxBend * swayU;
    const spineY = origin[1] + yRise + Math.sin(u * Math.PI * 2.0 + seed) * 0.04 * length + wyBend * swayU;
    const spineZ = origin[2] + dirZ * rOut + latZ * latDrift + wxBend * 0.35 * swayU;

    const duOut = length * Math.cos(elevation);
    const duY = length * Math.sin(elevation) - 2 * droop * u * length;
    const tux = dirX * duOut;
    const tuy = duY;
    const tuz = dirZ * duOut;

    const slopeRatio = clamp((dirX * 0.65) / (Math.abs(duY) + 0.5), -1, 1);
    const twistRoll = twistAmt * u * Math.sin(seed + 1.1);

    for (let iv = 0; iv <= vSteps; iv++) {
      const v = (iv / vSteps) * 2 - 1;
      const absV = Math.abs(v);
      const cupY = absV * absV * halfW * 0.34 + v * halfW * twistRoll;
      const marginRipple = Math.sin(u * 12.0 + seed) * absV * absV * 0.055 * length * waveAmp;
      const wx = spineX + latX * v * halfW;
      const wy = spineY + cupY + marginRipple;
      const wz = spineZ + latZ * v * halfW;

      const tvx = latX;
      const tvy = 0.68 * v * 0.34 + twistRoll;
      const tvz = latZ;

      const nx = tvy * tuz - tvz * tuy;
      const ny = tvz * tux - tvx * tuz;
      const nz = tvx * tuy - tvy * tux;

      const proj = projectPoint(wx, wy, wz, cam);
      if (!proj) continue;

      const shade = computeShade(nx, ny, nz, cam, true);
      const vein = absV < 0.14 ? 1 - absV / 0.14 : 0;
      const shimmer = Math.sin(u * 14 + v * 6 + seed) * 0.5;

      let rgb =
        shade < 0.45
          ? mixRgb(foliage.leafDark, foliage.leafMid, shade / 0.45)
          : mixRgb(foliage.leafMid, foliage.leafBright, (shade - 0.45) / 0.55);
      if (vein > 0.35) {
        rgb = mixRgb(rgb, foliage.leafBright, vein * 0.35);
      }

      const code = selectAsciiCode(MAT_LEAF, shade, absV, u, vein, shimmer, slopeRatio, renderOpts);
      setDepthGridVertex(engine, iu, iv, proj, rgb, code, cam);
    }
  }
  engine.flushGrid(false);
}

/**
 * Draw a sharp curved botanical rose thorn jutting organically off a stem.
 */
function drawStemThorn(engine, cam, origin, azimuth, scale, foliage, renderOpts) {
  const ca = Math.cos(azimuth);
  const sa = Math.sin(azimuth);
  const thornLen = 0.22 * scale;
  const thornBaseH = 0.11 * scale;
  const thornRgb = mixRgb(foliage.stemDark, [138, 62, 54], 0.45);

  engine.beginGrid(5, 4);
  for (let iu = 0; iu <= 4; iu++) {
    const u = iu / 4;
    const out = 0.04 + u * thornLen;
    // Signature hooked downward curve of a real rose prickle
    const hookY = -u * u * 0.11 * scale;
    const halfH = (1 - u) * thornBaseH;
    for (let iv = 0; iv <= 3; iv++) {
      const v = (iv / 3) * 2 - 1;
      const wx = origin[0] + ca * out;
      const wy = origin[1] + hookY + v * halfH;
      const wz = origin[2] + sa * out;
      const proj = projectPoint(wx, wy, wz, cam);
      if (!proj) continue;
      const shade = computeShade(ca, -0.35, sa, cam, false);
      const rgb = mixRgb(thornRgb, foliage.stemBright, shade * 0.45);
      const code = selectAsciiCode(MAT_STEM, shade, 0, u, 0, 0, ca > 0 ? -0.7 : 0.7, renderOpts);
      setDepthGridVertex(engine, iu, iv, proj, rgb, code, cam);
    }
  }
  engine.flushGrid(false);
}

/**
 * Draw a compound 3-leaflet pinnate sprig (like real Rose / wildflower foliage) on a curved petiole.
 */
function drawCompoundLeaf(engine, cam, origin, azimuth, elevation, scale, foliage, renderOpts, wSample) {
  const ca = Math.cos(azimuth);
  const sa = Math.sin(azimuth);
  const petioleLen = 0.56 * scale;
  const petCurve = (t) => [
    origin[0] + ca * (t * petioleLen) + (wSample?.wx || 0) * 0.06 * t * t,
    origin[1] + t * petioleLen * Math.sin(elevation) - t * t * 0.12 * scale,
    origin[2] + sa * (t * petioleLen),
  ];
  drawStemTube(engine, cam, petCurve, 0.026 * scale, 0.016 * scale, 14, foliage, renderOpts, { knotWobble: 0.04 });

  const midP = petCurve(0.56);
  const tipP = petCurve(1.0);
  const leafCfg = { waveAmp: 0.16, serration: 0.16, twist: 0.28, seed: azimuth * 3.1 };
  // Terminal larger leaflet + twin flanking lateral leaflets
  drawLeaf3D(engine, cam, tipP, azimuth + 0.05, elevation - 0.18, 0.78 * scale, 0.24 * scale, 0.44, foliage, renderOpts, 0.85, wSample, leafCfg);
  drawLeaf3D(engine, cam, midP, azimuth + 0.92, elevation - 0.08, 0.56 * scale, 0.19 * scale, 0.40, foliage, renderOpts, 0.75, wSample, { ...leafCfg, seed: azimuth + 1.2 });
  drawLeaf3D(engine, cam, midP, azimuth - 0.92, elevation - 0.08, 0.56 * scale, 0.19 * scale, 0.40, foliage, renderOpts, 0.75, wSample, { ...leafCfg, seed: azimuth - 1.2 });
}

/**
 * Draw an organic side shoot/twig branching from a stem with a dainty unopened companion flower bud.
 */
function drawSideBudShoot(engine, cam, origin, azimuth, length, floral, foliage, renderOpts, wSample, twigFoliage = null) {
  const ca = Math.cos(azimuth);
  const sa = Math.sin(azimuth);
  const shootCurve = (t) => [
    origin[0] + ca * Math.pow(t, 0.85) * length * 0.78 + (wSample?.wx || 0) * 0.10 * t * t,
    origin[1] + t * length * 0.84 - t * t * 0.14 * length,
    origin[2] + sa * Math.pow(t, 0.85) * length * 0.78,
  ];
  drawStemTube(engine, cam, shootCurve, 0.032, 0.020, 22, twigFoliage || foliage, renderOpts, { knotWobble: 0.08 });

  // Tiny bract leaflet halfway up the side shoot
  const bractP = shootCurve(0.45);
  drawLeaf3D(engine, cam, bractP, azimuth + 0.65, 0.55, 0.42, 0.11, 0.35, foliage, renderOpts, 0.65, wSample, { serration: 0.10 });

  // Closed teardrop floral bud at the tip of the side shoot
  const tip = shootCurve(1.0);
  const prev = shootCurve(0.90);
  const dir = [tip[0] - prev[0], Math.max(0.25, tip[1] - prev[1]), tip[2] - prev[2]];
  drawOrchidBud(engine, cam, tip, dir, 0.88, floral, foliage, renderOpts);
}

/**
 * Draw a sculpted floating scalloped circular lily pad near the base of Lotus.
 */
function drawLotusPad(engine, cam, origin, radius, foliage, renderOpts, wSample) {
  const rSteps = 7;
  const aSteps = 26;
  const swayX = (wSample?.wx || 0) * 0.08;
  engine.beginGrid(rSteps + 1, aSteps);
  for (let ir = 0; ir <= rSteps; ir++) {
    const rf = ir / rSteps;
    for (let ia = 0; ia < aSteps; ia++) {
      // Classic notched circular lily-pad sinus spanning 335° leaving a crisp V-cleft
      const ang = 0.22 + (ia / (aSteps - 1)) * (TWO_PI - 0.44);
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const wave = Math.sin(ang * 7) * 0.04 * rf;
      const rad = rf * radius * (1 + wave);
      const cupY = Math.pow(rf, 2.2) * 0.14 + Math.sin(ang * 7) * 0.03 * rf;

      const wx = origin[0] + ca * rad + swayX;
      const wy = origin[1] + cupY;
      const wz = origin[2] + sa * rad;
      const proj = projectPoint(wx, wy, wz, cam);
      if (!proj) continue;

      const shade = computeShade(-ca * 0.25 * rf, 0.96, -sa * 0.25 * rf, cam, true);
      const vein = Math.abs(Math.sin(ang * 5)) < 0.14 ? 0.75 : 0;
      let rgb = shade < 0.48 ? mixRgb(foliage.leafDark, foliage.leafMid, shade / 0.48) : mixRgb(foliage.leafMid, foliage.leafBright, (shade - 0.48) / 0.52);
      if (vein > 0) rgb = mixRgb(rgb, foliage.leafBright, 0.28);
      const code = selectAsciiCode(MAT_LEAF, shade, rf > 0.86 ? 0.85 : 0.2, rf, vein, 0, 0, renderOpts);
      setDepthGridVertex(engine, ir, ia, proj, rgb, code, cam);
    }
  }
  engine.flushGrid(false);
}

/**
 * Draw a calyx / small green sepal cup underneath a flower head.
 */
function drawCalyx(engine, cam, origin, basis, scale, foliage, renderOpts, sepalCount = 5) {
  const uSteps = 7;
  const vSteps = 4;
  for (let s = 0; s < sepalCount; s++) {
    const ang = (s / sepalCount) * TWO_PI + 0.3;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const radX = basis.rx * ca + basis.fx * sa;
    const radY = basis.ry * ca + basis.fy * sa;
    const radZ = basis.rz * ca + basis.fz * sa;
    const latX = -basis.rx * sa + basis.fx * ca;
    const latY = -basis.ry * sa + basis.fy * ca;
    const latZ = -basis.rz * sa + basis.fz * ca;

    engine.beginGrid(uSteps + 1, vSteps + 1);
    for (let iu = 0; iu <= uSteps; iu++) {
      const u = iu / uSteps;
      const rOut = (0.08 + u * 0.36) * scale;
      const yOff = (-0.12 + u * 0.24 - u * u * 0.22) * scale;
      const hw = Math.sin(u * Math.PI) * 0.10 * scale;

      for (let iv = 0; iv <= vSteps; iv++) {
        const v = (iv / vSteps) * 2 - 1;
        const wx = origin[0] + radX * rOut + basis.ux * yOff + latX * v * hw;
        const wy = origin[1] + radY * rOut + basis.uy * yOff + latY * v * hw;
        const wz = origin[2] + radZ * rOut + basis.uz * yOff + latZ * v * hw;

        const shade = computeShade(radX, radY - 0.35, radZ, cam, false);
        const rgb = mixRgb(foliage.leafDark, foliage.leafMid, shade);
        const proj = projectPoint(wx, wy, wz, cam);
        if (!proj) continue;
        const code = selectAsciiCode(MAT_LEAF, shade, Math.abs(v), u, 0, 0, 0, renderOpts);
        setDepthGridVertex(engine, iu, iv, proj, rgb, code, cam);
      }
    }
    engine.flushGrid(false);
  }
}

/**
 * Draw 3D arching stamens & central pistil inside Lily / Tulip / Rose center.
 */
function drawStamens(
  engine,
  cam,
  origin,
  basis,
  scale,
  bloom,
  count,
  floral,
  foliage,
  renderOpts,
  antherScale = 1.0,
  spreadFactor = 1.0,
  styleOpts = null
) {
  const isFountain = Boolean(styleOpts?.fountain);
  const spread = (0.12 + bloom * 0.34) * spreadFactor;
  const stamenLen = (0.48 + bloom * 0.22) * scale;
  const fSteps = isFountain ? 26 : 20;
  const filamentZBias = styleOpts?.filamentZBias ?? 0;
  const antherZBias = styleOpts?.antherZBias ?? -0.01;
  const minBridgeCell = Math.max(2.5, Math.min(engine.cellW || 6, engine.cellH || 10) * 0.52);

  for (let i = 0; i < count; i++) {
    const ang = (i / count) * TWO_PI + 0.28;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const radX = basis.rx * ca + basis.fx * sa;
    const radY = basis.ry * ca + basis.fy * sa;
    const radZ = basis.rz * ca + basis.fz * sa;

    let tipX = origin[0];
    let tipY = origin[1];
    let tipZ = origin[2];
    let prevProj = null;

    for (let k = 0; k <= fSteps; k++) {
      const t = k / fSteps;
      const r = isFountain
        ? (Math.pow(t, 1.32) * spread * 1.15 + Math.sin(t * Math.PI * 0.55) * 0.06) * stamenLen
        : Math.sin(t * Math.PI * 0.62) * spread * stamenLen + t * 0.14 * scale;
      const h = isFountain
        ? (t * 0.94 + Math.sin(t * Math.PI * 0.85) * 0.12) * stamenLen
        : (t * 0.88 + Math.sin(t * Math.PI) * 0.16) * stamenLen;

      const wx = origin[0] + radX * r + basis.ux * h;
      const wy = origin[1] + radY * r + basis.uy * h;
      const wz = origin[2] + radZ * r + basis.uz * h;
      tipX = wx;
      tipY = wy;
      tipZ = wz;

      const proj = projectPoint(wx, wy, wz, cam);
      if (!proj) {
        prevProj = null;
        continue;
      }

      let slopeRatio = 0;
      if (prevProj) {
        const dx = proj.px - prevProj.px;
        const dy = proj.py - prevProj.py;
        slopeRatio = clamp((dx * dy) / (dy * dy + 4.0), -1.2, 1.2);
      } else {
        const dt = 0.05;
        const nt = Math.min(1, t + dt);
        const nr = isFountain
          ? (Math.pow(nt, 1.32) * spread * 1.15 + Math.sin(nt * Math.PI * 0.55) * 0.06) * stamenLen
          : Math.sin(nt * Math.PI * 0.62) * spread * stamenLen + nt * 0.14 * scale;
        const nh = isFountain
          ? (nt * 0.94 + Math.sin(nt * Math.PI * 0.85) * 0.12) * stamenLen
          : (nt * 0.88 + Math.sin(nt * Math.PI) * 0.16) * stamenLen;
        const pNext = projectPoint(
          origin[0] + radX * nr + basis.ux * nh,
          origin[1] + radY * nr + basis.uy * nh,
          origin[2] + radZ * nr + basis.uz * nh,
          cam
        );
        if (pNext) {
          const dx = pNext.px - proj.px;
          const dy = pNext.py - proj.py;
          slopeRatio = clamp((dx * dy) / (dy * dy + 4.0), -1.2, 1.2);
        }
      }

      const stemBase = isFountain ? mixRgb(foliage.stemMid, foliage.stemBright, 0.25) : foliage.stemMid;
      const rgb = mixRgb(stemBase, floral.pistil, t * (isFountain ? 0.78 : 0.72));
      const shade = isFountain ? 0.78 + t * 0.18 : 0.55 + t * 0.35;
      const code = selectAsciiCode(MAT_STEM, shade, 0, t, 0, 0, slopeRatio, renderOpts);

      if (isFountain && prevProj) {
        const dist = Math.hypot(proj.px - prevProj.px, proj.py - prevProj.py);
        const bridgeN = Math.min(10, Math.ceil(dist / minBridgeCell));
        for (let b = 1; b < bridgeN; b++) {
          const frac = b / bridgeN;
          plotDepthPixel(
            engine,
            {
              px: prevProj.px + (proj.px - prevProj.px) * frac,
              py: prevProj.py + (proj.py - prevProj.py) * frac,
              depth: prevProj.depth + (proj.depth - prevProj.depth) * frac,
              rz: prevProj.rz + (proj.rz - prevProj.rz) * frac,
            },
            rgb,
            code,
            cam,
            filamentZBias
          );
        }
      }

      plotDepthPixel(engine, proj, rgb, code, cam, filamentZBias);
      prevProj = proj;
    }

    // Golden pollen anther pod at filament tip
    const aRad = 0.068 * scale * antherScale;
    const latX = -basis.rx * sa + basis.fx * ca;
    const latY = -basis.ry * sa + basis.fy * ca;
    const latZ = -basis.rz * sa + basis.fz * ca;
    if (styleOpts?.sleekAnther) {
      for (let s = -2; s <= 2; s++) {
        const uAn = s * 0.5;
        const archU = 0.025 * scale - uAn * uAn * aRad * 0.22;
        const ax = tipX + latX * (uAn * aRad * 1.15) + radX * (0.28 * aRad) + basis.ux * archU;
        const ay = tipY + latY * (uAn * aRad * 1.15) + radY * (0.28 * aRad) + basis.uy * archU;
        const az = tipZ + latZ * (uAn * aRad * 1.15) + radZ * (0.28 * aRad) + basis.uz * archU;
        const proj = projectPoint(ax, ay, az, cam);
        if (!proj) continue;
        const shade = clamp(0.84 - Math.abs(uAn) * 0.22, 0.35, 1.0);
        const rgb = mixRgb(floral.pistilShadow, floral.pistil, shade);
        const code = selectAsciiCode(MAT_ANTHER, shade, 0, 1, 0, 0, 0, renderOpts);
        plotDepthPixel(engine, proj, rgb, code, cam, antherZBias);
      }
    } else {
      for (let a = -2; a <= 2; a++) {
        for (let b = -1; b <= 1; b++) {
          const ax = tipX + latX * a * aRad * 0.55 + radX * b * aRad * 0.45 + basis.ux * (0.02 * scale);
          const ay = tipY + latY * a * aRad * 0.55 + radY * b * aRad * 0.45 + basis.uy * (0.02 * scale);
          const az = tipZ + latZ * a * aRad * 0.55 + radZ * b * aRad * 0.45 + basis.uz * (0.02 * scale);
          const proj = projectPoint(ax, ay, az, cam);
          if (!proj) continue;
          const shade = clamp(0.65 + (1 - Math.abs(a) * 0.25) * 0.3, 0.2, 1.0);
          const rgb = mixRgb(floral.pistilShadow, floral.pistil, shade);
          const code = selectAsciiCode(MAT_ANTHER, shade, 0, 1, 0, 0, 0, renderOpts);
          plotDepthPixel(engine, proj, rgb, code, cam, antherZBias);
        }
      }
    }
  }

  // Central pistil
  const pLen = stamenLen * 1.12;
  const pSteps = isFountain ? 18 : 12;
  let prevPProj = null;
  for (let k = 0; k <= pSteps; k++) {
    const t = k / pSteps;
    const wx = origin[0] + basis.ux * (t * pLen);
    const wy = origin[1] + basis.uy * (t * pLen);
    const wz = origin[2] + basis.uz * (t * pLen);
    const proj = projectPoint(wx, wy, wz, cam);
    if (!proj) {
      prevPProj = null;
      continue;
    }
    const rgb = t > 0.85 ? floral.pistil : mixRgb(foliage.stemBright, floral.edge, t * 0.65);
    const mat = t > 0.85 ? MAT_ANTHER : MAT_STEM;
    const code = selectAsciiCode(mat, 0.72 + t * 0.2, 0, t, 0, 0, 0, renderOpts);
    if (isFountain && prevPProj) {
      const dist = Math.hypot(proj.px - prevPProj.px, proj.py - prevPProj.py);
      const bridgeN = Math.min(8, Math.ceil(dist / minBridgeCell));
      for (let b = 1; b < bridgeN; b++) {
        const frac = b / bridgeN;
        engine.plotPixel(
          prevPProj.px + (proj.px - prevPProj.px) * frac,
          prevPProj.py + (proj.py - prevPProj.py) * frac,
          prevPProj.depth + (proj.depth - prevPProj.depth) * frac,
          rgb[0],
          rgb[1],
          rgb[2],
          code
        );
      }
    }
    engine.plotPixel(proj.px, proj.py, proj.depth, rgb[0], rgb[1], rgb[2], code);
    prevPProj = proj;
  }
}

/**
 * 1. LILY HEAD: Graceful recurved starburst petals, veins, throat speckles & arching stamens.
 */
export function drawLilyHead(engine, cam, state, headOpts) {
  const {
    origin,
    basis,
    scale = 1.0,
    bloom = 0.85,
    floral,
    foliage,
    sampleScale = 1.0,
    loopT = 0,
    windOffset = { wx: 0, wy: 0 },
    petalCountOverride = null,
    layersOverride = null,
    glowScale = 1.0,
  } = headOpts;

  const renderOpts = {
    rampMode: state.rampMode,
    customRamp: state.customRamp,
    contrast: state.contrast,
    invert: state.invert,
  };

  const totalPetals = petalCountOverride ?? state.petalCount;
  const whorls = Math.max(1, Math.min(3, layersOverride ?? state.layers));
  const perWhorl = Math.max(3, Math.ceil(totalPetals / whorls));
  const ratio = state.petalRatio || 1.0;

  const uSteps = Math.max(14, Math.round(24 * sampleScale));
  const vSteps = Math.max(8, Math.round(14 * sampleScale));

  const easedBloom = bloom * bloom * (3 - 2 * bloom);

  for (let w = 0; w < whorls; w++) {
    const isOuter = w === 0;
    const whorlPhase = (w / whorls) * (TWO_PI / perWhorl);
    // Outer petals open slightly wider and earlier than inner petals
    const whorlBloom = clamp((easedBloom - w * 0.08) / (1 - w * 0.08 + 0.001), 0, 1);
    const petalLen = (1.54 - w * 0.06) * scale;
    const maxHalfW = (0.42 - w * 0.03) * ratio * scale;

    for (let p = 0; p < perWhorl; p++) {
      const ang = (p / perWhorl) * TWO_PI + whorlPhase;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);

      // Radial & lateral basis in flower head space
      const radX = basis.rx * ca + basis.fx * sa;
      const radY = basis.ry * ca + basis.fy * sa;
      const radZ = basis.rz * ca + basis.fz * sa;
      const latX = -basis.rx * sa + basis.fx * ca;
      const latY = -basis.ry * sa + basis.fy * ca;
      const latZ = -basis.rz * sa + basis.fz * ca;

      // Subtle petal-level breeze flutter
      const flutter = Math.sin(loopT * TWO_PI + p * 1.7 + w * 2.3) * 0.035 * state.windStrength;
      // Graceful upward trumpet-to-starburst lily opening (never over-drooping past horizontal)
      const openAngle = 0.16 + whorlBloom * (isOuter ? 0.86 : 0.72) + flutter;
      const recurveAmt = whorlBloom * (isOuter ? 0.34 : 0.24);

      engine.beginGrid(uSteps + 1, vSteps + 1);
      for (let iu = 0; iu <= uSteps; iu++) {
        const u = iu / uSteps;
        // Classic pointed teardrop lily width
        const wEnv = Math.sin(Math.pow(u, 0.74) * Math.PI);
        const halfW = maxHalfW * Math.pow(Math.max(0, wEnv), 0.78);

        // Longitudinal curve: upright trumpet throat -> sweeping outward flare -> gentle recurved tip
        const localPitch = openAngle * Math.pow(u, 0.68) + recurveAmt * u * u * u;
        const rCenter = u * petalLen * Math.sin(localPitch) + 0.06 * scale * (1 - u);
        const hCenter = u * petalLen * Math.cos(localPitch) - recurveAmt * 0.12 * u * u * u * petalLen;

        // Tangent along u (approximate derivative)
        const dr = petalLen * Math.sin(localPitch);
        const dh = petalLen * Math.cos(localPitch) - recurveAmt * 0.72 * u * u * petalLen;

        // Slight wind drift near tips
        const tipDrift = u * u * 0.10 * scale;
        const cx = origin[0] + radX * rCenter + basis.ux * hCenter + windOffset.wx * tipDrift;
        const cy = origin[1] + radY * rCenter + basis.uy * hCenter + windOffset.wy * tipDrift * 0.4;
        const cz = origin[2] + radZ * rCenter + basis.uz * hCenter;

        for (let iv = 0; iv <= vSteps; iv++) {
          const v = (iv / vSteps) * 2 - 1; // -1..1
          const absV = Math.abs(v);
          // Concave cup at base transitioning to convex arch & delicate ruffled rim at tip
          const cupSign = 1 - u * 1.35;
          const cupDepth = cupSign * (absV * absV - 0.15) * halfW * 0.36;
          const ruffle = Math.sin(u * 10 + p * 1.9) * absV * absV * u * 0.055 * scale;
          const midCrease = -Math.exp(-absV * 7) * 0.04 * scale * (1 - u * 0.4);
          const normalOff = cupDepth + ruffle + midCrease;

          // Local normal direction perpendicular to petal tangent
          const upPerpX = basis.ux * Math.sin(localPitch) - radX * Math.cos(localPitch);
          const upPerpY = basis.uy * Math.sin(localPitch) - radY * Math.cos(localPitch);
          const upPerpZ = basis.uz * Math.sin(localPitch) - radZ * Math.cos(localPitch);

          const wx = cx + latX * (v * halfW) + upPerpX * normalOff;
          const wy = cy + latY * (v * halfW) + upPerpY * normalOff;
          const wz = cz + latZ * (v * halfW) + upPerpZ * normalOff;

          // Surface normal tilting laterally with cup curvature
          const latTilt = -v * cupSign * 0.58;
          const nx = upPerpX + latX * latTilt + (radX * -dh + basis.ux * dr) * 0.001;
          const ny = upPerpY + latY * latTilt + (radY * -dh + basis.uy * dr) * 0.001;
          const nz = upPerpZ + latZ * latTilt + (radZ * -dh + basis.uz * dr) * 0.001;

          const proj = projectPoint(wx, wy, wz, cam);
          if (!proj) continue;

          const shade = computeShade(nx, ny, nz, cam, true);
          const vein = absV < 0.13 ? (1 - absV / 0.13) * (1 - u * 0.3) : 0;
          const shimmer = Math.sin(u * 15 + v * 7 + p) * 0.5;

          let rgb = samplePetalColor(floral, u, shade, absV);

          // Delicate botanical speckles in lily throat
          const isThroat = u < 0.17;
          if (u > 0.14 && u < 0.48 && absV < 0.58) {
            const spot = Math.sin(u * 52 + p * 3.1) * Math.cos(v * 24 + w * 2.1);
            if (spot > 0.82) {
              rgb = mixRgb(rgb, floral.throat, 0.55);
            }
          }

          const mat = isThroat ? MAT_THROAT : MAT_PETAL;
          const code = selectAsciiCode(mat, shade, absV, u, vein, shimmer, 0, renderOpts);
          setDepthGridVertex(engine, iu, iv, proj, rgb, code, cam);
        }
      }
      engine.flushGrid(false);
    }
  }

  drawCalyx(engine, cam, origin, basis, scale * 0.85, foliage, renderOpts, 5);
  const stamenOrigin = [
    origin[0] + basis.ux * (0.06 * scale),
    origin[1] + basis.uy * (0.06 * scale),
    origin[2] + basis.uz * (0.06 * scale),
  ];
  drawStamens(
    engine,
    cam,
    stamenOrigin,
    basis,
    scale * 1.24,
    easedBloom,
    6,
    floral,
    foliage,
    renderOpts,
    0.76,
    0.58,
    {
      fountain: true,
      filamentZBias: -0.028,
      antherZBias: -0.032,
      sleekAnther: true,
    }
  );

  // Soft radial floral center glow
  const centerProj = projectPoint(
    origin[0] + basis.ux * 0.25 * scale,
    origin[1] + basis.uy * 0.25 * scale,
    origin[2] + basis.uz * 0.25 * scale,
    cam
  );
  if (centerProj) {
    engine.addGlowLight(
      centerProj.px,
      centerProj.py,
      floral.glow[0],
      floral.glow[1],
      floral.glow[2],
      cam.minDim * 0.36 * scale * glowScale,
      (0.45 + 0.55 * easedBloom) * glowScale
    );
  }
}

/**
 * 2. ROSE HEAD: Lush phyllotaxis spiral of overlapping velvety cupped petals with rolled outer lips.
 */
export function drawRoseHead(engine, cam, state, headOpts) {
  const {
    origin,
    basis,
    scale = 1.0,
    bloom = 0.82,
    floral,
    foliage,
    sampleScale = 1.0,
    loopT = 0,
    petalCountOverride = null,
    layersOverride = null,
    glowScale = 1.0,
  } = headOpts;

  const renderOpts = {
    rampMode: state.rampMode,
    customRamp: state.customRamp,
    contrast: state.contrast,
    invert: state.invert,
  };

  const GOLDEN_ANGLE = 2.399963229728653;
  const layers = Math.max(1, Math.min(4, layersOverride ?? state.layers));
  const basePetals = petalCountOverride ?? state.petalCount;
  const totalPetals = Math.max(9, Math.min(34, Math.round(basePetals * (0.95 + layers * 0.72))));
  const ratio = state.petalRatio || 1.0;

  const easedBloom = bloom * bloom * (3 - 2 * bloom);

  for (let i = 0; i < totalPetals; i++) {
    const frac = i / Math.max(1, totalPetals - 1); // 0 = tight center bud, 1 = outer skirt
    const ang = i * GOLDEN_ANGLE;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);

    const radX = basis.rx * ca + basis.fx * sa;
    const radY = basis.ry * ca + basis.fy * sa;
    const radZ = basis.rz * ca + basis.fz * sa;
    const latX = -basis.rx * sa + basis.fx * ca;
    const latY = -basis.ry * sa + basis.fy * ca;
    const latZ = -basis.rz * sa + basis.fz * ca;

    // Outer petals open into a proud velvety cup while inner spiral stays tightly furled & vertical
    const ringBloom = clamp((easedBloom * 1.15 - (1 - frac) * 0.36), 0.04, 1.0);
    const baseRadius = (0.02 + Math.pow(frac, 1.05) * (0.18 + 0.16 * easedBloom)) * scale;
    const petalHeight = (0.96 + frac * 0.28) * scale;
    const petalHalfW = (0.36 + frac * 0.42) * ratio * scale;
    const tiltOut = 0.04 + Math.pow(frac, 1.35) * (0.12 + ringBloom * 0.44);
    const lipCurl = ringBloom * (0.06 + Math.pow(frac, 1.1) * 0.24);

    const flutter = Math.sin(loopT * TWO_PI + i * 1.3) * 0.02 * state.windStrength;

    const uSteps = Math.max(10, Math.round((13 + frac * 6) * sampleScale));
    const vSteps = Math.max(8, Math.round((10 + frac * 5) * sampleScale));

    engine.beginGrid(uSteps + 1, vSteps + 1);
    for (let iu = 0; iu <= uSteps; iu++) {
      const u = iu / uSteps;
      // Broad, smoothly rounded rose-petal outline (zero pointed spikes!)
      const baseRamp = Math.pow(Math.min(1, u / 0.30), 0.55);
      const topRound = u > 0.76 ? Math.sqrt(Math.max(0.05, 1 - Math.pow((u - 0.76) / 0.24, 2.0))) : 1.0;
      const halfW = petalHalfW * (0.38 + 0.62 * baseRamp) * topRound;

      // Sculptural cupped upward chalice with outward-kissed outer lip
      const pitch = tiltOut * Math.pow(u, 0.78) + lipCurl * Math.pow(Math.max(0, u - 0.58) / 0.42, 2) + flutter;
      const rOff = baseRadius + u * petalHeight * Math.sin(pitch);
      const hOff = -0.10 * scale * frac + u * petalHeight * Math.cos(pitch) - lipCurl * 0.08 * u * u * u * scale;

      for (let iv = 0; iv <= vSteps; iv++) {
        const v = (iv / vSteps) * 2 - 1;
        const absV = Math.abs(v);
        // Deep embracing spiral cup curving around the rose core
        const wrapAngle = v * (1.26 - frac * 0.34);
        const arcLat = Math.sin(wrapAngle) * halfW * 1.04;
        const arcIn = (1 - Math.cos(wrapAngle)) * halfW * (0.64 - u * 0.18);

        const rFinal = rOff - arcIn;
        const wx = origin[0] + radX * rFinal + latX * arcLat + basis.ux * hOff;
        const wy = origin[1] + radY * rFinal + latY * arcLat + basis.uy * hOff;
        const wz = origin[2] + radZ * rFinal + latZ * arcLat + basis.uz * hOff;

        // Outward curving rose petal normal
        const cW = Math.cos(wrapAngle);
        const sW = Math.sin(wrapAngle);
        const nx = (radX * cW + latX * sW) * Math.cos(pitch * 0.65) + basis.ux * Math.sin(pitch * 0.75);
        const ny = (radY * cW + latY * sW) * Math.cos(pitch * 0.65) + basis.uy * Math.sin(pitch * 0.75);
        const nz = (radZ * cW + latZ * sW) * Math.cos(pitch * 0.65) + basis.uz * Math.sin(pitch * 0.75);

        const proj = projectPoint(wx, wy, wz, cam);
        if (!proj) continue;

        // Deeper velvet core AO + crisp rolled outer rim highlight
        const ao = 0.28 + 0.72 * clamp(u * 0.74 + frac * 0.42, 0, 1);
        const shade = clamp(computeShade(nx, ny, nz, cam, true) * ao, 0.05, 1.0);
        const rimEdge = Math.max(absV * 0.75, u > 0.80 ? (u - 0.80) / 0.20 : 0);
        const rgb = samplePetalColor(floral, clamp(u * 0.82 + frac * 0.18, 0, 1), shade, rimEdge);

        const mat = u < 0.2 && frac < 0.45 ? MAT_THROAT : MAT_PETAL;
        const shimmer = Math.sin(u * 12 + v * 5 + i) * 0.4;
        const code = selectAsciiCode(mat, shade, rimEdge, u, 0, shimmer, 0, renderOpts);
        setDepthGridVertex(engine, iu, iv, proj, rgb, code, cam);
      }
    }
    engine.flushGrid(false);
  }

  drawCalyx(engine, cam, [origin[0] - basis.ux * 0.12 * scale, origin[1] - basis.uy * 0.12 * scale, origin[2] - basis.uz * 0.12 * scale], basis, scale * 1.05, foliage, renderOpts, 5);

  const centerProj = projectPoint(
    origin[0] + basis.ux * 0.36 * scale,
    origin[1] + basis.uy * 0.36 * scale,
    origin[2] + basis.uz * 0.36 * scale,
    cam
  );
  if (centerProj) {
    engine.addGlowLight(
      centerProj.px,
      centerProj.py,
      floral.glow[0],
      floral.glow[1],
      floral.glow[2],
      cam.minDim * 0.34 * scale * glowScale,
      (0.5 + 0.45 * easedBloom) * glowScale
    );
  }
}

/**
 * 3. TULIP HEAD: Sculpted goblet cup with two overlapping broad cupped whorls.
 */
export function drawTulipHead(engine, cam, state, headOpts) {
  const {
    origin,
    basis,
    scale = 1.0,
    bloom = 0.72,
    floral,
    foliage,
    sampleScale = 1.0,
    loopT = 0,
    petalCountOverride = null,
    glowScale = 1.0,
  } = headOpts;

  const renderOpts = {
    rampMode: state.rampMode,
    customRamp: state.customRamp,
    contrast: state.contrast,
    invert: state.invert,
  };

  const totalPetals = Math.max(4, petalCountOverride ?? state.petalCount);
  const perWhorl = Math.max(3, Math.ceil(totalPetals / 2));
  const ratio = state.petalRatio || 1.0;
  const easedBloom = bloom * bloom * (3 - 2 * bloom);

  const uSteps = Math.max(14, Math.round(24 * sampleScale));
  const vSteps = Math.max(8, Math.round(14 * sampleScale));

  for (let w = 0; w < 2; w++) {
    const isOuter = w === 0;
    const phase = isOuter ? 0 : Math.PI / perWhorl;
    const petalLen = (1.38 - w * 0.05) * scale;
    const maxHalfW = (0.48 - w * 0.025) * ratio * scale;

    for (let p = 0; p < perWhorl; p++) {
      const ang = (p / perWhorl) * TWO_PI + phase;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);

      const radX = basis.rx * ca + basis.fx * sa;
      const radY = basis.ry * ca + basis.fy * sa;
      const radZ = basis.rz * ca + basis.fz * sa;
      const latX = -basis.rx * sa + basis.fx * ca;
      const latY = -basis.ry * sa + basis.fy * ca;
      const latZ = -basis.rz * sa + basis.fz * ca;

      const flutter = Math.sin(loopT * TWO_PI + p * 1.6 + w) * 0.025 * state.windStrength;

      engine.beginGrid(uSteps + 1, vSteps + 1);
      for (let iu = 0; iu <= uSteps; iu++) {
        const u = iu / uSteps;
        // Broad spoon-shaped tulip petal
        const wEnv = Math.sin(Math.pow(u, 0.66) * Math.PI);
        const halfW = maxHalfW * Math.pow(Math.max(0, wEnv), 0.66);

        // Classic cupped egg/goblet chalice: smooth ovoid swell tapering gently without S-bend pinch
        const belly = Math.sin(Math.pow(u, 0.80) * Math.PI * 0.88) * (0.35 + easedBloom * 0.12) * scale;
        const tipFlare = Math.pow(u, 1.65) * (-0.04 + easedBloom * (isOuter ? 0.40 : 0.32) + flutter) * scale;
        const rCenter = (isOuter ? 0.08 : 0.04) * scale + belly + tipFlare;
        const hCenter = Math.sin(u * Math.PI * 0.54) * petalLen * (1.06 - easedBloom * 0.10);

        for (let iv = 0; iv <= vSteps; iv++) {
          const v = (iv / vSteps) * 2 - 1;
          const absV = Math.abs(v);
          // Smooth lateral spoon concavity curving gently around the goblet chalice
          const wrapAngle = v * (0.68 - easedBloom * 0.08);
          const arcLat = Math.sin(wrapAngle) * halfW * 1.12;
          const arcIn = (1 - Math.cos(wrapAngle)) * halfW * 0.58;

          const rFinal = Math.max(0.02, rCenter - arcIn);
          const wx = origin[0] + radX * rFinal + latX * arcLat + basis.ux * hCenter;
          const wy = origin[1] + radY * rFinal + latY * arcLat + basis.uy * hCenter;
          const wz = origin[2] + radZ * rFinal + latZ * arcLat + basis.uz * hCenter;

          const cW = Math.cos(wrapAngle);
          const sW = Math.sin(wrapAngle);
          const upTilt = (u - 0.55) * (0.55 + easedBloom * 0.5);
          const nx = radX * cW + latX * sW + basis.ux * upTilt;
          const ny = radY * cW + latY * sW + basis.uy * upTilt;
          const nz = radZ * cW + latZ * sW + basis.uz * upTilt;

          const proj = projectPoint(wx, wy, wz, cam);
          if (!proj) continue;

          const shade = computeShade(nx, ny, nz, cam, true);
          const vein = absV < 0.10 ? 1 - absV / 0.10 : 0;
          const rgb = samplePetalColor(floral, u, shade, absV);

          const mat = u < 0.16 ? MAT_THROAT : MAT_PETAL;
          const code = selectAsciiCode(mat, shade, absV, u, vein, Math.sin(u * 11 + p) * 0.35, 0, renderOpts);
          setDepthGridVertex(engine, iu, iv, proj, rgb, code, cam);
        }
      }
      engine.flushGrid(false);
    }
  }

  // Stamens peek out when looking into an open tulip cup
  if (easedBloom > 0.25) {
    drawStamens(
      engine,
      cam,
      [origin[0] + basis.ux * 0.24 * scale, origin[1] + basis.uy * 0.24 * scale, origin[2] + basis.uz * 0.24 * scale],
      basis,
      scale * 0.90,
      easedBloom * 0.72,
      6,
      floral,
      foliage,
      renderOpts,
      0.95,
      0.52
    );
  }

  const centerProj = projectPoint(
    origin[0] + basis.ux * 0.55 * scale,
    origin[1] + basis.uy * 0.55 * scale,
    origin[2] + basis.uz * 0.55 * scale,
    cam
  );
  if (centerProj) {
    engine.addGlowLight(
      centerProj.px,
      centerProj.py,
      floral.glow[0],
      floral.glow[1],
      floral.glow[2],
      cam.minDim * 0.32 * scale * glowScale,
      (0.38 + 0.52 * easedBloom) * glowScale
    );
  }
}

/**
 * 4. DAISY HEAD: Golden Fibonacci-textured dome center + crisp radiating petal ring(s).
 */
export function drawDaisyHead(engine, cam, state, headOpts) {
  const {
    origin,
    basis,
    scale = 1.0,
    bloom = 0.92,
    floral,
    foliage,
    sampleScale = 1.0,
    loopT = 0,
    petalCountOverride = null,
    layersOverride = null,
    glowScale = 1.0,
  } = headOpts;

  const renderOpts = {
    rampMode: state.rampMode,
    customRamp: state.customRamp,
    contrast: state.contrast,
    invert: state.invert,
  };

  const easedBloom = bloom * bloom * (3 - 2 * bloom);
  const discRad = 0.44 * scale;
  const discH = 0.22 * scale;

  // Golden textured disc dome (watertight concentric quad mesh)
  const rSteps = Math.max(6, Math.round(9 * sampleScale));
  const aSteps = Math.max(16, Math.round(24 * sampleScale));
  engine.beginGrid(rSteps + 1, aSteps);
  for (let ir = 0; ir <= rSteps; ir++) {
    const rFrac = ir / rSteps;
    const rad = rFrac * discRad;
    const h = Math.cos(rFrac * Math.PI * 0.5) * discH;

    for (let j = 0; j < aSteps; j++) {
      const ang = (j / aSteps) * TWO_PI;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const radX = basis.rx * ca + basis.fx * sa;
      const radY = basis.ry * ca + basis.fy * sa;
      const radZ = basis.rz * ca + basis.fz * sa;

      const wx = origin[0] + radX * rad + basis.ux * h;
      const wy = origin[1] + radY * rad + basis.uy * h;
      const wz = origin[2] + radZ * rad + basis.uz * h;

      const nx = radX * rFrac * 0.72 + basis.ux * (1 - rFrac * 0.4);
      const ny = radY * rFrac * 0.72 + basis.uy * (1 - rFrac * 0.4);
      const nz = radZ * rFrac * 0.72 + basis.uz * (1 - rFrac * 0.4);

      const proj = projectPoint(wx, wy, wz, cam);
      if (!proj) continue;

      const spiralTex = 0.5 + 0.5 * Math.sin(rFrac * 18 + ang * 5);
      const shade = clamp(computeShade(nx, ny, nz, cam, false) * (0.76 + 0.24 * spiralTex), 0.1, 1.0);
      const rgb = mixRgb(floral.pistilShadow, floral.pistil, shade);
      const code = selectAsciiCode(MAT_ANTHER, shade, 0, rFrac, 0, spiralTex - 0.5, 0, renderOpts);
      setDepthGridVertex(engine, ir, j, proj, rgb, code, cam);
    }
  }
  engine.flushGrid(true);

  // Radiating slender daisy petals (1 or 2 staggered rings)
  const rings = Math.max(1, Math.min(2, layersOverride ?? state.layers));
  const petalCount = Math.max(6, petalCountOverride ?? state.petalCount);
  const ratio = state.petalRatio || 1.0;

  const uSteps = Math.max(12, Math.round(18 * sampleScale));
  const vSteps = Math.max(6, Math.round(9 * sampleScale));

  for (let rg = 0; rg < rings; rg++) {
    const phase = rg * (Math.PI / petalCount);
    const petalLen = (1.28 - rg * 0.14) * scale;
    const maxHalfW = 0.20 * ratio * scale;
    const ringBloom = clamp((easedBloom - rg * 0.08) / (1 - rg * 0.08 + 0.001), 0, 1);

    for (let p = 0; p < petalCount; p++) {
      const ang = (p / petalCount) * TWO_PI + phase;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);

      const radX = basis.rx * ca + basis.fx * sa;
      const radY = basis.ry * ca + basis.fy * sa;
      const radZ = basis.rz * ca + basis.fz * sa;
      const latX = -basis.rx * sa + basis.fx * ca;
      const latY = -basis.ry * sa + basis.fy * ca;
      const latZ = -basis.rz * sa + basis.fz * ca;

      const flutter = Math.sin(loopT * TWO_PI + p * 1.4 + rg) * 0.05 * state.windStrength;
      // From folded vertical cone (0.28) to crisp open horizontal plane with gentle droop (1.58)
      const openAngle = 0.25 + ringBloom * (1.30 - rg * 0.12) + flutter;

      engine.beginGrid(uSteps + 1, vSteps + 1);
      for (let iu = 0; iu <= uSteps; iu++) {
        const u = iu / uSteps;
        // Rounded tongue-shaped daisy petal tip (no sharp/pointy ends)
        const baseRamp = Math.pow(Math.min(1, u / 0.22), 0.55);
        const tipRound = u > 0.76 ? Math.sqrt(Math.max(0.04, 1 - Math.pow((u - 0.76) / 0.24, 2.0))) : 1.0;
        const halfW = maxHalfW * (0.45 + 0.55 * baseRamp) * tipRound;

        const droop = ringBloom * 0.24 * u * u;
        const pitch = openAngle + droop;
        const rCenter = discRad * 0.86 + u * petalLen * Math.sin(pitch);
        const hCenter = 0.04 * scale + u * petalLen * Math.cos(pitch) - rg * 0.04 * scale;

        const upPerpX = basis.ux * Math.sin(pitch) - radX * Math.cos(pitch);
        const upPerpY = basis.uy * Math.sin(pitch) - radY * Math.cos(pitch);
        const upPerpZ = basis.uz * Math.sin(pitch) - radZ * Math.cos(pitch);

        for (let iv = 0; iv <= vSteps; iv++) {
          const v = (iv / vSteps) * 2 - 1;
          const absV = Math.abs(v);
          const cupOff = (absV * absV - 0.3) * halfW * 0.16;

          const wx = origin[0] + radX * rCenter + basis.ux * hCenter + latX * (v * halfW) + upPerpX * cupOff;
          const wy = origin[1] + radY * rCenter + basis.uy * hCenter + latY * (v * halfW) + upPerpY * cupOff;
          const wz = origin[2] + radZ * rCenter + basis.uz * hCenter + latZ * (v * halfW) + upPerpZ * cupOff;

          const proj = projectPoint(wx, wy, wz, cam);
          if (!proj) continue;

          const shade = computeShade(upPerpX + latX * (-v * 0.2), upPerpY + latY * (-v * 0.2), upPerpZ + latZ * (-v * 0.2), cam, true);
          const rgb = samplePetalColor(floral, clamp(0.18 + u * 0.82, 0, 1), shade, absV);
          const code = selectAsciiCode(MAT_PETAL, shade, absV, u, absV < 0.18 ? 0.5 : 0, 0, 0, renderOpts);
          setDepthGridVertex(engine, iu, iv, proj, rgb, code, cam);
        }
      }
      engine.flushGrid(false);
    }
  }

  drawCalyx(engine, cam, [origin[0] - basis.ux * 0.06 * scale, origin[1] - basis.uy * 0.06 * scale, origin[2] - basis.uz * 0.06 * scale], basis, scale * 0.9, foliage, renderOpts, 6);

  const centerProj = projectPoint(
    origin[0] + basis.ux * 0.16 * scale,
    origin[1] + basis.uy * 0.16 * scale,
    origin[2] + basis.uz * 0.16 * scale,
    cam
  );
  if (centerProj) {
    engine.addGlowLight(
      centerProj.px,
      centerProj.py,
      floral.pistil[0],
      floral.pistil[1],
      floral.pistil[2],
      cam.minDim * 0.30 * scale * glowScale,
      (0.5 + 0.4 * easedBloom) * glowScale
    );
  }
}

/**
 * 5. SUNFLOWER HEAD: Large textured Fibonacci seed dome + 2 dense golden radiating petal crowns.
 */
export function drawSunflowerHead(engine, cam, state, headOpts) {
  const {
    origin,
    basis,
    scale = 1.0,
    bloom = 0.92,
    floral,
    foliage,
    sampleScale = 1.0,
    loopT = 0,
    petalCountOverride = null,
    layersOverride = null,
    glowScale = 1.0,
  } = headOpts;

  const renderOpts = {
    rampMode: state.rampMode,
    customRamp: state.customRamp,
    contrast: state.contrast,
    invert: state.invert,
  };

  const easedBloom = bloom * bloom * (3 - 2 * bloom);
  const discRad = 0.56 * scale;
  const discH = 0.24 * scale;

  // Deep espresso/chocolate Fibonacci seed disc with golden pollen halo (watertight mesh)
  const rSteps = Math.max(6, Math.round(10 * sampleScale));
  const aSteps = Math.max(18, Math.round(28 * sampleScale));
  engine.beginGrid(rSteps + 1, aSteps);
  for (let ir = 0; ir <= rSteps; ir++) {
    const rFrac = ir / rSteps;
    const rad = rFrac * discRad;
    const h = Math.cos(rFrac * Math.PI * 0.5) * discH;

    for (let j = 0; j < aSteps; j++) {
      const ang = (j / aSteps) * TWO_PI;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const radX = basis.rx * ca + basis.fx * sa;
      const radY = basis.ry * ca + basis.fy * sa;
      const radZ = basis.rz * ca + basis.fz * sa;

      const wx = origin[0] + radX * rad + basis.ux * h;
      const wy = origin[1] + radY * rad + basis.uy * h;
      const wz = origin[2] + radZ * rad + basis.uz * h;

      const nx = radX * rFrac * 0.72 + basis.ux * (1 - rFrac * 0.35);
      const ny = radY * rFrac * 0.72 + basis.uy * (1 - rFrac * 0.35);
      const nz = radZ * rFrac * 0.72 + basis.uz * (1 - rFrac * 0.35);

      const proj = projectPoint(wx, wy, wz, cam);
      if (!proj) continue;

      const seedPattern = 0.5 + 0.5 * Math.sin(rFrac * 24 + ang * 8) * Math.cos(rFrac * 16 - ang * 5);
      const shade = clamp(computeShade(nx, ny, nz, cam, false) * (0.68 + 0.32 * seedPattern), 0.1, 1.0);
      let rgb = mixRgb(floral.pistilShadow, floral.pistil, shade);
      // Warm golden pollen ring right along outer edge of seed disc
      if (rFrac > 0.74) {
        const rimT = (rFrac - 0.74) / 0.26;
        rgb = mixRgb(rgb, floral.mid, rimT * 0.65);
      }
      const code = selectAsciiCode(MAT_ANTHER, shade, 0, rFrac, 0, seedPattern - 0.5, 0, renderOpts);
      setDepthGridVertex(engine, ir, j, proj, rgb, code, cam);
    }
  }
  engine.flushGrid(true);

  // Two staggered rings of dense pointed golden sunflower petals with natural dappled inner shading & crisp overlap
  const rings = Math.max(1, Math.min(3, layersOverride ?? state.layers));
  const petalCount = Math.max(10, petalCountOverride ?? state.petalCount);
  const ratio = state.petalRatio || 1.0;

  const uSteps = Math.max(10, Math.round(15 * sampleScale));
  const vSteps = Math.max(6, Math.round(8 * sampleScale));

  for (let rg = 0; rg < rings; rg++) {
    const phase = rg * (Math.PI / petalCount);
    const basePetalLen = (1.12 - rg * 0.14) * scale;
    const maxHalfW = 0.185 * ratio * scale;
    const ringBloom = clamp((easedBloom - rg * 0.08) / (1 - rg * 0.08 + 0.001), 0, 1);

    for (let p = 0; p < petalCount; p++) {
      // Deterministic per-petal variation so inner shading feels naturally organic, not concentric rings
      const h1 = Math.sin(p * 12.9898 + rg * 78.233) * 43758.5453;
      const r1 = h1 - Math.floor(h1);
      const h2 = Math.sin(p * 39.3467 + rg * 19.135) * 23421.6312;
      const r2 = h2 - Math.floor(h2);
      const h3 = Math.sin(p * 73.156 + rg * 51.713) * 19283.4127;
      const r3 = h3 - Math.floor(h3);

      const ang = (p / petalCount) * TWO_PI + phase + (r1 - 0.5) * 0.045;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);

      const petalLen = basePetalLen * (0.94 + r2 * 0.14);
      const ringDark = (rg === 0 ? 1.0 : 0.80) * (0.90 + r3 * 0.20);
      const petalDarkReach = 0.34 + r1 * 0.34;
      const petalToneBias = (r2 - 0.5) * 0.24;

      const radX = basis.rx * ca + basis.fx * sa;
      const radY = basis.ry * ca + basis.fy * sa;
      const radZ = basis.rz * ca + basis.fz * sa;
      const latX = -basis.rx * sa + basis.fx * ca;
      const latY = -basis.ry * sa + basis.fy * ca;
      const latZ = -basis.rz * sa + basis.fz * ca;

      const flutter = Math.sin(loopT * TWO_PI + p * 1.1 + rg * 2.0) * 0.04 * state.windStrength;
      const openAngle = 0.28 + ringBloom * (1.24 - rg * 0.14) + flutter;
      const ringZOff = rg === 0 ? -0.04 * scale : 0.06 * scale;
      const altLift = ((p % 2) * 2 - 1) * 0.032 * scale;

      engine.beginGrid(uSteps + 1, vSteps + 1);
      for (let iu = 0; iu <= uSteps; iu++) {
        const u = iu / uSteps;
        // Pointed lanceolate sunflower ray petal
        const wEnv = Math.sin(Math.pow(u, 0.78) * Math.PI);
        const halfW = maxHalfW * Math.pow(Math.max(0, wEnv), 0.72);

        const arch = ringBloom * 0.22 * u * u;
        const pitch = openAngle + arch;
        const rCenter = discRad * 0.88 + u * petalLen * Math.sin(pitch);
        const hCenter = 0.02 * scale + ringZOff + altLift * u + u * petalLen * Math.cos(pitch);

        const upPerpX = basis.ux * Math.sin(pitch) - radX * Math.cos(pitch);
        const upPerpY = basis.uy * Math.sin(pitch) - radY * Math.cos(pitch);
        const upPerpZ = basis.uz * Math.sin(pitch) - radZ * Math.cos(pitch);

        for (let iv = 0; iv <= vSteps; iv++) {
          const v = (iv / vSteps) * 2 - 1;
          const absV = Math.abs(v);
          const ridge = (0.25 - absV * absV) * halfW * 0.28;

          const wx = origin[0] + radX * rCenter + basis.ux * hCenter + latX * (v * halfW) + upPerpX * ridge;
          const wy = origin[1] + radY * rCenter + basis.uy * hCenter + latY * (v * halfW) + upPerpY * ridge;
          const wz = origin[2] + radZ * rCenter + basis.uz * hCenter + latZ * (v * halfW) + upPerpZ * ridge;

          const proj = projectPoint(wx, wy, wz, cam);
          if (!proj) continue;

          // Multi-frequency deterministic surface noise breaking up the inner amber collar organically
          const surfNoise =
            Math.sin(u * 13.7 + v * 5.3 + p * 2.4 + rg * 1.9) * 0.55 +
            Math.cos(u * 29.1 - v * 9.7 + p * 5.1) * 0.30 +
            Math.sin(u * 47.0 + p * 8.7 + rg * 3.3) * 0.15;
          const uNoisy = clamp(u + surfNoise * 0.16 * (1 - u * 0.55) + (r1 - 0.5) * 0.10, 0.0, 1.0);

          const baseAO = clamp(
            0.46 + 0.54 * Math.pow(uNoisy, 0.52 + petalDarkReach * 0.45) + surfNoise * 0.09,
            0.34,
            1.08
          );
          const overlapEdgeShadow = 1.0 - Math.pow(absV, 2.2) * 0.38;
          const rawShade = computeShade(upPerpX + latX * (v * 0.34), upPerpY + latY * (v * 0.34), upPerpZ + latZ * (v * 0.34), cam, true);
          const shade = clamp(rawShade * ringDark * baseAO * overlapEdgeShadow, 0.05, 1.0);
          const colorU = clamp(
            uNoisy * 0.90 - (1 - uNoisy) * (0.20 + (rg > 0 ? 0.10 : 0)) + petalToneBias * (1 - u * 0.4) + surfNoise * 0.10,
            0.02,
            1.0
          );
          const rgb = samplePetalColor(floral, colorU, shade, absV * 0.65);
          const vein = absV < 0.15 ? 1 - absV / 0.15 : 0;
          const code = selectAsciiCode(MAT_PETAL, shade, absV, u, vein, surfNoise * 0.35, 0, renderOpts);
          setDepthGridVertex(engine, iu, iv, proj, rgb, code, cam);
        }
      }
      engine.flushGrid(false);
    }
  }

  drawCalyx(engine, cam, [origin[0] - basis.ux * 0.08 * scale, origin[1] - basis.uy * 0.08 * scale, origin[2] - basis.uz * 0.08 * scale], basis, scale * 1.15, foliage, renderOpts, 7);

  const centerProj = projectPoint(
    origin[0] + basis.ux * 0.20 * scale,
    origin[1] + basis.uy * 0.20 * scale,
    origin[2] + basis.uz * 0.20 * scale,
    cam
  );
  if (centerProj) {
    engine.addGlowLight(
      centerProj.px,
      centerProj.py,
      floral.glow[0],
      floral.glow[1],
      floral.glow[2],
      cam.minDim * 0.34 * scale * glowScale,
      (0.45 + 0.45 * easedBloom) * glowScale
    );
  }
}

/**
 * 6. SAKURA (CHERRY BLOSSOM) HEAD: 5 notched heart-cleft petals, crimson star eye & delicate stamens.
 */
export function drawSakuraHead(engine, cam, state, headOpts) {
  const {
    origin,
    basis,
    scale = 1.0,
    bloom = 0.88,
    floral,
    foliage,
    sampleScale = 1.0,
    loopT = 0,
    petalCountOverride = null,
    glowScale = 1.0,
  } = headOpts;

  const renderOpts = {
    rampMode: state.rampMode,
    customRamp: state.customRamp,
    contrast: state.contrast,
    invert: state.invert,
  };

  const easedBloom = bloom * bloom * (3 - 2 * bloom);
  const petalCount = Math.max(4, Math.min(10, petalCountOverride ?? state.petalCount));
  const ratio = state.petalRatio || 1.0;
  const isMono = state.colorMode === 'mono' || state.palette === 'mono';

  const petalLen = 1.38 * scale;
  const halfSectorSin = Math.sin(Math.PI / petalCount);
  const halfSectorTan = Math.min(1.2, Math.tan(Math.PI / petalCount));
  const sectorGain = ratio > 1 ? 1 + (ratio - 1) * 0.25 : 1.0;
  const uSteps = Math.max(12, Math.round(22 * sampleScale));
  const vSteps = Math.max(10, Math.round(16 * sampleScale));

  // 1. Plump, softly rounded Sakura obovate petals constrained within their radial sector (no phantom overlaps)
  for (let p = 0; p < petalCount; p++) {
    const ang = (p / petalCount) * TWO_PI + 0.15;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);

    const radX = basis.rx * ca + basis.fx * sa;
    const radY = basis.ry * ca + basis.fy * sa;
    const radZ = basis.rz * ca + basis.fz * sa;
    const latX = -basis.rx * sa + basis.fx * ca;
    const latY = -basis.ry * sa + basis.fy * ca;
    const latZ = -basis.rz * sa + basis.fz * ca;

    const flutter = Math.sin(loopT * TWO_PI + p * 1.9) * 0.04 * state.windStrength;
    const openAngle = 0.24 + easedBloom * 1.08 + flutter;

    engine.beginGrid(uSteps + 1, vSteps + 1);
    for (let iv = 0; iv <= vSteps; iv++) {
      const v = (iv / vSteps) * 2 - 1;
      const absV = Math.abs(v);
      // Soft delicate center dimple (never pointy or sharply cleft)
      const cleftFactor = 1 - 0.062 * Math.exp(-absV * absV * 16);

      for (let iu = 0; iu <= uSteps; iu++) {
        const uRaw = iu / uSteps;
        const u = uRaw * cleftFactor;
        const cupBend = easedBloom * 0.14 * u * u;
        const pitch = openAngle + cupBend;
        const rCenter = 0.08 * scale + u * petalLen * Math.sin(pitch);
        const hCenter = 0.05 * scale + u * petalLen * Math.cos(pitch);

        // Full, plump cherry-blossom lobe filling ~96% of its angular sector without crossing into neighbors
        const maxFullHW = 0.72 * ratio * scale;
        const baseW = Math.pow(Math.min(1, uRaw / 0.42), 0.62);
        const tipRound = uRaw > 0.62 ? Math.sqrt(Math.max(0.05, 1 - Math.pow((uRaw - 0.62) / 0.38, 2.0))) : 1.0;
        const desiredHW = maxFullHW * (0.18 + 0.82 * baseW) * tipRound;
        const sectorCap = Math.max(0.045 * scale, rCenter * halfSectorTan * 0.96 * sectorGain);
        const smK = 0.06 * scale;
        const hDiff = Math.max(smK - Math.abs(desiredHW - sectorCap), 0) / smK;
        const halfW = Math.min(desiredHW, sectorCap) - hDiff * hDiff * smK * 0.25;

        const upPerpX = basis.ux * Math.sin(pitch) - radX * Math.cos(pitch);
        const upPerpY = basis.uy * Math.sin(pitch) - radY * Math.cos(pitch);
        const upPerpZ = basis.uz * Math.sin(pitch) - radZ * Math.cos(pitch);

        const cupDepth = (absV * absV - 0.18) * halfW * 0.22;
        const wx = origin[0] + radX * rCenter + basis.ux * hCenter + latX * (v * halfW) + upPerpX * cupDepth;
        const wy = origin[1] + radY * rCenter + basis.uy * hCenter + latY * (v * halfW) + upPerpY * cupDepth;
        const wz = origin[2] + radZ * rCenter + basis.uz * hCenter + latZ * (v * halfW) + upPerpZ * cupDepth;

        const proj = projectPoint(wx, wy, wz, cam);
        if (!proj) continue;

        const shade = computeShade(upPerpX - latX * v * 0.35, upPerpY - latY * v * 0.35, upPerpZ - latZ * v * 0.35, cam, true);
        const rimEdge = Math.max(absV * 0.75, uRaw > 0.84 ? (uRaw - 0.84) / 0.16 : 0);
        const rgb = samplePetalColor(floral, clamp(0.18 + uRaw * 0.82, 0, 1), shade, rimEdge);

        const code = selectAsciiCode(MAT_PETAL, shade, rimEdge, uRaw, absV < 0.12 ? 0.45 : 0, Math.sin(uRaw * 12 + p) * 0.3, 0, renderOpts);
        setDepthGridVertex(engine, iu, iv, proj, rgb, code, cam);
      }
    }
    engine.flushGrid(false);
  }

  // 2. Delicate, darker, NON-BIFORKED 5-point crimson star eye at the blossom core
  const innerLen = 0.44 * scale;
  const innerMaxHW = 0.115 * ratio * scale;
  const innerTone = isMono ? floral.throat : mixRgb(floral.throat, [140, 12, 42], 0.55);
  const iuSteps = 7;
  const ivSteps = 7;
  for (let p = 0; p < petalCount; p++) {
    const ang = (p / petalCount) * TWO_PI + 0.15;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);

    const radX = basis.rx * ca + basis.fx * sa;
    const radY = basis.ry * ca + basis.fy * sa;
    const radZ = basis.rz * ca + basis.fz * sa;
    const latX = -basis.rx * sa + basis.fx * ca;
    const latY = -basis.ry * sa + basis.fy * ca;
    const latZ = -basis.rz * sa + basis.fz * ca;
    const openAngle = 0.20 + easedBloom * 1.04;

    engine.beginGrid(iuSteps + 1, ivSteps + 1);
    for (let iv = 0; iv <= ivSteps; iv++) {
      const v = (iv / ivSteps) * 2 - 1;
      const absV = Math.abs(v);
      for (let iu = 0; iu <= iuSteps; iu++) {
        const u = iu / iuSteps;
        const pitch = openAngle + easedBloom * 0.10 * u * u;
        const rCenter = 0.04 * scale + u * innerLen * Math.sin(pitch);
        const hCenter = 0.08 * scale + u * innerLen * Math.cos(pitch);

        // Sleek sector-bounded pointed-oval star ray with ZERO apical fork/cleft
        const innerSectorCap = Math.max(0.025 * scale, rCenter * halfSectorSin * 0.72 * sectorGain);
        const baseRamp = Math.pow(Math.min(1, u / 0.25), 0.55);
        const tipRound = u > 0.65 ? Math.sqrt(Math.max(0.05, 1 - Math.pow((u - 0.65) / 0.35, 2.0))) : 1.0;
        const halfW = Math.min(innerMaxHW, innerSectorCap) * (0.24 + 0.76 * baseRamp) * tipRound;

        const upPerpX = basis.ux * Math.sin(pitch) - radX * Math.cos(pitch);
        const upPerpY = basis.uy * Math.sin(pitch) - radY * Math.cos(pitch);
        const upPerpZ = basis.uz * Math.sin(pitch) - radZ * Math.cos(pitch);

        const wx = origin[0] + radX * rCenter + basis.ux * hCenter + latX * (v * halfW);
        const wy = origin[1] + radY * rCenter + basis.uy * hCenter + latY * (v * halfW);
        const wz = origin[2] + radZ * rCenter + basis.uz * hCenter + latZ * (v * halfW);

        const proj = projectPoint(wx, wy, wz, cam);
        if (!proj) continue;

        const shade = clamp(computeShade(upPerpX, upPerpY, upPerpZ, cam, true) * 0.76, 0.08, 0.85);
        const rgb = mixRgb(innerTone, floral.shadow, clamp(u * 0.65, 0, 0.65));
        const code = selectAsciiCode(MAT_THROAT, shade, absV * 0.5, u, 0, 0, 0, renderOpts);
        setDepthGridVertex(engine, iu, iv, proj, rgb, code, cam, -0.01);
      }
    }
    engine.flushGrid(false);
  }

  drawCalyx(engine, cam, [origin[0] - basis.ux * 0.08 * scale, origin[1] - basis.uy * 0.08 * scale, origin[2] - basis.uz * 0.08 * scale], basis, scale * 0.85, foliage, renderOpts, 5);
  drawStamens(engine, cam, origin, basis, scale * 0.78, easedBloom, 10, floral, foliage, renderOpts, 0.72, 1.05);

  const centerProj = projectPoint(
    origin[0] + basis.ux * 0.18 * scale,
    origin[1] + basis.uy * 0.18 * scale,
    origin[2] + basis.uz * 0.18 * scale,
    cam
  );
  if (centerProj) {
    engine.addGlowLight(
      centerProj.px,
      centerProj.py,
      floral.glow[0],
      floral.glow[1],
      floral.glow[2],
      cam.minDim * 0.32 * scale * glowScale,
      (0.45 + 0.45 * easedBloom) * glowScale
    );
  }
}

/**
 * 7. ORCHID HEAD: Realistic 3D Orchid supporting 4 distinct botanical varieties:
 *    - 'phalaenopsis' (Moth Orchid: sweeping butterfly wings, 3-lobed speckled lip + twin curled cirrhi)
 *    - 'cattleya'     (Corsage Orchid: deeply ruffled petals + giant flared 3D tubular trumpet labellum)
 *    - 'paphiopedilum'(Lady's Slipper: inflated 3D hollow slipper pouch + striped hood sepal + ribbon petals)
 *    - 'dendrobium'   (Starry Spray: slender pointed 5-star sepals/petals + striped throat funnel)
 */
export function drawOrchidHead(engine, cam, state, headOpts) {
  const {
    origin,
    basis,
    scale = 1.0,
    bloom = 0.9,
    floral,
    foliage,
    sampleScale = 1.0,
    loopT = 0,
    glowScale = 1.0,
    variantOverride = null,
  } = headOpts;

  const variant = variantOverride || state.orchidVariant || 'phalaenopsis';
  const renderOpts = {
    rampMode: state.rampMode,
    customRamp: state.customRamp,
    contrast: state.contrast,
    invert: state.invert,
  };

  const easedBloom = bloom * bloom * (3 - 2 * bloom);
  const ratio = state.petalRatio || 1.0;

  // Forward-gazing portrait plane aligned to basis.fx + slight upward tilt
  const faceX = basis.fx * 0.88 + basis.ux * 0.47;
  const faceY = basis.fy * 0.88 + basis.uy * 0.47;
  const faceZ = basis.fz * 0.88 + basis.uz * 0.47;
  const rx = basis.rx;
  const ry = basis.ry;
  const rz = basis.rz;
  let tx = faceY * rz - faceZ * ry;
  let ty = faceZ * rx - faceX * rz;
  let tz = faceX * ry - faceY * rx;
  const tLen = Math.hypot(tx, ty, tz) || 1;
  tx /= tLen;
  ty /= tLen;
  tz /= tLen;

  // Versatile sculpted orchid tepal / petal / ruffled lobe builder
  const drawOrchidSegment = (cfg) => {
    const {
      angle2D,
      len,
      halfWMax,
      backTilt = 0.16,
      cupAmt = 0.24,
      wPow = 0.62,
      wExp = 0.66,
      ruffleAmp = 0.0,
      ruffleFreq = 16,
      twistAmp = 0.0,
      isLip = false,
      striped = false,
      spotted = false,
      forwardBase = 0.0,
      forwardLift = 0.0,
      zBias = 0,
    } = cfg;

    const ca = Math.cos(angle2D);
    const sa = Math.sin(angle2D);
    const dirX = rx * ca + tx * sa;
    const dirY = ry * ca + ty * sa;
    const dirZ = rz * ca + tz * sa;
    const latX = -rx * sa + tx * ca;
    const latY = -ry * sa + ty * ca;
    const latZ = -rz * sa + tz * ca;

    const uSteps = Math.max(12, Math.round(20 * sampleScale));
    const vSteps = Math.max(8, Math.round(13 * sampleScale));
    const flutter = Math.sin(loopT * TWO_PI + angle2D * 2.1) * 0.025 * state.windStrength;
    const openFrac = clamp(0.16 + easedBloom * 0.84, 0.14, 1.0);

    engine.beginGrid(uSteps + 1, vSteps + 1);
    for (let iu = 0; iu <= uSteps; iu++) {
      const u = iu / uSteps;
      const wEnv = Math.sin(Math.pow(u, wPow) * Math.PI);
      const halfW = halfWMax * Math.pow(Math.max(0, wEnv), wExp);

      const radial = u * len * openFrac;
      const fwdCurve =
        forwardBase +
        (1 - openFrac) * u * len * 0.82 +
        forwardLift * u -
        backTilt * u * u * len +
        flutter * u;

      const tw = twistAmp * u;
      const cTw = Math.cos(tw);
      const sTw = Math.sin(tw);

      for (let iv = 0; iv <= vSteps; iv++) {
        const v = (iv / vSteps) * 2 - 1;
        const absV = Math.abs(v);
        const cup = (absV * absV - 0.24) * cupAmt * halfW;
        const ruffle = ruffleAmp > 0 ? Math.sin(u * ruffleFreq + v * 4) * absV * absV * u * ruffleAmp * scale : 0;

        const locLat = v * halfW;
        const locFwd = cup + ruffle;
        const rotLat = locLat * cTw - locFwd * sTw;
        const rotFwd = locLat * sTw + locFwd * cTw;

        const wx = origin[0] + dirX * radial + latX * rotLat + faceX * (fwdCurve + rotFwd);
        const wy = origin[1] + dirY * radial + latY * rotLat + faceY * (fwdCurve + rotFwd);
        const wz = origin[2] + dirZ * radial + latZ * rotLat + faceZ * (fwdCurve + rotFwd);

        const nx = faceX + dirX * (-backTilt * 0.55) - latX * v * (isLip ? 0.72 : 0.36);
        const ny = faceY + dirY * (-backTilt * 0.55) - latY * v * (isLip ? 0.72 : 0.36);
        const nz = faceZ + dirZ * (-backTilt * 0.55) - latZ * v * (isLip ? 0.72 : 0.36);

        const proj = projectPoint(wx, wy, wz, cam);
        if (!proj) continue;

        const shade = computeShade(nx, ny, nz, cam, true);
        let rgb;
        if (isLip) {
          rgb = mixRgb(floral.throat, floral.pistil, clamp(0.22 + (1 - u) * 0.45 + (1 - absV) * 0.25, 0, 1));
          if (u > 0.55) {
            rgb = mixRgb(rgb, floral.mid, (u - 0.55) / 0.45 * 0.68);
          }
          const spot = Math.sin(u * 42 + 0.5) * Math.cos(v * 22);
          if (spot > 0.40) rgb = mixRgb(rgb, floral.throat, 0.65);
        } else {
          rgb = samplePetalColor(floral, clamp(0.08 + u * 0.90, 0, 1), shade, absV);
          if (striped) {
            const stripe = 0.5 + 0.5 * Math.cos(v * 20);
            if (stripe > 0.68 && u > 0.10 && u < 0.92) {
              rgb = mixRgb(rgb, floral.throat, 0.46 * (1 - u * 0.45));
            }
          }
          if (spotted && u < 0.62 && absV < 0.78) {
            const dot = Math.sin(u * 46) * Math.cos(v * 26);
            if (dot > 0.74) rgb = mixRgb(rgb, floral.throat, 0.58);
          }
        }

        const mat = isLip && u < 0.45 ? MAT_THROAT : MAT_PETAL;
        const vein = absV < 0.13 || (striped && Math.cos(v * 20) > 0.75) ? 0.75 : 0;
        const code = selectAsciiCode(mat, shade, absV, u, vein, Math.sin(u * 13 + v * 6) * 0.3, 0, renderOpts);
        setDepthGridVertex(engine, iu, iv, proj, rgb, code, cam, zBias);
      }
    }
    engine.flushGrid(false);
  };

  // Sculpted waxy central column (gynostemium) + golden callus
  const drawColumn = (fwdOff = 0.22) => {
    const colLen = 0.30 * scale;
    const colRad = 0.085 * scale;
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      const rad = colRad * (0.75 + 0.35 * Math.sin(t * Math.PI));
      for (let a = 0; a < 10; a++) {
        const ang = (a / 10) * TWO_PI;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const wx = origin[0] + rx * ca * rad + tx * (0.06 * scale + sa * rad) + faceX * (fwdOff * scale + t * colLen);
        const wy = origin[1] + ry * ca * rad + ty * (0.06 * scale + sa * rad) + faceY * (fwdOff * scale + t * colLen);
        const wz = origin[2] + rz * ca * rad + tz * (0.06 * scale + sa * rad) + faceZ * (fwdOff * scale + t * colLen);
        const proj = projectPoint(wx, wy, wz, cam);
        if (!proj) continue;
        const shade = computeShade(rx * ca + tx * sa + faceX * 0.4, ry * ca + ty * sa + faceY * 0.4, rz * ca + tz * sa + faceZ * 0.4, cam, false);
        const rgb = t > 0.65 ? floral.pistil : mixRgb(floral.edge, floral.pistil, t * 0.8);
        const code = selectAsciiCode(MAT_ANTHER, clamp(shade + 0.2, 0.2, 1), 0, t, 0, 0, 0, renderOpts);
        plotDepthPixel(engine, proj, rgb, code, cam, -0.04);
      }
    }
  };

  if (variant === 'paphiopedilum') {
    // --- LADY'S SLIPPER ORCHID ---
    // Tall proud striped hood-like dorsal sepal
    drawOrchidSegment({
      angle2D: Math.PI * 0.5,
      len: 1.56 * scale,
      halfWMax: 0.64 * ratio * scale,
      backTilt: 0.14,
      cupAmt: 0.34,
      wPow: 0.58,
      wExp: 0.56,
      striped: true,
    });
    // Small lower synsepal behind the pouch
    drawOrchidSegment({
      angle2D: -Math.PI * 0.5,
      len: 0.92 * scale,
      halfWMax: 0.30 * ratio * scale,
      backTilt: 0.36,
      cupAmt: 0.16,
    });
    // Twin horizontal twisted wavy ribbon petals
    drawOrchidSegment({
      angle2D: -0.10,
      len: 1.62 * scale,
      halfWMax: 0.26 * ratio * scale,
      backTilt: 0.08,
      cupAmt: 0.12,
      wPow: 0.66,
      wExp: 0.68,
      ruffleAmp: 0.09,
      ruffleFreq: 18,
      twistAmp: 0.55,
      spotted: true,
    });
    drawOrchidSegment({
      angle2D: Math.PI + 0.10,
      len: 1.62 * scale,
      halfWMax: 0.26 * ratio * scale,
      backTilt: 0.08,
      cupAmt: 0.12,
      wPow: 0.66,
      wExp: 0.68,
      ruffleAmp: 0.09,
      ruffleFreq: 18,
      twistAmp: -0.55,
      spotted: true,
    });

    // Iconic inflated 3D hollow slipper pouch (saccate labellum) hanging forward-downward
    const uSteps = Math.max(14, Math.round(20 * sampleScale));
    const aSteps = Math.max(16, Math.round(24 * sampleScale));
    const pouchLen = 1.12 * scale * (0.35 + 0.65 * easedBloom);
    const pouchRad = 0.44 * ratio * scale;
    engine.beginGrid(uSteps + 1, aSteps);
    for (let iu = 0; iu <= uSteps; iu++) {
      const u = iu / uSteps; // 0 = open waxy top collar -> 1 = rounded slipper toe
      // Classic slipper profile: rolled collar rim -> swollen belly -> rounded closed toe
      const prof = u < 0.12 ? 0.72 + (0.12 - u) * 1.4 : Math.sin(Math.pow(u, 0.72) * Math.PI);
      const rLat = pouchRad * Math.max(0.02, prof);
      const rFwd = pouchRad * 0.92 * Math.max(0.02, prof);
      const downOff = -0.12 * scale - u * pouchLen;
      const fwdCenter = (0.42 + Math.sin(u * Math.PI * 0.75) * 0.28) * scale;

      for (let ia = 0; ia < aSteps; ia++) {
        const ang = (ia / aSteps) * TWO_PI;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const wx = origin[0] + rx * (ca * rLat) + tx * downOff + faceX * (fwdCenter + sa * rFwd);
        const wy = origin[1] + ry * (ca * rLat) + ty * downOff + faceY * (fwdCenter + sa * rFwd);
        const wz = origin[2] + rz * (ca * rLat) + tz * downOff + faceZ * (fwdCenter + sa * rFwd);

        const nx = rx * ca + faceX * sa - tx * (u - 0.45) * 0.6;
        const ny = ry * ca + faceY * sa - ty * (u - 0.45) * 0.6;
        const nz = rz * ca + faceZ * sa - tz * (u - 0.45) * 0.6;
        const proj = projectPoint(wx, wy, wz, cam);
        if (!proj) continue;

        const shade = computeShade(nx, ny, nz, cam, false);
        let rgb = mixRgb(floral.throat, floral.mid, clamp(0.18 + shade * 0.75, 0, 1));
        if (u < 0.14) rgb = mixRgb(rgb, floral.pistil, 0.55); // Glossy golden rolled rim
        else if (sa > 0.25 && shade > 0.62) rgb = mixRgb(rgb, floral.edge, (shade - 0.62) * 0.9); // Waxy specular sheen
        const code = selectAsciiCode(MAT_PETAL, shade, u < 0.14 ? 0.7 : 0.2, 1 - u, 0, 0, 0, renderOpts);
        setDepthGridVertex(engine, iu, ia, proj, rgb, code, cam, -0.02);
      }
    }
    engine.flushGrid(true);
    drawColumn(0.26);
  } else if (variant === 'cattleya') {
    // --- CATTLEYA CORSAGE ORCHID (RUFFLED TRUMPET) ---
    // 3 sweeping pointed outer sepals
    drawOrchidSegment({ angle2D: Math.PI * 0.5, len: 1.50 * scale, halfWMax: 0.36 * ratio * scale, backTilt: 0.24, cupAmt: 0.18, ruffleAmp: 0.05 });
    drawOrchidSegment({ angle2D: Math.PI * 1.24, len: 1.42 * scale, halfWMax: 0.34 * ratio * scale, backTilt: 0.28, cupAmt: 0.18, ruffleAmp: 0.04 });
    drawOrchidSegment({ angle2D: Math.PI * 1.76, len: 1.42 * scale, halfWMax: 0.34 * ratio * scale, backTilt: 0.28, cupAmt: 0.18, ruffleAmp: 0.04 });

    // 2 huge velvety deeply-ruffled lateral wings
    drawOrchidSegment({ angle2D: 0.16, len: 1.60 * scale, halfWMax: 0.72 * ratio * scale, backTilt: 0.10, cupAmt: 0.26, wPow: 0.54, wExp: 0.54, ruffleAmp: 0.15, ruffleFreq: 22 });
    drawOrchidSegment({ angle2D: Math.PI - 0.16, len: 1.60 * scale, halfWMax: 0.72 * ratio * scale, backTilt: 0.10, cupAmt: 0.26, wPow: 0.54, wExp: 0.54, ruffleAmp: 0.15, ruffleFreq: 22 });

    // Giant 3D ruffled tubular trumpet labellum projecting boldly forward
    const uSteps = Math.max(14, Math.round(20 * sampleScale));
    const aSteps = Math.max(18, Math.round(26 * sampleScale));
    const lipLen = 1.06 * scale * (0.3 + 0.7 * easedBloom);
    engine.beginGrid(uSteps + 1, aSteps);
    for (let iu = 0; iu <= uSteps; iu++) {
      const u = iu / uSteps;
      // Narrow tube around column -> dramatic flared frilled trumpet mouth!
      const flare = 0.16 + Math.pow(u, 1.55) * 0.54;
      const radBase = flare * ratio * scale;
      const fwd = (0.06 + u * lipLen) * scale;
      const drop = -Math.pow(u, 1.4) * 0.48 * scale;

      for (let ia = 0; ia < aSteps; ia++) {
        const ang = (ia / aSteps) * TWO_PI;
        // Open slight dorsal slit near the base; big scalloped frills around the trumpet mouth
        const frill = Math.sin(ang * 9 + u * 6) * 0.11 * u * u * scale;
        const rad = radBase + frill;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        // Slightly wider horizontally + longer bottom apron
        const rxOff = ca * rad * 1.12;
        const txOff = drop + sa * rad * (sa < 0 ? 1.28 : 0.78);
        const wx = origin[0] + rx * rxOff + tx * txOff + faceX * (fwd + frill * 0.5);
        const wy = origin[1] + ry * rxOff + ty * txOff + faceY * (fwd + frill * 0.5);
        const wz = origin[2] + rz * rxOff + tz * txOff + faceZ * (fwd + frill * 0.5);

        const nx = rx * ca + tx * sa + faceX * 0.35;
        const ny = ry * ca + ty * sa + faceY * 0.35;
        const nz = rz * ca + tz * sa + faceZ * 0.35;
        const proj = projectPoint(wx, wy, wz, cam);
        if (!proj) continue;

        const shade = computeShade(nx, ny, nz, cam, true);
        // Classic Cattleya glowing golden throat melting into deep velvet crimson/purple ruffled skirt!
        let rgb;
        if (u < 0.52) {
          rgb = mixRgb(floral.pistil, floral.bright, u / 0.52 * 0.45);
        } else {
          const rimT = (u - 0.52) / 0.48;
          rgb = mixRgb(floral.throat, floral.mid, 0.35 + rimT * 0.55);
          if (u > 0.85) rgb = mixRgb(rgb, floral.edge, (u - 0.85) / 0.15 * 0.7);
        }
        const lum = 0.58 + 0.52 * shade;
        rgb = [Math.min(255, (rgb[0] * lum) | 0), Math.min(255, (rgb[1] * lum) | 0), Math.min(255, (rgb[2] * lum) | 0)];
        const code = selectAsciiCode(u < 0.4 ? MAT_THROAT : MAT_PETAL, shade, u > 0.84 ? 0.85 : 0.25, u, 0, 0, 0, renderOpts);
        setDepthGridVertex(engine, iu, ia, proj, rgb, code, cam, -0.02);
      }
    }
    engine.flushGrid(true);
    drawColumn(0.18);
  } else if (variant === 'dendrobium') {
    // --- DENDROBIUM STARRY SPRAY ORCHID ---
    // Crisp elongated 5-star sepals + slender twisted upper petals
    drawOrchidSegment({ angle2D: Math.PI * 0.5, len: 1.46 * scale, halfWMax: 0.28 * ratio * scale, backTilt: 0.18, cupAmt: 0.20, wPow: 0.74, wExp: 0.74, twistAmp: 0.22 });
    drawOrchidSegment({ angle2D: Math.PI * 1.28, len: 1.38 * scale, halfWMax: 0.26 * ratio * scale, backTilt: 0.24, cupAmt: 0.18, wPow: 0.74, wExp: 0.74 });
    drawOrchidSegment({ angle2D: Math.PI * 1.72, len: 1.38 * scale, halfWMax: 0.26 * ratio * scale, backTilt: 0.24, cupAmt: 0.18, wPow: 0.74, wExp: 0.74 });
    drawOrchidSegment({ angle2D: 0.26, len: 1.54 * scale, halfWMax: 0.36 * ratio * scale, backTilt: 0.08, cupAmt: 0.22, wPow: 0.68, wExp: 0.68, twistAmp: 0.32, striped: true });
    drawOrchidSegment({ angle2D: Math.PI - 0.26, len: 1.54 * scale, halfWMax: 0.36 * ratio * scale, backTilt: 0.08, cupAmt: 0.22, wPow: 0.68, wExp: 0.68, twistAmp: -0.32, striped: true });
    // Pointed striped throat lip
    drawOrchidSegment({
      angle2D: -Math.PI * 0.5,
      len: 0.88 * scale,
      halfWMax: 0.34 * ratio * scale,
      backTilt: -0.10,
      cupAmt: 0.52,
      forwardLift: 0.46 * scale,
      isLip: true,
      striped: true,
      zBias: -0.02,
    });
    drawColumn(0.20);
  } else {
    // --- PHALAENOPSIS MOTH ORCHID (DEFAULT) ---
    // 3 smooth overlapping outer sepals
    drawOrchidSegment({ angle2D: Math.PI * 0.5, len: 1.34 * scale, halfWMax: 0.42 * ratio * scale, backTilt: 0.26, cupAmt: 0.22, wPow: 0.62, wExp: 0.66 });
    drawOrchidSegment({ angle2D: Math.PI * 1.22, len: 1.26 * scale, halfWMax: 0.38 * ratio * scale, backTilt: 0.30, cupAmt: 0.20, wPow: 0.64, wExp: 0.68, spotted: true });
    drawOrchidSegment({ angle2D: Math.PI * 1.78, len: 1.26 * scale, halfWMax: 0.38 * ratio * scale, backTilt: 0.30, cupAmt: 0.20, wPow: 0.64, wExp: 0.68, spotted: true });

    // 2 sweeping broad velvety butterfly lateral wings with delicate veining
    drawOrchidSegment({ angle2D: 0.16, len: 1.52 * scale, halfWMax: 0.72 * ratio * scale, backTilt: 0.06, cupAmt: 0.26, wPow: 0.54, wExp: 0.56, ruffleAmp: 0.04, striped: true });
    drawOrchidSegment({ angle2D: Math.PI - 0.16, len: 1.52 * scale, halfWMax: 0.72 * ratio * scale, backTilt: 0.06, cupAmt: 0.26, wPow: 0.54, wExp: 0.56, ruffleAmp: 0.04, striped: true });

    // Sculpted 3-lobed labellum: twin curved side-lobes + speckled forward mid-lobe
    drawOrchidSegment({ angle2D: -0.68, len: 0.52 * scale, halfWMax: 0.22 * ratio * scale, backTilt: -0.25, cupAmt: 0.42, forwardLift: 0.42 * scale, isLip: true, zBias: -0.02 });
    drawOrchidSegment({ angle2D: -(Math.PI - 0.68), len: 0.52 * scale, halfWMax: 0.22 * ratio * scale, backTilt: -0.25, cupAmt: 0.42, forwardLift: 0.42 * scale, isLip: true, zBias: -0.02 });
    drawOrchidSegment({ angle2D: -Math.PI * 0.5, len: 0.84 * scale, halfWMax: 0.32 * ratio * scale, backTilt: -0.14, cupAmt: 0.44, forwardLift: 0.50 * scale, isLip: true, zBias: -0.02 });

    // Twin delicate curled apical whiskers (cirrhi) curling gracefully off the Phalaenopsis lip tip
    if (easedBloom > 0.35) {
      for (const side of [-1, 1]) {
        for (let k = 0; k <= 8; k++) {
          const t = k / 8;
          const curlAng = t * 2.4;
          const lx = side * (0.08 + Math.sin(curlAng) * 0.22) * scale;
          const ly = (-0.74 - t * 0.22 + (1 - Math.cos(curlAng)) * 0.14) * scale;
          const lf = (0.48 + t * 0.18) * scale;
          const wx = origin[0] + rx * lx + tx * ly + faceX * lf;
          const wy = origin[1] + ry * lx + ty * ly + faceY * lf;
          const wz = origin[2] + rz * lx + tz * ly + faceZ * lf;
          const proj = projectPoint(wx, wy, wz, cam);
          if (!proj) continue;
          const rgb = mixRgb(floral.pistil, floral.edge, t);
          plotDepthPixel(engine, proj, rgb, t > 0.5 ? 126 : 58, cam, -0.03);
        }
      }
    }
    drawColumn(0.22);
  }

  const centerProj = projectPoint(
    origin[0] + faceX * 0.26 * scale,
    origin[1] + faceY * 0.26 * scale,
    origin[2] + faceZ * 0.26 * scale,
    cam
  );
  if (centerProj) {
    engine.addGlowLight(
      centerProj.px,
      centerProj.py,
      floral.glow[0],
      floral.glow[1],
      floral.glow[2],
      cam.minDim * 0.32 * scale * glowScale,
      (0.42 + 0.45 * easedBloom) * glowScale
    );
  }
}

/**
 * Draw a tiny glossy unopened orchid bud at the tip of an arching inflorescence spike.
 */
function drawOrchidBud(engine, cam, origin, dir, scale, floral, foliage, renderOpts) {
  const bBasis = buildLocalBasis(dir[0], dir[1], dir[2], 0);
  const uSteps = 8;
  const aSteps = 10;
  engine.beginGrid(uSteps + 1, aSteps);
  for (let iu = 0; iu <= uSteps; iu++) {
    const u = iu / uSteps;
    const rad = Math.sin(Math.pow(u, 0.72) * Math.PI) * 0.18 * scale;
    const h = u * 0.44 * scale;
    for (let ia = 0; ia < aSteps; ia++) {
      const ang = (ia / aSteps) * TWO_PI;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const nrmX = bBasis.rx * ca + bBasis.fx * sa;
      const nrmY = bBasis.ry * ca + bBasis.fy * sa;
      const nrmZ = bBasis.rz * ca + bBasis.fz * sa;
      const wx = origin[0] + nrmX * rad + bBasis.ux * h;
      const wy = origin[1] + nrmY * rad + bBasis.uy * h;
      const wz = origin[2] + nrmZ * rad + bBasis.uz * h;
      const proj = projectPoint(wx, wy, wz, cam);
      if (!proj) continue;
      const shade = computeShade(nrmX, nrmY, nrmZ, cam, false);
      const rgb = u < 0.3 ? mixRgb(foliage.leafMid, floral.shadow, u / 0.3) : mixRgb(floral.shadow, floral.bright, shade);
      const code = selectAsciiCode(MAT_PETAL, shade, 0.2, u, 0, 0, 0, renderOpts);
      setDepthGridVertex(engine, iu, ia, proj, rgb, code, cam);
    }
  }
  engine.flushGrid(true);
}

/**
 * Render a full botanical Arching Orchid Inflorescence Spike tailored to the selected Orchid variety.
 */
function renderOrchidSpike(engine, cam, state, frameCtx, floral, foliage, wSample, renderOpts) {
  const variant = state.orchidVariant || 'phalaenopsis';
  const bloomVal = clamp(frameCtx.bloom ?? state.bloom, 0, 1);
  const sampleScale = clamp(0.82 + state.density * 0.22, 0.80, 1.25);

  if (!state.showStem) {
    const basis = buildLocalBasis(wSample.wx * 0.12, 1.0, wSample.wy * 0.10, 0);
    drawOrchidHead(engine, cam, state, {
      origin: [wSample.wx * 0.12, -0.05, 0],
      basis,
      scale: 1.12,
      bloom: bloomVal,
      floral,
      foliage,
      sampleScale,
      loopT: frameCtx.loopT || 0,
      glowScale: 1.0,
      variantOverride: variant,
    });
    return;
  }

  // Broad glossy basal orchid leaves clasping the base of the spike (scaled by foliageAmount)
  const baseY = -2.05;
  const baseX = variant === 'paphiopedilum' ? 0.0 : -0.34;
  const curveMult = clamp(state.stemCurve ?? 0.45, 0, 1.5);
  const fg = clamp(state.foliageAmount ?? 1.0, 0, 1.5);
  const leafScale = clamp(0.68 + fg * 0.32, 0.55, 1.25);

  if (fg > 0.08) {
    drawLeaf3D(engine, cam, [baseX, baseY + 0.12, 0], 0.35, 0.42, 1.48 * leafScale, 0.38 * leafScale, 0.56, foliage, renderOpts, 0.95, wSample);
    drawLeaf3D(engine, cam, [baseX, baseY + 0.18, 0], Math.PI - 0.35, 0.48, 1.38 * leafScale, 0.36 * leafScale, 0.52, foliage, renderOpts, 0.95, wSample);
    if (fg > 1.12) {
      drawLeaf3D(engine, cam, [baseX, baseY + 0.15, 0.08], -1.25, 0.52, 1.15 * leafScale, 0.30 * leafScale, 0.50, foliage, renderOpts, 0.85, wSample);
    }
  }

  if (variant === 'paphiopedilum') {
    // Sleek upright dark scape carrying 1 regal Lady's Slipper Orchid
    const tipX = wSample.wx * 0.20;
    const tipY = 0.42 + wSample.wy * 0.06;
    const stemCurve = (t) => [
      tipX * t * t + Math.sin(t * Math.PI) * 0.10 * curveMult,
      baseY + (tipY - baseY) * t,
      Math.sin(t * Math.PI) * -0.07 * curveMult,
    ];
    drawStemTube(engine, cam, stemCurve, 0.064, 0.048, 48, foliage, renderOpts);
    const basis = buildLocalBasis(wSample.wx * 0.14, 1.0, wSample.wy * 0.10, 0);
    drawOrchidHead(engine, cam, state, {
      origin: [tipX, tipY, 0],
      basis,
      scale: 1.02,
      bloom: bloomVal,
      floral,
      foliage,
      sampleScale,
      loopT: frameCtx.loopT || 0,
      glowScale: 1.0,
      variantOverride: variant,
    });
    return;
  }

  if (variant === 'cattleya') {
    // Sturdy upright sheath stalk carrying 2 lush ruffled corsage Cattleyas
    const stemCurve = (t) => [
      baseX * (1 - t * 0.6) + Math.sin(t * Math.PI) * 0.14 * curveMult + wSample.wx * 0.18 * t * t,
      baseY + 2.45 * t,
      Math.sin(t * Math.PI) * -0.10 * curveMult,
    ];
    drawStemTube(engine, cam, stemCurve, 0.072, 0.052, 48, foliage, renderOpts);
    const pMain = stemCurve(0.88);
    const pSub = stemCurve(0.98);
    // Short pedicels branching smoothly into twin corsage heads
    const c1 = [pMain[0] - 0.36, pMain[1] + 0.22, pMain[2] + 0.18];
    const c2 = [pSub[0] + 0.56, pSub[1] + 0.12, pSub[2] - 0.14];
    drawStemTube(engine, cam, (t) => [pMain[0] + (c1[0] - pMain[0]) * t, pMain[1] + (c1[1] - pMain[1]) * t, pMain[2] + (c1[2] - pMain[2]) * t], 0.042, 0.036, 16, foliage, renderOpts);
    drawStemTube(engine, cam, (t) => [pSub[0] + (c2[0] - pSub[0]) * t, pSub[1] + (c2[1] - pSub[1]) * t, pSub[2] + (c2[2] - pSub[2]) * t], 0.040, 0.034, 16, foliage, renderOpts);

    drawOrchidHead(engine, cam, state, {
      origin: c1,
      basis: buildLocalBasis(-0.18 + wSample.wx * 0.1, 1.0, 0.10, -0.25),
      scale: 0.78,
      bloom: bloomVal,
      floral,
      foliage,
      sampleScale: sampleScale * 0.88,
      loopT: frameCtx.loopT || 0,
      glowScale: 0.85,
      variantOverride: variant,
    });
    drawOrchidHead(engine, cam, state, {
      origin: c2,
      basis: buildLocalBasis(0.24 + wSample.wx * 0.1, 1.0, -0.08, 0.32),
      scale: 0.72,
      bloom: clamp(bloomVal * 0.94, 0.04, 1),
      floral,
      foliage,
      sampleScale: sampleScale * 0.84,
      loopT: frameCtx.loopT || 0,
      glowScale: 0.65,
      variantOverride: variant,
    });
    return;
  }

  // Arching graceful inflorescence curve for Phalaenopsis (3 blooms + 2 buds) & Dendrobium (5 starry blooms + bud)
  const archSpan = 1.42 + curveMult * 1.15;
  const archDrop = 0.52 + curveMult * 0.18;
  const archCurve = (t) => {
    const sway = t * t * wSample.wx * 0.22;
    const x = baseX - 0.14 + Math.pow(t, 1.32) * archSpan + sway;
    const y = baseY + Math.sin(t * Math.PI * archDrop) * 3.18 + wSample.wy * 0.06 * t;
    const z = -0.18 + Math.sin(t * Math.PI * 0.85) * (0.16 + 0.14 * curveMult);
    return [x, y, z];
  };
  drawStemTube(engine, cam, archCurve, 0.062, 0.032, 64, foliage, renderOpts);

  const nodes =
    variant === 'dendrobium'
      ? [
          { t: 0.44, sc: 0.52, twist: -0.35, zOff: 0.22, yOff: 0.06 },
          { t: 0.56, sc: 0.50, twist: 0.35, zOff: -0.12, yOff: 0.12 },
          { t: 0.68, sc: 0.48, twist: -0.25, zOff: 0.20, yOff: 0.04 },
          { t: 0.80, sc: 0.44, twist: 0.30, zOff: -0.06, yOff: 0.06 },
          { t: 0.90, sc: 0.38, twist: -0.15, zOff: 0.14, yOff: -0.02 },
        ]
      : [
          // Classic Phalaenopsis cascade: 3 clearly separated Moth Orchid blooms along the graceful arch
          { t: 0.42, sc: 0.64, twist: -0.22, zOff: 0.24, yOff: 0.14 },
          { t: 0.66, sc: 0.56, twist: 0.18, zOff: 0.16, yOff: 0.02 },
          { t: 0.86, sc: 0.48, twist: -0.10, zOff: 0.18, yOff: -0.14 },
        ];

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const pStem = archCurve(n.t);
    const pHead = [pStem[0] + (i % 2 === 0 ? -0.08 : 0.14), pStem[1] + n.yOff, pStem[2] + n.zOff];
    // Short delicate pedicel connecting spike node to flower back
    drawStemTube(
      engine,
      cam,
      (k) => [
        pStem[0] + (pHead[0] - pStem[0]) * k,
        pStem[1] + (pHead[1] - pStem[1]) * k,
        pStem[2] + (pHead[2] - pStem[2]) * k,
      ],
      0.032,
      0.026,
      10,
      foliage,
      renderOpts
    );
    const b = buildLocalBasis(0.14 * (i - 1) + wSample.wx * 0.1, 1.0, 0.12, n.twist);
    drawOrchidHead(engine, cam, state, {
      origin: pHead,
      basis: b,
      scale: n.sc,
      bloom: clamp(bloomVal * (1.06 - i * 0.08), 0.05, 1.0),
      floral,
      foliage,
      sampleScale: sampleScale * 0.82,
      loopT: frameCtx.loopT || 0,
      glowScale: i === 0 ? 0.78 : 0.38,
      variantOverride: variant,
    });
  }

  // Glossy unopened apical buds at the drooping tip of the orchid spike
  const budTs = variant === 'dendrobium' ? [0.98] : [0.95, 1.0];
  for (let b = 0; b < budTs.length; b++) {
    const pBud = archCurve(budTs[b]);
    drawOrchidBud(engine, cam, pBud, [0.55, -0.75 - b * 0.15, 0.25], 0.9 - b * 0.18, floral, foliage, renderOpts);
  }
}

/**
 * 8. LOTUS HEAD: Sacred 3-tier cupped boat-shaped petals surrounding a golden seed pod receptacle.
 */
export function drawLotusHead(engine, cam, state, headOpts) {
  const {
    origin,
    basis,
    scale = 1.0,
    bloom = 0.86,
    floral,
    foliage,
    sampleScale = 1.0,
    loopT = 0,
    petalCountOverride = null,
    layersOverride = null,
    glowScale = 1.0,
  } = headOpts;

  const renderOpts = {
    rampMode: state.rampMode,
    customRamp: state.customRamp,
    contrast: state.contrast,
    invert: state.invert,
  };

  const easedBloom = bloom * bloom * (3 - 2 * bloom);
  const whorls = Math.max(2, Math.min(4, layersOverride ?? state.layers));
  const perWhorl = Math.max(5, Math.min(12, petalCountOverride ?? state.petalCount));
  const ratio = state.petalRatio || 1.0;

  // Sculpted flat-topped golden lotus seed receptacle (watertight mesh)
  const podRad = 0.34 * scale;
  const podH = 0.30 * scale;
  const podRSteps = 6;
  const podASteps = 18;
  engine.beginGrid(podRSteps + 1, podASteps);
  for (let ir = 0; ir <= podRSteps; ir++) {
    const rf = ir / podRSteps;
    const rad = rf * podRad;
    for (let j = 0; j < podASteps; j++) {
      const ang = (j / podASteps) * TWO_PI;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const radX = basis.rx * ca + basis.fx * sa;
      const radY = basis.ry * ca + basis.fy * sa;
      const radZ = basis.rz * ca + basis.fz * sa;

      const wx = origin[0] + radX * rad + basis.ux * podH;
      const wy = origin[1] + radY * rad + basis.uy * podH;
      const wz = origin[2] + radZ * rad + basis.uz * podH;
      const proj = projectPoint(wx, wy, wz, cam);
      if (!proj) continue;

      const seedSpot = Math.sin(rf * 16) * Math.cos(ang * 5);
      const shade = clamp(computeShade(basis.ux, basis.uy, basis.uz, cam, false) * (seedSpot > 0.45 ? 0.55 : 0.95), 0.15, 1.0);
      const rgb = mixRgb(floral.pistilShadow, floral.pistil, shade);
      const code = selectAsciiCode(MAT_ANTHER, shade, 0, rf, 0, 0, 0, renderOpts);
      setDepthGridVertex(engine, ir, j, proj, rgb, code, cam);
    }
  }
  engine.flushGrid(true);

  // Concentric staggered lotus petal tiers opening gracefully from center outward
  const uSteps = Math.max(11, Math.round(18 * sampleScale));
  const vSteps = Math.max(7, Math.round(11 * sampleScale));

  for (let w = 0; w < whorls; w++) {
    // w = 0 is innermost cupped tier, w = whorls - 1 is widest outer lotus tier
    const tierFrac = w / Math.max(1, whorls - 1);
    const phase = w * (Math.PI / perWhorl);
    const petalLen = (1.02 + tierFrac * 0.44) * scale;
    const maxHalfW = (0.30 + tierFrac * 0.14) * ratio * scale;
    const tierBloom = clamp((easedBloom * 1.12 - (1 - tierFrac) * 0.24), 0.05, 1.0);

    for (let p = 0; p < perWhorl; p++) {
      const ang = (p / perWhorl) * TWO_PI + phase;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);

      const radX = basis.rx * ca + basis.fx * sa;
      const radY = basis.ry * ca + basis.fy * sa;
      const radZ = basis.rz * ca + basis.fz * sa;
      const latX = -basis.rx * sa + basis.fx * ca;
      const latY = -basis.ry * sa + basis.fy * ca;
      const latZ = -basis.rz * sa + basis.fz * ca;

      const flutter = Math.sin(loopT * TWO_PI + p * 1.5 + w * 2.0) * 0.025 * state.windStrength;
      const openAngle = 0.22 + tierBloom * (0.36 + tierFrac * 0.78) + flutter;
      const baseR = (0.24 + tierFrac * 0.16) * scale;

      engine.beginGrid(uSteps + 1, vSteps + 1);
      for (let iu = 0; iu <= uSteps; iu++) {
        const u = iu / uSteps;
        // Boat-shaped pointed lotus petal profile
        const wEnv = Math.sin(Math.pow(u, 0.74) * Math.PI);
        const halfW = maxHalfW * Math.pow(Math.max(0, wEnv), 0.70);

        // Graceful concave boat curve curving slightly back upright at the pointed tip
        const localPitch = openAngle * (0.72 + 0.42 * Math.sin(u * Math.PI * 0.72));
        const rCenter = baseR + u * petalLen * Math.sin(localPitch);
        const hCenter = -0.08 * scale * tierFrac + u * petalLen * Math.cos(localPitch);

        const upPerpX = basis.ux * Math.sin(localPitch) - radX * Math.cos(localPitch);
        const upPerpY = basis.uy * Math.sin(localPitch) - radY * Math.cos(localPitch);
        const upPerpZ = basis.uz * Math.sin(localPitch) - radZ * Math.cos(localPitch);

        for (let iv = 0; iv <= vSteps; iv++) {
          const v = (iv / vSteps) * 2 - 1;
          const absV = Math.abs(v);
          const boatCup = (absV * absV - 0.15) * halfW * 0.44;

          const wx = origin[0] + radX * rCenter + basis.ux * hCenter + latX * (v * halfW) + upPerpX * boatCup;
          const wy = origin[1] + radY * rCenter + basis.uy * hCenter + latY * (v * halfW) + upPerpY * boatCup;
          const wz = origin[2] + radZ * rCenter + basis.uz * hCenter + latZ * (v * halfW) + upPerpZ * boatCup;

          const proj = projectPoint(wx, wy, wz, cam);
          if (!proj) continue;

          const shade = computeShade(upPerpX - latX * v * 0.52, upPerpY - latY * v * 0.52, upPerpZ - latZ * v * 0.52, cam, true);
          const rgb = samplePetalColor(floral, clamp(0.10 + u * 0.90, 0, 1), shade, absV);
          const vein = absV < 0.12 ? 0.65 : 0;
          const code = selectAsciiCode(MAT_PETAL, shade, absV, u, vein, Math.sin(u * 14 + p) * 0.3, 0, renderOpts);
          setDepthGridVertex(engine, iu, iv, proj, rgb, code, cam);
        }
      }
      engine.flushGrid(false);
    }
  }

  drawCalyx(engine, cam, [origin[0] - basis.ux * 0.10 * scale, origin[1] - basis.uy * 0.10 * scale, origin[2] - basis.uz * 0.10 * scale], basis, scale * 1.12, foliage, renderOpts, 6);

  const centerProj = projectPoint(
    origin[0] + basis.ux * 0.28 * scale,
    origin[1] + basis.uy * 0.28 * scale,
    origin[2] + basis.uz * 0.28 * scale,
    cam
  );
  if (centerProj) {
    engine.addGlowLight(
      centerProj.px,
      centerProj.py,
      floral.glow[0],
      floral.glow[1],
      floral.glow[2],
      cam.minDim * 0.36 * scale * glowScale,
      (0.5 + 0.48 * easedBloom) * glowScale
    );
  }
}

/**
 * 9. DATURA (MOONFLOWER / ANGEL'S TRUMPET) HEAD:
 * Authentic long, slender, deeply fluted conical Angel's Trumpet horn:
 * - Long 5-angled tubular green calyx sheath clasping the narrow base (lower 36%)
 * - Sleek elongated pleated funnel tube rising gradually over lower 62%
 * - Graceful upper chalice mouth flaring ONLY in top 38% into 5 sharp recurved hooked star-tail tips!
 */
export function drawDaturaHead(engine, cam, state, headOpts) {
  const {
    origin,
    basis,
    scale = 1.0,
    bloom = 0.90,
    floral,
    foliage,
    sampleScale = 1.0,
    loopT = 0,
    petalCountOverride = null,
    glowScale = 1.0,
  } = headOpts;

  const renderOpts = {
    rampMode: state.rampMode,
    customRamp: state.customRamp,
    contrast: state.contrast,
    invert: state.invert,
  };

  const easedBloom = bloom * bloom * (3 - 2 * bloom);
  const nLobes = Math.max(4, Math.min(8, petalCountOverride ?? state.petalCount));
  const ratio = state.petalRatio || 1.0;

  // 1. Long slender 5-ribbed tubular green calyx sheath clasping the lower 36% of the trumpet horn
  const calU = 10;
  const calA = 25;
  engine.beginGrid(calU + 1, calA);
  for (let iu = 0; iu <= calU; iu++) {
    const u = iu / calU;
    const h = (-0.08 + u * 0.84) * scale;
    for (let ia = 0; ia < calA; ia++) {
      const ang = (ia / calA) * TWO_PI;
      const rib = Math.cos(ang * nLobes);
      const tooth = Math.pow(0.5 + 0.5 * rib, 2.4);
      const hFinal = h + (u > 0.74 ? ((u - 0.74) / 0.26) * 0.22 * tooth * scale : 0);
      // Narrow slightly inflated prismatic tube hugging the corolla base
      const rad = (0.12 + u * 0.11 + Math.sin(u * Math.PI) * 0.032 + tooth * 0.025) * scale;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const radX = basis.rx * ca + basis.fx * sa;
      const radY = basis.ry * ca + basis.fy * sa;
      const radZ = basis.rz * ca + basis.fz * sa;

      const wx = origin[0] + radX * rad + basis.ux * hFinal;
      const wy = origin[1] + radY * rad + basis.uy * hFinal;
      const wz = origin[2] + radZ * rad + basis.uz * hFinal;
      const proj = projectPoint(wx, wy, wz, cam);
      if (!proj) continue;

      const shade = computeShade(radX, radY - 0.12, radZ, cam, false);
      const rgb =
        shade < 0.5
          ? mixRgb(foliage.leafDark, foliage.leafMid, shade * 2)
          : mixRgb(foliage.leafMid, foliage.leafBright, (shade - 0.5) * 2);
      const code = selectAsciiCode(MAT_LEAF, shade, u > 0.86 ? 0.75 : 0.12, u, rib > 0.7 ? 0.8 : 0, 0, 0, renderOpts);
      setDepthGridVertex(engine, iu, ia, proj, rgb, code, cam);
    }
  }
  engine.flushGrid(true);

  // 2. Sleek conical Angel's Trumpet horn (long slender fluted tube -> graceful bell mouth -> 5 needle-like hooked star tails)
  const uSteps = Math.max(22, Math.round(30 * sampleScale));
  const aSteps = Math.max(50, Math.round(75 * sampleScale));
  const spiralTwist = (1 - easedBloom) * 2.15;
  const flutter = Math.sin(loopT * TWO_PI) * 0.016 * state.windStrength;
  const totalH = 2.08 * scale;

  engine.beginGrid(uSteps + 1, aSteps);
  for (let iu = 0; iu <= uSteps; iu++) {
    const u = iu / uSteps; // 0 = base inside calyx -> 1 = recurved acuminate 5-star tips
    // Classic narrow conical trumpet tube over lower 65%, flaring smoothly into chalice lip in top 35%
    const tubeR = (0.09 + u * 0.15 + Math.pow(u, 2.4) * 0.18) * scale;
    const bellT = clamp((u - 0.60) / 0.40, 0, 1);
    const chaliceFlare = Math.pow(bellT, 1.80) * (0.06 + easedBloom * 0.44) * ratio * scale;
    const hBase = u * totalH;

    for (let ia = 0; ia < aSteps; ia++) {
      const ang = (ia / aSteps) * TWO_PI;
      const twistedAng = ang * nLobes + spiralTwist * Math.pow(u, 1.25) * 1.45;
      const cosLobe = Math.cos(twistedAng);
      // Crisp origami pleat ribs up the horn + 5 sharp needle-like hooked Datura star-tails at the mouth!
      const starPeak = Math.pow(0.5 + 0.5 * cosLobe, 4.8);
      const pleatDepth = (0.022 + 0.055 * Math.pow(u, 1.2)) * scale;
      const pleatRib = cosLobe * pleatDepth;
      const tailExtend = starPeak * Math.pow(bellT, 1.70) * (0.05 + easedBloom * 0.34) * ratio * scale;

      const rad = tubeR + chaliceFlare + pleatRib + tailExtend;
      // Crisp outward/backward hook ONLY on the flared lip & needle tails (preserves long trumpet silhouette!)
      const rimRoll = Math.pow(Math.max(0, u - 0.80) / 0.20, 1.85) * (0.10 + 0.24 * starPeak) * easedBloom * scale;
      const hFinal = hBase - rimRoll + flutter * bellT * Math.cos(ang * 2) * scale;

      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const radX = basis.rx * ca + basis.fx * sa;
      const radY = basis.ry * ca + basis.fy * sa;
      const radZ = basis.rz * ca + basis.fz * sa;

      const wx = origin[0] + radX * rad + basis.ux * hFinal;
      const wy = origin[1] + radY * rad + basis.uy * hFinal;
      const wz = origin[2] + radZ * rad + basis.uz * hFinal;

      const ribTilt = -Math.sin(twistedAng) * (0.30 + 0.46 * bellT);
      const latX = -basis.rx * sa + basis.fx * ca;
      const latY = -basis.ry * sa + basis.fy * ca;
      const latZ = -basis.rz * sa + basis.fz * ca;
      // Outward radial normal along conical tube, tilting smoothly upward at flared trumpet rim
      const nx = radX * (0.95 - bellT * 0.34) + basis.ux * (-0.16 + bellT * 0.80) + latX * ribTilt;
      const ny = radY * (0.95 - bellT * 0.34) + basis.uy * (-0.16 + bellT * 0.80) + latY * ribTilt;
      const nz = radZ * (0.95 - bellT * 0.34) + basis.uz * (-0.16 + bellT * 0.80) + latZ * ribTilt;

      const proj = projectPoint(wx, wy, wz, cam);
      if (!proj) continue;

      const shade = computeShade(nx, ny, nz, cam, true);
      const isRib = cosLobe > 0.72 ? (cosLobe - 0.72) / 0.28 : 0;
      const isValley = cosLobe < -0.35 ? (-cosLobe - 0.35) / 0.65 : 0;
      const edgeProx = Math.max(u > 0.88 ? (u - 0.88) / 0.12 : 0, starPeak * bellT * 0.75);
      // Deep nocturnal purple-indigo tube & valleys -> glowing moonlit pearl ribs & hooked 5-star rim!
      const colorU = clamp(u * 0.84 + isRib * 0.16 - isValley * 0.18 * (1 - bellT * 0.35), 0.04, 1.0);
      let rgb = samplePetalColor(floral, colorU, shade, edgeProx);
      if (isRib > 0.25 && u > 0.30) {
        rgb = mixRgb(rgb, floral.edge, isRib * 0.32);
      }
      const mat = u < 0.26 ? MAT_THROAT : MAT_PETAL;
      const code = selectAsciiCode(mat, shade, edgeProx, u, isRib, Math.sin(u * 16 + ang * nLobes) * 0.25, 0, renderOpts);
      setDepthGridVertex(engine, iu, ia, proj, rgb, code, cam);
    }
  }
  engine.flushGrid(true);

  // 3. Five slender glowing stamens + long central stigma emerging cleanly inside the deep trumpet mouth
  if (easedBloom > 0.24) {
    drawStamens(
      engine,
      cam,
      [origin[0] + basis.ux * 1.18 * scale, origin[1] + basis.uy * 1.18 * scale, origin[2] + basis.uz * 1.18 * scale],
      basis,
      scale * 0.82,
      easedBloom * 0.38,
      5,
      floral,
      foliage,
      renderOpts,
      0.86,
      0.20
    );
  }

  const centerProj = projectPoint(
    origin[0] + basis.ux * 1.56 * scale,
    origin[1] + basis.uy * 1.56 * scale,
    origin[2] + basis.uz * 1.56 * scale,
    cam
  );
  if (centerProj) {
    engine.addGlowLight(
      centerProj.px,
      centerProj.py,
      floral.glow[0],
      floral.glow[1],
      floral.glow[2],
      cam.minDim * 0.38 * scale * glowScale,
      (0.45 + 0.55 * easedBloom) * glowScale
    );
  }
}

/**
 * Draw a spiraled unopened Datura trumpet bud on a side fork.
 */
function drawDaturaSideBud(engine, cam, attachPoint, azimuth, scale, floral, foliage, renderOpts, wSample) {
  const ca = Math.cos(azimuth);
  const sa = Math.sin(azimuth);
  const shootLen = 0.72 * scale;
  const budBase = [
    attachPoint[0] + ca * shootLen + wSample.wx * 0.08,
    attachPoint[1] + 0.56 * scale,
    attachPoint[2] + sa * shootLen,
  ];
  drawStemTube(
    engine,
    cam,
    (k) => [
      attachPoint[0] + (budBase[0] - attachPoint[0]) * Math.pow(k, 0.85),
      attachPoint[1] + (budBase[1] - attachPoint[1]) * Math.pow(k, 1.1) + Math.sin(k * Math.PI) * 0.08,
      attachPoint[2] + (budBase[2] - attachPoint[2]) * k,
    ],
    0.036 * scale,
    0.028 * scale,
    18,
    foliage,
    renderOpts
  );

  // Spiraled pleated conical moonflower bud emerging from tiny green calyx sheath
  const bBasis = buildLocalBasis(ca * 0.52, 0.84, sa * 0.52, 0);
  const budH = 0.92 * scale;
  engine.beginGrid(11, 16);
  for (let iu = 0; iu <= 10; iu++) {
    const u = iu / 10;
    const prof = u < 0.36 ? 0.08 + u * 0.24 : Math.sin(((u - 0.36) / 0.64) * Math.PI * 0.88) * 0.16 + (1 - u) * 0.14;
    for (let ia = 0; ia < 16; ia++) {
      const ang = (ia / 16) * TWO_PI;
      const twist = Math.cos(ang * 5 + u * 4.2);
      const rad = Math.max(0.012, prof + twist * 0.018 * (1 - u * 0.5)) * scale;
      const h = u * budH;
      const cA = Math.cos(ang);
      const sA = Math.sin(ang);
      const rx = bBasis.rx * cA + bBasis.fx * sA;
      const ry = bBasis.ry * cA + bBasis.fy * sA;
      const rz = bBasis.rz * cA + bBasis.fz * sA;
      const proj = projectPoint(
        budBase[0] + rx * rad + bBasis.ux * h,
        budBase[1] + ry * rad + bBasis.uy * h,
        budBase[2] + rz * rad + bBasis.uz * h,
        cam
      );
      if (!proj) continue;
      const shade = computeShade(rx, ry, rz, cam, true);
      const isCalyx = u < 0.36;
      const rgb = isCalyx
        ? mixRgb(foliage.leafDark, foliage.leafBright, shade)
        : samplePetalColor(floral, clamp(0.24 + u * 0.72, 0, 1), shade, twist > 0.6 ? 0.8 : 0.2);
      const code = selectAsciiCode(isCalyx ? MAT_LEAF : MAT_PETAL, shade, 0.2, u, twist > 0.65 ? 0.7 : 0, 0, 0, renderOpts);
      setDepthGridVertex(engine, iu, ia, proj, rgb, code, cam);
    }
  }
  engine.flushGrid(true);
}

/**
 * 10. LILY OF THE VALLEY (CONVALLARIA MAJALIS):
 * Single watertight 6-lobed scalloped nodding porcelain bell hanging beneath an arching raceme.
 */
function drawConvallariaBell(engine, cam, state, origin, downDir, scale, bloom, floral, sampleScale, renderOpts) {
  const bBasis = buildLocalBasis(downDir[0], downDir[1], downDir[2], 0);
  const easedBloom = bloom * bloom * (3 - 2 * bloom);
  const uSteps = Math.max(9, Math.round(13 * sampleScale));
  const aSteps = Math.max(16, Math.round(22 * sampleScale));
  const bellH = 1.02 * scale;
  const bellMaxR = 0.58 * scale;

  engine.beginGrid(uSteps + 1, aSteps);
  for (let iu = 0; iu <= uSteps; iu++) {
    const u = iu / uSteps; // 0 = rounded top shoulder -> 1 = scalloped 6-tooth bottom bell mouth
    // Classic plump Convallaria globose urn silhouette: rounded crown -> plump belly -> crisp 6-lobed recurved rim
    const baseProf = Math.sin(Math.pow(u, 0.54) * Math.PI * 0.82);
    const rimFlare = u > 0.70 ? Math.pow((u - 0.70) / 0.30, 1.40) * (0.05 + 0.26 * easedBloom) : 0;
    const h = u * bellH;

    for (let ia = 0; ia < aSteps; ia++) {
      const ang = (ia / aSteps) * TWO_PI;
      const tooth = Math.cos(ang * 6);
      const lobeFlare = u > 0.72 ? ((u - 0.72) / 0.28) * (0.07 + 0.16 * easedBloom) * (0.5 + 0.5 * tooth) : 0;
      const rad = bellMaxR * (Math.max(0.06, baseProf) * (0.74 + 0.26 * easedBloom) + rimFlare + lobeFlare);
      const hTooth = h + (u > 0.76 ? ((u - 0.76) / 0.24) * 0.11 * tooth * scale * easedBloom : 0);

      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const radX = bBasis.rx * ca + bBasis.fx * sa;
      const radY = bBasis.ry * ca + bBasis.fy * sa;
      const radZ = bBasis.rz * ca + bBasis.fz * sa;

      const wx = origin[0] + radX * rad + bBasis.ux * hTooth;
      const wy = origin[1] + radY * rad + bBasis.uy * hTooth;
      const wz = origin[2] + radZ * rad + bBasis.uz * hTooth;

      const nx = radX * 0.88 - bBasis.ux * (0.45 - u * 0.68);
      const ny = radY * 0.88 - bBasis.uy * (0.45 - u * 0.68);
      const nz = radZ * 0.88 - bBasis.uz * (0.45 - u * 0.68);

      const proj = projectPoint(wx, wy, wz, cam);
      if (!proj) continue;

      const shade = computeShade(nx, ny, nz, cam, true);
      const rgb = samplePetalColor(floral, clamp(0.32 + u * 0.66, 0, 1), shade, u > 0.82 ? 0.85 : 0.22);
      const code = selectAsciiCode(MAT_PETAL, shade, u > 0.84 ? 0.85 : 0.22, u, 0, 0, 0, renderOpts);
      setDepthGridVertex(engine, iu, ia, proj, rgb, code, cam);
    }
  }
  engine.flushGrid(true);

  // Warm golden-cream stamen clapper visible tucked inside the open bell mouth
  if (easedBloom > 0.30) {
    const clapperProj = projectPoint(
      origin[0] + bBasis.ux * bellH * 0.86,
      origin[1] + bBasis.uy * bellH * 0.86,
      origin[2] + bBasis.uz * bellH * 0.86,
      cam
    );
    if (clapperProj) {
      plotDepthPixel(engine, clapperProj, floral.pistil, 42, cam, -0.01);
    }
  }
}

/**
 * Tiny pointed translucent papery nodal bract at each Lily-of-the-Valley pedicel junction.
 */
function drawTinyBract(engine, cam, origin, dirAng, scale, foliage, renderOpts) {
  const ca = Math.cos(dirAng);
  const sa = Math.sin(dirAng);
  for (let i = 0; i <= 4; i++) {
    const u = i / 4;
    const p = projectPoint(
      origin[0] + ca * u * 0.17 * scale,
      origin[1] + u * 0.14 * scale,
      origin[2] + sa * u * 0.17 * scale,
      cam
    );
    if (!p) continue;
    const rgb = mixRgb(foliage.leafMid, foliage.leafBright, 0.45 + u * 0.45);
    plotDepthPixel(engine, p, rgb, u > 0.6 ? 46 : 44, cam, -0.01);
  }
}

/**
 * Render a lush 3-stem woodland clump of Lily of the Valley (Convallaria majalis):
 * 5 broad sweeping elliptical emerald leaves + 3 gracefully arching 3D flower racemes (~21 nodding bells!).
 */
function renderLilyOfValley(engine, cam, state, frameCtx, floral, foliage, wSample, renderOpts) {
  const bloomVal = clamp(frameCtx.bloom ?? state.bloom, 0, 1);
  const bellBase = Math.max(4, Math.min(12, Math.round(state.petalCount || 8)));
  const sampleScale = clamp(0.80 + state.density * 0.20, 0.78, 1.20);
  const curveMult = clamp(state.stemCurve ?? 0.45, 0, 1.5);
  const fg = clamp(state.foliageAmount ?? 1.0, 0, 1.5);

  const baseY = -2.22;

  // 1. Lush basal fan of 5-6 broad sweeping overlapping emerald leaves sheathing the woodland clump
  if (state.showStem && fg > 0.08) {
    const leafDefs = [
      { ox: -0.22, oz: -0.14, az: 2.68, elev: 1.14, len: 2.82, w: 0.56, droop: 0.36, twist: -0.28 },
      { ox: 0.14, oz: 0.14, az: 0.42, elev: 1.04, len: 2.58, w: 0.52, droop: 0.40, twist: 0.30 },
      { ox: -0.06, oz: -0.24, az: -1.42, elev: 1.18, len: 2.64, w: 0.50, droop: 0.32, twist: 0.22 },
      { ox: 0.24, oz: -0.06, az: -0.35, elev: 0.94, len: 2.28, w: 0.46, droop: 0.44, twist: -0.24 },
      { ox: -0.30, oz: 0.18, az: 1.85, elev: 0.98, len: 2.22, w: 0.44, droop: 0.42, twist: 0.26 },
      { ox: 0.04, oz: 0.24, az: 1.05, elev: 0.88, len: 1.92, w: 0.40, droop: 0.46, twist: -0.18 },
    ];
    const leafCount = Math.max(2, Math.min(leafDefs.length, Math.round(1.5 + fg * 3.5)));
    const leafSize = clamp(0.72 + fg * 0.28, 0.62, 1.22);
    for (let li = 0; li < leafCount; li++) {
      const ld = leafDefs[li];
      drawLeaf3D(
        engine,
        cam,
        [ld.ox, baseY + 0.06 + (li % 2) * 0.05, ld.oz],
        ld.az,
        ld.elev,
        ld.len * leafSize,
        ld.w * leafSize,
        ld.droop,
        foliage,
        renderOpts,
        0.92,
        wSample,
        { waveAmp: 0.14, twist: ld.twist, seed: li * 1.9 }
      );
    }
  }

  // 2. Three gracefully arching 3D flower racemes fanning around the leafy clump (~19-24 bells total!)
  const archSpanScale = 0.56 + curveMult * 0.72; // controllable stem arch bend!
  const racemes = state.showStem
    ? [
        // Hero tall main raceme arching gracefully rightward & slightly forward
        { bx: -0.38, bz: 0.04, az: 0.16, span: 2.10 * archSpanScale, height: 3.48, bells: bellBase, scMult: 1.06, bloomOff: 0.0 },
        // Mid companion raceme fanning gracefully leftward & back for lush 3D silhouette
        { bx: 0.18, bz: -0.18, az: 2.52, span: 1.86 * archSpanScale, height: 3.02, bells: Math.max(5, bellBase - 1), scMult: 0.96, bloomOff: -0.06 },
        // Front-angled lower delicate spray completing the garden bouquet depth
        { bx: -0.06, bz: 0.22, az: -0.95, span: 1.62 * archSpanScale, height: 2.52, bells: Math.max(4, bellBase - 2), scMult: 0.90, bloomOff: -0.12 },
      ]
    : [
        { bx: -0.42, bz: 0, az: 0.14, span: 2.0 * archSpanScale, height: 3.15, bells: bellBase, scMult: 1.12, bloomOff: 0.0 },
      ];

  for (let r = 0; r < racemes.length; r++) {
    const rc = racemes[r];
    const ca = Math.cos(rc.az);
    const sa = Math.sin(rc.az);
    const latX = -sa;
    const latZ = ca;

    const archCurve = (t) => {
      const swayX = t * t * wSample.wx * (0.24 - r * 0.04);
      const swayY = t * t * wSample.wy * 0.07;
      const forward = Math.pow(t, 1.44) * rc.span;
      const lateral = Math.sin(t * Math.PI) * 0.18 * (r === 1 ? -1 : 1);
      const x = rc.bx + ca * forward + latX * lateral + swayX;
      const y = baseY + Math.sin(t * Math.PI * (0.58 + 0.12 * clamp(curveMult, 0, 1.3))) * rc.height + swayY;
      const z = rc.bz + sa * forward + latZ * lateral;
      return [x, y, z];
    };

    if (state.showStem) {
      drawStemTube(engine, cam, archCurve, 0.050 - r * 0.005, 0.022, 54, foliage, renderOpts);
    }

    for (let i = 0; i < rc.bells; i++) {
      const frac = rc.bells === 1 ? 0.65 : i / (rc.bells - 1);
      const tNode = 0.30 + frac * 0.66;
      const pNode = archCurve(tNode);

      const sideSign = i % 2 === 0 ? 1 : -1;
      const sideOff = sideSign * (0.15 - frac * 0.04);
      const pedicelLen = (0.31 - frac * 0.11) * rc.scMult;
      const swayBell = Math.sin((frameCtx.loopT || 0) * TWO_PI + i * 0.9 + r * 2.1) * 0.042 * state.windStrength;

      const pBellTop = [
        pNode[0] + ca * 0.11 + latX * sideOff + swayBell,
        pNode[1] - pedicelLen,
        pNode[2] + sa * 0.11 + latZ * sideOff,
      ];

      if (state.showStem) {
        drawStemTube(
          engine,
          cam,
          (k) => [
            pNode[0] + (pBellTop[0] - pNode[0]) * Math.pow(k, 0.70),
            pNode[1] + (pBellTop[1] - pNode[1]) * Math.pow(k, 1.36),
            pNode[2] + (pBellTop[2] - pNode[2]) * k,
          ],
          0.017,
          0.013,
          9,
          foliage,
          renderOpts
        );
        if (fg > 0.25) {
          drawTinyBract(engine, cam, pNode, rc.az + sideSign * 0.6, rc.scMult, foliage, renderOpts);
        }
      }

      const bellScale = (0.37 - frac * 0.15) * rc.scMult * (state.petalRatio || 1.0);
      const localBloom = clamp((bloomVal + rc.bloomOff) * (1.16 - frac * 0.44), 0.08, 1.0);
      const downDir = [ca * 0.18 + latX * sideOff * 0.7 + swayBell * 1.2, -1.0, sa * 0.18 + latZ * sideOff * 0.7];

      drawConvallariaBell(engine, cam, state, pBellTop, downDir, bellScale, localBloom, floral, sampleScale * 0.78, renderOpts);

      if (i % 3 === 0) {
        const gp = projectPoint(pBellTop[0], pBellTop[1] - bellScale * 0.45, pBellTop[2], cam);
        if (gp) {
          engine.addGlowLight(
            gp.px,
            gp.py,
            floral.glow[0],
            floral.glow[1],
            floral.glow[2],
            cam.minDim * 0.15,
            (r === 0 ? 0.30 : 0.20) * localBloom
          );
        }
      }
    }
  }
}

/**
 * Sculpted dark forest-floor mossy hummock grounding the mycoheterotrophic Ghost Flower colony.
 */
function drawForestMound(engine, cam, baseY, radiusX, radiusZ, isMono, floral, renderOpts) {
  const mossDark = isMono ? [16, 44, 34] : [14, 26, 28];
  const mossMid = isMono ? [34, 88, 66] : [30, 56, 52];
  const mossLight = isMono ? [70, 146, 112] : [58, 96, 86];
  const mistRim = mixRgb(mossLight, floral.bright, 0.35);

  const rSteps = 9;
  const aSteps = 32;
  engine.beginGrid(rSteps + 1, aSteps);
  for (let ir = 0; ir <= rSteps; ir++) {
    const u = ir / rSteps; // 0 = center crown -> 1 = irregular mossy skirt
    const domeH = Math.cos(u * Math.PI * 0.5) * 0.38;
    for (let ia = 0; ia < aSteps; ia++) {
      const ang = (ia / aSteps) * TWO_PI;
      const organic = 1 + Math.sin(ang * 3 + 0.6) * 0.14 + Math.cos(ang * 5 - 0.8) * 0.08;
      const rx = u * radiusX * organic;
      const rz = u * radiusZ * organic;
      const hBump = Math.sin(ang * 4 + u * 6.0) * 0.045 * (1 - u * 0.5);

      const wx = Math.cos(ang) * rx;
      const wy = baseY - 0.14 + domeH + hBump;
      const wz = Math.sin(ang) * rz;

      const proj = projectPoint(wx, wy, wz, cam);
      if (!proj) continue;

      const shade = computeShade(Math.cos(ang) * u * 0.65, 0.82, Math.sin(ang) * u * 0.65, cam, false);
      let rgb =
        shade < 0.5
          ? mixRgb(mossDark, mossMid, shade * 2)
          : mixRgb(mossMid, mossLight, (shade - 0.5) * 2);
      if (u < 0.42) rgb = mixRgb(rgb, mistRim, (0.42 - u) * 0.45);
      const code = selectAsciiCode(MAT_LEAF, shade * 0.72, u > 0.82 ? 0.6 : 0.1, u, 0, Math.sin(ang * 7 + u * 9) * 0.4, 0, renderOpts);
      setDepthGridVertex(engine, ir, ia, proj, rgb, code, cam);
    }
  }
  engine.flushGrid(true);
}

/**
 * 11. GHOST FLOWER (MONOTROPA UNIFLORA — INDIAN PIPE / GHOST PIPE):
 * Sculpted translucent waxy lantern bell with 4 cupped shoulder sepal-bracts, 6 overlapping spoon-cupped
 * translucent petals with dusky tips & midribs, grooved dark-indigo ovary & 8 drooping smoky stamens!
 */
function drawGhostBell(engine, cam, state, origin, downDir, scale, bloom, floral, sampleScale, renderOpts) {
  const bBasis = buildLocalBasis(downDir[0], downDir[1], downDir[2], 0);
  const easedBloom = bloom * bloom * (3 - 2 * bloom);
  const ratio = state.petalRatio || 1.0;

  // 1. Grooved 5-lobed dark indigo-charcoal ovary dome + ring of 8 drooping smoky stamens inside bell mouth
  const coreH = 0.66 * scale;
  const coreR = 0.19 * scale;
  engine.beginGrid(8, 15);
  for (let iu = 0; iu <= 7; iu++) {
    const u = iu / 7;
    const h = (0.14 + u * coreH) * scale;
    for (let ia = 0; ia < 15; ia++) {
      const ang = (ia / 15) * TWO_PI;
      const flute = 1 + Math.cos(ang * 5) * 0.16;
      const rad = Math.sin(u * Math.PI * 0.95) * coreR * flute;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const radX = bBasis.rx * ca + bBasis.fx * sa;
      const radY = bBasis.ry * ca + bBasis.fy * sa;
      const radZ = bBasis.rz * ca + bBasis.fz * sa;
      const wx = origin[0] + radX * rad + bBasis.ux * h;
      const wy = origin[1] + radY * rad + bBasis.uy * h;
      const wz = origin[2] + radZ * rad + bBasis.uz * h;
      const proj = projectPoint(wx, wy, wz, cam);
      if (!proj) continue;
      const shade = computeShade(radX, radY, radZ, cam, false);
      const rgb = mixRgb(floral.throat, floral.pistil, shade * 0.72);
      const code = selectAsciiCode(MAT_ANTHER, shade, 0, u, 0, 0, 0, renderOpts);
      setDepthGridVertex(engine, iu, ia, proj, rgb, code, cam);
    }
  }
  engine.flushGrid(true);

  // 8 drooping smoky stamens ringing the fluted ovary with pale glowing tips
  for (let st = 0; st < 8; st++) {
    const ang = (st / 8) * TWO_PI + 0.3;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const radX = bBasis.rx * ca + bBasis.fx * sa;
    const radY = bBasis.ry * ca + bBasis.fy * sa;
    const radZ = bBasis.rz * ca + bBasis.fz * sa;
    for (let k = 1; k <= 5; k++) {
      const u = k / 5;
      const sr = (0.14 + u * 0.12 * easedBloom) * scale;
      const sh = (0.28 + u * 0.60) * scale;
      const proj = projectPoint(
        origin[0] + radX * sr + bBasis.ux * sh,
        origin[1] + radY * sr + bBasis.uy * sh,
        origin[2] + radZ * sr + bBasis.uz * sh,
        cam
      );
      if (!proj) continue;
      const rgb = k === 5 ? floral.pistil : floral.pistilShadow;
      plotDepthPixel(engine, proj, rgb, k === 5 ? 64 : 58, cam, -0.01);
    }
  }

  // 2. Four outer cupped waxy shoulder sepal-bracts cradling the upper bell crown
  for (let sb = 0; sb < 4; sb++) {
    const ang = (sb / 4) * TWO_PI + 0.55;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const radX = bBasis.rx * ca + bBasis.fx * sa;
    const radY = bBasis.ry * ca + bBasis.fy * sa;
    const radZ = bBasis.rz * ca + bBasis.fz * sa;
    const latX = -bBasis.rx * sa + bBasis.fx * ca;
    const latY = -bBasis.ry * sa + bBasis.fy * ca;
    const latZ = -bBasis.rz * sa + bBasis.fz * ca;

    engine.beginGrid(7, 6);
    for (let iu = 0; iu <= 6; iu++) {
      const u = iu / 6;
      const hw = Math.sin(Math.pow(u, 0.55) * Math.PI * 0.94) * 0.22 * scale;
      const rCenter = (0.14 + Math.sin(u * Math.PI * 0.75) * 0.24 + u * 0.14) * scale;
      const hCenter = (-0.04 + u * 0.68) * scale;
      for (let iv = 0; iv <= 5; iv++) {
        const v = (iv / 5) * 2 - 1;
        const wrap = v * 0.58;
        const wx = origin[0] + radX * (rCenter - (1 - Math.cos(wrap)) * hw * 0.38) + latX * Math.sin(wrap) * hw + bBasis.ux * hCenter;
        const wy = origin[1] + radY * (rCenter - (1 - Math.cos(wrap)) * hw * 0.38) + latY * Math.sin(wrap) * hw + bBasis.uy * hCenter;
        const wz = origin[2] + radZ * (rCenter - (1 - Math.cos(wrap)) * hw * 0.38) + latZ * Math.sin(wrap) * hw + bBasis.uz * hCenter;
        const proj = projectPoint(wx, wy, wz, cam);
        if (!proj) continue;
        const shade = computeShade(radX, radY, radZ, cam, true);
        let rgb = samplePetalColor(floral, clamp(0.18 + u * 0.62, 0, 1), shade, Math.abs(v));
        if (u > 0.78) rgb = mixRgb(rgb, floral.throat, 0.42);
        const code = selectAsciiCode(MAT_PETAL, shade * 0.92, Math.abs(v), u, 0, 0, 0, renderOpts);
        setDepthGridVertex(engine, iu, iv, proj, rgb, code, cam);
      }
    }
    engine.flushGrid(false);
  }

  // 3. Six elongated overlapping spoon-cupped translucent waxy lantern petals flaring gracefully at frosted tips
  const petals = Math.max(5, Math.min(8, Math.round(state.petalCount || 6)));
  const uSteps = Math.max(12, Math.round(18 * sampleScale));
  const vSteps = Math.max(7, Math.round(10 * sampleScale));
  const petalLen = 1.24 * scale;
  const maxHalfW = 0.30 * ratio * scale;

  for (let p = 0; p < petals; p++) {
    const ang = (p / petals) * TWO_PI + 0.15;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const radX = bBasis.rx * ca + bBasis.fx * sa;
    const radY = bBasis.ry * ca + bBasis.fy * sa;
    const radZ = bBasis.rz * ca + bBasis.fz * sa;
    const latX = -bBasis.rx * sa + bBasis.fx * ca;
    const latY = -bBasis.ry * sa + bBasis.fy * ca;
    const latZ = -bBasis.rz * sa + bBasis.fz * ca;
    const layerOff = (p % 2 === 0 ? 0.0 : 0.036) * scale;

    engine.beginGrid(uSteps + 1, vSteps + 1);
    for (let iu = 0; iu <= uSteps; iu++) {
      const u = iu / uSteps;
      // Narrow translucent claw swelling into a plump waxy spoon-cupped petal with notched frosted tip
      const wEnv = Math.sin(Math.pow(u, 0.58) * Math.PI * 0.94);
      const halfW = maxHalfW * Math.pow(Math.max(0.10, wEnv), 0.56);

      // Sculpted waxy chalice curve: round lantern belly -> subtle waist -> graceful flared frosted mouth!
      const lanternBelly = Math.sin(u * Math.PI * 0.80) * 0.25 * scale;
      const tipFlare = Math.pow(Math.max(0, u - 0.52) / 0.48, 1.85) * (0.06 + easedBloom * 0.38) * scale;
      const rCenter = 0.13 * scale + layerOff + lanternBelly + tipFlare;
      const hCenter = u * petalLen * (1.0 - easedBloom * 0.06);

      for (let iv = 0; iv <= vSteps; iv++) {
        const v = (iv / vSteps) * 2 - 1;
        const absV = Math.abs(v);
        const wrap = v * 0.66;
        const arcLat = Math.sin(wrap) * halfW * 1.08;
        const arcIn = (1 - Math.cos(wrap)) * halfW * 0.44;
        // Subtle glossy central petal keel ridge
        const keel = (1 - absV) * (1 - absV) * 0.025 * scale;

        const rFinal = Math.max(0.05, rCenter - arcIn + keel);
        const wx = origin[0] + radX * rFinal + latX * arcLat + bBasis.ux * hCenter;
        const wy = origin[1] + radY * rFinal + latY * arcLat + bBasis.uy * hCenter;
        const wz = origin[2] + radZ * rFinal + latZ * arcLat + bBasis.uz * hCenter;

        const nx = radX * Math.cos(wrap) + latX * Math.sin(wrap) + bBasis.ux * (u - 0.52) * 0.42;
        const ny = radY * Math.cos(wrap) + latY * Math.sin(wrap) + bBasis.uy * (u - 0.52) * 0.42;
        const nz = radZ * Math.cos(wrap) + latZ * Math.sin(wrap) + bBasis.uz * (u - 0.52) * 0.42;

        const proj = projectPoint(wx, wy, wz, cam);
        if (!proj) continue;

        const shade = computeShade(nx, ny, nz, cam, true);
        let rgb = samplePetalColor(floral, clamp(0.28 + u * 0.70, 0, 1), shade, Math.max(absV * 0.85, u > 0.85 ? 0.9 : 0));
        // Characteristic Monotropa uniflora dusky charcoal-violet ink flecks & darkened wax rim
        if (u > 0.58 && Math.sin(u * 40 + p * 4.3) * Math.cos(v * 16) > 0.80) {
          rgb = mixRgb(rgb, floral.throat, 0.58);
        }
        const isVein = absV < 0.14 ? 0.55 : 0;
        const code = selectAsciiCode(MAT_PETAL, shade, absV, u, isVein, 0, 0, renderOpts);
        setDepthGridVertex(engine, iu, iv, proj, rgb, code, cam);
      }
    }
    engine.flushGrid(false);
  }
}

/**
 * Draw a 3D cupped lanceolate waxy dragon-scale bract hugging and flaring delicately off a Ghost Pipe stalk.
 */
function drawGhostScale(engine, cam, origin, tangent, azimuth, scale, ghostFoliage, floral, renderOpts) {
  const sBasis = buildLocalBasis(tangent[0], tangent[1], tangent[2], azimuth);
  const uSteps = 7;
  const vSteps = 6;
  const bractLen = 0.52 * scale;
  const maxHW = 0.155 * scale;

  engine.beginGrid(uSteps + 1, vSteps + 1);
  for (let iu = 0; iu <= uSteps; iu++) {
    const u = iu / uSteps;
    // Broad clasping lanceolate base tapering to a graceful pointed dusky tip
    const hw = Math.sin(Math.pow(u, 0.48) * Math.PI * 0.96) * maxHW * (1 - u * 0.35);
    const out = (0.068 + Math.pow(u, 1.45) * 0.185) * scale;
    const up = u * bractLen;

    for (let iv = 0; iv <= vSteps; iv++) {
      const v = (iv / vSteps) * 2 - 1;
      const absV = Math.abs(v);
      // Cupped around the stem curvature at the base, flattening subtly at the acuminate tip
      const wrap = v * (0.85 - u * 0.42);
      const lat = Math.sin(wrap) * hw * 1.15;
      const cupBack = (1 - Math.cos(wrap)) * hw * 0.55;

      const rFin = Math.max(0.03, out - cupBack);
      const wx = origin[0] + sBasis.rx * rFin + sBasis.fx * lat + sBasis.ux * up;
      const wy = origin[1] + sBasis.ry * rFin + sBasis.fy * lat + sBasis.uy * up;
      const wz = origin[2] + sBasis.rz * rFin + sBasis.fz * lat + sBasis.uz * up;

      const nx = sBasis.rx * Math.cos(wrap) + sBasis.fx * Math.sin(wrap) + sBasis.ux * 0.18;
      const ny = sBasis.ry * Math.cos(wrap) + sBasis.fy * Math.sin(wrap) + sBasis.uy * 0.18;
      const nz = sBasis.rz * Math.cos(wrap) + sBasis.fz * Math.sin(wrap) + sBasis.uz * 0.18;

      const proj = projectPoint(wx, wy, wz, cam);
      if (!proj) continue;

      const shade = computeShade(nx, ny, nz, cam, true);
      let rgb =
        shade < 0.45
          ? mixRgb(ghostFoliage.stemDark, ghostFoliage.stemMid, shade / 0.45)
          : mixRgb(ghostFoliage.stemMid, ghostFoliage.stemBright, (shade - 0.45) / 0.55);
      // Iconic translucent dusky charcoal-violet tip & edge bruising of Ghost Pipe scale-bracts
      if (u > 0.72) rgb = mixRgb(rgb, floral.throat, ((u - 0.72) / 0.28) * 0.52);
      const code = selectAsciiCode(MAT_LEAF, shade, absV, u, absV < 0.18 ? 0.4 : 0, 0, 0, renderOpts);
      setDepthGridVertex(engine, iu, iv, proj, rgb, code, cam);
    }
  }
  engine.flushGrid(false);
}

/**
 * Render an enchanting 6-pipe chlorophyll-free Ghost Flower (Monotropa uniflora) colony
 * rising from a sculpted dark mossy woodland mound, clad in spiraling 3D waxy scale-bracts,
 * hanging sculpted lantern bells, and drifting bioluminescent spectral spore motes!
 */
function renderGhostFlower(engine, cam, state, frameCtx, floral, foliage, wSample, renderOpts) {
  const bloomVal = clamp(frameCtx.bloom ?? state.bloom, 0, 1);
  const sampleScale = clamp(0.80 + state.density * 0.20, 0.76, 1.18);
  const curveMult = clamp(state.stemCurve ?? 0.45, 0, 1.5);
  const fg = clamp(state.foliageAmount ?? 1.0, 0, 1.5);
  const isMono = state.colorMode === 'mono' || state.palette === 'mono';

  // Translucent waxy pearl-white stalk palette (zero green chlorophyll!)
  const ghostFoliage = {
    stemDark: floral.shadow,
    stemMid: floral.mid,
    stemBright: floral.edge,
    leafDark: floral.shadow,
    leafMid: floral.bright,
    leafBright: floral.edge,
  };

  const baseY = -2.14;

  // 1. Sculpted mossy dark forest-floor hummock grounding the mycoheterotrophic colony
  if (state.showStem && fg > 0.05) {
    const moundScale = clamp(0.75 + fg * 0.25, 0.65, 1.18);
    drawForestMound(engine, cam, baseY, 1.52 * moundScale, 1.24 * moundScale, isMono, floral, renderOpts);
  }

  // 2. Lush 6-pipe asymmetric colony (1 tall central hero + 3 flanking medium pipes + 2 curled baby crooks!)
  const pipes = state.showStem
    ? [
        { bx: -0.06, bz: 0.06, height: 3.30, hookDir: 0.22, headScale: 1.00, bloomOff: 0.0, leanDir: 0.35, leanMag: 0.24, scales: 10 },
        { bx: -0.84, bz: -0.18, height: 2.66, hookDir: 2.52, headScale: 0.82, bloomOff: -0.08, leanDir: 2.75, leanMag: 0.36, scales: 8 },
        { bx: 0.76, bz: -0.22, height: 2.46, hookDir: -0.48, headScale: 0.78, bloomOff: -0.12, leanDir: -0.30, leanMag: 0.34, scales: 8 },
        { bx: -0.26, bz: -0.66, height: 2.26, hookDir: -1.82, headScale: 0.72, bloomOff: -0.16, leanDir: -1.65, leanMag: 0.30, scales: 7 },
        // Emerging baby Ghost Pipe crooks hugging low near the mossy forest floor!
        { bx: 0.56, bz: 0.44, height: 1.48, hookDir: 0.92, headScale: 0.56, bloomOff: -0.34, leanDir: 0.75, leanMag: 0.26, scales: 5 },
        { bx: -0.62, bz: 0.46, height: 1.24, hookDir: 2.08, headScale: 0.50, bloomOff: -0.42, leanDir: 2.25, leanMag: 0.24, scales: 5 },
      ]
    : [{ bx: 0, bz: 0, height: 0, hookDir: 0.25, headScale: 1.15, bloomOff: 0, leanDir: 0, leanMag: 0, scales: 0 }];

  for (let p = 0; p < pipes.length; p++) {
    const pipe = pipes[p];
    const hc = Math.cos(pipe.hookDir);
    const hs = Math.sin(pipe.hookDir);
    const lc = Math.cos(pipe.leanDir);
    const ls = Math.sin(pipe.leanDir);
    const localBloom = clamp(bloomVal + pipe.bloomOff, 0.06, 1.0);

    if (!state.showStem) {
      drawGhostBell(engine, cam, state, [0, 0.45, 0], [0.18, -1.0, 0.08], pipe.headScale, localBloom, floral, sampleScale, renderOpts);
      continue;
    }

    const hookR = 0.34 * pipe.headScale;
    const straightTopY = baseY + pipe.height - hookR * 1.08;
    const sBend = pipe.leanMag * (0.45 + curveMult * 0.85);

    // Organic translucent serpentine stalk rising from mossy floor & curving into iconic 165° shepherd's crook
    const pipeCurve = (t) => {
      const swayX = t * t * wSample.wx * (0.16 * pipe.headScale);
      const swayY = t * t * wSample.wy * 0.04;
      const sX = lc * Math.sin(Math.min(t / 0.72, 1) * Math.PI * 0.85) * sBend;
      const sZ = ls * Math.sin(Math.min(t / 0.72, 1) * Math.PI * 0.85) * sBend;
      if (t <= 0.72) {
        const u = t / 0.72;
        const wiggle = Math.sin(u * Math.PI * 2.0 + p * 1.4) * 0.045 * curveMult;
        return [
          pipe.bx + sX + hc * u * 0.14 * pipe.headScale - hs * wiggle + swayX,
          baseY + (straightTopY - baseY) * u + swayY,
          pipe.bz + sZ + hs * u * 0.14 * pipe.headScale + hc * wiggle,
        ];
      }
      const u = (t - 0.72) / 0.28;
      const arcAng = Math.PI - u * Math.PI * 0.96;
      const topS = Math.sin(Math.PI * 0.85) * sBend;
      const cx = pipe.bx + lc * topS + hc * (0.14 * pipe.headScale + hookR) + swayX;
      const cy = straightTopY + swayY;
      const cz = pipe.bz + ls * topS + hs * (0.14 * pipe.headScale + hookR);
      return [
        cx + hc * Math.cos(arcAng) * hookR,
        cy + Math.sin(arcAng) * hookR * 1.18,
        cz + hs * Math.cos(arcAng) * hookR,
      ];
    };

    drawStemTube(engine, cam, pipeCurve, 0.090 * pipe.headScale, 0.072 * pipe.headScale, 50, ghostFoliage, renderOpts, {
      nodeTs: [0.22, 0.44, 0.64],
      nodeBulge: 0.16,
      knotWobble: 0.06,
    });

    // Densely spiraling 3D cupped lanceolate waxy dragon-scale bracts cladding each translucent stalk!
    const numScales = fg > 0.08 ? Math.max(2, Math.round(pipe.scales * clamp(0.45 + fg * 0.60, 0.35, 1.35))) : 0;
    for (let s = 0; s < numScales; s++) {
      const ts = 0.09 + (s / Math.max(1, numScales - 1)) * 0.63;
      const sp = pipeCurve(ts);
      const spNext = pipeCurve(Math.min(0.75, ts + 0.03));
      const tang = [spNext[0] - sp[0], spNext[1] - sp[1], spNext[2] - sp[2]];
      drawGhostScale(engine, cam, sp, tang, pipe.hookDir + s * 2.39996, pipe.headScale * (1.05 - ts * 0.25), ghostFoliage, floral, renderOpts);
    }

    // Hanging sculpted translucent lantern bell suspended from the shepherd's-crook tip
    const tip = pipeCurve(1.0);
    const prevTip = pipeCurve(0.95);
    const downDir = [
      tip[0] - prevTip[0] + hc * 0.06,
      Math.min(-0.52, tip[1] - prevTip[1]),
      tip[2] - prevTip[2] + hs * 0.06,
    ];

    drawGhostBell(engine, cam, state, tip, downDir, pipe.headScale, localBloom, floral, sampleScale * (p === 0 ? 0.94 : p < 4 ? 0.76 : 0.62), renderOpts);

    // Soft eerie bioluminescent cyan-pearl spectral aura around each lantern
    const gp = projectPoint(tip[0], tip[1] - 0.44 * pipe.headScale, tip[2], cam);
    if (gp) {
      engine.addGlowLight(
        gp.px,
        gp.py,
        floral.glow[0],
        floral.glow[1],
        floral.glow[2],
        cam.minDim * (p === 0 ? 0.36 : p < 4 ? 0.22 : 0.14),
        (p === 0 ? 0.64 : p < 4 ? 0.34 : 0.20) * (0.45 + 0.55 * localBloom)
      );
    }
  }

  // 3. Subtle drifting bioluminescent woodland spore motes circling the Ghost Flower colony
  const loopT = ((frameCtx.loopT || 0) % 1 + 1) % 1;
  const moteChars = [46, 183, 42, 43]; // '.', '·', '*', '+'
  for (let m = 0; m < 16; m++) {
    const seed = (m * 0.61803398875) % 1;
    const phase = (loopT + seed) % 1;
    const env = Math.sin(phase * Math.PI);
    if (env < 0.18) continue;
    const ang = (m / 16) * TWO_PI + phase * 1.4 + Math.sin(phase * TWO_PI + m) * 0.25;
    const rad = 0.68 + ((m * 29) % 10) / 10 * 1.25;
    const mx = Math.cos(ang) * rad;
    const my = baseY + 0.35 + phase * 3.15;
    const mz = Math.sin(ang) * rad;
    const mp = projectPoint(mx, my, mz, cam);
    if (!mp) continue;
    const lum = 0.35 + 0.65 * env;
    const rgb = mixRgb(floral.mid, floral.edge, env);
    engine.plotPixel(mp.px, mp.py, mp.depth, (rgb[0] * lum) | 0, (rgb[1] * lum) | 0, (rgb[2] * lum) | 0, moteChars[m % moteChars.length]);
  }
}

/**
 * 12. CRAVO (DIANTHUS CARYOPHYLLUS — PORTUGUESE CARNATION / CRAVO VERMELHO):
 * Signature upright cylindrical green calyx tube + epicalyx bracts gripping a lush hemispherical
 * pom-pom of 30-42 densely ruffled, deeply pinked/serrated zig-zag crimson carnation petals!
 */
export function drawCravoHead(engine, cam, state, headOpts) {
  const {
    origin,
    basis,
    scale = 1.0,
    bloom = 0.90,
    floral,
    foliage,
    sampleScale = 1.0,
    loopT = 0,
    petalCountOverride = null,
    layersOverride = null,
    glowScale = 1.0,
  } = headOpts;

  const renderOpts = {
    rampMode: state.rampMode,
    customRamp: state.customRamp,
    contrast: state.contrast,
    invert: state.invert,
  };

  const easedBloom = bloom * bloom * (3 - 2 * bloom);
  const ratio = state.petalRatio || 1.0;

  // 1. Signature plumper cylindrical green carnation calyx cup + 5 pointed rim teeth + basal epicalyx bracts
  const tubeH = 0.62 * scale;
  const tubeBottomY = -0.34 * scale;
  const calU = 8;
  const calA = 20;
  engine.beginGrid(calU + 1, calA);
  for (let iu = 0; iu <= calU; iu++) {
    const u = iu / calU;
    const belly = Math.sin(u * Math.PI) * 0.08 * scale;
    const rad = (0.17 + u * 0.10) * scale + belly;
    for (let ia = 0; ia < calA; ia++) {
      const ang = (ia / calA) * TWO_PI;
      const tooth = Math.pow(0.5 + 0.5 * Math.cos(ang * 5), 2.2);
      const h = tubeBottomY + u * tubeH + (u > 0.78 ? ((u - 0.78) / 0.22) * 0.14 * tooth * scale : 0);
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const radX = basis.rx * ca + basis.fx * sa;
      const radY = basis.ry * ca + basis.fy * sa;
      const radZ = basis.rz * ca + basis.fz * sa;

      const wx = origin[0] + radX * rad + basis.ux * h;
      const wy = origin[1] + radY * rad + basis.uy * h;
      const wz = origin[2] + radZ * rad + basis.uz * h;
      const proj = projectPoint(wx, wy, wz, cam);
      if (!proj) continue;

      const shade = computeShade(radX, radY * 0.2, radZ, cam, false);
      const rgb = shade < 0.5 ? mixRgb(foliage.leafDark, foliage.leafMid, shade * 2) : mixRgb(foliage.leafMid, foliage.leafBright, (shade - 0.5) * 2);
      const code = selectAsciiCode(MAT_LEAF, shade, 0.15, u, 0, 0, 0, renderOpts);
      setDepthGridVertex(engine, iu, ia, proj, rgb, code, cam);
    }
  }
  engine.flushGrid(true);

  // Small overlapping epicalyx bracts clasping the very base of the green calyx tube
  drawCalyx(
    engine,
    cam,
    [origin[0] + basis.ux * (tubeBottomY + 0.04 * scale), origin[1] + basis.uy * (tubeBottomY + 0.04 * scale), origin[2] + basis.uz * (tubeBottomY + 0.04 * scale)],
    basis,
    scale * 0.72,
    foliage,
    renderOpts,
    4
  );

  // 2. Tall, lush, volumetric 3D carnation pom-pom dome (not a flat umbrella!)
  const GOLDEN_ANGLE = 2.399963229728653;
  const layers = Math.max(2, Math.min(4, layersOverride ?? state.layers));
  const basePetals = petalCountOverride ?? state.petalCount;
  const totalPetals = Math.max(22, Math.min(46, Math.round(basePetals * (1.35 + layers * 0.72))));
  const crownBaseY = tubeBottomY + tubeH * 0.76;

  for (let i = 0; i < totalPetals; i++) {
    const frac = i / Math.max(1, totalPetals - 1); // 0 = tall puffy center crest -> 1 = curled lower outer skirt
    const ang = i * GOLDEN_ANGLE;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);

    const radX = basis.rx * ca + basis.fx * sa;
    const radY = basis.ry * ca + basis.fy * sa;
    const radZ = basis.rz * ca + basis.fz * sa;
    const latX = -basis.rx * sa + basis.fx * ca;
    const latY = -basis.ry * sa + basis.fy * ca;
    const latZ = -basis.rz * sa + basis.fz * ca;

    const ringBloom = clamp(easedBloom * 1.15 - (1 - frac) * 0.25, 0.06, 1.0);
    const baseR = (0.03 + Math.pow(frac, 0.95) * 0.16) * scale;
    const tierLift = Math.pow(1 - frac, 0.85) * 0.34 * scale;
    const petalLen = (0.84 + frac * 0.24) * scale;
    const maxHalfW = (0.30 + frac * 0.26) * ratio * scale;
    const openPitch = 0.06 + Math.pow(frac, 1.15) * (0.20 + ringBloom * 0.94);
    const flutter = Math.sin(loopT * TWO_PI + i * 1.4) * 0.02 * state.windStrength;

    const uSteps = Math.max(9, Math.round(12 * sampleScale));
    const vSteps = Math.max(9, Math.round(12 * sampleScale));

    engine.beginGrid(uSteps + 1, vSteps + 1);
    for (let iu = 0; iu <= uSteps; iu++) {
      const u = iu / uSteps;
      // Fan-shaped wedge carnation petal: narrow claw in calyx -> broadest right near the serrated outer edge!
      const fanWidth = Math.pow(u, 0.56) * (u > 0.92 ? 1 - (u - 0.92) / 0.08 * 0.22 : 1);
      const halfW = maxHalfW * fanWidth;

      for (let iv = 0; iv <= vSteps; iv++) {
        const v = (iv / vSteps) * 2 - 1;
        const absV = Math.abs(v);

        // Signature jagged pinked / serrated zig-zag carnation edge teeth!
        const sawPhase = ((v * 3.5 + 10) % 1);
        const zigZag = Math.abs(sawPhase - 0.5) * 2; // 0..1 sharp triangle teeth
        const serrateReach = 1 - (u > 0.68 ? ((u - 0.68) / 0.32) * (1 - zigZag) * 0.20 : 0);
        const uEff = u * serrateReach;

        const pitch = openPitch * Math.pow(uEff, 0.72) + flutter;
        const rCenter = baseR + uEff * petalLen * Math.sin(pitch);
        const hCenter = crownBaseY + tierLift + uEff * petalLen * Math.cos(pitch);

        // Deep 3D carnation frill & crumpled pleating waves along the broad outer margin
        const frillWave = Math.sin(v * 11.5 + i * 1.7) * uEff * uEff * 0.15 * scale;
        const cupFold = (absV * absV - 0.25) * halfW * 0.24;

        const upPerpX = basis.ux * Math.sin(pitch) - radX * Math.cos(pitch);
        const upPerpY = basis.uy * Math.sin(pitch) - radY * Math.cos(pitch);
        const upPerpZ = basis.uz * Math.sin(pitch) - radZ * Math.cos(pitch);

        const wx = origin[0] + radX * rCenter + basis.ux * hCenter + latX * (v * halfW) + upPerpX * (frillWave + cupFold);
        const wy = origin[1] + radY * rCenter + basis.uy * hCenter + latY * (v * halfW) + upPerpY * (frillWave + cupFold);
        const wz = origin[2] + radZ * rCenter + basis.uz * hCenter + latZ * (v * halfW) + upPerpZ * (frillWave + cupFold);

        const ruffleSlope = Math.cos(v * 11.5 + i * 1.7) * 0.55 * uEff;
        const nx = upPerpX + latX * ruffleSlope + radX * 0.25;
        const ny = upPerpY + latY * ruffleSlope + radY * 0.25;
        const nz = upPerpZ + latZ * ruffleSlope + radZ * 0.25;

        const proj = projectPoint(wx, wy, wz, cam);
        if (!proj) continue;

        const ao = 0.34 + 0.66 * clamp(u * 0.72 + frac * 0.32, 0, 1);
        const shade = clamp(computeShade(nx, ny, nz, cam, true) * ao, 0.06, 1.0);
        const rimEdge = Math.max(absV * 0.8, u > 0.80 ? (u - 0.80) / 0.20 : 0);
        const rgb = samplePetalColor(floral, clamp(u * 0.88 + frac * 0.12, 0, 1), shade, rimEdge);

        const mat = u < 0.18 && frac < 0.45 ? MAT_THROAT : MAT_PETAL;
        const code = selectAsciiCode(mat, shade, rimEdge, u, 0, Math.sin(v * 14 + i) * 0.4, 0, renderOpts);
        setDepthGridVertex(engine, iu, iv, proj, rgb, code, cam);
      }
    }
    engine.flushGrid(false);
  }

  const centerProj = projectPoint(
    origin[0] + basis.ux * (crownBaseY + 0.55 * scale),
    origin[1] + basis.uy * (crownBaseY + 0.55 * scale),
    origin[2] + basis.uz * (crownBaseY + 0.55 * scale),
    cam
  );
  if (centerProj) {
    engine.addGlowLight(
      centerProj.px,
      centerProj.py,
      floral.glow[0],
      floral.glow[1],
      floral.glow[2],
      cam.minDim * 0.34 * scale * glowScale,
      (0.48 + 0.48 * easedBloom) * glowScale
    );
  }
}

/**
 * Deterministic periodic floating 3D ASCII hearts (♥) for live + seamless GIF loops.
 */
export function renderFloatingHearts(engine, cam, state, frameCtx, opts = {}) {
  if (!state.showHearts) return;

  const count = opts.count ?? 12;
  const radiusMin = opts.radiusMin ?? 1.25;
  const radiusSpan = opts.radiusSpan ?? 1.25;
  const yStart = opts.yStart ?? -1.35;
  const ySpan = opts.ySpan ?? 3.1;
  const loopT = ((frameCtx.loopT || 0) % 1 + 1) % 1;

  const { floral } = resolvePalettes(state);
  const baseColor =
    state.colorMode === 'mono' || state.palette === 'mono'
      ? floral.bright
      : mixRgb(BOUQUET_ACCENTS.heartBase, floral.bright, 0.45);
  const brightColor =
    state.colorMode === 'mono' || state.palette === 'mono'
      ? floral.edge
      : mixRgb(BOUQUET_ACCENTS.heartGlow, floral.edge, 0.45);

  const renderOpts = {
    rampMode: state.rampMode,
    customRamp: state.customRamp,
    contrast: state.contrast,
    invert: state.invert,
  };

  for (let i = 0; i < count; i++) {
    // Deterministic pseudo-random per-heart seed
    const seed = (i * 0.61803398875) % 1;
    const phase = (loopT + seed) % 1;
    // Fade cleanly at start & end of vertical travel for seamless loop
    const alphaEnv = Math.sin(phase * Math.PI);
    if (alphaEnv < 0.12) continue;

    const baseAng = (i / count) * TWO_PI + seed * 2.1;
    const rad = radiusMin + ((i * 37) % 11) / 11 * radiusSpan;
    const swayAng = baseAng + Math.sin(phase * TWO_PI + i) * 0.22;

    const wx = Math.cos(swayAng) * rad;
    const wz = Math.sin(swayAng) * rad;
    const wy = yStart + phase * ySpan;

    const proj = projectPoint(wx, wy, wz, cam);
    if (!proj) continue;

    const lum = 0.42 + 0.58 * alphaEnv;
    const rgb = mixRgb(baseColor, brightColor, alphaEnv * 0.65);
    const r = (rgb[0] * lum) | 0;
    const g = (rgb[1] * lum) | 0;
    const b = (rgb[2] * lum) | 0;

    // Slight pulsing ASCII heart glyph (♥ on bright, · or ♡ on dim edges)
    const code =
      alphaEnv > 0.34
        ? selectAsciiCode(MAT_HEART, alphaEnv, 0, phase, 0, 0, 0, renderOpts)
        : 0x2661; // '♡'
    engine.plotPixel(proj.px, proj.py, proj.depth, r, g, b, code);
  }
}

/**
 * Render a single 3D flower species (Lily, Rose, Tulip, or Daisy) with optional stem, leaves & floating hearts.
 */
export function renderSingleFlower(engine, state, frameCtx) {
  const showStem = Boolean(state.showStem);
  const cam = createCamera(engine, state, frameCtx, {
    camDist: 7.4,
    focalScale: showStem ? 1.46 : 1.72,
    centerYFrac: showStem ? 0.52 : 0.51,
  });

  const { floral, foliage } = resolvePalettes(state);
  const wind = frameCtx.wind;
  const wSample = wind
    ? wind.sample(0, 0.5, 0.3, state.windStrength, frameCtx.windTime ?? null)
    : { wx: 0, wy: 0, gust: 0 };

  const renderOpts = {
    rampMode: state.rampMode,
    customRamp: state.customRamp,
    contrast: state.contrast,
    invert: state.invert,
  };

  if (state.species === 'orchid') {
    renderOrchidSpike(engine, cam, state, frameCtx, floral, foliage, wSample, renderOpts);
    renderFloatingHearts(engine, cam, state, frameCtx, {
      count: 10,
      radiusMin: 1.35,
      radiusSpan: 1.15,
      yStart: showStem ? -1.4 : -1.0,
      ySpan: 3.1,
    });
    return;
  }

  if (state.species === 'lily_of_valley') {
    renderLilyOfValley(engine, cam, state, frameCtx, floral, foliage, wSample, renderOpts);
    renderFloatingHearts(engine, cam, state, frameCtx, {
      count: 10,
      radiusMin: 1.35,
      radiusSpan: 1.15,
      yStart: -1.4,
      ySpan: 3.1,
    });
    return;
  }

  if (state.species === 'ghost_flower') {
    renderGhostFlower(engine, cam, state, frameCtx, floral, foliage, wSample, renderOpts);
    renderFloatingHearts(engine, cam, state, frameCtx, {
      count: 10,
      radiusMin: 1.35,
      radiusSpan: 1.15,
      yStart: -1.4,
      ySpan: 3.1,
    });
    return;
  }

  // Organic species-authentic stem curvature & controllable foliage richness
  const sp = state.species;
  const stemBottomY = -2.28;
  const curveMult = clamp(state.stemCurve ?? 0.45, 0, 1.5);
  const fg = clamp(state.foliageAmount ?? 1.0, 0, 1.5);
  const leafSizeMult = clamp(0.68 + fg * 0.32, 0.58, 1.24);
  const isMono = state.colorMode === 'mono' || state.palette === 'mono';
  // Gnarled woody dark bark palette for Sakura cherry-blossom branches
  const woodyBark = isMono
    ? foliage
    : {
        stemDark: [48, 30, 24],
        stemMid: [96, 62, 48],
        stemBright: [148, 106, 82],
        leafDark: foliage.leafDark,
        leafMid: foliage.leafMid,
        leafBright: foliage.leafBright,
      };

  // Distinct natural stem shape profiles per species (gracefully scaled by user's Stem Curve slider!)
  const stemProfiles = {
    rose: { baseX: -0.22, topX: 0.14, topY: 0.40, archX: 0.32, sWave: -0.15, zArch: 0.18, rad0: 0.072, rad1: 0.050, nodes: [0.28, 0.54, 0.76], wobble: 0.09 },
    sakura: { baseX: -0.46, topX: 0.14, topY: 0.38, archX: 0.40, sWave: 0.22, zArch: -0.18, rad0: 0.088, rad1: 0.048, nodes: [0.26, 0.52, 0.74], wobble: 0.16 },
    cravo: { baseX: -0.18, topX: 0.12, topY: 0.40, archX: 0.28, sWave: -0.16, zArch: 0.15, rad0: 0.062, rad1: 0.044, nodes: [0.24, 0.48, 0.72], wobble: 0.07 },
    lily: { baseX: -0.24, topX: 0.15, topY: 0.40, archX: 0.32, sWave: -0.14, zArch: 0.20, rad0: 0.074, rad1: 0.050, nodes: [0.22, 0.40, 0.58, 0.74], wobble: 0.06 },
    tulip: { baseX: -0.20, topX: 0.16, topY: 0.36, archX: 0.34, sWave: -0.12, zArch: 0.15, rad0: 0.078, rad1: 0.056, nodes: [0.22], wobble: 0.05 },
    daisy: { baseX: -0.26, topX: 0.16, topY: 0.42, archX: 0.36, sWave: -0.18, zArch: 0.20, rad0: 0.054, rad1: 0.038, nodes: [0.18, 0.44], wobble: 0.08 },
    sunflower: { baseX: -0.28, topX: 0.18, topY: 0.36, archX: 0.34, sWave: -0.10, zArch: 0.16, rad0: 0.102, rad1: 0.068, nodes: [0.24, 0.46, 0.68], wobble: 0.10 },
    lotus: { baseX: -0.18, topX: 0.10, topY: 0.38, archX: 0.26, sWave: 0.16, zArch: -0.14, rad0: 0.068, rad1: 0.050, nodes: [], wobble: 0.06 },
    // Datura sits slightly lower & left (-0.34, -0.36) so its dramatic 45° sweeping Angel's Trumpet horn centers cleanly below the top nav!
    datura: { baseX: -0.42, topX: -0.22, topY: -0.34, archX: 0.28, sWave: -0.14, zArch: 0.14, rad0: 0.080, rad1: 0.056, nodes: [0.34, 0.66], wobble: 0.12 },
  };
  const prof = stemProfiles[sp] || stemProfiles.lily;

  const stemCurve = (t) => {
    const flex = Math.pow(t, 1.75);
    const primaryArch = Math.sin(t * Math.PI) * prof.archX * curveMult;
    const secondaryS = Math.sin(t * Math.PI * 2.0) * prof.sWave * curveMult;
    const microOrganic = Math.sin(t * Math.PI * 3.6 + 0.5) * 0.042 * curveMult;
    const x =
      (sp === 'datura' ? prof.baseX * (0.55 + 0.45 * curveMult) + (prof.topX - prof.baseX) * t : (prof.baseX + (prof.topX - prof.baseX) * t) * curveMult) +
      primaryArch +
      secondaryS +
      microOrganic +
      wSample.wx * 0.34 * flex;
    const y = stemBottomY + (prof.topY - stemBottomY) * t + wSample.wy * 0.09 * flex;
    const z =
      Math.sin(t * Math.PI) * prof.zArch * curveMult +
      Math.sin(t * Math.PI * 2.1 + 0.8) * 0.08 * curveMult +
      wSample.wx * 0.10 * flex;
    return [x, y, z];
  };

  const headOrigin = showStem
    ? stemCurve(1.0)
    : [sp === 'datura' ? -0.45 : wSample.wx * 0.14, sp === 'datura' ? -0.68 : -0.22 + wSample.wy * 0.06, 0];

  // Flower head naturally follows upper stem tangent; Datura sweeps 45° up-and-right in classic 3/4 side-profile so BOTH long horn & 5-star mouth shine!
  let headUpX = wSample.wx * 0.18;
  let headUpY = 1.0;
  let headUpZ = wSample.wy * 0.14 + 0.04;
  if (sp === 'datura') {
    headUpX = 0.66 + wSample.wx * 0.12;
    headUpY = 0.72;
    headUpZ = 0.24 + wSample.wy * 0.08;
  } else if (showStem) {
    const pPrev = stemCurve(0.92);
    const tdx = headOrigin[0] - pPrev[0];
    const tdy = Math.max(0.15, headOrigin[1] - pPrev[1]);
    const tdz = headOrigin[2] - pPrev[2];
    const tLen = Math.hypot(tdx, tdy, tdz) || 1;
    // Gentle organic neck posture proportional to curveMult
    const neckBlend = 0.36 * clamp(0.35 + curveMult * 0.65, 0.2, 1.0);
    headUpX = (tdx / tLen) * neckBlend + wSample.wx * 0.12;
    headUpY = 0.88 + (tdy / tLen) * 0.12;
    headUpZ = (tdz / tLen) * neckBlend + wSample.wy * 0.10 + 0.04;
  }
  const headBasis = buildLocalBasis(headUpX, headUpY, headUpZ, 0);

  if (showStem) {
    const stemMat = sp === 'sakura' ? woodyBark : foliage;
    drawStemTube(engine, cam, stemCurve, prof.rad0, prof.rad1, 68, stemMat, renderOpts, {
      nodeTs: fg > 0.15 ? prof.nodes : [],
      nodeBulge: sp === 'cravo' ? 0.42 : sp === 'sakura' ? 0.32 : 0.22,
      knotWobble: prof.wobble * clamp(0.3 + curveMult * 0.7, 0.15, 1.4),
    });

    if (fg > 0.08) {
      if (sp === 'rose') {
        const thornCount = Math.round(fg * 6);
        const thornTs = [0.16, 0.27, 0.39, 0.51, 0.64, 0.77, 0.22, 0.45, 0.70];
        for (let k = 0; k < Math.min(thornCount, thornTs.length); k++) {
          drawStemThorn(engine, cam, stemCurve(thornTs[k]), k * 2.35 + 0.4, 1.0, foliage, renderOpts);
        }
        drawCompoundLeaf(engine, cam, stemCurve(0.28), 0.38, 0.42, 0.96 * leafSizeMult, foliage, renderOpts, wSample);
        if (fg >= 0.45) {
          drawCompoundLeaf(engine, cam, stemCurve(0.54), Math.PI + 0.52, 0.48, 0.88 * leafSizeMult, foliage, renderOpts, wSample);
        }
        if (fg >= 0.85) {
          drawCompoundLeaf(engine, cam, stemCurve(0.74), -1.15, 0.52, 0.74 * leafSizeMult, foliage, renderOpts, wSample);
          drawSideBudShoot(engine, cam, stemCurve(0.62), 0.78, 0.96, floral, foliage, renderOpts, wSample);
        }
        if (fg >= 1.25) {
          drawCompoundLeaf(engine, cam, stemCurve(0.42), 1.95, 0.44, 0.80 * leafSizeMult, foliage, renderOpts, wSample);
        }
      } else if (sp === 'sakura') {
        const forkBase = stemCurve(0.50);
        const twigCurve = (k) => [
          forkBase[0] + Math.pow(k, 0.9) * 1.18 + Math.sin(k * Math.PI * 2) * 0.08 * curveMult + wSample.wx * 0.14 * k * k,
          forkBase[1] + k * 0.92 - k * k * 0.16,
          forkBase[2] + k * 0.38 - Math.sin(k * Math.PI) * 0.14,
        ];
        if (fg >= 0.40) {
          drawStemTube(engine, cam, twigCurve, 0.052, 0.026, 36, woodyBark, renderOpts, { nodeTs: [0.45, 0.78], nodeBulge: 0.32, knotWobble: 0.18 * (0.3 + curveMult * 0.7) });
          drawSakuraHead(engine, cam, state, {
            origin: twigCurve(0.76),
            basis: buildLocalBasis(0.32, 0.92, 0.22, 0.5),
            scale: 0.46,
            bloom: clamp((frameCtx.bloom ?? state.bloom) * 0.92, 0.05, 1),
            floral,
            foliage,
            sampleScale: 0.72,
            loopT: frameCtx.loopT || 0,
            glowScale: 0.42,
          });
          drawOrchidBud(engine, cam, twigCurve(1.0), [0.45, 0.55, 0.20], 0.78, floral, foliage, renderOpts);
        }
        if (fg >= 0.85) {
          drawSideBudShoot(engine, cam, stemCurve(0.72), Math.PI + 0.55, 0.72, floral, foliage, renderOpts, wSample, woodyBark);
        }
        const sakLeaves = [
          { pt: stemCurve(0.28), az: 2.65, el: 0.44, len: 0.92, w: 0.24, dr: 0.46 },
          { pt: forkBase, az: -0.45, el: 0.32, len: 0.82, w: 0.22, dr: 0.48 },
          { pt: twigCurve(0.42), az: 0.95, el: 0.46, len: 0.68, w: 0.18, dr: 0.40 },
          { pt: stemCurve(0.76), az: 1.95, el: 0.52, len: 0.64, w: 0.17, dr: 0.42 },
          { pt: stemCurve(0.38), az: 0.85, el: 0.42, len: 0.76, w: 0.20, dr: 0.44 },
        ];
        const sCount = Math.min(sakLeaves.length, Math.max(1, Math.round(fg * 4)));
        for (let k = 0; k < sCount; k++) {
          const sl = sakLeaves[k];
          drawLeaf3D(engine, cam, sl.pt, sl.az, sl.el, sl.len * leafSizeMult, sl.w * leafSizeMult, sl.dr, foliage, renderOpts, 0.82, wSample, { serration: 0.18, waveAmp: 0.16 });
        }
      } else if (sp === 'cravo') {
        const pairNodes = [
          { t: 0.24, az: 0.18, el: 0.68, len: 1.30, w: 0.13, dr: 0.62 },
          { t: 0.48, az: 1.52, el: 0.74, len: 1.06, w: 0.12, dr: 0.56 },
          { t: 0.72, az: 0.62, el: 0.82, len: 0.80, w: 0.10, dr: 0.50 },
          { t: 0.36, az: 2.20, el: 0.70, len: 1.14, w: 0.12, dr: 0.58 },
        ];
        const pairs = Math.min(pairNodes.length, Math.max(1, Math.round(fg * 3)));
        for (let p = 0; p < pairs; p++) {
          const pn = pairNodes[p];
          const nodePt = stemCurve(pn.t);
          drawLeaf3D(engine, cam, nodePt, pn.az, pn.el, pn.len * leafSizeMult, pn.w * leafSizeMult, pn.dr, foliage, renderOpts, 0.90, wSample, { waveAmp: 0.20, twist: 0.30 });
          drawLeaf3D(engine, cam, nodePt, Math.PI + pn.az + 0.08, pn.el - 0.05, pn.len * 0.95 * leafSizeMult, pn.w * leafSizeMult, pn.dr - 0.03, foliage, renderOpts, 0.90, wSample, { waveAmp: 0.22, twist: -0.28 });
        }
        if (fg >= 0.75) {
          drawSideBudShoot(engine, cam, stemCurve(0.48), -0.42, 0.88, floral, foliage, renderOpts, wSample);
        }
      } else if (sp === 'tulip') {
        drawLeaf3D(engine, cam, stemCurve(0.14), 0.28, 1.08, 2.02 * leafSizeMult, 0.34 * leafSizeMult, 0.38, foliage, renderOpts, 1.0, wSample, { waveAmp: 0.18, twist: 0.38 });
        if (fg >= 0.45) {
          drawLeaf3D(engine, cam, stemCurve(0.22), Math.PI + 0.42, 0.98, 1.82 * leafSizeMult, 0.30 * leafSizeMult, 0.36, foliage, renderOpts, 1.0, wSample, { waveAmp: 0.20, twist: -0.34 });
        }
        if (fg >= 0.85) {
          drawLeaf3D(engine, cam, stemCurve(0.32), -1.45, 0.88, 1.38 * leafSizeMult, 0.24 * leafSizeMult, 0.42, foliage, renderOpts, 0.90, wSample, { waveAmp: 0.16, twist: 0.26 });
        }
      } else if (sp === 'lily') {
        const lCount = Math.min(10, Math.max(2, Math.round(fg * 7)));
        for (let k = 0; k < lCount; k++) {
          const tf = 0.16 + (k / Math.max(1, lCount - 1)) * 0.62;
          const ang = k * 2.39996 + 0.35;
          const len = (1.18 - k * 0.06) * leafSizeMult;
          drawLeaf3D(engine, cam, stemCurve(tf), ang, 0.52 + k * 0.035, len, (0.21 - k * 0.008) * leafSizeMult, 0.48, foliage, renderOpts, 0.85, wSample, { waveAmp: 0.16, twist: 0.24, seed: k * 1.7 });
        }
        if (fg >= 0.75) {
          drawSideBudShoot(engine, cam, stemCurve(0.76), 0.55, 0.86, floral, foliage, renderOpts, wSample);
        }
      } else if (sp === 'sunflower') {
        const sDefs = [
          { t: 0.22, az: 0.32, el: 0.44, len: 1.48, w: 0.46, dr: 0.46 },
          { t: 0.42, az: Math.PI + 0.52, el: 0.48, len: 1.36, w: 0.42, dr: 0.44 },
          { t: 0.60, az: -1.10, el: 0.54, len: 1.14, w: 0.34, dr: 0.42 },
          { t: 0.75, az: 1.95, el: 0.58, len: 0.86, w: 0.26, dr: 0.40 },
          { t: 0.32, az: 1.55, el: 0.46, len: 1.24, w: 0.38, dr: 0.44 },
        ];
        const sc = Math.min(sDefs.length, Math.max(1, Math.round(fg * 4)));
        for (let k = 0; k < sc; k++) {
          const sd = sDefs[k];
          drawLeaf3D(engine, cam, stemCurve(sd.t), sd.az, sd.el, sd.len * leafSizeMult, sd.w * leafSizeMult, sd.dr, foliage, renderOpts, 0.92, wSample, { serration: 0.14, waveAmp: 0.16 });
        }
      } else if (sp === 'daisy') {
        const dCount = Math.min(8, Math.max(2, Math.round(fg * 5)));
        for (let k = 0; k < dCount; k++) {
          const tf = 0.08 + k * 0.075;
          const ang = k * 1.38 + 0.25;
          drawLeaf3D(engine, cam, stemCurve(tf), ang, 0.46 + (k % 2) * 0.18, (1.05 - k * 0.06) * leafSizeMult, 0.22 * leafSizeMult, 0.46, foliage, renderOpts, 0.82, wSample, { serration: 0.20, waveAmp: 0.20, seed: k * 2.1 });
        }
        if (fg >= 0.75) {
          drawSideBudShoot(engine, cam, stemCurve(0.46), 0.38, 1.12, floral, foliage, renderOpts, wSample);
        }
      } else if (sp === 'lotus') {
        const padBase = stemCurve(0.16);
        drawLotusPad(engine, cam, [padBase[0] + 0.45, padBase[1] - 0.08, padBase[2] + 0.22], 1.12 * leafSizeMult, foliage, renderOpts, wSample);
        if (fg >= 0.55) {
          drawLotusPad(engine, cam, [padBase[0] - 0.62, padBase[1] + 0.12, padBase[2] - 0.34], 0.72 * leafSizeMult, foliage, renderOpts, wSample);
        }
        drawStemTube(
          engine,
          cam,
          (k) => [
            stemCurve(0.0)[0] + (padBase[0] + 0.45 - stemCurve(0.0)[0]) * Math.pow(k, 0.85),
            stemBottomY + (padBase[1] - 0.08 - stemBottomY) * k,
            stemCurve(0.0)[2] + (padBase[2] + 0.22 - stemCurve(0.0)[2]) * k,
          ],
          0.042,
          0.032,
          24,
          foliage,
          renderOpts
        );
      } else if (sp === 'datura') {
        const dDefs = [
          { t: 0.26, az: 0.35, el: 0.40, len: 1.44, w: 0.42, dr: 0.44 },
          { t: 0.48, az: Math.PI + 0.38, el: 0.46, len: 1.32, w: 0.38, dr: 0.46 },
          { t: 0.72, az: -1.15, el: 0.52, len: 1.06, w: 0.32, dr: 0.42 },
          { t: 0.86, az: 2.05, el: 0.54, len: 0.88, w: 0.26, dr: 0.40 },
        ];
        const dc = Math.min(dDefs.length, Math.max(1, Math.round(fg * 4)));
        for (let k = 0; k < dc; k++) {
          const dd = dDefs[k];
          drawLeaf3D(engine, cam, stemCurve(dd.t), dd.az, dd.el, dd.len * leafSizeMult, dd.w * leafSizeMult, dd.dr, foliage, renderOpts, 0.92, wSample, { serration: 0.22, waveAmp: 0.20 });
        }
        // Forked secondary smaller Datura trumpet emerging on the opposite side for classic branching silhouette!
        if (fg >= 0.45) {
          const forkPt = stemCurve(0.84);
          const secOrigin = [forkPt[0] - 0.34, forkPt[1] + 0.24, forkPt[2] - 0.16];
          drawStemTube(
            engine,
            cam,
            (k) => [
              forkPt[0] + (secOrigin[0] - forkPt[0]) * k,
              forkPt[1] + (secOrigin[1] - forkPt[1]) * k + Math.sin(k * Math.PI) * 0.06,
              forkPt[2] + (secOrigin[2] - forkPt[2]) * k,
            ],
            0.044,
            0.036,
            16,
            foliage,
            renderOpts
          );
          drawDaturaHead(engine, cam, state, {
            origin: secOrigin,
            basis: buildLocalBasis(-0.62 + wSample.wx * 0.08, 0.74, -0.26, 0.5),
            scale: 0.62,
            bloom: clamp((frameCtx.bloom ?? state.bloom) * 0.68, 0.08, 0.92),
            floral,
            foliage,
            sampleScale: 0.76,
            loopT: frameCtx.loopT || 0,
            glowScale: 0.45,
          });
        }
        if (fg >= 0.85) {
          drawDaturaSideBud(engine, cam, stemCurve(0.62), 0.32, 0.84, floral, foliage, renderOpts, wSample);
        }
      } else {
        drawLeaf3D(engine, cam, stemCurve(0.26), 0.42, 0.48, 1.24 * leafSizeMult, 0.28 * leafSizeMult, 0.46, foliage, renderOpts, 1.0, wSample, { waveAmp: 0.18 });
        if (fg >= 0.5) {
          drawLeaf3D(engine, cam, stemCurve(0.48), Math.PI + 0.65, 0.56, 1.08 * leafSizeMult, 0.25 * leafSizeMult, 0.44, foliage, renderOpts, 1.0, wSample, { waveAmp: 0.18 });
        }
        if (fg >= 0.9) {
          drawLeaf3D(engine, cam, stemCurve(0.68), -1.12, 0.62, 0.86 * leafSizeMult, 0.20 * leafSizeMult, 0.42, foliage, renderOpts, 0.90, wSample, { waveAmp: 0.16 });
        }
      }
    }
  }

  const headOpts = {
    origin: headOrigin,
    basis: headBasis,
    scale: showStem ? 1.02 : 1.15,
    bloom: clamp(frameCtx.bloom ?? state.bloom, 0, 1),
    floral,
    foliage,
    sampleScale: clamp(0.85 + state.density * 0.25, 0.85, 1.35),
    loopT: frameCtx.loopT || 0,
    windOffset: wSample,
    glowScale: 1.0,
  };

  if (state.species === 'rose') {
    drawRoseHead(engine, cam, state, headOpts);
  } else if (state.species === 'tulip') {
    drawTulipHead(engine, cam, state, headOpts);
  } else if (state.species === 'daisy') {
    drawDaisyHead(engine, cam, state, headOpts);
  } else if (state.species === 'sunflower') {
    drawSunflowerHead(engine, cam, state, headOpts);
  } else if (state.species === 'sakura') {
    drawSakuraHead(engine, cam, state, headOpts);
  } else if (state.species === 'orchid') {
    drawOrchidHead(engine, cam, state, headOpts);
  } else if (state.species === 'lotus') {
    drawLotusHead(engine, cam, state, headOpts);
  } else if (state.species === 'datura') {
    drawDaturaHead(engine, cam, state, headOpts);
  } else if (state.species === 'cravo') {
    drawCravoHead(engine, cam, state, headOpts);
  } else {
    drawLilyHead(engine, cam, state, headOpts);
  }

  renderFloatingHearts(engine, cam, state, frameCtx, {
    count: 10,
    radiusMin: 1.15,
    radiusSpan: 1.15,
    yStart: showStem ? -1.4 : -1.0,
    ySpan: 2.9,
  });
}
