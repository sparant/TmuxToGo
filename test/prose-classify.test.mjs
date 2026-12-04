// Prose font (item 278): the pure run classification (resources/js/prose-classify.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  toCells, lineRuns, splitRuns, inlineDrawing, fitRun, cursorRun, screenGate, isProseProgram, isDrawing, isArt, tableLine,
  screenPlan, paneRegions,
} from '../resources/js/prose-classify.js';

const rows = (text) => text.split('\n').map(toCells);
const pad = (ls) => { const w = Math.max(...ls.map((l) => l.length)); return ls.map((l) => l.concat(Array(w - l.length).fill(' '))); };
const fixture = (name) => pad(rows(readFileSync(new URL(`./fixtures/${name}.txt`, import.meta.url), 'utf8').replace(/\n$/, '')));
const shape = (runs) => runs.map((r) => [r.start, r.kind, r.text, r.anchor === 'right' ? 'R' : r.mono || '']);
const prose = (runs) => runs.filter((r) => r.kind === 'text' && !r.mono);

test("the bottom of fullscreen Claude (the user's paste): per run, not per block", () => {
  const L = fixture('claude-bottom');
  const w = L[0].length;
  assert.equal(w, 168);
  const P = screenPlan(L);
  for (const i of [0, 1, 3, 5, 7, 8, 9]) assert.ok(prose(P[i].runs).length > 0, `line ${i + 1} has prose`);
  // Line 2: right-anchored at the right edge, the ✔ part of it.
  assert.deepEqual(shape(P[1].runs), [[129, 'text', '✔ Update installed · restart to apply', 'R']]);
  // The rules: ─ runs monospace, the label prose.
  assert.deepEqual(shape(P[2].runs).map((r) => r.slice(0, 2)), [[0, 'draw'], [148, 'text'], [167, 'draw']]);
  assert.equal(P[2].runs[1].text, 'claude-cli-2 - iOS');
  assert.deepEqual(shape(P[4].runs).map((r) => r.slice(0, 2)), [[0, 'draw']]);
  // The agents table: names and descriptions left-anchored, time/tokens right-anchored.
  for (const i of [8, 9]) {
    const r = P[i].runs;
    assert.deepEqual(r.map((x) => [x.start, x.kind === 'draw' ? 'draw' : x.anchor]), [[2, 'draw'], [4, 'left'], [21, 'left'], [141, 'right']], `line ${i + 1} (◯ is a geometric shape: monospace)`);
    assert.equal(r[3].end, 166);
  }
  assert.equal(P[6].runs.length, 0, 'the blank line');
});

test("a numbered list quoting ─ and │ in prose: they flow inline, no holes", () => {
  const L = fixture('numbered-list');
  const P = screenPlan(L);
  P.forEach((p, i) => assert.ok(prose(p.runs).length > 0, `line ${i + 1} is prose`));
  const draws = P.flatMap((p, y) => p.runs.filter((r) => r.kind === 'draw').map((r) => [y, r.text]));
  assert.deepEqual(draws, [], 'no drawing run: the quoted ─ and │ are part of the sentence');
  assert.equal(P[1].runs.length, 1, 'line 2 is one run from column 5 (no hole at the quoted characters)');
  assert.ok(P[1].runs[0].text.includes('the ─ stretches') && P[1].runs[0].text.includes('like │ text │, the'));
  for (const y of [1, 2, 5]) assert.equal(P[y].runs[0].start, 5, `continuation line ${y + 1} is left-anchored at column 5`);
  assert.ok(P.every((p) => p.runs.every((r) => r.anchor !== 'right')), 'no run of the list is right-anchored');
  assert.equal(tableLine(L[3]), null, 'a | and + in a sentence are not a table');
  assert.ok(P.every((p) => !p.why.includes('table') && !p.why.some((w) => /art/.test(w))));
});

test('inline drawing: quoted characters flow; rules, box sides, lined-up and wide ones stay anchored', () => {
  const F = inlineDrawing(rows('a lone ─ in text and │ x │ here\n\nrule ──── long, wide 世 too, a─b\n\n│ side │ text\n'));
  assert.deepEqual([...F[0]].sort((a, b) => a - b), [7, 21, 25]);
  assert.deepEqual([...(F[2] || [])], [29], 'the ──── rule and the wide 世 are anchored; a─b flows');
  assert.deepEqual([...(F[4] || [])], [7], 'the │ starting the line is structural, the one in the text flows');
  // Lined up with a drawing character on the line above or below at the same column.
  const G = inlineDrawing(rows('top ┐ row\nmid │ row\nend x row'));
  assert.equal(G[1], null, 'the │ under ┐ is structural');
  assert.equal(G[0], null);
  // Tree output and box diagrams keep every drawing run.
  const D = screenPlan(fixture('diagrams'));
  assert.ok(D.every((p) => p.runs.every((r) => !(r.kind === 'text' && /[─│├└┌┐┘▶]/.test(r.text)))), 'no diagram glyph flows');
});

test('a box: borders monospace, the text inside prose; a box-drawn table: text prose, bars monospace', () => {
  const P = screenPlan(rows('╭──────────────╮\n│ ✓ 858 passed │\n╰──────────────╯'));
  assert.deepEqual(shape(P[1].runs), [[0, 'draw', '│', ''], [2, 'text', '✓ 858 passed', ''], [15, 'draw', '│', '']]);
  assert.ok(prose(P[0].runs).length === 0 && prose(P[2].runs).length === 0, 'frame lines have no prose');
  const T = screenPlan(rows('│ File │ What │\n│ a.js │ draw │'));
  assert.deepEqual(prose(T[1].runs).map((r) => [r.start, r.text]), [[2, 'a.js'], [9, 'draw']]);
  assert.ok(isDrawing('⠋') && isDrawing('\uE0B0') && isDrawing('▟') && isDrawing('世') && isDrawing('') && !isDrawing('a') && !isDrawing('⏺'));
});

test('ASCII tables: | and + are delimiters (monospace at their cells), cell text prose', () => {
  const P = screenPlan(rows('+------+-----+\n| name | age |\n+------+-----+\n| ann  |  31 |'));
  assert.deepEqual(P[0].runs.map((r) => r.kind), ['delim']);
  assert.deepEqual(shape(P[1].runs).map((r) => r.slice(0, 3)), [[0, 'delim', '|'], [2, 'text', 'name'], [7, 'delim', '|'], [9, 'text', 'age'], [13, 'delim', '|']]);
  assert.equal(tableLine(toCells('|---------|:-----:|')), 'rule');
  assert.equal(tableLine(toCells('Use | to pipe and + to add.')), null);
});

test('columns across lines no longer force monospace: ls -l runs are anchored, the mode column is art', () => {
  const P = screenPlan(rows('-rw-r--r--  1 ann staff   1234 Dec  3 10:00 README.md\ndrwxr-xr-x  5 ann staff    160 Dec  3 09:12 resources'));
  assert.equal(P[0].runs[0].mono, 'art', 'the permission bits are art');
  assert.ok(prose(P[0].runs).length >= 2);
  // "1234 Dec" and "160 Dec" end on the same column with different starts: right-anchored.
  const sz = P[1].runs.find((r) => r.text.startsWith('160'));
  assert.equal(sz.anchor, 'right');
});

test('runs: indentation, multi-space gaps, list markers and a sentence double space', () => {
  assert.deepEqual(splitRuns(toCells('    Fix the thing  quickly   now')).map((x) => [x.start, x.end, x.text]),
    [[4, 17, 'Fix the thing'], [19, 26, 'quickly'], [29, 32, 'now']]);
  assert.deepEqual(splitRuns(toCells('  ⎿  Read 412 lines (ctrl+r to expand)')).map((x) => [x.start, x.text]), [[2, '⎿'], [5, 'Read 412 lines (ctrl+r to expand)']]);
  assert.deepEqual(splitRuns(toCells('⏺ I read the renderer setup.')).map((x) => [x.start, x.text]), [[0, '⏺'], [2, 'I read the renderer setup.']]);
  assert.deepEqual(splitRuns(toCells('12. twelfth item')).map((x) => [x.start, x.text]), [[0, '12.'], [4, 'twelfth item']]);
  assert.deepEqual(splitRuns(toCells('One sentence.  Another one.')).map((x) => x.text), ['One sentence.  Another one.']);
  assert.deepEqual(splitRuns(toCells('   ')), []);
});

test('art: dense punctuation is monospace; prose and a compiler error are not', () => {
  assert.ok(isArt('[#########.........]'));
  assert.ok(!isArt("src/app.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'."));
  assert.ok(!isArt('a plain sentence, with commas; and (parens).'));
  const P = screenPlan(rows('  /\\_/\\\n ( o.o )\n  /_|_\\'));
  assert.ok(P.every((p) => prose(p.runs).length === 0), 'the cat is art: its first and last lines, and the symbols between them');
  assert.ok(P[1].why.includes('art'));
});

test('screenPlan: the cursor never makes a run monospace (the layer draws it), the selection, a gate', () => {
  const r = rows('A sentence of prose.\n\n$ git status');
  const p = screenPlan(r, { cursor: { x: 12, y: 2 } });
  assert.equal(p[2].runs[0].mono, undefined);
  assert.ok(p[2].why.includes('cursor'), 'the readout still notes the cursor row');
  assert.deepEqual(screenPlan(r, { selection: [0, 0] })[0].why, ['selection']);
  const gated = screenPlan(r, { regions: [{ left: 0, top: 0, width: 40, height: 3, gate: { mono: true, reason: 'full-screen program' } }] });
  assert.ok(gated.every((x) => x.runs.length === 0 && x.why[0] === 'gate: full-screen program'));
});

test('squeeze up to 12%, else monospace', () => {
  assert.deepEqual(fitRun(80, 10, 9), { mode: 'prose', scale: 1 });
  const s = fitRun(95, 10, 9);
  assert.equal(s.mode, 'prose');
  assert.ok(Math.abs(s.scale - 90 / 95) < 1e-9);
  assert.deepEqual(fitRun(110, 10, 9), { mode: 'mono' });
});

test('the run holding the cursor', () => {
  const r = splitRuns(toCells('$ git commit   -m'));
  assert.deepEqual(r.map((x) => [x.start, x.end]), [[0, 12], [15, 17]]);
  assert.equal(cursorRun(r, 3), 0);
  assert.equal(cursorRun(r, 12), 0, 'right after the text: still that run');
  assert.equal(cursorRun(r, 13), 0, "after a prompt's space: still that run");
  assert.equal(cursorRun(r, 14), 0, 'in a gap after a run: that run (no font flip while typing)');
  assert.equal(cursorRun(splitRuns(toCells('  word')), 0), -1, 'before the first run: none');
  // Typing "word␣␣" then "x": the typed text is prose both times, its run starts where it did.
  const a = screenPlan([toCells('$ word  '.padEnd(40))], { cursor: { x: 8, y: 0 } })[0].runs.filter((q) => q.kind === 'text');
  const b = screenPlan([toCells('$ word  x'.padEnd(40))], { cursor: { x: 9, y: 0 } })[0].runs.filter((q) => q.kind === 'text');
  assert.ok(a.every((q) => !q.mono) && b.every((q) => !q.mono), JSON.stringify([a, b]));
  assert.equal(a.find((q) => q.text.includes('word')).start, b.find((q) => q.text.includes('word')).start);
  assert.equal(cursorRun(r, 17), 1);
  assert.equal(cursorRun(r, -1), -1);
});

test('the screen-wide gate: alternate screen and mouse, with and without a prose program', () => {
  assert.deepEqual(screenGate({}), { mono: false, reason: '' });
  assert.equal(screenGate({ altScreen: true, command: 'htop' }).mono, true);
  assert.equal(screenGate({ mouse: true, command: 'vim' }).mono, true);
  assert.equal(screenGate({ altScreen: true, mouse: true, app: 'claude' }).mono, false, 'fullscreen Claude keeps prose');
  assert.equal(screenGate({ altScreen: true, command: '2.1.336' }).mono, false, "Claude Code's version-named process");
  assert.equal(screenGate({ altScreen: true, app: 'docker', command: 'docker' }).mono, true, 'Claude in a container, not yet seen through (item 279)');
  assert.equal(screenGate({ copyMode: true, app: 'claude' }).mono, true, 'copy mode: whole screen mono');
  assert.equal(screenGate({ multiPane: true }).mono, true);
  // The trial default: the gate off ignores the alternate screen and the mouse, not copy mode.
  assert.equal(screenGate({ altScreen: true, mouse: true, command: 'htop', gate: false }).mono, false);
  assert.equal(screenGate({ copyMode: true, gate: false }).mono, true);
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

test('which gaps anchor: 2–3 spaces only with a neighbour on the same column; 4+ always', () => {
  const texts = (txt) => screenPlan(rows(txt).map((l) => l.concat(Array(80 - l.length).fill(' ')))).map((p) => p.runs.filter((r) => r.kind === 'text').map((r) => [r.start, r.text]));
  assert.deepEqual(texts('Bash(npm test)  PASS'), [[[0, 'Bash(npm test)  PASS']]], 'a lone 2-space gap is spacing');
  assert.deepEqual(texts('One sentence.  Another one.'), [[[0, 'One sentence.  Another one.']]]);
  assert.deepEqual(texts('name  value\nother things here'), [[[0, 'name  value']], [[0, 'other things here']]], 'no neighbour on the column');
  assert.deepEqual(texts('name   value\nother  thing'), [[[0, 'name'], [7, 'value']], [[0, 'other'], [7, 'thing']]], 'matching columns anchor');
  assert.deepEqual(texts('left    right'), [[[0, 'left'], [8, 'right']]], 'a 4-space gap always anchors');
  // The agents table keeps every column (wide gaps, matching neighbours).
  const P = screenPlan(fixture('claude-bottom'));
  assert.deepEqual(P[8].runs.map((r) => r.start), [2, 4, 21, 141]);
});

test('diagram regions: centred labels, connectors on their cells, tree names prose, a symbol stack monospace', () => {
  const L = fixture('diagrams');
  const P = screenPlan(L);
  const find = (y, text) => P[y].runs.find((r) => r.text === text);
  // The box-and-arrow diagram: labels centred between their borders, the arrow monospace.
  assert.equal(find(1, 'server').anchor, 'center');
  assert.equal(find(1, 'server').center, 5.5);
  assert.equal(find(1, 'db').anchor, 'center');
  assert.ok(P[1].runs.some((r) => r.kind === 'draw' && r.text.includes('▶')), 'the arrow is drawing');
  assert.ok(P[1].why.includes('diagram'));
  // The ASCII version: +----+ rules are table rules... the label row is framed by | and the
  // arrow is art; the labels stay prose.
  assert.ok(P[5].runs.some((r) => r.text === 'client' && r.kind === 'text' && !r.mono && r.anchor === 'center'));
  assert.ok(P[5].runs.some((r) => r.text.includes('--->') && (r.mono === 'art' || r.kind === 'delim')), JSON.stringify(P[5].runs));
  // The tree: ├── └── │ monospace, the names prose and anchored on their cells.
  for (const [y, name, col] of [[9, 'resources', 4], [10, 'js', 8], [11, 'prose-layer.js', 12], [12, 'index.html', 8], [13, 'README.md', 4]]) {
    const r = find(y, name);
    assert.ok(r && r.kind === 'text' && !r.mono && r.start === col && r.anchor === 'left', `${name}: ${JSON.stringify(r)}`);
  }
  // The single-space stack inside a box: monospace (art / lined up with the drawing).
  for (const y of [16, 17]) assert.ok(P[y].runs.every((r) => r.kind !== 'text' || r.mono), JSON.stringify(P[y].runs));
});
