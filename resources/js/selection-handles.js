// Drag handles at the two ends of a text selection, like the ones iOS shows: a thin
// bar the height of a row with a round knob (above the start, below the end).
//
// The pure geometry is exported for the unit tests (cells are BOUNDARIES: x is the
// line between two columns, so a selection of one character at column 3 runs from
// boundary 3 to boundary 4). The DOM part is SelectionHandles, one per terminal unit.

// The prose layer's mapping (prose-layer.js cellToX / xToCell) as pointToCell and cellToPixel
// take it, or null without a layer.
export const proseXAt = (prose) => (prose?.cellToX ? (row, col, side) => prose.cellToX(row, col, side) : null);
export const proseColAt = (prose) => (prose?.xToCell ? (row, x) => prose.xToCell(row, x) : null);

export const HANDLE_TARGET = 44;   // px: the touch target's width and minimum height
export const KNOB = 12;            // px: the round knob's diameter
export const BAR = 2;              // px: the bar's width

// A boundary as one number, so a row/column pair compares the right way round.
export const offsetOf = (cell, cols) => cell.y * cols + cell.x;

// The cell where a handle sits for boundary offset `o`. The END of a selection that
// finishes at a row's last column is boundary (cols, row), not (0, row + 1), so the
// handle stays at the end of the text instead of jumping to the next line.
export function boundaryCell(o, cols, isEnd = false) {
  let y = Math.floor(o / cols), x = o % cols;
  if (isEnd && x === 0 && y > 0) { y -= 1; x = cols; }
  return { x, y };
}

// A client point -> a cell {x, y: buffer row}; the row is the one under the point. By default
// x is a BOUNDARY (0..cols), rounded to the nearest line between characters, as a selection's
// edge lives there; with `floor`, the column (0..cols-1) of the character under the point.
//
// colAt(screenRow, xFromBoxLeft) → fractional column or null (optional): the prose layer's
// xToCell (prose-layer.js). With the friendly font the characters are not drawn on their cells,
// so the column is the one of the character drawn under the point; null keeps the cell grid.
export function pointToCell({ x, y, box, cols, rows, viewportY = 0, colAt = null, floor = false }) {
  if (!box || !box.width || !box.height || !cols || !rows) return null;
  const r = Math.min(rows - 1, Math.max(0, Math.floor(((y - box.top) / box.height) * rows)));
  const c = colAt ? colAt(r, x - box.left) : null;
  const at = Number.isFinite(c) ? c : ((x - box.left) / box.width) * cols;
  const col = floor ? Math.min(cols - 1, Math.floor(at)) : Math.min(cols, Math.round(at));
  return { x: Math.max(0, col), y: viewportY + r };
}

// Boundary cell (x: 0..cols) for a point: pointToCell's default.
export const pointToBoundary = (o) => pointToCell({ ...o, floor: false });

// Where to draw a handle for a boundary cell: the bar's x and the row's top/height in
// client px, or null while that row is off the screen. xAt(screenRow, col) → px from the box's
// left or null (optional): the prose layer's cellToX, the drawn edge of the character (`side`:
// 'start' its left edge, 'end' the right edge of the character before the boundary).
export function cellToPixel({ cell, box, cols, rows, viewportY = 0, xAt = null, side = 'start' }) {
  if (!box || !box.width || !box.height || !cols || !rows) return null;
  const row = cell.y - viewportY;
  if (row < 0 || row >= rows) return null;
  const h = box.height / rows;
  const dx = xAt ? xAt(row, cell.x, side) : null;
  return { x: box.left + (Number.isFinite(dx) ? dx : (cell.x / cols) * box.width), top: box.top + row * h, h };
}

// Dragging one handle: the OTHER end stays put (`fixed`, a boundary offset) and the
// dragged end follows the point (`point`, a boundary offset). Crossing over swaps the
// roles: the handle being dragged becomes the other one. One character stays selected
// when the two meet. Returns the new selection as offsets plus which handle the
// finger now holds.
export function dragSelection({ which, fixed, point, max = Infinity }) {
  const p = Math.max(0, Math.min(max, point));
  let start, end;
  if (p === fixed) {
    if (which === 'end') { start = fixed; end = Math.min(max, fixed + 1); if (end === start) start = Math.max(0, start - 1); }
    else { end = fixed; start = Math.max(0, fixed - 1); if (end === start) end = Math.min(max, end + 1); }
  } else { start = Math.min(p, fixed); end = Math.max(p, fixed); }
  return { start, end, holding: p < fixed ? 'start' : p > fixed ? 'end' : which };
}

// The fixed end of a handle drag after one edge-scroll step `dir` (-1 older, +1 newer).
// A live view's history is tmux's: a scroll repaints the same rows with other text, so
// the fixed end moves a row to stay on its text. A capture's copy has real scrollback
// (`keepsRows`): a scroll moves the view, the text keeps its rows, and the end stays.
export function edgeFixed({ fixed, dir, cols, max = Infinity, keepsRows = false }) {
  if (keepsRows || !dir) return fixed;
  return Math.max(0, Math.min(max, fixed + (dir < 0 ? cols : -cols)));
}

// Which end of a selection moves when handle `which` is grabbed: the other is fixed.
export function fixedEnd(which, sel, cols) {
  return which === 'start' ? offsetOf(sel.end, cols) : offsetOf(sel.start, cols);
}

// Handle element box for a row at `top` with height `h`: the 44 px wide target, as tall
// as the row plus room for the knob (never under 44), the bar and knob placed inside.
export function handleBox({ which, x, top, h }) {
  const knobRoom = KNOB + 6;
  const height = Math.max(HANDLE_TARGET, Math.round(h + knobRoom));
  const barTop = which === 'start' ? height - h : 0;
  return {
    left: Math.round(x - HANDLE_TARGET / 2), width: HANDLE_TARGET, height,
    top: Math.round(which === 'start' ? top + h - height : top),
    barTop: Math.round(barTop), barHeight: Math.round(h),
  };
}

const CSS = `
.ttg-sel-handle { position: fixed; z-index: 29990; width: ${HANDLE_TARGET}px; box-sizing: border-box;
  touch-action: none; -webkit-user-select: none; user-select: none; -webkit-user-drag: none;
  -webkit-touch-callout: none; -webkit-tap-highlight-color: transparent; cursor: grab; }
.ttg-sel-handle::before { content: ''; position: absolute; left: 50%; margin-left: -${BAR / 2}px; width: ${BAR}px;
  top: var(--bar-top, 0); height: var(--bar-h, 16px); background: var(--ttg-c-4a9eff, #4a9eff); }
.ttg-sel-handle::after { content: ''; position: absolute; left: 50%; margin-left: -${KNOB / 2}px; width: ${KNOB}px; height: ${KNOB}px;
  border-radius: 50%; background: var(--ttg-c-4a9eff, #4a9eff); }
.ttg-sel-handle[data-which="start"]::after { top: calc(var(--bar-top, 0) - ${KNOB - 2}px); }
.ttg-sel-handle[data-which="end"]::after { top: calc(var(--bar-top, 0) + var(--bar-h, 16px) - 2px); }
`;

export class SelectionHandles {
  // unit: the terminal unit — { terminal, _xtermScreen(), _handleDrag(fixed, point-ish) … }
  constructor(unit) {
    this.unit = unit;
    this.els = {};
    this.busy = false;      // a drag-to-select (mouse) or a long-press (touch) is under way
    this.drag = null;
    this._raf = 0;
    this._disp = [];
    this._edge = null;
    const t = unit.terminal;
    const refresh = () => this.schedule();
    for (const ev of ['onSelectionChange', 'onScroll', 'onResize', 'onRender']) {
      try { const d = t?.[ev]?.(refresh); if (d) this._disp.push(d); } catch (_) {}
    }
    this._onWin = refresh;
    globalThis.addEventListener?.('resize', this._onWin);
    globalThis.addEventListener?.('scroll', this._onWin, true);
    // A REAL mouse drag that makes a selection hides the handles until the button is up.
    // Touch-emulated mouse events never count (iOS can lose their mouseup), and every
    // flag here heals itself on any sign the press is over.
    this._down = (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0 || e.target?.closest?.('.ttg-sel-handle')) return;
      this.busy = true; this.update();
    };
    this._heal = (e) => {
      // A pointer event that says no button is down also ends a stuck busy.
      if (e && e.type === 'pointermove' && (e.buttons !== 0 || e.pointerType !== 'mouse')) return;
      if (e && (e.type === 'touchend' || e.type === 'touchcancel') && e.touches && e.touches.length) return;
      let changed = false;
      if (this.busy) { this.busy = false; changed = true; }
      if (this.unit._touchHolding && (!e || e.type !== 'pointermove') && !this.unit._holdActive?.()) { this.unit._touchHolding = false; changed = true; }
      if (changed) this.schedule();
    };
    this._up = this._heal;
    unit.terminalEl?.addEventListener?.('pointerdown', this._down, true);
    this._healEvents = [['pointerup', globalThis], ['pointercancel', globalThis], ['pointermove', globalThis],
      ['touchend', globalThis], ['touchcancel', globalThis], ['blur', globalThis], ['resize', globalThis],
      ['orientationchange', globalThis], ['visibilitychange', globalThis.document]];
    for (const [ev, tgt] of this._healEvents) tgt?.addEventListener?.(ev, this._heal, true);
  }

  setBusy(b) { this.busy = !!b; this.schedule(); }

  schedule() {
    if (this._raf) return;
    const raf = globalThis.requestAnimationFrame || ((f) => setTimeout(f, 16));
    this._raf = raf(() => { this._raf = 0; this.update(); });
  }

  _ensure(which) {
    let el = this.els[which];
    if (el) return el;
    const doc = globalThis.document;
    if (!doc?.body) return null;
    if (!doc.getElementById('ttg-sel-handle-style')) {
      const s = doc.createElement('style');
      s.id = 'ttg-sel-handle-style';
      s.textContent = CSS;
      doc.head.appendChild(s);
    }
    el = doc.createElement('div');
    el.className = 'ttg-sel-handle';
    el.dataset.which = which;
    el.setAttribute('role', 'slider');
    el.setAttribute('aria-label', which === 'start' ? 'Selection start' : 'Selection end');
    el.style.display = 'none';
    el.draggable = false;
    el.addEventListener('dragstart', (e) => e.preventDefault());
    el.addEventListener('touchstart', (e) => this._begin(which, e, e.touches[0]), { passive: false });
    el.addEventListener('mousedown', (e) => { if (e.button === 0) this._begin(which, e, e); });
    doc.body.appendChild(el);
    this.els[which] = el;
    return el;
  }

  hideAll() { for (const el of Object.values(this.els)) el.style.display = 'none'; }

  _visibleBox() {
    const el = this.unit._xtermScreen?.();
    if (!el || !el.isConnected) return null;
    const box = el.getBoundingClientRect();
    return box.width && box.height ? box : null;
  }

  // The prose layer's mapping (prose-layer.js cellToX / xToCell; null while it draws
  // nothing), a live view's or a capture's: the handles and drags go through it, so on a prose row they
  // follow the drawn letters. The only source of drawn positions; no width is computed here.
  _xAt() { return proseXAt(this.unit.prose); }
  _colAt() { return proseColAt(this.unit.prose); }

  update() {
    const u = this.unit, t = u.terminal;
    const sel = t?.hasSelection?.() ? t.getSelectionPosition?.() : null;
    const box = sel && !this.busy && !u._touchHolding && !u.destroyed ? this._visibleBox() : null;
    if (!sel || !box || (u.terminalEl && u.terminalEl.getClientRects().length === 0)) {
      if (!this.drag) this.hideAll();
      return;
    }
    const cols = t.cols, rows = t.rows, viewportY = t.buffer?.active?.viewportY || 0;
    const ends = {
      start: boundaryCell(offsetOf(sel.start, cols), cols, false),
      end: boundaryCell(offsetOf(sel.end, cols), cols, true),
    };
    for (const which of ['start', 'end']) {
      const el = this._ensure(which);
      if (!el) continue;
      const p = cellToPixel({ cell: ends[which], box, cols, rows, viewportY, xAt: this._xAt(), side: which });
      if (!p || p.x < 0 || p.x > globalThis.innerWidth) { el.style.display = 'none'; continue; }
      const b = handleBox({ which, ...p });
      el.style.cssText = `display:block;left:${b.left}px;top:${b.top}px;height:${b.height}px;--bar-top:${b.barTop}px;--bar-h:${b.barHeight}px;`;
    }
    this.lastBoxes = ends;
    this.onShown?.(this.rect());
  }

  // The client rect covering both handles' bars (for placing the bubble), or null.
  rect() {
    const a = this.els.start, b = this.els.end;
    if (!a || !b || a.style.display === 'none' || b.style.display === 'none') return null;
    const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
    return { left: Math.min(ra.left, rb.left), right: Math.max(ra.right, rb.right), top: Math.min(ra.top, rb.top), bottom: Math.max(ra.bottom, rb.bottom),
             endX: rb.left + rb.width / 2, endY: rb.top };
  }

  _begin(which, e, pt) {
    const u = this.unit, t = u.terminal;
    const sel = t?.getSelectionPosition?.();
    if (!sel || !pt) return;
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    const cols = t.cols;
    const el = this.els[which];
    // The finger holds the knob, not the bar: keep the offset from the bar's row so the
    // character under the BAR is what follows, not the one under the fingertip.
    const r = el.getBoundingClientRect();
    const bar = which === 'start' ? r.bottom - parseFloat(el.style.getPropertyValue('--bar-h')) / 2 : r.top + parseFloat(el.style.getPropertyValue('--bar-h')) / 2;
    const touch = e.type === 'touchstart';
    this.lastTouch = touch;
    this.drag = { which, touch, fixed: fixedEnd(which, sel, cols), dy: pt.clientY - bar,
                  dx: pt.clientX - (r.left + r.width / 2), id: touch ? pt.identifier : null, lastX: pt.clientX, lastY: pt.clientY };
    this.unit._selAnchor = null;
    this.onDragStart?.();
    const doc = globalThis.document;
    this._mv = (ev) => {
      let p = ev;
      if (touch) { p = Array.from(ev.touches).find((x) => x.identifier === this.drag?.id); if (!p) return; }
      if (ev.cancelable) ev.preventDefault();
      this._moveTo(p.clientX, p.clientY);
    };
    this._end = (ev) => {
      if (touch && ev.touches && Array.from(ev.touches).some((x) => x.identifier === this.drag?.id)) return;
      this._finish();
    };
    if (touch) {
      el.addEventListener('touchmove', this._mv, { passive: false });
      el.addEventListener('touchend', this._end, { passive: false });
      el.addEventListener('touchcancel', this._end, { passive: false });
    } else {
      doc.addEventListener('mousemove', this._mv, true);
      doc.addEventListener('mouseup', this._end, true);
    }
    this.drag.el = el;
  }

  _moveTo(clientX, clientY) {
    const d = this.drag;
    if (!d) return;
    d.lastX = clientX; d.lastY = clientY;
    this._apply();
    const dir = this.onEdge ? this.onEdge(clientY) : 0;
    if (dir !== d.edgeDir) {
      clearInterval(d.edgeTimer); d.edgeTimer = null; d.edgeDir = dir;
      if (dir) d.edgeTimer = setInterval(() => {
        const t = this.unit.terminal, max = (t.buffer?.active?.length || t.rows) * t.cols;
        this.unit._scrollBuffer?.(dir < 0, 1);
        d.fixed = edgeFixed({ fixed: d.fixed, dir, cols: t.cols, max, keepsRows: !!this.unit.scrollKeepsRows });
        setTimeout(() => this._apply(), 40);
      }, 150);
    }
  }

  _apply() {
    const d = this.drag;
    if (!d) return;
    const t = this.unit.terminal;
    const box = this._visibleBox();
    if (!box) return;
    const point = pointToBoundary({ x: d.lastX - d.dx, y: d.lastY - d.dy, box, cols: t.cols, rows: t.rows,
      viewportY: t.buffer?.active?.viewportY || 0, colAt: this._colAt() });
    if (!point) return;
    const max = (t.buffer?.active?.length || t.rows) * t.cols;
    const r = dragSelection({ which: d.which, fixed: d.fixed, point: offsetOf(point, t.cols), max });
    d.which = r.holding;
    this.unit._selectOffsets?.(r.start, r.end, d.fixed);
    this.update();
    // The element now held may be the other one after a crossover.
    this.drag.el = this.els[d.which];
  }

  _finish() {
    const d = this.drag;
    if (!d) return;
    clearInterval(d.edgeTimer);
    this.drag = null;
    const doc = globalThis.document;
    for (const el of Object.values(this.els)) {
      el.removeEventListener('touchmove', this._mv); el.removeEventListener('touchend', this._end); el.removeEventListener('touchcancel', this._end);
    }
    doc?.removeEventListener('mousemove', this._mv, true);
    doc?.removeEventListener('mouseup', this._end, true);
    this.update();
    this.onDragEnd?.(this.rect());
  }

  destroy() {
    for (const d of this._disp) { try { d.dispose?.(); } catch (_) {} }
    globalThis.removeEventListener?.('resize', this._onWin);
    globalThis.removeEventListener?.('scroll', this._onWin, true);
    this.unit.terminalEl?.removeEventListener?.('pointerdown', this._down, true);
    for (const [ev, tgt] of this._healEvents || []) tgt?.removeEventListener?.(ev, this._heal, true);
    for (const el of Object.values(this.els)) el.remove();
    this.els = {};
  }
}
