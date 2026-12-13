/**
 * Main Application Entry Point — ASCII Flower Studio.
 * Wires URL preset boot, ResizeObserver, pointer orbit/hover, bloom animations & 60fps loop.
 */

import { decodeStateFromQuery } from './state.js';
import { AsciiEngine } from './asciiEngine.js';
import { WindSimulation } from './wind.js';
import { InteractionController } from './input.js';
import { renderScene } from './bouquet.js';
import { initUi } from './ui.js';

const stageEl = document.getElementById('stage');
const canvasEl = document.getElementById('ascii-canvas');

const state = decodeStateFromQuery(window.location.search);
const engine = new AsciiEngine(canvasEl);
const wind = new WindSimulation();

let paused = false;
let autoYaw = 0;
let elapsedTime = 0;
let lastTimestamp = 0;

// Smooth bloom unfold replay animation (ground-up growth on Bouquet, unfold on single flowers)
let bloomAnimActive = true;
let bloomAnimProgress = 0;
const BLOOM_ANIM_DURATION = 2.1;
const BOUQUET_GROW_DURATION = 3.2;

function resizeEngine() {
  const rect = stageEl.getBoundingClientRect();
  const w = Math.max(240, Math.floor(rect.width));
  const h = Math.max(240, Math.floor(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  engine.resize(w, h, dpr, state.density);
}

let uiHandle = null;

const interaction = new InteractionController(stageEl, (deltaZoom) => {
  state.zoom = Math.max(0.6, Math.min(1.6, Number((state.zoom + deltaZoom).toFixed(2))));
  uiHandle?.syncUiFromState();
});

function replayBloom() {
  if (state.autoBloom) {
    state.autoBloom = false;
    uiHandle?.syncUiFromState();
  }
  bloomAnimActive = true;
  bloomAnimProgress = 0;
}

function getEffectiveAngles() {
  const hoverScale = state.hoverTilt || 0;
  const yaw = autoYaw + interaction.dragYaw + interaction.hoverX * 0.36 * hoverScale;
  const pitch = state.tiltX + interaction.dragPitch + interaction.hoverY * 0.24 * hoverScale;
  const roll = -interaction.hoverX * 0.06 * hoverScale;
  return { yaw, pitch, roll };
}

uiHandle = initUi({
  state,
  onResizeNeeded: resizeEngine,
  onReplayBloom: replayBloom,
  onManualBloom() {
    bloomAnimActive = false;
  },
  onResetOrbit() {
    interaction.resetOrbit();
    autoYaw = 0;
  },
  onTogglePause() {
    paused = !paused;
    return paused;
  },
  getRenderSnapshot() {
    const { yaw, pitch } = getEffectiveAngles();
    return { yaw, pitch, engine };
  },
});

// Keyboard shortcuts (ignore when typing inside inputs)
window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  if (e.code === 'Space') {
    e.preventDefault();
    paused = !paused;
    uiHandle.setPausedIcon(paused);
  } else if (e.key === 'b' || e.key === 'B') {
    replayBloom();
  } else if (e.key === 'g' || e.key === 'G') {
    state.giftMode = !state.giftMode;
    uiHandle.syncUiFromState();
  }
});

// Observe stage resize smoothly
if (typeof ResizeObserver !== 'undefined') {
  const ro = new ResizeObserver(() => resizeEngine());
  ro.observe(stageEl);
}
window.addEventListener('resize', resizeEngine);
resizeEngine();

// Main 60 FPS Render Loop
function tick(ts) {
  if (!lastTimestamp) lastTimestamp = ts;
  const rawDt = (ts - lastTimestamp) / 1000;
  lastTimestamp = ts;
  const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

  interaction.update(dt);

  if (!paused) {
    elapsedTime += dt;
    wind.update(dt * 1.15);

    if (state.autoRotate && !interaction.isDragging) {
      autoYaw += dt * state.spinSpeed;
    }

    if (bloomAnimActive) {
      const dur = state.species === 'bouquet' ? BOUQUET_GROW_DURATION : BLOOM_ANIM_DURATION;
      bloomAnimProgress += dt / dur;
      if (bloomAnimProgress >= 1) {
        bloomAnimProgress = 1;
        bloomAnimActive = false;
      }
    }
  }

  // Compute current bloom level
  let effectiveBloom = state.bloom;
  if (state.autoBloom) {
    // Gentle rhythmic breathing / ground-up grow-and-bloom cycle
    const breathe = 0.5 - 0.5 * Math.cos(elapsedTime * (state.species === 'bouquet' ? 0.72 : 0.95));
    effectiveBloom = state.species === 'bouquet' ? breathe : 0.08 + 0.92 * breathe;
  } else if (bloomAnimActive) {
    if (state.species === 'bouquet') {
      // Balanced cinematic ground-up growth pacing (0.00 -> state.bloom)
      const p = bloomAnimProgress;
      const smooth = p * p * (3 - 2 * p);
      const ease = 0.30 * p + 0.70 * smooth;
      effectiveBloom = state.bloom * ease;
    } else {
      // Cubic ease-out bloom opening on boot / preset switch / Replay Bloom
      const ease = 1 - Math.pow(1 - bloomAnimProgress, 3);
      effectiveBloom = 0.04 + (state.bloom - 0.04) * ease;
    }
  }

  const { yaw, pitch, roll } = getEffectiveAngles();

  renderScene(engine, state, {
    yaw,
    pitch,
    roll,
    bloom: effectiveBloom,
    time: elapsedTime,
    windTime: null,
    loopT: (elapsedTime * 0.14) % 1,
    wind,
  });

  engine.flush({
    bgColor: state.bgColor,
    transparentBg: false,
    glowStrength: state.glow,
  });

  requestAnimationFrame(tick);
}

requestAnimationFrame(tick);
