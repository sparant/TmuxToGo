// Prose font (item 278): the pure classification and run splitting (resources/js/prose-classify.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toCells, rowMark, classifyRows, splitRuns, fitRun, cursorRun, screenGate, isProseProgram, gapColumns, isRule,
  isDrawing, textView, screenPlan, paneRegions,
} from '../resources/js/prose-classify.js';

const rows = (text) => text.split('\n').map(toCells);
const kinds = (text, opts) => classifyRows(rows(text), opts).kinds;

test('a box: frame lines are monospace separators, the text inside the side borders is prose', () => {
  const c = classifyRows(rows('╭──────────────╮\n│ ✓ 858 passed │\n╰──────────────╯'));
  assert.deepEqual(c.kinds, ['mono', 'prose', 'mono']);
  assert.deepEqual([c.reasons[0], c.reasons[2]], ['drawing', 'drawing']);
  // The borders are spaces to the run splitter: the text is one run at its column.
  assert.deepEqual(splitRuns(textView(toCells('│ ✓ 858 passed │'))).map((r) => [r.start, r.text]), [[2, '✓'], [4, '858 passed']]);
  assert.ok(isDrawing('⠋') && isDrawing('\uE0B0') && isDrawing('▟') && !isDrawing('a') && !isDrawing('⏺'));
  // A box-drawn table keeps its columns: monospace.
  const table = '┌──────┬──────┐\n│ File │ What │\n├──────┼──────┤\n│ a.js │ draw │\n│ b.js │ rule │\n└──────┴──────┘';
  assert.ok(classifyRows(rows(table)).kinds.every((k) => k === 'mono'));
});

test("fullscreen Claude's frame: logo, rules and the input box do not pull the prose into monospace", () => {
  const screen = [
    ' ▐▛███▜▌   Claude Code v2.1.336',
    '▝▜█████▛▘  Opus 5.5 · API Usage Billing',
    '  ▘▘ ▝▝    ~/work',
    '',
    '❯ make the prose font a setting',
    '',
    '⏺ I read the renderer setup and the font settings. The terminal uses the DOM',
    '  renderer by default, so each row is its own element.',
    '',
    '  ┌───────────────────┬──────────────┐',
    '  │       File        │     What     │',
    '  ├───────────────────┼──────────────┤',
    '  │ prose-layer.js    │ the drawing  │',
    '  └───────────────────┴──────────────┘',
    '',
    '────────────────────────────────────────',
    '❯ ',
    '────────────────────────────────────────',
    '  ⏵⏵ auto mode on (shift+tab to cycle)',
  ].join('\n');
  const k = classifyRows(rows(screen)).kinds;
  assert.equal(k[0], 'prose', 'the logo row: its text is prose, the logo cells monospace');
  assert.equal(k[4], 'prose');
  assert.deepEqual([k[6], k[7]], ['prose', 'prose']);
  assert.deepEqual(k.slice(9, 14), ['mono', 'mono', 'mono', 'mono', 'mono'], 'the box table');
  assert.deepEqual([k[15], k[17]], ['mono', 'mono']);
  assert.equal(k[18], 'prose');
});

test('ls -l columns are monospace', () => {
  const ls = [
    'total 48',
    '-rw-r--r--  1 user staff   1234 Dec  3 10:00 README.md',
    'drwxr-xr-x  5 user staff    160 Dec  3 09:12 resources',
    '-rwxr-xr-x  1 user staff 120034 Nov 28 17:45 webtmux',
  ].join('\n');
  const c = classifyRows(rows(ls));
  assert.deepEqual(c.kinds, ['mono', 'mono', 'mono', 'mono']);
  assert.equal(c.reasons[1], 'columns');
});

test('git status columns are monospace', () => {
  const k = kinds('\tmodified:   resources/js/a.js\n\tmodified:   resources/js/b.js'.replace(/\t/g, '        '));
  assert.deepEqual(k, ['mono', 'mono']);
});

test('ASCII and markdown tables are monospace', () => {
  assert.deepEqual(kinds('+------+-----+\n| name | age |\n+------+-----+\n| ann  |  31 |\n+------+-----+'),
    ['mono', 'mono', 'mono', 'mono', 'mono']);
  assert.deepEqual(kinds('| Setting | Default |\n|---------|---------|\n| Text    | Mono    |'), ['mono', 'mono', 'mono']);
  assert.equal(rowMark(toCells('| a | b |')), 'table');
});

test('Claude-style prose is prose, its input box is not, and a rule splits the blocks', () => {
  const claude = [
    '⏺ I read the renderer setup and the font settings. The terminal uses the DOM',
    '  renderer by default, so each row is its own element and can be restyled.',
    '',
    '  ⎿  Read 412 lines (ctrl+r to expand)',
    '────────────────────────────────────────────',
    '> make the prose font a setting',
    '────────────────────────────────────────────',
    '  ? for shortcuts',
  ].join('\n');
  const c = classifyRows(rows(claude));
  assert.deepEqual(c.kinds, ['prose', 'prose', 'blank', 'prose', 'mono', 'prose', 'mono', 'prose']);
  assert.equal(c.reasons[4], 'drawing', 'a box-line rule is a drawing row');
  assert.ok(isRule(toCells('──────────')) && isRule(toCells('  ------  ')) && !isRule(toCells('-- x')));
});

test('a compiler error line is prose; a caret block is not', () => {
  assert.deepEqual(kinds("src/app.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'."), ['prose']);
  assert.deepEqual(kinds('./main.go:12:2: undefined: foo'), ['prose']);
  // gcc's caret block: dense punctuation and shared columns keep it aligned.
  const caret = "main.c:3:5: error: expected ';' before '}' token\n    3 |   x = 1\n      |        ^\n      |        ;";
  assert.ok(kinds(caret).every((k) => k === 'mono'));
});

test('dense punctuation (a progress bar) is monospace', () => {
  assert.equal(rowMark(toCells('[#########.........] 45%')), 'punct');
  assert.equal(rowMark(toCells('a plain sentence, with commas; and (parens).')), null);
});

test('wide characters make the block monospace', () => {
  assert.deepEqual(kinds('hello 世界 there\nsecond line'), ['mono', 'mono']);
  assert.deepEqual(kinds('plain text\nmore text', { wide: [false, true] }), ['mono', 'mono']);
});

test('runs: indentation and multi-space gaps anchor each run at its column', () => {
  const r = splitRuns(toCells('    Fix the thing  quickly   now'));
  assert.deepEqual(r.map((x) => [x.start, x.end, x.text]), [[4, 17, 'Fix the thing'], [19, 26, 'quickly'], [29, 32, 'now']]);
  const m = splitRuns(toCells('  ⎿  Read 412 lines (ctrl+r to expand)'));
  assert.deepEqual(m.map((x) => [x.start, x.text]), [[2, '⎿'], [5, 'Read 412 lines (ctrl+r to expand)']]);
  const b = splitRuns(toCells('⏺ I read the renderer setup.'));
  assert.deepEqual(b.map((x) => [x.start, x.text]), [[0, '⏺'], [2, 'I read the renderer setup.']], 'a list marker is its own run');
  const n = splitRuns(toCells('12. twelfth item'));
  assert.deepEqual(n.map((x) => [x.start, x.text]), [[0, '12.'], [4, 'twelfth item']]);
  assert.deepEqual(splitRuns(toCells('One sentence.  Another one.')).map((x) => x.text), ['One sentence.  Another one.'],
    "a sentence-end double space does not split the run");
  assert.deepEqual(splitRuns(toCells('   ')), []);
  assert.deepEqual(splitRuns(toCells('trailing   ')).map((x) => [x.start, x.end]), [[0, 8]]);
});

test('gap columns skip a sentence-end double space', () => {
  assert.deepEqual(gapColumns(toCells('One.  Two  three')), { starts: [11], ends: [9] });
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
  assert.equal(cursorRun(r, 14), -1, 'in a gap: none');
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
  assert.ok(isProseProgram({ command: 'codex' }) && isProseProgram({ command: 'gemini' }) && !isProseProgram({ command: 'bash' }));
});

test('screenPlan: per row prose runs, the cursor run, the selection, and why', () => {
  const r = rows('A sentence of prose.\n\n$ git status\n\n-rw-r--r--  1 a  b\n-rw-r--r--  2 a  b');
  const p = screenPlan(r, { cursor: { x: 12, y: 2 }, selection: null });
  assert.equal(p[0].runs.length, 1);
  assert.equal(p[2].runs[0].mono, 'cursor');
  assert.deepEqual(p[2].why, ['cursor']);
  assert.ok(p[4].runs.length === 0 && /^block: /.test(p[4].why[0]), JSON.stringify(p[4]));
  const sel = screenPlan(r, { selection: [0, 0] });
  assert.deepEqual([sel[0].runs.length, sel[0].why], [0, ['selection']]);
  const gated = screenPlan(r, { regions: [{ left: 0, top: 0, width: 40, height: 6, gate: { mono: true, reason: 'full-screen program' } }] });
  assert.ok(gated.every((x) => x.runs.length === 0 && x.why[0] === 'gate: full-screen program'));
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
