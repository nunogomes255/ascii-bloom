/**
 * Pointer / Touch Drag Orbit & Spring-Damped Hover Tilt Controller.
 */

export class InteractionController {
  /**
   * @param {HTMLElement} targetEl
   * @param {(deltaZoom: number) => void} [onZoom]
   */
  constructor(targetEl, onZoom = null) {
    this.el = targetEl;
    this.onZoom = onZoom;

    // Normalized hover cursor (-1..1)
    this.hoverTargetX = 0;
    this.hoverTargetY = 0;
    this.hoverX = 0;
    this.hoverY = 0;
    this.hoverVelX = 0;
    this.hoverVelY = 0;

    // Manual drag orbit offsets
    this.dragYaw = 0;
    this.dragPitch = 0;
    this.isDragging = false;
    this.lastX = 0;
    this.lastY = 0;
    this.activePointerId = null;

    this._bindEvents();
  }

  _bindEvents() {
    this.el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, a, input, select')) return;
      this.isDragging = true;
      this.activePointerId = e.pointerId;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      try {
        this.el.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic pointer capture errors
      }
    });

    this.el.addEventListener('pointermove', (e) => {
      const rect = this.el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        this.hoverTargetX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        this.hoverTargetY = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      }

      if (this.isDragging && e.pointerId === this.activePointerId) {
        const dx = e.clientX - this.lastX;
        const dy = e.clientY - this.lastY;
        this.lastX = e.clientX;
        this.lastY = e.clientY;

        this.dragYaw += dx * 0.0085;
        this.dragPitch = Math.max(-0.95, Math.min(0.95, this.dragPitch + dy * 0.007));
      }
    });

    const endDrag = (e) => {
      if (e.pointerId === this.activePointerId) {
        this.isDragging = false;
        this.activePointerId = null;
      }
    };

    this.el.addEventListener('pointerup', endDrag);
    this.el.addEventListener('pointercancel', endDrag);
    this.el.addEventListener('pointerleave', () => {
      this.hoverTargetX = 0;
      this.hoverTargetY = 0;
    });

    this.el.addEventListener(
      'wheel',
      (e) => {
        if (!this.onZoom) return;
        e.preventDefault();
        const delta = -Math.sign(e.deltaY) * 0.06;
        this.onZoom(delta);
      },
      { passive: false }
    );
  }

  /**
   * Advance spring physics for buttery smooth hover tilt.
   */
  update(dt) {
    const step = Math.min(dt, 0.05);
    const stiffness = 62;
    const damping = 11;

    const ax = (this.hoverTargetX - this.hoverX) * stiffness - this.hoverVelX * damping;
    const ay = (this.hoverTargetY - this.hoverY) * stiffness - this.hoverVelY * damping;

    this.hoverVelX += ax * step;
    this.hoverVelY += ay * step;
    this.hoverX += this.hoverVelX * step;
    this.hoverY += this.hoverVelY * step;
  }

  resetOrbit() {
    this.dragYaw = 0;
    this.dragPitch = 0;
  }
}
