// ProseLayer (item 278) — draws a terminal's prose rows in the system UI font, over
// xterm's own rows, keeping every run of text starting on the column monospace put it.
//
// xterm keeps the cell grid and everything that works on cells: backgrounds, the cursor,
// selection, links, mouse, copy (always the terminal's own text). The mouse is translated back
// to cells: a real mouse event over a prose row is replaced by the same event at the cell of
// the character drawn under the pointer (prose-mouse.js), so selection and the program's mouse
// reports land on the letter drawn there. For a row classed as
// prose (prose-classify.js), xterm's glyphs are made transparent — the DOM renderer draws
// each row as its own element, so this is one class on that element — and this layer
// draws the row's characters (bold, italic, underline from xterm's buffer) in the colours
// xterm chose for them, read from its own spans. Monospace rows are left to xterm untouched.
//
// Inside a prose row (prose-classify.js's three rules): pinned runs sit on their cells, flowing
// runs follow the run before them; drawing and art characters are drawn in the terminal's font
// (pinned ones one cell at a time at their cells); a chain too wide for its cells is drawn in
// the terminal's font one cell at a time.
// The block being typed in (around the cursor's row) is monospace (prose-classify.js rule 3),
// so xterm draws the cursor and the text being typed as always.
//
// Phase 1 rules (the plan's phases): the screen is monospace in copy mode and for a
// full-screen or mouse-taking program that is not a prose program — judged per tmux pane
// from the server's pane flags, never from xterm's own modes (those are tmux's client's);
// split tmux panes are classified apart. Rows inside an active selection are
// monospace (until the layer draws the selection itself). Only with xterm's DOM renderer: the
// WebGL renderer has no row elements. Colours are xterm's own: read from the row's spans,
// which xterm still builds (theme, bold-as-bright, dim, inverse, minimum contrast). The debug readout (?prose=debug, ⌃⌥⇧T) shows why each row is drawn
// as it is.
//
// Redraws: synchronously in xterm's onRender (xterm batches its own renders into one per
// frame, so the layer and xterm's transparent rows change in the same frame), and once
// per animation frame for anything else (the switch, a selection, a layout push). The
// whole screen is re-read and re-classified (a block's class depends on its neighbours),
// but a row's DOM is rebuilt only when what it shows changed.
import { screenPlan, fitRun, isDrawing } from './prose-classify.js';
import { cellKnots, cellXAt, MOUSE_EVENTS } from './prose-mouse.js';

export const PROSE_FONT = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const HIDE = 'wt-prose-hide';
const STYLE_ID = 'wt-prose-style';

const boldWeight = (w) => { const n = Number(w); return Number.isFinite(n) && n >= 600 ? n : 600; };

function ensureStyle() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  // The glyphs are hidden with text-fill-color, not color: `color` stays what xterm chose for
  // each span (theme, bold-as-bright, dim, inverse, minimumContrastRatio), and the layer
  // reads it from there. The cursor's cell keeps its glyph (xterm draws it in the cursor's
  // colours).
  s.textContent = `.xterm-rows > div.${HIDE}, .xterm-rows > div.${HIDE} span:not(.xterm-cursor) {`
    + ' -webkit-text-fill-color: transparent !important; text-decoration-color: transparent !important; }';
  document.head.appendChild(s);
}

export class ProseLayer {
  // opts.mode: a prose-mode.js object (get/subscribe/debug); opts.plan() → { regions, info }:
  // the screen's regions (one, or one per tmux pane) each with its gate
  // (prose-classify.js screenGate / paneRegions), and what the debug readout shows;
  // opts.webgl() → true while the WebGL renderer is (or is about to be) in use.
  constructor(terminal, { mode, plan = () => ({}), webgl = () => false } = {}) {
    this._term = terminal;
    this._mode = mode;
    this._plan = plan;
    this._webgl = webgl;
    this._rows = [];       // per screen row: { key, el } or undefined
    this._hidden = new Set();
    this._raf = 0;
    this._root = null;
    this._cell = undefined;
    this._ctx = null;
    this._widths = new Map();
    this._theme = null;
    this.state = { on: false, reason: 'off' };
    ensureStyle();
    this._subs = [
      terminal.onRender(() => this._paint()),
      terminal.onResize(() => this.refresh()),
      terminal.onSelectionChange(() => this.refresh()),
    ];
    this._unsubMode = mode?.subscribe?.(() => this.apply()) || null;
    // The mouse (prose-mouse.js): at the window, in the capture phase, so a translated event
    // replaces the real one before anything on the page (the unit's press handling, xterm's
    // selection and mouse reports, its links) sees either.
    this._onMouse = (e) => this._translate(e);
    if (typeof window !== 'undefined') for (const t of MOUSE_EVENTS) window.addEventListener(t, this._onMouse, true);
    this.refresh();
  }

  // The switch changed (or the renderer): Off clears at once, On draws next frame.
  apply() {
    if (!this._active()) { this._clear(this._offReason()); return; }
    this.refresh();
  }

  refresh() {
    if (this._raf || typeof requestAnimationFrame !== 'function') return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this._paint(); });
  }

  dispose() {
    for (const s of this._subs) { try { s.dispose(); } catch (e) { /* gone */ } }
    try { this._unsubMode?.(); } catch (e) { /* gone */ }
    if (this._raf) cancelAnimationFrame(this._raf);
    if (typeof window !== 'undefined') for (const t of MOUSE_EVENTS) window.removeEventListener(t, this._onMouse, true);
    this._clear('disposed');
  }

  // A real mouse event over a prose row is moved to the cell of the character drawn under the
  // pointer (prose-mouse.js) and re-dispatched in its place; xterm, and the unit's press
  // handling before it, see only the moved event. Only trusted events: the page's own
  // re-dispatches (the unit's mouse modes) already carry cell positions. Monospace rows, and
  // events off this terminal (unless a press that began on it is being dragged), pass
  // untouched.
  _translate(e) {
    if (!e.isTrusted || !this._root || !this._geo) return;
    const el = this._term.element;
    if (!el) return;
    const target = e.composedPath?.()[0] || e.target;
    const inTerm = el.contains(target);
    if (e.type === 'mousedown') this._drag = inTerm && e.button === 0;
    const dragging = this._drag && (e.type === 'mousemove' || e.type === 'mouseup');
    if (e.type === 'mouseup' || (e.type === 'mousemove' && !(e.buttons & 1))) this._drag = false;
    if (!inTerm && !dragging) return;
    const screen = el.querySelector('.xterm-screen');
    if (!screen) return;
    const sr = screen.getBoundingClientRect();
    const y = Math.floor((e.clientY - sr.top) / this._geo.ch);
    if (y < 0 || y >= this._rows.length || !this._rows[y]) return;
    const x = sr.left + cellXAt(this._knots(y, sr), e.clientX - sr.left);
    if (!Number.isFinite(x) || Math.abs(x - e.clientX) < 0.01) return;
    const moved = new MouseEvent(e.type, {
      bubbles: e.bubbles, cancelable: e.cancelable, composed: e.composed, view: e.view, detail: e.detail,
      screenX: e.screenX + (x - e.clientX), screenY: e.screenY, clientX: x, clientY: e.clientY,
      ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey,
      button: e.button, buttons: e.buttons, relatedTarget: e.relatedTarget,
    });
    e.stopImmediatePropagation();
    if (!target.dispatchEvent(moved)) e.preventDefault();
  }

  // Row y's drawn characters as knots for prose-mouse.js (measured once per drawing of the
  // row): each prose run's characters by a Range over the layer's text, each monospace cell
  // by its span.
  _knots(y, sr) {
    const rec = this._rows[y];
    if (rec.knots) return rec.knots;
    const boxes = [];
    const { cw } = this._geo;
    for (const node of rec.el.children) {
      const m = node._wt;
      if (m) {
        for (let col = m.start; col < m.end; col++) {
          const e = m.map[col - m.start];
          if (!e) continue;
          const rg = document.createRange();
          rg.setStart(e.node, e.off);
          rg.setEnd(e.node, e.off + e.len);
          const r = rg.getBoundingClientRect();
          let to = col + 1; while (to < m.end && !m.map[to - m.start]) to++;
          boxes.push({ left: r.left - sr.left, right: r.right - sr.left, from: col, to });
        }
      } else if (node.classList?.contains('wt-prose-cell')) {
        const col = Number(node.dataset.col);
        const to = rec.cells[col + 1] === '' ? col + 2 : col + 1;
        boxes.push({ left: col * cw, right: to * cw, from: col, to });
      }
    }
    rec.knots = cellKnots(boxes, { width: sr.width, cw, cols: rec.cells.length });
    return rec.knots;
  }

  _offReason() {
    if (this._mode?.get?.() !== 'smart') return 'off';
    if (this._webgl()) return 'webgl';
    return '';
  }

  _active() { return !this._offReason(); }

  // Remove every drawn row and give xterm its glyphs back.
  _clear(reason) {
    this._dbg?.remove();
    this._dbg = null;
    this._root?.remove();
    this._root = null;
    this._rows = [];
    const rowEls = this._rowEls();
    for (const y of this._hidden) rowEls?.[y]?.classList.remove(HIDE);
    // Rows xterm re-made since: sweep any class left on them.
    this._term.element?.querySelectorAll?.(`.${HIDE}`).forEach((el) => el.classList.remove(HIDE));
    this._hidden.clear();
    this.state = { on: false, reason };
  }

  _rowEls() { return this._term.element?.querySelector('.xterm-rows')?.children || null; }

  _ensureRoot(screen) {
    if (this._root && this._root.parentNode === screen) return this._root;
    this._root?.remove();
    const root = document.createElement('div');
    root.className = 'wt-prose';
    root.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:5;overflow:hidden;'
      + `font-family:${PROSE_FONT};font-variant-numeric:tabular-nums;font-kerning:normal;white-space:pre;`;
    screen.appendChild(root);
    this._root = root;
    this._rows = [];
    return root;
  }

  // A counter that changes with the theme: part of every row's key, so a theme change
  // re-reads every row's colours from xterm's spans.
  _themeGen() {
    const theme = this._term.options.theme || {};
    if (theme !== this._theme) { this._theme = theme; this._gen = (this._gen || 0) + 1; }
    return `${this._gen}/${this._term.options.minimumContrastRatio}`;
  }

  // Per cell, the element xterm drew it in (its row's spans, walked by each cell's text), and
  // that element's colour as xterm finally chose it. Read before nothing else: the hiding
  // rule leaves `color` alone. A row xterm has not drawn as expected gives the row's colour.
  _xtermColours(rowEl, cells) {
    const out = new Array(cells.length).fill(null);
    if (!rowEl) return out;
    const nodes = [...rowEl.childNodes];
    const cache = new Map();
    const colourOf = (n) => {
      const el = n.nodeType === 1 ? n : n.parentElement || rowEl;
      let c = cache.get(el);
      if (c === undefined) { c = getComputedStyle(el).color; cache.set(el, c); }
      return c;
    };
    let ni = 0; let off = 0;
    for (let x = 0; x < cells.length; x++) {
      const need = cells[x].length;
      if (!need) { out[x] = x ? out[x - 1] : null; continue; }
      while (ni < nodes.length && off >= (nodes[ni].textContent || '').length) { ni++; off = 0; }
      if (ni >= nodes.length) break;
      out[x] = colourOf(nodes[ni]);
      off += need;
    }
    return out;
  }

  _measure(text, font) {
    const k = font + '\u0000' + text;
    let w = this._widths.get(k);
    if (w !== undefined) return w;
    if (!this._ctx) this._ctx = document.createElement('canvas').getContext('2d');
    this._ctx.font = font;
    // Tabular figures: every digit is as wide as 0 (the canvas cannot be asked for tnum).
    w = this._ctx.measureText(text.replace(/[0-9]/g, '0')).width;
    if (this._widths.size > 4000) this._widths.clear();
    this._widths.set(k, w);
    return w;
  }

  // One cell's drawing attributes: [key, style] — style resolved lazily by _css.
  _attr(c) {
    const inv = c.isInverse();
    const fgMode = inv ? (c.isBgDefault() ? 'd' : c.isBgRGB() ? 'r' : 'p') : (c.isFgDefault() ? 'd' : c.isFgRGB() ? 'r' : 'p');
    const fgVal = inv ? (c.isBgDefault() ? 0 : c.getBgColor()) : (c.isFgDefault() ? 0 : c.getFgColor());
    // The cell's background as drawn (inverse swaps), so the text can be kept readable on it.
    const bgMode = inv ? (c.isFgDefault() ? 'd' : c.isFgRGB() ? 'r' : 'p') : (c.isBgDefault() ? 'd' : c.isBgRGB() ? 'r' : 'p');
    const bgVal = inv ? (c.isFgDefault() ? 0 : c.getFgColor()) : (c.isBgDefault() ? 0 : c.getBgColor());
    return `${inv ? 1 : 0}${fgMode}${fgVal}:${bgMode}${bgVal}.${c.isBold() ? 1 : 0}${c.isItalic() ? 1 : 0}${c.isUnderline() ? 1 : 0}${c.isDim() ? 1 : 0}${c.isInvisible() ? 1 : 0}${c.isStrikethrough?.() ? 1 : 0}`;
  }

  // A cell's style flags from its key (its colour comes from xterm's span: _xtermColours).
  _css(key, color) {
    const m = /^[01][drp]\d+:[drp]\d+\.([01])([01])([01])([01])([01])([01])$/.exec(key || '');
    if (!m) return { color };
    const [, bold, italic, under, , invis, strike] = m;
    return { color, bold: bold === '1', italic: italic === '1', under: under === '1', invis: invis === '1', strike: strike === '1' };
  }

  _paint() {
    const off = this._offReason();
    if (off) {
      if (this.state.on || this._hidden.size || this._root) this._clear(off); else this.state = { on: false, reason: off };
      this._debug(null);
      return;
    }
    const term = this._term;
    const screen = term.element?.querySelector('.xterm-screen');
    const rowEls = this._rowEls();
    if (!screen || !rowEls || !term.cols || !term.rows) return;
    const dims = term._core?._renderService?.dimensions?.css?.cell;
    const cw = dims?.width || screen.offsetWidth / term.cols;
    const ch = dims?.height || screen.offsetHeight / term.rows;
    if (!cw || !ch) return;
    const { regions = null, info = {} } = this._plan() || {};
    if (regions && regions.every((g) => g.gate?.mono)) {
      this._clear(regions[0].gate.reason);
      this.state = { on: true, reason: regions[0].gate.reason, mono: true };
      this._lastPlan = { info, regions, rows: [] };
      this._debug(screen, ch);
      return;
    }
    const root = this._ensureRoot(screen);
    const gen = this._themeGen();
    const o = term.options;
    const size = o.fontSize;
    this._geo = { cw, ch };
    const geo = `@${cw.toFixed(3)}x${ch.toFixed(3)}/${size}/${o.fontFamily}/${o.fontWeight}/${gen}`;

    // Read the screen.
    const buf = term.buffer.active;
    const cells = []; const attrs = []; const wide = [];
    for (let y = 0; y < term.rows; y++) {
      const line = buf.getLine(buf.viewportY + y);
      const rc = []; const ra = []; let w = false;
      for (let x = 0; x < term.cols; x++) {
        const c = line ? (this._cell = line.getCell(x, this._cell)) : null;
        if (!c) { rc.push(' '); ra.push(''); continue; }
        const cw2 = c.getWidth();
        if (cw2 === 2) w = true;
        if (cw2 === 0) { rc.push(''); ra.push(''); continue; }
        rc.push(c.getChars() || ' ');
        ra.push(this._attr(c));
      }
      cells.push(rc); attrs.push(ra); wide.push(w);
    }
    // Rows inside an active selection stay monospace (phase 1).
    let selection = null;
    const sel = term.hasSelection?.() ? term.getSelectionPosition?.() : null;
    if (sel) {
      selection = [Math.min(sel.start.y, sel.end.y) - buf.viewportY - 1, Math.max(sel.start.y, sel.end.y) - buf.viewportY + 1];
    }
    const cursorHidden = !!term._core?.coreService?.isCursorHidden;
    const cursor = cursorHidden ? null : { x: buf.cursorX, y: buf.cursorY + buf.baseY - buf.viewportY };
    const plan = screenPlan(cells, { regions, cursor, selection });
    this._lastPlan = { info, regions, rows: plan.map((p) => ({ runs: p.runs.map((r) => ({ start: r.start, end: r.end, kind: r.kind, pin: r.pin || '', mono: r.kind === 'text' ? (r.mono || '') : r.kind })), why: p.why })) };

    for (let y = term.rows; y < this._rows.length; y++) this._rows[y]?.el.remove();
    this._rows.length = Math.min(this._rows.length, term.rows);
    let proseRows = 0;
    for (let y = 0; y < term.rows; y++) {
      const runs = plan[y].runs;
      const prose = runs.some((r) => r.kind === 'text' && !r.mono);
      const rowEl = rowEls[y];
      if (!prose) {
        if (this._hidden.has(y)) { rowEl?.classList.remove(HIDE); this._hidden.delete(y); }
        if (this._rows[y]) { this._rows[y].el.remove(); this._rows[y] = undefined; }
        continue;
      }
      proseRows++;
      const cx = cursor && cursor.y === y ? cursor.x : -1;
      const key = cells[y].join('') + '\u0001' + attrs[y].join('|') + '\u0001' + cx + '\u0001' + runs.map((r) => `${r.start}-${r.end}${r.kind}${r.pin || ''}${r.mono || ''}`).join(',') + geo;
      if (rowEl && !rowEl.classList.contains(HIDE)) rowEl.classList.add(HIDE);
      this._hidden.add(y);
      const rec = this._rows[y];
      if (rec?.key === key) continue;
      const el = rec?.el || document.createElement('div');
      el.className = 'wt-prose-row';
      el.dataset.row = String(y);
      el.style.cssText = `position:absolute;left:0;right:0;top:${y * ch}px;height:${ch}px;line-height:${ch}px;font-size:${size}px;`;
      el.replaceChildren(...this._drawRow(cells[y], attrs[y], runs, cx, cw, this._xtermColours(rowEl, cells[y])));
      if (!rec) root.appendChild(el);
      this._rows[y] = { key, el, cells: cells[y] };
    }
    this.state = { on: true, reason: '', mono: false, proseRows };
    this._debug(screen, ch);
  }

  // The drawn box of the character in column `col` of screen row `y`, relative to the screen:
  // { left, width } from the text the layer drew (a Range over it, so anchoring and flow are
  // in it), or null when that cell is not in a prose run.
  cellBox(y, col, screenRect = null) {
    const rec = this._rows[y];
    if (!rec) return null;
    for (const run of rec.el.children) {
      const m = run._wt;
      if (!m || col < m.start || col >= m.end) continue;
      let e = m.map[col - m.start];
      for (let c = col; !e && c > m.start; c--) e = m.map[c - 1 - m.start];
      if (!e) return null;
      const rg = document.createRange();
      rg.setStart(e.node, e.off);
      rg.setEnd(e.node, e.off + e.len);
      const r = rg.getBoundingClientRect();
      const sr = screenRect || this._term.element.querySelector('.xterm-screen').getBoundingClientRect();
      return { left: r.left - sr.left, width: r.width, run };
    }
    return null;
  }

  // What the debug readout shows (and a driver reads): the pane's program and flags, and
  // per row why it is drawn as it is.
  debugInfo() { return { state: this.state, ...(this._lastPlan || {}) }; }

  // The debug readout (prose-mode debug: ?prose=debug or ⌃⌥⇧T): a panel at the top right
  // with the gate's inputs, and a label at the right end of every row.
  _debug(screen, ch) {
    const on = !!this._mode?.debug?.() && screen;
    if (!on) { this._dbg?.remove(); this._dbg = null; return; }
    if (!this._dbg || this._dbg.parentNode !== screen) {
      this._dbg?.remove();
      this._dbg = document.createElement('div');
      this._dbg.className = 'wt-prose-debug';
      this._dbg.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:7;overflow:hidden;font:11px/1.25 ui-monospace,monospace;';
      screen.appendChild(this._dbg);
    }
    const p = this._lastPlan || {};
    const i = p.info || {};
    const yes = (v) => (v ? 'yes' : 'no');
    const head = [
      `Text: ${this._mode.get()}${this.state.reason ? ` — ${this.state.reason}` : ''}`,
      `program: ${i.app || '—'} (app key${i.appSource ? ` via ${i.appSource}` : ''}) · command: ${i.command || '—'} → ${i.prose ? 'prose program' : 'not a prose program'}`,
      `screen gate (alternate screen / mouse): ${i.gate ? 'on' : 'off — only copy mode makes it monospace'} (?prose-gate=1/0)`,
      `pane ${i.pane || '—'}: alternate screen ${yes(i.alt)} · mouse ${yes(i.mouse)} · copy mode ${yes(i.copy)} · panes ${i.panes ?? '—'}${i.layout ? '' : ' · no tmux layout yet'}`,
    ];
    const box = document.createElement('div');
    box.style.cssText = 'position:absolute;top:0;right:0;max-width:70%;background:rgba(20,20,40,.88);color:#ffd27a;padding:3px 6px;white-space:pre-wrap;border-bottom-left-radius:4px;';
    box.textContent = head.join('\n');
    const labels = (p.rows || []).map((r, y) => {
      const t = r.runs.some((x) => x.kind === 'text' && !x.mono)
        ? `prose ${r.runs.filter((x) => x.kind === 'text' && !x.mono).length}${r.why.length ? ' · ' + r.why.join(', ') : ''}`
        : (r.why.join(', ') || 'blank');
      const d = document.createElement('div');
      d.style.cssText = `position:absolute;right:0;top:${y * ch}px;height:${ch}px;line-height:${ch}px;padding:0 4px;`
        + `background:rgba(0,0,0,.6);color:${t.startsWith('prose') ? '#8fe08f' : '#ff9a9a'};`;
      d.textContent = `${y} ${t}`;
      return d;
    });
    this._dbg.replaceChildren(...labels, box);
  }

  // A prose row's elements (prose-classify.js rule 2): one span per CHAIN — a pinned text run
  // and the runs flowing after it — and one per cell for pinned monospace runs (drawing, art)
  // and anything that does not fit. A chain starts on its run's cell (left), ends on its last
  // cell (right), or, when it starts with a flowing run (after a monospace run or a right-
  // anchored one, which end exactly on their cells), follows that run by its gap in friendly
  // spaces. Inside a chain, gaps are friendly spaces and drawing / art characters are drawn in
  // the terminal's font.
  _drawRow(cells, attrs, runs, cx, cw, colours) {
    const o = this._term.options;
    const out = [];
    const proseCell = new Uint8Array(cells.length);
    const monoCell = new Uint8Array(cells.length);
    const fontOf = (css, family) => `${css.italic ? 'italic ' : ''}${css.bold ? boldWeight(o.fontWeightBold) : (o.fontWeight || 'normal')} ${o.fontSize}px ${family}`;
    const space = this._measure(' ', `${o.fontWeight || 'normal'} ${o.fontSize}px ${PROSE_FONT}`);
    const chains = [];
    let cur = null; let prevEnd = -1;
    for (const r of runs) {
      const mono = r.kind === 'draw' || !!r.mono;
      if (mono) for (let x = r.start; x < r.end; x++) monoCell[x] = 1;
      if (r.pin) {
        cur = null;
        if (!mono) {
          const c = { start: r.start, end: r.end, anchor: r.pin, x: r.start * cw };
          chains.push(c);
          if (r.pin === 'left') cur = c;
        }
      } else if (cur) {
        cur.end = r.end;
      } else {
        cur = { start: r.start, end: r.end, anchor: 'flow', x: Math.max(0, prevEnd) * cw + (r.start - Math.max(0, prevEnd)) * space };
        chains.push(cur);
      }
      prevEnd = r.end;
    }
    // A chain is cut where the cell background changes (a highlighted word, an inverse run):
    // xterm draws backgrounds on cells, so text on a background starts on its first cell.
    // (The inverse flag is part of it: an inverse cell on default colours keys 'd' too.)
    const bgKey = (a) => (a ? a[0] + a.slice(a.indexOf(':') + 1, a.indexOf('.')) : '');
    const pieces = [];
    for (const r of chains) {
      let from = r.start; let first = true;
      for (let x = r.start + 1; x < r.end; x++) {
        if (bgKey(attrs[x]) !== bgKey(attrs[x - 1])) {
          let e = x; while (e > from && cells[e - 1] === ' ') e--;
          if (e > from) pieces.push({ start: from, end: e, anchor: first ? (r.anchor === 'right' ? 'left' : r.anchor) : 'left', x: first ? r.x : from * cw });
          first = false;
          from = x;
        }
      }
      pieces.push({ start: from, end: r.end, anchor: first ? r.anchor : (r.anchor === 'right' ? 'right' : 'left'), x: first ? r.x : from * cw });
    }
    for (const r of pieces) {
      // Monospace characters in a chain (drawing, art) are drawn in the terminal's font.
      const segs = [];
      for (let x = r.start; x < r.end; x++) {
        const a = attrs[x];
        const c = colours[x];
        const t = cells[x];
        const d = t !== ' ' && (monoCell[x] === 1 || isDrawing(t));
        const last = segs[segs.length - 1];
        if (last && last.a === a && last.c === c && last.d === d) { last.t += t; last.cs.push(t); } else segs.push({ a, c, t, d, cs: [t] });
      }
      const styled = segs.map((sg) => ({ ...sg, css: this._css(sg.a, sg.c) }));
      let w = 0;
      for (const sg of styled) w += this._measure(sg.t, fontOf(sg.css, sg.d ? o.fontFamily : PROSE_FONT));
      // Too wide for its cells (from where it is drawn to its last cell): monospace instead.
      const room = r.anchor === 'flow' ? r.end * cw - r.x : (r.end - r.start) * cw;
      if (fitRun(w, room / cw, cw).mode !== 'prose') continue;
      for (let x = r.start; x < r.end; x++) proseCell[x] = 1;
      const run = document.createElement('span');
      run.className = 'wt-prose-run';
      run.dataset.col = String(r.start);
      run.dataset.cells = String(r.end - r.start);
      run.dataset.anchor = r.anchor;
      if (r.anchor === 'right') {
        // Its right edge on the right edge of its last cell: placed there, moved back by its
        // own drawn width.
        run.dataset.end = String(r.end);
        run.style.cssText = `position:absolute;top:0;left:${r.end * cw}px;transform:translateX(-100%);`;
      } else {
        // Left: on its cell. Flow: after the monospace or right-anchored run before it.
        run.dataset.x = String(r.x);
        run.style.cssText = `position:absolute;top:0;left:${r.x}px;`;
      }
      // Per cell, where its character is in the run's text nodes (cellBox measures it there).
      const map = [];
      for (const sg of styled) {
        const sp = this._seg(sg.t, sg.css, sg.d ? o.fontFamily : null);
        run.appendChild(sp);
        let off = 0;
        for (const c of sg.cs) {
          map.push(c ? { node: sp.firstChild, off, len: c.length } : null);
          off += c.length;
        }
      }
      run._wt = { start: r.start, end: r.end, map, scale: 1 };
      out.push(run);
    }
    // Everything else, monospace, one cell at a time at its column.
    for (let x = 0; x < cells.length; x++) {
      if (proseCell[x] || x === cx || cells[x] === ' ' || cells[x] === '') continue;
      const css = this._css(attrs[x], colours[x]);
      const sp = this._seg(cells[x], css, o.fontFamily);
      sp.className = 'wt-prose-cell';
      sp.dataset.col = String(x);
      sp.style.position = 'absolute';
      sp.style.top = '0';
      sp.style.left = `${x * cw}px`;
      out.push(sp);
    }
    return out;
  }

  _seg(text, css, family) {
    const o = this._term.options;
    const s = document.createElement('span');
    s.textContent = css.invis ? text.replace(/\S/g, ' ') : text;
    // Bold in the system font is at least 600: a terminal's bold weight (often 500 with a
    // light look) is lost on system faces that have only regular and bold.
    const bold = family ? (o.fontWeightBold || 'bold') : boldWeight(o.fontWeightBold);
    let st = `${css.color ? `color:${css.color};` : ''}font-weight:${css.bold ? bold : (o.fontWeight || 'normal')};`;
    if (family) st += `font-family:${family};`;
    if (css.italic) st += 'font-style:italic;';
    const deco = [css.under ? 'underline' : '', css.strike ? 'line-through' : ''].filter(Boolean).join(' ');
    if (deco) st += `text-decoration:${deco};`;
    s.style.cssText = st;
    return s;
  }
}
