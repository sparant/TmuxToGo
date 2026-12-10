// Tap to arm — the touch form of hover for a list of items (the windows sidebar's rows,
// session tabs, "+" entries, clipboard buffers, marks and captures). The rules are the
// recents strip's were; this is their DOM binding for a container of items.
//
// The user's idiom (2026-11-17): "single tap is like hover, and a second tap confirms."
//   • a tap on an item ARMS it: it is marked, its preview (if it has one) shows at once,
//     and its hint shows; both stay — nothing commits by time;
//   • a second tap on the armed item CONFIRMS: the item's own click runs (select,
//     switch, copy — whatever a click on it always did);
//   • a tap on another item arms that one instead;
//   • a tap on one of an item's controls (its "⋯", pin, ×, the age badge, a field) is
//     that control's, as before; it does not disarm the item it belongs to;
//   • a tap anywhere else — the list's background, or off the list — or Escape,
//     disarms, and that tap does nothing else (preview-dismiss.js spendTouch);
//   • a scroll or pan, a pinch or a hold is not a tap.
// The container listens to the touch itself and cancels the touchend of every tap it
// acts on, so the browser sends neither its compat mouse events (a mouseenter that
// would start a mouse hover) nor its click; a confirm runs the item's click itself.
// A hold on a select-on-tap item then becomes a SCRUB: the finger that is
// still down no longer pans the list, it moves the arm to whichever item is under it,
// and near the list's edge the list scrolls (one step per entry into the edge zone). Lifting a scrub disarms (the preview goes,
// as Exposé's scrub does) and never selects.
// A mouse is untouched: it sends no touch events.

//
// Item 251, second pass (user, 2026-12-01): "i used to see the entire window name and now i
// see fixed width and ... after that ... it was really working fine. i thought we had
// restored the windows sidebar to be the version we liked." Item 233 phase 7 (402151c)
// moved the Windows sidebar onto the shared tile grid and deleted this file; it is the
// pre-233 binding again, for the sidebar only. Two changes from then:
//   • the list's rules that lived in tap-hover.js / hold-scrub.js (deleted by 233 phase
//     9.1) are here, with the list's own hold time LIST_HOLD_MS (450 ms, as before 233);
//   • near the list's edge a held finger scrolls the list ONE STEP PER ENTRY into the edge
//     zone (EdgeStep, tile-grid.js) by the visible box less a row, not a frame-by-frame
//     loop: nothing in the view moves on a timer (DESIGN-view-description.md).

import { outsideAction, TAP_SLOP_PX, pathFrom, EdgeStep } from './tile-grid.js';
import { spendTouch } from './preview-dismiss.js';

// How long a still finger must stay down on a list item for it to be a hold, in ms (the
// pre-233 list's time; the tile grid's surfaces use tile-grid.js HOLD_MS).
export const LIST_HOLD_MS = 450;
const HOLD_MS = LIST_HOLD_MS;
// A press longer than this is not a tap.
export const TAP_MAX_MS = 600;

/** Was this touch a tap? `dx`/`dy` the largest drift seen, `ms` how long it was down,
 *  `scrolled` how far the list moved under it, `fingers` the most fingers seen. */
export function isTap({ dx = 0, dy = 0, ms = 0, scrolled = 0, fingers = 1 } = {}) {
  if (fingers !== 1) return false;
  if (Math.abs(dx) > TAP_SLOP_PX || Math.abs(dy) > TAP_SLOP_PX) return false;
  if (Math.abs(scrolled) >= 1) return false;
  return ms <= TAP_MAX_MS;
}

/** What a tap does on an arm-confirm item: 'hover' (arm `tab`) | 'commit' | 'cancel' |
 *  'cancel-pass' | 'pass'. `current` is the armed key ('' for none). */
export function stripTapAction({ current = '', tab = '', more = false } = {}) {
  if (more) return current ? 'cancel-pass' : 'pass';
  if (tab) return tab === current ? 'commit' : 'hover';
  return current ? 'cancel' : 'pass';
}

/** 'move' (a pan, a pinch, a scroll) | 'hold' (still, down for LIST_HOLD_MS) | 'tap'. */
export function classifyPress({ dx = 0, dy = 0, ms = 0, scrolled = 0, fingers = 1, holdMs = HOLD_MS } = {}) {
  if (fingers !== 1) return 'move';
  if (Math.abs(dx) > TAP_SLOP_PX || Math.abs(dy) > TAP_SLOP_PX) return 'move';
  if (Math.abs(scrolled) >= 1) return 'move';
  return ms >= holdMs ? 'hold' : 'tap';
}

/** What a finished tap does on a select-on-tap item: on an item it selects ('commit'). */
export function selectTapAction({ current = '', tab = '', more = false } = {}) {
  if (more) return current ? 'cancel-pass' : 'pass';
  if (tab) return 'commit';
  return current ? 'cancel' : 'pass';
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

/** One edge step of a vertical list's scroll box for a finger at `y`: the new scrollTop,
 *  or null. `box` = { top, bottom, scrollTop, scrollMax, row } (`top`/`bottom` the box's
 *  VISIBLE client edges); `edge` an EdgeStep (fires once per entry into an end zone). The
 *  step is the visible box less a row, so the row at the edge stays in sight. */
export function listEdgeStep(edge, y, { top = 0, bottom = 0, scrollTop = 0, scrollMax = 0, row = 0 } = {}) {
  const act = edge.step(y, { lo: top, hi: bottom, scroll: scrollTop, scrollMax, tileSize: 0, snaps: false });
  if (!act) return null;
  const by = Math.max(row, bottom - top - row);
  return Math.min(scrollMax, Math.max(0, scrollTop + act.dir * by));
}

export class TapArm {
  /**
   * @param {object} o
   * @param {(path: EventTarget[]) => ({key: string, el: Element} | null)} o.item   the armable item a path is on
   * @param {(path: EventTarget[]) => boolean} o.control  is the path on one of an item's controls?
   * @param {(key: string, el: Element) => void} o.onArm
   * @param {(key: string, el: Element) => void} o.onConfirm
   * @param {(key: string) => void} o.onDisarm
   * @param {(key: string) => Element|null} o.elementFor  the item's element now (after a re-render)
   * @param {(key: string) => boolean} [o.selectOnTap]  items for which a tap selects at once and
   *   the arm (hover) is a touch-and-hold instead (tap-hover.js selectTapAction)
   * @param {{setTimeout?, clearTimeout?, now?}} [o.env]  the hold timer and the clock (tests)
   */
  constructor(o) {
    this.o = o;
    const env = o.env || {};
    this._setTimer = env.setTimeout || ((f, ms) => setTimeout(f, ms));
    this._clearTimer = env.clearTimeout || ((t) => clearTimeout(t));
    this._now = env.now || (() => performance.now());
    this._seq = 0;                 // press sequence: the hold timer acts only for its own press
    this.key = '';
    this._touch = null;
    this._downAt = -Infinity;
    this._root = null;
    this._onStart = (e) => this._start(e);
    this._onMove = (e) => this._move(e);
    this._onEnd = (e) => this._end(e);
    this._onCancelTouch = () => {
      this._clearHold(this._touch);
      const scrubbed = this._touch?.scrubbed;
      this._touch = null;
      if (scrubbed) this.disarm();
    };
    this._onDown = (e) => { if (e.pointerType === 'touch') this._downAt = this._now(); };
    this._onOutside = (e) => this._outside(e);
    // A long press may raise the system menu: not on an item a hold arms.
    this._onCtx = (e) => { if (this._now() - this._downAt < 1500 && this.o.item(e.composedPath?.() || [])) e.preventDefault(); };
    this._onKey = (e) => {
      if (e.key !== 'Escape' || !this.key) return;
      this.disarm();
      e.preventDefault();
      e.stopPropagation();
    };
  }

  get armed() { return !!this.key; }

  /** Listen on `root` (a shadow root or element holding the items). Idempotent. */
  attach(root) {
    if (!root || this._root === root) return;
    this.detach();
    this._root = root;
    root.addEventListener('pointerdown', this._onDown, true);
    root.addEventListener('touchstart', this._onStart, { passive: true });
    root.addEventListener('touchmove', this._onMove, { passive: false });
    root.addEventListener('touchend', this._onEnd, { passive: false });
    root.addEventListener('touchcancel', this._onCancelTouch);
    root.addEventListener('contextmenu', this._onCtx);
  }

  detach() {
    const r = this._root;
    if (r) {
      r.removeEventListener('pointerdown', this._onDown, true);
      r.removeEventListener('touchstart', this._onStart, { passive: true });
      r.removeEventListener('touchmove', this._onMove, { passive: false });
      r.removeEventListener('touchend', this._onEnd, { passive: false });
      r.removeEventListener('touchcancel', this._onCancelTouch);
      r.removeEventListener('contextmenu', this._onCtx);
    }
    this._root = null;
    this.disarm();
  }

  arm(key, el) {
    this.key = key;
    this._listen(true);
    this.o.onArm(key, el);
  }

  disarm() {
    const k = this.key;
    if (!k) return;
    this.key = '';
    this._listen(false);
    this.o.onDisarm(k);
  }

  _listen(on) {
    const w = globalThis.window;
    if (!w) return;
    if (on && !this._listening) {
      this._listening = true;
      w.addEventListener('pointerdown', this._onOutside, true);
      w.addEventListener('keydown', this._onKey, true);
    } else if (!on && this._listening) {
      this._listening = false;
      w.removeEventListener('pointerdown', this._onOutside, true);
      w.removeEventListener('keydown', this._onKey, true);
    }
  }

  _start(e) {
    if (e.touches.length !== 1) {
      // A second finger: a pinch, never a hold.
      if (this._touch) { this._touch.fingers = Math.max(this._touch.fingers, e.touches.length); this._clearHold(this._touch); }
      return;
    }
    this._clearHold(this._touch);  // a new press: the previous one's timer goes
    const t = e.touches[0];
    const path = e.composedPath?.() || [];
    const hit = this.o.item(path);
    this._touch = {
      x: t.clientX, y: t.clientY, dx: 0, dy: 0, fingers: 1, at: this._now(),
      key: hit?.key || '', control: this.o.control(path), held: false, timer: 0, seq: ++this._seq,
    };
    const s = this._touch;
    if (s.key && !s.control && this.o.selectOnTap?.(s.key)) {
      const seq = s.seq;
      s.timer = this._setTimer(() => this._hold(s, seq), HOLD_MS);
    }
  }

  _clearHold(s) {
    if (s?.timer) this._clearTimer(s.timer);
    if (s) s.timer = 0;
  }

  // The hold timer fired: a still finger has stayed down for HOLD_MS on a select-on-tap
  // item. The firing IS the hold (item 259: no clock reading second-guesses it); state
  // decides whether it still applies: the same live press (its sequence number), one finger,
  // within the slop, not held yet. The timer is also cleared at the lift, a cancel, a move
  // past the slop, a second finger and the next press. Arm it (its hover), and let the lift
  // do nothing else.
  _hold(s, seq) {
    s.timer = 0;
    if (this._touch !== s || s.seq !== seq || s.held) return;
    if (s.fingers !== 1 || s.dx > TAP_SLOP_PX || s.dy > TAP_SLOP_PX) return;
    const el = this.o.elementFor(s.key);
    if (!el) return;
    s.held = true;
    s.cx = s.x; s.cy = s.y;
    this.arm(s.key, el);
  }

  // The finger of a hold slid to (x, y): arm the select-on-tap item under it.
  _scrubTo(s, x, y) {
    const r = this._root;
    const at = (r?.elementFromPoint ? r : globalThis.document)?.elementFromPoint?.(x, y);
    const hit = at ? this.o.item(pathFrom(at)) : null;
    if (!hit || hit.key === this.key || !this.o.selectOnTap?.(hit.key)) return;
    const el = this.o.elementFor(hit.key) || hit.el;
    if (el) { s.scrubbed = true; this.arm(hit.key, el); }
  }

  // Near the list's edge a scrubbing finger scrolls it: one step per entry into the edge
  // zone of the scroll box's visible part (listEdgeStep), then the item now under the finger
  // is armed. No timer: the next step needs the finger to leave the zone and come back.
  _edgeScroll(s) {
    const el = this._armedEl || this.o.elementFor(this.key);
    const box = s.box || (s.box = scrollParent(el, 'y'));
    if (!box) return;
    const b = box.getBoundingClientRect();
    const vh = globalThis.window?.innerHeight || Infinity;
    const row = el?.getBoundingClientRect?.().height || 0;
    s.edge ||= new EdgeStep();
    const to = listEdgeStep(s.edge, s.cy, {
      top: Math.max(b.top, 0), bottom: Math.min(b.bottom, vh),
      scrollTop: box.scrollTop, scrollMax: box.scrollHeight - box.clientHeight, row,
    });
    if (to == null) return;
    const was = box.scrollTop;
    box.scrollTop = to;
    if (box.scrollTop !== was) this._scrubTo(s, s.cx, s.cy);
  }

  _move(e) {
    const s = this._touch;
    if (!s) return;
    s.fingers = Math.max(s.fingers, e.touches.length);
    const t = e.touches[0];
    if (!t) return;
    s.dx = Math.max(s.dx, Math.abs(t.clientX - s.x));
    s.dy = Math.max(s.dy, Math.abs(t.clientY - s.y));
    // A hold's finger scrubs: the list does not pan under it.
    if (s.held && !s.control) {
      if (e.cancelable) e.preventDefault();
      s.cx = t.clientX; s.cy = t.clientY;
      this._scrubTo(s, s.cx, s.cy);
      this._edgeScroll(s);
      return;
    }
    if (s.timer && (s.dx > TAP_SLOP_PX || s.dy > TAP_SLOP_PX || s.fingers > 1)) this._clearHold(s);
  }

  _end(e) {
    const s = this._touch;
    if (!s || e.touches.length) return;
    this._touch = null;
    this._clearHold(s);
    // The lift of a hold: the item is armed, and the lift does nothing else. The lift
    // of a scrub also lets the preview go.
    if (s.held) { if (e.cancelable) e.preventDefault(); if (s.scrubbed) this.disarm(); return; }
    const t = e.changedTouches?.[0];
    if (t) {
      s.dx = Math.max(s.dx, Math.abs(t.clientX - s.x));
      s.dy = Math.max(s.dy, Math.abs(t.clientY - s.y));
    }
    const select = !!(s.key && this.o.selectOnTap?.(s.key));
    // A select-on-tap item's hold is its timer's firing (s.held, above), never this lift's
    // clock (item 259: one signal): lifted before the timer fired, a still press is a tap.
    const press = classifyPress({ dx: s.dx, dy: s.dy, ms: 0, fingers: s.fingers });
    if (select ? press !== 'tap' : !isTap({ dx: s.dx, dy: s.dy, ms: this._now() - s.at, fingers: s.fingers })) return;
    // A press something else already spent (an open menu closing on it) is not ours.
    if (!(this._downAt >= s.at - 300)) return;
    if (s.control) {
      // The control acts as it always has; a control of ANOTHER item disarms this one.
      if (this.key && s.key && s.key !== this.key) this.disarm();
      return;
    }
    const act = (select ? selectTapAction : stripTapAction)({ current: this.key, tab: s.key });
    if (act === 'pass') return;
    if (e.cancelable) e.preventDefault();
    if (act === 'cancel') { this.disarm(); return; }
    const el = this.o.elementFor(s.key);
    if (!el) { this.disarm(); return; }
    if (act === 'commit') {
      this.disarm();
      this.o.onConfirm(s.key, el);
      return;
    }
    this.arm(s.key, el);
  }

  // A press outside the container while armed: disarm, and spend a finger's press.
  _outside(e) {
    const path = e.composedPath?.() || [];
    if (this._root && path.includes(this._root)) return;   // ours to decide on touchend
    if (this._root?.host && path.includes(this._root.host)) return;
    // An item's "⋯" menu (item-menu.js) is drawn in a layer on <body>: a press in it is
    // the menu's (its rows, its close button), and the item stays armed through it.
    if (path.some((n) => n?.hasAttribute?.('data-ttg-imenu'))) return;
    const act = outsideAction({ current: this.key, pointerType: e.pointerType, isPrimary: e.isPrimary });
    if (act === 'pass') return;
    this.disarm();
    if (act !== 'cancel') return;
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
    spendTouch(e.pointerId);
  }
}
