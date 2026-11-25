// The tap that dismisses the first-run help ends at the help.
//
// The help closes on the touch's pointerdown (help-overlay.js), but the rest of that
// touch — touchstart, touchmove, touchend, the emulated mouse events and the click —
// would go on to whatever is underneath, and a tap on a terminal raises the keyboard.
// So once a pointerdown has dismissed the help, this swallows every event of that same
// touch. No clock: the swallow ends on the event sequence itself —
//   - the click the touch produced (consumed, then done);
//   - pointercancel / touchcancel (the touch was taken for a scroll or dropped);
//   - the next touch or pointer starting: a pointerdown of another pointerId, or a second
//     touchstart (the dismissing touch's own touchstart comes once, right after its
//     pointerdown). Those events are not eaten: that is a new touch.
//
// Plain data, so it runs under node (test/tap-eater.test.mjs).

export const EATEN_TYPES = Object.freeze([
  'touchstart', 'touchmove', 'touchend', 'touchcancel',
  'pointerup', 'pointercancel',
  'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu',
]);

export class TapEater {
  constructor() { this.armed = false; this.pointerId = null; this.touchSeen = false; }

  // A pointerdown dismissed the help: the rest of this touch is spent.
  start(pointerId) { this.armed = true; this.pointerId = pointerId; this.touchSeen = false; }

  // Any pointerdown (call before start() for the dismissing one): a different pointer is a
  // new touch, which ends the swallow.
  pointerdown(pointerId) {
    if (this.armed && pointerId !== this.pointerId) this.armed = false;
  }

  // Should this event be swallowed? Call for every event of EATEN_TYPES.
  eats(type) {
    if (!this.armed) return false;
    if (type === 'touchstart') {
      if (this.touchSeen) { this.armed = false; return false; }   // a new touch
      this.touchSeen = true;
      return true;
    }
    if (type === 'click' || type === 'touchcancel' || type === 'pointercancel') this.armed = false;
    return true;
  }
}
