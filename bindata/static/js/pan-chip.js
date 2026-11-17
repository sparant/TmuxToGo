// The view of a tmux window bigger than this terminal: the chip, the edge markers,
// two-finger panning and Show all, for one TerminalUnit. The arithmetic is in
// terminal-pan.js; this is the DOM and the messages.
//
// The chip sits in the terminal area's corner (top right, bottom right when the
// cursor is in the top rows). The terminal area is already kept clear of the host
// app's insets and blocked rectangles (panel-host.js), so nothing here is drawn
// under the iPhone app's bar. Tapping the chip offers:
//   Fit to phone — the window takes this view's size (TmuxFitWindow: tmux's
//                  `window-size latest` then counts this client as the latest; it
//                  lasts until the other computer types or resizes).
//   Show all     — this view's text shrinks until the whole window fits, and the
//                  terminal is given exactly the window's cols × rows. Per view,
//                  never stored; the chip then reads "Show all ✓" and offers the
//                  way back.

import {
  PanCells, PAN_THROTTLE_MS, normalizeView, isLarger, chipText, edges, fitFontSize, chipCorner,
} from './terminal-pan.js';
import { writeAuthority } from './write-guard.js';

const MSG_PAN = 'b';
const MSG_FIT = 'c';

export class PanView {
  constructor(unit) {
    this.unit = unit;
    this.view = null;
    this.showAll = false;
    this.normalFont = null;   // the font size Show all replaced
    this.target = null;       // {cols, rows} Show all sized the terminal to
    this.cells = new PanCells();
    this._timer = null;
    this.el = null;
    this.menu = null;
    this.marks = null;
  }

  get larger() { return isLarger(this.view); }

  // A TmuxViewInfo arrived.
  setView(raw) {
    this.view = normalizeView(raw);
    if (this.showAll && this.view) {
      const want = { cols: this.view.ww, rows: this.view.wh + this.view.sl };
      if (!this.target || want.cols !== this.target.cols || want.rows !== this.target.rows) this._applyShowAll();
    }
    this.render();
    this.unit._live?.render();
  }

  // ---- panning --------------------------------------------------------------

  _cell() {
    const t = this.unit.terminal;
    const screen = this.unit.terminalEl?.querySelector?.('.xterm-screen');
    const r = screen?.getBoundingClientRect?.();
    if (!t || !r || !t.cols || !t.rows) return null;
    return { w: r.width / t.cols, h: r.height / t.rows };
  }

  // Fingers moved (dx, dy) px together. Only while the window is bigger.
  panBy(dx, dy) {
    if (!this.larger || this.showAll) return false;
    const c = this._cell();
    if (!c) return false;
    this.cells.add(dx, dy, c.w, c.h);
    if (this.cells.pending && !this._timer) {
      this._flush();
      this._timer = setTimeout(() => { this._timer = null; if (this.cells.pending) this._flush(); }, PAN_THROTTLE_MS);
    }
    return true;
  }

  _flush() {
    const { dx, dy } = this.cells.take();
    if (dx || dy) this.unit.sendMessage(MSG_PAN, JSON.stringify({ dx, dy }));
  }

  endPan() {
    clearTimeout(this._timer); this._timer = null;
    if (this.cells.pending) this._flush();
    this.cells.reset();
  }

  // ---- actions --------------------------------------------------------------

  fit() {
    this._closeMenu();
    if (this.showAll) this.exitShowAll();
    this.unit.sendMessage(MSG_FIT, '');
  }

  enterShowAll() {
    this._closeMenu();
    if (!this.view || this.showAll) return;
    this.showAll = true;
    this.normalFont = this.unit.fontSize;
    this._applyShowAll();
    this.render();
  }

  exitShowAll() {
    this._closeMenu();
    if (!this.showAll) return;
    this.showAll = false;
    this.target = null;
    const t = this.unit.terminal;
    if (t && this.normalFont) t.options.fontSize = this.normalFont;
    this.unit.fitAddon?.fit();
    this.unit.sendResize?.();
    this.render();
  }

  // Shrink the text until the window's cols × rows (status line included) fit,
  // then give the terminal exactly that: never more, or this client — which a
  // resize makes tmux's latest — would grow the window past the other computer.
  _applyShowAll() {
    const t = this.unit.terminal, v = this.view, el = this.unit.terminalEl;
    const c = this._cell();
    if (!t || !v || !el || !c) return;
    const target = { cols: v.ww, rows: v.wh + v.sl };
    this.target = target;
    let f = fitFontSize({ cols: target.cols, rows: target.rows, availW: el.clientWidth, availH: el.clientHeight,
      cellW: c.w, cellH: c.h, fontSize: t.options.fontSize }) ?? 2;
    for (let i = 0; i < 12; i++) {
      t.options.fontSize = f;
      this.unit.fitAddon?.fit();    // capped to target by capDims
      if ((t.cols >= target.cols && t.rows >= target.rows) || f <= 2) break;
      f -= 1;
    }
    this.capDims();
    this.unit.sendResize?.();
  }

  // Called after every fit: in Show all the terminal is never bigger than the window.
  capDims() {
    if (!this.showAll || !this.target) return;
    const t = this.unit.terminal;
    if (!t) return;
    const cols = Math.min(t.cols, this.target.cols), rows = Math.min(t.rows, this.target.rows);
    if (cols !== t.cols || rows !== t.rows) t.resize(cols, rows);
  }

  // A text-size change from elsewhere (settings, the toolbar, a pinch) while Show
  // all holds: it is the size to go back to, not one to draw now.
  takesFontSize(px) {
    if (!this.showAll) return false;
    this.normalFont = px;
    return true;
  }

  // ---- DOM -------------------------------------------------------------------

  _host() { return this.unit.terminalEl?.parentElement || null; }

  _build() {
    const host = this._host();
    if (!host || typeof document === 'undefined') return false;
    if (this.el && this.el.isConnected) return true;
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'wt-pan-chip';
    el.setAttribute('aria-label', 'Window is bigger than this view');
    Object.assign(el.style, {
      position: 'absolute', right: '6px', zIndex: '6', padding: '3px 8px', border: '0',
      borderRadius: '10px', font: '11px/1.3 system-ui, -apple-system, sans-serif',
      color: 'rgba(235,235,235,.92)', background: 'rgba(40,40,40,.62)', opacity: '0.85',
      pointerEvents: 'auto', touchAction: 'manipulation', whiteSpace: 'nowrap',
    });
    const stop = (e) => e.stopPropagation();
    for (const ev of ['touchstart', 'touchmove', 'touchend', 'mousedown', 'pointerdown']) el.addEventListener(ev, stop);
    el.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); this._toggleMenu(); });
    host.appendChild(el);
    this.el = el;
    this.marks = {};
    for (const side of ['left', 'right', 'top', 'bottom']) {
      const m = document.createElement('div');
      m.className = `wt-pan-edge wt-pan-edge-${side}`;
      const dir = { left: 'to right', right: 'to left', top: 'to bottom', bottom: 'to top' }[side];
      Object.assign(m.style, {
        position: 'absolute', zIndex: '5', pointerEvents: 'none', display: 'none',
        background: `linear-gradient(${dir}, rgba(140,180,255,.38), rgba(140,180,255,0))`,
      });
      host.appendChild(m);
      this.marks[side] = m;
    }
    return true;
  }

  render() {
    const show = this.showAll || this.larger;
    if (!show) {
      if (this.el) this.el.style.display = 'none';
      if (this.marks) for (const m of Object.values(this.marks)) m.style.display = 'none';
      this._closeMenu();
      return;
    }
    if (!this._build()) return;
    const term = this.unit.terminalEl;
    const top = term.offsetTop, left = term.offsetLeft, w = term.offsetWidth, h = term.offsetHeight;
    this.el.textContent = chipText(this.view, { showAll: this.showAll });
    this.el.dataset.mode = this.showAll ? 'showall' : 'crop';
    this.el.style.display = '';
    const t = this.unit.terminal;
    const corner = chipCorner(t?.buffer?.active?.cursorY, t?.rows);
    this.el.dataset.corner = corner;
    if (corner === 'top') { this.el.style.top = `${top + 6}px`; this.el.style.bottom = ''; }
    else { this.el.style.top = `${top + h - 26}px`; this.el.style.bottom = ''; }
    const e = this.showAll ? {} : edges(this.view);
    const T = 5;
    const geo = {
      left: { left: left, top: top, width: T, height: h },
      right: { left: left + w - T, top: top, width: T, height: h },
      top: { left: left, top: top, width: w, height: T },
      bottom: { left: left, top: top + h - T, width: w, height: T },
    };
    for (const [side, m] of Object.entries(this.marks)) {
      const g = geo[side];
      Object.assign(m.style, { left: `${g.left}px`, top: `${g.top}px`, width: `${g.width}px`, height: `${g.height}px` });
      m.style.display = e[side] ? '' : 'none';
    }
    if (this.menu) this._placeMenu();
  }

  _toggleMenu() {
    if (this.menu) { this._closeMenu(); return; }
    const host = this._host();
    if (!host) return;
    const menu = document.createElement('div');
    menu.className = 'wt-pan-menu';
    Object.assign(menu.style, {
      position: 'absolute', right: '6px', zIndex: '7', display: 'flex', flexDirection: 'column',
      gap: '2px', padding: '4px', borderRadius: '10px', background: 'rgba(30,30,30,.94)',
      boxShadow: '0 2px 10px rgba(0,0,0,.4)', font: '13px/1.3 system-ui, -apple-system, sans-serif',
    });
    const item = (label, action, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.dataset.action = action;
      Object.assign(b.style, {
        textAlign: 'left', padding: '8px 12px', border: '0', borderRadius: '7px',
        color: '#eee', background: 'transparent', font: 'inherit', touchAction: 'manipulation',
      });
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); fn(); });
      menu.appendChild(b);
    };
    // Fit resizes the window for everyone: not offered on a read-only server.
    if (writeAuthority.allows(MSG_FIT)) item('Fit to phone', 'fit', () => this.fit());
    if (this.showAll) item('Back to normal size', 'normal', () => this.exitShowAll());
    else item('Show all', 'showall', () => this.enterShowAll());
    const stop = (e) => e.stopPropagation();
    for (const ev of ['touchstart', 'touchmove', 'touchend', 'mousedown', 'pointerdown']) menu.addEventListener(ev, stop);
    host.appendChild(menu);
    this.menu = menu;
    this._placeMenu();
    // A tap anywhere else closes it.
    this._outside = (e) => { if (!menu.contains(e.target) && e.target !== this.el) this._closeMenu(); };
    setTimeout(() => document.addEventListener('pointerdown', this._outside, true), 0);
  }

  _placeMenu() {
    if (!this.menu || !this.el) return;
    const chipTop = parseFloat(this.el.style.top) || 0;
    if (this.el.dataset.corner === 'top') { this.menu.style.top = `${chipTop + 26}px`; this.menu.style.bottom = ''; }
    else { this.menu.style.top = ''; this.menu.style.bottom = `${(this._host()?.clientHeight || 0) - chipTop + 4}px`; }
  }

  _closeMenu() {
    if (!this.menu) return;
    this.menu.remove();
    this.menu = null;
    if (this._outside) document.removeEventListener('pointerdown', this._outside, true);
    this._outside = null;
  }

  destroy() {
    this.endPan();
    this._closeMenu();
    this.el?.remove();
    if (this.marks) for (const m of Object.values(this.marks)) m.remove();
  }
}
