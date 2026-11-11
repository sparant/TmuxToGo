// One-finger swipe -> terminal scroll lines, for phones and tablets.
//
// A touch screen has no wheel, so a swipe over the terminal is turned into wheel
// steps and fed through exactly the path a mouse wheel takes (scroll modes,
// copy mode, the auto+ probe, forwarding to a program or to tmux `mouse on`).
// This module is only the arithmetic: finger travel accumulates, and every
// STEP_PX of it is one line. The remainder carries over, so a slow drag scrolls
// as far as a fast one over the same distance.
//
// Sign follows "content follows the finger": dragging DOWN shows OLDER history
// (a wheel-up, negative), dragging UP shows newer (positive).
//
// Dependency-free so it loads under node for the unit tests.

export const TOUCH_STEP_PX = 20;

export class TouchScroll {
  constructor(step = TOUCH_STEP_PX) { this.step = step; this.lastY = null; this.acc = 0; }

  // A gesture starts. Anything but exactly one finger is not a scroll.
  start(y, fingers = 1) {
    this.lastY = fingers === 1 ? y : null;
    this.acc = 0;
  }

  get active() { return this.lastY !== null; }

  // The finger moved to `y`. Returns signed wheel lines to scroll now (0 = none
  // yet): negative = older, positive = newer.
  move(y, fingers = 1) {
    if (this.lastY === null) return 0;
    if (fingers !== 1) { this.end(); return 0; }
    this.acc += this.lastY - y;
    this.lastY = y;
    const lines = Math.trunc(this.acc / this.step) || 0;   // never -0
    this.acc -= lines * this.step;
    return lines;
  }

  end() { this.lastY = null; this.acc = 0; }
}
