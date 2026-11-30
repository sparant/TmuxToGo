// Double tap — the touch form of a desktop double-click (user decision 2026-11-18).
//
// A double tap is two taps of ONE finger, the second starting within DOUBLE_TAP_MS of the
// first one's lift and within DOUBLE_TAP_PX of where it landed, on the same item, with no
// hold (HOLD_MS, tile-grid.js: the one hold time) and no drag (TAP_SLOP_PX) in either. Nothing here delays a
// tap: the first tap does what it always did, at once, and the helper only watches; the
// second one calls `run`. It never calls preventDefault, so it changes nothing about how
// the taps are handled by anyone else; listen AFTER the owner of the touch (the sidebar's TapItems, tile-grid-view.js) so
// the second tap's own action has already run when `run` does. A mouse sends no touch
// events: its dblclick handlers are untouched.
//
// The DOM binding needs touch-action: manipulation (or none) on the item, or the browser
// zooms on a double tap: DOUBLE_TAP_CSS.
//
// The state machine (DoubleTapTracker) is pure, so `node --test` loads it
// (test/double-tap.test.mjs).

import { HOLD_MS, TAP_SLOP_PX } from './tile-grid.js';

export const DOUBLE_TAP_MS = 300;
export const DOUBLE_TAP_PX = 20;
export const DOUBLE_TAP_CSS = 'touch-action: manipulation;';

export class DoubleTapTracker {
  constructor({ ms = DOUBLE_TAP_MS, px = DOUBLE_TAP_PX } = {}) {
    this.ms = ms;
    this.px = px;
    this.last = null;   // { key, x, y, end }
    this.down = null;   // { key, x, y, at, moved, fingers }
  }

  reset() { this.last = null; this.down = null; }

  /** A finger touched down on `key` (null: on nothing that takes a double tap). */
  start({ key = null, x = 0, y = 0, at = 0, fingers = 1 } = {}) {
    if (fingers !== 1) { this.down = null; this.last = null; return; }
    this.down = { key, x, y, at, moved: false, fingers };
  }

  /** The finger moved to (x, y); more fingers than one spoil the tap. */
  move({ x = 0, y = 0, fingers = 1 } = {}) {
    const d = this.down;
    if (!d) return;
    if (fingers !== 1 || Math.abs(x - d.x) > TAP_SLOP_PX || Math.abs(y - d.y) > TAP_SLOP_PX) d.moved = true;
  }

  /** The finger lifted at `at`. → true when this lift completes a double tap. */
  end({ x = 0, y = 0, at = 0 } = {}) {
    const d = this.down;
    this.down = null;
    if (!d || !d.key) { this.last = null; return false; }
    if (Math.abs(x - d.x) > TAP_SLOP_PX || Math.abs(y - d.y) > TAP_SLOP_PX) d.moved = true;
    if (d.moved || at - d.at >= HOLD_MS) { this.last = null; return false; }
    const p = this.last;
    if (p && p.key === d.key && d.at - p.end <= this.ms && d.at >= p.end
        && Math.abs(d.x - p.x) <= this.px && Math.abs(d.y - p.y) <= this.px) {
      this.last = null;
      return true;
    }
    this.last = { key: d.key, x: d.x, y: d.y, end: at };
    return false;
  }
}

/**
 * Listen on `root` for a double tap on an item. `resolve(path)` names the item a touch
 * landed on — `{ key, run }` or null (a control of the item, or nothing). Idempotent per
 * root. Returns an unbind function.
 */
export function bindDoubleTap(root, resolve, opts = {}) {
  if (!root) return () => {};
  const tr = new DoubleTapTracker(opts);
  let hit = null;
  const now = () => performance.now();
  const onStart = (e) => {
    const t = e.touches[0];
    hit = null;
    if (e.touches.length === 1 && t) {
      hit = resolve(e.composedPath?.() || []) || null;
      tr.start({ key: hit?.key ?? null, x: t.clientX, y: t.clientY, at: now(), fingers: 1 });
    } else tr.start({ fingers: e.touches.length });
  };
  const onMove = (e) => {
    const t = e.touches[0];
    if (t) tr.move({ x: t.clientX, y: t.clientY, fingers: e.touches.length });
  };
  const onEnd = (e) => {
    if (e.touches.length) return;
    const t = e.changedTouches?.[0];
    const h = hit;
    hit = null;
    if (tr.end({ x: t?.clientX ?? 0, y: t?.clientY ?? 0, at: now() }) && h) h.run();
  };
  const onCancel = () => { hit = null; tr.reset(); };
  root.addEventListener('touchstart', onStart, { passive: true });
  root.addEventListener('touchmove', onMove, { passive: true });
  root.addEventListener('touchend', onEnd, { passive: true });
  root.addEventListener('touchcancel', onCancel);
  return () => {
    root.removeEventListener('touchstart', onStart);
    root.removeEventListener('touchmove', onMove);
    root.removeEventListener('touchend', onEnd);
    root.removeEventListener('touchcancel', onCancel);
  };
}
