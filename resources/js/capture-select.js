// Touch selection inside a capture view (worklist item 204): the same gesture, handles and
// bubble a live terminal has (terminal-unit.js "long-press selection"), on a capture's
// read-only copy (reader-view.js).
//
//   hold still HOLD_MS          the word under the finger is selected (touch-select.js)
//   …then drag                  the selection follows the finger; past the top or bottom
//                               edge the copy scrolls and the selection goes with it
//   lift                        the bubble: [Copy] [Copy and Paste] [Mark]
//   drag a handle               SelectionHandles (selection-handles.js), as in a live view;
//                               the bubble comes back when the handle is let go
//   one-finger scroll           scrolls the copy; the selection stays on its text (the copy
//                               has real scrollback, so the selection's rows are the text's)
//                               and the bubble comes back at the handles after the scroll
//   tap with a selection up     drops it
//
// Paste in a read-only view. There is nothing to paste INTO a capture, so with no
// selection the bubble has no Paste. [Copy and Paste] copies and types the selection into
// the window the capture came from (its info bar names it) — offered only while that
// window is the live one in the focused pane, the pane typing goes to (the usual case: a
// capture opened over its own window). Anywhere else it is left out, so a tap never types
// into a window that is not the one in front of you, and never on a read-only server.
//
// The pure parts are exported for node (test/capture-select.test.mjs); CaptureSelect is
// the DOM glue, one per ReaderView.
import { HOLD_MS, movedPastSlop, wordAt, touchFlushBand } from './touch-select.js';
import { touchBubble } from './touch-bubble.js';
import { SelectionHandles, pointToBoundary, boundaryCell } from './selection-handles.js';
import { extendAnchor, selectionSpan, edgeScrollDir } from './mouse-mode.js';
import { copyBuffers } from './copy-buffer-store.js';

// The bubble's buttons for a capture's selection (actions as data-action names), in the
// live terminal's order. No selection: none — a capture takes no paste.
export function captureBubbleActions({ has = false, canPaste = false } = {}) {
  if (!has) return [];
  return canPaste ? ['copy', 'copypaste', 'mark'] : ['copy', 'mark'];
}

export const ACTION_LABELS = { copy: 'Copy', copypaste: 'Copy and Paste', mark: 'Mark' };

// The live view [Copy and Paste] types into for a capture of window `windowId`: the
// focused pane's view while it shows that window (and the server takes input), else null.
export function capturePasteUnit({ windowId, focusedUnit, readOnly = false } = {}) {
  if (readOnly || !windowId || !focusedUnit) return null;
  return focusedUnit.layout?.activeWindowId === windowId ? focusedUnit : null;
}

// The word a hold at buffer cell (col, row) selects, as terminal.select() wants it.
export function holdSelection(lineText, col, row) {
  const w = wordAt(lineText, col);
  return { x: w.start, y: row, length: Math.max(1, w.end - w.start) };
}

// A drag at boundary `point` with the selection `sel` ({start, end} cells) and the
// remembered `anchor` (or null): the new anchor and the select() span.
export function dragTo({ anchor, sel, point, cols }) {
  const a = extendAnchor(anchor, sel, point, cols);
  return { anchor: a, span: selectionSpan(a, point, cols) };
}

// Mouse events a browser emulates from a long-press arrive this long after it; they
// would clear the selection the hold just made.
export const SUPPRESS_MOUSE_MS = 700;

const BUBBLE_LABEL = 'Selection in the capture';

export class CaptureSelect {
  // reader: the ReaderView (its terminal is open). onHold(): the hold fired — the
  // reader's one-finger scroll stops for this touch.
  constructor(reader, { onHold } = {}) {
    this.reader = reader;
    this._onHold = onHold;
    this.hold = { timer: null, x0: 0, y0: 0, active: false, tap: false, scrolled: false,
                  lastX: 0, lastY: 0, edgeTimer: null, edgeDir: 0 };
    this._selAnchor = null;
    this._suppressUntil = 0;
    this.scrollKeepsRows = true;   // SelectionHandles: scrolling moves the view, not the text
    const el = reader.terminal?.element;
    this.el = el;
    if (!el) return;
    // No iOS magnifier or callout over the copy: a long-press here is ours.
    el.style.webkitUserSelect = 'none';
    el.style.webkitTouchCallout = 'none';
    this.handles = new SelectionHandles(this);
    this.handles.onEdge = (y) => this._edgeDir(y);
    this.handles.onDragEnd = (rect) => {
      if (this.handles.lastTouch && rect && this.terminal?.hasSelection?.()) this._offer((rect.left + rect.right) / 2, rect.top + 14);
    };
    this._bind();
  }

  // ---- what SelectionHandles reads of its "unit" ----
  get terminal() { return this.reader.terminal; }
  get terminalEl() { return this.reader._termEl; }
  get destroyed() { return !!this.reader._closed || !!this.reader.parked; }
  get _touchHolding() { return this.hold.active; }
  set _touchHolding(_) { /* the hold's own lift ends it */ }
  _holdActive() { return this.hold.active; }
  _xtermScreen() {
    const el = this.terminal?.element;
    return el?.querySelector('.xterm-screen') || el || null;
  }
  _scrollBuffer(up, n) { this.terminal?.scrollLines(up ? -n : n); }
  _selectOffsets(start, end, fixed) {
    const t = this.terminal;
    if (!t) return;
    const cols = t.cols;
    const a = boundaryCell(start, cols);
    this._selAnchor = { x: fixed % cols, y: Math.floor(fixed / cols) };
    t.select(a.x, a.y, Math.max(1, end - start));
  }

  get holding() { return this.hold.active; }

  _cell(x, y) {
    const t = this.terminal, screen = this._xtermScreen();
    if (!t || !screen) return null;
    return pointToBoundary({ x, y, box: screen.getBoundingClientRect(), cols: t.cols, rows: t.rows,
      viewportY: t.buffer.active.viewportY });
  }

  _edgeDir(y) {
    const rect = this.el.getBoundingClientRect();
    const rowH = rect.height / Math.max(1, this.terminal?.rows || 1);
    return edgeScrollDir(y, { top: rect.top, bottom: rect.bottom, viewportHeight: globalThis.innerHeight,
      flushBand: touchFlushBand(rowH) });
  }

  // The hold fired at (x, y): select the word under the finger.
  _start(x, y) {
    const t = this.terminal, screen = this._xtermScreen();
    if (!t || !screen || this.reader._writing) return false;
    const box = screen.getBoundingClientRect();
    if (!box.width || !box.height) return false;
    const vy = t.buffer.active.viewportY;
    const row = vy + Math.max(0, Math.min(t.rows - 1, Math.floor(((y - box.top) / box.height) * t.rows)));
    // The character under the finger: floor the column (a boundary rounds).
    const col = Math.max(0, Math.min(t.cols - 1, Math.floor(((x - box.left) / box.width) * t.cols)));
    const text = t.buffer.active.getLine(row)?.translateToString(true) || '';
    const s = holdSelection(text, col, row);
    t.select(s.x, s.y, s.length);
    this._selAnchor = null;
    return true;
  }

  _dragTo(x, y) {
    const t = this.terminal;
    const sel = t?.getSelectionPosition?.();
    const point = this._cell(x, y);
    if (!sel || !point) return;
    const r = dragTo({ anchor: this._selAnchor, sel, point, cols: t.cols });
    this._selAnchor = r.anchor;
    t.select(r.span.x, r.span.y, r.span.length);
  }

  _stopEdge() { clearInterval(this.hold.edgeTimer); this.hold.edgeTimer = null; this.hold.edgeDir = 0; }
  _cancelHold() { clearTimeout(this.hold.timer); this.hold.timer = null; }

  // The bubble for what is selected, at (x, y).
  _offer(x, y) {
    const t = this.terminal;
    const has = !!t?.getSelection?.();
    const mgr = globalThis.splitManager;
    const unit = capturePasteUnit({ windowId: this.reader.windowId, focusedUnit: mgr?.focusedUnit, readOnly: !!mgr?.readOnly });
    const run = {
      copy: () => this.copy(),
      copypaste: () => {
        const text = t.getSelection() || '';
        const said = this.copy();
        if (text && unit) mgr.pasteSelection(text, unit);
        return said;
      },
      mark: () => this.mark(),
    };
    const items = captureBubbleActions({ has, canPaste: !!unit })
      .map((a) => ({ label: ACTION_LABELS[a], action: a, onTap: run[a] }));
    if (items.length) touchBubble.show({ x, y, items, label: BUBBLE_LABEL });
    this.handles?.schedule();
  }

  // [Copy]: inside the tap, so the clipboard write is allowed (copyBuffers: the same path
  // a live view's Copy takes, the system clipboard and the clipboard list).
  copy() {
    const text = this.terminal?.getSelection?.() || '';
    if (!text) return '';
    copyBuffers.copy(text);
    this.clear();
    return 'Copied';
  }

  // [Mark]: the line the selection starts on (ReaderView.markHere; a marked line unmarks).
  mark() {
    const said = this.reader.markHere?.() || '';
    this.clear();
    return said === 'removed' ? 'Unmarked' : said ? 'Marked' : '';
  }

  clear() {
    this._selAnchor = null;
    this.terminal?.clearSelection();
    this.handles?.hideAll();
  }

  _bind() {
    const el = this.el, h = this.hold;
    const onStart = (e) => {
      this._cancelHold();
      this._stopEdge();
      if (e.touches.length !== 1) { h.tap = false; h.active = false; return; }
      const p = e.touches[0];
      touchBubble.hide();
      h.x0 = h.lastX = p.clientX; h.y0 = h.lastY = p.clientY;
      h.active = false; h.tap = true; h.scrolled = false;
      h.timer = setTimeout(() => {
        h.timer = null;
        if (!h.tap || !this._start(h.x0, h.y0)) return;
        h.active = true;
        h.tap = false;
        this._onHold?.();
        this.handles?.schedule();
      }, HOLD_MS);
    };
    const onMove = (e) => {
      const p = e.touches[0];
      if (!p) return;
      if (e.touches.length !== 1) { h.tap = false; this._cancelHold(); return; }
      if (h.active) {
        if (e.cancelable) e.preventDefault();
        h.lastX = p.clientX; h.lastY = p.clientY;
        this._dragTo(p.clientX, p.clientY);
        const dir = this._edgeDir(p.clientY);
        if (dir !== h.edgeDir) {
          this._stopEdge();
          h.edgeDir = dir;
          if (dir) h.edgeTimer = setInterval(() => { this._scrollBuffer(dir < 0, 1); this._dragTo(h.lastX, h.lastY); }, 150);
        }
        return;
      }
      if (h.tap && movedPastSlop(h.x0, h.y0, p.clientX, p.clientY)) {
        h.tap = false;
        h.scrolled = true;
        this._cancelHold();
      }
    };
    const onEnd = (e) => {
      if (e.touches && e.touches.length) return;
      const ct = e.changedTouches?.[0];
      const wasTap = h.tap && !!h.timer;
      this._cancelHold();
      this._stopEdge();
      h.tap = false;
      if (h.active) {
        h.active = false;
        // The lift must not become an emulated click (it would clear the selection).
        if (e.cancelable && e.type === 'touchend') e.preventDefault();
        this._suppressUntil = performance.now() + SUPPRESS_MOUSE_MS;
        this._offer(ct ? ct.clientX : h.lastX, ct ? ct.clientY : h.lastY);
        return;
      }
      if (wasTap && e.type === 'touchend' && this.terminal?.hasSelection?.()) {
        // A tap with a selection up only drops it.
        if (e.cancelable) e.preventDefault();
        this._suppressUntil = performance.now() + SUPPRESS_MOUSE_MS;
        this.clear();
        touchBubble.hide();
        return;
      }
      if (h.scrolled && e.type === 'touchend' && this.terminal?.hasSelection?.()) {
        // Scrolled with a selection up: offer it again where its handles are now.
        h.scrolled = false;
        this.handles?.update();
        const r = this.handles?.rect();
        if (r) this._offer((r.left + r.right) / 2, r.top + 14);
      }
    };
    // A touch keeps its original target, and xterm's DOM renderer replaces the row nodes
    // a selection redraws: followed on the touched node too (its listeners still run once
    // it is detached), each event handled once (as terminal-unit.js does).
    const seen = new WeakSet();
    const once = (fn) => (e) => { if (seen.has(e)) return; seen.add(e); fn(e); };
    const moveOnce = once(onMove);
    const endOnce = once((e) => { if (!e.touches?.length) untrack(); onEnd(e); });
    let tracked = null;
    const untrack = () => {
      if (!tracked) return;
      tracked.removeEventListener('touchmove', moveOnce);
      tracked.removeEventListener('touchend', endOnce);
      tracked.removeEventListener('touchcancel', endOnce);
      tracked = null;
    };
    this._listeners = [
      ['touchstart', (e) => {
        untrack();
        onStart(e);
        if (e.target !== el && e.target?.addEventListener) {
          tracked = e.target;
          tracked.addEventListener('touchmove', moveOnce, { passive: false });
          tracked.addEventListener('touchend', endOnce, { passive: false });
          tracked.addEventListener('touchcancel', endOnce, { passive: false });
        }
      }, { passive: true }],
      ['touchmove', moveOnce, { passive: false }],
      ['touchend', endOnce, { passive: false }],
      ['touchcancel', endOnce, { passive: false }],
    ];
    // The mouse events a browser makes of the long-press, swallowed before xterm sees them.
    const swallow = (e) => {
      if (performance.now() < this._suppressUntil || h.active) { e.stopPropagation(); if (e.cancelable) e.preventDefault(); }
    };
    for (const ev of ['mousedown', 'mouseup', 'click']) this._listeners.push([ev, swallow, true]);
    for (const [ev, fn, opt] of this._listeners) el.addEventListener(ev, fn, opt);
    this._untrack = untrack;
  }

  // Parked or re-read: nothing stays selected over a copy that is not on screen.
  reset() {
    this._cancelHold();
    this._stopEdge();
    this.hold.active = false;
    this.handles?.hideAll();
  }

  destroy() {
    if (touchBubble.el?.getAttribute('aria-label') === BUBBLE_LABEL) touchBubble.hide();
    this.reset();
    this._untrack?.();
    for (const [ev, fn, opt] of this._listeners || []) this.el?.removeEventListener(ev, fn, opt);
    this.handles?.destroy();
    this.handles = null;
  }
}
