// The auto+ (adaptive-probe) scroll verdict: did the program react to the wheel?
//
// The probe lets a wheel-up reach the program, waits a moment, and compares the
// viewport before and after. A program with no mouse tracking on tmux's alternate
// screen gets that wheel as arrow keys, so what "reacting" looks like depends on
// the program:
//
//   - a full-screen scroll (less, a TUI scrolling its own view) shifts most of
//     the screen — the whole-screen test below catches it;
//   - a program that maps Up to something LOCAL — Claude Code's inline (non
//     full-screen) mode over its prompt, a shell's prompt — redraws only a few
//     rows: the prompt swaps to a history entry. On a whole-screen count that is
//     a sliver, the same size as a spinner, so it used to read as "ignored" and
//     the scroll was replayed into copy mode on top of the history step the
//     program had already taken.
//
// So a second test looks where the pointer is. A row near the pointer whose text
// substantially changed (not a spinner glyph or a ticking counter) means the wheel
// is scrolling that part of the screen. The verdict carries the band of rows it is
// about, so scrolling over the prompt and scrolling over the output above it can
// get different answers in the same window.
//
// Dependency-free so it loads under node for the unit tests.

export const PROBE_CELL_FRAC = 0.15;   // >=15% of the screen's cells changed => reacted
export const PROBE_LINE_FRAC = 0.30;   // >=30% of the screen's lines changed => reacted
export const ROW_MIN_CELLS = 4;        // a row "really" changed: at least this many cells...
export const ROW_CELL_FRAC = 0.30;     // ...and this share of its text
export const POINTER_NEAR_ROWS = 1;    // a changed row this close to the pointer is "under" it

// Cells that differ, position by position, between two trimmed row strings.
function changedCells(a, b) {
  const n = Math.max(a.length, b.length);
  let c = 0;
  for (let j = 0; j < n; j++) { if (a[j] !== b[j]) c++; }
  return c;
}

// A row whose text was replaced rather than touched: a prompt swapping to a history
// entry, as opposed to a spinner frame, a cursor, or a counter ticking a digit.
export function rowRewritten(a, b) {
  if (a === b) return false;
  const c = changedCells(a, b);
  return c >= ROW_MIN_CELLS && c >= ROW_CELL_FRAC * Math.max(a.length, b.length);
}

// before/after: the viewport rows as trimmed strings. cols: the terminal width.
// pointerRow: the viewport row under the wheel, or -1 / null if unknown.
//
// Returns { reacted, band, inside }:
//   - reacted: whether the wheel did something where it was aimed;
//   - band: null when the verdict holds for the whole window, else [lo, hi], the
//     rows it is about (both inclusive, padded by POINTER_NEAR_ROWS);
//   - inside: whether the verdict holds for a pointer INSIDE the band (true) or
//     everywhere OUTSIDE it (false). See decisionApplies.
export function probeVerdict(before, after, cols, pointerRow) {
  const none = { reacted: false, band: null, inside: false };
  if (!before || !after) return none;
  const rows = Math.min(before.length, after.length);
  if (!rows) return none;
  let changedLines = 0, cells = 0;
  const rewritten = [];
  for (let i = 0; i < rows; i++) {
    const a = before[i], b = after[i];
    if (a === b) continue;
    changedLines++;
    cells += changedCells(a, b);
    if (rowRewritten(a, b)) rewritten.push(i);
  }
  const cellFrac = cells / (rows * (cols || 80));
  if (cellFrac >= PROBE_CELL_FRAC || changedLines / rows >= PROBE_LINE_FRAC) {
    return { reacted: true, band: null, inside: true };
  }
  if (!rewritten.length) return none;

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
