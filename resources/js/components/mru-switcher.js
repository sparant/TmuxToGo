// The ⌃⌥L switcher bar: the recently-used windows as a row of name boxes, like the
// Windows alt-tab strip. SplitManager opens it on the SECOND tap of L within one
// hold of the chord (a single tap still just flips to the last window, with no UI)
// and owns everything it does: which box is selected, the preview of that window in
// the focused view, and committing or discarding it. This element only draws the
// row and reports clicks.
//
// Releasing the chord does NOT commit here — a walk this long is a search, so it
// ends on an explicit choice: Enter (or a click on a box) switches to the selected
// window, Escape (or a click anywhere else) puts the view back as it was.
import { LitElement, html, css } from 'lit';

class WebtmuxMruSwitcher extends LitElement {
  static properties = {
    open: { type: Boolean, reflect: true },
    // [{ id, session, name, title }] in walk order, newest first; [0] is where the
    // walk started.
    items: { type: Array },
    pos: { type: Number },   // index of the selected box
  };

  static styles = css`
    :host { display: none; }
    :host([open]) {
      display: flex;
      position: fixed;
      /* Just under the toolbar, so the preview in the view below stays readable. */
      top: calc(var(--wt-toolbar-h, 44px) + 18px);
      left: 50%;
      transform: translateX(-50%);
      max-width: calc(100vw - 32px);
      z-index: 70;
      box-sizing: border-box;
      padding: 10px;
      background: rgba(14, 18, 32, 0.96);
      border: 1px solid #0f3460;
      border-radius: 10px;
      box-shadow: 0 12px 40px rgba(0, 0, 0, 0.6);
      font-family: Menlo, Monaco, "Courier New", monospace;
    }
    .row {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 8px;
    }
    .box {
      min-width: 90px;
      max-width: 220px;
      padding: 10px 14px;
      border: 2px solid #0f3460;
      border-radius: 7px;
      background: #16213e;
      color: #c9d6ee;
      font-size: 13px;
      text-align: center;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: pointer;
      user-select: none;
    }
    .box:hover { border-color: #2c5a94; }
    /* The selected box wears the focused view's cyan, since that is where it is
       being previewed and where Enter will put it. */
    .box.sel {
      border-color: #4fd6ff;
      background: #1d3157;
      color: #ffffff;
      box-shadow: 0 0 0 3px rgba(79, 214, 255, 0.22);
    }
  `;

  constructor() {
    super();
    this.open = false;
    this.items = [];
    this.pos = 0;
  }

  updated(changed) {
    if (changed.has('pos') || changed.has('items')) {
      this.renderRoot.querySelector('.box.sel')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  }

  // Swallow the press so focus never leaves the terminal (the view would take a
  // click-to-focus) and report the pick on click.
  _pick(i, ev) {
    ev.preventDefault();
    ev.stopPropagation();
    this.dispatchEvent(new CustomEvent('mru-pick', { detail: { index: i }, bubbles: true, composed: true }));
  }

  render() {
    if (!this.open) return html``;
    return html`<div class="row" role="listbox" aria-label="Recently used windows">
      ${this.items.map((it, i) => html`<div
          class="box ${i === this.pos ? 'sel' : ''}"
          role="option"
          aria-selected=${i === this.pos ? 'true' : 'false'}
          title=${it.title}
          @mousedown=${(ev) => { ev.preventDefault(); ev.stopPropagation(); }}
          @click=${(ev) => this._pick(i, ev)}
        >${it.name}</div>`)}
    </div>`;
  }
}

customElements.define('webtmux-mru-switcher', WebtmuxMruSwitcher);
