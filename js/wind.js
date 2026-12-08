/**
 * Natural Multi-Harmonic Wind Simulation.
 * Supports both continuous live playback and deterministic periodic sampling for seamless GIF loops.
 */

export class WindSimulation {
  constructor() {
    this.time = 0;
  }

  update(dt) {
    this.time += dt;
  }

  /**
   * Sample smooth wind sway vector at normalized spatial coordinates.
   * @param {number} nx Normalized X (-1..1)
   * @param {number} ny Normalized Y (-1..1)
   * @param {number} [phaseOffset]
   * @param {number} [strength]
   * @param {number} [overrideTime] Pass periodic angle/time for exact seamless loops
   */
  sample(nx, ny, phaseOffset = 0, strength = 1.0, overrideTime = null) {
    if (strength <= 0.001) {
      return { wx: 0, wy: 0, gust: 0 };
    }
    const t = overrideTime !== null ? overrideTime : this.time;

    // Frequencies chosen as integer multiples of a base angular speed so 2*PI loops seamlessly
    const primary = Math.sin(t * 1.0 + phaseOffset * 0.7 + nx * 1.4);
    const secondary = Math.sin(t * 2.0 + phaseOffset * 1.3 - ny * 1.8) * 0.38;
    const micro = Math.sin(t * 3.0 + phaseOffset * 2.1 + nx * 3.1) * 0.14;
    const gust = 0.5 + 0.5 * Math.sin(t * 1.0 - nx * 1.1 + phaseOffset * 0.4);

    const wx = (primary * 0.65 + secondary + micro) * (0.72 + 0.42 * gust) * strength;
    const wy = Math.cos(t * 1.0 + phaseOffset + nx * 1.6) * 0.22 * strength;

    return { wx, wy, gust };
  }
}
