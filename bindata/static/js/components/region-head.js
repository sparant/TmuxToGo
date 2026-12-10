// The strip above each split view: which window the view shows (with its stoplight
// and time-in-state, as on its recents tab), and — when the
// pointer comes near the top of the view — the controls that act on the view itself:
// move it left / right / up / down (keeping every view's size — see split-tree.js
// moveBranch) and close it.
//
// The strip only exists while the screen is split, and it RESERVES its height rather
// than floating over the terminal. Floating, it would sit on the first rows of the
// window exactly when you reached for them; sliding the terminal down to make room
// instead would resize the tmux pane every time the pointer passed by, and every
// full-screen program in it would redraw. A thin strip that is always there is the
// version that never moves or covers anything.
//
// The buttons are the preview tiles' hover controls (pip-overlay.js .tbtn) at strip
// size: same rounded frame, same fade-in, close in the destructive colour. Like the
// tiles, a direction with no view on that side is not drawn rather than drawn dead.
//
// A scrollback reader (reader-view.js) wears the same strip: it is a view like any
// other, moved and closed the same way. Controls only one kind of view has are
// handed in as `actions` and drawn as these same buttons; what it shows that isn't a
// control (a reader's icon, status, "new output" badge) it puts in as children —
// slot "lead" before the label, the default slot after it.
import { LitElement, html, css } from 'lit';
import { UI_FONT_CSS } from '../ui-font.js';
import { Tip, TIP_CSS } from '../tooltip.js';
import { chord } from '../os.js';
import { workClass, workLabel, workTip, workBadgeTip } from '../stoplight.js';
import { STOPLIGHT_CSS } from '../stoplight-dot.js';
import { ItemMenu, ITEM_MENU_CSS } from '../item-menu.js';

// Arrow, and the words the hint uses.
const MOVES = [
  ['left', '←', 'left'],
  ['up', '↑', 'up'],
  ['down', '↓', 'down'],
  ['right', '→', 'right'],
];

class TmuxToGoRegionHead extends LitElement {
  static properties = {
    // The window the view shows, already formatted ("session — window N: name").
    label: { type: String },
    // The window's work status: { working, since, activity, badge } (null before a layout).
    work: { type: Object },
    // A capture's strip: when it was taken (replaces the work status, which is the live
    // window's and says nothing of a frozen copy) and its source window — { text, gone,
    // hint, label, run }: a button that shows the window, or text and "(closed)".
    stamp: { type: String },
    source: { type: Object },
    // A capture's own name (item 187): drawn first, before the time and the window.
    name: { type: String },
    // Which directions have a view to trade places with: { left, right, up, down }.
    moves: { type: Object },
    // The pointer is near the top of the view: show the controls.
    near: { type: Boolean, reflect: true },
    focused: { type: Boolean, reflect: true },
    // False for the one live view left beside reader panes: the last live view can't close.
    closable: { type: Boolean },
    // This view's own controls, drawn before the moves: [{ key, glyph, label, tip, run }].
    actions: { type: Array },
  };

  static styles = [UI_FONT_CSS, css`
    :host {
      display: flex;
      align-items: center;
      gap: 8px;
      height: var(--ttg-region-head-h, 26px);
      flex: 0 0 auto;
      box-sizing: border-box;
      padding: 0 6px 0 10px;
      background: var(--ttg-c-0b0f1c, #0b0f1c);
      border-bottom: 1px solid var(--ttg-c-16213e, #16213e);
      font: 11.5px var(--ttg-ui-font);
      font-variant-numeric: tabular-nums;
      color: var(--ttg-c-6b7690, #6b7690);
      user-select: none;
      overflow: hidden;
    }
    :host([focused]) { color: var(--ttg-c-b8f1ff, #b8f1ff); }
    .work { display: flex; align-items: center; gap: 5px; flex: 0 0 auto; }
    ::slotted(*) { flex: 0 0 auto; }
    .stamp { flex: 0 0 auto; white-space: nowrap; }
    .cap-name { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; color: var(--ttg-c-ffffff, #fff); }
    .closed { flex: 0 0 auto; font-style: italic; }
    button.label { background: none; border: 0; padding: 0; font: inherit; color: inherit; text-align: left; cursor: pointer; }
    button.label:hover, button.label:focus-visible { color: var(--ttg-c-ffffff, #fff); text-decoration: underline dotted; }
    .label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tools { flex: 0 0 auto; display: flex; align-items: center; gap: 4px; }
    .gap { width: 6px; }
    .tbtn {
      display: flex; align-items: center; justify-content: center;
      width: 26px; height: 20px; padding: 0;
      border-radius: 6px;
      border: 2px solid rgba(var(--ttg-c-a0bef5-rgb, 160, 190, 245), 0.85);
      background: rgba(var(--ttg-c-090d1c-rgb, 9, 13, 28), 0.9);
      color: var(--ttg-c-e2e9fb, #e2e9fb); cursor: pointer; line-height: 1; font-size: 13px;
      opacity: 0; pointer-events: none;
      transition: opacity 0.12s, transform 0.1s, border-color 0.12s, background 0.12s;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.55);
    }
    :host([near]) .tbtn { opacity: 1; pointer-events: auto; }
    .tbtn:hover { transform: scale(1.12); border-color: var(--ttg-c-7cc0ff, #7cc0ff); background: rgba(var(--ttg-c-141c36-rgb, 20, 28, 54), 0.95); color: var(--ttg-c-ffffff, #fff); }
    .tbtn.close { border-color: rgba(233, 69, 96, 0.7); }
    .tbtn.close:hover { border-color: var(--ttg-c-e94560, #e94560); background: var(--ttg-c-e94560, #e94560); color: var(--ttg-c-ffffff, #fff); }

    /* Touch (item-actions.js): the buttons above come only with a pointer NEAR the
       strip, which a finger never is (a tap's compat mousemove would show them only
       after the tap). So on a touch screen they stay away and a "⋯" at the strip's
       end opens the same actions in words; the strip grows to the 44px the "⋯"
       needs while the screen is split. */
    .more { width: 44px; align-self: stretch; margin-right: -6px; color: var(--ttg-c-e2e9fb, #e2e9fb); }
    @media (hover: none), (pointer: coarse) {
      :host { height: 44px; }
      .tbtn, :host([near]) .tbtn { display: none; }
      .gap { display: none; }
    }
  `, STOPLIGHT_CSS, TIP_CSS, ITEM_MENU_CSS];

  constructor() {
    super();
    this.label = '';
    this.work = null;
    this.stamp = '';
    this.source = null;
    this.name = '';
    this.moves = {};
    this.near = false;
    this.focused = false;
    this.closable = true;
    this.actions = [];
    this.manager = null;   // SplitManager, set directly
    this.unit = null;      // the view this strip belongs to: a TerminalUnit or a ReaderView
    this._tip = new Tip(this);
    this._itemMenu = new ItemMenu(this);  // the strip's actions on a touch screen — item-menu.js
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._tip.dispose();
    this._itemMenu.dispose();
  }

  _act(fn) {
    this._tip.leave();
    fn();
  }

  // The phone's two terminals (worklist item 157): while both are drawn the touch menu's ×
  // closes this view (SplitManager.twoViewClosable / closeHead); there is no separate row.
  _xClosesView() {
    return !!this.closable && typeof this.manager?.twoViewClosable === 'function' && this.manager.twoViewClosable(this.unit);
  }

  // Every button the strip draws, as menu actions (the touch "⋯"), in the same order
  // and the words of their labels.
  _actionList() {
    const m = this.moves || {};
    return [
      ...(this.actions || []).map((a) => ({ key: a.key, label: a.label, run: () => a.run() })),
      ...MOVES.filter(([dir]) => m[dir]).map(([dir, , words]) => ({
        key: `move-${dir}`, label: `Move this view ${words}`, run: () => this.manager?.moveRegion(this.unit, dir),
      })),
      this.closable && !this._xClosesView() ? { key: 'close', label: 'Close this view', danger: true, run: () => this.manager?.closeHead(this.unit) } : null,
    ].filter(Boolean);
  }

  render() {
    const m = this.moves || {};
    const w = this.work;
    const badge = w?.badge || '';
    return html`
      ${w ? html`<span class="work"><span
        class="stoplight ${workClass(w.working)}"
        role="img"
        aria-label=${workLabel(w.working)}
        @mouseenter=${(e) => this._tip.enter(e, workTip(w.working, w.since, w.activity))}
        @mouseleave=${() => this._tip.leave()}
      ></span>${badge ? html`<span
        class="work-age"
        @mouseenter=${(e) => this._tip.enter(e, workBadgeTip(w.since, w.activity))}
        @mouseleave=${() => this._tip.leave()}
      >${badge}</span>` : ''}</span>` : ''}
      <slot name="lead"></slot>
      ${this.name ? html`<span class="cap-name">${this.name}</span>` : ''}
      ${this.stamp ? html`<span class="stamp">${this.stamp}</span>` : ''}
      ${this.source && !this.source.gone ? html`<button
        class="label source"
        type="button"
        aria-label=${this.source.label}
        @mouseenter=${(e) => this.label && this._tip.enter(e, this.label)}
        @mouseleave=${() => this._tip.leave()}
        @click=${() => this._act(() => this.source.run?.())}
      >${this.source.text}</button>` : html`<span
        class="label"
        @mouseenter=${(e) => this.label && this._tip.enter(e, this.label)}
        @mouseleave=${() => this._tip.leave()}
      >${this.label}</span>${this.source?.gone ? html`<span class="closed">${this.source.hint}</span>` : ''}`}
      <slot></slot>
      <span class="tools">
        ${(this.actions || []).map((a) => html`
          <button
            class="tbtn ${a.key}"
            aria-label=${a.label}
            @mouseenter=${(e) => this._tip.enter(e, a.tip)}
            @mouseleave=${() => this._tip.leave()}
            @click=${() => this._act(a.run)}
          >${a.glyph}</button>
        `)}
        ${this.actions?.length ? html`<span class="gap"></span>` : ''}
        ${MOVES.filter(([dir]) => m[dir]).map(([dir, glyph, words]) => html`
          <button
            class="tbtn move ${dir}"
            aria-label="Move this view ${words}"
            @mouseenter=${(e) => this._tip.enter(e, `Move this view ${words}.\n\nEvery view keeps its size and its window. If this view sits in a group running the other way, the whole group moves with it.`)}
            @mouseleave=${() => this._tip.leave()}
            @click=${() => this._act(() => this.manager?.moveRegion(this.unit, dir))}
          >${glyph}</button>
        `)}
        ${this.closable ? html`<span class="gap"></span>
        <button
          class="tbtn close"
          aria-label="Close this view"
          @mouseenter=${(e) => this._tip.enter(e, `Close this view.\n\n${this.unit?.capturedAt !== undefined
            ? 'Its pane closes, and the next view takes the focus (in the only pane left with a live view, the capture steps aside instead). The capture is kept: the sidebar lists it beneath its window, to show it again or delete it.'
            : 'The window keeps running — only the view goes, and the next view takes the focus.'}\n\nShortcut: ${chord('X')} closes the focused view.`)}
          @mouseleave=${() => this._tip.leave()}
          @click=${() => this._act(() => this.manager?.closeHead(this.unit))}
        >✕</button>` : ''}
      </span>
      ${this._actionList().length || this._xClosesView() ? html`<button
        class="ttg-more more"
        type="button"
        aria-label="Actions for this view"
        aria-haspopup="menu"
        @click=${(e) => { this._tip.leave(); this._itemMenu.show(e.currentTarget, {
          title: this.label,
          actions: this._actionList(),
          closes: this._xClosesView() ? { label: 'Close this view', run: () => this.manager?.closeHead(this.unit) } : null,
        }); }}
      >⋯</button>` : ''}
      <div class="ttg-tip"></div>
      <div class="ttg-imenu"></div>
    `;
  }
}

customElements.define('tmuxtogo-region-head', TmuxToGoRegionHead);
