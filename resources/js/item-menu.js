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
//   • It is always wholly on screen and tappable (menu-place.js): laid out in the area
//     left by the keyboard, the host's insets and its blocked rectangles — a popup by
//     its "⋯" where there is room, a sheet along the bottom on a narrow screen, a grid
//     of buttons on a short one — with the header (the item's name, the close button)
//     fixed and the rows scrolling inside when even that does not fit. It is drawn in a
//     layer of its own on <body>, over a dimming scrim, so no component's box, scroll
//     area or stacking can clip or cover it.
import { css } from 'lit';
import { orderActions, headerX } from './item-actions.js';
import { menuArea, menuLayout, ROW_H } from './menu-place.js';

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
  /* It must read as a button (2026-11-17: "the 3 dots dont seem to be something i can
     click on"): the glyph sits on a visible pill, centred in the 44 px target the
     component gives it. */
  /* :where() — no specificity, so a component that positions its "⋯" (absolute, over a
     row's edge) keeps its own position; the pill only needs SOME positioned box. */
  :where(.wt-more) { position: relative; }
  .wt-more { isolation: isolate; opacity: 1; color: var(--wt-c-cfd8f0, #cfd8f0); }
  .wt-more::after {
    content: '';
    position: absolute;
    left: 50%; top: 50%;
    width: 34px; height: 26px;
    max-width: 100%; max-height: 100%;
    transform: translate(-50%, -50%);
    box-sizing: border-box;
    border-radius: 8px;
    border: 1px solid var(--wt-c-2c5a94, #2c5a94);
    background: var(--wt-c-0f3460, #0f3460);
    z-index: -1;
  }
  .wt-more:active::after, .wt-more.open::after { background: var(--wt-c-2c5a94, #2c5a94); border-color: var(--wt-c-7cc0ff, #7cc0ff); }
  @media (hover: none), (pointer: coarse) {
    .wt-more { display: inline-flex; }
  }

  /* The menu itself is drawn in a layer of its own on <body> (see ItemMenu below);
     this element only stays in each component's tree as a marker. */
  .wt-imenu { display: none !important; }
`;


// The layer's own styles (it lives in a shadow root on <body>, so nothing of the page's
// leaks in). The colours are the themed --wt-c-* variables (term-theme.js), inherited
// from the document, so every theme restyles it.
const LAYER_CSS = `
  :host { all: initial; }
  .layer { position: fixed; inset: 0; z-index: 2147483000; display: none; }
  .layer.show { display: block; }
  .scrim { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.42); }
  .panel {
    position: fixed;
    box-sizing: border-box;
    display: flex; flex-direction: column;
    overflow: hidden;
    border-radius: 14px;
    background: var(--wt-c-16213e, #16213e);
    border: 1px solid var(--wt-c-2c5a94, #2c5a94);
    box-shadow: 0 12px 36px rgba(0, 0, 0, 0.55);
    color: var(--wt-c-eaf0ff, #eaf0ff);
    font: 15px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    text-align: left;
    -webkit-text-size-adjust: 100%;
  }
  .head {
    flex: 0 0 auto;
    display: flex; align-items: center; gap: 6px;
    min-height: ${ROW_H + 8}px;
    padding: 4px 4px 4px 16px;
    box-sizing: border-box;
    border-bottom: 1px solid var(--wt-c-2c5a94, #2c5a94);
  }
  .title {
    flex: 1 1 auto; min-width: 0;
    font-size: 17px; font-weight: 600;
    color: var(--wt-c-ffffff, #fff);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .close {
    flex: 0 0 auto;
    width: ${ROW_H}px; height: ${ROW_H}px;
    display: inline-flex; align-items: center; justify-content: center;
    padding: 0; border: none; border-radius: 50%;
    background: none; color: inherit; cursor: pointer;
    -webkit-tap-highlight-color: transparent; touch-action: manipulation;
  }
  .close span {
    width: 30px; height: 30px; border-radius: 50%;
    display: inline-flex; align-items: center; justify-content: center;
    background: var(--wt-c-0f3460, #0f3460);
    color: var(--wt-c-cfd8f0, #cfd8f0);
    font-size: 20px; line-height: 1;
  }
  .close:active span { background: var(--wt-c-2c5a94, #2c5a94); }
  .rows {
    flex: 1 1 auto; min-height: 0;
    overflow-y: auto; overscroll-behavior: contain;
    -webkit-overflow-scrolling: touch;
    padding: 4px;
  }
  .panel.compact .rows { display: grid; gap: 2px; align-content: start; }
  .item {
    display: flex; align-items: center; gap: 12px;
    box-sizing: border-box;
    width: 100%;
    min-height: ${ROW_H}px;
    padding: 4px 12px;
    border: none; border-radius: 9px;
    background: none; color: inherit;
    font: inherit; font-size: 16px; text-align: left;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent; touch-action: manipulation;
  }
  .item:active, .item:hover { background: var(--wt-c-0f3460, #0f3460); }
  .item .icon {
    flex: 0 0 auto; width: 22px; height: 22px;
    display: inline-flex; align-items: center; justify-content: center;
    color: var(--wt-c-7cc0ff, #7cc0ff);
  }
  .item .icon svg { width: 20px; height: 20px; }
  .item .text { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; }
  .item .label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .item .note { font-size: 12px; color: var(--wt-c-9fb0d8, #9fb0d8); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .item .mark { flex: 0 0 auto; color: var(--wt-c-37d17a, #37d17a); font-size: 16px; }
  .item[disabled] { cursor: default; opacity: 0.6; background: none; }
  .item.danger { color: var(--wt-c-ff8fa3, #ff8fa3); }
  .item.danger .icon { color: inherit; }
  .item.danger:active, .item.danger:hover { background: var(--wt-c-e94560, #e94560); color: var(--wt-c-ffffff, #fff); }
  .sep { height: 1px; margin: 4px 8px; background: var(--wt-c-2c5a94, #2c5a94); }
  .panel.compact .sep { display: none; }
  .panel.compact .item { padding: 4px 8px; gap: 8px; font-size: 15px; }
`;

// Line icons (24×24, stroke = currentColor), by action key — or by an action's own
// `icon` name.
const ICONS = {
  pin: '<path d="M9 3h6l-1 6 4 4H6l4-4z"/><path d="M12 13v8"/>',
  unpin: '<path d="M9 3h6l-1 6 4 4H6l4-4z"/><path d="M12 13v8"/><path d="M3 3l18 18"/>',
  rename: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>',
  trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  corner: '<rect x="3" y="3" width="18" height="18" rx="2"/><rect x="12" y="12" width="7" height="7" rx="1"/>',
  bar: '<rect x="3" y="15" width="18" height="5" rx="1"/><path d="M12 4v8M8 8l4 4 4-4"/>',
  move: '<path d="M12 3v18M3 12h18M8 7l4-4 4 4M8 17l4 4 4-4"/>',
  item: '<circle cx="12" cy="12" r="3"/>',
};
function iconFor(a) {
  const name = a.icon || (
    /^pin/.test(a.key || '') ? (/^Unpin/i.test(a.label) ? 'unpin' : 'pin')
      : /^(rename|edit)/.test(a.key || '') ? 'rename'
        : /^corner/.test(a.key || '') ? 'corner'
          : /^tobar/.test(a.key || '') ? 'bar'
            : /^move/.test(a.key || '') ? 'move'
              : /^(kill|delete|forget|clear)/.test(a.key || '') ? 'trash'
                : /^(remove|close)/.test(a.key || '') || a.danger ? 'x'
                  : 'item');
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.item}</svg>`;
}

// The host's insets and blocked rectangles (host bridge profile), when there is a host.
function hostGeometry() {
  try {
    const p = window.webtmuxHost?.getProfile?.();
    if (p) return { insets: p.insets || null, blocked: Array.isArray(p.blocked) ? p.blocked : [] };
  } catch { /* no host */ }
  return { insets: null, blocked: [] };
}

export class ItemMenu {
  // `host` is the LitElement whose renderRoot holds the .wt-imenu marker element.
  constructor(host) {
    this.host = host;
    this._anchor = null;
    this._layer = null;
    this._onOutside = (e) => this._handleOutside(e);
    this._onKey = (e) => this._handleKey(e);
    this._onRelayout = () => this._layout();
    this._listening = false;
  }

  get open() { return !!this._anchor; }

  /** Is the menu open for this anchor (the "⋯" that opened it)? */
  openFor(anchor) { return !!anchor && this._anchor === anchor; }

  /** The layer element (on <body>; its shadow root holds .panel) — for drivers/tests. */
  get layer() { return this._layer; }

  _marker() { return this.host?.renderRoot?.querySelector('.wt-imenu'); }

  _ensureLayer() {
    if (this._layer?.isConnected) return this._layer;
    const el = document.createElement('div');
    el.setAttribute('data-wt-imenu', '');
    const root = el.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${LAYER_CSS}</style><div class="layer"><div class="scrim"></div><div class="panel" role="menu"></div></div>`;
    document.body.appendChild(el);
    this._layer = el;
    return el;
  }

  /**
   * Open for `anchor` with `actions` (item-actions.js orderActions puts them in order).
   * `title` names the item. Each action's run(anchor) is called after the menu closes.
   * Opening again on the anchor that is open closes it instead (the "⋯" toggles).
   * An action: { key, label, run, danger?, checked?, disabled?, note?, icon? }.
   * `closes` { label, run }: the header's × does that (closing the item itself, the phone's
   * two terminals, worklist item 157) instead of only dismissing; a tap outside still only
   * dismisses. Without it the × dismisses.
   */
  show(anchor, { title = '', actions = [], closes = null } = {}) {
    if (!anchor || typeof document === 'undefined') return false;
    if (this._anchor === anchor) { this.close(); return false; }
    this.close();
    const items = orderActions(actions);
    const xAct = headerX(closes).run ? closes : null;
    if (!items.length && !xAct) return false;
    const layer = this._ensureLayer();
    this._anchor = anchor;
    this._items = items;
    anchor.classList?.add('open');
    this._build(layer.shadowRoot, title, items, anchor, xAct);
    layer.shadowRoot.querySelector('.layer').classList.add('show');
    layer.classList.add('show');
    this._marker()?.classList.add('show');
    this._layout();
    // Listen from the next frame: the tap that opened the menu is still going.
    requestAnimationFrame(() => {
      if (!this.open || this._listening) return;
      this._listening = true;
      window.addEventListener('pointerdown', this._onOutside, true);
      window.addEventListener('keydown', this._onKey, true);
      window.addEventListener('resize', this._onRelayout);
      window.addEventListener('scroll', this._onRelayout, true);
      window.visualViewport?.addEventListener?.('resize', this._onRelayout);
      window.visualViewport?.addEventListener?.('scroll', this._onRelayout);
    });
    return true;
  }

  close() {
    this._anchor?.classList?.remove('open');
    this._anchor = null;
    this._items = null;
    const layer = this._layer;
    if (layer) {
      layer.classList.remove('show');
      layer.shadowRoot.querySelector('.layer')?.classList.remove('show');
      const panel = layer.shadowRoot.querySelector('.panel');
      if (panel) panel.textContent = '';
    }
    this._marker()?.classList.remove('show');
    if (!this._listening) return;
    this._listening = false;
    window.removeEventListener('pointerdown', this._onOutside, true);
    window.removeEventListener('keydown', this._onKey, true);
    window.removeEventListener('resize', this._onRelayout);
    window.removeEventListener('scroll', this._onRelayout, true);
    window.visualViewport?.removeEventListener?.('resize', this._onRelayout);
    window.visualViewport?.removeEventListener?.('scroll', this._onRelayout);
  }

  dispose() {
    this.close();
    this._layer?.remove();
    this._layer = null;
  }

  // ---- internals ------------------------------------------------------------------

  _build(root, title, items, anchor, closes = null) {
    const panel = root.querySelector('.panel');
    panel.textContent = '';
    // No focus moves into the menu (see the header): a press inside keeps it where it was.
    panel.onmousedown = (e) => e.preventDefault();
    const head = document.createElement('div');
    head.className = 'head';
    const t = document.createElement('div');
    t.className = 'title';
    t.textContent = title || 'Actions';
    head.appendChild(t);
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'close';
    const hx = headerX(closes);
    x.setAttribute('aria-label', hx.label);
    if (hx.run) x.dataset.action = 'close-item';
    x.innerHTML = '<span>×</span>';
    x.addEventListener('click', (e) => {
      e.stopPropagation();
      this.close();
      hx.run?.(anchor);
    });
    head.appendChild(x);
    panel.appendChild(head);
    const rows = document.createElement('div');
    rows.className = 'rows';
    for (const a of items) {
      if (a.sep) {
        const s = document.createElement('div');
        s.className = 'sep';
        rows.appendChild(s);
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `item${a.danger ? ' danger' : ''}`;
      b.setAttribute('role', a.checked !== undefined ? 'menuitemcheckbox' : 'menuitem');
      if (a.checked !== undefined) b.setAttribute('aria-checked', a.checked ? 'true' : 'false');
      if (a.key) b.dataset.action = a.key;
      if (a.disabled) b.disabled = true;
      const icon = document.createElement('span');
      icon.className = 'icon';
      icon.innerHTML = iconFor(a);
      b.appendChild(icon);
      const text = document.createElement('span');
      text.className = 'text';
      const l = document.createElement('span');
      l.className = 'label';
      l.textContent = a.label;
      text.appendChild(l);
      if (a.note) {
        const n = document.createElement('span');
        n.className = 'note';
        n.textContent = a.note;
        text.appendChild(n);
      }
      b.appendChild(text);
      if (a.checked) {
        const m = document.createElement('span');
        m.className = 'mark';
        m.textContent = '✓';
        b.appendChild(m);
      }
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        if (a.disabled) return;
        this.close();
        a.run?.(anchor);
      });
      rows.appendChild(b);
    }
    panel.appendChild(rows);
  }

  // Lay the panel out in what can be seen and touched right now (menu-place.js). Runs
  // on open and again whenever the visible area changes (a rotation, the keyboard).
  _layout() {
    const layer = this._layer;
    const anchor = this._anchor;
    if (!layer || !anchor) return;
    const panel = layer.shadowRoot.querySelector('.panel');
    const vv = window.visualViewport;
    const { insets, blocked } = hostGeometry();
    const area = menuArea({
      viewport: { width: window.innerWidth, height: window.innerHeight },
      visual: vv ? { left: vv.offsetLeft, top: vv.offsetTop, width: vv.width, height: vv.height } : null,
      insets, blocked,
    });
    const a = anchor.isConnected ? anchor.getBoundingClientRect() : null;
    const rows = (this._items || []).length;
    // The width its longest label would like (≈ 9 px a character at 16 px).
    const longest = Math.max(0, ...(this._items || []).map((x) => String(x.label || '').length));
    const box = menuLayout({ area, anchor: a && a.width ? a : null, rows, wantW: 90 + longest * 9 });
    panel.classList.toggle('compact', box.mode === 'compact');
    panel.dataset.mode = box.mode;
    const grid = panel.querySelector('.rows');
    if (grid) grid.style.gridTemplateColumns = box.mode === 'compact' ? `repeat(${box.cols}, minmax(0, 1fr))` : '';
    // `box` holds the estimate; the real height (a note line, a long title) is measured.
    // Whatever it is, the panel grows only toward the side it is anchored to and never
    // past the area: a sheet (and a compact grid, and a popup above its "⋯") keeps its
    // bottom edge and may grow up to the area's top; a popup below its "⋯" keeps its top.
    const down = box.mode === 'anchored' && !(a && box.top + box.height <= a.top);
    panel.style.left = `${box.left}px`;
    panel.style.width = `${box.width}px`;
    if (down) {
      panel.style.top = `${box.top}px`;
      panel.style.maxHeight = `${Math.max(0, Math.floor(area.bottom - box.top))}px`;
    } else {
      const bottom = box.top + box.height;
      panel.style.top = `${Math.round(area.top)}px`;
      panel.style.maxHeight = `${Math.max(0, Math.floor(bottom - area.top))}px`;
      panel.style.top = `${Math.round(bottom - panel.offsetHeight)}px`;
    }
  }

  _handleOutside(e) {
    const panel = this._layer?.shadowRoot?.querySelector('.panel');
    if (panel && e.composedPath().includes(panel)) return;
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
