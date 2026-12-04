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
// Phase 1 rules (the plan's phases): the screen is monospace in copy mode and for a
// full-screen or mouse-taking program that is not a prose program — judged per tmux pane
// from the server's pane flags, never from xterm's own modes (those are tmux's client's);
// split tmux panes are classified apart. Drawing glyphs (box, blocks, braille, Nerd Font
// icons) are always drawn monospace at their cells. Rows inside an active selection are
// monospace (word-snapping selection is phase 2). Only with xterm's DOM renderer: the
// WebGL renderer has no row elements. Text keeps xterm's minimum contrast against its cell
// (prose-color.js). The debug readout (?prose=debug, ⌃⌥⇧T) shows why each row is drawn
// as it is.
//
// Redraws: synchronously in xterm's onRender (xterm batches its own renders into one per
// frame, so the layer and xterm's transparent rows change in the same frame), and once
// per animation frame for anything else (the switch, a selection, a layout push). The
// whole screen is re-read and re-classified (a block's class depends on its neighbours),
// but a row's DOM is rebuilt only when what it shows changed.
import { screenPlan, fitRun, isDrawing } from './prose-classify.js';
import { ensureContrast } from './prose-color.js';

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
    // The cell's background as drawn (inverse swaps), so the text can be kept readable on it.
    const bgMode = inv ? (c.isFgDefault() ? 'd' : c.isFgRGB() ? 'r' : 'p') : (c.isBgDefault() ? 'd' : c.isBgRGB() ? 'r' : 'p');
    const bgVal = inv ? (c.isFgDefault() ? 0 : c.getFgColor()) : (c.isBgDefault() ? 0 : c.getBgColor());
    return `${inv ? 1 : 0}${fgMode}${fgVal}:${bgMode}${bgVal}.${c.isBold() ? 1 : 0}${c.isItalic() ? 1 : 0}${c.isUnderline() ? 1 : 0}${c.isDim() ? 1 : 0}${c.isInvisible() ? 1 : 0}${c.isStrikethrough?.() ? 1 : 0}`;
  }

  _css(key, pal) {
    const m = /^([01])([drp])(\d+):([drp])(\d+)\.([01])([01])([01])([01])([01])([01])$/.exec(key);
    if (!m) return { color: pal.fg };
    const [, inv, mode, val, bmode, bval, bold, italic, under, dim, invis, strike] = m;
    let n = Number(val);
    let color;
    const minC = this._term.options.minimumContrastRatio || 1;
    // Inverse on the default colours, as xterm 6's DOM renderer does it: the default
    // foreground is first tried against the (foreground-coloured) cell; with a contrast floor
    // that pushes it (a light theme: the text comes out grey), that is the colour; without
    // one, the text is the background colour.
    if (mode === 'd' && inv === '1') {
      const adj = ensureContrast(pal.fg, pal.fg, minC);
      color = adj !== pal.fg ? adj : pal.bg;
    } else if (mode === 'd') color = pal.fg;
    else if (mode === 'r') color = `#${n.toString(16).padStart(6, '0')}`;
    else {
      if (bold === '1' && n < 8 && inv !== '1' && this._term.options.drawBoldTextInBrightColors !== false) n += 8;
      color = pal.ansi[n] || pal.fg;
    }
    const b = Number(bval);
    const bg = bmode === 'd' ? (inv === '1' ? pal.fg : pal.bg)
      : bmode === 'r' ? `#${b.toString(16).padStart(6, '0')}` : (pal.ansi[b] || pal.bg);
    // xterm pushes text to a readable contrast against its cell (minimumContrastRatio, e.g. a
    // light theme's dark default text on a black cell): the same here, or such text vanishes.
    color = ensureContrast(color, bg, minC);
    return { color, bold: bold === '1', italic: italic === '1', under: under === '1', dim: dim === '1', invis: invis === '1', strike: strike === '1' };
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
    // Rows inside an active selection stay monospace (phase 1).
    let selection = null;
    const sel = term.hasSelection?.() ? term.getSelectionPosition?.() : null;
    if (sel) {
      selection = [Math.min(sel.start.y, sel.end.y) - buf.viewportY - 1, Math.max(sel.start.y, sel.end.y) - buf.viewportY + 1];
    }
    const cursorHidden = !!term._core?.coreService?.isCursorHidden;
    const cursor = cursorHidden ? null : { x: buf.cursorX, y: buf.cursorY + buf.baseY - buf.viewportY };
    const plan = screenPlan(cells, { wide, regions, cursor, selection });
    this._lastPlan = { info, regions, rows: plan.map((p) => ({ runs: p.runs.map((r) => ({ start: r.start, end: r.end, mono: r.mono || '' })), why: p.why })) };

    for (let y = term.rows; y < this._rows.length; y++) this._rows[y]?.el.remove();
    this._rows.length = Math.min(this._rows.length, term.rows);
    let proseRows = 0;
    for (let y = 0; y < term.rows; y++) {
      const runs = plan[y].runs;
      const prose = runs.some((r) => !r.mono);
      const rowEl = rowEls[y];
      if (!prose) {
        if (this._hidden.has(y)) { rowEl?.classList.remove(HIDE); this._hidden.delete(y); }
        if (this._rows[y]) { this._rows[y].el.remove(); this._rows[y] = undefined; }
        continue;
      }
      proseRows++;
      const cx = cursor && cursor.y === y ? cursor.x : -1;
      const key = cells[y].join('') + '\u0001' + attrs[y].join('|') + '\u0001' + cx + '\u0001' + runs.map((r) => `${r.start}-${r.end}${r.mono || ''}`).join(',') + geo;
      if (rowEl && !rowEl.classList.contains(HIDE)) rowEl.classList.add(HIDE);
      this._hidden.add(y);
      const rec = this._rows[y];
      if (rec?.key === key) continue;
      const el = rec?.el || document.createElement('div');
      el.className = 'wt-prose-row';
      el.dataset.row = String(y);
      el.style.cssText = `position:absolute;left:0;right:0;top:${y * ch}px;height:${ch}px;line-height:${ch}px;font-size:${size}px;`;
      el.replaceChildren(...this._drawRow(cells[y], attrs[y], runs, cx, cw, pal));
      if (!rec) root.appendChild(el);
      this._rows[y] = { key, el };
    }
    this.state = { on: true, reason: '', mono: false, proseRows };
    this._debug(screen, ch);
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
      `pane ${i.pane || '—'}: alternate screen ${yes(i.alt)} · mouse ${yes(i.mouse)} · copy mode ${yes(i.copy)} · panes ${i.panes ?? '—'}${i.layout ? '' : ' · no tmux layout yet'}`,
    ];
    const box = document.createElement('div');
    box.style.cssText = 'position:absolute;top:0;right:0;max-width:70%;background:rgba(20,20,40,.88);color:#ffd27a;padding:3px 6px;white-space:pre-wrap;border-bottom-left-radius:4px;';
    box.textContent = head.join('\n');
    const labels = (p.rows || []).map((r, y) => {
      const t = r.runs.some((x) => !x.mono)
        ? `prose ${r.runs.filter((x) => !x.mono).length}${r.why.length ? ' · ' + r.why.join(', ') : ''}`
        : (r.why.join(', ') || 'blank');
      const d = document.createElement('div');
      d.style.cssText = `position:absolute;right:0;top:${y * ch}px;height:${ch}px;line-height:${ch}px;padding:0 4px;`
        + `background:rgba(0,0,0,.6);color:${t.startsWith('prose') ? '#8fe08f' : '#ff9a9a'};`;
      d.textContent = `${y} ${t}`;
      return d;
    });
    this._dbg.replaceChildren(...labels, box);
  }

  // A prose row's elements: one per prose run that fits, and one per cell for everything
  // else on the row (drawing glyphs, monospace runs, the cursor run, other panes).
  _drawRow(cells, attrs, runs, cx, cw, pal) {
    const o = this._term.options;
    const out = [];
    const proseCell = new Uint8Array(cells.length);
    const fontOf = (css, family) => `${css.italic ? 'italic ' : ''}${css.bold ? boldWeight(o.fontWeightBold) : (o.fontWeight || 'normal')} ${o.fontSize}px ${family}`;
    // A run is cut where the cell background changes (a highlighted word, an inverse run):
    // xterm draws backgrounds on cells, so text on a background starts on its first cell.
    // (The inverse flag is part of it: an inverse cell on default colours keys 'd' too.)
    const bgKey = (a) => (a ? a[0] + a.slice(a.indexOf(':') + 1, a.indexOf('.')) : '');
    const pieces = [];
    for (const r of runs) {
      if (r.mono) continue;
      let from = r.start;
      for (let x = r.start + 1; x < r.end; x++) {
        if (bgKey(attrs[x]) !== bgKey(attrs[x - 1])) {
          let e = x; while (e > from && cells[e - 1] === ' ') e--;
          if (e > from) pieces.push({ start: from, end: e });
          from = x;
        }
      }
      pieces.push({ start: from, end: r.end });
    }
    for (const r of pieces) {
      const segs = [];
      for (let x = r.start; x < r.end; x++) {
        const a = attrs[x];
        const t = isDrawing(cells[x]) ? ' ' : cells[x];
        const last = segs[segs.length - 1];
        if (last && last.a === a) last.t += t;
        else segs.push({ a, t });
      }
      const styled = segs.map((sg) => ({ ...sg, css: this._css(sg.a, pal) }));
      let w = 0;
      for (const sg of styled) w += this._measure(sg.t, fontOf(sg.css, PROSE_FONT));
      const fit = fitRun(w, r.end - r.start, cw);
      if (fit.mode !== 'prose') continue;
      for (let x = r.start; x < r.end; x++) proseCell[x] = 1;
      const run = document.createElement('span');
      run.className = 'wt-prose-run';
      run.dataset.col = String(r.start);
      run.dataset.cells = String(r.end - r.start);
      run.style.cssText = `position:absolute;top:0;left:${r.start * cw}px;`
        + (fit.scale < 1 ? `transform:scaleX(${fit.scale.toFixed(4)});transform-origin:0 0;` : '');
      for (const sg of styled) run.appendChild(this._seg(sg.t, sg.css, null));
      out.push(run);
    }
    // Everything else, monospace, one cell at a time at its column.
    for (let x = 0; x < cells.length; x++) {
      if (proseCell[x] || x === cx || cells[x] === ' ' || cells[x] === '') continue;
      const css = this._css(attrs[x], pal);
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
