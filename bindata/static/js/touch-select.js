// Long-press to select, on touch screens — the pure parts.
//
// One finger already scrolls the terminal, so selecting needs a gesture of its
// own: hold still for HOLD_MS, then drag. A finger that moves more than
// HOLD_SLOP_PX before the hold fires was a scroll, and the hold is cancelled.
// A hold that never moves selects the word under the finger, as iOS does.
//
// Dependency-free so it loads under node for the unit tests.

export const HOLD_MS = 450;
export const HOLD_SLOP_PX = 10;

export function movedPastSlop(x0, y0, x1, y1, slop = HOLD_SLOP_PX) {
  return Math.hypot(x1 - x0, y1 - y0) > slop;
}

// The word in `line` at column `col`: the run of non-blank characters around it,
// as [start, end) columns. On a blank, just that one cell.
export function wordAt(line, col) {
  const s = Array.from(String(line ?? ''));
  const c = Math.max(0, Math.min(col, Math.max(0, s.length - 1)));
  const blank = (ch) => ch === undefined || /\s/.test(ch);
  if (blank(s[c])) return { start: c, end: c + 1 };
  let a = c, b = c + 1;
  while (a > 0 && !blank(s[a - 1])) a--;
  while (b < s.length && !blank(s[b])) b++;
  return { start: a, end: b };
}

// Dragging a selection scrolls history once the finger is PAST the pane's edge
// (mouse-mode.js edgeScrollDir). Where the pane is flush with the screen edge
// there is no past, so a strip inside the edge stands in — for a finger, a
// third of a row rather than a mouse's 3px, and never a whole row (the drag
// along the first or last line must not scroll it away).
export function touchFlushBand(rowHeight) {
  return Math.max(3, Math.round((Number(rowHeight) || 0) / 3));
}
