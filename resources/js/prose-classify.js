// Prose font (item 278, plan-prose-font.md in webtmux-ios): which rows of a terminal
// screen may be drawn in a proportional font, and where each piece of text on such a
// row starts. Pure: no DOM, no xterm, so test/prose-classify.test.mjs runs it under
// node. The drawing is prose-layer.js.
//
// A row is a list of CELLS (one string per terminal column, ' ' for an empty cell), so
// a column is an index: a string from a test goes through toCells.
//
// The algorithm (the plan's steps 1–4):
//   1. screenGate — a full-screen program (alternate screen) or one that asked for the
//      mouse makes the whole screen monospace, unless it is a program known to mix prose
//      and drawing (Claude first). Copy mode makes it monospace too.
//   2. classifyRows — per block (a run of non-blank rows) monospace when any row has
//      box/block/braille/private-use or wide glyphs, an ASCII table shape, columns shared
//      with another row, or dense punctuation; otherwise prose.
//   3. splitRuns / fitRun — a prose row splits into runs at every gap of 2+ spaces, after
//      the leading indentation and after a list marker; each run starts at its own column.
//      A run wider than its cells is squeezed by up to 12%, else drawn monospace.
//   4. cursorRun — the run holding the cursor stays monospace.

export const toCells = (s) => Array.from(String(s ?? ''));

// ---- glyph classes ------------------------------------------------------------------
// Box drawing U+2500–257F, block elements U+2580–259F, braille U+2800–28FF, the BMP
// private use area U+E000–F8FF (Powerline, Nerd Font icons) and the supplementary ones.
const DRAWING = /[─-▟⠀-⣿-\u{F0000}-\u{10FFFD}]/u;
// Wide (two-cell) characters: CJK, Hangul, full-width forms, emoji.
const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{1F300}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{20000}-\u{3FFFD}]/u;
// A rule: only horizontal box lines or ASCII -=_ (3 or more), spaces around them.
const RULE = /^\s*(?:[─━┄┅┈┉╌╍═╴-╾]{3,}|[-=_]{3,})\s*$/u;

// Punctuation that counts towards "this is drawing, not prose": everything that is not a
// letter, digit or space, except what ordinary sentences are full of.
const PROSE_PUNCT = new Set([',', ';', ':', "'", '"', '(', ')', '?', '!', '.', '’', '“', '”', '—', '–']);
export const PUNCT_LIMIT = 0.3;
export const SQUEEZE_MAX = 0.12;

const isLetterOrDigit = (c) => /[\p{L}\p{N}]/u.test(c);
const blank = (cells) => cells.every((c) => c === ' ' || c === '');
const textOf = (cells) => cells.join('');

// Why a single row forces its block monospace, or null.
export function rowMark(cells, { wide = false } = {}) {
  if (wide) return 'wide';
  const t = textOf(cells);
  if (DRAWING.test(t)) return 'drawing';
  if (WIDE.test(t)) return 'wide';
  const s = t.trim();
  if (!s) return null;
  // ASCII table: a row framed by | or + at both ends, or a rule of -=+| with a | or + in it.
  if (s.length >= 3 && /^[|+]/.test(s) && /[|+]$/.test(s)) return 'table';
  if (/^[-=+|: ]+$/.test(s) && /[|+]/.test(s) && /[-=]{2,}/.test(s)) return 'table';
  // Dense punctuation: ASCII art, progress bars, separators.
  let n = 0; let p = 0;
  for (const c of s) {
    if (c === ' ') continue;
    n++;
    if (!isLetterOrDigit(c) && !PROSE_PUNCT.has(c)) p++;
  }
  if (n >= 6 && p / n > PUNCT_LIMIT) return 'punct';
  return null;
}

// Is this row a horizontal rule (a separator line)? Rules are monospace themselves but
// split blocks, so Claude's input-box rules do not pull the prose above them into mono.
export const isRule = (cells) => RULE.test(textOf(cells));

// The columns around this row's gaps of 2+ spaces (inner gaps only: after the first text
// and before more): `starts` — where the word after a gap begins; `ends` — where the word
// before it ends (exclusive). A gap after a sentence end (. ! ?) is a typist's double
// space, not alignment, and is skipped.
export function gapColumns(cells) {
  const starts = []; const ends = [];
  const n = cells.length;
  let i = 0;
  while (i < n && cells[i] === ' ') i++;          // leading indentation
  while (i < n) {
    if (cells[i] !== ' ') { i++; continue; }
    let j = i;
    while (j < n && cells[j] === ' ') j++;
    if (j >= n) break;                            // trailing spaces
    if (j - i >= 2 && !/[.!?]/.test(cells[i - 1])) { ends.push(i); starts.push(j); }
    i = j;
  }
  return { starts, ends };
}

// Rows → per-row 'blank' | 'prose' | 'mono', and why ({ kinds, reasons }).
// opts.wide: per-row booleans (the row holds a two-cell character).
export function classifyRows(rows, { wide = [] } = {}) {
  const kinds = rows.map((r) => (blank(r) ? 'blank' : null));
  const reasons = rows.map(() => '');
  const flush = (from, to) => {
    if (from >= to) return;
    let why = '';
    for (let y = from; y < to && !why; y++) why = rowMark(rows[y], { wide: !!wide[y] }) || '';
    if (!why && to - from > 1) {
      // Columns: a gap column (word start or word end) shared by two or more rows.
      const seenS = new Map(); const seenE = new Map();
      outer: for (let y = from; y < to; y++) {
        const g = gapColumns(rows[y]);
        for (const [cols, seen] of [[g.starts, seenS], [g.ends, seenE]]) {
          for (const c of cols) {
            if (seen.has(c) && seen.get(c) !== y) { why = 'columns'; break outer; }
            seen.set(c, y);
          }
        }
      }
    }
    for (let y = from; y < to; y++) { kinds[y] = why ? 'mono' : 'prose'; reasons[y] = why; }
  };
  let start = 0;
  for (let y = 0; y <= rows.length; y++) {
    const end = y === rows.length || kinds[y] === 'blank' || isRule(rows[y]);
    if (!end) continue;
    flush(start, y);
    if (y < rows.length && kinds[y] !== 'blank') { kinds[y] = 'mono'; reasons[y] = 'rule'; }
    start = y + 1;
  }
  return { kinds, reasons };
}

// A list marker at the start of a row's text: a bullet-like symbol or a number, then one
// space. Text after it is anchored, so a wrapped item's continuation lines (indented to
// the text) still line up with it.
const MARKER = /^(?:[-*+•·◦‣▪●○◆◇⏺⎿>✓✗✔✘→]|\d{1,3}[.)])$/u;

// Anchored runs of a prose row: [{ start, end, text }] — `start` its first column, `end`
// one past its last non-space column. Split at gaps of 2+ spaces (but not a double space
// after a sentence end), after the indentation, and after a leading list marker.
export function splitRuns(cells) {
  const runs = [];
  const n = cells.length;
  let i = 0;
  while (i < n) {
    while (i < n && cells[i] === ' ') i++;
    if (i >= n) break;
    let j = i; let lastText = i;
    while (j < n) {
      if (cells[j] !== ' ') { lastText = j; j++; continue; }
      let k = j;
      while (k < n && cells[k] === ' ') k++;
      if (k >= n) break;
      // A typist's double space after a sentence end is not alignment: the run goes on.
      const sentence = k - j === 2 && /[.!?]/.test(cells[j - 1]);
      if (k - j >= 2 && !sentence) break;
      j = k;
    }
    runs.push({ start: i, end: lastText + 1, text: cells.slice(i, lastText + 1).join('') });
    i = lastText + 1;
  }
  // A leading marker ("⏺ ", "- ", "12. ") becomes a run of its own.
  if (runs.length) {
    const r = runs[0];
    const sp = r.text.indexOf(' ');
    if (sp > 0) {
      const head = Array.from(r.text.slice(0, sp));
      if (MARKER.test(head.join('')) && sp + 1 < r.text.length) {
        const tailStart = r.start + head.length + 1;
        runs.splice(0, 1,
          { start: r.start, end: r.start + head.length, text: head.join('') },
          { start: tailStart, end: r.end, text: cells.slice(tailStart, r.end).join('') });
      }
    }
  }
  return runs;
}

// How to draw a run measured `width` px wide in `cells` cells of `cellWidth` px:
// { mode: 'prose', scale } (scale ≤ 1 squeezes), or { mode: 'mono' } when even a 12%
// squeeze would not fit.
export function fitRun(width, cells, cellWidth, maxSqueeze = SQUEEZE_MAX) {
  const room = cells * cellWidth;
  if (!(width > 0) || width <= room) return { mode: 'prose', scale: 1 };
  const scale = room / width;
  return scale >= 1 - maxSqueeze ? { mode: 'prose', scale } : { mode: 'mono' };
}

// The index of the run the cursor is in or just after (typing at its end, or after the
// space that follows a prompt), or -1.
export function cursorRun(runs, x) {
  if (!Number.isInteger(x) || x < 0) return -1;
  return runs.findIndex((r) => x >= r.start && x <= r.end + 1);
}

// ---- step 1: the screen-wide gate ---------------------------------------------------
// Programs that mix prose and drawing, so a full-screen or mouse-taking one still gets
// the prose font (Claude's fullscreen renderer uses both). App keys as the server's
// recognition names them (pkg/tmux/appkey.go).
export const PROSE_PROGRAMS = Object.freeze(['claude', 'codex', 'gemini']);

// Is the pane's program one of those? `app` is the recognised app key (layout
// activePaneApp.key) when there is one; `command` (#{pane_current_command}) is the
// fallback heuristic: the name itself, or Claude Code's version-named process.
export function isProseProgram({ app = null, command = null } = {}) {
  if (typeof app === 'string' && app) return PROSE_PROGRAMS.includes(app);
  const c = typeof command === 'string' ? command.trim().toLowerCase() : '';
  if (!c) return false;
  if (PROSE_PROGRAMS.some((p) => c === p || c.startsWith(`${p}-`))) return true;
  return /^\d+\.\d+\.\d+$/.test(c);       // Claude Code's process is named for its version
}

// { mono: true, reason } when the whole screen must be monospace, else { mono: false }.
export function screenGate({ copyMode = false, altScreen = false, mouse = false, multiPane = false, app = null, command = null } = {}) {
  if (copyMode) return { mono: true, reason: 'copy mode' };
  if (multiPane) return { mono: true, reason: 'split tmux panes' };
  if ((altScreen || mouse) && !isProseProgram({ app, command })) {
    return { mono: true, reason: altScreen ? 'full-screen program' : 'program takes the mouse' };
  }
  return { mono: false, reason: '' };
}
