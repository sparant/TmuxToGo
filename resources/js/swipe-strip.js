// The vertical swipe's strip: the session's windows stacked on one tall page, drawn over the
// terminal while the fingers (and a flick's momentum) move it. Each page is a read-only
// xterm of the live terminal's size showing that window's capture (capture-cache.js), so a
// page looks as the terminal does, Smart text included (prose-wiring.js, item 306: the same
// switch and each window's application override), so a page slides in as it will settle. A
// page's prose is drawn within xterm's own render of it: never a frame of waiting, and the
// swipe never waits for a page. The live terminal is not touched until the strip has
// settled (terminal-unit.js commits it); the maths is two-finger-swipe.js.
import { Terminal } from '@xterm/xterm';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { CaptureCache } from './capture-cache.js';
import { attachProse, capturePlan } from './prose-wiring.js';
import { chooseEntry, entryKey, needsDraw } from './strip-entry.js';
import { rubber, settleIndex, settleMs } from './two-finger-swipe.js';

export class SwipeStrip {
  // host: the element the strip covers (the terminal's container); windows: [{id, name}];
  // live: the live xterm (size, font, theme are copied); start: index of the window on screen.
  // appOf(windowId) -> its application key or null; layer() -> the server's applications.
  constructor({ host, windows, cache, live, start, appOf = () => null, layer = () => null }) {
    this._appOf = appOf;
    this._layer = layer;
    // The cursor on screen as the swipe began: the start window's page keeps its typing block.
    const b = live.buffer?.active;
    this._cursor = b && !live._core?.coreService?.isCursorHidden
      ? { x: b.cursorX, y: b.cursorY + b.baseY - b.viewportY } : null;
    this.host = host;
    this.windows = windows;
    this.cache = cache;
    this.live = live;
    this.start = start;     // the window the live terminal shows
    this.index = start;     // where the strip rests or is heading
    const r = host.getBoundingClientRect();
    this.pageH = r.height;
    this.y = -start * this.pageH;   // the raw position (px; see rubber())
    this.y0 = this.y;
    this.pages = new Map();
    this.el = document.createElement('div');
    this.el.className = 'ttg-feed';
    this.el.style.cssText = 'position:absolute;inset:0;overflow:hidden;z-index:50;'
      + 'background:' + (live.options?.theme?.background || '#000') + ';touch-action:none;';
    this.strip = document.createElement('div');
    this.strip.className = 'ttg-feed-strip';
    this.strip.style.cssText = 'position:absolute;left:0;right:0;top:0;will-change:transform;';
    this.el.appendChild(this.strip);
    windows.forEach((w, i) => {
      const page = document.createElement('div');
      page.className = 'ttg-feed-page';
      page.dataset.window = w.id;
      page.style.cssText = `position:absolute;left:0;right:0;top:${i * this.pageH}px;height:${this.pageH}px;overflow:hidden;`;
      this.strip.appendChild(page);
      this.pages.set(i, { el: page, term: null });
    });
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    host.appendChild(this.el);
    this._draw(this.y, 0);
    this._fill();
    this._onEnd = null;
    if (cache?.addEventListener) {
      this._capListener = () => this._onCapture();
      cache.addEventListener('update', this._capListener);
    }
    this._request();
  }

  // The windows' pages near the viewport get their picture (xterm is the cost).
  _fill() {
    const first = Math.floor(-this.y / this.pageH) - 1, last = Math.ceil(-this.y / this.pageH + 1);
    for (let i = Math.max(0, first); i <= Math.min(this.windows.length - 1, last); i++) {
      const p = this.pages.get(i);
      if (!p || p.term) continue;
      p.term = true;
      this._paint(i);
    }
  }

  // Draw window i's page from its latest capture of any age (a label only when it has none).
  _paint(i) {
    const p = this.pages.get(i), w = this.windows[i];
    const entry = chooseEntry(this.cache, w.id);
    if (!entry) { if (!p.labelEl) p.labelEl = this._label(p.el, w.name); return; }
    if (!needsDraw(p.key, entry)) return;
    if (p.labelEl) { p.labelEl.remove(); p.labelEl = null; }
    if (!p.xterm) {
      const o = this.live.options;
      p.xterm = new Terminal({
        cols: this.live.cols, rows: this.live.rows,
        fontSize: o.fontSize, fontFamily: o.fontFamily, fontWeight: o.fontWeight, fontWeightBold: o.fontWeightBold,
        letterSpacing: o.letterSpacing, lineHeight: o.lineHeight, minimumContrastRatio: o.minimumContrastRatio,
        theme: o.theme, scrollback: 0, disableStdin: true,
        cursorStyle: 'bar', cursorInactiveStyle: 'none', allowProposedApi: true,
      });
      try { p.xterm.loadAddon(new Unicode11Addon()); p.xterm.unicode.activeVersion = '11'; } catch (e) { /* default widths */ }
      p.xterm.open(p.el);
      const term = p.xterm;
      p.prose = attachProse(term, { plan: () => capturePlan({ cols: term.cols, rows: term.rows, layer: this._layer(),
        app: this._appOf(w.id), cursor: i === this.start ? this._cursor : null }) });
      p.tag = this._tag(p.el, w.name);
    }
    p.xterm.write('\x1b[H\x1b[2J');
    p.xterm.write(CaptureCache.decodeAnsi(entry));
    p.key = entryKey(entry);
  }

  // A capture arrived: redraw the pages already drawn that now have a newer one.
  _onCapture() {
    for (const [i, p] of this.pages) if (p.term) this._paint(i);
  }

  // Pages near the viewport ask for fresh captures (the cache's own debounce and hashes apply).
  _request() {
    const c = Math.round(-this.y / this.pageH);
    const ids = [];
    for (let i = Math.max(0, c - 2); i <= Math.min(this.windows.length - 1, c + 2); i++) ids.push(this.windows[i].id);
    try { this.cache?.request(ids); } catch (e) {}
  }

  _tag(el, text) {
    const d = document.createElement('div');
    d.textContent = text || '';
    d.style.cssText = 'position:absolute;right:4px;top:2px;max-width:60%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;'
      + 'pointer-events:none;z-index:2;font:10px var(--ttg-ui-font);color:#ccc;background:rgba(0,0,0,.45);padding:0 4px;border-radius:3px;opacity:.7;';
    el.appendChild(d);
    return d;
  }

  _label(el, text) {
    const d = document.createElement('div');
    d.textContent = text || '';
    d.style.cssText = 'position:absolute;left:0;right:0;top:45%;text-align:center;opacity:.5;font:14px var(--ttg-ui-font);color:#999;';
    el.appendChild(d);
    return d;
  }

  _draw(y, ms, ease = 'cubic-bezier(.2,.8,.2,1)') {
    this.strip.style.transition = ms ? `transform ${ms}ms ${ease}` : 'none';
    this.strip.style.transform = `translate3d(0,${y.toFixed(2)}px,0)`;
  }

  // The strip's position on screen right now (an animation in flight included).
  currentY() {
    const m = new DOMMatrix(getComputedStyle(this.strip).transform);
    return m.m42;
  }

  // A gesture takes hold: stop any animation where it is.
  begin() {
    this.cancelSettle();
    this.y = this.currentY();
    this._draw(this.y, 0);
    this.y0 = this.y;
  }

  // The window the strip is nearest to now (clamped to the ends).
  nearest() {
    return Math.max(0, Math.min(this.windows.length - 1, Math.round(-this.y / this.pageH)));
  }

  // The fingers have moved `travel` px (signed) since begin().
  move(travel) {
    this.y = this.y0 + travel;
    this._draw(rubber(this.y, this.windows.length, this.pageH), 0);
    this._fill();
  }

  // The fingers lifted at `velocity` px/ms (signed along y): snap. `onSettled(index)` runs when
  // the animation ends (transitionend; at once when there is nothing to move).
  release(velocity, onSettled) {
    const idx = settleIndex({ y0: this.y0, y: this.y, velocity, pageH: this.pageH, count: this.windows.length });
    this.index = idx;
    const target = -idx * this.pageH;
    const shown = this.currentY();
    this._fill();
    this.y = target;
    this._done = () => { this._done = null; onSettled(idx); };
    if (Math.abs(shown - target) < 0.5) { this._draw(target, 0); this._done(); return idx; }
    const ms = settleMs(shown, idx, this.pageH, velocity);
    // The pages the strip passes on the way get their pictures too.
    for (let i = Math.min(idx, Math.round(-shown / this.pageH)); i <= Math.max(idx, Math.round(-shown / this.pageH)); i++) {
      this.y = -i * this.pageH; this._fill();
    }
    this.y = target;
    this._onEnd = (e) => { if (e.target === this.strip && e.propertyName === 'transform') { this._clearEnd(); this._done?.(); } };
    this.strip.addEventListener('transitionend', this._onEnd);
    this.strip.addEventListener('transitioncancel', this._onEnd);
    this._draw(target, ms);
    return idx;
  }

  _clearEnd() {
    if (!this._onEnd) return;
    this.strip.removeEventListener('transitionend', this._onEnd);
    this.strip.removeEventListener('transitioncancel', this._onEnd);
    this._onEnd = null;
  }

  // Abandon an animation in flight (a new gesture caught the strip).
  cancelSettle() { this._clearEnd(); this._done = null; }

  destroy() {
    this._clearEnd();
    if (this._capListener) this.cache.removeEventListener('update', this._capListener);
    for (const p of this.pages.values()) { try { p.prose?.dispose(); p.xterm?.dispose?.(); } catch (e) {} }
    this.el.remove();
  }
}
