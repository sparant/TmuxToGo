// The floating "Capture" pill shown over a terminal while it is in copy mode.
// Tapping it opens the window's buffer as the read-only scrollback reader (the same
// path as the reader chord), focused. One pill per pane in copy mode. The pure
// parts (when to show, where to put it) are import-safe under node
// (test/capture-button.test.mjs).

export const CAPTURE_LABEL = 'Capture';
export const CAPTURE_GAP = 8;        // from the terminal's top and right edges
export const CAPTURE_MIN_H = 44;     // touch target height
export const CAPTURE_MIN_W = 72;

// Shown whenever this pane is in copy mode, and it is a live terminal with room.
export function captureVisible({ inCopyMode = false, width = 0, height = 0 } = {}) {
  return !!inCopyMode && width >= CAPTURE_MIN_W + 2 * CAPTURE_GAP && height >= CAPTURE_MIN_H + 2 * CAPTURE_GAP;
}

// Top-right of the terminal box {left, top, width, height} (the box is already clear
// of the host's insets and blocked rectangles). Returns {left, top, minHeight}.
export function capturePlace(box, { width = CAPTURE_MIN_W, touch = false } = {}) {
  const h = touch ? CAPTURE_MIN_H : 32;
  const w = Math.min(Math.max(width, CAPTURE_MIN_W), Math.max(CAPTURE_MIN_W, box.width - 2 * CAPTURE_GAP));
  return {
    left: Math.round(box.left + Math.max(CAPTURE_GAP, box.width - w - CAPTURE_GAP)),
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
    el.textContent = CAPTURE_LABEL;
    el.title = this.tip;
    el.setAttribute('aria-label', this.tip);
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
    const show = term && captureVisible({ inCopyMode: unit.inCopyMode, width: term.offsetWidth, height: term.offsetHeight });
    if (!show) { if (this.el) this.el.style.display = 'none'; return; }
    if (!this._build()) return;
    const touch = !!this.touch();
    this.el.style.display = '';
    this.el.style.minWidth = `${CAPTURE_MIN_W}px`;
    const p = capturePlace({ left: term.offsetLeft, top: term.offsetTop, width: term.offsetWidth, height: term.offsetHeight },
      { width: this.el.offsetWidth, touch });
    this.el.style.left = `${p.left}px`;
    this.el.style.top = `${p.top}px`;
    this.el.style.minHeight = `${p.minHeight}px`;
  }

  destroy() { this.el?.remove(); this.el = null; }
}
