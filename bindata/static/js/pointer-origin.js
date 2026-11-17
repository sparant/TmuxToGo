// Where did that "hover" come from? — the one rule every hover hint follows.
//
// A hover hint (the shared Tip in tooltip.js) is for a pointer that RESTS on a
// control without pressing it: a mouse, a trackpad, a hovering pen. A finger cannot
// do that, yet a tap still produces everything a hover is made of:
//
//   • after a tap, iOS/WebKit (and Chrome, and Android) synthesise the "compat"
//     mouse events — mouseover, mouseenter, mousemove, mousedown, mouseup, click — at
//     the tapped point. A mouseenter handler that starts the hint's delay timer sees
//     an ordinary mouseenter, and the hint opens TIP_DELAY after the tap has already
//     finished: the "race" a tap seems to have with the hint;
//   • WebKit then leaves `:hover` on the last element tapped until something else is
//     tapped, so code that re-reads `:hover` after a render (the recents strip's
//     _syncTabHover) finds a "hovered" tab the finger left long ago;
//   • pointerenter/pointerover fire too, with pointerType 'touch'.
//
// So the hint asks THIS module, not the event, whether the hover is real:
//
//   1. an event that says pointerType 'touch' is never a hover;
//   2. while a finger is down, nothing is a hover;
//   3. for TOUCH_GRACE_MS after any touch (touchstart/move/end/cancel, or a pointer
//      event of type touch) nothing is a hover — that window holds every compat
//      mouse event a tap produces, however late the browser sends it;
//   4. after that, a hover is real only if the last pointer we saw was NOT a finger:
//      a sticky `:hover` seconds after a tap is still a finger's. A real mouse,
//      trackpad or pen announces itself with pointer events of type 'mouse'/'pen'
//      (pointerover / pointermove / pointerdown), which flips the page back — so an
//      iPad with a trackpad, or a touch laptop, gets its hints from the mouse
//      straight away, and a desktop that never sees a touch is unchanged.
//
// And when a finger lands anywhere, every open hint closes at once (tooltip.js
// listens through onTouch below): a hint is about where the mouse rests, and a
// finger on the screen means it is not resting anywhere.
//
// DOM-free (events are plain objects with type/pointerType/touches, the clock is
// injectable) so the rule is testable under node — see test/pointer-origin.test.mjs.

// Long enough for the compat mouse events of a tap — sent right after touchend, or
// after the ~350 ms double-tap wait where touch-action leaves one — short enough that
// reaching for a real mouse after touching the screen is not noticeably held up.
export const TOUCH_GRACE_MS = 800;

const TOUCH_EVENTS = new Set(['touchstart', 'touchmove', 'touchend', 'touchcancel']);
const POINTER_EVENTS = new Set(['pointerover', 'pointerenter', 'pointermove', 'pointerdown', 'pointerup', 'pointercancel']);

export class PointerOrigin {
  constructor({ now = () => (globalThis.performance?.now?.() ?? Date.now()), grace = TOUCH_GRACE_MS } = {}) {
    this.now = now;
    this.grace = grace;
    this.lastTouch = -Infinity;   // when a finger last did anything
    this.fingers = 0;             // fingers down right now
    this.last = '';               // 'touch' | 'mouse' | '' (nothing seen yet: a desktop)
    this._touchListeners = new Set();
  }

  // Feed every touch/pointer event here (tooltip.js installs window listeners).
  note(ev) {
    if (!ev || !ev.type) return;
    const t = ev.type;
    if (TOUCH_EVENTS.has(t)) {
      this.lastTouch = this.now();
      this.last = 'touch';
      if (t === 'touchstart' || t === 'touchmove') {
        this.fingers = Math.max(1, ev.touches?.length ?? 1);
      } else {
        this.fingers = ev.touches?.length ?? 0;
      }
      if (t === 'touchstart') this._fire();
      return;
    }
    if (!POINTER_EVENTS.has(t)) return;
    if (ev.pointerType === 'touch') {
      this.lastTouch = this.now();
      this.last = 'touch';
      if (t === 'pointerdown') { this.fingers = Math.max(1, this.fingers); this._fire(); }
      // pointerup/cancel: the touchend that follows settles the finger count; a
      // browser without touch events has only these, and one finger is the norm.
      else if ((t === 'pointerup' || t === 'pointercancel') && !this._hasTouchEvents) this.fingers = 0;
      return;
    }
    if (ev.pointerType === 'mouse' || ev.pointerType === 'pen') {
      // A synthetic compat event never carries a pointer type, so this is a real
      // mouse/trackpad/pen. It does not cut the grace short: inside it, a mouse event
      // without a type could still be the tap's.
      this.last = 'mouse';
      if (!this._hasTouchEvents) this.fingers = 0;
    }
  }

  // Set when the page has real touch events, so the pointer-event fallbacks above
  // leave the finger count to them.
  set hasTouchEvents(v) { this._hasTouchEvents = !!v; }

  // May a hover hint open now? `ev` (optional) is the event that asked — a typed
  // pointer event answers for itself when it is a finger's.
  hoverAllowed(ev = null) {
    if (ev && ev.pointerType === 'touch') return false;
    if (ev?.sourceCapabilities?.firesTouchEvents) return false;   // Chrome marks compat events
    if (this.fingers > 0) return false;
    if (this.now() - this.lastTouch < this.grace) return false;
    return this.last !== 'touch';
  }

  // fn() runs on each finger landing (touchstart, or pointerdown of type touch).
  onTouch(fn) {
    this._touchListeners.add(fn);
    return () => this._touchListeners.delete(fn);
  }

  _fire() {
    for (const fn of [...this._touchListeners]) {
      try { fn(); } catch (err) { console.warn('pointer-origin listener failed', err); }
    }
  }
}

// The page's one instance, fed from window-level capture listeners so no component
// can stop an event from reaching it.
export const pointerOrigin = new PointerOrigin();

const win = globalThis.window;
if (win && typeof win.addEventListener === 'function') {
  pointerOrigin.hasTouchEvents = 'ontouchstart' in win;
  const note = (e) => pointerOrigin.note(e);
  const opts = { capture: true, passive: true };
  for (const t of [...TOUCH_EVENTS, ...POINTER_EVENTS]) win.addEventListener(t, note, opts);
}
