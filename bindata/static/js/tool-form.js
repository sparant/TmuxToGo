// A tool's form as a surface of its own: Save Buffer, Transfer Files, the scrollback buffer, find
// in the scrollback, the split chooser — shown WITHOUT the toolbar's tray of buttons.
//
// Why (iPhone app, 2026-11-17): the app lists the page's tools natively (host bridge
// *Settings*, group `tools`), and choosing "Scrollback buffer" or "Save Buffer" or "Transfer Files"
// brought up the page's toolbar tray with the form hanging from it, "with no obvious
// way to dismiss it". The tray's buttons are the same tools the app's menu lists, so
// it is never needed there: the form alone is shown. On a touch screen without a host
// the forms open the same way from the tray, so there is always a visible way out.
//
// THE RULES (as the item menu's, item-menu.js, which this follows):
//   • It is always wholly on screen: laid out by menu-place.js (formLayout) in the area
//     left by the on-screen keyboard, the host's insets and its blocked rectangles — a
//     sheet along the bottom on a narrow screen or when nothing in the page anchors it,
//     a popup beside the tray button on a wide one. The header (title, ×) stays put and
//     the form scrolls inside when even that does not fit. Laid out again whenever the
//     visible area changes (a rotation, the keyboard coming up for one of its fields).
//   • It closes by its × (44 pt), a tap outside it (swallowed, so it selects nothing
//     under the finger), Escape, or choosing the same tool again. Closing gives the
//     keyboard back: a field of the form that had it lets go (a host's inputTarget
//     returns to the terminal).
//   • It does not take the keyboard by itself: a field takes it when tapped.
//   • It lives in a layer of its own on <body> (z above everything the page draws), so
//     no component's box, scroll area or stacking can clip or cover it. The form's
//     markup is the toolbar's own (Lit templates, the toolbar's handlers and state),
//     rendered into the layer with the toolbar's stylesheets adopted, so the form in
//     the tray and the form here are one form.
import { render, nothing, css, unsafeCSS, adoptStyles } from 'lit';
import { menuArea, formLayout, ROW_H } from './menu-place.js';

const LAYER_CSS = `
  :host { all: initial; }
  .layer { position: fixed; inset: 0; z-index: 2147482900; display: none; }
  .layer.show { display: block; }
  .scrim { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.42); }
  .panel {
    position: fixed;
    box-sizing: border-box;
    display: flex; flex-direction: column;
    overflow: hidden;
    border-radius: 14px;
    background: var(--wt-c-0b1020, #0b1020);
    border: 1px solid var(--wt-c-4a9eff, #4a9eff);
    box-shadow: 0 12px 36px rgba(0, 0, 0, 0.55);
    color: var(--wt-c-e8eefc, #e8eefc);
    font: 13px/1.35 Menlo, Monaco, "Courier New", monospace;
    text-align: left;
    -webkit-text-size-adjust: 100%;
  }
  .head {
    flex: 0 0 auto;
    display: flex; align-items: center; gap: 6px;
    min-height: ${ROW_H + 8}px;
    padding: 4px 4px 4px 16px;
    box-sizing: border-box;
    border-bottom: 1px solid var(--wt-c-0f3460, #0f3460);
  }
  .ftitle {
    flex: 1 1 auto; min-width: 0;
    font: 600 17px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    color: var(--wt-c-ffffff, #fff);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .fclose {
    flex: 0 0 auto;
    width: ${ROW_H}px; height: ${ROW_H}px;
    display: inline-flex; align-items: center; justify-content: center;
    padding: 0; border: none; border-radius: 50%;
    background: none; color: inherit; cursor: pointer;
    -webkit-tap-highlight-color: transparent; touch-action: manipulation;
  }
  .fclose span {
    width: 30px; height: 30px; border-radius: 50%;
    display: inline-flex; align-items: center; justify-content: center;
    background: var(--wt-c-0f3460, #0f3460);
    color: var(--wt-c-cfd8f0, #cfd8f0);
    font: 20px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  }
  .fclose:active span { background: var(--wt-c-2c5a94, #2c5a94); }
  .fbody {
    flex: 1 1 auto; min-height: 0;
    overflow-y: auto; overscroll-behavior: contain;
    -webkit-overflow-scrolling: touch;
    padding: 8px;
  }
  /* The toolbar's dropdowns, in the sheet: the same markup and styles, without their
     hanging position (they were placed under their tray button). */
  .in-sheet {
    position: static !important;
    inset: auto !important;
    width: auto !important;
    min-width: 0 !important;
    max-width: none !important;
    max-height: none !important;
    overflow: visible !important;
    margin: 0 !important;
    padding: 0 !important;
    border: 0 !important;
    box-shadow: none !important;
    background: transparent !important;
  }
  /* A text field at 16 px: smaller, and iOS zooms the page in when it takes focus. */
  .fbody input[type="text"], .fbody input:not([type]) { font-size: 16px !important; }
  .find-sheet .find { display: flex; width: 100%; height: 44px; }
  .find-sheet .find-q { flex: 1 1 auto; width: auto; }
  .find-sheet .find-b { min-width: 36px; height: 36px; }
  .find-sheet .find-menu { position: static; width: auto; max-height: none; margin-top: 8px; box-shadow: none; }
`;

const LAYER_STYLES = css`${unsafeCSS(LAYER_CSS)}`;

// The host's insets and blocked rectangles (host bridge profile), when there is a host.
function hostGeometry() {
  try {
    const p = window.webtmuxHost?.getProfile?.();
    if (p) return { insets: p.insets || null, blocked: Array.isArray(p.blocked) ? p.blocked : [] };
  } catch { /* no host */ }
  return { insets: null, blocked: [] };
}

// The focused element through shadow roots.
function deepActive(root) {
  let el = root?.activeElement || null;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

export class FormSheet {
  // `styles`: the CSSResults of the component whose templates are shown (its
  // `elementStyles`). `onDismiss(key)`: the × , an outside tap or Escape asked to
  // close the form `key`; the owner closes it (and then calls hide()).
  constructor({ styles = [], onDismiss = () => {} } = {}) {
    this._styles = styles;
    this._onDismiss = onDismiss;
    this._layer = null;
    this._key = null;
    this._anchor = null;
    this._wantW = 360;
    this._listening = false;
    this._onOutside = (e) => this._handleOutside(e);
    this._onKey = (e) => this._handleKey(e);
    this._onRelayout = () => this._layout();
  }

  get open() { return !!this._key; }
  /** Which form is shown ('save', 'history', 'find', 'split'), or null. */
  get key() { return this._key; }
  /** The layer's shadow root (the form's fields live there), or null. */
  get root() { return this._layer?.shadowRoot || null; }
  /** The layer element on <body> — for drivers and tests. */
  get layer() { return this._layer; }

  _ensureLayer() {
    if (this._layer?.isConnected) return this._layer;
    const el = document.createElement('div');
    el.setAttribute('data-wt-toolform', '');
    const root = el.attachShadow({ mode: 'open' });
    // The component's styles first, the layer's last (they win at equal specificity).
    adoptStyles(root, [...this._styles, LAYER_STYLES]);
    const layer = document.createElement('div');
    layer.className = 'layer';
    layer.innerHTML = '<div class="scrim"></div><div class="panel" role="dialog" aria-modal="true">'
      + '<div class="head"><div class="ftitle"></div>'
      + '<button type="button" class="fclose" aria-label="Close"><span>×</span></button></div>'
      + '<div class="fbody"></div></div>';
    root.appendChild(layer);
    layer.querySelector('.fclose').addEventListener('click', (e) => {
      e.stopPropagation();
      if (this._key) this._onDismiss(this._key);
    });
    // The scrim answers taps (the press outside is handled on the window, below). A
    // browser that moves a tap onto the nearest element that answers one (Chrome's
    // touch adjustment) otherwise moved a tap on the scrim beside the panel onto the
    // panel, and the form stayed open. Under xterm 5 the terminal behind the scrim
    // answered, which kept the tap where it was; xterm 6's does not.
    layer.querySelector('.scrim').addEventListener('click', () => {});
    document.body.appendChild(el);
    this._layer = el;
    return el;
  }

  /**
   * Show (or refresh) the form `key` with `content` (a Lit template) under `title`.
   * `anchor`: the tray button that opened it, or null (a sheet). Called on every render
   * of the owner while the form is open, so the form follows its state.
   */
  show({ key, title = '', content = nothing, anchor = null, wantW = 360 } = {}) {
    if (!key || typeof document === 'undefined') return false;
    const layer = this._ensureLayer();
    const root = layer.shadowRoot;
    const fresh = this._key !== key;
    this._key = key;
    this._anchor = anchor;
    this._wantW = wantW;
    root.querySelector('.ftitle').textContent = title || '';
    root.querySelector('.panel').dataset.form = key;
    render(content, root.querySelector('.fbody'), { host: this });
    root.querySelector('.layer').classList.add('show');
    layer.setAttribute('data-form', key);
    if (fresh) root.querySelector('.fbody').scrollTop = 0;
    this._layout();
    if (!this._listening) {
      this._listening = true;
      // From the next frame: the tap that opened the form is still going.
      requestAnimationFrame(() => {
        if (!this.open || !this._listening) return;
        window.addEventListener('pointerdown', this._onOutside, true);
        window.addEventListener('keydown', this._onKey, true);
        window.addEventListener('resize', this._onRelayout);
        window.visualViewport?.addEventListener?.('resize', this._onRelayout);
        window.visualViewport?.addEventListener?.('scroll', this._onRelayout);
      });
    }
    return true;
  }

  /** Close the surface. A field of it that has the keyboard lets go of it first. */
  hide() {
    if (!this._key && !this._listening) return;
    const root = this._layer?.shadowRoot;
    if (root) {
      const el = deepActive(root);
      if (el && typeof el.blur === 'function') el.blur();
      root.querySelector('.layer')?.classList.remove('show');
      render(nothing, root.querySelector('.fbody'), { host: this });
      this._layer.removeAttribute('data-form');
    }
    this._key = null;
    this._anchor = null;
    if (this._listening) {
      this._listening = false;
      window.removeEventListener('pointerdown', this._onOutside, true);
      window.removeEventListener('keydown', this._onKey, true);
      window.removeEventListener('resize', this._onRelayout);
      window.visualViewport?.removeEventListener?.('resize', this._onRelayout);
      window.visualViewport?.removeEventListener?.('scroll', this._onRelayout);
    }
  }

  dispose() {
    this.hide();
    this._layer?.remove();
    this._layer = null;
  }

  // Lay the panel out in what can be seen and touched right now (menu-place.js).
  _layout() {
    const root = this._layer?.shadowRoot;
    if (!root || !this._key) return;
    const panel = root.querySelector('.panel');
    const vv = window.visualViewport;
    const { insets, blocked } = hostGeometry();
    const area = menuArea({
      viewport: { width: window.innerWidth, height: window.innerHeight },
      visual: vv ? { left: vv.offsetLeft, top: vv.offsetTop, width: vv.width, height: vv.height } : null,
      insets, blocked,
    });
    const a = this._anchor?.isConnected ? this._anchor.getBoundingClientRect() : null;
    const anchor = a && a.width ? a : null;
    // The width first (it decides the height), then the measured height.
    const first = formLayout({ area, anchor, wantW: this._wantW, height: 0 });
    panel.style.width = `${first.width}px`;
    panel.style.maxHeight = `${Math.max(0, Math.floor(area.height))}px`;
    panel.style.left = `${first.left}px`;
    panel.style.top = `${Math.round(area.top)}px`;
    const box = formLayout({ area, anchor, wantW: this._wantW, height: panel.offsetHeight });
    panel.dataset.mode = box.mode;
    panel.style.left = `${box.left}px`;
    panel.style.top = `${box.top}px`;
    panel.style.maxHeight = `${Math.max(0, Math.floor(area.bottom - box.top))}px`;
  }

  _handleOutside(e) {
    const panel = this._layer?.shadowRoot?.querySelector('.panel');
    if (panel && e.composedPath().includes(panel)) return;
    e.preventDefault();
    e.stopPropagation();
    const key = this._key;
    if (key) this._onDismiss(key);
    // Eat the click that follows the swallowed press (see confirm-popup.js).
    let timer = null;
    const stop = () => { window.removeEventListener('click', eat, true); clearTimeout(timer); };
    const eat = (ev) => { ev.preventDefault(); ev.stopPropagation(); stop(); };
    window.addEventListener('click', eat, true);
    timer = setTimeout(stop, 700);
  }

  _handleKey(e) {
    if (e.key !== 'Escape' || !this._key) return;
    e.preventDefault();
    e.stopPropagation();
    this._onDismiss(this._key);
  }
}
