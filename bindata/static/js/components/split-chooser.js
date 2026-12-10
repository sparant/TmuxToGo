// The split chooser (⌃⌥V): the ways to split the view, as a row of boxes in the
// middle of the screen — the ⌃⌥L switcher bar's shape, for splitting. Each box draws
// what the screen will look like, the new view lit. Tab, the arrows or a digit move
// between them, Enter (or a click) splits that way, Escape (or a click anywhere
// else) does nothing.
//
// SplitManager opens it and sends it the keys while it is open (openSplitChooser);
// a choice comes back as a 'split-pick' event ({dir, span}), a cancel as
// 'split-cancel'. What is offered, and how the keys move, is split-choices.js.
import { LitElement, html, css } from 'lit';
import { UI_FONT_CSS } from '../ui-font.js';
import { splitChoices, stepChoice } from '../split-choices.js';
import { chord } from '../os.js';

// The picture in a box: the views there are (dim) and the new one (lit), as
// percentages of the screen. `split`: the screen is split already, so the picture
// shows two views beside the new one where it spans them.
function layoutOf(c, split) {
  const R = (l, t, w, h, lit = false) => ({ l, t, w, h, lit });
  if (!c.span) {
    return c.dir === 'row'
      ? [R(0, 0, 50, 100), R(50, 0, 50, 100, true)]
      : [R(0, 0, 100, 50), R(0, 50, 100, 50, true)];
  }
  return c.dir === 'row'
    ? [R(0, 0, 66, 50), R(0, 50, 66, 50), R(66, 0, 34, 100, true)]
    : [R(0, 0, 50, 66), R(50, 0, 50, 66), R(0, 66, 100, 34, true)];
}

class TmuxToGoSplitChooser extends LitElement {
  static properties = {
    open: { type: Boolean, reflect: true },
    pos: { type: Number },
    split: { type: Boolean },
  };

  static styles = [UI_FONT_CSS, css`
    :host { display: none; }
    :host([open]) {
      display: block;
      position: fixed;
      inset: 0;
      z-index: 70;
    }
    /* A click anywhere off the boxes cancels. */
    .back { position: absolute; inset: 0; }
    .panel {
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      /* max-content: centred by left 50%, an auto width would shrink to the room
         right of the middle and wrap the boxes. */
      width: max-content;
      max-width: calc(100vw - 32px);
      box-sizing: border-box;
      padding: 12px 14px 10px;
      background: rgba(var(--ttg-c-0e1220-rgb, 14, 18, 32), 0.96);
      border: 1px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 10px;
      box-shadow: 0 12px 40px rgba(0, 0, 0, 0.6);
      font-family: var(--ttg-ui-font);
      color: var(--ttg-c-c9d6ee, #c9d6ee);
    }
    .title { font-size: 12px; color: var(--ttg-c-8fa3c8, #8fa3c8); margin: 0 2px 10px; }
    .row { display: flex; gap: 10px; flex-wrap: wrap; justify-content: center; }
    .box {
      width: 150px;
      padding: 10px;
      border: 2px solid var(--ttg-c-0f3460, #0f3460);
      border-radius: 7px;
      background: var(--ttg-c-16213e, #16213e);
      font-size: 12.5px;
      text-align: center;
      cursor: pointer;
      user-select: none;
    }
    .box:hover { border-color: var(--ttg-c-2c5a94, #2c5a94); }
    /* The selected box wears the focused view's cyan, as in the ⌃⌥L bar. */
    .box.sel {
      border-color: var(--ttg-c-4fd6ff, #4fd6ff);
      background: var(--ttg-c-1d3157, #1d3157);
      color: var(--ttg-c-ffffff, #fff);
      box-shadow: 0 0 0 3px rgba(var(--ttg-c-4fd6ff-rgb, 79, 214, 255), 0.22);
    }
    .pic {
      position: relative;
      width: 112px;
      height: 70px;
      margin: 0 auto 8px;
    }
    .pane {
      position: absolute;
      box-sizing: border-box;
      border: 1px solid var(--ttg-c-3a4f78, #3a4f78);
      background: var(--ttg-c-0e1526, #0e1526);
      border-radius: 2px;
    }
    .pane.lit { border-color: var(--ttg-c-4fd6ff, #4fd6ff); background: rgba(var(--ttg-c-4fd6ff-rgb, 79, 214, 255), 0.28); }
    .key { display: block; margin-top: 4px; font-size: 10.5px; color: var(--ttg-c-6f84a8, #6f84a8); }
    .hint { margin: 10px 2px 0; font-size: 10.5px; color: var(--ttg-c-6f84a8, #6f84a8); text-align: center; }
  `];

  constructor() {
    super();
    this.open = false;
    this.pos = 0;
    this.split = false;
  }

  get choices() { return splitChoices(this.split); }

  // Open it, the first choice selected. split: the screen is split already.
  show(split) {
    this.split = !!split;
    this.pos = 0;
    this.open = true;
  }

  hide() { this.open = false; }

  // A key while it is open (SplitManager sends every one). Returns true when the
  // key was the chooser's.
  onKey(ev) {
    const n = this.choices.length;
    if (ev.key === 'Escape') { this._cancel(); return true; }
    if (ev.key === 'Enter' || ev.key === ' ') { this._pick(this.pos); return true; }
    const next = stepChoice(this.pos, n, { key: ev.key, shift: ev.shiftKey });
    if (next == null) return false;
    this.pos = next;
    return true;
  }

  _pick(i) {
    const c = this.choices[i];
    if (!c) return;
    this.open = false;
    this.dispatchEvent(new CustomEvent('split-pick', { detail: { dir: c.dir, span: c.span }, bubbles: true, composed: true }));
  }

  _cancel() {
    this.open = false;
    this.dispatchEvent(new CustomEvent('split-cancel', { bubbles: true, composed: true }));
  }

  render() {
    if (!this.open) return html``;
    const choices = this.choices;
    const stop = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
    return html`
      <div class="back" @mousedown=${stop} @click=${() => this._cancel()}></div>
      <div class="panel" role="dialog" aria-label="Split the view" @mousedown=${stop}>
        <div class="title">${this.split ? 'Split the focused view, or add one across the screen' : 'Split the view'}</div>
        <div class="row" role="listbox">
          ${choices.map((c, i) => html`
            <div
              class="box ${i === this.pos ? 'sel' : ''}"
              role="option"
              aria-selected=${i === this.pos ? 'true' : 'false'}
              @mouseenter=${() => { this.pos = i; }}
              @click=${(ev) => { stop(ev); this._pick(i); }}
            >
              <div class="pic">${layoutOf(c, this.split).map((p) => html`<div
                class="pane ${p.lit ? 'lit' : ''}"
                style="left:${p.l}%;top:${p.t}%;width:${p.w}%;height:${p.h}%"></div>`)}</div>
              ${i + 1}. ${c.title}
              <span class="key">${c.key ? chord(c.key) : ' '}</span>
            </div>`)}
        </div>
        <div class="hint">Tab / arrows choose · ⏎ split · Esc cancel</div>
      </div>
    `;
  }
}

customElements.define('tmuxtogo-split-chooser', TmuxToGoSplitChooser);
