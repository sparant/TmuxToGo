// The way back to live output, for a view that is not showing it — the pure part
// and the button.
//
// Two states keep a view off the live screen, both entered by touch:
//
//   copy mode  a one-finger drag scrolled the pane back into its history (tmux
//              copy mode). Scrolling back to the bottom leaves it again (the
//              scroll enters it with `copy-mode -e`), but copy mode entered any
//              other way (a selection, the toolbar, a find) stays until left.
//   panned     a two-finger drag moved this client's crop of a window bigger
//              than it. tmux then shows that part of the window and stops
//              following the cursor, so output lands outside the view. The first
//              keystroke follows again (webtty/view.go unpanOnInput); without one
//              the view stays put — the report of 2026-11-16, cleared only by a
//              reload, because a fresh tmux client starts out following.
//
// The usual terminal rule applies to both: stay where the user put the view, but
// show a clear, touchable "Live ↓" that puts it back. It is drawn over the
// terminal, not in the toolbar, so a native host that hides the page's controls
// (hostControls) still has it. Typing goes live as well.
//
// The pure part is import-safe under node (test/back-to-live.test.mjs).

import { isLarger } from './terminal-pan.js';

// Whether the view is following the cursor or held by a pan (the server's `pan`
// flag on a TmuxViewInfo; only meaningful while the window is bigger).
export function isPanned(view) {
  return !!view && view.pan === true && isLarger(view);
}

// What the button shows. `touch`: a touch-first page or a native host — with a
// mouse, the toolbar's copy-mode pill and the keyboard already do this.
export function liveAffordance({ inCopyMode = false, view = null, touch = false } = {}) {
  const panned = isPanned(view);
  const copy = !!inCopyMode;
  const show = !!touch && (copy || panned);
  let why = '';
  if (copy && panned) why = 'Scrolled back and panned: show live output';
  else if (copy) why = 'Scrolled back: show live output';
  else if (panned) why = 'Panned away from the cursor: follow it again';
  return { show, copy, panned, label: 'Live ↓', why };
}

// The button over one TerminalUnit's terminal. `unit.goLive()` does the work.
export class LiveButton {
  constructor(unit, { touch = () => false } = {}) {
    this.unit = unit;
    this.touch = touch;
    this.el = null;
    this.state = liveAffordance();
  }

  _host() { return this.unit.terminalEl?.parentElement || null; }

  _build() {
    const host = this._host();
    if (!host || typeof document === 'undefined') return false;
    if (this.el && this.el.isConnected) return true;
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'wt-live-button';
    Object.assign(el.style, {
      position: 'absolute', zIndex: '8', padding: '8px 16px', border: '0',
      borderRadius: '18px', font: '600 14px/1.2 system-ui, -apple-system, sans-serif',
      color: '#fff', background: 'rgba(40,110,220,.92)', boxShadow: '0 2px 10px rgba(0,0,0,.45)',
      pointerEvents: 'auto', touchAction: 'manipulation', whiteSpace: 'nowrap',
      transform: 'translateX(-50%)', minHeight: '36px',
    });
    // Its own touches: never the terminal's gestures underneath.
    const stop = (e) => e.stopPropagation();
    for (const ev of ['touchstart', 'touchmove', 'touchend', 'mousedown', 'pointerdown']) el.addEventListener(ev, stop);
    el.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); this.unit.goLive?.(); });
    host.appendChild(el);
    this.el = el;
    return true;
  }

  render() {
    const unit = this.unit;
    this.state = liveAffordance({ inCopyMode: unit.inCopyMode, view: unit._pan?.view, touch: this.touch() });
    if (!this.state.show) { if (this.el) this.el.style.display = 'none'; return; }
    if (!this._build()) return;
    const term = unit.terminalEl;
    this.el.textContent = this.state.label;
    this.el.setAttribute('aria-label', this.state.why);
    this.el.title = this.state.why;
    this.el.dataset.copy = this.state.copy ? '1' : '';
    this.el.dataset.panned = this.state.panned ? '1' : '';
    this.el.style.left = `${term.offsetLeft + term.offsetWidth / 2}px`;
    this.el.style.top = `${term.offsetTop + Math.max(0, term.offsetHeight - 52)}px`;
    this.el.style.display = '';
  }

  destroy() { this.el?.remove(); this.el = null; }
}
