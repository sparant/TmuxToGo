// Prose font (item 278, plan-prose-font.md in webtmux-ios, steps 1–5): which pieces of a
// terminal screen may be drawn in a proportional font, and on which cell each one is
// anchored. Pure: no DOM, no xterm, so test/prose-classify.test.mjs runs it under node. The
// drawing is prose-layer.js.
//
// A row is a list of CELLS (one string per terminal column: ' ' for an empty cell, '' for
// the second half of a wide character), so a column is an index; strings from a test go
// through toCells.
//
// Decisions are per RUN (user, 2026-12-03), not per line or block:
//   - lineRuns splits a line at gaps of 2+ spaces (not a sentence's double space), after the
//     indentation, after a list marker, at table delimiters, and where drawing characters
//     (box, blocks, braille, Nerd Font, wide) start or stop. Drawing runs and delimiters are
//     monospace at their cells; text runs are prose. A short drawing run quoted inside a
//     sentence (not lined up with drawing above/below, under 3 characters, not at the line's
//     ends) flows inline in its text run (inlineDrawing).
//   - which gaps anchor (screenPlan, pass 2): a 2–3 space gap anchors only when a run on the
//     line above or below starts (or ends) on the same column; else the runs join. Gaps of
//     4+ spaces always anchor.
//   - a text run is LEFT-anchored (starts on its cell), or RIGHT-anchored (ends on its last
//     cell) when it is right-aligned in monospace: it ends the line near the right edge and
//     starts in the right half; or it ends on the same column as a run on an adjacent line
//     whose start differs.
//   - ASCII art: a text run with more than ~30% punctuation is monospace; in an art region
//     (from an art line to the last art line before a blank line) every run with a symbol
//     in it is monospace too.
//   - diagram regions (2+ lines with drawing or art runs, no blank line between): a label
//     centred between two drawing characters is centred; a run whose symbol sits on the
//     column of a drawing/art symbol above or below is monospace.
//   - columns across lines are not a reason for monospace: anchoring keeps them aligned.
//   - a table needs a row framed by | or + at both ends (or a rule line of -=+|); a | or +
//     in a sentence is text.
//   - screenGate: the whole pane is monospace in copy mode, and for a full-screen or
//     mouse-taking program that is not a prose program (Claude first).
//   - the run holding the cursor is monospace; rows in a selection are monospace (phase 1).

export const toCells = (s) => Array.from(String(s ?? ''));

// Box drawing U+2500–257F, block elements U+2580–259F, geometric shapes U+25A0–25FF (a
// diagram's ▶ ● ◯), braille U+2800–28FF, the BMP private use area U+E000–F8FF (Powerline,
// Nerd Font icons) and the supplementary ones.
const DRAWING = /[─-◿⠀-⣿-\u{F0000}-\u{10FFFD}]/u;
// Wide (two-cell) characters: CJK, Hangul, full-width forms, emoji.
const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{1F300}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{20000}-\u{3FFFD}]/u;
// Punctuation that counts towards "this is art, not prose": everything that is not a
// letter, digit or space, except what ordinary sentences are full of.
const PROSE_PUNCT = new Set([',', ';', ':', "'", '"', '(', ')', '?', '!', '.', '’', '“', '”', '—', '–', '…', '·']);
export const PUNCT_LIMIT = 0.3;
export const SQUEEZE_MAX = 0.12;
// How close to the right edge a run must end to be a right-aligned run of its own.
export const RIGHT_EDGE = 3;

// One cell that is drawn monospace at its cell whatever the line is: a drawing glyph, or
// either half of a wide character.
export const isDrawing = (c) => c === '' || (!!c && (DRAWING.test(c) || WIDE.test(c)));
const isLetterOrDigit = (c) => /[\p{L}\p{N}]/u.test(c);
const textOf = (cells) => cells.join('');

// A list marker at the start of a line's text: a bullet-like symbol or a number, then one
// space. Text after it is a run of its own, so a wrapped item's continuation lines line up.
const MARKER = /^(?:[-*+•·◦‣▪●○◯◆◇⏺⎿>❯✓✗✔✘→]|\d{1,3}[.)])$/u;

// Is this line a table row (framed by | or + at both ends) or a table rule (only -=+|:
// with a | or +)? Its | and + are delimiters: monospace at their cells, and they split runs.
export function tableLine(cells) {
  const s = textOf(cells).trim();
  if (s.length < 3) return null;
  if (/^[-=+|: ]+$/.test(s) && /[|+]/.test(s) && /[-=]{2,}/.test(s)) return 'rule';
  if (/^[|+]/.test(s) && /[|+]$/.test(s)) return 'row';
  return null;
}

// The punctuation density of a run's text: art when over PUNCT_LIMIT (4+ non-space chars).
export function isArt(text) {
  let n = 0; let p = 0;
  for (const c of text) {
    if (c === ' ') continue;
    n++;
    if (!isLetterOrDigit(c) && !PROSE_PUNCT.has(c)) p++;
  }
  return n >= 4 && p / n > PUNCT_LIMIT;
}

// A line's runs: [{ start, end, text, kind }] — `start` the first column, `end` one past
// the last; kind 'text' (prose), 'draw' (drawing glyphs, monospace) or 'delim' (table
// delimiters, monospace). `width`: the line's region width (for right anchoring); text runs
// get `anchor` 'left' or 'right' (the right-edge rule; the adjacent-line rule is screenPlan's).
export function lineRuns(cells, { width = cells.length, flow = null } = {}) {
  const runs = [];
  const table = tableLine(cells);
  // `flow`: columns of drawing characters quoted in the text (inlineDrawing): text, not drawing.
  const kindOf = (c, x) => {
    if (c === ' ') return 'gap';
    if (flow?.has(x)) return 'text';
    if (isDrawing(c)) return 'draw';
    if (table === 'rule') return 'delim';
    if (table === 'row' && (c === '|' || c === '+')) return 'delim';
    return 'text';
  };
  const n = cells.length;
  let i = 0;
  while (i < n) {
    const k = kindOf(cells[i], i);
    if (k === 'gap') { i++; continue; }
    if (k !== 'text') {
      let j = i + 1;
      while (j < n && kindOf(cells[j], j) === k) j++;
      runs.push({ start: i, end: j, text: cells.slice(i, j).join(''), kind: k });
      i = j;
      continue;
    }
    let j = i; let last = i;
    while (j < n) {
      const kj = kindOf(cells[j], j);
      if (kj === 'text') { last = j; j++; continue; }
      if (kj !== 'gap') break;
      let g = j;
      while (g < n && cells[g] === ' ') g++;
      if (g >= n || kindOf(cells[g], g) !== 'text') break;
      const sentence = g - j === 2 && /[.!?]/.test(cells[j - 1]);
      if (g - j >= 2 && !sentence) break;
      j = g;
    }
    runs.push({ start: i, end: last + 1, text: cells.slice(i, last + 1).join(''), kind: 'text' });
    i = last + 1;
  }
  // Right-aligned: a text run after a gap (2+ spaces, or the indentation) that ends the line
  // near the right edge and starts in the right half (Claude's "✔ Update installed").
  const afterGap = (r) => r.start >= 2 && cells[r.start - 1] === ' ' && cells[r.start - 2] === ' ';
  const lastRun = runs.length ? runs[runs.length - 1] : null;
  for (const r of runs) {
    if (r.kind !== 'text') continue;
    r.gap = afterGap(r);
    r.anchor = r === lastRun && r.gap && r.end >= width - RIGHT_EDGE && r.start >= width / 2 ? 'right' : 'left';
  }
  // A leading list marker ("⏺ ", "- ", "12. ") is a run of its own — not in a right-aligned run.
  if (runs.length && runs[0].kind === 'text' && runs[0].anchor === 'left') {
    const r = runs[0];
    const sp = r.text.indexOf(' ');
    if (sp > 0) {
      const head = Array.from(r.text.slice(0, sp));
      if (MARKER.test(head.join('')) && sp + 1 < r.text.length) {
        const tail = r.start + head.length + 1;
        runs.splice(0, 1,
          { start: r.start, end: r.start + head.length, text: head.join(''), kind: 'text', anchor: 'left', gap: r.gap },
          { start: tail, end: r.end, text: cells.slice(tail, r.end).join(''), kind: 'text', anchor: 'left', gap: false });
      }
    }
  }
  return runs;
}

// Drawing characters quoted inside a sentence flow in the text (user, 2026-12-03: a lone ─
// and "│ text │" in a numbered list were anchored at their cells and opened holes in the
// prose). A run of drawing characters on a line is STRUCTURAL — anchored at its cells — when
// it is 3+ characters (rules, borders), starts or ends the line's text (box sides, tree
// branches), or one of its cells lines up with a drawing character on the line above or below
// at the same column. Wide characters (CJK, emoji) always keep their two cells. The others
// flow inline in their text run (drawn in the terminal's font, at the flow's position).
// Returns, per line, the Set of columns that flow (null when none).
export function inlineDrawing(lines) {
  const draws = lines.map((cells) => cells.map((c) => isDrawing(c)));
  return lines.map((cells, i) => {
    let first = -1; let last = -1;
    cells.forEach((c, x) => { if (c !== ' ' && c !== '') { if (first < 0) first = x; last = x; } });
    if (first < 0) return null;
    let out = null;
    for (let x = first; x <= last;) {
      if (!draws[i][x]) { x++; continue; }
      let j = x; while (j <= last && draws[i][j]) j++;
      const run = cells.slice(x, j);
      const structural = run.length >= 3 || x === first || j - 1 === last
        || run.some((c) => c === '' || WIDE.test(c))
        || run.some((_, k) => draws[i - 1]?.[x + k] || draws[i + 1]?.[x + k]);
      if (!structural) { out = out || new Set(); for (let k = x; k < j; k++) out.add(k); }
      x = j;
    }
    return out;
  });
}

// A line's text runs (the earlier API, kept for tests and callers).
export const splitRuns = (cells) => lineRuns(cells).filter((r) => r.kind === 'text');

// How to draw a run measured `width` px wide in `cells` cells of `cellWidth` px:
// { mode: 'prose', scale } (scale ≤ 1 squeezes), or { mode: 'mono' } when even a 12%
// squeeze would not fit.
export function fitRun(width, cells, cellWidth, maxSqueeze = SQUEEZE_MAX) {
  const room = cells * cellWidth;
  if (!(width > 0) || width <= room) return { mode: 'prose', scale: 1 };
  const scale = room / width;
  return scale >= 1 - maxSqueeze ? { mode: 'prose', scale } : { mode: 'mono' };
}

// The index of the run holding the cursor: the last run starting at or before it — the run it
// is in, or any later point of the line after it (trailing spaces, a gap). So typing at a
// prompt never flips the font: "word␣␣" and "word␣␣x" both keep the typed run monospace
// (user bug, 2026-12-03; the drawn prose cursor that removes this rule is phase 2). -1 when
// the cursor is before the first run.
export function cursorRun(runs, x) {
  if (!Number.isInteger(x) || x < 0) return -1;
  let k = -1;
  runs.forEach((r, i) => { if (r.start <= x) k = i; });
  return k;
}

// ---- step 1: the screen-wide gate ---------------------------------------------------
// Programs that mix prose and drawing, so a full-screen or mouse-taking one still gets
// the prose font (Claude's fullscreen renderer uses both). App keys as the server's
// recognition names them (pkg/tmux/appkey.go).
export const PROSE_PROGRAMS = Object.freeze(['claude', 'codex', 'gemini']);

// Is the pane's program one of those? `app` is the server's recognised app key (layout
// activePaneApp.key, item 195; item 279 makes it see through containers); `command`
// (#{pane_current_command}) is a fallback: the name itself, or Claude Code's
// version-named process.
export function isProseProgram({ app = null, command = null } = {}) {
  if (typeof app === 'string' && PROSE_PROGRAMS.includes(app)) return true;
  const c = typeof command === 'string' ? command.trim().toLowerCase() : '';
  if (!c) return false;
  if (PROSE_PROGRAMS.some((p) => c === p || c.startsWith(`${p}-`))) return true;
  return /^\d+\.\d+\.\d+$/.test(c);       // Claude Code's process is named for its version
}

// { mono: true, reason } when the whole screen must be monospace, else { mono: false }.
// `gate: false` (the trial default, prose-mode.js gate()) ignores the alternate screen and
// the mouse: only copy mode makes the pane monospace.
export function screenGate({ copyMode = false, altScreen = false, mouse = false, multiPane = false, app = null, command = null, gate = true } = {}) {
  if (copyMode) return { mono: true, reason: 'copy mode' };
  if (multiPane) return { mono: true, reason: 'split tmux panes' };
  if (gate && (altScreen || mouse) && !isProseProgram({ app, command })) {
    return { mono: true, reason: altScreen ? 'full-screen program' : 'program takes the mouse' };
  }
  return { mono: false, reason: '' };
}

// ---- the whole screen ---------------------------------------------------------------
// What to draw on each screen row: [{ runs, why }] — `runs` every run (absolute columns):
// kind 'text' runs are prose unless `mono` says why not ('art', 'cursor'); 'draw' and
// 'delim' runs are monospace. `why` lists the reasons for the debug readout. A row with a
// prose run is drawn by the layer (everything else on it monospace at its cells); a row
// without is xterm's own.
//
// rows: per row its cells; regions: the panes, [{ left, top, width, height, gate }]
// (default: the whole screen, smart); cursor: { x, y } or null; selection: [fromRow,
// toRow] or null.
export function screenPlan(rows, { regions = null, cursor = null, selection = null } = {}) {
  const out = rows.map(() => ({ runs: [], why: [] }));
  const cols = rows.reduce((n, r) => Math.max(n, r.length), 0);
  const list = regions || [{ left: 0, top: 0, width: cols, height: rows.length, gate: { mono: false } }];
  for (const g of list) {
    const top = Math.max(0, g.top); const bottom = Math.min(rows.length, g.top + g.height);
    if (bottom <= top) continue;
    if (g.gate?.mono) {
      for (let y = top; y < bottom; y++) out[y].why.push(`gate: ${g.gate.reason}`);
      continue;
    }
    const sub = [];
    for (let y = top; y < bottom; y++) sub.push(rows[y].slice(g.left, g.left + g.width));
    const flows = inlineDrawing(sub);
    const lines = sub.map((cells, i) => lineRuns(cells, { width: g.width, flow: flows[i] }));
    // Which gaps anchor (pass 2): a gap of 2–3 spaces between two text runs is kept as an
    // anchor only when the line above or below has a run starting (or ending, for the right
    // side) on the same column; otherwise it is ordinary spacing and the runs join. Gaps of 4+
    // spaces, the indentation, right-edge runs, delimiters, drawing and art always anchor.
    const starts = lines.map((runs) => new Set(runs.map((r) => r.start)));
    const ends = lines.map((runs) => new Set(runs.map((r) => r.end)));
    const near = (sets, i, c) => !!(sets[i - 1]?.has(c) || sets[i + 1]?.has(c));
    lines.forEach((runs, i) => {
      for (let k = runs.length - 1; k >= 1; k--) {
        const r = runs[k]; const prev = runs[k - 1];
        if (r.kind !== 'text' || prev.kind !== 'text' || r.anchor === 'right') continue;
        const gap = r.start - prev.end;
        if (gap < 2 || gap >= 4 || isArt(r.text) || isArt(prev.text)) continue;
        if (near(starts, i, r.start) || near(ends, i, r.end) || near(ends, i, prev.end)) continue;
        prev.end = r.end;
        prev.text = sub[i].slice(prev.start, r.end).join('');
        runs.splice(k, 1);
      }
    });
    // Art: text runs dense with punctuation; the region spans the first to the last such line.
    lines.forEach((runs) => runs.forEach((r) => { if (r.kind === 'text' && isArt(r.text)) r.mono = 'art'; }));
    // Inside an art region — from one art line to the last art line before a blank line —
    // any run with a symbol in it belongs to the picture.
    const artLine = lines.map((runs) => runs.some((r) => r.mono === 'art'));
    const inRegion = lines.map(() => false);
    for (let i = 0; i < lines.length; i++) {
      if (!artLine[i]) continue;
      let j = i;
      for (let k = i + 1; k < lines.length && lines[k].length; k++) if (artLine[k]) j = k;
      for (let k = i; k <= j; k++) inRegion[k] = true;
      i = j;
    }
    lines.forEach((runs, i) => {
      if (!inRegion[i]) return;
      for (const r of runs) if (r.kind === 'text' && !r.mono && /[^\p{L}\p{N}\s]/u.test(r.text)) r.mono = 'art';
    });
    // Diagram regions: in a stretch of lines without a blank line, from the first to the last
    // line with a drawing or art run, when there are 2+ such lines. Inside one:
    //  (a) a text run between two drawing characters on its line, centred between them in
    //      monospace (±1 cell), is centred there;
    //  (b) a text run with a symbol on the same column as a drawing or art symbol on the line
    //      above or below (not a horizontal line) belongs to the drawing: monospace.
    const HORIZ = /[\u2500\u2501\u2504\u2505\u2508\u2509\u254C\u254D\u2550\-=_]/u;
    const marks = lines.map((runs, i) => {
      const m = new Set();
      for (const r of runs) {
        if (!(r.kind === 'draw' || r.kind === 'delim' || r.mono === 'art')) continue;
        for (let x = r.start; x < r.end; x++) { const c = sub[i][x]; if (c && c !== ' ' && !HORIZ.test(c) && !isLetterOrDigit(c)) m.add(x); }
      }
      return m;
    });
    const hasMark = lines.map((runs) => runs.some((r) => r.kind === 'draw' || r.kind === 'delim' || r.mono === 'art'));
    const diagram = lines.map(() => false);
    for (let i = 0; i < lines.length;) {
      if (!lines[i].length) { i++; continue; }
      let j = i; while (j + 1 < lines.length && lines[j + 1].length) j++;
      const marked = []; for (let k = i; k <= j; k++) if (hasMark[k]) marked.push(k);
      if (marked.length >= 2) for (let k = marked[0]; k <= marked[marked.length - 1]; k++) diagram[k] = true;
      i = j + 1;
    }
    lines.forEach((runs, i) => {
      if (!diagram[i]) return;
      runs.forEach((r, k) => {
        if (r.kind !== 'text' || r.mono) return;
        for (let x = r.start; x < r.end; x++) {
          const c = sub[i][x];
          if (c === ' ' || isLetterOrDigit(c)) continue;
          if (marks[i - 1]?.has(x) || marks[i + 1]?.has(x)) { r.mono = 'diagram'; return; }
        }
        const left = runs[k - 1]; const right = runs[k + 1];
        const edge = (x) => x?.kind === 'draw' || x?.kind === 'delim';
        if (edge(left) && edge(right)) {
          const a = r.start - left.end; const b = right.start - r.end;
          if (Math.abs(a - b) <= 1) { r.anchor = 'center'; r.center = (left.end + right.start) / 2; }
        }
      });
    });
    // Right-aligned columns: a text run (after a gap) ending on the same column as one on an
    // adjacent line whose start differs.
    lines.forEach((runs, i) => runs.forEach((r) => {
      if (r.kind !== 'text' || r.anchor !== 'left' || !r.gap) return;
      for (const other of [lines[i - 1], lines[i + 1]]) {
        if (other?.some((o) => o.kind === 'text' && o.gap && o.end === r.end && o.start !== r.start)) { r.anchor = 'right'; break; }
      }
    }));
    lines.forEach((runs, i) => {
      const y = top + i;
      if (!runs.length) return;
      const abs = runs.map((r) => ({ ...r, start: r.start + g.left, end: r.end + g.left, ...(r.center !== undefined ? { center: r.center + g.left } : {}) }));
      if (selection && y >= selection[0] && y <= selection[1]) { out[y].why.push('selection'); return; }
      if (cursor && cursor.y === y) {
        const texts = abs.filter((r) => r.kind === 'text');
        const k = cursorRun(texts, cursor.x);
        if (k >= 0) { texts[k].mono = 'cursor'; out[y].why.push('cursor'); }
      }
      if (diagram[i]) out[y].why.push('diagram');
      if (inRegion[i]) out[y].why.push(abs.some((r) => r.mono === 'art') ? 'art' : 'in art region');
      if (abs.some((r) => r.kind === 'draw')) out[y].why.push('drawing');
      if (abs.some((r) => r.kind === 'delim')) out[y].why.push('table');
      if (abs.some((r) => r.anchor === 'right' && !r.mono)) out[y].why.push('right-anchored');
      out[y].runs.push(...abs);
    });
  }
  return out;
}

// The panes of a tmux window as screen regions, or null for "the whole screen". The
// window's panes are placed from the screen's top-left (tmux's status line, when shown,
// is below them); when the window does not fit the screen as it is (a cropped or
// panned window), the whole screen is one monospace region.
export function paneRegions(panes, { cols, rows, gateOf }) {
  if (!Array.isArray(panes) || panes.length < 2) return null;
  const right = Math.max(...panes.map((p) => (p.left | 0) + (p.width | 0)));
  const bottom = Math.max(...panes.map((p) => (p.top | 0) + (p.height | 0)));
  if (right !== cols || bottom > rows) {
    return [{ left: 0, top: 0, width: cols, height: rows, gate: { mono: true, reason: 'split tmux panes (window not fully shown)' } }];
  }
  return panes.map((p) => ({ left: p.left | 0, top: p.top | 0, width: p.width | 0, height: p.height | 0, gate: gateOf(p), pane: p.id }));
}
