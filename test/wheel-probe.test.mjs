// Unit tests for the auto+ wheel probe's verdict — did the program react to the
// wheel, and where. Run with:
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  probeVerdict, decisionApplies, rowRewritten, editDistance, scrollShift,
} from '../resources/js/wheel-probe.js';

const blank = (n) => Array.from({ length: n }, () => '');

// Claude Code's inline mode: output above, a prompt box at the bottom, a status
// line under it.
function claudeScreen(prompt, spinner = '✻ Thinking… (3s)') {
  const s = blank(24);
  for (let i = 0; i < 16; i++) s[i] = `output line ${i} with some ordinary text in it`;
  s[18] = spinner;
  s[19] = '╭' + '─'.repeat(70) + '╮';
  s[20] = '│ > ' + prompt;
  s[21] = '╰' + '─'.repeat(70) + '╯';
  s[22] = '  ? for shortcuts';
  return s;
}

// A pager: file text, then a status line that is edited in place as it scrolls.
function pagerScreen(top) {
  const s = Array.from({ length: 23 }, (_, i) => `${top + i}: the quick brown fox, line ${top + i}`);
  s.push(`file.txt  line ${top}  ${Math.round(top / 2)}%`);
  return s;
}

// ---- edit distance -------------------------------------------------------------

test('editDistance is Levenshtein over code points', () => {
  assert.equal(editDistance('', ''), 0);
  assert.equal(editDistance('abc', ''), 3);
  assert.equal(editDistance('kitten', 'sitting'), 3);
  assert.equal(editDistance('(9s)', '(10s)'), 2);
  assert.equal(editDistance('✻ x', '✢ x'), 1, 'one glyph is one edit');
});

test('rowRewritten: edits in place are not rewrites, replaced text is', () => {
  assert.equal(rowRewritten('same', 'same'), false);
  assert.equal(rowRewritten('✻ Working', '✢ Working'), false);
  assert.equal(rowRewritten('12:00:09', '12:00:10'), false);
  // An insertion shifts every position after it; position-by-position this row
  // looked replaced.
  assert.equal(rowRewritten('✻ Thinking… (9s · ↑ 1.2k tokens)', '✻ Thinking… (10s · ↑ 1.3k tokens)'), false);
  assert.equal(rowRewritten('> ', '> git status'), true);
  assert.equal(rowRewritten('$ ', '$ ls'), true);
  assert.equal(rowRewritten('│ > run the tests', '│ > run the tests again'), true,
    'similar history entries still differ by more than a counter does');
});

// ---- scroll detection ------------------------------------------------------------

test('scrollShift finds the offset rows reappear at', () => {
  const s = scrollShift(pagerScreen(10), pagerScreen(7));   // wheel-up: 3 lines older
  assert.equal(s.k, -3);
  assert.equal(s.rows, 20);
});

test('a scroll with a status line edited in place reacts everywhere', () => {
  const v = probeVerdict(pagerScreen(10), pagerScreen(7), 23);
  assert.deepEqual(v, { reacted: true, band: null, inside: true });
  assert.equal(decisionApplies(v, 0), true);
  assert.equal(decisionApplies(v, -1), true);
});

test('a full repaint reacts everywhere', () => {
  const before = Array.from({ length: 24 }, (_, i) => `menu entry ${i}: settings`);
  const after = Array.from({ length: 24 }, (_, i) => `article ${i * 7} — completely different`);
  assert.deepEqual(probeVerdict(before, after, 5), { reacted: true, band: null, inside: true });
});

// ---- local reactions -------------------------------------------------------------

test('nothing changed: the app ignored the wheel, everywhere', () => {
  const s = claudeScreen('');
  const v = probeVerdict(s, [...s], 20);
  assert.equal(v.reacted, false);
  assert.equal(v.band, null);
});

test('the prompt swapping to a history entry under the pointer is a reaction', () => {
  const v = probeVerdict(claudeScreen(''), claudeScreen('fix the flaky reconnect test'), 20);
  assert.equal(v.reacted, true);
  assert.equal(v.inside, true);
  assert.deepEqual(v.band, [19, 21]);
  // Pointer on the prompt box's border still counts.
  assert.equal(probeVerdict(claudeScreen(''), claudeScreen('fix it please'), 21).reacted, true);
});

test('a prompt verdict covers the prompt rows only', () => {
  const v = probeVerdict(claudeScreen(''), claudeScreen('fix the flaky reconnect test'), 20);
  assert.equal(decisionApplies(v, 20), true);
  assert.equal(decisionApplies(v, 19), true);
  assert.equal(decisionApplies(v, 8), false, 'over the output: probe again');
  assert.equal(decisionApplies(v, -1), false, 'no pointer row: no banded answer');
});

test('the prompt changing while the pointer is over the output is not a reaction there', () => {
  const v = probeVerdict(claudeScreen(''), claudeScreen('fix the flaky reconnect test'), 6);
  assert.equal(v.reacted, false);
  assert.equal(v.inside, false);
  assert.deepEqual(v.band, [19, 21]);
  assert.equal(decisionApplies(v, 6), true);
  assert.equal(decisionApplies(v, 20), false);
});

test('a spinner or ticking counter under the pointer is not a reaction', () => {
  const before = claudeScreen('', '✻ Thinking… (9s · ↑ 1.2k tokens)');
  const after = claudeScreen('', '✢ Thinking… (10s · ↑ 1.3k tokens)');
  const v = probeVerdict(before, after, 18);
  assert.equal(v.reacted, false);
  assert.equal(v.band, null);
});

test('a shell prompt recalling history under the pointer is a reaction', () => {
  const before = blank(24); before[0] = '$ make test'; before[1] = 'ok'; before[2] = '$ ';
  const after = [...before]; after[2] = '$ make test';
  assert.equal(probeVerdict(before, after, 2).reacted, true);
  assert.equal(probeVerdict(before, after, 10).reacted, false);
});

test('a shell recalling a line already on screen is not mistaken for a scroll', () => {
  // after[2] equals before[0]: one row reappearing at an offset is a coincidence,
  // not a scroll.
  const before = blank(24); before[0] = '$ make test'; before[1] = 'ok'; before[2] = '$ ';
  const after = [...before]; after[2] = '$ make test';
  assert.equal(scrollShift(before, after).rows, 1);
  assert.equal(probeVerdict(before, after, 10).reacted, false);
});

// Claude Code's inline mode anchors the prompt box to the bottom, so a taller
// history entry grows the box upward and pushes everything above it up a row.
function tallScreen(promptLines) {
  const grow = promptLines.length - 1;
  const s = blank(24);
  for (let i = 0; i < 20; i++) s[i] = `output line ${i + grow} with some ordinary text in it`;
  const top = 21 - promptLines.length - 1;
  s[top] = '╭' + '─'.repeat(70) + '╮';
  promptLines.forEach((t, j) => { s[top + 1 + j] = '│ > ' + t; });
  s[21] = '╰' + '─'.repeat(70) + '╯';
  s[22] = '  ? for shortcuts';
  return s;
}

test('a taller history entry: the output scrolled, but the prompt is what the pointer hit', () => {
  const before = tallScreen(['']);
  const after = tallScreen(['fix the flaky reconnect test', 'and then run the whole suite']);
  assert.ok(scrollShift(before, after).rows >= 3, 'the output really did move');
  const v = probeVerdict(before, after, 20);
  assert.equal(v.reacted, true);
  assert.equal(v.inside, true);
  assert.ok(v.band, 'a verdict about the prompt rows, not the whole window');
  assert.equal(decisionApplies(v, 20), true);
  assert.equal(decisionApplies(v, 19), true);
  assert.equal(decisionApplies(v, 5), false, 'over the output: probe again, do not feed the prompt');
  // On the box's bottom border, still the prompt.
  assert.deepEqual(probeVerdict(before, after, 21).band, v.band);
});

test('a taller history entry with the pointer over the output: the output moved under it', () => {
  // The rows under the pointer visibly scrolled, so passing through is what the
  // screen showed — left alone deliberately.
  const v = probeVerdict(tallScreen(['']), tallScreen(['fix the flaky reconnect test', 'and more']), 5);
  assert.deepEqual(v, { reacted: true, band: null, inside: true });
});

test('a pager scroll with the pointer on its status line still reacts everywhere', () => {
  // The status line is edited in place, not rewritten, so it never claims the
  // pointer for a local verdict.
  assert.deepEqual(probeVerdict(pagerScreen(10), pagerScreen(7), 23),
    { reacted: true, band: null, inside: true });
});

test('missing snapshots are no reaction', () => {
  assert.equal(probeVerdict(null, [], 0).reacted, false);
  assert.equal(probeVerdict([], [], 0).reacted, false);
});
