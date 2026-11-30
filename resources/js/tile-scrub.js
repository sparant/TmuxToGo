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

// Item 233: the rules live in tile-grid.js now — one gesture machine (Gesture, of which
// TileScrub is the old name), one hold time, one edge step (EdgeStep) for every tile
// surface. This module re-exports them under the old names until the surfaces move onto
// tile-grid-view.js.
export {
  SCRUB_SLOP_PX, SCRUB_HOLD_MS, LIFT_SELECTS,
  EDGE_ZONE_TILE_FRACTION, EDGE_ZONE_MIN_PX, EDGE_ZONE_MAX_PX,
  edgeZoneSize, pageStepSize, edgeZoneAt, tileAtPoint, panAxis, tileTouchAction, liftAction,
  TileScrub,
} from './tile-grid.js';
