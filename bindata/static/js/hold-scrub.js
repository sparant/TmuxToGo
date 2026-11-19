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

/** The path from `el` up through its ancestors, crossing shadow roots (what an event's
 *  composedPath() would hold for a touch on `el`). */
export function pathFrom(el) {
  const out = [];
  for (let n = el; n; n = n.parentNode || n.host) out.push(n);
  return out;
}

/** The nearest ancestor of `el` that scrolls along `axis` ('x' | 'y'), or null. */
export function scrollParent(el, axis = 'y', win = globalThis.window) {
  for (let n = el?.parentNode || el?.host; n; n = n.parentNode || n.host) {
    if (n.nodeType !== 1) continue;
    const over = axis === 'y' ? n.scrollHeight - n.clientHeight : n.scrollWidth - n.clientWidth;
    if (over <= 1) continue;
    const ov = win?.getComputedStyle?.(n)?.[axis === 'y' ? 'overflowY' : 'overflowX'];
    if (ov === 'auto' || ov === 'scroll') return n;
  }
  return null;
}
