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
import { UI_FONT_CSS } from '../ui-font.js';

// How many boxes are on screen at once. The walk can be every window on the server,
// and the ones you are after are nearly always the first few; the row slides along
// as the selection walks past either end, and a "+N" at that end says how many more
// are out of sight.
export const VISIBLE = 5;

// The first box shown, given the selection and where the row was: it only moves
// when the selection steps past an edge, so walking within the row leaves it still.
export function windowStart(pos, start, count, visible = VISIBLE) {
  if (count <= visible) return 0;
  let s = Math.min(Math.max(0, start), count - visible);
  if (pos < s) s = pos;
  else if (pos >= s + visible) s = pos - visible + 1;
  return s;
}

class TmuxToGoMruSwitcher extends LitElement {
  static properties = {
    open: { type: Boolean, reflect: true },
    // [{ id, session, name, title, glyph? }] in walk order, newest first; [0] is where
    // the walk started. Any kind of view item: a reader or a mark carries its glyph.
    items: { type: Array },
    pos: { type: Number },   // index of the selected box
  };

  static styles = [UI_FONT_CSS, css`
    :host { display: none; }
    :host([open]) {
      display: flex;
      position: fixed;
      /* Centred on the view the walk previews in. SplitManager sets the --mru-*
         variables from that view's box when it opens the bar; without them it
         centres on the page. */
      top: var(--mru-cy, 50%);
      left: var(--mru-cx, 50%);
      transform: translate(-50%, -50%);
      max-width: var(--mru-max-w, calc(100vw - 32px));
      z-index: 70;
      box-sizing: border-box;
      padding: 10px;
      background: rgba(var(--ttg-c-0e1220-rgb, 14, 18, 32), 0.96);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 10px;
      box-shadow: 0 12px 40px rgba(0, 0, 0, 0.6);
      font-family: var(--ttg-ui-font);
    }
    .row {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .more {
      padding: 0 6px;
      color: var(--ttg-c-6f84a8, #6f84a8);
      font-size: 12px;
      white-space: nowrap;
    }
    .box {
      min-width: 90px;
      max-width: 220px;
      padding: 10px 14px;
      border: 2px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 7px;
      background: var(--ttg-c-16213e, #16213e);
      color: var(--ttg-c-c9d6ee, #c9d6ee);
      font-size: 13px;
      text-align: center;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: pointer;
      user-select: none;
    }
    .box:hover { border-color: var(--ttg-c-2c5a94, #2c5a94); }
    /* A reader or a mark (view-item.js): its kind's glyph, in the mark colour. */
    .glyph { color: var(--ttg-c-f0a742, #f0a742); margin-right: 6px; }
    /* The selected box wears the focused view's cyan, since that is where it is
       being previewed and where Enter will put it. */
    .box.sel {
      border-color: var(--ttg-c-4fd6ff, #4fd6ff);
      background: var(--ttg-c-1d3157, #1d3157);
      color: var(--ttg-c-ffffff, #ffffff);
      box-shadow: 0 0 0 3px rgba(var(--ttg-c-4fd6ff-rgb, 79, 214, 255), 0.22);
    }
  `];

  constructor() {
    super();
    this.open = false;
    this.items = [];
    this.pos = 0;
    this._start = 0;
  }

  willUpdate(changed) {
    // A fresh walk starts with the row at the front.
    if (changed.has('items')) this._start = 0;
    this._start = windowStart(this.pos, this._start, this.items.length);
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
    const start = this._start;
    const shown = this.items.slice(start, start + VISIBLE);
    const after = this.items.length - start - shown.length;
    return html`<div class="row" role="listbox" aria-label="Recently viewed">
      ${start > 0 ? html`<span class="more">‹ +${start}</span>` : ''}
      ${shown.map((it, j) => [it, start + j]).map(([it, i]) => html`<div
          class="box ${i === this.pos ? 'sel' : ''}"
          role="option"
          aria-selected=${i === this.pos ? 'true' : 'false'}
          title=${it.title}
          @mousedown=${(ev) => { ev.preventDefault(); ev.stopPropagation(); }}
          @click=${(ev) => this._pick(i, ev)}
        >${it.glyph ? html`<span class="glyph">${it.glyph}</span>` : ''}${it.name}</div>`)}
      ${after > 0 ? html`<span class="more">› +${after}</span>` : ''}
    </div>`;
  }
}

customElements.define('tmuxtogo-mru-switcher', TmuxToGoMruSwitcher);
