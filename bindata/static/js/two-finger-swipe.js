// Two-finger swipes on the phone — the pure parts.
//
// One finger stays exactly as it was (a drag scrolls, a tap clicks, a hold selects).
// Two fingers that travel together make a swipe: vertical walks the session's windows
// (a feed with previews), horizontal is reported to the host, which owns the options
// around the terminal (README § Host bridge, "Two-finger swipes").
//
// The finger count is fixed once the first LOCK_PX of midpoint travel have passed: two
// fingers by then, and the gesture is decided; one finger never starts a swipe, and a
// finger added or lifted later ends it. The direction is locked at the same moment, 2:1
// (a diagonal is not a swipe and is never one for the rest of the gesture). A swipe
// acts after COMMIT_PX of travel or on a flick; one STEP is a third of the terminal's
// height (vertical) or width (horizontal). Speed is computed from the touch events' own
// timestamps, never from timers.
//
// Dependency-free so it loads under node for the unit tests (test/two-finger-swipe.test.mjs).

export const LOCK_PX = 12;
export const LOCK_RATIO = 2;
export const COMMIT_PX = 60;
// Fast enough to act before COMMIT_PX: px per ms, over the last FLICK_WINDOW_MS of events.
export const FLICK_SPEED = 0.5;
export const FLICK_WINDOW_MS = 100;
export const STEP_FRACTION = 1 / 3;
// A finger resting on a window this long, the real terminal replaces the preview. A
// display choice only (the page decides nothing by it).
export const REST_MS = 300;

const mid = (p) => ({ x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 });

// Steps for `travel` px along an axis whose terminal side is `size` px: 0 below
// COMMIT_PX; then at least one, plus one more for every STEP of travel. Signed.
export function stepsFor(travel, size) {
  const d = Math.abs(travel);
  if (d < COMMIT_PX) return 0;
  const step = Math.max(1, size * STEP_FRACTION);
  return Math.sign(travel) * Math.max(1, Math.floor(d / step));
}

// Where a feed lands: `from` is an index into a list of `len`, `steps` signed. The
// target is clamped to the ends; `bounced` is how many steps past an end were asked for
// (the overshoot the page springs back from; nothing is selected for it).
export function feedTarget(len, from, steps) {
  if (!(len > 0)) return { index: -1, bounced: 0 };
  const want = from + steps;
  const index = Math.max(0, Math.min(len - 1, want));
  return { index, bounced: want - index };
}

// Window order for a feed: the ids of the session's windows, and where the active one is.
export function feedStart(windows, activeId) {
  const ids = (windows || []).map((w) => w.id);
  return { ids, from: ids.indexOf(activeId) };
}

// A damped overshoot, px, for a swipe asking `bounced` steps past an end after `travel`
// px of finger travel beyond the committing distance: grows slowly, never past MAX.
export const BOUNCE_MAX_PX = 36;
export function overshoot(extraPx) {
  const x = Math.abs(extraPx);
  return Math.sign(extraPx) * BOUNCE_MAX_PX * (1 - Math.exp(-x / 120));
}

// One gesture: start(points, t), move(points, t, size) per touchmove, end(t) per lift.
// `points` are {x, y} per finger, `t` the event's own timeStamp in ms, `size` {w, h} the
// terminal's size. move() returns
//   null                                   not (or no longer) a swipe
//   { kind: 'pending' }                    fewer than LOCK_PX travelled
//   { kind: 'swipe', axis, dir, steps, travel, flick }
//        axis 'v' | 'h'; dir 'up' | 'down' | 'left' | 'right' (the way the fingers move);
//        steps signed: negative = up / left; travel signed px along the axis
// end() returns the same shape (kind 'end'), or null when nothing was committed.
export class TwoFingerSwipe {
  constructor() { this.reset(); }

  reset() {
    this.state = 'idle';      // idle | pending | locked | dead
    this.axis = null;
    this.m0 = null;
    this.samples = [];
    this.last = null;
  }

  get active() { return this.state === 'pending' || this.state === 'locked'; }
  get locked() { return this.state === 'locked'; }

  start(points, t = 0) {
    this.reset();
    // Starts with two fingers only: a gesture that begins with one is today's, whatever
    // a second finger does later.
    if (!Array.isArray(points) || points.length !== 2) { this.state = 'dead'; return; }
    this.state = 'pending';
    this.m0 = mid(points);
    this.samples = [{ t, x: this.m0.x, y: this.m0.y }];
  }

  _flick(axis) {
    const s = this.samples;
    if (s.length < 2) return false;
    const end = s[s.length - 1];
    let first = end;
    for (let i = s.length - 2; i >= 0 && end.t - s[i].t <= FLICK_WINDOW_MS; i--) first = s[i];
    const dt = end.t - first.t;
    if (dt <= 0) return false;
    const d = axis === 'v' ? end.y - first.y : end.x - first.x;
    return Math.abs(d) / dt >= FLICK_SPEED;
  }

  // Signed px/ms along the locked axis over the last FLICK_WINDOW_MS of events (their own
  // timestamps), 0 with too little to go on.
  velocity() {
    const s = this.samples;
    if (s.length < 2 || !this.axis) return 0;
    const end = s[s.length - 1];
    let first = end;
    for (let i = s.length - 2; i >= 0 && end.t - s[i].t <= FLICK_WINDOW_MS; i--) first = s[i];
    const dt = end.t - first.t;
    if (dt <= 0) return 0;
    return ((this.axis === 'v' ? end.y - first.y : end.x - first.x)) / dt;
  }

  _result(kind, size) {
    const m = this.last;
    const dx = m.x - this.m0.x, dy = m.y - this.m0.y;
    const v = this.axis === 'v';
    const travel = v ? dy : dx;
    const flick = this._flick(this.axis);
    let steps = stepsFor(travel, v ? size.h : size.w);
    if (!steps && flick && Math.abs(travel) > 0) steps = Math.sign(travel);
    const dir = v ? (travel < 0 ? 'up' : 'down') : (travel < 0 ? 'left' : 'right');
    return { kind, axis: this.axis, dir, steps, travel, flick, velocity: this.velocity() };
  }

  move(points, t = 0, size = { w: 1, h: 1 }) {
    if (!this.active) return null;
    // A finger added or lifted ends it for good.
    if (!Array.isArray(points) || points.length !== 2) { this.state = 'dead'; return null; }
    const m = mid(points);
    this.last = m;
    this.samples.push({ t, x: m.x, y: m.y });
    if (this.samples.length > 32) this.samples.shift();
    if (this.state === 'pending') {
      const dx = m.x - this.m0.x, dy = m.y - this.m0.y;
      if (Math.hypot(dx, dy) < LOCK_PX) return { kind: 'pending' };
      const ax = Math.abs(dx), ay = Math.abs(dy);
      if (ay >= LOCK_RATIO * ax) this.axis = 'v';
      else if (ax >= LOCK_RATIO * ay) this.axis = 'h';
      else { this.state = 'dead'; return null; }
      this.state = 'locked';
    }
    return this._result('swipe', size);
  }

  // The lift. Null when it never locked, or was cut short by a finger count change.
  end(size = { w: 1, h: 1 }) {
    const out = this.state === 'locked' && this.last ? this._result('end', size) : null;
    this.reset();
    return out;
  }
}

// ---- the vertical feed as one tall page --------------------------------------------
//
// The session's windows are stacked on a strip, one page (the terminal's height) each. The
// strip follows the fingers 1:1 (`y`, px, 0 = the first window at the top, -(n-1)*pageH = the
// last), keeps moving after a flick, and snaps to a window. All pure here; the DOM is
// swipe-strip.js.

// How far a release keeps travelling: velocity (px/ms, from the events' timestamps) times this.
export const FLING_MS = 400;
// The animation to the snapped window: distance over speed, kept within these bounds, ms.
export const SETTLE_MIN_MS = 180;
export const SETTLE_MAX_MS = 600;

// Where the strip is drawn for a raw position `y`: inside its ends as is, past them damped
// (the overshoot springs back on release).
export function rubber(y, count, pageH) {
  const min = -Math.max(0, count - 1) * pageH;
  if (y > 0) return overshoot(y);
  if (y < min) return min + overshoot(y - min);
  return y;
}

// The window the strip snaps to on release. `y0` is where the gesture began (a window's
// position, or mid-travel when it caught a moving strip), `y` the raw position now and
// `velocity` the release speed along y. The window nearest the projected rest wins; a drag
// past COMMIT_PX that would land back where it began goes one window the way it was dragged.
export function settleIndex({ y0, y, velocity = 0, pageH, count }) {
  if (!(count > 0) || !(pageH > 0)) return 0;
  const last = count - 1;
  const clamp = (i) => Math.max(0, Math.min(last, i));
  const start = clamp(Math.round(-y0 / pageH));
  let idx = clamp(Math.round(-(y + velocity * FLING_MS) / pageH));
  const moved = y - y0;
  if (idx === start && Math.abs(moved) >= COMMIT_PX) idx = clamp(start + (moved < 0 ? 1 : -1));
  return idx;
}

// How long the animation from `y` to the window at `idx` takes.
export function settleMs(y, idx, pageH, velocity = 0) {
  const dist = Math.abs(-idx * pageH - y);
  const speed = Math.max(Math.abs(velocity), 0.8);
  return Math.round(Math.max(SETTLE_MIN_MS, Math.min(SETTLE_MAX_MS, dist / speed)));
}

// A step asked by the host (its arrow buttons, bridge command windowSwipe): the strip is
// released as a flick that settles one window on, so the step animates exactly as a swipe
// does (settleIndex, settleMs). `y` is the strip's position now (where begin() caught it),
// `index` the window it rests on or is heading to, `delta` +1 the next window, -1 the
// previous. Returns the window it lands on, the release speed whose projected rest is that
// window, and `moved` (false at an end: the speed then only finishes the way to `index`).
export function stepFling({ y, index, delta, pageH, count }) {
  if (!(count > 0) || !(pageH > 0) || index < 0) return null;
  const to = Math.max(0, Math.min(count - 1, index + Math.sign(delta || 0)));
  return { index: to, velocity: (-to * pageH - y) / FLING_MS, moved: to !== index };
}
