// Panning a tmux window bigger than this view, and the stiff pinch — the pure parts.
//
// Under tmux's `window-size latest` a window takes the size of the client that
// attached, typed or resized last. A phone watching a session a bigger computer is
// typing in is then smaller than the window and tmux draws only a crop of it. The
// server reports this view's client and window sizes and where the crop is (a
// TmuxViewInfo: {cw, ch, sl, ww, wh, ox, oy, win, pan}; pkg/tmux/view.go); a two-finger
// drag pans the crop (TmuxPan, whole cells); a pinch changes the text size, but only
// after a deliberately large movement.
//
// Dependency-free so it loads under node for the unit tests
// (test/terminal-pan.test.mjs).

// A two-finger gesture is classified ONCE, at its first significant movement: when
// the finger distance or the midpoint has moved CLASSIFY_PX from where they started.
// Pinch if the distance changed more than the midpoint travelled, else pan. A pan
// moves both fingers together (distance ~constant); a pinch moves them apart — even
// with one finger held still, the distance changes twice as fast as the midpoint.
export const CLASSIFY_PX = 10;

// The pinch is stiff: a step needs the distance to have grown to PINCH_RATIO times
// the reference AND by at least PINCH_MIN_PX (or shrunk to 1/PINCH_RATIO AND by
// PINCH_MIN_PX). Each step re-bases the reference, so every further step needs the
// same again. A step is PINCH_STEP_PX of font size.
export const PINCH_RATIO = 1.25;
export const PINCH_MIN_PX = 60;
export const PINCH_STEP_PX = 2;

// Pans go to the server at most this often (the cells in between add up).
export const PAN_THROTTLE_MS = 50;

const dist = (p) => Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y);
const mid = (p) => ({ x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 });
const two = (p) => Array.isArray(p) && p.length === 2;

// One two-finger gesture: start(points), then move(points) for each touchmove.
// move() returns
//   { kind: 'pending' }                     not classified yet
//   { kind: 'pan', dx, dy }                 midpoint travel since the last move, px
//   { kind: 'pinch', step }                 step: +1 bigger, -1 smaller, 0 nothing yet
//   null                                    not a two-finger gesture (any more)
export class TwoFingerGesture {
  constructor({ classifyPx = CLASSIFY_PX, ratio = PINCH_RATIO, minPx = PINCH_MIN_PX } = {}) {
    this.classifyPx = classifyPx; this.ratio = ratio; this.minPx = minPx;
    this.end();
  }

  start(points) {
    if (!two(points)) { this.end(); return; }
    this.kind = 'pending';
    this.d0 = dist(points);
    this.m0 = mid(points);
    this.last = this.m0;
    this.ref = this.d0;
  }

  get active() { return this.kind !== null; }

  move(points) {
    if (!this.kind) return null;
    if (!two(points)) { this.end(); return null; }
    const d = dist(points), m = mid(points);
    if (this.kind === 'pending') {
      const dd = Math.abs(d - this.d0);
      const dm = Math.hypot(m.x - this.m0.x, m.y - this.m0.y);
      if (Math.max(dd, dm) < this.classifyPx) return { kind: 'pending' };
      this.kind = dd > dm ? 'pinch' : 'pan';
      // The travel that classified it as a pan counts toward the pan.
      this.last = this.m0;
    }
    if (this.kind === 'pan') {
      const out = { kind: 'pan', dx: m.x - this.last.x, dy: m.y - this.last.y };
      this.last = m;
      return out;
    }
    return { kind: 'pinch', step: this._pinchStep(d) };
  }

  _pinchStep(d) {
    const ref = this.ref;
    if (d >= ref * this.ratio && d - ref >= this.minPx) { this.ref = d; return 1; }
    if (d * this.ratio <= ref && ref - d >= this.minPx) { this.ref = d; return -1; }
    return 0;
  }

  end() { this.kind = null; this.d0 = 0; this.m0 = null; this.last = null; this.ref = 0; }
}

// Finger travel (px) -> whole cells to pan, the remainder carried. Content follows
// the fingers: dragging LEFT shows columns further RIGHT, so the cells are the
// negated travel. take() hands out what has added up and zeroes it.
export class PanCells {
  constructor() { this.reset(); }
  reset() { this.accX = 0; this.accY = 0; this.cols = 0; this.rows = 0; }
  add(dxPx, dyPx, cellW, cellH) {
    if (!(cellW > 0) || !(cellH > 0)) return;
    this.accX -= dxPx; this.accY -= dyPx;
    const c = Math.trunc(this.accX / cellW) || 0, r = Math.trunc(this.accY / cellH) || 0;
    this.accX -= c * cellW; this.accY -= r * cellH;
    this.cols += c; this.rows += r;
  }
  get pending() { return this.cols !== 0 || this.rows !== 0; }
  take() { const out = { dx: this.cols, dy: this.rows }; this.cols = 0; this.rows = 0; return out; }
}

// A TmuxViewInfo, checked: numbers or null.
export function normalizeView(v) {
  if (!v || typeof v !== 'object') return null;
  const n = (x) => (Number.isFinite(Number(x)) ? Math.max(0, Math.trunc(Number(x))) : 0);
  const out = { cw: n(v.cw), ch: n(v.ch), sl: n(v.sl), ww: n(v.ww), wh: n(v.wh), ox: n(v.ox), oy: n(v.oy), win: String(v.win ?? ''),
    // Held by a pan (not following the cursor): see back-to-live.js.
    pan: v.pan === true };
  if (!out.cw || !out.ch || !out.ww || !out.wh) return null;
  return out;
}

// The rows of the client the window is drawn in (the status line takes the rest).
export const viewRows = (v) => Math.max(0, v.ch - v.sl);

// Whether the window is bigger than this view's client, either way.
export function isLarger(v) {
  return !!v && (v.ww > v.cw || v.wh > viewRows(v));
}

// The chip's numbers: what is visible of the window, of the window.
//   chipText({cw:58, ch:31, sl:1, ww:180, wh:50}) -> '58×30 of 180×50'
export function chipText(v, { showAll = false } = {}) {
  if (showAll) return 'Show all ✓';
  if (!v) return '';
  return `${Math.min(v.cw, v.ww)}×${Math.min(viewRows(v), v.wh)} of ${v.ww}×${v.wh}`;
}

// The sides that have more of the window beyond the crop.
export function edges(v) {
  if (!isLarger(v)) return { left: false, right: false, top: false, bottom: false };
  const rows = viewRows(v);
  return {
    left: v.ox > 0,
    right: v.ww > v.cw && v.ox + v.cw < v.ww,
    top: v.oy > 0,
    bottom: v.wh > rows && v.oy + rows < v.wh,
  };
}

// Show all: the largest whole font size (px, at least min) at which `cols` × `rows`
// cells fit in availW × availH, given the cell size cellW × cellH measured at
// fontSize. Cells scale with the font; the caller re-measures and steps down if the
// real cells come out bigger than the estimate.
export function fitFontSize({ cols, rows, availW, availH, cellW, cellH, fontSize, min = 2, max = 32 }) {
  if (!(cols > 0 && rows > 0 && availW > 0 && availH > 0 && cellW > 0 && cellH > 0 && fontSize > 0)) return null;
  const byW = (availW / cols) * (fontSize / cellW);
  const byH = (availH / rows) * (fontSize / cellH);
  return Math.max(min, Math.min(max, Math.floor(Math.min(byW, byH))));
}

// Which corner the chip goes in: the top right, unless the cursor is in the top
// rows (then the bottom right). `cursorRow` is 0-based in the view.
export function chipCorner(cursorRow, rows, band = 2) {
  if (!(rows > 0)) return 'top';
  return Number.isFinite(cursorRow) && cursorRow < band ? 'bottom' : 'top';
}
