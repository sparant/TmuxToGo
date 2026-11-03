// Unit tests for the auto+ wheel probe's verdict — did the program react to the
// wheel, and where. Run with:
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { probeVerdict, decisionApplies, rowRewritten } from '../resources/js/wheel-probe.js';

const COLS = 80;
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

test('a full-screen scroll reacts everywhere', () => {
  const before = Array.from({ length: 24 }, (_, i) => `line ${i} of a long file being paged`);
  const after = Array.from({ length: 24 }, (_, i) => `line ${i + 3} of a long file being paged`);
  const v = probeVerdict(before, after, COLS, 5);
  assert.deepEqual(v, { reacted: true, band: null, inside: true });
  assert.equal(decisionApplies(v, 0), true);
  assert.equal(decisionApplies(v, -1), true);
});

test('nothing changed: the app ignored the wheel, everywhere', () => {
  const s = claudeScreen('');
  const v = probeVerdict(s, [...s], COLS, 20);
  assert.equal(v.reacted, false);
  assert.equal(v.band, null);
});

test('the prompt swapping to a history entry under the pointer is a reaction', () => {
  // The bug: one rewritten row out of 24 is under both whole-screen thresholds,
  // so this used to read as "ignored" and drop the user into copy mode.
  const v = probeVerdict(claudeScreen(''), claudeScreen('fix the flaky reconnect test'), COLS, 20);
  assert.equal(v.reacted, true);
  assert.equal(v.inside, true);
  assert.deepEqual(v.band, [19, 21]);
  // Pointer on the prompt box's border still counts.
  assert.equal(probeVerdict(claudeScreen(''), claudeScreen('fix it please'), COLS, 21).reacted, true);
});

test('a prompt verdict covers the prompt rows only', () => {
  const v = probeVerdict(claudeScreen(''), claudeScreen('fix the flaky reconnect test'), COLS, 20);
  assert.equal(decisionApplies(v, 20), true);
  assert.equal(decisionApplies(v, 19), true);
  assert.equal(decisionApplies(v, 8), false, 'over the output: probe again');
  assert.equal(decisionApplies(v, -1), false, 'no pointer row: no banded answer');
});

test('the prompt changing while the pointer is over the output is not a reaction there', () => {
  const v = probeVerdict(claudeScreen(''), claudeScreen('fix the flaky reconnect test'), COLS, 6);
  assert.equal(v.reacted, false);
  assert.equal(v.inside, false);
  assert.deepEqual(v.band, [19, 21]);
  // The buffer verdict holds over the output, not over the prompt that reacted.
  assert.equal(decisionApplies(v, 6), true);
  assert.equal(decisionApplies(v, 20), false);
});

test('a spinner or ticking counter under the pointer is not a reaction', () => {
  const before = claudeScreen('', '✻ Thinking… (3s · ↑ 1.2k tokens)');
  const after = claudeScreen('', '✢ Thinking… (4s · ↑ 1.3k tokens)');
  const v = probeVerdict(before, after, COLS, 18);
  assert.equal(v.reacted, false);
  assert.equal(v.band, null);
});

test('a shell prompt recalling history under the pointer is a reaction', () => {
  const before = blank(24); before[0] = '$ make test'; before[1] = 'ok'; before[2] = '$ ';
  const after = [...before]; after[2] = '$ make test';
  assert.equal(probeVerdict(before, after, COLS, 2).reacted, true);
  assert.equal(probeVerdict(before, after, COLS, 10).reacted, false);
});

test('rowRewritten ignores tiny edits and catches replaced text', () => {
  assert.equal(rowRewritten('same', 'same'), false);
  assert.equal(rowRewritten('✻ Working', '✢ Working'), false);
  assert.equal(rowRewritten('12:00:01', '12:00:02'), false);
  assert.equal(rowRewritten('> ', '> git status'), true);
  assert.equal(rowRewritten('> an old prompt', '> a newer prompt'), true);
});

test('missing snapshots are no reaction', () => {
  assert.equal(probeVerdict(null, [], COLS, 0).reacted, false);
  assert.equal(probeVerdict([], [], COLS, 0).reacted, false);
});
