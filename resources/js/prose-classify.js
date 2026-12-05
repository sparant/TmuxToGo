// Prose font (item 278). The standing design is DESIGN-prose-font.md in webtmux-ios (the rules
// below, the cases they cover, the known limits); change it with any behaviour change here.
// History: plan-prose-font.md there. This file: which characters of a terminal
// screen are drawn in a proportional font, and where each run of text sits. Pure: no DOM, no
// xterm, so test/prose-classify.test.mjs runs it under node. The drawing is prose-layer.js.
//
// A row is a list of CELLS (one string per terminal column: ' ' for an empty cell, '' for
// the second half of a wide character), so a column is an index; strings from a test go
// through toCells.
//
// Three rules (user, 2026-12-03: "my goal was an easy to understand heuristic"; the wording and
// the "how it's detected" details are DESIGN-prose-font.md's). A line is cut into runs at gaps of
// 2+ spaces, where the font changes, and around a real column a single space away (cutAtColumns,
// cutAtMarks).
//   (A real column needs two lines with the wide gap at its start, or a neighbour's gap plus a
//   second shared start, as a table has; one line's gap pins only its own run; a run cut off at a single space is never a right-aligned column's end.)
//   1. WHICH FONT. Drawing characters, art-like runs (isArt) and a frame's top or bottom edge
//      (isFrameEdge) are monospace; every other run the friendly font.
//   2. WHERE IT SITS. A run lines up with its column, the runs overlapping it above and below
//      that stand apart (a line's first run by its start only; pinRuns): pinned by the edge more of them share (ends: right-anchored).
//      Without one it is
//      pinned when it stands apart (right-anchored as the line's last run near the right edge, else
//      by its start when it begins the line's text or follows a wide gap) and flows otherwise. A
//      run too wide for its cells is monospace (fitRun).
//   3. EXCEPTIONS (monospace). What is being typed (typingBlock; not while copy mode is on), and
//      tmux's rectangle selection (screenGate; the layer glides the runs to their cells); and the
//      screen-wide gate switch (off by default) for full-screen programs.

export const toCells = (s) => Array.from(String(s ?? ''));

// Box drawing U+2500–257F, block elements U+2580–259F, geometric shapes U+25A0–25FF (a
// diagram's ▶ ● ◯), braille U+2800–28FF, the BMP private use area U+E000–F8FF (Powerline,
// Nerd Font icons) and the supplementary ones.
const DRAWING = /[\u2500-\u25FF\u2800-\u28FF\uE000-\uF8FF\u{F0000}-\u{10FFFD}]/u;
// Wide (two-cell) characters: CJK, Hangul, full-width forms, emoji.
const WIDE = /[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u{1F300}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{20000}-\u{3FFFD}]/u;
export const isWide = (ch) => WIDE.test(ch);
// Punctuation that counts towards "this is art, not prose": everything that is not a
// letter, digit or space, except what ordinary sentences are full of.
const PROSE_PUNCT = new Set([',', ';', ':', "'", '"', '(', ')', '?', '!', '.', '’', '“', '”', '—', '–', '…', '·']);
export const PUNCT_LIMIT = 0.3;
// A wide gap: this many spaces pin the run after it (rule 2c).
export const WIDE_GAP = 4;
// A gap this wide (wider than a sentence's double space) makes a column that cuts the lines above
// and below at a single space (cutAtColumns).
export const COLUMN_GAP = 3;
// How close to the right edge the line's last run must end to be right-anchored (rule 2).
export const RIGHT_EDGE = 3;

// Rule 1: a cell drawn in the monospace font whatever its run: a drawing glyph, or either
// half of a wide character.
export const isDrawing = (c) => c === '' || (!!c && (DRAWING.test(c) || WIDE.test(c)));
const isLetterOrDigit = (c) => /[\p{L}\p{N}]/u.test(c);

// Rule 1: a run's text is art when more than PUNCT_LIMIT of its (4+) non-space characters
// are punctuation other than a sentence's.
export function isArt(text) {
  let n = 0; let p = 0;
  for (const c of text) {
    if (c === ' ') continue;
    n++;
    if (!isLetterOrDigit(c) && !PROSE_PUNCT.has(c)) p++;
  }
  return n >= 4 && p / n > PUNCT_LIMIT;
}

// A line's runs (rules 1 and 2's cut): [{ start, end, text, kind, mono, gap }] — `start` the
// first column, `end` one past the last; kind 'draw' (drawing characters) or 'text'; `mono`
// 'art' for an art-like text run; `gap` the spaces before it (-1 for the first run).
export function lineRuns(cells) {
  const out = [];
  const n = cells.length;
  let i = 0; let prevEnd = -1;
  while (i < n) {
    if (cells[i] === ' ') { i++; continue; }
    // A stretch of text joined by single spaces (a gap of 2+ ends it)…
    let j = i;
    while (j < n && (cells[j] !== ' ' || (j + 1 < n && cells[j + 1] !== ' ' && j > i))) j++;
    // …cut where the font changes: drawing characters against the rest.
    const piece = [];
    let k = i;
    while (k < j) {
      const d = isDrawing(cells[k]);
      let e = k + 1;
      // (Text joins over single spaces; drawing characters do not: each border is its own run.)
      while (e < j && (cells[e] === ' ' ? !d && e + 1 < j && !isDrawing(cells[e + 1]) : isDrawing(cells[e]) === d)) e++;
      let end = e; while (end > k && cells[end - 1] === ' ') end--;
      piece.push({ start: k, end, kind: d ? 'draw' : 'text' });
      k = e; while (k < j && cells[k] === ' ') k++;
    }
    for (const r of piece) {
      r.text = cells.slice(r.start, r.end).join('');
      r.gap = prevEnd < 0 ? -1 : r.start - prevEnd;
      if (r.kind === 'text' && isArt(r.text)) r.mono = 'art';
      prevEnd = r.end;
      out.push(r);
    }
    i = j;
  }
  return out;
}

// Rule 2's cut, sharpened (user, 2026-12-03, the Claude limits table): a line is also cut at a
// single space when the word after it starts on a column that runs after a gap of 3+ spaces use
// on two of the lines (this, above, below), or on one neighbour that shares a second run start with
// this line — a real column, never an ordinary word start or a sentence's double
// space, so wrapped prose never splits by coincidence (fixture prose-chance). lines: per line its runs (lineRuns); cells: per line its cells. Returns
// the lines' runs, re-cut.
export function cutAtColumns(lines, cells) {
  const colStarts = lines.map((runs) => new Set(runs.filter((r) => r.gap >= COLUMN_GAP).map((r) => r.start)));
  // A column needs two witnesses (item 278, 2026-12-04, the wrapped paragraph whose "shraed" began
  // under a lone "i'm"): two lines with the wide gap at that start, or one neighbour's wide gap
  // plus a second start (after a gap of 2+) that the neighbour and this line share, as a table's
  // rows do. One line's gap alone pins only its own run.
  const starts = lines.map((runs) => new Set(runs.filter((r) => r.gap >= 2).map((r) => r.start)));
  const near = (i, c) => {
    const wide = [i - 1, i, i + 1].filter((k) => colStarts[k]?.has(c));
    if (wide.length >= 2) return true;
    return [i - 1, i + 1].some((k) => colStarts[k]?.has(c) && [...starts[k]].some((x) => x !== c && starts[i].has(x)));
  };
  return lines.map((runs, i) => {
    const out = [];
    for (const r of runs) {
      if (r.kind !== 'text' || r.mono) { out.push(r); continue; }   // art sits on its cells already
      let from = r.start; let gap = r.gap;
      for (let x = r.start + 1; x < r.end; x++) {
        if (cells[i][x - 1] === ' ' && cells[i][x] !== ' ' && near(i, x)) {
          out.push({ ...textRun(cells[i], from, x - 1, gap), cut: from !== r.start, cutAfter: true });
          from = x; gap = 1;
        }
      }
      out.push(from === r.start ? r : { ...textRun(cells[i], from, r.end, gap), cut: true });
    }
    return out;
  });
}
const textRun = (cells, start, end, gap) => {
  const r = { start, end, kind: 'text', text: cells.slice(start, end).join(''), gap };
  if (isArt(r.text)) r.mono = 'art';
  return r;
};

// Rule 1, sharpened (user, 2026-12-03, dua-cli): a frame's top or bottom edge — a line whose text
// starts with a frame corner and ends with one (┌…┐, └…┘, ╭…╮) — is drawing as a whole: its text
// runs (a title, key hints) are monospace too (mono 'edge'), so the edge stays on its cells.
const LEFT_CORNER = /[┌┍┎┏╭╒╓╔└┕┖┗╰╘╙╚]/;
const RIGHT_CORNER = /[┐┑┒┓╮╕╖╗┘┙┚┛╯╛╜╝]/;
export const isFrameEdge = (cells) => {
  let a = 0; while (a < cells.length && cells[a] === ' ') a++;
  let b = cells.length; while (b > a && cells[b - 1] === ' ') b--;
  return b - a >= 2 && LEFT_CORNER.test(cells[a]) && RIGHT_CORNER.test(cells[b - 1]);
};
const edgeRuns = (cells, runs) => (isFrameEdge(cells) ? runs.map((r) => (r.kind === 'text' ? { ...r, mono: 'edge' } : r)) : runs);

// Rule 2's cut, sharpened (user, 2026-12-03, dua-cli): a lone mark — a character that is not a
// letter, digit or space, with a space on each side — repeating in the same column on 3+
// consecutive lines (dua's `|` separators) is a column of its own: its runs are cut on both sides
// of it and it is pinned at its cell; the text after it is placed by the column rule like any run.
export const MARK_LINES = 3;
const isMark = (cells, x) => {
  const c = cells[x];
  return !!c && c !== ' ' && c !== '' && !isLetterOrDigit(c) && !isDrawing(c) && (x === 0 || cells[x - 1] === ' ') && (x + 1 >= cells.length || cells[x + 1] === ' ');
};
export function cutAtMarks(lines, cells) {
  const marks = cells.map(() => new Set());
  const width = cells.reduce((n, r) => Math.max(n, r.length), 0);
  for (let x = 0; x < width; x++) {
    let i = 0;
    while (i < cells.length) {
      if (!isMark(cells[i], x)) { i++; continue; }
      let j = i + 1;
      while (j < cells.length && cells[j][x] === cells[i][x] && isMark(cells[j], x)) j++;
      if (j - i >= MARK_LINES) for (let k = i; k < j; k++) marks[k].add(x);
      i = j;
    }
  }
  return lines.map((runs, i) => {
    if (!marks[i].size) return runs;
    const out = [];
    for (const r of runs) {
      if (r.kind !== 'text' || r.mono === 'edge') { out.push(r); continue; }
      let from = r.start; let gap = r.gap;
      for (let x = r.start; x < r.end; x++) {
        if (!marks[i].has(x)) continue;
        let e = x; while (e > from && cells[i][e - 1] === ' ') e--;
        if (e > from) { out.push(textRun(cells[i], from, e, gap)); gap = x - e; }
        out.push({ ...textRun(cells[i], x, x + 1, gap), mark: true });
        from = x + 1; while (from < r.end && cells[i][from] === ' ') from++;
        gap = from - x - 1;
        x = from - 1;
      }
      if (from < r.end) out.push(from === r.start ? r : textRun(cells[i], from, r.end, gap));
    }
    return out;
  });
}

// A line's text runs (for tests and callers).
export const splitRuns = (cells) => lineRuns(cells).filter((r) => r.kind === 'text');

// Rule 2's last clause: a run measured `width` px wide in `cells` cells of `cellWidth` px is
// drawn in the friendly font ({ mode: 'prose' }) when it fits, else monospace.
export function fitRun(width, cells, cellWidth) {
  return !(width > 0) || width <= cells * cellWidth + 0.5 ? { mode: 'prose' } : { mode: 'mono' };
}

// Rule 3: the rows being typed in, in a region's lines (cells), around cursor row `cy`: inside a
// frame (a rule line — 60%+ of its characters box drawing — within FRAME rows above AND below,
// the cursor row not itself a rule) the frame's interior (Claude's input box); otherwise the
// cursor's input line and the rows it wraps onto (a row whose last cell is filled continues on
// the next: tmux redraws its client by cursor positioning, so xterm's isWrapped is not used),
// never the output above it (user, 2026-12-03). [from, to], or null without a cursor row.
export const FRAME = 30;
export const isRuleLine = (cells) => {
  const t = cells.join('').replace(/\s/g, '');
  const d = (t.match(/[\u2500-\u257F]/g) || []).length;
  return t.length > 0 && d / t.length >= 0.6;
};
export function typingBlock(lines, cy) {
  if (!Number.isInteger(cy) || cy < 0 || cy >= lines.length) return null;
  const rule = (i) => isRuleLine(lines[i]);
  let up = -1; let down = -1;
  for (let i = cy - 1; i >= 0 && i >= cy - FRAME; i--) if (rule(i)) { up = i; break; }
  for (let i = cy + 1; i < lines.length && i <= cy + FRAME; i++) if (rule(i)) { down = i; break; }
  if (up >= 0 && down >= 0 && !rule(cy)) return [up + 1, down - 1];
  const full = (i) => { const r = lines[i]; return r.length > 0 && r[r.length - 1] !== ' '; };
  let from = cy; let to = cy;
  while (from > 0 && full(from - 1)) from--;
  while (to < lines.length - 1 && full(to)) to++;
  return [from, to];
}

// Rule 2 for a region's lines: sets `pin` on every run — 'left', 'right' or '' (flows).
// A run's COLUMN (user, 2026-12-03): the run, and walking up and down through consecutive lines,
// the run on each line that overlaps its cells (the one sharing its start, else its end, else the
// first; for a friendly-font run it must stand apart, below; a line with none ends the walk, and for a text run so does a separator — a monospace run
// longer than it, such as a ==== or ──── rule). When some of the column's runs share the run's start or its end, the column decides:
// more shared ends than starts → anchored by its end (right-aligned columns: numbers, sizes),
// otherwise by its start. Otherwise a run is pinned left when it begins
// the line's text or follows a wide gap — right when it is the line's last run in the right
// half, after a wide gap or the indentation, ending near the right edge — and flows otherwise.
export function pinRuns(lines, width) {
  const overlapping = (runs, r) => runs.filter((o) => o.start < r.end && o.end > r.start);
  const friendly = (r) => r.kind === 'text' && !r.mono;
  // A friendly-font run's column is made only of runs that stand apart (user, 2026-12-03,
  // fullscreen Claude on the phone): a run is set off from a neighbour on the line, before or
  // after it, by a gap of 2+ spaces, a real column's cut or a mark (cutAtColumns, cutAtMarks), or
  // a change of font (a border, a list's ● or ◯); or it is the line's last run at the right
  // edge (the edge rule below). Not the run that is a line's whole text (wrapped prose after its
  // indentation), nor one that flows on from the text before it over a single space: Claude
  // wraps at a fixed width, so wrapped lines often end on the same column by chance, and such
  // runs are no column. (Drawing and art runs sit on their cells; a border's column runs through
  // the box's top and bottom as before.)
  const atEdge = (runs, r, k) => k === runs.length - 1 && (k === 0 ? r.start : r.gap) >= WIDE_GAP && r.end >= width - RIGHT_EDGE && r.start >= width / 2;
  const between = (p, r) => r.gap >= 2 || r.cut || r.mark || p.mark || p.kind !== r.kind;
  // A line's first run that does not stand apart still joins a column by its start (its
  // indentation: a bullet's text over its continuation lines), never by its end.
  const apart = new Set(); const lineFirst = new Set();
  for (const runs of lines) {
    runs.forEach((r, k) => {
      const p = runs[k - 1]; const n = runs[k + 1];
      if ((p && between(p, r)) || (n && between(r, n)) || atEdge(runs, r, k)) apart.add(r);
      else if (!p) lineFirst.add(r);
    });
  }
  const joins = (m, r) => apart.has(m) || (lineFirst.has(m) && m.start === r.start);
  lines.forEach((runs, i) => runs.forEach((r, k) => {
    const col = [r];
    const strict = friendly(r);
    for (const step of [-1, 1]) {
      if (strict && !apart.has(r)) break;
      for (let j = i + step; j >= 0 && j < lines.length; j += step) {
        const o = overlapping(lines[j], r);
        const m = o.find((x) => x.start === r.start) || o.find((x) => x.end === r.end) || o[0];
        // For text, a separator (a ==== or ──── rule: monospace and longer than the run) ends the
        // column; a border's column runs through the box's top and bottom.
        if (!m || (strict && !joins(m, r)) || (strict && (m.kind === 'draw' || m.mono) && m.end - m.start > r.end - r.start)) break;
        col.push(m);
      }
    }
    const starts = col.filter((m) => m.start === r.start).length;
    // a run cut off at a single space has no gap after it: it is no right-aligned column's end
    const ends = col.filter((m) => m.end === r.end && !m.cutAfter).length;
    const edge = atEdge(runs, r, k);
    if (Math.max(starts, ends) >= 2) r.pin = ends > starts ? 'right' : 'left';
    else if (edge) r.pin = 'right';
    else if (k === 0 || r.gap >= WIDE_GAP) r.pin = 'left';
    else r.pin = '';
  }));
  return lines;
}

// ---- rule 3 and the screen-wide gate -------------------------------------------------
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
// the mouse. Copy mode stays prose (a click-drag enters it: the text under the pointer must
// not move); only its rectangle selection (#{rectangle_toggle}), columns of cells, is monospace.
// Phone preview (touch, prose-mode.js touch()): the mouse's translation does not cover touch, so
// copy mode by touch (`touchCopy`: the pane in copy mode on a touch host) is monospace too, and
// the copy-mode cursor, its selection and the touch handles sit on xterm's cells.
export const RECT_REASON = 'rectangle selection';
export const TOUCH_COPY_REASON = 'copy mode (touch)';
export function screenGate({ rectSelect = false, touchCopy = false, altScreen = false, mouse = false, multiPane = false, app = null, command = null, gate = true } = {}) {
  if (rectSelect) return { mono: true, reason: RECT_REASON };
  if (touchCopy) return { mono: true, reason: TOUCH_COPY_REASON };
  if (multiPane) return { mono: true, reason: 'split tmux panes' };
  if (gate && (altScreen || mouse) && !isProseProgram({ app, command })) {
    return { mono: true, reason: altScreen ? 'full-screen program' : 'program takes the mouse' };
  }
  return { mono: false, reason: '' };
}

// ---- the whole screen ---------------------------------------------------------------
// What to draw on each screen row: [{ runs, why }] — `runs` every run (absolute columns) with
// its `kind`, `mono` ('art') and `pin` (rule 2). A row with a friendly-font run is drawn by the
// layer (its monospace runs too); a row without is xterm's own. `why` lists notes for the debug
// readout.
//
// rows: per row its cells; regions: the panes, [{ left, top, width, height, gate }]
// (default: the whole screen, smart); cursor: { x, y } or null (its block is monospace, rule 3);
// copyMode: the cursor's pane is in tmux copy mode, where nothing is typed (no typing block).
// A selection changes nothing here: the layer draws it under the drawn letters.
export function screenPlan(rows, { regions = null, cursor = null, copyMode = false } = {}) {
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
    const lines = cutAtMarks(cutAtColumns(sub.map((cells) => edgeRuns(cells, lineRuns(cells))), sub), sub);
    pinRuns(lines, g.width);
    const inPane = cursor && cursor.y >= top && cursor.y < bottom && cursor.x >= g.left && cursor.x < g.left + g.width;
    const typing = inPane && !copyMode ? typingBlock(sub, cursor.y - top) : null;
    lines.forEach((runs, i) => {
      const y = top + i;
      if (!runs.length) return;
      if (typing && i >= typing[0] && i <= typing[1]) { out[y].why.push('typing block'); return; }
      if (runs.some((r) => r.mono === 'art')) out[y].why.push('art');
      if (runs.some((r) => r.mono === 'edge')) out[y].why.push('frame edge');
      if (runs.some((r) => r.kind === 'draw')) out[y].why.push('drawing');
      if (runs.some((r) => r.pin === 'right')) out[y].why.push('right-anchored');
      if (runs.some((r) => !r.pin)) out[y].why.push('flows');
      out[y].runs.push(...runs.map((r) => ({ ...r, start: r.start + g.left, end: r.end + g.left })));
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
