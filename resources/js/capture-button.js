// The floating "Capture" pill shown over a terminal while it is in copy mode, and while a
// host's find searches its screen (worklist item 164: the find on a live window searches what
// is on screen; the pill is the way to search the whole scrollback).
// Tapping it opens the window's buffer as the read-only scrollback reader (the same
// path as the reader chord), focused, and starts a find in it at once (the host's find
// field where a host draws find, else the page's own). One pill per pane. The pure
// parts (when to show, where to put it) are import-safe under node
// (test/capture-button.test.mjs).

// Says what a tap does (item 183): it captures the window you are looking at, at once.
export const CAPTURE_LABEL = 'Capture current window now';
// While a find searches this screen the pill is the way to the whole buffer (item 164).
export const CAPTURE_FIND_LABEL = 'Find in capture';
export function captureLabel({ screenFind = false } = {}) { return screenFind ? CAPTURE_FIND_LABEL : CAPTURE_LABEL; }
// Narrow regions (item 192): the pill's visible label shortens so it does not cover the
// terminal's top lines; the full wording stays the spoken name and tooltip. Decided by the
// width of the terminal region, never the device.
export const CAPTURE_SHORT_LABEL = 'Capture now';
export const CAPTURE_FIND_SHORT_LABEL = 'Find';
export const CAPTURE_FULL_MIN_W = 600;   // region at least this wide: the full label
export const CAPTURE_SHORT_MIN_W = 260;  // narrower than this: the icon alone
// What the pill shows: {mode: 'full'|'short'|'icon', text} ('' for the icon).
export function captureShown({ screenFind = false, width = Infinity } = {}) {
  if (width >= CAPTURE_FULL_MIN_W) return { mode: 'full', text: captureLabel({ screenFind }) };
  if (width >= CAPTURE_SHORT_MIN_W) return { mode: 'short', text: screenFind ? CAPTURE_FIND_SHORT_LABEL : CAPTURE_SHORT_LABEL };
  return { mode: 'icon', text: '' };
}
export const CAPTURE_GAP = 8;        // from the terminal's top and right edges
export const CAPTURE_MIN_H = 44;     // touch target height
export const CAPTURE_MIN_W = 72;

// Shown whenever this pane is in copy mode or a host's find searches its screen, and it is a
// live terminal with room, and that terminal is the focused view (item 183): never while a
// capture view is focused, over this pane or anywhere else.
export function captureVisible({ inCopyMode = false, screenFind = false, focused = false, width = 0, height = 0 } = {}) {
  return !!focused && (!!inCopyMode || !!screenFind) && width >= CAPTURE_MIN_W + 2 * CAPTURE_GAP && height >= CAPTURE_MIN_H + 2 * CAPTURE_GAP;
}

// Whether `unit`, a live terminal, is the focused view. `focused`: the split's focused view
// (a live terminal or a capture view); a capture shown over the unit's pane is focused in its
// place, so a covered unit never is. With no split around it (`hasSplit` false) the one
// terminal there is is focused.
export function terminalFocused(unit, focused, { hasSplit = true } = {}) {
  if (!unit || unit.cover) return false;
  return hasSplit ? focused === unit : true;
}

// Top-right of the terminal box {left, top, width, height} (the box is already clear
// of the host's insets and blocked rectangles). Returns {left, top, minHeight}.
// `covers`: rects {left, top, width, height} in the SAME coordinates as `box` that
// float over its top-right (the sidebar overlay): the pill stays left of them.
export function capturePlace(box, { width = CAPTURE_MIN_W, touch = false, covers = [] } = {}) {
  const h = touch ? CAPTURE_MIN_H : 32;
  let right = box.left + box.width;
  for (const c of covers) {
    const overTop = c.top < box.top + CAPTURE_GAP + h && c.top + c.height > box.top + CAPTURE_GAP;
    if (overTop && c.left < right && c.left + c.width > box.left + box.width - CAPTURE_GAP - width) {
      right = Math.max(box.left + CAPTURE_MIN_W + 2 * CAPTURE_GAP, Math.min(right, c.left));
    }
  }
  const w = Math.min(Math.max(width, CAPTURE_MIN_W), Math.max(CAPTURE_MIN_W, right - box.left - 2 * CAPTURE_GAP));
  return {
    left: Math.round(box.left + Math.max(CAPTURE_GAP, right - box.left - w - CAPTURE_GAP)),
    top: Math.round(box.top + CAPTURE_GAP),
    minHeight: h,
  };
}

export class CaptureButton {
  constructor(unit, { touch = () => false, tip = '' } = {}) {
    this.unit = unit;
    this.touch = touch;
    this.tip = tip;
    this.el = null;
  }

  _host() { return this.unit.terminalEl?.parentElement || null; }

  _build() {
    const host = this._host();
    if (!host || typeof document === 'undefined') return false;
    if (this.el && this.el.isConnected) return true;
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'wt-capture-button';
    el.title = this.tip;
    el.setAttribute('aria-label', `${CAPTURE_LABEL}. ${this.tip}`);
    Object.assign(el.style, {
      position: 'absolute', zIndex: '8', padding: '6px 14px', border: '1px solid rgba(255,255,255,.28)',
      borderRadius: '18px', font: '600 14px/1.2 system-ui, -apple-system, sans-serif',
      color: '#fff', background: 'rgba(20,24,32,.62)', boxShadow: '0 2px 8px rgba(0,0,0,.35)',
      pointerEvents: 'auto', touchAction: 'manipulation', whiteSpace: 'nowrap', cursor: 'pointer',
    });
    const stop = (e) => e.stopPropagation();
    for (const ev of ['touchstart', 'touchmove', 'touchend', 'mousedown', 'pointerdown']) el.addEventListener(ev, stop);
    el.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); this.unit.onCaptureRequest?.(this.unit); });
    host.appendChild(el);
    this.el = el;
    return true;
  }

  render() {
    const unit = this.unit;
    const term = unit.terminalEl;
    const mgr = unit.manager;
    const focused = terminalFocused(unit, mgr?.focusedView, { hasSplit: !!mgr });
    const show = term && captureVisible({ inCopyMode: unit.inCopyMode, screenFind: !!unit.screenFind, focused, width: term.offsetWidth, height: term.offsetHeight });
    if (!show) { if (this.el) this.el.style.display = 'none'; clearInterval(this._tick); this._tick = null; return; }
    if (!this._build()) return;
    const touch = !!this.touch();
    this.el.style.display = '';
    const label = captureLabel({ screenFind: !!unit.screenFind });
    const shown = captureShown({ screenFind: !!unit.screenFind, width: term.offsetWidth });
    const key = `${shown.mode}|${shown.text}`;
    if (this._key !== key) {
      this._key = key;
      if (shown.mode === 'icon') {
        this.el.textContent = '';
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '20'); svg.setAttribute('height', '20');
        svg.setAttribute('aria-hidden', 'true'); svg.style.display = 'block';
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', 'M4 8h3l2-3h6l2 3h3v11H4z M12 10a3.5 3.5 0 1 0 0 7a3.5 3.5 0 0 0 0-7z');
        path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor');
        path.setAttribute('stroke-width', '1.8'); path.setAttribute('stroke-linejoin', 'round');
        svg.appendChild(path); this.el.appendChild(svg);
      } else {
        this.el.textContent = shown.text;
      }
    }
    // Its spoken name starts with the full wording, whatever shows.
    const aria = `${label}. ${this.tip}`;
    if (this.el.getAttribute('aria-label') !== aria) this.el.setAttribute('aria-label', aria);
    this.el.dataset.mode = shown.mode;
    this.el.style.minWidth = `${shown.mode === 'icon' ? CAPTURE_MIN_H : CAPTURE_MIN_W}px`;
    this.el.style.padding = shown.mode === 'icon' ? '6px 10px' : '6px 14px';
    // Overlays floating over the page (the sidebar overlay), in the host's coordinates.
    const hr = this._host().getBoundingClientRect();
    const covers = [...document.querySelectorAll('webtmux-sidebar.overlay')].map((n) => n.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0)
      .map((r) => ({ left: r.left - hr.left, top: r.top - hr.top, width: r.width, height: r.height }));
    const p = capturePlace({ left: term.offsetLeft, top: term.offsetTop, width: term.offsetWidth, height: term.offsetHeight },
      { width: this.el.offsetWidth, touch, covers });
    // The overlay opens and closes without the terminal resizing: look again.
    if (!this._tick) this._tick = setInterval(() => this.render(), 600);
    this.el.style.left = `${p.left}px`;
    this.el.style.top = `${p.top}px`;
    this.el.style.minHeight = `${p.minHeight}px`;
  }

  destroy() { clearInterval(this._tick); this._tick = null; this.el?.remove(); this.el = null; }
}
