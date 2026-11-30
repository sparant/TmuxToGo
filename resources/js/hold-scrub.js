// Hold, then slide — the touch scrub of a list (the windows sidebar's rows, the recents
// strip's tabs). Once a still hold has shown an entry's hover (tap-hover.js HOLD_MS),
// the finger that is still down no longer pans the list: whichever entry is under it
// becomes the hovered one, entry after entry as it slides, and near the list's edge the
// list scrolls gently so entries beyond the visible ones can be reached. Lifting ends
// the scrub and dismisses the preview (as Exposé's scrub does, tile-scrub.js 'restore')
// and never switches windows. A move BEFORE the hold is still the native pan; the grip
// keeps its own drag (touch-drag.js).
//
// DOM-free helpers so `node --test` loads them (test/hold-scrub.test.mjs); the bindings
// are in tap-arm.js (vertical) and components/toolbar.js (horizontal).

// How close to the list's edge, in CSS px, the finger starts the list scrolling.
export const EDGE_ZONE_PX = 48;
// The fastest the list scrolls, in CSS px per frame, with the finger at the very edge.
export const EDGE_MAX_PX = 9;

/** Scroll speed (px/frame, signed) for a finger at `pos` in a list spanning `lo`..`hi`
 *  along the scroll axis: 0 in the middle, rising to EDGE_MAX_PX at (or past) the edge. */
export function edgeSpeed(pos, lo, hi, zone = EDGE_ZONE_PX, max = EDGE_MAX_PX) {
  if (!(hi > lo)) return 0;
  const z = Math.min(zone, (hi - lo) / 2);
  if (pos < lo + z) return -max * Math.min(1, (lo + z - pos) / z);
  if (pos > hi - z) return max * Math.min(1, (pos - (hi - z)) / z);
  return 0;
}

// pathFrom and scrollParent: tile-grid.js (item 233), re-exported. edgeSpeed and
// edgeScroll stay here only until the surfaces that use them move onto the module's
// edge page step (item 233, phases 6–8); then they go.
export { pathFrom, scrollParent } from './tile-grid.js';

/** Near the edge of a scroll box a finger that is still down scrolls it, a frame at a
 *  time (the scrub's auto-scroll for Exposé, the Pinned and Last used tiles; tap-arm.js
 *  has its own loop for the sidebar). `box()` is the box now scrolling (or null),
 *  `point()` the finger's {x, y}, `axis` 'x' | 'y'; `moved()` runs after each step that
 *  scrolled, so the caller can re-pick what is under the finger. Returns stop(). */
export function edgeScroll({ box, point, axis = 'y', moved }) {
  let on = true;
  const raf = globalThis.requestAnimationFrame || ((f) => setTimeout(f, 16));
  const tick = () => {
    if (!on) return;
    const el = box();
    if (el) {
      const b = el.getBoundingClientRect();
      const p = point();
      const v = axis === 'x' ? edgeSpeed(p.x, b.left, b.right) : edgeSpeed(p.y, b.top, b.bottom);
      if (v) {
        const key = axis === 'x' ? 'scrollLeft' : 'scrollTop';
        const was = el[key];
        el[key] = was + v;
        if (el[key] !== was) moved?.();
      }
    }
    raf(tick);
  };
  raf(tick);
  return () => { on = false; };
}
