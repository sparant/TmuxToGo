// tile-grid — ONE set of rules for every surface that shows windows as tiles or rows and
// lets a person browse them (item 233): the Pinned bar and paged grid, Last used, Exposé,
// the Work Queue and the recents strip (the Windows sidebar left it again: item 251,
// second pass, see SURFACES). The user (2026-11-29): "build
// it once … so a fix or improvement in one helps all. Not copies per surface."
//
// This file is the PURE half: no DOM, no timers, no imports but the import-free short-box
// rule (short-box.js, item 260), so `node --test` loads it
// (test/tile-grid.test.mjs). The DOM half is tile-grid-view.js (TileGridView), which a
// surface attaches to its container with a settings object and a small adapter.
//
// What lives here (each part says which old module it came from; those copies are gone,
// item 233 phase 9; test/tile-grid-one-module.test.mjs keeps it so):
//
//   • the grid shape: Exposé's adaptive N×N and its keyboard-up rule (expose-density.js),
//     the best-aspect fit for a fixed count (panel-region.js tileGrid), the Pinned grid's
//     fixed cells and MIN_TILE_H row cut (pinned-grid.js, gone) — and pageGrid(), which folds
//     them into one call that also takes the flow axis, the dots and a header band;
//   • the flow: flowAxis() — along the container's LONG side (user, 2026-11-29, Q1);
//   • pages: the page arithmetic (last-used.js pageCount … dotsPanScroll), paginate()
//     with a section's header repeated at the top of every page it reaches, pageKeepingIn;
//   • the dots: dotsModel / dotAt, and the dots-drag pan (dotsPanGain / dotsPanScroll);
//   • the press: Gesture — tap / hold / scrub / pan, ONE hold time (300 ms, Q3), the
//     still-hold-then-lift rule per surface kind, tap modes (select, arm then confirm),
//     the optional flick (Q6) — and EdgeStep, the item-222 edge rule (enter the zone at
//     either end of the flow axis: one page; leave and re-enter for another; no timers)
//     used by the scrub and by a drag alike (tile-scrub.js, tap-hover.js, hold-scrub.js);
//   • the keyboard: cursorMove() — arrows through the pages, PageUp/PageDown, Home/End;
//   • the per-surface defaults (SURFACES) from the plan's settings table and the user's
//     answers (Q1–Q7, 2026-11-29).
//
// The shown page, the cursor and the scrub are PAGE-LOCAL state, as a scroll position is
// (DESIGN-view-description.md § 1; user Q5): nothing here is a choice or a message.

import { shortBox } from './short-box.js';

// =========================================================================================
// The press: slop, the one hold time, the lift rule, the edge zone
// =========================================================================================

// How far the finger may wander and still be a tap (below the browsers' own tap slop).
export const SLOP_PX = 10;
// THE ONE HOLD TIME (user, 2026-11-29, Q3: 300 ms for tiles and lists alike): a still
// finger down this long is a hold — the "press and hold to look". The binding owns the
// one timer that measures it; a hold is time by definition and changes no choice.
export const HOLD_MS = 300;
// THE LIFT RULE (user, 2026-11-16): a scrub only looks; lifting ends the look. true would
// make a lift over a tile at the end of a scrub select it.
export const LIFT_SELECTS = false;

// EDGE PAGE STEP (item 222). The zone is a fraction of a tile, clamped to a pixel range.
export const EDGE_ZONE_TILE_FRACTION = 0.4;
export const EDGE_ZONE_MIN_PX = 20;
export const EDGE_ZONE_MAX_PX = 40;

export function edgeZoneSize(tileSize = 0) {
  const z = tileSize * EDGE_ZONE_TILE_FRACTION;
  return Math.min(EDGE_ZONE_MAX_PX, Math.max(EDGE_ZONE_MIN_PX, z));
}

// How far one page step scrolls: the visible extent, snapped down to whole tiles (at
// least one) when the strip snaps and the tile size is known. A paged scroller passes
// its page extent as `tileSize` with `snaps`, so one step is one page.
export function pageStepSize({ extent = 0, tileSize = 0, snaps = false } = {}) {
  if (snaps && tileSize > 0) return Math.max(1, Math.floor(extent / tileSize + 1e-6)) * tileSize;
  return extent;
}

// The zone a coordinate is in: 'start', 'end' or ''. `lo`/`hi`: the box's client edges
// along the axis.
export function edgeZoneAt(pos, lo, hi, tileSize = 0) {
  const z = Math.min(edgeZoneSize(tileSize), (hi - lo) / 2);
  if (pos < lo + z) return 'start';
  if (pos > hi - z) return 'end';
  return '';
}

// The tile under a point, from the tiles' client rectangles ({ id, left, top, right,
// bottom }). Left/top inclusive, right/bottom exclusive. '' = none.
export function tileAtPoint(rects, x, y) {
  for (const r of rects || []) {
    if (!r || !r.id) continue;
    if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) return r.id;
  }
  return '';
}

// Which way a container can scroll: 'x', 'y', or '' when everything fits ('y' wins).
export function panAxis({ scrollWidth = 0, clientWidth = 0, scrollHeight = 0, clientHeight = 0 } = {}) {
  if (scrollHeight - clientHeight > 1) return 'y';
  if (scrollWidth - clientWidth > 1) return 'x';
  return '';
}

// The CSS touch-action for tiles in a container that pans along `axis`.
export function tileTouchAction(axis) {
  if (axis === 'x') return 'pan-x';
  if (axis === 'y') return 'pan-y';
  return 'none';
}

// ---- edge step: a state, not a timer ---------------------------------------------------
//
// Fires once per ENTRY into an end zone of the flow axis: { kind: 'page', dir, by } or
// null. No step at an end (the zone still counts as entered, so scrolling back does not
// step by itself). Used by Gesture.edge (the scrub) and directly by a drag (a held tile
// dragged to an edge: one page per entry, replacing the 550 ms dwell timer chain).
export class EdgeStep {
  constructor() { this.zone = ''; }
  // `box` = { lo, hi, scroll, scrollMax, tileSize, snaps }.
  step(pos, box) {
    if (!box) return null;
    const zone = edgeZoneAt(pos, box.lo, box.hi, box.tileSize);
    const entered = zone && zone !== this.zone;
    this.zone = zone;
    if (!entered) return null;
    const dir = zone === 'start' ? -1 : 1;
    const room = dir < 0 ? box.scroll : box.scrollMax - box.scroll;
    if (room <= 1) return null;
    const by = Math.min(room, pageStepSize({ extent: box.hi - box.lo, tileSize: box.tileSize, snaps: box.snaps }));
    return { kind: 'page', dir, by };
  }
  reset() { this.zone = ''; }
}

// ---- flick (Q6: kept, as a setting, on for every paged panel) --------------------------
//
// A fast slide along the flow axis turns one page: ≥ FLICK_PX along, at least 1.5× more
// along than across, within FLICK_MS. (last-used.js slideIntent is the x case.)
export const FLICK_PX = 40;
export const FLICK_MS = 300;
// …or, however long the slide took, a release still moving fast along the flow: at least
// FLICK_SPEED px/ms over the last FLICK_WINDOW_MS of moves, lifted within FLICK_WINDOW_MS
// of the last (a look slides slower than this, or stops before it lifts).
export const FLICK_SPEED = 0.4;
export const FLICK_WINDOW_MS = 100;
export const TAP_PX = 10;
export function flickIntent({ dx = 0, dy = 0, ms = 0, axis = 'x' } = {}) {
  const along = axis === 'y' ? dy : dx;
  const across = axis === 'y' ? dx : dy;
  const a = Math.abs(along), c = Math.abs(across);
  if (a <= TAP_PX && c <= TAP_PX) return 'tap';
  if (a >= FLICK_PX && a >= 1.5 * c && ms <= FLICK_MS) return along < 0 ? 'page-next' : 'page-prev';
  return 'slide';
}
// The old name: a horizontal flick.
export function slideIntent({ dx = 0, dy = 0, ms = 0 }) {
  return flickIntent({ dx, dy, ms, axis: 'x' });
}

// ---- the gesture machine ---------------------------------------------------------------
//
// One touch on a surface, over plain numbers (client px and ms). States:
//
//   idle       nothing down;
//   pressed    down, within the slop, for less than the hold time. Lifting is a TAP;
//   scrubbing  moved past the slop across the pan axis, or held still for holdMs: the
//              item under the finger is previewed; the edge zones step pages;
//   panning    moved past the slop ALONG the pan axis before the hold: a scroll, the
//              browser owns it, the gesture is over;
//   armed      (between touches) an arm-confirm item was tapped, or a list's still hold
//              was lifted with holdLift 'keep': the item stays armed / hovered until the
//              next tap (on it: confirm or select; elsewhere: disarm).
//
// Settings:
//   holdMs, slop        the one hold time and slop (defaults HOLD_MS, SLOP_PX);
//   axis                the container's NATIVE pan axis now ('' = the scrub owns every
//                       move: everything fits, or the flick turns the pages);
//   edgeAxis            the axis the edge zones step along (defaults to axis; a flick
//                       surface passes its pages' axis here with axis '');
//   flowAxis            the pages' axis (for a flick; defaults to edgeAxis, then axis);
//   tap                 'select' | 'arm-confirm' | 'select-or-arm' (per item: selectsOnTap);
//   selectsOnTap(id)    for 'select-or-arm' (default: every item selects);
//   holdLift            'restore' (tiles: the preview was the look, it ends) | 'keep'
//                       (lists: no thumbnail to look at, the hover stays up) — Q3;
//   liftSelects         the lift rule (LIFT_SELECTS);
//   flick               a fast slide along flowAxis turns a page (Q6);
//   slideScrubs         true (default: the panels) = a slide across the pan axis, or any
//                       slide when axis is '', is a scrub at once (233); false (the bars:
//                       the recents strip and the docked Pinned bar, item 274) = only a
//                       still hold starts a look: a move past the slop before it is the
//                       browser's pan (along) or nothing (across, or a bar that fits), and
//                       ends the press — "a drag pans; a hold after a continued pause".
//
// The binding calls down() / move() / hold() (when its one timer fires: the hold, item 259) / lift(), and
// edge() on every scrubbing move. Nothing here waits.
export class Gesture {
  constructor({
    slop = SLOP_PX, holdMs = HOLD_MS, axis = '', edgeAxis, flowAxis = '', tap = 'select',
    selectsOnTap = null, holdLift = 'restore', liftSelects = LIFT_SELECTS, flick = false,
    slideScrubs = true,
  } = {}) {
    this.slop = slop;
    this.holdMs = holdMs;
    this.axis = axis;
    this.edgeAxis = edgeAxis ?? axis;
    this.flowAxis = flowAxis || this.edgeAxis || axis || 'x';
    this.tap = tap;
    this.selectsOnTap = typeof selectsOnTap === 'function' ? selectsOnTap : null;
    this.holdLift = holdLift;
    this.liftSelects = liftSelects;
    this.flick = !!flick;
    this.slideScrubs = slideScrubs !== false;
    this.state = 'idle';
    this.zone = '';           // kept in step with the EdgeStep
    this.moved = false;       // been past the slop at some point
    this.held = false;        // became a scrub by the hold (not by moving)
    this.armedId = '';        // the armed / kept item between touches
    this.x0 = 0; this.y0 = 0; this.t0 = 0;
    this.x = 0; this.y = 0;
    this._trail = [];         // recent [x, y, t] of the finger (the flick's release speed)
    this._edge = new EdgeStep();
  }

  get scrubbing() { return this.state === 'scrubbing'; }
  get armed() { return this.armedId; }

  down(x, y, t) {
    this.state = 'pressed';
    this.moved = false;
    this.held = false;
    this.x0 = x; this.y0 = y; this.t0 = t;
    this.x = x; this.y = y;
    this._trail = [[x, y, t]];
    this._edge.reset(); this.zone = '';
  }

  // Returns true when THIS move turned the press into a scrub. `t` (optional) feeds the
  // flick's release speed.
  move(x, y, t) {
    if (this.state === 'idle' || this.state === 'panning') return false;
    this.x = x; this.y = y;
    if (Number.isFinite(t)) {
      this._trail.push([x, y, t]);
      while (this._trail.length > 2 && t - this._trail[1][2] >= FLICK_WINDOW_MS) this._trail.shift();
    }
    const dx = x - this.x0;
    const dy = y - this.y0;
    if (Math.hypot(dx, dy) <= this.slop) return false;
    this.moved = true;
    if (this.state !== 'pressed') return false;
    // A bar (slideScrubs false, item 274): before the hold, a move past the slop is never a
    // look — along the bar the browser pans it, across it (or on a bar that fits, touch-action
    // none) nothing; the press is over and no hold can start for it.
    if (!this.slideScrubs) { this.state = 'panning'; return false; }
    const along = this.axis === 'x' ? Math.abs(dx) >= Math.abs(dy)
      : this.axis === 'y' ? Math.abs(dy) >= Math.abs(dx) : false;
    if (along) { this.state = 'panning'; return false; }
    this.state = 'scrubbing';
    return true;
  }

  // The binding's hold timer fired for this press: that firing IS the hold, the one signal
  // that holdMs passed. No second clock reading decides it (item 259: WebKit runs a
  // setTimeout(f, 300) callback when its own performance.now() says 299.99… ms, and a
  // re-check against that clock dropped about one hold in twelve on the iPhone). A stale
  // timer is the binding's to stop, by state: it clears the timer at the lift, a cancel, a
  // move past the slop and the next press, and fires it only for the same live press
  // (bindHold in tile-grid-view.js). Here: only a press still 'pressed' becomes a scrub.
  // Returns true when it turned the press into a scrub.
  hold() {
    if (this.state !== 'pressed') return false;
    this.state = 'scrubbing';
    this.held = true;
    return true;
  }

  // The finger at `pos` along the pan axis while scrubbing; see EdgeStep.
  edge(pos, box) {
    if (this.state !== 'scrubbing' || !this.edgeAxis || !box) return null;
    const act = this._edge.step(pos, box);
    this.zone = this._edge.zone;
    return act;
  }

  // The tap mode for item `id`.
  tapMode(id) {
    if (this.tap === 'select-or-arm') return (this.selectsOnTap ? this.selectsOnTap(id) : true) ? 'select' : 'arm-confirm';
    return this.tap === 'arm-confirm' ? 'arm-confirm' : 'select';
  }

  // The finger lifted at (x, y) at time t over item `overId` ('' = none). Ends the touch
  // and returns what to do:
  //   { kind: 'select', id }     select it (a tap on a select item, a confirm, a kept
  //                              hover tapped again, or liftSelects at a scrub's end);
  //   { kind: 'arm', id }        arm it (first tap on an arm-confirm item);
  //   { kind: 'confirm', id }    the armed item tapped again;
  //   { kind: 'disarm' }         a tap off the armed / kept item (spent);
  //   { kind: 'keep', id }       a still hold lifted on a list: the hover stays (armed);
  //   { kind: 'page', dir }      a flick turned a page (and the look ends);
  //   { kind: 'restore' }        a scrub ended: the look ends;
  //   { kind: 'none' }           a tap on nothing with nothing armed.
  lift(overId = '', t = this.t0, x = this.x, y = this.y) {
    const state = this.state;
    const held = this.held;
    this.end();
    if (state === 'idle' || state === 'panning') return { kind: 'none' };
    if (state === 'scrubbing') {
      if (this.flick && !held) {
        const f = this.flickAt(x, y, t);
        if (f === 'page-next' || f === 'page-prev') {
          this.armedId = '';
          return { kind: 'page', dir: f === 'page-next' ? 1 : -1 };
        }
      }
      if (held && !this.moved && this.holdLift === 'keep' && overId) {
        this.armedId = overId;
        return { kind: 'keep', id: overId };
      }
      this.armedId = '';
      if (overId && this.liftSelects) return { kind: 'select', id: overId };
      return { kind: 'restore' };
    }
    // A tap.
    const was = this.armedId;
    if (!overId) {
      this.armedId = '';
      return was ? { kind: 'disarm' } : { kind: 'none' };
    }
    if (this.tapMode(overId) === 'select') {
      this.armedId = '';
      return { kind: 'select', id: overId };
    }
    if (was === overId) {
      this.armedId = '';
      return { kind: 'confirm', id: overId };
    }
    this.armedId = overId;
    return { kind: 'arm', id: overId };
  }

  // Was the slide lifted at (x, y, t) a flick along the flow? Quick overall (flickIntent),
  // or long but released fast: the last FLICK_WINDOW_MS moved FLICK_SPEED px/ms along the
  // flow, the same way as the whole slide (which is FLICK_PX along and mostly along).
  flickAt(x, y, t) {
    const dx = x - this.x0, dy = y - this.y0;
    const quick = flickIntent({ dx, dy, ms: t - this.t0, axis: this.flowAxis });
    if (quick !== 'slide' || t - this.t0 <= FLICK_MS) return quick;
    const ax = this.flowAxis === 'y';
    const along = ax ? dy : dx, across = ax ? dx : dy;
    if (Math.abs(along) < FLICK_PX || Math.abs(along) < 1.5 * Math.abs(across)) return 'slide';
    // The speed of the last moves before the release (the finger stops moving a moment
    // before it lifts), and only when it lifted right after them.
    const last = this._trail[this._trail.length - 1];
    if (!last || t - last[2] > FLICK_WINDOW_MS) return 'slide';
    const from = this._trail.find((p) => last[2] - p[2] <= FLICK_WINDOW_MS);
    if (!from || from === last) return 'slide';
    const ms = Math.max(1, last[2] - from[2]);
    const recent = (ax ? last[1] - from[1] : last[0] - from[0]);
    if (Math.sign(recent) !== Math.sign(along) || Math.abs(recent) / ms < FLICK_SPEED) return 'slide';
    return along < 0 ? 'page-next' : 'page-prev';
  }

  // Forget any armed item (Escape, the surface closed, a preview cancelled elsewhere).
  disarm() { this.armedId = ''; }

  end() { this.state = 'idle'; this.zone = ''; this._edge.reset(); }
}

// =========================================================================================
// Lists' tap rules: the Windows sidebar's items (and the recents strip's, all select)
// =========================================================================================

export const TAP_SLOP_PX = SLOP_PX;

export function outsideAction({ current = '', pointerType = '', isPrimary = true, more = false } = {}) {
  if (!current) return 'pass';
  if (more || pointerType !== 'touch' || !isPrimary) return 'cancel-pass';
  return 'cancel';
}

// Which sidebar items a tap selects at once: window rows ('w'), session tabs ('s'),
// captures and marks ('m'), clipboard entries ('b'). The '+' entries arm then confirm.
export function selectsOnTap(key = '') {
  return key.startsWith('w\n') || key.startsWith('s\n') || key.startsWith('m\n') || key.startsWith('b\n');
}

// =========================================================================================
// A DOM-shaped helper that touches only what it is given
// =========================================================================================

/** The path from `el` up through its ancestors, crossing shadow roots. */
export function pathFrom(el) {
  const out = [];
  for (let n = el; n; n = n.parentNode || n.host) out.push(n);
  return out;
}

// =========================================================================================
// Grid shape (expose-density.js): Exposé's adaptive N×N and the keyboard-up rule
// =========================================================================================

export const GRID_SIZES = [2, 3];
export const DEFAULT_GRID = 3;
export function normalizeGrid(value) {
  return GRID_SIZES.includes(value) ? value : DEFAULT_GRID;
}
// See expose-density.js for the full account of the thresholds (user, 2026-11-17).
export const HALF_BELOW = 0.6;
export const SMALL_SHORT = 500;
export const SMALL_LONG = 1000;
export const HALF_SMALL_SHORT = 400;
export const HALF_SMALL_AREA = 220000;
export const ADAPTIVE_GRIDS = [3];
export const KBD_WIDE = 700;
export const KBD_ONE_ROW = 240;

export function keyboardCover({ boxBottom = 0, boxHeight = 0, kbdTop = 0, padBottom = 0 } = {}) {
  const overlap = Math.min(Math.max(0, boxBottom - kbdTop), Math.max(0, boxHeight));
  const extra = Math.max(0, overlap - Math.max(0, padBottom));
  return { overlap, extra, covered: extra > 0 ? overlap : 0 };
}

const positive = (v) => Number.isFinite(v) && v > 0;

export function isHalfBox({ width = 0, height = 0, viewWidth = 0, viewHeight = 0 } = {}) {
  if (!positive(width) || !positive(height) || !positive(viewWidth) || !positive(viewHeight)) return false;
  return width * height < HALF_BELOW * viewWidth * viewHeight;
}

export function isSmallBox(box = {}) {
  const { width = 0, height = 0 } = box;
  if (!positive(width) || !positive(height)) return false;
  const short = Math.min(width, height), long = Math.max(width, height);
  if (isHalfBox(box)) return short < HALF_SMALL_SHORT && width * height < HALF_SMALL_AREA;
  return short < SMALL_SHORT && long < SMALL_LONG;
}

export function gridShape(grid, box = {}) {
  const n = normalizeGrid(grid);
  const covered = positive(box.covered) ? box.covered : 0;
  if (covered > 0 && positive(box.height) && positive(box.width)) {
    const base = gridShape(grid, { ...box, covered: 0 });
    const vis = box.height - covered;
    const rows = Math.min(base.rows, vis < KBD_ONE_ROW ? 1 : 2);
    if (!ADAPTIVE_GRIDS.includes(n)) return { cols: base.cols, rows };
    return { cols: Math.min(base.cols, box.width >= KBD_WIDE ? 3 : 2), rows };
  }
  if (ADAPTIVE_GRIDS.includes(n) && isSmallBox(box)) return { cols: 2, rows: 2 };
  if (ADAPTIVE_GRIDS.includes(n) && isHalfBox(box)) {
    return box.height > box.width ? { cols: 2, rows: 3 } : { cols: 3, rows: 2 };
  }
  return { cols: n, rows: n };
}

// ---- best-aspect fit for a fixed count (panel-region.js tileGrid; Last used's 6) -------
export function tileGrid(n, w, h, { aspect = 1.6, gap = 8, minH = 90 } = {}) {
  const count = Math.max(1, Math.floor(n) || 0);
  let best = null;
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    const tw = (w - gap * (cols - 1)) / cols;
    const th = (h - gap * (rows - 1)) / rows;
    if (tw <= 0 || th <= 0) continue;
    const scale = Math.min(tw / aspect, th);
    if (!best || scale > best.scale + 1e-9) best = { cols, rows, scale, tileW: tw, tileH: th };
  }
  if (!best) return { cols: 1, rows: count, tileW: Math.max(0, w), tileH: minH };
  return { cols: best.cols, rows: best.rows, tileW: best.tileW, tileH: Math.max(minH, best.tileH) };
}

// =========================================================================================
// Page arithmetic (last-used.js): flat lists in pages of `size`
// =========================================================================================

export const DEFAULT_PAGE_SIZE = 6;

export function pageCount(n, size = DEFAULT_PAGE_SIZE) {
  return Math.max(1, Math.ceil(Math.max(0, n) / size));
}

export function clampPage(page, n, size = DEFAULT_PAGE_SIZE) {
  const p = Math.floor(Number(page) || 0);
  return Math.min(Math.max(0, p), pageCount(n, size) - 1);
}

// [start, end) of the indices whose tiles are live: the page shown and its neighbours.
export function liveRange(page, n, size = DEFAULT_PAGE_SIZE) {
  const p = clampPage(page, n, size);
  return [Math.max(0, (p - 1) * size), Math.min(n, (p + 2) * size)];
}

// Where tile `i` goes in a flat list: pages side by side (axis 'x', the default) or
// stacked (axis 'y'), each laid out row-major in `cols` × `rows`, the page's padding
// inside it.
export function tileBox(i, { cols, rows, tileW, tileH, pageW, pageH = 0, gap = 8, pad = 8, axis = 'x' }, size = DEFAULT_PAGE_SIZE) {
  const page = Math.floor(i / size);
  const k = i % size;
  const c = cols > 0 ? k % cols : 0;
  const r = cols > 0 ? Math.floor(k / cols) : k;
  const ox = axis === 'y' ? 0 : page * pageW;
  const oy = axis === 'y' ? page * pageH : 0;
  return {
    page,
    row: Math.min(r, Math.max(0, rows - 1)),
    col: c,
    x: ox + pad + c * (tileW + gap),
    y: oy + pad + r * (tileH + gap),
    width: tileW,
    height: tileH,
  };
}

// The page a scroll position shows (the nearest page boundary: the snap point where the
// pages snap, the page the dots light where they flow freely, item 252). `pageExtent`: the
// page's width (x flow) or height (y flow).
export function pageAt(scroll, pageExtent, n, size = DEFAULT_PAGE_SIZE) {
  if (!(pageExtent > 0)) return 0;
  return clampPage(Math.round(scroll / pageExtent), n, size);
}

// ONE PAGE STEP from a scroll position (the edge zone, a drag held at an end, a flick):
// the next page boundary in direction `dir` (+1 / -1), clamped to the `count` pages. From
// a boundary that is the neighbouring page; from part way between two pages (free scrolling,
// item 252) it is the boundary ahead, so a step never skips a part of a page.
export function pageStep(scroll, pageExtent, dir, count) {
  if (!(pageExtent > 0)) return 0;
  const at = scroll / pageExtent;
  const k = dir > 0 ? Math.floor(at + 1e-3) + 1 : Math.ceil(at - 1e-3) - 1;
  return Math.min(Math.max(0, k), Math.max(0, (count | 0) - 1));
}

// The dots drag: the pages move `dotsPanGain` px per px of finger along the strip, so
// one drag over DOTS_TRAVEL of the strip reaches every page. Axis-free: `pageW` is the
// page extent along the flow, `stripW` the strip's length, `dx` the finger's travel.
export const DOTS_TRAVEL = 0.75;
export function dotsPanGain({ pageW, n, stripW, size = DEFAULT_PAGE_SIZE }) {
  const max = (pageCount(n, size) - 1) * Math.max(0, pageW || 0);
  if (!(stripW > 0) || max <= 0) return 1;
  return Math.max(1, max / (DOTS_TRAVEL * stripW));
}
export function dotsPanScroll({ startScroll = 0, dx = 0, pageW, n, stripW, size = DEFAULT_PAGE_SIZE }) {
  const max = (pageCount(n, size) - 1) * Math.max(0, pageW || 0);
  const s = startScroll - dx * dotsPanGain({ pageW, n, stripW, size });
  return Math.min(max, Math.max(0, s));
}

// =========================================================================================
// The Pinned grid's numbers: fixed cells, the MIN_TILE_H row cut
// =========================================================================================

export const GAP = 8;
export const PAD = 8;
export const DOTS_H = 28;
export const MIN_TILE_H = 72;

// =========================================================================================
// The flow, the page grid, pagination
// =========================================================================================

// THE FLOW (user, 2026-11-29, Q1: the long side). `settings.flow` 'x' | 'y' is used as
// given; 'auto' (the default) reads the measured box: its long side. A tie, or a box not
// measured yet, goes by role — a bar along x, a panel down y ("panels top to bottom").
export function flowAxis(settings = {}, box = {}) {
  const f = settings.flow || 'auto';
  if (f === 'x' || f === 'y') return f;
  const w = Number(box.width) || 0, h = Number(box.height) || 0;
  const fallback = settings.role === 'bar' ? 'x' : 'y';
  if (!(w > 0) || !(h > 0) || w === h) return fallback;
  return w > h ? 'x' : 'y';
}

// The dots strip's thickness (the finger's band; the dots drawn in its inner DOTS_H).
export const DOTS_BAND = DOTS_H + PAD;

// THE COMPACT DOTS (item 260, user 2026-12-01: "in expose and last used and pinned etc. propped
// up split view. can we have the area that shows the page we are on be smaller? it takes up
// too much vertical space in a constrained area"). Where the surface's box is short (the
// shared short-box rule, short-box.js: under 600 px high and at least 320 wide, the rule of
// Exposé's head row, item 249) the strip is DOTS_COMPACT_BAND thick (smaller dots) and the
// tiles get the rest. The finger's target does not shrink with it: each dot's hit area
// reaches DOTS_REACH px further, into the pages' edge (over the page's PAD and a few px of
// the nearest row's edge, across the dots only), so a dot is still a DOTS_COMPACT_BAND +
// DOTS_REACH (30 px) target and a drag along them still pans (tile-grid-view.js CSS).
//
// The surface's box: `box.surfaceBox` when the surface gives one (the Pinned grid and Last
// used: their panel, header included), else `box.shapeBox` (Exposé and the Work Queue: the
// whole overlay, the box its header reads), else for a bar (always thin; the docked Pinned
// bar) the page's window (viewWidth × viewHeight), else the grid's own container.
// `settings.dotsCompact`: true / false forces it (a test, a surface that opts out).
export const DOTS_COMPACT_BAND = 14;
export const DOTS_REACH = 16;
export function dotsCompact(settings = {}, box = {}) {
  if (settings.dotsCompact === true || settings.dotsCompact === false) return settings.dotsCompact;
  const sb = box.surfaceBox && positive(box.surfaceBox.width) && positive(box.surfaceBox.height) ? box.surfaceBox : box.shapeBox;
  if (sb && positive(sb.width) && positive(sb.height)) return shortBox(sb);
  if (settings.role === 'bar') return shortBox({ width: Number(box.viewWidth) || 0, height: Number(box.viewHeight) || 0 });
  return shortBox({ width: Number(box.width) || 0, height: Number(box.height) || 0 });
}
// A section header band's height (the Work Queue's group head, Exposé's session head).
export const HEADER_H = 28;
// A list row's height (the Windows sidebar's rows).
export const ROW_H = 44;

// THE PAGE GRID: one rule set for every surface. `box` = { width, height, viewWidth,
// viewHeight, covered } — the surface's container (CSS px), the window, and how much of
// the box's bottom the software keyboard hides.
//
// settings:
//   flow / role          → the axis (flowAxis);
//   shape                'adaptive' (Exposé's and Pinned's: gridShape at `grid`, default
//                        3, keyboard cover, then the MIN_TILE_H row cut — the two
//                        keyboard-up rules folded into one), { size: n } (best-aspect fit
//                        of n per page, Last used's 6), 'rows' (one column of `rowH` rows,
//                        or `cols` columns), { cols, rows } (fixed), 'bar' (one line
//                        along the flow, tiles sized by the bar's thickness and
//                        `aspect`), 'tabs' (one line of `tabW`-long tabs, or of
//                        `tabMin` or more sharing the page's width — and, given the
//                        item `count`, when every item fits on one page the drawn
//                        items share the WHOLE width, never a page's worth of empty
//                        cells (item 250); `tailW`: the last item is a control that
//                        is that wide (the strip's "⋯"), returned as `lastW`);
//   grid                 2 | 3 for 'adaptive' (Exposé's density setting);
//   dots                 true (default) when the surface pages: the strip comes off the
//                        height (x flow, dots under) or the width (y flow, dots beside);
//                        'moving': no band (the dots are drawn over the pages while they
//                        move);
//   dotsBand             the strip's thickness (DOTS_BAND); dotsBandY beside y pages;
//                        DOTS_COMPACT_BAND at most where the surface's box is short
//                        (dotsCompact, item 260);
//   headerH              a header band reserved at the top of every page (0 = none);
//   gap, pad, minTileH, rowH.
//
// Returns { axis, cols, rows, size, tileW, tileH, pageW, pageH, gap, pad, headerH,
// dotsBand, dotsCompact, lastW } — pageW/pageH the page's box (the scroller's), tile sizes whole px;
// lastW (0 = none) the last item's own width ('tabs' with tailW, all on one page).
export function pageGrid(settings = {}, box = {}) {
  const axis = flowAxis(settings, box);
  const gap = settings.gap ?? GAP;
  const pad = settings.pad ?? PAD;
  const minTileH = settings.minTileH ?? MIN_TILE_H;
  const headerH = Math.max(0, settings.headerH || 0);
  // dots 'moving' (the recents strip, Q2): drawn over the pages' foot only while they
  // move, so they take no band.
  const dots = settings.dots !== false && settings.dots !== 'moving';
  // `dotsBandY`: the band beside y pages, where it costs every tile its width (a surface
  // whose labels need the width keeps it narrow); defaults to `dotsBand`.
  const fullBand = !dots ? 0 : axis === 'y' && settings.dotsBandY != null ? settings.dotsBandY : (settings.dotsBand ?? DOTS_BAND);
  // Item 260: a short box draws the compact strip (never thicker than the surface's own).
  const dotsSmall = fullBand > 0 && dotsCompact(settings, box);
  const dotsBand = dotsSmall ? Math.min(fullBand, DOTS_COMPACT_BAND) : fullBand;
  const width = Math.max(0, Number(box.width) || 0);
  const height = Math.max(0, Number(box.height) || 0);
  const covered = positive(box.covered) ? box.covered : 0;
  const pageW = axis === 'y' ? Math.max(0, width - dotsBand) : width;
  const pageH = axis === 'y' ? height : Math.max(0, height - dotsBand);
  // The part of a page tiles may use: under the header band, above the keyboard.
  const visH = Math.max(0, pageH - covered);
  const innerW = pageW - 2 * pad;
  const innerH = visH - 2 * pad - (headerH ? headerH + gap : 0);
  const shape = settings.shape ?? 'adaptive';
  let cols, rows, tileW, tileH, lastW = 0;
  if (shape === 'bar' || shape === 'tabs') {
    // One line along the flow: the Pinned bar's tiles (the bar's thickness and the tile
    // aspect give the size) or the recents strip's tabs (a fixed tab length).
    const aspect = settings.aspect ?? 1.6;
    if (axis === 'x') {
      rows = 1;
      tileH = Math.max(0, Math.floor(innerH));
      if (shape === 'tabs' && settings.tabMin > 0) {
        // `tabMin`: as many tabs of at least tabMin px as fit, sharing the page's width.
        cols = Math.max(1, Math.floor((innerW + gap) / (settings.tabMin + gap)));
        tileW = Math.max(0, Math.floor((innerW - (cols - 1) * gap) / cols));
        // Item 250: fewer items than fit (the cap at 3 on a wide bar) — the drawn ones
        // share the whole width; a page of cells left empty made 3 tabs as narrow as 6.
        // The tail (`tailW`, the "⋯") keeps its own width when it fits on that page too.
        const count = Math.max(0, settings.count | 0);
        const tailW = count > 0 && settings.tailW > 0 ? settings.tailW : 0;
        const tabs = count - (tailW ? 1 : 0);
        if (count > 0 && tabs * (settings.tabMin + gap) + (tailW ? tailW : -gap) <= innerW + 1e-6) {
          cols = count;
          if (tabs > 0) {
            tileW = Math.max(0, Math.floor((innerW - (tailW ? tailW + gap : 0) - (tabs - 1) * gap) / tabs));
            lastW = tailW;
          } else tileW = tailW;
        }
      } else {
        tileW = shape === 'tabs' ? (settings.tabW ?? 140) : Math.max(0, Math.round(tileH * aspect));
        cols = Math.max(1, Math.floor((innerW + gap) / (tileW + gap)));
      }
    } else {
      cols = 1;
      tileW = Math.max(0, Math.floor(innerW));
      tileH = shape === 'tabs' ? (settings.rowH ?? ROW_H) : Math.max(0, Math.round(tileW / aspect));
      rows = Math.max(1, Math.floor((innerH + gap) / (tileH + gap)));
    }
  } else if (shape === 'rows') {
    // `colMin`: as many columns of at least colMin px as fit, at most `cols` (the
    // sidebar's two-up list in a wide panel region, one column in a narrow one).
    const rowH = settings.rowH ?? ROW_H;
    const maxCols = Math.max(1, settings.cols || 1);
    cols = settings.colMin > 0
      ? Math.min(maxCols, Math.max(1, Math.floor((innerW + gap) / (settings.colMin + gap))))
      : maxCols;
    rows = Math.max(1, Math.floor((innerH + gap) / (rowH + gap)));
    tileW = Math.max(0, Math.floor((innerW - (cols - 1) * gap) / cols));
    tileH = rowH;
  } else if (shape && typeof shape === 'object' && shape.size) {
    const g = tileGrid(shape.size, innerW, innerH, { gap, aspect: shape.aspect ?? 1.6, minH: shape.minH ?? 90 });
    cols = g.cols; rows = g.rows; tileW = Math.floor(g.tileW); tileH = Math.floor(g.tileH);
  } else if (shape && typeof shape === 'object' && shape.cols) {
    cols = Math.max(1, shape.cols); rows = Math.max(1, shape.rows || 1);
    tileW = Math.max(0, Math.floor((innerW - (cols - 1) * gap) / cols));
    tileH = Math.max(0, Math.floor((innerH - (rows - 1) * gap) / rows));
  } else {
    // 'adaptive': the shape from the box Exposé measures (the area, not the page), the
    // keyboard rule through `covered`, then rows cut to keep MIN_TILE_H.
    // `shapeBox` ({ width, height, viewWidth, viewHeight, covered }): the box the shape is
    // read from when it is not the container's — Exposé's whole overlay (its header
    // included), which it pads clear of the keyboard itself, so the keyboard-up shape is
    // picked without taking the keyboard's room off the pages again.
    const sb = box.shapeBox && positive(box.shapeBox.width) && positive(box.shapeBox.height) ? box.shapeBox : null;
    const s = gridShape(settings.grid ?? 3, sb
      ? { viewWidth: box.viewWidth, viewHeight: box.viewHeight, ...sb }
      : { width, height, viewWidth: box.viewWidth, viewHeight: box.viewHeight, covered });
    cols = s.cols;
    const fit = Math.floor((innerH + gap) / (minTileH + gap));
    rows = Math.max(1, Math.min(s.rows, fit));
    tileW = Math.max(0, Math.floor((innerW - (cols - 1) * gap) / cols));
    tileH = Math.max(0, Math.floor((innerH - (rows - 1) * gap) / rows));
  }
  return { axis, cols, rows, size: cols * rows, tileW, tileH, pageW, pageH, gap, pad, headerH, dotsBand, dotsCompact: dotsSmall, lastW };
}

// PAGINATE: sections of items into fixed pages, keeping tiles whole.
//
// `sections` = [{ key, title, items: [id | { id, ... }] }] in order; a flat list is ONE
// section with no `title` (no header band). An empty section is dropped. `grid` is
// pageGrid()'s result; `headerH` the header band's height (defaults to grid.headerH, else
// HEADER_H when any section has a title).
//
// Within a page, content stacks top to bottom: a section's header band, then its rows of
// `grid.cols` tiles; a new section starts a new row. A section that runs onto the next
// page starts that page with its header again (cont: true): the header repeats at the top
// of every page its section reaches. A header never ends a page alone (it moves on with
// its first row). Every page holds at least one row, so a box too small still makes
// progress.
//
// `liftHead` (item 249, Exposé where its box is short): the header that OPENS a page is not
// drawn in the page and takes none of its room; the page carries it as `head` ({ section,
// title, cont }) for the surface to show in its own header row. A section that starts
// lower on a page still draws its band there.
//
// Returns [{ index, head?, items: [{ kind: 'header', section, title, cont, y, height }
//                         | { kind: 'tile', id, item, section, row, col, x, y, width, height, n }] }]
// with x/y the cell's offset inside the page (the binding adds the page's own offset), and
// `n` the tile's index in reading order over every page.
export function paginate(sections, grid, { headerH, liftHead = false } = {}) {
  const list = (Array.isArray(sections) ? sections : []).filter((s) => s && Array.isArray(s.items) && s.items.length);
  const titled = list.some((s) => s.title != null && s.title !== '');
  const hH = headerH ?? (grid.headerH || (titled ? HEADER_H : 0));
  const gap = grid.gap ?? GAP, pad = grid.pad ?? PAD;
  const cols = Math.max(1, grid.cols || 1);
  const tileH = grid.tileH || 0, tileW = grid.tileW || 0;
  const limit = Math.max(0, (grid.pageH || 0) - pad);      // content may run to here
  const pages = [];
  // `grid.lastW`: the very last item is drawn that wide (pageGrid 'tabs' with tailW).
  const lastN = grid.lastW > 0 ? list.reduce((a, s) => a + s.items.length, 0) - 1 : -1;
  let page = null, y = 0, rowsOnPage = 0, n = 0;
  const newPage = () => {
    page = { index: pages.length, items: [] };
    pages.push(page);
    y = pad; rowsOnPage = 0;
  };
  const fits = (h) => y + h <= limit + 1e-6;
  newPage();
  for (const s of list) {
    const hasHead = s.title != null && s.title !== '' && hH > 0;
    const ids = s.items.map((it) => (typeof it === 'string' ? { id: it } : it));
    const rowsInSection = Math.ceil(ids.length / cols);
    const head = (cont) => {
      if (liftHead && !page.items.length) {
        page.head = { section: s.key ?? s.title, title: s.title, cont };
        return;
      }
      page.items.push({ kind: 'header', section: s.key ?? s.title, title: s.title, cont, y, height: hH });
      y += hH + gap;
    };
    // The header and the first row go together.
    if (page.items.length && !fits((hasHead ? hH + gap : 0) + tileH)) newPage();
    if (hasHead) head(false);
    for (let r = 0; r < rowsInSection; r++) {
      if (rowsOnPage > 0 && !fits(tileH)) {
        newPage();
        if (hasHead) head(true);
      }
      for (let c = 0; c < cols; c++) {
        const it = ids[r * cols + c];
        if (!it) break;
        page.items.push({
          kind: 'tile', id: it.id, item: it, section: s.key ?? s.title, row: rowsOnPage, col: c,
          x: pad + c * (tileW + gap), y, width: n === lastN ? grid.lastW : tileW, height: tileH, n: n++,
        });
      }
      y += tileH + gap;
      rowsOnPage++;
    }
  }
  return pages;
}

// The height a y-flow list needs to show every item on one page, at `width` (a surface
// whose container has no height of its own — the Windows sidebar's list inside a
// scrolling column — sizes it to min(this, the room it has): one page when all fit,
// pages and dots when not). `headerH` as layout() would pass it.
export function listExtent(settings = {}, width = 0, sections = [], { headerH } = {}) {
  const g = pageGrid({ ...settings, flow: 'y', headerH }, { width, height: 1e7 });
  const pages = paginate(sections, g, { headerH });
  let bottom = 0;
  for (const p of pages) for (const it of p.items) bottom = Math.max(bottom, it.y + it.height);
  return bottom ? Math.ceil(bottom + g.pad) : 0;
}

// A flat list as one untitled section.
export const flatSections = (items) => [{ key: '', title: '', items: Array.isArray(items) ? items : [] }];

// The tiles of the pages in reading order.
export function pageTiles(pages, page = -1) {
  const out = [];
  for (const p of pages || []) {
    if (page >= 0 && p.index !== page) continue;
    for (const it of p.items) if (it.kind === 'tile') out.push({ ...it, page: p.index });
  }
  return out;
}

// The page that holds tile `id` (-1 when none does).
export function pageOf(pages, id) {
  for (const p of pages || []) if (p.items.some((it) => it.kind === 'tile' && it.id === id)) return p.index;
  return -1;
}

// After a re-grid (a rotation, a resize, a new frame from the app): the new page that
// keeps the tile first on the old shown page in view.
export function pageKeepingIn(oldPages, page, newPages) {
  const first = pageTiles(oldPages, page)[0];
  const i = first ? pageOf(newPages, first.id) : -1;
  if (i >= 0) return i;
  return Math.min(Math.max(0, page | 0), Math.max(0, (newPages?.length || 1) - 1));
}

// The ids whose tiles are live on page `page`: it and its neighbours (liveRange for pages).
export function liveIds(pages, page) {
  const out = [];
  for (const p of pages || []) {
    if (Math.abs(p.index - page) > 1) continue;
    for (const it of p.items) if (it.kind === 'tile') out.push(it.id);
  }
  return out;
}

// The dots: one per page, the shown one lit; none for a single page.
export function dotsModel(count, page) {
  const n = Math.max(0, count | 0);
  if (n < 2) return [];
  return Array.from({ length: n }, (_, i) => ({ index: i, on: i === page, label: `Page ${i + 1} of ${n}` }));
}

// The dot under a point along the strip (dots centred, `dotSize` px each): its index, or
// -1 off the dots.
export function dotAt(pos, lo, hi, count, dotSize = 18, dotGap = 4) {
  if (count < 2) return -1;
  const run = count * dotSize + (count - 1) * dotGap;
  const start = lo + ((hi - lo) - run) / 2;
  const k = (pos - start) / (dotSize + dotGap);
  const i = Math.floor(k);
  if (i < 0 || i >= count) return -1;
  return (pos - start) - i * (dotSize + dotGap) <= dotSize ? i : -1;
}

// The mouse wheel along the flow axis (Q2: on a desktop the wheel turns pages): the
// scroll to apply along the axis. Native snapping settles the page where the pages snap.
export function wheelPan({ deltaX = 0, deltaY = 0 } = {}, axis = 'y') {
  if (axis === 'x') return Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
  return deltaY;
}

// =========================================================================================
// The keyboard: one cursor through the pages
// =========================================================================================

// `key`: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'PageUp' | 'PageDown' |
// 'Home' | 'End'. `cursor`: the current tile's id ('' or unknown = none: the first tile
// becomes current). `pages`: paginate()'s result (filtered lists simply paginate fewer
// items). `grid`: for the axis.
//
//   y flow: ←/→ one tile in reading order (across rows, sections and pages); ↑/↓ the row
//           above / below at the same column (clamped to the row's length), crossing
//           pages;
//   x flow: ↑/↓ the row above / below within the page (no move past its top or bottom);
//           ←/→ one column, and past the row's end the same row of the next page (or its
//           last row), past its start the previous page's;
//   PageUp/PageDown: the previous / next page, the same row and column (clamped);
//   Home/End: the first / last tile.
// Returns { id, page, moved } — `moved` false when the cursor stayed (an end).
export function cursorMove(key, cursor, pages, grid = {}) {
  const tiles = pageTiles(pages);
  if (!tiles.length) return { id: '', page: 0, moved: false };
  let i = tiles.findIndex((t) => t.id === cursor);
  if (i < 0) return { id: tiles[0].id, page: tiles[0].page, moved: true };
  const cur = tiles[i];
  const axis = grid.axis || 'y';
  // Rows: [page, row] groups in reading order.
  const rows = [];
  for (const t of tiles) {
    const last = rows[rows.length - 1];
    if (last && last.page === t.page && last.row === t.row) last.tiles.push(t);
    else rows.push({ page: t.page, row: t.row, tiles: [t] });
  }
  const ri = rows.findIndex((r) => r.page === cur.page && r.row === cur.row);
  const atCol = (r, col) => r.tiles[Math.min(col, r.tiles.length - 1)];
  const pageRows = (p) => rows.filter((r) => r.page === p);
  let next = cur;
  switch (key) {
    case 'Home': next = tiles[0]; break;
    case 'End': next = tiles[tiles.length - 1]; break;
    case 'ArrowLeft':
    case 'ArrowRight': {
      const d = key === 'ArrowRight' ? 1 : -1;
      if (axis === 'y') { next = tiles[Math.min(tiles.length - 1, Math.max(0, i + d))]; break; }
      const r = rows[ri];
      const k = r.tiles.indexOf(cur) + d;
      if (k >= 0 && k < r.tiles.length) { next = r.tiles[k]; break; }
      const pr = pageRows(cur.page + d);
      if (!pr.length) break;
      const row = pr[Math.min(pr.findIndex((x) => x.row === cur.row) >= 0 ? pr.findIndex((x) => x.row === cur.row) : pr.length - 1, pr.length - 1)];
      next = d > 0 ? row.tiles[0] : row.tiles[row.tiles.length - 1];
      break;
    }
    case 'ArrowUp':
    case 'ArrowDown': {
      const d = key === 'ArrowDown' ? 1 : -1;
      const r = rows[ri + d];
      if (!r || (axis === 'x' && r.page !== cur.page)) break;
      next = atCol(r, cur.col);
      break;
    }
    case 'PageUp':
    case 'PageDown': {
      const d = key === 'PageDown' ? 1 : -1;
      const pr = pageRows(cur.page + d);
      if (!pr.length) break;
      const row = pr.find((x) => x.row === cur.row) || pr[pr.length - 1];
      next = atCol(row, cur.col);
      break;
    }
    default: break;
  }
  return { id: next.id, page: next.page, moved: next.id !== cur.id };
}

// =========================================================================================
// Per-surface defaults (the plan's table, with the user's answers of 2026-11-29)
// =========================================================================================
//
// Every surface passes one of these (optionally overridden) to TileGridView. Nothing
// else differs between surfaces.
//
//   role       'bar' | 'panel' (the flow's tie-break and fallback)
//   flow       'auto' (long side, Q1) | 'x' | 'y'
//   shape      see pageGrid
//   headers    true when the surface's sections have titles (repeated per page)
//   pages      false = one continuous list, no pages, in a scrolling column (no surface
//              uses it since item 251's second pass took the Windows sidebar off the grid)
//   snap       false = the pages scroll freely: a pan stops where it stops, part way
//              between pages too, and the dots light the nearest page (item 252: every
//              paged panel and the Pinned bar); true = the pages snap (the recents strip)
//   dots       true where pages are; 'moving' (the strip): shown
//              only while the strip moves, over its foot
//   tap        'select' | 'arm-confirm' | 'select-or-arm'
//   holdLift   'restore' (tiles) | 'keep' (lists) — Q3
//   hover      a mouse's hover previews (Q4: Exposé only in the panel region)
//   flick      a fast slide turns a page (Q6; off since item 252: the pages flow
//              freely, the browser's own pan and momentum move them)
//   slideScrubs  false on the bars (item 274): a drag pans, only a still hold looks
//              (Gesture slideScrubs); the panels keep the slide-to-look (233)
//   wheel      the wheel turns pages along the flow (Q2)
//   keys       the keyboard cursor (arrows, PageUp/PageDown, Enter, Escape)
//   scrubNearest  a scrub over the room between or under the items looks at the nearest
//              (lists: fixed rows leave room under the last one, where the edge zone is)
const TILE = { tap: 'select', holdLift: 'restore', hover: true, holdMs: HOLD_MS, liftSelects: LIFT_SELECTS };
// Item 252 (user, 2026-12-01): "keep the pages - and small page indicator buttons - but allow
// them to continuously flow the view. So we can sit on partial pages": no snap, no flick.
const PANEL = { role: 'panel', flow: 'auto', pages: true, snap: false, dots: true, flick: false, wheel: true, keys: true };
export const SURFACES = Object.freeze({
  // The docked bar pages too ("fixed pages with dots everywhere"; phase 4): one line of
  // tiles along its edge, a thin dot band, the browser's own pan along it (no flick),
  // flowing freely as the panels do (item 252).
  pinnedBar: Object.freeze({ ...TILE, role: 'bar', flow: 'auto', shape: 'bar', headers: false, pages: true, snap: false, dots: true, dotsBand: 20, flick: false, slideScrubs: false, wheel: true, keys: true }),
  pinnedGrid: Object.freeze({ ...TILE, ...PANEL, shape: 'adaptive', headers: false }),
  lastUsed: Object.freeze({ ...TILE, ...PANEL, shape: Object.freeze({ size: DEFAULT_PAGE_SIZE }), headers: false }),
  expose: Object.freeze({ ...TILE, ...PANEL, shape: 'adaptive', headers: true, hover: 'region' }),
  workQueue: Object.freeze({ ...TILE, ...PANEL, shape: 'adaptive', headers: true, hover: 'region' }),
  // The recents strip while it pans (a touch screen, a native host; phase 8): one line of
  // tabs of at least tabMin px sharing each page's width — or, when all of them and the
  // "⋯" (tailW) fit, sharing the whole strip (item 250); the pages snap, the browser
  // pans them (no flick), the dots show only while the strip moves (Q2); a tap selects,
  // a hold is the tab's hover and a still lift keeps it (Q3), a held finger slides it
  // (to the nearest tab: the room around the tabs is the edge zone). The tabs' own
  // buttons take a mouse's hover and click; the cells stay in reading order in the DOM
  // (the strip's own code and the drop line read the tabs in order); keys on the window
  // while nothing else has them (the adapter's keysOn).
  recents: Object.freeze({ ...TILE, role: 'bar', flow: 'x', shape: 'tabs', tabMin: 104, tailW: 44, gap: 4, pad: 4, headers: false, pages: true, snap: true, dots: 'moving', tap: 'select-or-arm', holdLift: 'keep', flick: false, slideScrubs: false, wheel: true, keys: true, keyTarget: 'window', hover: false, clicks: false, scrubNearest: true, domOrder: true }),
  // The Windows sidebar is NOT on the tile grid (item 251, second pass). The user
  // (2026-12-01): "did something change in the desktop version of the windows sidebar? i used
  // to see the entire window name and now i see fixed width and ... after that ... it was
  // really working fine. i thought we had restored the windows sidebar to be the version we
  // liked." Item 233 phase 7 (402151c) had put its list here (rows of ROW_H in up to two
  // columns of at least 240 px, fixed-width cells, names cut); the sidebar's own continuous
  // list and its TapArm binding (tap-arm.js) are back. `shape: 'rows'`, `pages: false` and
  // `outerPan` stay as settings of the binding (test/tile-grid-view.test.mjs ROWS_LIST).
  // A test surface for the binding (screenshots/harness/tilegrid-fixture.js).
  fixture: Object.freeze({ ...TILE, ...PANEL, shape: 'adaptive', headers: true }),
});

// A surface's settings: its defaults with `over` on top.
export function surfaceSettings(kind, over = {}) {
  return { ...(SURFACES[kind] || SURFACES.fixture), ...over, kind };
}
