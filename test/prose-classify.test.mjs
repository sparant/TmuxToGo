// Prose font (item 278): the pure classification (resources/js/prose-classify.js), its three
// rules — 1 which font, 2 where a run sits (pinned or flowing), 3 the exceptions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  toCells, lineRuns, splitRuns, fitRun, typingBlock, isRuleLine, screenGate, isProseProgram, isDrawing, isArt, isFrameEdge,
  screenPlan, paneRegions,
} from '../resources/js/prose-classify.js';

const rows = (text) => text.split('\n').map(toCells);
const pad = (ls, w = Math.max(...ls.map((l) => l.length))) => ls.map((l) => l.concat(Array(w - l.length).fill(' ')));
const fixture = (name) => pad(rows(readFileSync(new URL(`./fixtures/${name}.txt`, import.meta.url), 'utf8').replace(/\n$/, '')));
// [start, kind+font, pin, text]: D drawing, A art, T text; L left, R right, ~ flows.
const shape = (runs) => runs.map((r) => [r.start, r.kind === 'draw' ? 'D' : r.mono ? 'A' : 'T', r.pin === 'left' ? 'L' : r.pin === 'right' ? 'R' : '~', r.text]);
const prose = (runs) => runs.filter((r) => r.kind === 'text' && !r.mono);

// ---- rule 1: which font --------------------------------------------------------------
test('rule 1: drawing characters and art-like runs are monospace glyphs; the rest the friendly font', () => {
  assert.ok(isDrawing('─') && isDrawing('⠋') && isDrawing('') && isDrawing('▟') && isDrawing('◯') && isDrawing('世') && isDrawing(''));
  assert.ok(!isDrawing('a') && !isDrawing('⏺') && !isDrawing('✔') && !isDrawing('|'));
  assert.ok(isArt('[#########.........]') && isArt('-rw-r--r--') && isArt('x = 1 + 2'));
  assert.ok(!isArt("src/app.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'."));
  assert.ok(!isArt('a plain sentence, with commas; and (parens).'));
  const P = screenPlan(rows('  /\\_/\\\n ( o.o )\n  /_|_\\'));
  assert.ok(prose(P[0].runs).length === 0 && prose(P[2].runs).length === 0, "the cat's ears and feet are art");
  // Its face "( o.o )" is only sentence punctuation: friendly font, pinned at its cell (art
  // regions, which made it monospace, are gone with the simplification).
  assert.deepEqual(shape(P[1].runs), [[1, 'T', 'L', '( o.o )']]);
});

test('runs: cut at gaps of 2+ spaces and where the font changes; text joins over single spaces, drawing does not', () => {
  assert.deepEqual(splitRuns(toCells('    Fix the thing  quickly   now')).map((x) => [x.start, x.end, x.text]),
    [[4, 17, 'Fix the thing'], [19, 26, 'quickly'], [29, 32, 'now']]);
  assert.deepEqual(lineRuns(toCells('a lone ─ in text')).map((r) => [r.start, r.kind, r.text, r.gap]),
    [[0, 'text', 'a lone', -1], [7, 'draw', '─', 1], [9, 'text', 'in text', 1]]);
  assert.deepEqual(lineRuns(toCells('│ ───▶ │')).map((r) => r.text), ['│', '───▶', '│'], 'each border is its own run');
  assert.deepEqual(splitRuns(toCells('12. twelfth item')).map((x) => x.text), ['12. twelfth item'], 'no list-marker split');
  assert.deepEqual(splitRuns(toCells('   ')), []);
});

// ---- rule 2: where it sits -----------------------------------------------------------
test('rule 2: pinned when it begins the line, lines up by start or end, or follows a wide gap; else it flows', () => {
  const P = (txt, w = 80) => screenPlan(pad(rows(txt), w)).map((p) => shape(p.runs).map((r) => r.slice(0, 3).concat(r[3])));
  assert.deepEqual(P('Bash(npm test)  PASS'), [[[0, 'T', 'L', 'Bash(npm test)'], [16, 'T', '~', 'PASS']]], 'a lone 2-space gap: flows');
  assert.deepEqual(P('One sentence.  Another one.')[0].map((r) => r[2]), ['L', '~'], 'a sentence double space: flows (no special case)');
  assert.deepEqual(P('name   value\nother  thing').map((l) => l.map((r) => [r[0], r[2]])), [[[0, 'L'], [7, 'L']], [[0, 'L'], [7, 'L']]], 'starts line up: pinned');
  assert.deepEqual(P('left    right')[0].map((r) => r[2]), ['L', 'L'], 'a wide gap pins');
  assert.deepEqual(P('a   1234 x\nb    160 x')[0].map((r) => [r[0], r[2]]), [[0, 'L'], [4, 'R']], 'the end lines up, the start does not: right-anchored');
  assert.deepEqual(P('    indented text')[0].map((r) => [r[0], r[2]]), [[4, 'L']], 'the indentation pins');
  assert.deepEqual(P(`${' '.repeat(60)}✔ Update installed`)[0].map((r) => r[2]), ['R'], "the line's last run, after a wide gap, in the right half near the edge: right");
});

test("the bottom of fullscreen Claude (the user's paste)", () => {
  const L = fixture('claude-bottom');
  assert.equal(L[0].length, 168);
  const P = screenPlan(L);
  for (const i of [0, 1, 3, 5, 7, 8, 9]) assert.ok(prose(P[i].runs).length > 0, `line ${i + 1} has prose`);
  assert.deepEqual(shape(P[1].runs), [[129, 'T', 'R', '✔ Update installed · restart to apply']]);
  assert.equal(P[1].runs[0].end, 166);
  // The rule: ─ runs monospace, the label friendly (pinned by its end, under line 2's end).
  assert.deepEqual(shape(P[2].runs).map((r) => r.slice(0, 3)), [[0, 'D', 'L'], [148, 'T', 'R'], [167, 'D', '~']]);
  assert.equal(P[2].runs[1].text, 'claude-cli-2 - iOS');
  // The agents table: every column pinned (wide gaps, starts lining up with the next row).
  for (const i of [8, 9]) assert.deepEqual(shape(P[i].runs).map((r) => r.slice(0, 3)), [[2, 'D', 'L'], [4, 'T', 'L'], [21, 'T', 'L'], [141, 'T', 'L']], `line ${i + 1}`);
  assert.equal(P[6].runs.length, 0, 'the blank line');
});

test('a numbered list quoting ─ and │ in prose: they flow inline, nothing pinned mid-line', () => {
  const P = screenPlan(fixture('numbered-list'));
  P.forEach((p, i) => assert.ok(prose(p.runs).length > 0, `line ${i + 1} is prose`));
  P.forEach((p, i) => assert.ok(p.runs.slice(1).every((r) => !r.pin), `line ${i + 1}: only its first run is pinned`));
  assert.deepEqual(P[1].runs.filter((r) => r.kind === 'draw').map((r) => r.text), ['─', '│', '│'], 'the quoted characters are monospace glyphs in the flow');
  for (const y of [1, 2, 5]) assert.equal(P[y].runs[0].start, 5, `continuation line ${y + 1} is pinned at column 5`);
});

test('boxes, tables and trees: borders line up with the frame, so they are pinned; text beside them flows', () => {
  const P = screenPlan(fixture('diagrams'));
  const find = (y, text) => P[y].runs.find((r) => r.text === text);
  // Box and arrow: each │ lines up with the ┐ / ┌ / ┘ above and below.
  assert.deepEqual(shape(P[1].runs).map((r) => r.slice(0, 3)), [[0, 'D', 'L'], [2, 'T', '~'], [10, 'D', 'R'], [12, 'D', '~'], [17, 'D', 'L'], [20, 'T', '~'], [24, 'D', 'R']]);
  // ASCII boxes are art: monospace on their cells.
  assert.equal(P[5].runs[0].mono, 'art');
  assert.equal(P[5].runs[0].pin, 'left');
  // The tree: branches pinned; names pinned where they line up, else flowing after their branch.
  assert.deepEqual([9, 10, 11, 12, 13].map((y) => P[y].runs.every((r) => r.kind === 'draw' ? r.pin : true)), [true, true, true, true, true]);
  assert.equal(find(9, 'resources').pin, 'left');
  assert.equal(find(11, 'prose-layer.js').pin, '');
  // The single-space stack: art, so monospace on its cells.
  for (const y of [16, 17]) assert.ok(P[y].runs.every((r) => r.kind !== 'text' || r.mono), JSON.stringify(P[y].runs));
});

test('ls -l: the mode column is art; columns pinned by start, sizes by end (right)', () => {
  const P = screenPlan(rows('-rw-r--r--  1 ann staff   1234 Dec  3 10:00 README.md\ndrwxr-xr-x  5 ann staff    160 Dec  3 09:12 resources'));
  assert.equal(P[0].runs[0].mono, 'art');
  assert.ok(prose(P[0].runs).length >= 2);
  assert.equal(P[1].runs.find((r) => r.text.startsWith('160')).pin, 'right');
});

test('a run drawn wider than its cells is monospace (no squeeze)', () => {
  assert.deepEqual(fitRun(80, 10, 9), { mode: 'prose' });
  assert.deepEqual(fitRun(91, 10, 9), { mode: 'mono' });
});

// ---- rule 3: the block being typed in, the gate (a selection is not an exception) ----------------------
test('rule 3: what is being typed is monospace — the input line and its wrapped rows, or a frame interior', () => {
  // Build output above a prompt stays under the normal rules (user: a docker build's output went
  // all monospace with the earlier "up to a blank line" block).
  const W = 30;
  const r = pad(rows('Step 1/4 : FROM golang\n ---> 1a2b3c\nStep 2/4 : RUN go build\n$ make it'), W);
  const p = screenPlan(r, { cursor: { x: 9, y: 3 } });
  assert.deepEqual([p[3].runs.length, p[3].why], [0, ['typing block']]);
  for (const y of [0, 2]) assert.ok(prose(p[y].runs).length, `build output row ${y} keeps its runs`);
  // A long command wrapped over three rows (each full to the last cell) is all typing block.
  const long = toCells('$ ' + 'x'.repeat(W * 2 + 5));
  const wrapped = [toCells('output line').concat(Array(W - 11).fill(' ')), long.slice(0, W), long.slice(W, 2 * W), long.slice(2 * W).concat(Array(3 * W - long.length).fill(' '))];
  const q = screenPlan(wrapped, { cursor: { x: 7, y: 3 } });
  assert.deepEqual([1, 2, 3].map((y) => q[y].why), [['typing block'], ['typing block'], ['typing block']]);
  assert.ok(prose(q[0].runs).length, 'the output above is not the block');
  assert.deepEqual(typingBlock(wrapped, 1), [1, 3], 'from any of its rows');
  // Claude's input box: a two-line input between its rules is the block; the rules and the status outside are not.
  const L = fixture('claude-bottom');
  const box = [...L.slice(0, 3), toCells('❯ first line of the input'.padEnd(168)), toCells('  second line'.padEnd(168)), ...L.slice(4)];
  const P = screenPlan(box, { cursor: { x: 13, y: 4 } });
  assert.deepEqual([3, 4].map((y) => P[y].why), [['typing block'], ['typing block']]);
  for (const y of [1, 2, 5, 6, 9]) assert.ok(P[y].runs.length > 0 && !P[y].why.includes('typing block'), `row ${y} is outside the box`);
  assert.ok(isRuleLine(L[2]) && isRuleLine(L[4]) && !isRuleLine(L[3]));
  assert.ok(prose(screenPlan(r)[3].runs).length, 'no cursor: prose');
  assert.equal(typingBlock(rows('a'), 5), null);
  // Copy mode: nothing is typed, so the copy-mode cursor's line keeps its runs.
  const c = screenPlan(r, { cursor: { x: 9, y: 3 }, copyMode: true });
  assert.ok(prose(c[3].runs).length && !c[3].why.includes('typing block'), 'copy mode: no typing block');
  const C = screenPlan(box, { cursor: { x: 13, y: 4 }, copyMode: true });
  assert.ok([3, 4].every((y) => !C[y].why.includes('typing block')), "copy mode: Claude's input box is not the block");
});

test('rule 3: typing "word␣␣" then "x" changes nothing — the block is monospace both times', () => {
  const a = screenPlan([toCells('above'.padEnd(40)), toCells('$ word  '.padEnd(40))], { cursor: { x: 8, y: 1 } });
  const b = screenPlan([toCells('above'.padEnd(40)), toCells('$ word  x'.padEnd(40))], { cursor: { x: 9, y: 1 } });
  assert.deepEqual([a[1].runs.length, b[1].runs.length], [0, 0], 'the typed line is monospace both times');
  assert.ok(a[0].runs.length && b[0].runs.length, 'the line above is not being typed');
});

test('rule 3 per pane: the cursor in one pane leaves the other pane prose; a selection changes nothing; a gate', () => {
  const r = rows('A sentence of prose.\n\n$ git status');
  // The layer draws a selection under the drawn letters (phase 2): a selected row stays prose.
  assert.deepEqual(screenPlan(r, { selection: [0, 0] })[0], screenPlan(r)[0]);
  assert.ok(screenPlan(r, { selection: [0, 0] })[0].runs.length > 0);
  const gated = screenPlan(r, { regions: [{ left: 0, top: 0, width: 40, height: 3, gate: { mono: true, reason: 'full-screen program' } }] });
  assert.ok(gated.every((x) => x.runs.length === 0 && x.why[0] === 'gate: full-screen program'));
  const two = rows('left prose here      right prose here');
  const reg = [{ left: 0, top: 0, width: 20, height: 1, gate: { mono: false } }, { left: 21, top: 0, width: 16, height: 1, gate: { mono: false } }];
  const p = screenPlan(two, { regions: reg, cursor: { x: 30, y: 0 } });
  assert.ok(p[0].runs.some((x) => x.end <= 20) && !p[0].runs.some((x) => x.start >= 21), JSON.stringify(p[0].runs));
});

test('the screen-wide gate: alternate screen and mouse, with and without a prose program', () => {
  assert.deepEqual(screenGate({}), { mono: false, reason: '' });
  assert.equal(screenGate({ altScreen: true, command: 'htop' }).mono, true);
  assert.equal(screenGate({ mouse: true, command: 'vim' }).mono, true);
  assert.equal(screenGate({ altScreen: true, mouse: true, app: 'claude' }).mono, false, 'fullscreen Claude keeps prose');
  assert.equal(screenGate({ altScreen: true, command: '2.1.336' }).mono, false, "Claude Code's version-named process");
  assert.equal(screenGate({ altScreen: true, app: 'docker', command: 'docker' }).mono, true, 'Claude in a container, not yet seen through (item 279)');
  assert.equal(screenGate({ rectSelect: true, app: 'claude' }).mono, true, 'rectangle selection: whole pane mono');
  assert.equal(screenGate({ rectSelect: true }).reason, 'rectangle selection');
  assert.equal(screenGate({ copyMode: true, app: 'claude' }).mono, false, 'copy mode itself stays prose');
  assert.equal(screenGate({ multiPane: true }).mono, true);
  // The trial default: the gate off ignores the alternate screen and the mouse, not rectangle selection.
  assert.equal(screenGate({ altScreen: true, mouse: true, command: 'htop', gate: false }).mono, false);
  assert.equal(screenGate({ rectSelect: true, gate: false }).mono, true);
  assert.ok(isProseProgram({ command: 'codex' }) && isProseProgram({ command: 'gemini' }) && !isProseProgram({ command: 'bash' }));
});

test('paneRegions: split tmux panes are classified apart, each with its own gate', () => {
  const panes = [{ id: '%1', left: 0, top: 0, width: 20, height: 4 }, { id: '%2', left: 21, top: 0, width: 19, height: 4 }];
  const reg = paneRegions(panes, { cols: 40, rows: 5, gateOf: (p) => ({ mono: p.id === '%2', reason: 'full-screen program' }) });
  assert.deepEqual(reg.map((g) => [g.left, g.width, g.gate.mono]), [[0, 20, false], [21, 19, true]]);
  assert.equal(paneRegions([panes[0]], { cols: 40, rows: 5, gateOf: () => ({}) }), null, 'one pane: the whole screen');
  const crop = paneRegions(panes, { cols: 30, rows: 5, gateOf: () => ({}) });
  assert.equal(crop[0].gate.mono, true, 'a window wider than the screen: monospace');
  const screen = rows('prose on the left   │htop-ish  10  20\nmore prose here     │row       30  40');
  const plan = screenPlan(screen, { regions: reg });
  assert.ok(plan[0].runs.length > 0 && plan[0].runs.every((x) => x.end <= 20), 'only the left pane has prose runs');
  assert.ok(plan[0].why.includes('gate: full-screen program'));
});


test("rule 2's column vote: the docker-usage table (the user's paste) — names by start, numbers by end", () => {
  const P = screenPlan(fixture('docker-usage'));
  for (const y of [0, 2]) assert.equal(P[y].runs[0].mono, 'art', `the ==== rule on line ${y + 1} is art`);
  assert.equal(P[1].runs[0].pin, 'left', 'the title line: the ==== rules end its column walk, so no coincidence below pulls it right');
  for (let y = 4; y <= 16; y++) {
    const pins = P[y].runs.map((r) => r.pin);
    assert.equal(pins[0], 'left', `line ${y + 1}: NAME by its start`);
    // CPU %, MEM USAGE, NET I/O (rx/tx) — "x / y" joined over single spaces, or cut at its "/"
    // where the slash repeats in one column down 3+ lines (a column of its own) — and PIDS by
    // their ends, the header labels too; rows of equal-width values (the 0.00% rows) do not flip.
    const at = (end) => P[y].runs.find((r) => r.end === end)?.pin;
    assert.deepEqual([51, 64, 96, 103].map(at), ['right', 'right', 'right', 'right'], `line ${y + 1}: ${JSON.stringify(P[y].runs.map((r) => [r.start, r.pin, r.text]))}`);
    // MEM %: every value as wide as its header, so starts and ends tie: by its start.
    assert.equal(P[y].runs.find((r) => r.start === 67)?.pin, 'left', `line ${y + 1}: MEM % (a tie) by its start`);
  }
  assert.equal(P[5].runs[4].text, '2.20KiB / 0.00B');
  assert.ok(P.slice(4).every((p) => p.runs.filter((r) => r.pin === 'right').every((r) => [51, 64, 96, 103].includes(r.end) || p.runs.some((m) => m.mark && m.start === r.end + 1))), 'every right-anchored run ends on its column (or before a / column)');
});

test("rule 2's cut at a column's single space: only under a run after a 3+ gap, never inside art", () => {
  const P = (txt) => screenPlan(pad(rows(txt), 60)).map((p) => p.runs.map((r) => [r.start, r.pin || '~', r.text]));
  assert.deepEqual(P('short      [y]\nalpha beta [x]\nlast       [z]')[1], [[0, 'left', 'alpha beta'], [11, 'left', '[x]']], 'the [ under two 6-space gaps cuts and lines up');
  assert.deepEqual(P('alpha beta [x]\nshort      [y]')[0], [[0, 'left', 'alpha beta [x]']], "one line's wide gap alone cuts no neighbour (2026-12-04, fixture prose-wrap-gap)");
  assert.deepEqual(P('one two three\nfour.  three')[0], [[0, 'left', 'one two three']], "a sentence's double space is no column");
  assert.deepEqual(P('a = b + c | d\nxxxxxxx   | e')[0].length, 1, 'art is not cut (it sits on its cells)');
});

test('dua sharpenings: the column vote wins over "begins the line"; a repeating mark is a column; a frame edge is monospace', () => {
  const P = (txt, w = 40) => screenPlan(pad(rows(txt), w)).map((p) => p.runs.map((r) => [r.start, r.pin || '~', r.text]));
  assert.deepEqual(P('   12  a\n  345  b\n 6789  c').map((l) => l[0][1]), ['right', 'right', 'right'], 'right-aligned first runs: by their ends');
  const M = P('1.5 GiB | one\n 22 MiB | two\n  3 KiB | three');
  assert.deepEqual(M.map((l) => l.map((r) => r[2])), [['1.5 GiB', '|', 'one'], ['22 MiB', '|', 'two'], ['3 KiB', '|', 'three']], 'the | down 3 lines cuts its runs');
  assert.ok(M.every((l) => l[0][1] === 'right' && l[1][1] === 'left'), JSON.stringify(M));
  assert.deepEqual(P('a | b\nc | d').map((l) => l.length), [1, 1], 'two lines are not a column');
  assert.ok(isFrameEdge(toCells('┌ title ── keys = q ┐')) && isFrameEdge(toCells('  └── a | b ┘  ')) && !isFrameEdge(toCells('│ text │')));
  const E = screenPlan(pad(rows('╭ Settings ─────╮\n│ a            │\n╰─── q = quit ─╯'), 20));
  assert.ok([0, 2].every((y) => E[y].runs.every((r) => r.kind === 'draw' || r.mono === 'edge')), 'top and bottom edges: no friendly-font run');
});

test('phone preview: copy mode by touch makes the pane monospace (touchCopy)', async () => {
  const { screenGate, TOUCH_COPY_REASON } = await import('../resources/js/prose-classify.js');
  assert.deepEqual(screenGate({ touchCopy: true, gate: false }), { mono: true, reason: TOUCH_COPY_REASON });
  assert.equal(screenGate({ touchCopy: false, gate: false }).mono, false);
});

test('columns are made only of runs that stand apart: wrapped prose ending on one column by chance stays left', () => {
  // Claude wraps at a fixed width, so wrapped lines often end on the same column (user, 2026-12-03,
  // fullscreen Claude on the phone: a list item drawn far right). A line's whole text is no column.
  const P = (txt, w = 36) => screenPlan(pad(rows(txt), w)).map((p) => p.runs.map((r) => [r.start, r.pin || '~']));
  const wrapped = P('    copied is exactly what you see\n  - Monospace lines and Smart off:\n    under your pointer. What\'s see');
  assert.deepEqual(wrapped, [[[4, 'left']], [[2, 'left']], [[4, 'left']]]);
  // A run set off by a gap still makes a column with others that are: sizes after names.
  const table = P('alpha     12 KB\nbeta     345 KB\ngamma   6789 KB');
  assert.ok(table.every((l) => l[1][1] === 'right'), JSON.stringify(table));
});
