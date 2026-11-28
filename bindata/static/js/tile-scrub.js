// Scrubbing the preview tiles with a finger — the touch form of hovering them.
//
// With a mouse, pointing at a preview tile previews that window in a terminal region
// (hover-preview.js) and a click commits it. A finger has no hover, so the same
// browse is a SCRUB: put the finger down on a tile and slide it across the others,
// and the terminal region previews whichever window is under the finger, updating
// tile by tile. A scrub only LOOKS: lifting the finger ends the preview and the region
// goes back to what it showed. Selecting a window is a tap, as it always was (see
// LIFT_SELECTS for the one switch that would make a lift select instead).
//
// The previewing itself is not done here: the scrub drives the same HoverPreview the
// mouse does (enter / leave / commit / cancel), so its enter delay, its prefetch
// settle and its one-capture-per-window dedup apply to a fast scrub exactly as they
// do to a fast mouse sweep. This module is the DOM-free part: which tile is under a
// point, whether a touch is a tap or a scrub, and what lifting the finger means.
// The DOM binding is in components/pip-overlay.js (_scrubDown and friends).
//
// TAP vs SCRUB vs SCROLL vs DRAG — the touch is in one of these states:
//
//   pressed    finger down, still within SCRUB_SLOP_PX of where it landed and for
//              less than SCRUB_HOLD_MS. Lifting now is a TAP: the binding selects the
//              tile under the finger right at the lift, as its click would, and
//              cancels the touch's compat mouse events and click (preview-dismiss.js
//              cancelTapTail). Not left to the click: a tap on a tile's label strip
//              had no click to select it, and on WebKit the compat mouseenter a tap
//              sends — with no mouseleave until something else is tapped — left the
//              preview the press had started up for good (the 2026-11-17 report).
//   scrubbing  the finger moved past the slop, or stayed down for the hold time.
//              The tile under the finger is previewed; lifting applies liftAction.
//   panning    the tiles can scroll along an axis (a grid or bar with more tiles than
//              fit) and the finger moved past the slop ALONG that axis before the
//              hold: that is a scroll, the browser owns it, and the scrub is over.
//              Moving ACROSS the scroll axis still starts a scrub at once, and once a
//              scrub has started (by moving across, or by holding) it keeps the
//              finger: the binding cancels the touch's scrolling from then on.
//
// The tiles' HTML5 drag (reorder / dock, normal placement only — the panel region
// has none) is a long press with a still finger: a drag that starts before the finger
// has moved wins and ends the scrub; once the finger has moved the scrub keeps it
// and the drag is refused (pip-overlay.js _onTileDragStart).

// How far the finger may wander and still be a tap. Below the browsers' own tap slop
// (roughly 10–15 px), so a touch the browser still calls a tap is one we call a tap.
export const SCRUB_SLOP_PX = 10;

// How long a still finger takes to become a scrub (a "press and hold to look").
// Longer than a tap, shorter than the platform long-press that lifts a draggable.
export const SCRUB_HOLD_MS = 300;

// THE LIFT RULE. false (the user's choice, 2026-11-16): a scrub only previews —
// lifting the finger, over a tile or not, ends the preview and the region goes back
// to what it showed; selecting is a separate quick tap. true: lifting over a tile at
// the end of a scrub selects that tile's window in the focused region, as a tap on it
// would. Lifting outside every tile, or a cancelled touch, always just ends it.
export const LIFT_SELECTS = false;

// EDGE PAGE STEP. While scrubbing a strip that scrolls, the finger entering an edge
// zone at either end of the strip (along the scroll axis) asks for ONE page step that
// way; the binding scrolls the strip and the scrub goes on over the tiles now there.
// The zone is a fraction of a tile, clamped to a pixel range. No timers: to step again
// the finger must leave the zone and come back in; at an end of the strip there is no
// step (the zone is still entered, so scrolling back does not step by itself).
export const EDGE_ZONE_TILE_FRACTION = 0.4;
export const EDGE_ZONE_MIN_PX = 20;
export const EDGE_ZONE_MAX_PX = 40;

export function edgeZoneSize(tileSize = 0) {
  const z = tileSize * EDGE_ZONE_TILE_FRACTION;
  return Math.min(EDGE_ZONE_MAX_PX, Math.max(EDGE_ZONE_MIN_PX, z));
}

// How far one page step scrolls: the strip's visible extent, snapped down to whole
// tiles (at least one) when the strip snaps and the tile size is known.
export function pageStepSize({ extent = 0, tileSize = 0, snaps = false } = {}) {
  if (snaps && tileSize > 0) return Math.max(1, Math.floor(extent / tileSize + 1e-6)) * tileSize;
  return extent;
}

// The zone the coordinate is in: 'start', 'end' or ''. `lo`/`hi` are the strip's
// client edges along the axis.
export function edgeZoneAt(pos, lo, hi, tileSize = 0) {
  const z = Math.min(edgeZoneSize(tileSize), (hi - lo) / 2);
  if (pos < lo + z) return 'start';
  if (pos > hi - z) return 'end';
  return '';
}

// The tile under a point, from the tiles' client rectangles ({ id, left, top, right,
// bottom }). Hit-tested on rectangles rather than elementFromPoint so a hint or glow
// drawn over the tiles, or the finger's own implicit capture, can't change the answer.
// Edges are inclusive on the left/top and exclusive on the right/bottom, so a point
// on the line between two touching tiles belongs to exactly one of them. '' = none.
export function tileAtPoint(rects, x, y) {
  for (const r of rects || []) {
    if (!r || !r.id) continue;
    if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) return r.id;
  }
  return '';
}

// Which way the tiles' container can scroll, from its scroll and client sizes: 'x',
// 'y', or '' when everything fits (both ways at once doesn't occur in this UI; 'y'
// wins). A rounding pixel is not overflow.
export function panAxis({ scrollWidth = 0, clientWidth = 0, scrollHeight = 0, clientHeight = 0 } = {}) {
  if (scrollHeight - clientHeight > 1) return 'y';
  if (scrollWidth - clientWidth > 1) return 'x';
  return '';
}

// The CSS touch-action for the tiles in a container that pans along `axis`: nothing
// at all when the tiles all fit (every move is the scrub's), else the container's own
// scroll so a swipe along it still scrolls the tiles.
export function tileTouchAction(axis) {
  if (axis === 'x') return 'pan-x';
  if (axis === 'y') return 'pan-y';
  return 'none';
}

// What lifting the finger does. `scrubbing` — the touch had become a scrub; `overId`
// — the tile under the finger at the lift ('' for none). Returns
//   { kind: 'tap', id }        not a scrub: a tap — select tile `id` as its click
//                              would; id '' (lifted off every tile) selects nothing
//                              and ends the look the press started;
//   { kind: 'select', id }     commit that window (as a tap on its tile would);
//   { kind: 'restore' }        end the preview, the region shows what it did before.
export function liftAction({ scrubbing, overId = '', liftSelects = LIFT_SELECTS }) {
  if (!scrubbing) return { kind: 'tap', id: overId || '' };
  if (overId && liftSelects) return { kind: 'select', id: overId };
  return { kind: 'restore' };
}

// One touch on the tiles, as a state machine over plain numbers (client px and ms) —
// no timers and no DOM, so the rules above can be tested under node. The binding calls
// down() on pointerdown, move() on every pointermove, and hold() when its
// SCRUB_HOLD_MS timer fires.
export class TileScrub {
  constructor({ slop = SCRUB_SLOP_PX, holdMs = SCRUB_HOLD_MS, axis = '' } = {}) {
    this.slop = slop;
    this.holdMs = holdMs;
    this.axis = axis;          // the tiles' scroll axis ('' = they all fit)
    this.state = 'idle';       // idle | pressed | scrubbing | panning
    this.zone = '';            // the edge zone the finger is in ('' | 'start' | 'end')
    this.moved = false;        // the finger has been past the slop at some point
    this.x0 = 0; this.y0 = 0; this.t0 = 0;
  }

  get scrubbing() { return this.state === 'scrubbing'; }

  down(x, y, t) {
    this.state = 'pressed';
    this.moved = false;
    this.x0 = x; this.y0 = y; this.t0 = t;
  }

  // Returns true when THIS move turned the press into a scrub.
  move(x, y) {
    if (this.state === 'idle' || this.state === 'panning') return false;
    const dx = x - this.x0;
    const dy = y - this.y0;
    if (Math.hypot(dx, dy) <= this.slop) return false;
    this.moved = true;
    if (this.state !== 'pressed') return false;
    // Mostly along the axis the tiles scroll on: that's a scroll, not a scrub.
    const along = this.axis === 'x' ? Math.abs(dx) >= Math.abs(dy)
      : this.axis === 'y' ? Math.abs(dy) >= Math.abs(dx) : false;
    if (along) { this.state = 'panning'; return false; }
    this.state = 'scrubbing';
    return true;
  }

  // The hold timer fired at time t. Returns true when it turned the press into a scrub.
  hold(t) {
    if (this.state !== 'pressed' || t - this.t0 < this.holdMs) return false;
    this.state = 'scrubbing';
    return true;
  }

  // The finger is at client coordinate `pos` along the scroll axis while scrubbing.
  // `box` = { lo, hi, scroll, scrollMax, tileSize, snaps }. Returns
  //   { kind: 'page', dir: -1 | 1, by }   scroll the strip by dir*by px, or null.
  // Fires once per entry into a zone (see EDGE PAGE STEP above).
  edge(pos, box) {
    if (this.state !== 'scrubbing' || !this.axis || !box) return null;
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

  end() { this.state = 'idle'; this.zone = ''; }
}
