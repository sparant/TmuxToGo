// The tap that dismisses the first-run help ends at the help.
//
// The help closes on the touch's pointerdown (help-overlay.js), but the rest of that
// touch — touchstart, touchend, the emulated mouse events and the click — would go on
// to whatever is underneath, and a tap on a terminal raises the keyboard. So once a
// pointerdown has dismissed the help, this swallows every event of that same touch:
// while the finger is down, and for a short while after the lift (the emulated click).
//
// Plain data and an injected clock, so it runs under node (test/tap-eater.test.mjs).

export const EATEN_TYPES = Object.freeze([
  'touchstart', 'touchmove', 'touchend', 'touchcancel',
  'pointerup', 'pointercancel',
  'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu',
]);

const FINGER_UP = new Set(['touchend', 'touchcancel', 'pointerup', 'pointercancel']);
export const AFTER_LIFT_MS = 600;   // the click the browser makes of a tap comes within this
export const MAX_DOWN_MS = 10000;   // a lift that never reports does not eat input forever

export class TapEater {
  constructor() { this.until = 0; }

  // A pointerdown dismissed the help: the rest of this touch is spent.
  start(now) { this.until = now + MAX_DOWN_MS; }

  // Should this event be swallowed? Call for every event of EATEN_TYPES.
  eats(type, now) {
    if (now >= this.until) return false;
    if (FINGER_UP.has(type)) this.until = Math.min(this.until, now + AFTER_LIFT_MS);
    return true;
  }
}
