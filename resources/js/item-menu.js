// The item menu — what a "⋯" on a touch screen opens: one item's actions, in words,
// as full-size rows. The pattern and why it is the touch form of the hover controls:
// item-actions.js.
//
// Same shape as the confirm popup (confirm-popup.js) and the hint (tooltip.js): drop
// ITEM_MENU_CSS into the component's `static styles`, put <div class="wt-imenu"></div>
// in its render(), hold one ItemMenu per component, and draw a `.wt-more` button on
// each item (the CSS shows it only on a touch screen). The menu's contents are built
// imperatively, so a Lit re-render (the sidebar's 500 ms layout push) cannot orphan an
// open menu.
//
// THE RULES.
//   • A row acts and closes the menu. A destructive row (an unpin, a remove, a kill)
//     sits last, red, after a rule; one that already asks first (killing a window or a
//     session, clearing the strip) still asks, anchored at the "⋯" it came from.
//   • A tap anywhere else, Escape, or scrolling what the item lives in closes the menu
//     and does nothing else: the outside press is swallowed, as the confirm popup's is,
//     so closing it never also selects whatever was under the finger.
//   • It never takes the keyboard focus: on the phone that would put the on-screen
//     keyboard down under the terminal it was typing into.
import { css } from 'lit';
import { placePopup } from './popup-place.js';
import { orderActions } from './item-actions.js';

// The media query is item-actions.js TOUCH_MEDIA, written out (css`` takes no values).
export const ITEM_MENU_CSS = css`
  .wt-more {
    display: none;
    box-sizing: border-box;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    font: 700 16px/1 Menlo, Monaco, "Courier New", monospace;
    letter-spacing: 0;
    opacity: 0.7;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    touch-action: manipulation;
  }
  .wt-more:active, .wt-more.open { opacity: 1; }
  @media (hover: none), (pointer: coarse) {
    .wt-more { display: inline-flex; }
  }

  .wt-imenu {
    position: fixed;
    /* With the confirm popup: above the sidebar and the preview, below Exposé. */
    z-index: 185;
    display: none;
    box-sizing: border-box;
    min-width: 200px;
    max-width: min(320px, calc(100vw - 16px));
    max-height: calc(100vh - 16px);
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 4px;
    border-radius: 8px;
    background: var(--wt-c-16213e, #16213e);
    border: 1px solid var(--wt-c-2c5a94, #2c5a94);
    box-shadow: 0 8px 26px rgba(0, 0, 0, 0.55);
    color: var(--wt-c-eaf0ff, #eaf0ff);
    font: 14px/1.3 Menlo, Monaco, "Courier New", monospace;
    text-align: left;
    white-space: normal;
  }
  .wt-imenu.show { display: block; }
  .wt-imenu .wt-imenu-title {
    padding: 6px 10px 4px;
    color: var(--wt-c-9fc4ff, #9fc4ff);
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .wt-imenu .wt-imenu-item {
    display: flex;
    align-items: center;
    gap: 8px;
    box-sizing: border-box;
    width: 100%;
    min-height: 44px;
    padding: 6px 10px;
    border: none;
    border-radius: 6px;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    touch-action: manipulation;
  }
  .wt-imenu .wt-imenu-item:active,
  .wt-imenu .wt-imenu-item:hover { background: var(--wt-c-0f3460, #0f3460); }
  .wt-imenu .wt-imenu-item .wt-imenu-mark { width: 14px; flex: 0 0 auto; color: var(--wt-c-37d17a, #37d17a); }
  .wt-imenu .wt-imenu-item[disabled] { cursor: default; opacity: 0.6; background: none; }
  .wt-imenu .wt-imenu-item.danger { color: var(--wt-c-f3a7b4, #f3a7b4); }
  .wt-imenu .wt-imenu-item.danger:active,
  .wt-imenu .wt-imenu-item.danger:hover { background: var(--wt-c-e94560, #e94560); color: var(--wt-c-ffffff, #fff); }
  .wt-imenu .wt-imenu-sep {
    height: 1px;
    margin: 4px 6px;
    background: var(--wt-c-2c5a94, #2c5a94);
  }
`;

export class ItemMenu {
  // `host` is the LitElement whose renderRoot holds the .wt-imenu element.
  constructor(host) {
    this.host = host;
    this._anchor = null;
    this._onOutside = (e) => this._handleOutside(e);
    this._onKey = (e) => this._handleKey(e);
    // A scroll closes the menu only when it moved the "⋯": terminals scroll their own
    // viewports all the time, and that must not take a menu away under the finger.
    this._onScroll = () => {
      const r = this._anchor?.getBoundingClientRect?.();
      if (!r || !this._at || Math.abs(r.left - this._at.left) > 2 || Math.abs(r.top - this._at.top) > 2) this.close();
    };
    this._onResize = () => this.close();
    this._listening = false;
  }

  get open() { return !!this._anchor; }

  /** Is the menu open for this anchor (the "⋯" that opened it)? */
  openFor(anchor) { return !!anchor && this._anchor === anchor; }

  _el() { return this.host?.renderRoot?.querySelector('.wt-imenu'); }

  /**
   * Open at `anchor` with `actions` (item-actions.js orderActions puts them in order).
   * `title` names the item. Each action's run(anchor) is called after the menu closes.
   * Opening again on the anchor that is open closes it instead (the "⋯" toggles).
   */
  show(anchor, { title = '', actions = [] } = {}) {
    const el = this._el();
    if (!el || !anchor) return false;
    if (this._anchor === anchor) { this.close(); return false; }
    this.close();
    const items = orderActions(actions);
    if (!items.length) return false;
    this._anchor = anchor;
    anchor.classList?.add('open');
    this._build(el, title, items, anchor);
    el.classList.add('show');
    this._position(el, anchor);
    const r = anchor.getBoundingClientRect();
    this._at = { left: r.left, top: r.top };
    // Listen from the next frame: the tap that opened the menu is still going.
    requestAnimationFrame(() => {
      if (!this.open || this._listening) return;
      this._listening = true;
      window.addEventListener('pointerdown', this._onOutside, true);
      window.addEventListener('keydown', this._onKey, true);
      window.addEventListener('scroll', this._onScroll, true);
      window.addEventListener('resize', this._onResize);
    });
    return true;
  }

  close() {
    this._anchor?.classList?.remove('open');
    this._anchor = null;
    const el = this._el();
    if (el) { el.classList.remove('show'); el.textContent = ''; }
    if (!this._listening) return;
    this._listening = false;
    window.removeEventListener('pointerdown', this._onOutside, true);
    window.removeEventListener('keydown', this._onKey, true);
    window.removeEventListener('scroll', this._onScroll, true);
    window.removeEventListener('resize', this._onResize);
  }

  dispose() { this.close(); }

  // ---- internals ------------------------------------------------------------------

  _build(el, title, items, anchor) {
    el.textContent = '';
    el.setAttribute('role', 'menu');
    // No focus moves into the menu (see the header): a press inside keeps it where it was.
    el.onmousedown = (e) => e.preventDefault();
    if (title) {
      const t = document.createElement('div');
      t.className = 'wt-imenu-title';
      t.textContent = title;
      el.appendChild(t);
    }
    for (const a of items) {
      if (a.sep) {
        const s = document.createElement('div');
        s.className = 'wt-imenu-sep';
        el.appendChild(s);
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `wt-imenu-item${a.danger ? ' danger' : ''}`;
      b.setAttribute('role', a.checked !== undefined ? 'menuitemcheckbox' : 'menuitem');
      if (a.checked !== undefined) b.setAttribute('aria-checked', a.checked ? 'true' : 'false');
      if (a.key) b.dataset.action = a.key;
      if (a.disabled) b.disabled = true;
      if (a.checked !== undefined) {
        const m = document.createElement('span');
        m.className = 'wt-imenu-mark';
        m.textContent = a.checked ? '✓' : '';
        b.appendChild(m);
      }
      const l = document.createElement('span');
      l.textContent = a.label;
      b.appendChild(l);
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        if (a.disabled) return;
        this.close();
        a.run?.(anchor);
      });
      el.appendChild(b);
    }
  }

  // Under the "⋯", right-aligned, kept inside the host when it fits (popup-place.js).
  _position(el, anchor) {
    const host = this.host?.getBoundingClientRect?.();
    const { left, top } = placePopup(
      anchor.getBoundingClientRect(),
      { width: el.offsetWidth, height: el.offsetHeight },
      {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        align: 'right',
        bounds: host && host.width > 0 ? { left: host.left, right: host.right } : null,
      },
    );
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }

  _handleOutside(e) {
    const el = this._el();
    if (!el) { this.close(); return; }
    if (e.composedPath().includes(el)) return;
    e.preventDefault();
    e.stopPropagation();
    this.close();
    // Eat the click that follows the swallowed press (see confirm-popup.js).
    let timer = null;
    const stop = () => { window.removeEventListener('click', eat, true); clearTimeout(timer); };
    const eat = (ev) => { ev.preventDefault(); ev.stopPropagation(); stop(); };
    window.addEventListener('click', eat, true);
    timer = setTimeout(stop, 700);
  }

  _handleKey(e) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    this.close();
  }
}
