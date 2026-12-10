// HighlightLayer — draws pinned finds (find-highlights.js) over one region's
// terminal, as translucent boxes on a layer above xterm's canvas.
//
// Our own overlay rather than xterm's decoration API: decorations hang off
// buffer markers, which are an experimental API and a poor fit for a terminal
// whose whole screen tmux repaints at will. A box per match, positioned by
// cell, needs nothing from xterm but the text of each row and the size of a
// cell.
//
// With Smart text on, a prose row's characters are not drawn on their cells: a box goes where
// the prose layer drew the match (its cellToX), and moves when the layer redraws the row.
//
// Repaints are incremental. xterm's onRender says which rows it just drew;
// only those are re-read and re-matched, once per animation frame however much
// output arrived in it, and a row whose spans came out the same is not touched
// in the DOM. A layer with no pins to draw does no work at all.
import { styleOf, rowText, matchRow, spansKey } from './find-highlights.js';

export class HighlightLayer {
  // getMatchers() -> [{ pin, re }] (PinSet.matchers), asked on every repaint.
  // prose() -> the terminal's ProseLayer, or null.
  constructor(terminal, getMatchers, { prose = () => null } = {}) {
    this._term = terminal;
    this._prose = prose;
    this._getMatchers = getMatchers;
    this._rows = [];          // per screen row: { key, el } or undefined
    this._dirty = new Set();
    this._all = true;
    this._raf = 0;
    this._root = null;
    this._cellObj = undefined;
    this._subs = [
      terminal.onRender(({ start, end }) => this._mark(start, end)),
      terminal.onResize(() => this.refresh()),
    ];
  }

  // The prose layer redrew `rows` (null: all of them): their boxes follow its letters.
  moved(rows) {
    if (!this._getMatchers().length && !this._rows.length) return;
    if (rows) for (const y of rows) this._dirty.add(y); else this._all = true;
    this._schedule();
  }

  // Re-match every row: the pins changed, or the geometry did.
  refresh() {
    this._all = true;
    this._schedule();
  }

  dispose() {
    for (const s of this._subs) s.dispose();
    this._unfollow?.();
    if (this._raf) cancelAnimationFrame(this._raf);
    this._root?.remove();
    this._root = null;
    this._rows = [];
  }

  _mark(start, end) {
    // Nothing pinned and nothing drawn: a render is none of our business.
    if (!this._getMatchers().length && !this._rows.length) return;
    for (let y = start; y <= end; y++) this._dirty.add(y);
    this._schedule();
  }

  _schedule() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      this._paint();
    });
  }

  _screen() {
    return this._term.element?.querySelector('.xterm-screen') || null;
  }

  _ensureRoot(screen) {
    if (this._root && this._root.parentNode === screen) return this._root;
    this._root?.remove();
    const root = document.createElement('div');
    root.className = 'ttg-find-hl';
    // Above xterm's canvases (and its own decoration/selection layers), and
    // never in the way of a click, a drag or a selection.
    root.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:6;overflow:hidden;';
    screen.appendChild(root);
    this._root = root;
    this._rows = [];
    this._all = true;
    return root;
  }

  _clear() {
    for (const r of this._rows) r?.el.remove();
    this._rows = [];
    this._dirty.clear();
    this._all = false;
  }

  // The prose layer is made after this one in a live view: subscribed on first use.
  _follow() {
    const p = this._prose();
    if (p === this._followed) return;
    this._unfollow?.();
    this._followed = p;
    this._unfollow = p?.onPaint?.((rows) => this.moved(rows)) || null;
  }

  _paint() {
    this._follow();
    const term = this._term;
    const matchers = this._getMatchers();
    if (!matchers.length) { this._clear(); return; }
    const screen = this._screen();
    if (!screen || !term.cols || !term.rows) return;
    const root = this._ensureRoot(screen);
    // A cell, in CSS pixels: .xterm-screen is laid out to exactly cols×rows
    // cells (the same arithmetic hover-preview.js uses). Part of every row's
    // key, so a font or zoom change re-lays every box.
    const cw = screen.offsetWidth / term.cols;
    const ch = screen.offsetHeight / term.rows;
    if (!cw || !ch) return;
    const geo = `@${cw.toFixed(3)}x${ch.toFixed(3)}`;

    for (let y = term.rows; y < this._rows.length; y++) this._rows[y]?.el.remove();
    this._rows.length = Math.min(this._rows.length, term.rows);

    const buf = term.buffer.active;
    const ys = this._all ? Array.from({ length: term.rows }, (_, i) => i) : [...this._dirty];
    this._all = false;
    this._dirty.clear();
    for (const y of ys) {
      if (y < 0 || y >= term.rows) continue;
      const line = buf.getLine(buf.viewportY + y);
      const spans = line
        ? matchRow(rowText((x) => (this._cellObj = line.getCell(x, this._cellObj)), term.cols), matchers)
        : [];
      const rec = this._rows[y];
      // Each box's edges: where the match's first and last characters are drawn.
      const p = spans.length ? this._prose() : null;
      const edges = spans.map((s) => {
        const l = p?.cellToX?.(y, s.x, 'start') ?? s.x * cw;
        const r = p?.cellToX?.(y, s.x + s.w, 'end') ?? (s.x + s.w) * cw;
        return { l, w: Math.max(0, r - l) };
      });
      const key = spans.length ? spansKey(spans) + geo + edges.map((e) => `${e.l.toFixed(1)}+${e.w.toFixed(1)}`).join(',') : '';
      if ((rec?.key || '') === key) continue;
      if (!spans.length) {
        rec?.el.remove();
        this._rows[y] = undefined;
        continue;
      }
      const el = rec?.el || document.createElement('div');
      el.style.cssText = `position:absolute;left:0;right:0;top:${y * ch}px;height:${ch}px;`;
      el.replaceChildren(...spans.map((s, i) => {
        const c = styleOf(s.color);
        const box = document.createElement('div');
        box.style.cssText = `position:absolute;top:0;height:100%;left:${edges[i].l}px;width:${edges[i].w}px;`
          + `background:${c.fill};box-shadow:inset 0 ${c.outline ? '0 0 1px' : '-2px 0'} ${c.edge};border-radius:2px;`;
        return box;
      }));
      if (!rec) root.appendChild(el);
      this._rows[y] = { key, el };
    }
  }
}
