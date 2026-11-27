// One "bring the current entry into view" rule for every panel that lists terminals
// (worklist item 218): the Windows list, Captures, Exposé and the Work Queue, Pinned and
// Last used. When the selected terminal changes by anything but a tap in the panel (the
// swipe arrows, the two-finger swipe, a chord, a command), the entry of the new terminal
// may be scrolled out of the visible panel. Scrolling a list is presentation only: this
// never changes which terminal is selected.
//
// Dependency-free, so `node --test` loads it (test/reveal-in-view.test.mjs).

// The scroll to add along one axis so [start, end) lies inside [boxStart, boxEnd), moving as
// little as possible (nearest edge); 0 when it is inside already. An entry taller than the box
// is aligned by its start. `pad` keeps that much clear of the edge (never more than half the
// free room).
export function revealDelta({ start, end, boxStart, boxEnd, pad = 0 } = {}) {
  if (![start, end, boxStart, boxEnd].every(Number.isFinite)) return 0;
  const room = boxEnd - boxStart;
  const p = Math.max(0, Math.min(pad, (room - (end - start)) / 2));
  if (end - start >= room) return start - boxStart;
  if (start < boxStart + p) return start - (boxStart + p);
  if (end > boxEnd - p) return end - (boxEnd - p);
  return 0;
}

const scrollable = (el, axis) => {
  const cs = getComputedStyle(el);
  const o = axis === 'y' ? cs.overflowY : cs.overflowX;
  if (o !== 'auto' && o !== 'scroll') return false;
  return axis === 'y' ? el.scrollHeight > el.clientHeight + 1 : el.scrollWidth > el.clientWidth + 1;
};

// Scroll every scrolling ancestor of `el` (through shadow roots; never the page itself) the
// least that shows it, smoothly. True when something was asked to scroll.
export function revealInView(el, { smooth = true, pad = 8 } = {}) {
  if (!el || typeof getComputedStyle !== 'function') return false;
  let moved = false;
  const behavior = smooth ? 'smooth' : 'auto';
  for (let n = el.parentNode || el.getRootNode?.().host; n; n = n.parentNode || n.host) {
    if (n.nodeType !== 1 || n === document.documentElement || n === document.body) continue;
    const y = scrollable(n, 'y');
    const x = scrollable(n, 'x');
    if (!y && !x) continue;
    const r = el.getBoundingClientRect();
    const b = n.getBoundingClientRect();
    const dy = y ? revealDelta({ start: r.top, end: r.bottom, boxStart: b.top, boxEnd: b.bottom, pad }) : 0;
    const dx = x ? revealDelta({ start: r.left, end: r.right, boxStart: b.left, boxEnd: b.right, pad }) : 0;
    if (!dx && !dy) continue;
    try { n.scrollBy({ left: dx, top: dy, behavior }); } catch (e) { n.scrollTop += dy; n.scrollLeft += dx; }
    moved = true;
  }
  return moved;
}

// The page of a paged grid that holds entry `index`.
export const pageOfIndex = (index, size) => (index >= 0 && size > 0 ? Math.floor(index / size) : 0);
