// Prose font (item 278): the pure classification and run splitting (resources/js/prose-classify.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toCells, rowMark, classifyRows, splitRuns, fitRun, cursorRun, screenGate, isProseProgram, gapColumns, isRule,
} from '../resources/js/prose-classify.js';

const rows = (text) => text.split('\n').map(toCells);
const kinds = (text, opts) => classifyRows(rows(text), opts).kinds;

test('box art is a monospace block', () => {
  const k = kinds('╭──────────────╮\n│ ✓ 858 passed │\n╰──────────────╯');
  assert.deepEqual(k, ['mono', 'mono', 'mono']);
  assert.equal(rowMark(toCells('⠋ building')), 'drawing', 'braille spinner');
  assert.equal(rowMark(toCells(' main')), 'drawing', 'powerline glyph');
  assert.equal(rowMark(toCells('▁▂▃▅▇ cpu')), 'drawing', 'block elements');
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
  assert.equal(c.reasons[4], 'rule');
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
  assert.equal(screenGate({ altScreen: true, app: 'shell', command: 'claude' }).mono, true, 'the app key wins over the command');
  assert.equal(screenGate({ copyMode: true, app: 'claude' }).mono, true, 'copy mode: whole screen mono');
  assert.equal(screenGate({ multiPane: true }).mono, true);
  assert.ok(isProseProgram({ command: 'codex' }) && isProseProgram({ command: 'gemini' }) && !isProseProgram({ command: 'bash' }));
});
