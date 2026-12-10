// ProseLayer (item 278) — draws a terminal's prose rows in the system UI font, over
// xterm's own rows, keeping every run of text starting on the column monospace put it.
//
// xterm keeps the cell grid and everything that works on cells: backgrounds, the cursor,
// selection, links, mouse, copy (always the terminal's own text). The mouse is translated back
// to cells: a real mouse event over a prose row is replaced by the same event at the cell of
// the character drawn under the pointer (prose-mouse.js), so selection and the program's mouse
// reports land on the letter drawn there; the terminal unit maps a finger's points itself, through
// xToCell / cellToX (terminal-unit.js _cellAtPoint). For a row classed as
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
// so xterm draws the cursor and the text being typed as always. In tmux copy mode nothing is
// typed: rows stay prose and the layer draws the copy-mode cursor at the drawn letter.
//
// The screen is monospace in tmux's rectangle selection (the runs glide to their cells first,
// and back after; instant with reduced motion), and, with the screen-wide gate on, for a
// full-screen or mouse-taking program that is not a prose program — judged per tmux pane
// from the server's pane flags, never from xterm's own modes (those are tmux's client's);
// split tmux panes are classified apart. Under prose runs the layer draws, at the drawn letters,
// the cell backgrounds, xterm's selection and a hovered link's underline (_underlay), read from
// xterm's spans, which it hides on its rows; xterm's selection is clipped to monospace rows. Only with xterm's DOM renderer: the
// WebGL renderer has no row elements. Colours are xterm's own: read from the row's spans,
// which xterm still builds (theme, bold-as-bright, dim, inverse, minimum contrast). The debug readout (?prose=debug, ⌃⌥⇧T) shows why each row is drawn
// as it is.
//
// Redraws: synchronously in xterm's onRender (xterm batches its own renders into one per
// frame, so the layer and xterm's transparent rows change in the same frame), and once
// per animation frame for anything else (the switch, a selection, a layout push). The
// whole screen is re-read and re-classified (a block's class depends on its neighbours),
// but a row's DOM is rebuilt only when what it shows changed.
import { screenPlan, fitRun, isDrawing, isWide, RECT_REASON } from './prose-classify.js';
import { cellKnots, cellXAt, drawnXAt, MOUSE_EVENTS } from './prose-mouse.js';
import { markdownRoles } from './prose-markdown.js';
import { proseDrawing } from './prose-mode.js';

export const PROSE_FONT = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const HIDE = 'ttg-prose-hide';
const STYLE_ID = 'ttg-prose-style';
const CURSOR_DRAWN = 'ttg-prose-cursor-drawn';  // on the terminal while the layer draws the copy-mode cursor
const GLIDING = 'ttg-prose-gliding';            // on the layer root while runs glide to or from their cells
export const GLIDE_MS = 150;
const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const boldWeight = (w) => { const n = Number(w); return Number.isFinite(n) && n >= 600 ? n : 600; };

function ensureStyle() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  // The glyphs are hidden with text-fill-color, and xterm's spans (their backgrounds, link
  // underlines) with opacity, not color or background: `color` and `background-color` stay
  // what xterm chose for each span (theme, bold-as-bright, dim, inverse, minimumContrastRatio),
  // and the layer reads them from there and draws them under its own letters. The cursor's
  // cell keeps its glyph (xterm draws it in the cursor's colours).
  s.textContent = `.xterm-rows > div.${HIDE}, .xterm-rows > div.${HIDE} span:not(.xterm-cursor) {`
    + ' -webkit-text-fill-color: transparent !important; text-decoration-color: transparent !important; }'
    + ` .xterm-rows > div.${HIDE} span:not(.xterm-cursor) { opacity: 0 !important; }`
    // In copy mode the layer draws the cursor at the drawn letter (_underlay); xterm's stays
    // readable (opacity) but unseen.
    + ` .${CURSOR_DRAWN} .xterm-rows > div.${HIDE} span.xterm-cursor { opacity: 0 !important; }`
    // While the glide's letters move, the runs they stand for are not shown.
    + ` .${GLIDING} .ttg-prose-run { visibility: hidden !important; }`;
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
    this._state = { on: false, reason: 'off' };
    this._painted = new Set();   // onPaint's listeners
    this._settled = new Set();   // onSettle's listeners
    ensureStyle();
    this._subs = [
      terminal.onRender(() => {
        this._inRender = true;
        try { this._paint(); } finally { queueMicrotask(() => { this._inRender = false; }); }
      }),
      terminal.onResize(() => this.refresh()),
      terminal.onSelectionChange(() => this.refresh()),
    ];
    this._unsubMode = mode?.subscribe?.(() => this.apply()) || null;
    // The mouse (prose-mouse.js): at the window, in the capture phase, so a translated event
    // replaces the real one before anything on the page (the unit's press handling, xterm's
    // selection and mouse reports, its links) sees either.
    this._onMouse = (e) => this._translate(e);
    // A link under the pointer: xterm re-makes the row's spans with an underline without a
    // render event; the layer redraws (its row keys include what xterm's spans show). Mutations
    // from xterm's own renders are already painted in onRender.
    if (typeof MutationObserver === 'function') {
      this._mo = new MutationObserver(() => { if (!this._inRender) this.refresh(); });
    }
    if (typeof window !== 'undefined') for (const t of MOUSE_EVENTS) window.addEventListener(t, this._onMouse, true);
    this.refresh();
  }

  // f(rows) after the drawn letters changed: the screen rows redrawn, or null when the layer
  // went. For what is drawn over the text (highlight-layer.js). Returns the unsubscribe.
  onPaint(f) { this._painted.add(f); return () => this._painted.delete(f); }

  // f() after a scheduled paint (refresh) has run: for a host's state.landing, which is not
  // settled while a paint of the layer is pending (`busy`). Returns the unsubscribe.
  onSettle(f) { this._settled.add(f); return () => this._settled.delete(f); }

  // A paint is scheduled and has not run yet.
  get busy() { return !!this._raf; }

  _notifySettled() {
    for (const f of this._settled) { try { f(); } catch (e) { /* one listener must not stop the rest */ } }
  }

  _notify(rows) {
    for (const f of this._painted) { try { f(rows); } catch (e) { /* one listener must not stop the rest */ } }
  }

  // What the layer is doing ({ on, reason, mono, proseRows, gliding }). When prose comes or goes
  // (proseDrawing flips: the layer, or a monospace gate under it), the window hears
  // 'tmuxtogo-prose' { on }: a native host's state (host-bridge.js state.prose) follows.
  get state() { return this._state; }
  set state(v) {
    const was = proseDrawing(this._state);
    this._state = v;
    const is = proseDrawing(v);
    if (is !== was && typeof window !== 'undefined' && typeof CustomEvent === 'function') {
      try { window.dispatchEvent(new CustomEvent('tmuxtogo-prose', { detail: { on: is } })); } catch (e) { /* no window */ }
    }
  }

  // The switch changed (or the renderer): Off clears at once, On draws next frame.
  apply() {
    if (!this._active()) { this._clear(this._offReason()); return; }
    this.refresh();
  }

  refresh() {
    if (this._raf || typeof requestAnimationFrame !== 'function') return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this._paint(); this._notifySettled(); });
  }

  dispose() {
    for (const s of this._subs) { try { s.dispose(); } catch (e) { /* gone */ } }
    try { this._unsubMode?.(); } catch (e) { /* gone */ }
    if (this._raf) { cancelAnimationFrame(this._raf); this._raf = 0; }
    if (typeof window !== 'undefined') for (const t of MOUSE_EVENTS) window.removeEventListener(t, this._onMouse, true);
    this._mo?.disconnect();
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
    if (e.type === 'mousedown') { this._drag = inTerm && e.button === 0; this._away = !inTerm; }
    // A press that began off the terminal (a selection handle's drag, selection-handles.js,
    // which maps the pointer through cellToX / xToCell itself) is not the terminal's: its moves,
    // release and click pass untouched even over prose rows, or they would be mapped twice.
    const away = this._away && (e.type === 'mouseup' || e.type === 'click' || (e.type === 'mousemove' && (e.buttons & 1)));
    if (e.type === 'mousemove' && !(e.buttons & 1)) this._away = false;
    const dragging = this._drag && (e.type === 'mousemove' || e.type === 'mouseup');
    if (e.type === 'mouseup' || (e.type === 'mousemove' && !(e.buttons & 1))) this._drag = false;
    if (away || (!inTerm && !dragging)) return;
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
      const m = node._ttg;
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
      } else if (node.classList?.contains('ttg-prose-cell')) {
        const col = Number(node.dataset.col);
        const to = rec.cells[col + 1] === '' ? col + 2 : col + 1;
        const L = rec.lefts;
        boxes.push({ left: L ? L[col] : col * cw, right: L ? L[to] : to * cw, from: col, to });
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
    this._stopGlide();
    this._term.element?.classList.remove(CURSOR_DRAWN);
    const drew = !!this._root;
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
    this._clipSelection(null);
    this._mo?.disconnect();
    this._observed = null;
    this.state = { on: false, reason };
    if (drew) this._notify(null);
  }

  _rowEls() { return this._term.element?.querySelector('.xterm-rows')?.children || null; }

  _ensureRoot(screen) {
    if (this._root && this._root.parentNode === screen) return this._root;
    this._root?.remove();
    const root = document.createElement('div');
    root.className = 'ttg-prose';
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

  // Per cell, what xterm drew it with: { color, bg, under } — the colour, background and
  // underline (a link under the pointer too) of the element xterm drew it in (its row's spans,
  // walked by each cell's text), as xterm finally chose them. The hiding rules leave `color` and
  // `background-color` alone. A row xterm has not drawn as expected gives nulls.
  _xtermStyles(rowEl, cells) {
    const out = new Array(cells.length).fill(null);
    if (!rowEl) return out;
    const nodes = [...rowEl.childNodes];
    const cache = new Map();
    const styleOf = (n) => {
      const el = n.nodeType === 1 ? n : n.parentElement || rowEl;
      let c = cache.get(el);
      if (c === undefined) {
        const cs = getComputedStyle(el);
        const bg = el === rowEl ? '' : cs.backgroundColor;
        c = { color: cs.color, bg: !bg || bg === 'transparent' || /^rgba\([^)]*,\s*0\)$/.test(bg) ? '' : bg, under: /underline/.test(cs.textDecorationLine) ? (cs.textDecorationStyle || 'solid') : '' };
        cache.set(el, c);
      }
      return c;
    };
    let ni = 0; let off = 0;
    for (let x = 0; x < cells.length; x++) {
      const need = cells[x].length;
      if (!need) { out[x] = x ? out[x - 1] : null; continue; }
      while (ni < nodes.length && off >= (nodes[ni].textContent || '').length) { ni++; off = 0; }
      if (ni >= nodes.length) break;
      out[x] = styleOf(nodes[ni]);
      off += need;
    }
    return out;
  }

  // Per cell boundary 0…n, its x from the screen's left where xterm really drew it: read from
  // the row's own elements (one rect per span or text node; inside one, its cells share the
  // width evenly, a wide character's two cells counted as two), past xterm's last element on
  // the last one's advance. Not column × cell width: xterm's DOM renderer fits its glyphs to the
  // cell width with a letter spacing measured from a rounded width (its WidthCache:
  // offsetWidth / 32), and WebKit on iOS (fractional advances, no hinting) then draws a cell a
  // little narrower than dimensions.css.cell.width — 8.657 against 8.690 px at 14 px Monaspace
  // on the iPhone, 1.2 px off by column 35, 3 px by column 90 (item 278's phone report: runs
  // pinned after a wide gap missed the monospace rows' columns). Where advances are whole pixels
  // (Linux, most desktops) this is exactly column × cell width.
  _cellLefts(rowEl, cells, sr, cw) {
    const n = cells.length;
    const L = new Float64Array(n + 1);
    for (let x = 0; x <= n; x++) L[x] = x * cw;
    if (!rowEl || !sr) return L;
    // Rects are in the viewport's pixels, the layer's lefts in the screen's own: a transformed
    // (scaled) terminal divides them back.
    const sw = this._term.element?.querySelector('.xterm-screen')?.offsetWidth || 0;
    const k = sw > 0 && sr.width > 0 ? sr.width / sw : 1;
    const nodes = [...rowEl.childNodes];
    let ni = 0; let x = 0;
    let adv = cw;
    while (x < n && ni < nodes.length) {
      const node = nodes[ni];
      const len = (node.textContent || '').length;
      if (!len) { ni++; continue; }
      // The cells whose text is in this node.
      const from = x; let used = 0;
      while (x < n && used < len) {
        used += cells[x].length;
        x++;
        while (x < n && cells[x] === '') x++;          // a wide character's second cell
      }
      let r;
      if (node.nodeType === 1) r = node.getBoundingClientRect();
      else { const rg = document.createRange(); rg.selectNodeContents(node); r = rg.getBoundingClientRect(); }
      const count = x - from;
      // Text past the last column: after the terminal narrows (a bigger text size, a pinch, a
      // narrower window) xterm keeps an unwrapped line's old length and its DOM renderer still
      // writes the cells beyond cols into the row's last element (clipped by the screen). The
      // element's width then covers those too, so they count in its advance (one cell per
      // character, two for a wide one); else the row's cells came out wider by that share
      // (11.65 against 11 px at 17 px on a 34-column phone screen, 33 px off by column 26).
      let beyond = 0;
      if (x >= n && used < len) for (const ch of (node.textContent || '').slice(used)) beyond += isWide(ch) ? 2 : 1;
      if (count > 0 && r && r.width > 0) {
        adv = r.width / k / (count + beyond);
        for (let i = 0; i <= count; i++) L[from + i] = (r.left - sr.left) / k + i * adv;
      }
      ni++;
    }
    for (let i = x + 1; i <= n; i++) L[i] = L[i - 1] + adv;
    return L;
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

  // A cell's style flags from its key (its colour comes from xterm's span: _xtermStyles).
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
    // Out of the page (a parked capture) nothing can be measured: it is drawn when shown.
    if (!screen || screen.isConnected === false || !rowEls || !term.cols || !term.rows) return;
    const dims = term._core?._renderService?.dimensions?.css?.cell;
    const cw = dims?.width || screen.offsetWidth / term.cols;
    const ch = dims?.height || screen.offsetHeight / term.rows;
    if (!cw || !ch) return;
    const { regions = null, info = {} } = this._plan() || {};
    if (regions && regions.every((g) => g.gate?.mono)) {
      const reason = regions[0].gate.reason;
      this._lastPlan = { info, regions, rows: [] };
      // Rectangle selection: the drawn letters glide to their cells, then xterm's take over.
      const glide = reason === RECT_REASON && this._root && this._rows.some(Boolean) && !reducedMotion();
      if (this._glide?.dir === 'toCells') {
        // xterm may have re-made a row meanwhile: its glyphs stay hidden until the glide ends.
        for (const y of this._hidden) rowEls[y]?.classList.add(HIDE);
        this._debug(screen, ch);
        return;
      }
      if (glide && this._startGlide('toCells', screen, () => this._monoAfterGlide(reason, screen, ch))) {
        this.state = { on: true, reason, mono: true, gliding: true };
        this._debug(screen, ch);
        return;
      }
      this._monoAfterGlide(reason, screen, ch);
      return;
    }
    if (this._glide?.dir === 'toCells') this._stopGlide();
    const root = this._ensureRoot(screen);
    const gen = this._themeGen();
    const o = term.options;
    const size = o.fontSize;
    this._geo = { cw, ch };
    this._md = this._mode?.md?.() !== false;
    const geo = `@${cw.toFixed(3)}x${ch.toFixed(3)}/${size}/${o.fontFamily}/${o.fontWeight}/${gen}/md${this._md ? 1 : 0}`;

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
    // A picture of a pane (info.snapshot: a capture, a preview) has no cursor of its own:
    // nothing is typed into it, unless the plan names one (info.cursor).
    const cursorHidden = !!term._core?.coreService?.isCursorHidden;
    const cursor = info.snapshot ? info.cursor || null
      : cursorHidden ? null : { x: buf.cursorX, y: buf.cursorY + buf.baseY - buf.viewportY };
    // Copy mode: no typing block, and the cursor (tmux's copy-mode cursor) is drawn by the layer.
    const copy = !!info.copy;
    this._cursor = copy ? cursor : null;
    term.element.classList.toggle(CURSOR_DRAWN, copy);
    const plan = screenPlan(cells, { regions, cursor, copyMode: copy });
    this._lastPlan = { info, regions, rows: plan.map((p) => ({ runs: p.runs.map((r) => ({ start: r.start, end: r.end, kind: r.kind, pin: r.pin || '', mono: r.kind === 'text' ? (r.mono || '') : r.kind })), why: p.why })) };

    for (let y = term.rows; y < this._rows.length; y++) this._rows[y]?.el.remove();
    this._rows.length = Math.min(this._rows.length, term.rows);
    let proseRows = 0;
    const redrawn = [];
    const sr = screen.getBoundingClientRect();
    for (let y = 0; y < term.rows; y++) {
      const runs = plan[y].runs;
      const prose = runs.some((r) => r.kind === 'text' && !r.mono);
      const rowEl = rowEls[y];
      if (!prose) {
        if (this._hidden.has(y)) { rowEl?.classList.remove(HIDE); this._hidden.delete(y); }
        if (this._rows[y]) { this._rows[y].el.remove(); this._rows[y] = undefined; redrawn.push(y); }
        continue;
      }
      proseRows++;
      const cx = !copy && cursor && cursor.y === y ? cursor.x : -1;
      const styles = this._xtermStyles(rowEl, cells[y]);
      // Where xterm really drew each cell (_cellLefts): pinned runs and monospace cells go there.
      const lefts = this._cellLefts(rowEl, cells[y], sr, cw);
      const key = cells[y].join('') + '\u0001' + attrs[y].join('|') + '\u0001' + styles.map((t) => (t ? `${t.color}/${t.bg}/${t.under ? 1 : 0}` : '')).join('|')
        + '\u0001' + cx + '\u0001' + runs.map((r) => `${r.start}-${r.end}${r.kind}${r.pin || ''}${r.mono || ''}`).join(',') + geo + '\u0001' + lefts[lefts.length - 1].toFixed(1) + '/' + lefts[1].toFixed(2);
      if (rowEl && !rowEl.classList.contains(HIDE)) rowEl.classList.add(HIDE);
      this._hidden.add(y);
      const rec = this._rows[y];
      if (rec?.key === key) continue;
      const el = rec?.el || document.createElement('div');
      el.className = 'ttg-prose-row';
      el.dataset.row = String(y);
      el.style.cssText = `position:absolute;left:0;right:0;top:${y * ch}px;height:${ch}px;line-height:${ch}px;font-size:${size}px;`;
      el.replaceChildren(...this._drawRow(cells[y], attrs[y], runs, cx, cw, styles, lefts));
      if (!rec) root.appendChild(el);
      this._rows[y] = { key, el, cells: cells[y], styles, lefts };
      redrawn.push(y);
    }
    this._underlay(screen, buf);
    this._observe(rowEls[0]?.parentNode);
    this.state = { on: true, reason: '', mono: false, proseRows };
    // Back from a rectangle selection: the letters glide from their cells to where they are drawn.
    if (this._fromCells) {
      this._fromCells = false;
      if (!reducedMotion()) this._startGlide('fromCells', screen, () => {});
    }
    if (redrawn.length) this._notify(redrawn);
    this._debug(screen, ch);
  }

  // What sits under the letters on prose rows, drawn by the layer at the drawn letters (the
  // knots, prose-mouse.js), not on cells: each cell's background as xterm chose it (coloured and
  // inverse text, tmux's copy-mode cursor, selection and search matches, less's highlights) and
  // xterm's selection. xterm's own backgrounds there are hidden (the opacity rule), and its
  // selection is clipped to the monospace rows. Measured after every row is written (reads
  // after writes: one layout).
  _underlay(screen, buf) {
    const term = this._term;
    const { cw, ch } = this._geo;
    const sel = term.hasSelection?.() ? term.getSelectionPosition?.() : null;
    const span = (y) => {
      if (!sel) return null;
      const by = buf.viewportY + y;
      const [a, b] = sel.start.y < sel.end.y || (sel.start.y === sel.end.y && sel.start.x <= sel.end.x) ? [sel.start, sel.end] : [sel.end, sel.start];
      if (by < a.y || by > b.y) return null;
      const from = by === a.y ? a.x : 0; const to = by === b.y ? b.x : term.cols;
      return to > from ? [from, to] : null;
    };
    const work = [];
    for (let y = 0; y < this._rows.length; y++) {
      const rec = this._rows[y];
      if (!rec) continue;
      const s = span(y);
      const cur = this._cursor && this._cursor.y === y ? this._cursorLook(y, this._cursor.x) : null;
      const bgs = [];
      for (let x = 0; x < rec.cells.length; x++) {
        const bg = rec.styles[x]?.bg || '';
        const last = bgs[bgs.length - 1];
        if (!bg) continue;
        if (last && last.bg === bg && last.to === x) last.to = x + 1; else bgs.push({ bg, from: x, to: x + 1 });
      }
      const dk = JSON.stringify([bgs, s, cur]);
      if (rec.deco === dk) continue;
      work.push({ rec, s, bgs, dk, cur });
    }
    if (!work.length) { this._clipSelection(screen); return; }
    const sr = screen.getBoundingClientRect();
    for (const w of work) if (w.s || w.bgs.length || w.cur) this._knots(this._rows.indexOf(w.rec), sr);
    const selColour = this._selectionColour(screen);
    for (const { rec, s, bgs, dk, cur } of work) {
      rec.decoEls?.forEach((d) => d.remove());
      const box = (from, to, colour, cls) => {
        const k = rec.knots;
        const l = drawnXAt(k, from * cw, 'start'); const r = drawnXAt(k, to * cw, 'end');
        const d = document.createElement('div');
        d.className = cls;
        d.dataset.from = String(from); d.dataset.to = String(to);
        d.style.cssText = `position:absolute;top:0;height:${ch}px;left:${l}px;width:${Math.max(0, r - l)}px;background:${colour};`;
        return d;
      };
      const els = bgs.map((b) => box(b.from, b.to, b.bg, 'ttg-prose-bg'));
      if (s) els.push(box(s[0], s[1], selColour, 'ttg-prose-sel'));
      rec.el.prepend(...els);
      if (cur) {
        // The copy-mode cursor over the drawn letter, in xterm's cursor look, the letter on top
        // in the cursor's text colour and the letter's own font.
        const d = box(cur.x, cur.x + 1, cur.bg, 'ttg-prose-cursor');
        d.style.color = cur.color;
        if (cur.shadow && cur.shadow !== 'none') d.style.boxShadow = cur.shadow;
        if (cur.outline) d.style.outline = cur.outline;
        if (cur.glyph) { d.textContent = cur.glyph.text; d.style.font = 'inherit'; d.style.cssText += cur.glyph.css + `color:${cur.color};`; }
        rec.el.append(d);
        els.push(d);
      }
      rec.decoEls = els;
      rec.deco = dk;
    }
    this._clipSelection(screen);
  }

  // How xterm draws its cursor at column x of row y (its span's computed look: xterm still
  // builds it, unseen), and the letter there as the layer drew it: { x, bg, color, shadow,
  // outline, glyph: { text, css } }. null when xterm shows no cursor on the row.
  _cursorLook(y, x) {
    const el = this._rowEls()?.[y]?.querySelector('.xterm-cursor');
    if (!el) return null;
    const cs = getComputedStyle(el);
    const outline = cs.outlineStyle && cs.outlineStyle !== 'none' ? `${cs.outlineWidth} ${cs.outlineStyle} ${cs.outlineColor}` : '';
    const rec = this._rows[y];
    let glyph = null;
    for (const node of rec?.el.children || []) {
      const m = node._ttg;
      const e = m && x >= m.start && x < m.end ? m.map[x - m.start] : null;
      if (e) { glyph = { text: e.node.data.slice(e.off, e.off + e.len), css: e.node.parentNode.style.cssText }; break; }
      if (node.classList?.contains('ttg-prose-cell') && Number(node.dataset.col) === x) {
        glyph = { text: node.textContent, css: node.style.cssText.replace(/position:[^;]*;|top:[^;]*;|left:[^;]*;/g, '') };
        break;
      }
    }
    if (glyph && !glyph.text.trim()) glyph = null;
    return { x, bg: cs.backgroundColor, color: cs.color, shadow: cs.boxShadow, outline, glyph };
  }

  // Monospace for a gate: the layer goes, xterm draws. After a rectangle selection the next
  // drawing glides the letters back from their cells.
  _monoAfterGlide(reason, screen, ch) {
    this._clear(reason);
    this._fromCells = reason === RECT_REASON;
    this.state = { on: true, reason, mono: true };
    this._debug(screen, ch);
  }

  // The glide (rectangle selection): every letter of every prose run, as a span of its own,
  // moves between where the layer draws it and its cell over GLIDE_MS (a CSS animation; the
  // runs it stands for are hidden meanwhile); `done` runs when it ends. 'toCells' ends at the
  // cells (xterm then takes over), 'fromCells' at the drawn letters. Returns false when there
  // is nothing to move. this.lastGlide (for drivers): { dir, chars, sample: { col, y, from, to } }.
  _startGlide(dir, screen, done) {
    this._stopGlide();
    const root = this._root;
    if (!root || typeof root.animate !== 'function') return false;
    const { cw, ch } = this._geo;
    const sr = screen.getBoundingClientRect();
    const layer = document.createElement('div');
    layer.className = 'ttg-prose-glide';
    layer.style.cssText = 'position:absolute;inset:0;';
    const moves = [];
    let sample = null;
    this._rows.forEach((rec, y) => {
      if (!rec) return;
      const knots = this._knots(y, sr);
      for (const node of rec.el.children) {
        const m = node._ttg;
        if (!m) continue;
        for (let col = m.start; col < m.end; col++) {
          const e = m.map[col - m.start];
          const t = e && e.node.data.slice(e.off, e.off + e.len);
          if (!t || !t.trim()) continue;
          const drawn = drawnXAt(knots, col * cw, 'start');
          // Its cell where xterm draws it (_cellLefts).
          const cx = rec.lefts ? rec.lefts[col] : col * cw;
          const sp = document.createElement('span');
          sp.textContent = t;
          sp.style.cssText = e.node.parentNode.style.cssText
            + `position:absolute;top:${y * ch}px;left:${cx}px;height:${ch}px;line-height:${ch}px;font-size:${rec.el.style.fontSize};`;
          layer.appendChild(sp);
          moves.push([sp, drawn - cx]);
          if (!sample && Math.abs(drawn - cx) > cw) sample = { col, y, from: dir === 'toCells' ? drawn : cx, to: dir === 'toCells' ? cx : drawn };
        }
      }
    });
    if (!moves.length) return false;
    root.appendChild(layer);
    root.classList.add(GLIDING);
    const g = { dir, layer, anims: [] };
    this._glide = g;
    for (const [sp, dx] of moves) {
      const at = `translateX(${dx}px)`;
      g.anims.push(sp.animate(dir === 'toCells' ? [{ transform: at }, { transform: 'none' }] : [{ transform: 'none' }, { transform: at }],
        { duration: GLIDE_MS, easing: 'ease-in-out', fill: 'forwards' }));
    }
    this.lastGlide = { dir, chars: moves.length, duration: GLIDE_MS, sample };
    g.anims[0].finished.then(() => {
      if (this._glide !== g) return;
      this._stopGlide();
      done();
    }, () => {});
    return true;
  }

  _stopGlide() {
    const g = this._glide;
    if (!g) return;
    this._glide = null;
    for (const a of g.anims) { try { a.cancel(); } catch (e) { /* gone */ } }
    g.layer.remove();
    this._root?.classList.remove(GLIDING);
  }

  // xterm's selection colour, as it draws it (focused or not): from one of its selection
  // rectangles, else the theme's.
  _selectionColour(screen) {
    const d = screen.querySelector('.xterm-selection div');
    const c = d && getComputedStyle(d).backgroundColor;
    return c && c !== 'rgba(0, 0, 0, 0)' ? c : (this._term.options.theme?.selectionBackground || 'rgba(128,128,128,0.4)');
  }

  // xterm's selection rectangles show only on rows the layer does not draw: a clip path made of
  // the monospace rows' bands. null (or no prose rows): unclipped.
  _clipSelection(screen) {
    const sc = (screen || this._term.element?.querySelector('.xterm-screen'))?.querySelector('.xterm-selection');
    if (!sc) return;
    const ch = this._geo?.ch;
    const prose = screen && ch ? this._rows.map((r, y) => (r ? y : -1)).filter((y) => y >= 0) : [];
    if (!prose.length) { sc.style.clipPath = ''; return; }
    const w = 100000;
    const bands = [];
    let top = 0;
    for (const y of prose) {
      if (y * ch > top) bands.push(`M0 ${top}H${w}V${y * ch}H0Z`);
      top = (y + 1) * ch;
    }
    bands.push(`M0 ${top}H${w}V${w}H0Z`);
    sc.style.clipPath = `path('${bands.join(' ')}')`;
  }

  // Watch xterm's rows for changes outside its renders (a link's underline under the pointer).
  _observe(rows) {
    if (!this._mo || !rows || this._observed === rows) return;
    this._mo.disconnect();
    this._mo.observe(rows, { childList: true, subtree: true });
    this._observed = rows;
  }

  // The drawn box of the character in column `col` of screen row `y`, relative to the screen:
  // { left, width } from the text the layer drew (a Range over it, so anchoring and flow are
  // in it), or null when that cell is not in a prose run.
  cellBox(y, col, screenRect = null) {
    const rec = this._rows[y];
    if (!rec) return null;
    for (const run of rec.el.children) {
      const m = run._ttg;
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

  // The one mapping between cells and drawn x for anything the page draws over the text or reads
  // from a finger (the selection handles, selection-handles.js; the unit's touch points). x is px from the screen's (.xterm-screen) left.
  // cellToX(y, col, side): where cell boundary `col` (0..cols) of screen row y is drawn — on a
  // prose row from the drawn characters (the knots, prose-mouse.js drawnXAt): side 'start' the
  // drawn left edge of the character in `col`, 'end' the drawn right edge of the character
  // before it; on any other row the plain cell edge, col × cell width. xToCell(y, x): the
  // reverse, a fractional column (the character drawn under x, the same fraction of the way
  // across its cell as across the drawn letter; prose-mouse.js cellXAt); plain x / cell width on
  // other rows. Both null while the layer draws nothing (Smart off, a monospace gate, a glide):
  // the caller's own cell geometry is the terminal's then.
  _mapping(y) {
    if (!this._root || !this._geo || !this.state?.on || this.state.mono) return null;
    const { cw } = this._geo;
    if (!(y >= 0 && y < this._term.rows)) return { cw, knots: null };
    const rec = this._rows[y];
    if (!rec) return { cw, knots: null };
    const screen = this._term.element?.querySelector('.xterm-screen');
    if (!screen) return null;
    return { cw, knots: this._knots(y, screen.getBoundingClientRect()) };
  }

  cellToX(y, col, side = 'start') {
    const m = this._mapping(y);
    if (!m) return null;
    return m.knots ? drawnXAt(m.knots, col * m.cw, side) : col * m.cw;
  }

  xToCell(y, x) {
    const m = this._mapping(y);
    if (!m) return null;
    return (m.knots ? cellXAt(m.knots, x) : x) / m.cw;
  }

  // What the debug readout shows (and a driver reads): the pane's program and flags, and
  // per row why it is drawn as it is.
  debugInfo() { return { state: this.state, ...(this._lastPlan || {}) }; }

  // Where pinned things are drawn against xterm's own glyphs (a driver and the app's UI test
  // read it: window.tmuxtogo.prose.alignment()). For every pinned run (its left edge, or its right
  // edge when right-anchored) and every monospace cell the layer draws: the drawn x, the x of the
  // same cell edge in xterm's row (from xterm's own span boxes, so its real advances and letter
  // spacing), and the x the grid assumes (column × cell width), all from the screen's
  // left. `drawn` = the largest |drawn − xterm|, `grid` = the largest |column × cw − xterm|.
  alignment() {
    const screen = this._term.element?.querySelector('.xterm-screen');
    const rowEls = this._rowEls();
    if (!screen || !rowEls || !this._geo) return null;
    const sr = screen.getBoundingClientRect();
    const { cw } = this._geo;
    // xterm's cell edges from its own row elements (_cellLefts, measured now). Not a Range per
    // character: WebKit returns those on whole pixels (263 where the glyph is at 263.9).
    const edges = new Map();
    const edge = (y, col, side) => {
      let L = edges.get(y);
      if (!L) { L = this._cellLefts(rowEls[y], this._rows[y].cells, sr, cw); edges.set(y, L); }
      const v = L[side === 'right' ? col + 1 : col];
      return Number.isFinite(v) ? v : null;
    };
    // A second reference that does not go through _cellLefts: a Range over the cell's own
    // character in xterm's row text (WebKit puts these on whole pixels, so it is good to 1 px).
    // _cellLefts places the layer as well, so a fault in it moves `drawn` and `xterm` together;
    // `ref` still shows it (item 278: text past the last column after a bigger text size).
    const refs = new Map();
    const ref = (y, col, side) => {
      let m = refs.get(y);
      if (!m) {
        m = [];
        const cells = this._rows[y].cells;
        const walker = document.createTreeWalker(rowEls[y], 4);
        let node = walker.nextNode(); let off = 0; let x = 0;
        while (node && x < cells.length) {
          const c = cells[x];
          if (c === '') { x++; continue; }
          if (off + c.length > (node.textContent || '').length) { node = walker.nextNode(); off = 0; continue; }
          m[x] = [node, off, off + c.length];
          off += c.length; x++;
        }
        refs.set(y, m);
      }
      const at = m[col];
      if (!at) return null;
      const rg = document.createRange();
      rg.setStart(at[0], at[1]); rg.setEnd(at[0], at[2]);
      const r = rg.getBoundingClientRect();
      if (!r || !(r.width > 0)) return null;
      const sw = screen.offsetWidth || 0;
      const k = sw > 0 && sr.width > 0 ? sr.width / sw : 1;
      return ((side === 'right' ? r.right : r.left) - sr.left) / k;
    };
    const items = [];
    for (let y = 0; y < this._rows.length; y++) {
      const rec = this._rows[y];
      if (!rec?.el || !rowEls[y]) continue;
      for (const node of rec.el.children) {
        let col; let side; let kind;
        if (node.classList.contains('ttg-prose-run')) {
          const a = node.dataset.anchor;
          if (a === 'right') { col = Number(node.dataset.end) - 1; side = 'right'; kind = 'R'; }
          else if (a === 'left') { col = Number(node.dataset.col); side = 'left'; kind = 'L'; }
          else continue;
        } else if (node.classList.contains('ttg-prose-cell')) {
          col = Number(node.dataset.col); side = 'left'; kind = 'C';
        } else continue;
        const r = node.getBoundingClientRect();
        const drawn = (side === 'right' ? r.right : r.left) - sr.left;
        const xt = edge(y, col, side);
        if (xt === null) continue;
        const grid = (side === 'right' ? col + 1 : col) * cw;
        items.push({ y, col, kind, drawn, xterm: xt, grid, ref: ref(y, col, side) });
      }
    }
    const worst = (k) => items.reduce((m, it) => (Math.abs(it[k] - it.xterm) > Math.abs((m?.[k] ?? 0) - (m?.xterm ?? 0)) ? it : m), null);
    const wd = worst('drawn'); const wg = worst('grid');
    const wr = items.reduce((m, it) => (it.ref != null && (!m || Math.abs(it.drawn - it.ref) > Math.abs(m.drawn - m.ref)) ? it : m), null);
    const f = (v) => (Math.round(v * 100) / 100);
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    // The friendly font as measured (canvas, _measure) against as drawn (a span in the layer):
    // the canvas's font after setting it, and both widths of one sample sentence.
    const o = this._term.options;
    const pfont = `${o.fontWeight || 'normal'} ${o.fontSize}px ${PROSE_FONT}`;
    const sample = 'Containers on this host, by CPU use:';
    const measured = this._measure(sample, pfont);
    let canvasFont = '';
    try { this._ctx.font = pfont; canvasFont = this._ctx.font; } catch (e) { canvasFont = 'error'; }
    let dom = 0;
    if (this._root) {
      const sp = document.createElement('span');
      sp.style.cssText = `position:absolute;visibility:hidden;font-size:${o.fontSize}px;font-weight:${o.fontWeight || 'normal'};`;
      sp.textContent = sample.replace(/[0-9]/g, '0');
      this._root.appendChild(sp);
      dom = sp.getBoundingClientRect().width;
      sp.remove();
    }
    // Per drawn row, its runs' anchors (L left, R right, F flow) and how many cells it draws
    // monospace (c<n>).
    const runs = [];
    for (let y = 0; y < this._rows.length; y++) {
      const rec = this._rows[y];
      if (!rec?.el) continue;
      let t = ''; let c = 0;
      for (const node of rec.el.children) {
        if (node.classList.contains('ttg-prose-run')) t += { left: 'L', right: 'R', flow: 'F' }[node.dataset.anchor] || '?';
        else if (node.classList.contains('ttg-prose-cell')) c++;
      }
      runs.push(`${y}:${t}${c ? 'c' + c : ''}`);
    }
    return {
      canvasFont, measured: f(measured), dom: f(dom), runs: runs.join(';'),
      n: items.length,
      drawn: wd ? f(Math.abs(wd.drawn - wd.xterm)) : 0,
      grid: wg ? f(Math.abs(wg.grid - wg.xterm)) : 0,
      ref: wr ? f(Math.abs(wr.drawn - wr.ref)) : 0,
      worst: wd ? `r${wd.y}c${wd.col}${wd.kind}:${f(wd.drawn)}/${f(wd.xterm)}/${f(wd.grid)}` : '',
      cw: f(cw * 1000) / 1000,
      screenW: f(sr.width),
      cols: this._term.cols,
      dpr: typeof window !== 'undefined' ? window.devicePixelRatio : 1,
      scale: vv ? f(vv.scale) : 1,
      font: `${this._term.options.fontSize}px/${this._term.options.fontFamily}`,
      items,
    };
  }

  // One line for the app's DEBUG page probe (no spaces): n, drawn, grid, worst, cw, dpr, scale, font
  // (size and first face).
  alignmentLine() {
    const a = this.alignment();
    if (!a) return 'none';
    return `n=${a.n},drawn=${a.drawn},grid=${a.grid},ref=${a.ref},worst=${a.worst},cw=${a.cw},w=${a.screenW},cols=${a.cols},dpr=${a.dpr},scale=${a.scale},font=${a.font.replace(/,.*$/, '').replace(/[\s"']/g, '')},cf=${String(a.canvasFont).replace(/,.*$/, '').replace(/[\s"']/g, '_')},meas=${a.measured},dom=${a.dom},runs=${a.runs.replace(/;/g, '.')}`;
  }

  // The debug readout (prose-mode debug: ?prose=debug or ⌃⌥⇧T): a panel at the top right
  // with the gate's inputs, and a label at the right end of every row.
  _debug(screen, ch) {
    const on = !!this._mode?.debug?.() && screen;
    if (!on) { this._dbg?.remove(); this._dbg = null; return; }
    if (!this._dbg || this._dbg.parentNode !== screen) {
      this._dbg?.remove();
      this._dbg = document.createElement('div');
      this._dbg.className = 'ttg-prose-debug';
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
      `pane ${i.pane || '—'}: alternate screen ${yes(i.alt)} · mouse ${yes(i.mouse)} · copy mode ${yes(i.copy)}${i.rect ? ' (rectangle)' : ''} · panes ${i.panes ?? '—'}${i.layout ? '' : ' · no tmux layout yet'}`,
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
  _drawRow(cells, attrs, runs, cx, cw, styles, lefts = null) {
    // Cell boundary x as xterm drew it (_cellLefts), else column × cell width.
    const X = lefts ? (c) => lefts[c] : (c) => c * cw;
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
          const c = { start: r.start, end: r.end, anchor: r.pin, x: X(r.start) };
          chains.push(c);
          if (r.pin === 'left') cur = c;
        }
      } else if (cur) {
        cur.end = r.end;
      } else {
        cur = { start: r.start, end: r.end, anchor: 'flow', x: X(Math.max(0, prevEnd)) + (r.start - Math.max(0, prevEnd)) * space };
        chains.push(cur);
      }
      prevEnd = r.end;
    }
    // (Backgrounds are drawn under the drawn letters by _underlay, so a chain is not cut where
    // the cell background changes.)
    for (const r of chains) {
      // Monospace characters in a chain (drawing, art) are drawn in the terminal's font.
      // Markdown marks (prose-markdown.js, its own switch): a code span's text monospace on a
      // tint, bold text bold, the markers dimmed.
      const md = this._md ? markdownRoles(cells.slice(r.start, r.end), r.start > 0 ? cells[r.start - 1] : '') : null;
      const segs = [];
      for (let x = r.start; x < r.end; x++) {
        const a = attrs[x];
        // Its colour and a link's underline as xterm drew them.
        const c = styles[x]?.color || null;
        const u = styles[x]?.under || '';
        const t = cells[x];
        const m = md ? md[x - r.start] : '';
        const d = m === 'code' || (t !== ' ' && (monoCell[x] === 1 || isDrawing(t)));
        const last = segs[segs.length - 1];
        if (last && last.a === a && last.c === c && last.d === d && last.u === u && last.m === m) { last.t += t; last.cs.push(t); } else segs.push({ a, c, t, d, u, m, cs: [t] });
      }
      const styled = segs.map((sg) => {
        const css = this._css(sg.a, sg.c);
        if (sg.u) { css.under = true; css.underStyle = sg.u; }
        if (sg.m === 'bold') css.bold = true;
        if (sg.m) css.mark = sg.m;
        return { ...sg, css };
      });
      let w = 0;
      for (const sg of styled) w += this._measure(sg.t, fontOf(sg.css, sg.d ? o.fontFamily : PROSE_FONT));
      // Too wide for its cells (from where it is drawn to its last cell): monospace instead.
      const room = r.anchor === 'flow' ? X(r.end) - r.x : X(r.end) - X(r.start);
      if (fitRun(w, room / cw, cw).mode !== 'prose') continue;
      for (let x = r.start; x < r.end; x++) proseCell[x] = 1;
      const run = document.createElement('span');
      run.className = 'ttg-prose-run';
      run.dataset.col = String(r.start);
      run.dataset.cells = String(r.end - r.start);
      run.dataset.anchor = r.anchor;
      if (r.anchor === 'right') {
        // Its right edge on the right edge of its last cell: placed there, moved back by its
        // own drawn width.
        run.dataset.end = String(r.end);
        run.style.cssText = `position:absolute;top:0;left:${X(r.end)}px;transform:translateX(-100%);`;
      } else {
        // Left: on its cell. Flow: after the monospace or right-anchored run before it.
        run.dataset.x = String(r.x);
        run.style.cssText = `position:absolute;top:0;left:${r.x}px;`;
      }
      // Per cell, where its character is in the run's text nodes (cellBox measures it there).
      const map = [];
      for (const sg of styled) {
        const sp = this._seg(sg.t, sg.css, sg.d ? o.fontFamily : null);
        if (sg.m) sp.dataset.mark = sg.m;
        run.appendChild(sp);
        let off = 0;
        for (const c of sg.cs) {
          map.push(c ? { node: sp.firstChild, off, len: c.length } : null);
          off += c.length;
        }
      }
      run._ttg = { start: r.start, end: r.end, map, scale: 1 };
      out.push(run);
    }
    // Everything else, monospace, one cell at a time at its column.
    for (let x = 0; x < cells.length; x++) {
      if (proseCell[x] || x === cx || cells[x] === ' ' || cells[x] === '') continue;
      const css = this._css(attrs[x], styles[x]?.color || null);
      if (styles[x]?.under) { css.under = true; css.underStyle = styles[x].under; }
      const sp = this._seg(cells[x], css, o.fontFamily);
      sp.className = 'ttg-prose-cell';
      sp.dataset.col = String(x);
      sp.style.position = 'absolute';
      sp.style.top = '0';
      sp.style.left = `${X(x)}px`;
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
    // A link's or a styled underline's look as xterm drew it (an OSC 8 link dashed, hovered solid).
    if (css.under && css.underStyle) st += `text-decoration-style:${css.underStyle};`;
    // Markdown marks: markers dimmed; a code span on a faint tint of its own colour.
    if (css.mark === 'tick' || css.mark === 'star') st += 'opacity:0.5;';
    if (css.mark === 'code') st += 'background-color:color-mix(in srgb, currentColor 14%, transparent);border-radius:2px;';
    s.style.cssText = st;
    return s;
  }
}
