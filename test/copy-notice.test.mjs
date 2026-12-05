// Unit tests for copy-notice.js — the toolbar's "Clipboard copy: …" line for a copy
// that arrives from the terminal (OSC 52). Run with:
//
//     node --test test/
//
// One rule is under test: a terminal copy is announced unless the same text was
// copied in the last ECHO_MS (the same copy arriving a second time).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CopyNotices, copyNoticeText, ECHO_MS, QUOTE_MAX } from '../resources/js/copy-notice.js';

test('a terminal copy nobody made a moment ago is announced, quoting it', () => {
  const n = new CopyNotices();
  assert.equal(n.forTerminal('/workspace/some dir/file.txt', 1000),
    'Clipboard copy: /workspace/some dir/file.txt');
});

test('this page\'s own copy coming back from tmux is not announced', () => {
  const n = new CopyNotices();
  n.copied('selected text', 1000);                       // ⌘C in this page
  assert.equal(n.forTerminal('selected text', 1000 + ECHO_MS - 1), '');
});

test('the second split region receiving the same sequence is not announced twice', () => {
  const n = new CopyNotices();
  assert.notEqual(n.forTerminal('x', 1000), '');          // region A asks …
  n.copied('x', 1000);                                    // … then copies it into the ring
  assert.equal(n.forTerminal('x', 1010), '');             // region B, same sequence
});

test('the same text copied again later is a new copy, and is announced', () => {
  const n = new CopyNotices();
  n.copied('again', 1000);
  assert.equal(n.forTerminal('again', 1000 + ECHO_MS), 'Clipboard copy: again');
});

test('different text right after a copy is announced', () => {
  const n = new CopyNotices();
  n.copied('one', 1000);
  assert.equal(n.forTerminal('two', 1001), 'Clipboard copy: two');
});

test('an empty copy announces nothing', () => {
  assert.equal(new CopyNotices().forTerminal('', 1000), '');
});

test('the quote is one line, and a long copy is cut with an ellipsis', () => {
  assert.equal(copyNoticeText('line one\n  line two\tend\n'), 'Clipboard copy: line one line two end');
  const long = 'k'.repeat(QUOTE_MAX + 50);
  const t = copyNoticeText(long);
  assert.equal(t, `Clipboard copy: ${'k'.repeat(QUOTE_MAX)}…`);
});

test('a copy of only whitespace still says a copy happened', () => {
  assert.equal(copyNoticeText(' \n\t'), 'Clipboard copy');
});
