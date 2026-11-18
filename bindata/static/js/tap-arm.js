// Tap to arm — the touch form of hover for a list of items (the windows sidebar's rows,
// session tabs, "+" entries, clipboard buffers, marks and captures). The rules are the
// recents strip's (tap-hover.js); this is their DOM binding for a container of items.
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
// A mouse is untouched: it sends no touch events.

import { isTap, stripTapAction, classifyPress, selectTapAction, outsideAction, HOLD_MS, TAP_SLOP_PX } from './tap-hover.js';
import { spendTouch } from './preview-dismiss.js';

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
   */
  constructor(o) {
    this.o = o;
    this.key = '';
    this._touch = null;
    this._downAt = -Infinity;
    this._root = null;
    this._onStart = (e) => this._start(e);
    this._onMove = (e) => this._move(e);
    this._onEnd = (e) => this._end(e);
    this._onCancelTouch = () => { clearTimeout(this._touch?.timer); this._touch = null; };
    this._onDown = (e) => { if (e.pointerType === 'touch') this._downAt = performance.now(); };
    this._onOutside = (e) => this._outside(e);
    // A long press may raise the system menu: not on an item a hold arms.
    this._onCtx = (e) => { if (performance.now() - this._downAt < 1500 && this.o.item(e.composedPath?.() || [])) e.preventDefault(); };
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
    root.addEventListener('touchmove', this._onMove, { passive: true });
    root.addEventListener('touchend', this._onEnd, { passive: false });
    root.addEventListener('touchcancel', this._onCancelTouch);
    root.addEventListener('contextmenu', this._onCtx);
  }

  detach() {
    const r = this._root;
    if (r) {
      r.removeEventListener('pointerdown', this._onDown, true);
      r.removeEventListener('touchstart', this._onStart, { passive: true });
      r.removeEventListener('touchmove', this._onMove, { passive: true });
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
      if (this._touch) this._touch.fingers = Math.max(this._touch.fingers, e.touches.length);
      return;
    }
    const t = e.touches[0];
    const path = e.composedPath?.() || [];
    const hit = this.o.item(path);
    this._touch = {
      x: t.clientX, y: t.clientY, dx: 0, dy: 0, fingers: 1, at: performance.now(),
      key: hit?.key || '', control: this.o.control(path), held: false, timer: 0,
    };
    const s = this._touch;
    if (s.key && !s.control && this.o.selectOnTap?.(s.key)) {
      s.timer = setTimeout(() => this._hold(s), HOLD_MS);
    }
  }

  // A still finger has stayed down for HOLD_MS on a select-on-tap item: arm it (its
  // hover), and let the lift do nothing else.
  _hold(s) {
    s.timer = 0;
    if (this._touch !== s) return;
    if (classifyPress({ dx: s.dx, dy: s.dy, ms: HOLD_MS, fingers: s.fingers }) !== 'hold') return;
    const el = this.o.elementFor(s.key);
    if (!el) return;
    s.held = true;
    this.arm(s.key, el);
  }

  _move(e) {
    const s = this._touch;
    if (!s) return;
    s.fingers = Math.max(s.fingers, e.touches.length);
    const t = e.touches[0];
    if (!t) return;
    s.dx = Math.max(s.dx, Math.abs(t.clientX - s.x));
    s.dy = Math.max(s.dy, Math.abs(t.clientY - s.y));
    if (s.timer && (s.dx > TAP_SLOP_PX || s.dy > TAP_SLOP_PX || s.fingers > 1)) { clearTimeout(s.timer); s.timer = 0; }
  }

  _end(e) {
    const s = this._touch;
    if (!s || e.touches.length) return;
    this._touch = null;
    clearTimeout(s.timer);
    // The lift of a hold: the item is armed, and the lift does nothing else.
    if (s.held) { if (e.cancelable) e.preventDefault(); return; }
    const t = e.changedTouches?.[0];
    if (t) {
      s.dx = Math.max(s.dx, Math.abs(t.clientX - s.x));
      s.dy = Math.max(s.dy, Math.abs(t.clientY - s.y));
    }
    const select = !!(s.key && this.o.selectOnTap?.(s.key));
    const press = classifyPress({ dx: s.dx, dy: s.dy, ms: performance.now() - s.at, fingers: s.fingers });
    if (select && press === 'hold' && !s.control) {
      // A hold whose timer was late is the hover all the same.
      const el = this.o.elementFor(s.key);
      if (el) { if (e.cancelable) e.preventDefault(); this.arm(s.key, el); }
      return;
    }
    if (select ? press !== 'tap' : !isTap({ dx: s.dx, dy: s.dy, ms: performance.now() - s.at, fingers: s.fingers })) return;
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
    if (path.some((n) => n?.hasAttribute?.('data-wt-imenu'))) return;
    const act = outsideAction({ current: this.key, pointerType: e.pointerType, isPrimary: e.isPrimary });
    if (act === 'pass') return;
    this.disarm();
    if (act !== 'cancel') return;
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
    spendTouch(e.pointerId);
  }
}
