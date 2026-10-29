// Find highlights — several finds marked at once, each in its own colour.
// Import-free so node can test it.
//
// tmux keeps ONE search per pane, so it can draw one find's matches and no
// more. Pinned finds are therefore drawn by the browser (highlight-layer.js),
// and they are matched against what is ON SCREEN, not against the scrollback:
// the rows xterm is showing are exactly what tmux drew — the live screen, or
// wherever copy mode is scrolled to — so matching them needs no line numbers,
// no scroll position and no round trip, and stays right through every scroll.
//
// This module is the part with no DOM: the pin set, and turning one terminal
// row into the coloured spans to draw over it.

// Colour per pin, in order of use. fill is the translucent box over the text,
// edge the solid underline that keeps a highlight findable on a busy screen.
// Picked to stay apart from the toolbar's copy-mode amber and from tmux's own
// copy-mode match colours (cyan/magenta-ish by default), which can be on
// screen at the same time.
export const PIN_COLORS = [
  { name: 'yellow', fill: 'rgba(255, 213, 79, 0.38)', edge: '#ffd54f' },
  { name: 'green', fill: 'rgba(129, 199, 132, 0.40)', edge: '#81c784' },
  { name: 'pink', fill: 'rgba(240, 98, 146, 0.40)', edge: '#f06292' },
  { name: 'blue', fill: 'rgba(100, 160, 255, 0.42)', edge: '#64a0ff' },
  { name: 'orange', fill: 'rgba(255, 138, 101, 0.40)', edge: '#ff8a65' },
  { name: 'violet', fill: 'rgba(186, 104, 200, 0.45)', edge: '#ba68c8' },
];
export const MAX_PINS = PIN_COLORS.length;

// The find in progress (the query in the field), drawn while the field is up.
// tmux highlights it too, but tmux CLEARS its search marks on every copy-mode
// scroll (measured: one wheel notch takes #{search_present} from 1 to 0), and
// the only command that puts them back, search-again, also moves the cursor
// and scrolls — it would fight the wheel. So this overlay carries the find
// through a scroll. An outline with only a faint fill, because right after a
// jump it sits on top of tmux's own match colours and must not muddy them.
// Spans in this style carry color -1.
export const ACTIVE_STYLE = {
  name: 'find', fill: 'rgba(240, 167, 66, 0.16)', edge: '#f0a742', outline: true,
};
export const ACTIVE_COLOR = -1;

// The colour entry a span's color index names (ACTIVE_COLOR included).
export function styleOf(color) {
  return color === ACTIVE_COLOR ? ACTIVE_STYLE : (PIN_COLORS[color] || PIN_COLORS[0]);
}

// [{ pin, re }] for the find in progress, in the shape PinSet.matchers()
// returns, or [] when there is nothing to draw: no query, a pattern that does
// not compile, or a find that is already pinned (its pin draws it).
export function activeMatchers(find, pins) {
  if (!find?.query || pins?.find(find)) return [];
  const re = pinRegExp(find);
  return re ? [{ pin: { id: 0, color: ACTIVE_COLOR }, re }] : [];
}

const RE_SPECIAL = /[.*+?^${}()|[\]\\]/g;

// A pin's RegExp, or null when its pattern does not compile (a pin is only
// ever made from a query that did, but one restored from storage is not
// trusted to).
export function pinRegExp(pin) {
  if (!pin?.query) return null;
  try {
    return new RegExp(pin.regex ? pin.query : pin.query.replace(RE_SPECIAL, '\\$&'),
      pin.caseSensitive ? 'g' : 'gi');
  } catch (e) {
    return null;
  }
}

const sameFind = (p, q) => p.query === q.query
  && !!p.caseSensitive === !!q.caseSensitive && !!p.regex === !!q.regex;

// The pinned finds. Order is pin order; each keeps the colour it was given,
// so removing one never repaints the others. onChange fires on every change.
export class PinSet {
  constructor({ onChange } = {}) {
    this.pins = [];
    this._onChange = onChange;
    this._nextId = 1;
    this._compiled = null;
  }

  // The pin matching this find exactly (query AND options), or null.
  find(q) {
    return this.pins.find((p) => sameFind(p, q)) || null;
  }

  // Pin a find. Returns the pin, the existing one when it is already pinned,
  // or null when it cannot be (empty, a bad regex, or no colour left).
  add({ query, caseSensitive = false, regex = false }) {
    const want = { query, caseSensitive: !!caseSensitive, regex: !!regex };
    const have = this.find(want);
    if (have) return have;
    if (!query || !pinRegExp(want) || this.pins.length >= MAX_PINS) return null;
    const used = new Set(this.pins.map((p) => p.color));
    const color = PIN_COLORS.findIndex((_, i) => !used.has(i));
    const pin = { id: this._nextId++, ...want, color, hidden: false };
    this.pins.push(pin);
    this._changed();
    return pin;
  }

  remove(id) {
    const n = this.pins.length;
    this.pins = this.pins.filter((p) => p.id !== id);
    if (this.pins.length !== n) this._changed();
  }

  clear() {
    if (!this.pins.length) return;
    this.pins = [];
    this._changed();
  }

  // Hide a pin's highlight without forgetting it (the eye in the dropdown).
  toggleHidden(id) {
    const p = this.pins.find((x) => x.id === id);
    if (!p) return;
    p.hidden = !p.hidden;
    this._changed();
  }

  // Step a pin to the next colour no other pin is using.
  cycleColor(id) {
    const p = this.pins.find((x) => x.id === id);
    if (!p) return;
    const used = new Set(this.pins.filter((x) => x !== p).map((x) => x.color));
    for (let k = 1; k <= PIN_COLORS.length; k++) {
      const c = (p.color + k) % PIN_COLORS.length;
      if (!used.has(c)) { p.color = c; break; }
    }
    this._changed();
  }

  // [{ pin, re }] for every visible pin that compiles — what a layer matches.
  // Cached until the set changes: layers ask on every repaint.
  matchers() {
    if (!this._compiled) {
      this._compiled = this.pins.filter((p) => !p.hidden)
        .map((pin) => ({ pin, re: pinRegExp(pin) }))
        .filter((m) => m.re);
    }
    return this._compiled;
  }

  toJSON() {
    return this.pins.map(({ query, caseSensitive, regex, color, hidden }) =>
      ({ query, caseSensitive, regex, color, hidden }));
  }

  // Restore from storage. Anything malformed is dropped rather than trusted:
  // a pin is a regex that runs on every repaint.
  load(list) {
    this.pins = [];
    const used = new Set();
    for (const raw of Array.isArray(list) ? list : []) {
      if (this.pins.length >= MAX_PINS) break;
      if (!raw || typeof raw.query !== 'string' || !raw.query) continue;
      const pin = { query: raw.query, caseSensitive: !!raw.caseSensitive, regex: !!raw.regex };
      if (!pinRegExp(pin) || this.find(pin)) continue;
      let color = Number.isInteger(raw.color) && raw.color >= 0 && raw.color < PIN_COLORS.length
        && !used.has(raw.color) ? raw.color : -1;
      if (color < 0) color = PIN_COLORS.findIndex((_, i) => !used.has(i));
      used.add(color);
      this.pins.push({ id: this._nextId++, ...pin, color, hidden: !!raw.hidden });
    }
    this._compiled = null;
  }

  _changed() {
    this._compiled = null;
    this._onChange?.(this);
  }
}

// One terminal row as a string, with the CELL column each UTF-16 unit of it
// sits in. Built cell by cell because columns are not characters: a wide
// glyph (CJK, most emoji) covers two cells, and xterm stores its second half
// as an empty, zero-width cell. getCell(x) returns anything with xterm's
// IBufferCell getChars()/getWidth().
export function rowText(getCell, cols) {
  let text = '';
  const colOf = [];
  const widthOf = [];
  for (let x = 0; x < cols; x++) {
    const cell = getCell(x);
    if (!cell) break;
    const w = cell.getWidth();
    if (w === 0) continue;
    const ch = cell.getChars() || ' ';
    for (let k = 0; k < ch.length; k++) {
      colOf.push(x);
      widthOf.push(w);
    }
    text += ch;
  }
  return { text, colOf, widthOf };
}

// The spans to draw over one row: [{ x, w, color, pinId }] in cells. Pins are
// matched independently, so one piece of text can carry several highlights
// (drawn stacked). Empty matches are skipped.
export function matchRow(row, matchers) {
  const spans = [];
  const { text, colOf, widthOf } = row;
  if (!text.trim()) return spans;
  for (const { pin, re } of matchers) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      const len = m[0].length;
      if (len === 0) { re.lastIndex++; continue; }
      const end = m.index + len - 1;
      const x = colOf[m.index];
      spans.push({ x, w: colOf[end] + widthOf[end] - x, color: pin.color, pinId: pin.id });
    }
  }
  return spans;
}

// A row's spans as one comparable string, so a repaint that changed nothing
// on a row touches nothing in the DOM.
export function spansKey(spans) {
  let k = '';
  for (const s of spans) k += `${s.x},${s.w},${s.color};`;
  return k;
}
