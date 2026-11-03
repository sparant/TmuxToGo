// The auto+ (adaptive-probe) scroll verdict: did the program react to the wheel?
//
// The probe lets a wheel-up reach the program, waits a moment, and compares the
// viewport before and after. A program with no mouse tracking on tmux's alternate
// screen gets that wheel as arrow keys, so what "reacting" looks like depends on
// the program:
//
//   - a scroll (less, a TUI scrolling its own view): rows reappear at an offset;
//   - a full repaint: most rows are replaced by new text;
//   - a LOCAL reaction — Claude Code's inline (non full-screen) mode over its
//     prompt, a shell's prompt: the few rows of the prompt swap to a history
//     entry, and nothing else moves.
//
// Against all of these stands what changes on its own: a spinner frame, a timer,
// a token counter. Those edit a row in place; a reaction puts different text on
// it. Each changed row is therefore judged by edit distance (Levenshtein), not
// by counting differing positions — a counter going 9s -> 10s inserts one
// character, which shifts every position after it, but is one edit.
//
// The verdict carries the band of rows it is about, so scrolling over the prompt
// and scrolling over the output above it can get different answers in the same
// window. Both kinds can happen at once — a recalled history entry taller than
// the last one grows the prompt box and pushes the output up a row — so the rows
// a scroll offset explains are told apart from the rows it doesn't, and the row
// under the pointer decides which reaction the wheel caused.
//
// Dependency-free so it loads under node for the unit tests.

export const SHIFT_MIN_ROWS = 3;       // a scroll moves at least this many rows...
export const SHIFT_ROW_FRAC = 0.5;     // ...and accounts for this share of the changed rows
export const REPAINT_ROW_FRAC = 0.30;  // >=30% of the screen's rows rewritten => reacted
export const REWRITE_DIST = 0.30;      // a row is rewritten if this share of it was edited...
export const REWRITE_EDITS = 6;        // ...or this many characters, whatever its length
export const MIN_EDITS = 2;            // and never on a single edit (a spinner glyph)
export const POINTER_NEAR_ROWS = 1;    // a rewritten row this close to the pointer is "under" it

// Levenshtein distance over code points (a wide glyph is one edit, not two).
export function editDistance(a, b) {
  if (a === b) return 0;
  const s = Array.from(a), t = Array.from(b);
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  let prev = Array.from({ length: t.length + 1 }, (_, j) => j);
  let cur = new Array(t.length + 1);
  for (let i = 1; i <= s.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= t.length; j++) {
      const sub = prev[j - 1] + (s[i - 1] === t[j - 1] ? 0 : 1);
      cur[j] = Math.min(sub, prev[j] + 1, cur[j - 1] + 1);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[t.length];
}

// A row whose text was replaced rather than edited in place: a prompt swapping to
// a history entry, as opposed to a spinner frame, a cursor, or a counter ticking.
export function rowRewritten(a, b) {
  if (a === b) return false;
  const d = editDistance(a, b);
  if (d < MIN_EDITS) return false;
  const len = Math.max(Array.from(a).length, Array.from(b).length);
  return d >= REWRITE_EDITS || d >= REWRITE_DIST * len;
}

// The offset k at which the changed, non-blank rows of `after` reappear from
// `before` (after[i] === before[i + k]), and how many rows it explains. A wheel-up
// scroll shows older text, so content moves DOWN and k is negative — but either
// direction is the program moving its view.
export function scrollShift(before, after) {
  const rows = Math.min(before.length, after.length);
  const changed = [];
  for (let i = 0; i < rows; i++) {
    if (after[i] !== before[i] && after[i].trim()) changed.push(i);
  }
  let best = { k: 0, rows: 0, changed: changed.length };
  if (!changed.length) return best;
  // Where each row of `before` sits, for O(rows) lookup per offset.
  const at = new Map();
  for (let i = 0; i < rows; i++) {
    if (!at.has(before[i])) at.set(before[i], []);
    at.get(before[i]).push(i);
  }
  const votes = new Map();
  for (const i of changed) {
    for (const j of at.get(after[i]) || []) {
      const k = j - i;
      if (k) votes.set(k, (votes.get(k) || 0) + 1);
    }
  }
  for (const [k, n] of votes) {
    if (n > best.rows || (n === best.rows && Math.abs(k) < Math.abs(best.k))) {
      best = { k, rows: n, changed: changed.length };
    }
  }
  return best;
}

// before/after: the viewport rows as trimmed strings. pointerRow: the viewport
// row under the wheel, or -1 / null if unknown.
//
// Returns { reacted, band, inside }:
//   - reacted: whether the wheel did something where it was aimed;
//   - band: null when the verdict holds for the whole window, else [lo, hi], the
//     rows it is about (both inclusive, padded by POINTER_NEAR_ROWS);
//   - inside: whether the verdict holds for a pointer INSIDE the band (true) or
//     everywhere OUTSIDE it (false). See decisionApplies.
export function probeVerdict(before, after, pointerRow) {
  const none = { reacted: false, band: null, inside: false };
  if (!before || !after) return none;
  const rows = Math.min(before.length, after.length);
  if (!rows) return none;

  const whole = { reacted: true, band: null, inside: true };
  const shift = scrollShift(before, after);
  const scrolled = shift.rows >= SHIFT_MIN_ROWS && shift.rows >= SHIFT_ROW_FRAC * shift.changed;
  // A row the scroll moved into place is not rewritten, whatever its text did.
  const moved = (i) => scrolled && after[i] !== before[i] && after[i] === before[i + shift.k];

  const rewritten = [];
  for (let i = 0; i < rows; i++) {
    if (!moved(i) && rowRewritten(before[i], after[i])) rewritten.push(i);
  }
  if (rewritten.length / rows >= REPAINT_ROW_FRAC) return whole;

  const near = POINTER_NEAR_ROWS;
  const pad = (lo, hi) => [Math.max(0, lo - near), Math.min(rows - 1, hi + near)];
  const hasPointer = Number.isInteger(pointerRow) && pointerRow >= 0;
  if (hasPointer) {
    // The run of rewritten rows reaching the pointer (gaps of one unchanged row,
    // e.g. a prompt box's border, still count as one run).
    const hit = rewritten.filter(r => Math.abs(r - pointerRow) <= near);
    if (hit.length) {
      let lo = Math.min(...hit), hi = Math.max(...hit);
      for (const r of [...rewritten].reverse()) { if (r < lo && lo - r <= 2) lo = r; }
      for (const r of rewritten) { if (r > hi && r - hi <= 2) hi = r; }
      return { reacted: true, band: pad(lo, hi), inside: true };
    }
  }
  // The pointer is on scrolled rows (or on rows nothing touched, beside a scroll):
  // the program moved its view, and that holds wherever the wheel is.
  if (scrolled) return whole;
  if (!rewritten.length) return none;
  // Something was rewritten, just not where the pointer is: scrolling HERE goes to
  // the buffer, but this answer says nothing about the rows that did react.
  return {
    reacted: false,
    band: pad(rewritten[0], rewritten[rewritten.length - 1]),
    inside: false,
  };
}

// Does a cached verdict { band, inside } speak for a wheel at pointerRow? A banded
// verdict with no known pointer row does not — probe again rather than guess.
export function decisionApplies(entry, pointerRow) {
  if (!entry.band) return true;
  if (!Number.isInteger(pointerRow) || pointerRow < 0) return false;
  const [lo, hi] = entry.band;
  return (pointerRow >= lo && pointerRow <= hi) === entry.inside;
}
