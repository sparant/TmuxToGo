// ProseLayer (item 278) — draws a terminal's prose rows in the system UI font, over
// xterm's own rows, keeping every run of text starting on the column monospace put it.
//
// xterm keeps the cell grid and everything that works on cells: backgrounds, the cursor,
// selection, links, mouse, copy (always the terminal's own text). For a row classed as
// prose (prose-classify.js), xterm's glyphs are made transparent — the DOM renderer draws
// each row as its own element, so this is one class on that element — and this layer
// draws the row's characters, with their colours, bold, italic, underline, dim and
// inverse read from xterm's buffer. Monospace rows are left to xterm untouched.
//
// Inside a prose row: each anchored run is placed at its column × the cell width; a run
// too wide for its cells is squeezed (≤12%) or drawn in the terminal's font one cell at a
// time; the run holding the cursor is drawn per cell too (the cursor's own cell is left
// to xterm, so the cursor block shows its character as always).
//
// Phase 1 rules (the plan's phases): the whole screen is monospace in copy mode, for a
// full-screen or mouse-taking program that is not a prose program, and with split tmux
// panes; rows inside an active selection are monospace (word-snapping selection is
// phase 2). Only with xterm's DOM renderer: the WebGL renderer has no row elements.
//
// Redraws: synchronously in xterm's onRender (xterm batches its own renders into one per
// frame, so the layer and xterm's transparent rows change in the same frame), and once
// per animation frame for anything else (the switch, a selection, a layout push). The
// whole screen is re-read and re-classified (a block's class depends on its neighbours),
// but a row's DOM is rebuilt only when what it shows changed.
import { classifyRows, splitRuns, fitRun, cursorRun, screenGate } from './prose-classify.js';

export const PROSE_FONT = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const HIDE = 'wt-prose-hide';
const STYLE_ID = 'wt-prose-style';

// xterm's default 16 colours, for when its theme service is not reachable.
const ANSI16 = ['#2e3436', '#cc0000', '#4e9a06', '#c4a000', '#3465a4', '#75507b', '#06989a', '#d3d7cf',
  '#555753', '#ef2929', '#8ae234', '#fce94f', '#729fcf', '#ad7fa8', '#34e2e2', '#eeeeec'];
const ANSI_KEYS = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'];
const hex2 = (n) => n.toString(16).padStart(2, '0');
function palette256(theme) {
  const p = ANSI_KEYS.map((k, i) => theme?.[k] || ANSI16[i]);
  const v = [0, 95, 135, 175, 215, 255];
  for (let i = 0; i < 216; i++) p.push(`#${hex2(v[Math.floor(i / 36)])}${hex2(v[Math.floor(i / 6) % 6])}${hex2(v[i % 6])}`);
  for (let i = 0; i < 24; i++) { const g = 8 + i * 10; p.push(`#${hex2(g)}${hex2(g)}${hex2(g)}`); }
  (theme?.extendedAnsi || []).forEach((c, i) => { if (c) p[16 + i] = c; });
  return p;
}

const boldWeight = (w) => { const n = Number(w); return Number.isFinite(n) && n >= 600 ? n : 600; };

function ensureStyle() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  // The cursor's cell keeps its glyph (xterm draws it in the cursor's colours).
  s.textContent = `.xterm-rows > div.${HIDE}, .xterm-rows > div.${HIDE} span:not(.xterm-cursor) {`
    + ' color: transparent !important; text-decoration-color: transparent !important; }';
  document.head.appendChild(s);
}

export class ProseLayer {
  // opts.mode: a prose-mode.js object (get/subscribe); opts.gate() → the screen-wide gate
  // inputs ({ copyMode, altScreen, mouse, multiPane, app, command }); opts.webgl() → true
  // while the WebGL renderer is (or is about to be) in use.
  constructor(terminal, { mode, gate = () => ({}), webgl = () => false } = {}) {
    this._term = terminal;
    this._mode = mode;
    this._gate = gate;
    this._webgl = webgl;
    this._rows = [];       // per screen row: { key, el } or undefined
    this._hidden = new Set();
    this._raf = 0;
    this._root = null;
    this._cell = undefined;
    this._ctx = null;
    this._widths = new Map();
    this._theme = null;
    this._pal = null;
    this.state = { on: false, reason: 'off' };
    ensureStyle();
    this._subs = [
      terminal.onRender(() => this._paint()),
      terminal.onResize(() => this.refresh()),
      terminal.onSelectionChange(() => this.refresh()),
    ];
    this._unsubMode = mode?.subscribe?.(() => this.apply()) || null;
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
    this._clear('disposed');
  }

  _offReason() {
    if (this._mode?.get?.() !== 'smart') return 'off';
    if (this._webgl()) return 'webgl';
    return '';
  }

  _active() { return !this._offReason(); }

  // Remove every drawn row and give xterm its glyphs back.
  _clear(reason) {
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

  _colors() {
    const theme = this._term.options.theme || {};
    if (theme !== this._theme) {
      this._theme = theme;
      const ts = this._term._core?._themeService?.colors;
      const ansi = ts?.ansi?.length ? ts.ansi.map((c) => c.css) : null;
      this._pal = {
        ansi: ansi || palette256(theme),
        fg: ts?.foreground?.css || theme.foreground || '#ffffff',
        bg: ts?.background?.css || theme.background || '#000000',
        gen: (this._pal?.gen || 0) + 1,
      };
    }
    return this._pal;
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
    return `${inv ? 1 : 0}${fgMode}${fgVal}.${c.isBold() ? 1 : 0}${c.isItalic() ? 1 : 0}${c.isUnderline() ? 1 : 0}${c.isDim() ? 1 : 0}${c.isInvisible() ? 1 : 0}${c.isStrikethrough?.() ? 1 : 0}`;
  }

  _css(key, pal) {
    const m = /^([01])([drp])(\d+)\.([01])([01])([01])([01])([01])([01])$/.exec(key);
    if (!m) return { color: pal.fg };
    const [, inv, mode, val, bold, italic, under, dim, invis, strike] = m;
    let n = Number(val);
    let color;
    if (mode === 'd') color = inv === '1' ? pal.bg : pal.fg;
    else if (mode === 'r') color = `#${n.toString(16).padStart(6, '0')}`;
    else {
      if (bold === '1' && n < 8 && inv !== '1' && this._term.options.drawBoldTextInBrightColors !== false) n += 8;
      color = pal.ansi[n] || pal.fg;
    }
    return { color, bold: bold === '1', italic: italic === '1', under: under === '1', dim: dim === '1', invis: invis === '1', strike: strike === '1' };
  }

  _paint() {
    const off = this._offReason();
    if (off) { if (this.state.on || this._hidden.size || this._root) this._clear(off); else this.state = { on: false, reason: off }; return; }
    const term = this._term;
    const g = screenGate(this._gate() || {});
    if (g.mono) { this._clear(g.reason); this.state = { on: true, reason: g.reason, mono: true }; return; }
    const screen = term.element?.querySelector('.xterm-screen');
    const rowEls = this._rowEls();
    if (!screen || !rowEls || !term.cols || !term.rows) return;
    const dims = term._core?._renderService?.dimensions?.css?.cell;
    const cw = dims?.width || screen.offsetWidth / term.cols;
    const ch = dims?.height || screen.offsetHeight / term.rows;
    if (!cw || !ch) return;
    const root = this._ensureRoot(screen);
    const pal = this._colors();
    const o = term.options;
    const size = o.fontSize;
    const geo = `@${cw.toFixed(3)}x${ch.toFixed(3)}/${size}/${o.fontFamily}/${o.fontWeight}/${pal.gen}`;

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
    const { kinds } = classifyRows(cells, { wide });

    // Rows inside an active selection stay monospace (phase 1).
    let selFrom = -1; let selTo = -2;
    const sel = term.hasSelection?.() ? term.getSelectionPosition?.() : null;
    if (sel) {
      selFrom = Math.min(sel.start.y, sel.end.y) - buf.viewportY - 1;
      selTo = Math.max(sel.start.y, sel.end.y) - buf.viewportY + 1;
    }
    const cursorHidden = !!term._core?.coreService?.isCursorHidden;
    const curY = cursorHidden ? -1 : buf.cursorY + buf.baseY - buf.viewportY;

    for (let y = term.rows; y < this._rows.length; y++) this._rows[y]?.el.remove();
    this._rows.length = Math.min(this._rows.length, term.rows);
    let proseRows = 0;
    for (let y = 0; y < term.rows; y++) {
      const prose = kinds[y] === 'prose' && !(y >= selFrom && y <= selTo);
      const rowEl = rowEls[y];
      if (!prose) {
        if (this._hidden.has(y)) { rowEl?.classList.remove(HIDE); this._hidden.delete(y); }
        if (this._rows[y]) { this._rows[y].el.remove(); this._rows[y] = undefined; }
        continue;
      }
      proseRows++;
      const cx = y === curY ? buf.cursorX : -1;
      const key = cells[y].join('') + '\u0001' + attrs[y].join('|') + '\u0001' + cx + geo;
      if (rowEl && !rowEl.classList.contains(HIDE)) rowEl.classList.add(HIDE);
      this._hidden.add(y);
      const rec = this._rows[y];
      if (rec?.key === key) continue;
      const el = rec?.el || document.createElement('div');
      el.className = 'wt-prose-row';
      el.dataset.row = String(y);
      el.style.cssText = `position:absolute;left:0;right:0;top:${y * ch}px;height:${ch}px;line-height:${ch}px;font-size:${size}px;`;
      el.replaceChildren(...this._drawRow(cells[y], attrs[y], cx, cw, pal));
      if (!rec) root.appendChild(el);
      this._rows[y] = { key, el };
    }
    this.state = { on: true, reason: '', mono: false, proseRows };
  }

  // A prose row's elements: one per anchored run (prose), or one per cell (monospace runs).
  _drawRow(cells, attrs, cx, cw, pal) {
    const o = this._term.options;
    const out = [];
    const runs = splitRuns(cells);
    const ci = cursorRun(runs, cx);
    runs.forEach((r, i) => {
      // Style segments of the run.
      const segs = [];
      for (let x = r.start; x < r.end; x++) {
        const a = attrs[x];
        const last = segs[segs.length - 1];
        if (last && last.a === a) last.t += cells[x];
        else segs.push({ a, t: cells[x] });
      }
      const styled = segs.map((s) => ({ ...s, css: this._css(s.a, pal) }));
      const fontOf = (css, family) => `${css.italic ? 'italic ' : ''}${css.bold ? boldWeight(o.fontWeightBold) : (o.fontWeight || 'normal')} ${o.fontSize}px ${family}`;
      let fit = { mode: 'mono' };
      if (i !== ci) {
        let w = 0;
        for (const s of styled) w += this._measure(s.t, fontOf(s.css, PROSE_FONT));
        fit = fitRun(w, r.end - r.start, cw);
      }
      if (fit.mode === 'prose') {
        const run = document.createElement('span');
        run.className = 'wt-prose-run';
        run.dataset.col = String(r.start);
        run.dataset.cells = String(r.end - r.start);
        run.style.cssText = `position:absolute;top:0;left:${r.start * cw}px;`
          + (fit.scale < 1 ? `transform:scaleX(${fit.scale.toFixed(4)});transform-origin:0 0;` : '');
        for (const s of styled) run.appendChild(this._seg(s.t, s.css, null));
        out.push(run);
        return;
      }
      // Monospace: one span per cell, in the terminal's own font, at its cell.
      for (let x = r.start; x < r.end; x++) {
        if (x === cx || cells[x] === ' ') continue;
        const css = this._css(attrs[x], pal);
        const sp = this._seg(cells[x], css, o.fontFamily);
        sp.className = 'wt-prose-cell';
        sp.dataset.col = String(x);
        sp.style.position = 'absolute';
        sp.style.top = '0';
        sp.style.left = `${x * cw}px`;
        out.push(sp);
      }
    });
    return out;
  }

  _seg(text, css, family) {
    const o = this._term.options;
    const s = document.createElement('span');
    s.textContent = css.invis ? text.replace(/\S/g, ' ') : text;
    // Bold in the system font is at least 600: a terminal's bold weight (often 500 with a
    // light look) is lost on system faces that have only regular and bold.
    const bold = family ? (o.fontWeightBold || 'bold') : boldWeight(o.fontWeightBold);
    let st = `color:${css.color};font-weight:${css.bold ? bold : (o.fontWeight || 'normal')};`;
    if (family) st += `font-family:${family};`;
    if (css.italic) st += 'font-style:italic;';
    if (css.dim) st += 'opacity:0.5;';
    const deco = [css.under ? 'underline' : '', css.strike ? 'line-through' : ''].filter(Boolean).join(' ');
    if (deco) st += `text-decoration:${deco};`;
    s.style.cssText = st;
    return s;
  }
}
