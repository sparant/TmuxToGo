// A single tap on empty space dismisses the panel that is showing over the terminal
// (worklist 132). "Empty" is decided from where the tap landed: the innermost element
// of the click's path is a panel's own blank container (its root, head, title, a list
// or grid wrapper, the gap between tiles), not a control, a row or a tile. A drag or a
// scroll sends no click, so it never gets here. Touch only: a mouse click on empty
// space keeps what each panel did before (Exposé's backdrop closes it, the rest not).
//
// DOM-free (elements are anything with classList.contains / tagName) so it is
// unit-tested under node (test/empty-tap.test.mjs).

// What a panel does with a click: 'close' or 'none'. `path` is the click's composedPath
// (innermost first); `host` is the panel's own element (a tap on it is on its bare
// background); `blanks` the class names of the blank containers; `active` is false in a
// panel region (the panel is the other half, not over the terminal).
export function emptyTapAction({ pointerType = '', path = [], host = null, blanks = [], active = true } = {}) {
  if (!active || pointerType !== 'touch') return 'none';
  const el = path.find((n) => n && (n.classList || n === host));
  if (!el) return 'none';
  if (host && el === host) return 'close';
  const hit = (c) => el.classList && el.classList.contains(c);
  return blanks.some(hit) ? 'close' : 'none';
}

// Remember what kind of pointer pressed last (a click carries no reliable type).
export class PressKind {
  constructor() { this.type = ''; }
  note(e) { this.type = e?.pointerType || ''; }
}
