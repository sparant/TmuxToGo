// Find keeps the terminal's size (feature findKeepsSize; tmuxtogo-ios worklist item 245).
//
// While the host's find is open the host sends the profile with `findKeepsSize: true`. The
// terminals then keep the layout they had before the flag (panel-host.js keeps it, as for
// `panelOverlay`): nothing re-fits and tmux is not resized. The profile's insets keep saying
// what the host covers (its keyboard, its key row, its find bar): here they are the covered
// edges, not the terminals' box. The terminals are shown bigger than the part left uncovered,
// as a window sized by another machine is, and are moved (panned) under the covers:
//   - the current match is brought into the uncovered part (revealPan), once per new match;
//   - a one-finger drag over the terminals pans them (input to the program is not needed while
//     the find is open);
//   - the flag going off resets the pan, in the same step as the re-fit (one acknowledged
//     layout message from the host).
//
// The pure parts are exported for `node --test` (test/find-keep.test.mjs); `findKeep` is the
// page's one controller (panel-host applies it, split-manager reveals, host-bridge reports it).
import { revealDelta } from './reveal-in-view.js';

export const FIND_KEEP_FEATURE = 'findKeepsSize';
// A drag starts once the finger has moved this far (CSS px): below it a touch stays the unit's.
export const DRAG_SLOP_PX = 10;
// Room kept around a revealed match (CSS px).
export const REVEAL_PAD_PX = 12;

const fin = (v) => (Number.isFinite(v) ? v : 0);

// The pan range along both axes: the kept terminal box `term` {x, y, width, height} (viewport
// coordinates, unpanned) and the uncovered box `open` (the same). A pan (dx, dy) moves the
// terminals by that much; it may bring any part of the box into the open part and no further.
// { minX, maxX, minY, maxY }, every range containing 0.
export function panBounds(term, open) {
  if (!term || !open) return { minX: 0, maxX: 0, minY: 0, maxY: 0 };
  const t0x = fin(term.x), t1x = t0x + fin(term.width), t0y = fin(term.y), t1y = t0y + fin(term.height);
  const o0x = fin(open.x), o1x = o0x + fin(open.width), o0y = fin(open.y), o1y = o0y + fin(open.height);
  return {
    minX: Math.min(0, o1x - t1x), maxX: Math.max(0, o0x - t0x),
    minY: Math.min(0, o1y - t1y), maxY: Math.max(0, o0y - t0y),
  };
}

export function clampPan(pan, b) {
  const x = Math.max(b.minX, Math.min(b.maxX, fin(pan?.x)));
  const y = Math.max(b.minY, Math.min(b.maxY, fin(pan?.y)));
  return { x: Object.is(x, -0) ? 0 : x, y: Object.is(y, -0) ? 0 : y };
}

// The uncovered box: the viewport less the profile's insets.
export function openBox(viewport, insets) {
  const W = fin(viewport?.width), H = fin(viewport?.height);
  const s = (k) => Math.max(0, fin(insets?.[k]));
  return { x: s('left'), y: s('top'), width: Math.max(0, W - s('left') - s('right')), height: Math.max(0, H - s('top') - s('bottom')) };
}

// The part of the uncovered box the terminals can be seen in: they are drawn only inside their
// own kept box (#app clips them while kept, index.html), so a row panned above it is under the
// toolbar row, not shown, even where no inset covers the viewport. `open` ∩ `term`.
export function visibleBox(open, term) {
  if (!open || !term) return open || null;
  const x0 = Math.max(fin(open.x), fin(term.x)), y0 = Math.max(fin(open.y), fin(term.y));
  const x1 = Math.min(fin(open.x) + fin(open.width), fin(term.x) + fin(term.width));
  const y1 = Math.min(fin(open.y) + fin(open.height), fin(term.y) + fin(term.height));
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) };
}

// The least pan that shows the vertical span [top, bottom) (viewport coordinates as drawn now,
// i.e. with `pan` applied) inside the open box, clamped to the bounds.
export function revealPan({ top, bottom, pan, open, bounds, pad = REVEAL_PAD_PX }) {
  if (!Number.isFinite(top) || !Number.isFinite(bottom) || !open) return clampPan(pan, bounds);
  const d = revealDelta({ start: top, end: bottom, boxStart: open.y, boxEnd: open.y + open.height, pad });
  return clampPan({ x: fin(pan?.x), y: fin(pan?.y) - d }, bounds);
}

// Whether [top, bottom) is inside the open box.
export function spanInView(top, bottom, open) {
  return !!open && top >= open.y - 0.5 && bottom <= open.y + open.height + 0.5;
}

// A drag: the pan at the touch's start plus the finger's travel, clamped.
export function dragPan(start, from, to, bounds) {
  return clampPan({ x: fin(start?.x) + fin(to?.x) - fin(from?.x), y: fin(start?.y) + fin(to?.y) - fin(from?.y) }, bounds);
}

// The controller. `win` for tests.
export function createFindKeep({ win = globalThis } = {}) {
  const doc = win.document;
  const root = doc?.documentElement || null;
  let on = false;
  let term = null;       // the kept terminal box (unpanned)
  let open = null;       // the uncovered box
  let pan = { x: 0, y: 0 };
  let inView = null;     // the last revealed match was shown (true), could not be (false), none (null)
  let notify = () => {};
  let onDragStart = () => {};
  let onKeep = () => {};
  const drag = { id: null, from: null, start: null, active: false };

  const bounds = () => panBounds(term, open);
  const paint = () => {
    if (!root?.style) return;
    if (on) {
      root.setAttribute?.('data-ttg-find-keep', '');
      root.style.setProperty('--ttg-find-pan-x', `${Math.round(pan.x * 100) / 100}px`);
      root.style.setProperty('--ttg-find-pan-y', `${Math.round(pan.y * 100) / 100}px`);
    } else {
      root.removeAttribute?.('data-ttg-find-keep');
      root.style.removeProperty?.('--ttg-find-pan-x');
      root.style.removeProperty?.('--ttg-find-pan-y');
    }
  };
  const setPan = (p) => {
    const n = clampPan(p, bounds());
    if (n.x === pan.x && n.y === pan.y) return false;
    pan = n;
    paint();
    notify();
    return true;
  };

  // ---- the one-finger drag (document capture: before the terminals' own handlers) ----------
  const inTerminals = (target) => {
    for (let n = target; n; n = n.parentNode || n.host) {
      if (n.classList?.contains?.('split-root')) return true;
    }
    return false;
  };
  const touchStart = (e) => {
    if (!on || e.touches?.length !== 1 || !inTerminals(e.target)) { drag.id = null; drag.active = false; return; }
    const t = e.touches[0];
    drag.id = t.identifier;
    drag.from = { x: t.clientX, y: t.clientY };
    drag.start = { ...pan };
    drag.active = false;
  };
  const touchMove = (e) => {
    if (!on || drag.id === null) return;
    if (e.touches?.length !== 1) { drag.id = null; drag.active = false; return; }
    const t = e.touches[0];
    if (t.identifier !== drag.id) return;
    const to = { x: t.clientX, y: t.clientY };
    if (!drag.active) {
      if (Math.hypot(to.x - drag.from.x, to.y - drag.from.y) < DRAG_SLOP_PX) return;
      drag.active = true;
      try { onDragStart(); } catch { /* the units' own gestures end; the drag goes on */ }
    }
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
    setPan(dragPan(drag.start, drag.from, to, bounds()));
  };
  const touchEnd = (e) => {
    if (drag.active) e.stopPropagation();
    if (!e.touches || e.touches.length === 0) { drag.id = null; drag.active = false; }
  };
  if (doc?.addEventListener) {
    doc.addEventListener('touchstart', touchStart, { capture: true, passive: true });
    doc.addEventListener('touchmove', touchMove, { capture: true, passive: false });
    doc.addEventListener('touchend', touchEnd, { capture: true, passive: true });
    doc.addEventListener('touchcancel', touchEnd, { capture: true, passive: true });
  }

  return {
    get on() { return on; },
    get pan() { return { ...pan }; },
    get bounds() { return bounds(); },
    get dragging() { return drag.active; },

    // panel-host, after every relayout: the flag, the kept terminal box and the uncovered box.
    // The flag off: the pan goes (the re-fit is the same relayout).
    apply({ keep = false, terminal = null, viewport = null, insets = null } = {}) {
      const was = on;
      on = !!keep && !!terminal;
      term = on ? { ...terminal } : null;
      open = on ? visibleBox(openBox(viewport, insets), term) : null;
      if (!on) { pan = { x: 0, y: 0 }; inView = null; drag.id = null; drag.active = false; }
      else pan = clampPan(pan, bounds());
      paint();
      if (was !== on || on) notify();
      if (on && !was) { try { onKeep(); } catch { /* the reveal must not break the layout */ } }
    },

    // Bring the vertical span [top, bottom) (viewport coordinates as drawn now) into the
    // uncovered part. True when the pan moved.
    reveal(top, bottom) {
      if (!on) return false;
      const before = pan.y;
      const moved = setPan(revealPan({ top, bottom, pan, open, bounds: bounds() }));
      // The span as drawn after the move.
      const d = pan.y - before;
      this.noteShown(top + d, bottom + d);
      return moved;
    },

    // Whether the span (as drawn now) is in the uncovered part; recorded for the state.
    noteShown(top, bottom) {
      const v = !on ? null : spanInView(top, bottom, open);
      if (v !== inView) { inView = v; notify(); }
      return v;
    },

    reset() { if (on) setPan({ x: 0, y: 0 }); },

    // The host's state (feature findKeepsSize), without the terminal size (host-bridge adds it).
    state() { return { on, panX: pan.x, panY: pan.y, inView }; },

    set onChange(fn) { notify = typeof fn === 'function' ? fn : () => {}; },
    set onDragStart(fn) { onDragStart = typeof fn === 'function' ? fn : () => {}; },
    // Told when the size starts being kept (a current match is then brought into view).
    set onKeep(fn) { onKeep = typeof fn === 'function' ? fn : () => {}; },
  };
}

// The page's one controller.
export const findKeep = createFindKeep();
