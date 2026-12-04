// Markdown marks (item 278, DESIGN-prose-font.md "Markdown marks"): code spans and **bold**,
// markers kept; false positives fail toward monospace / bold, never change the text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markdownRoles, markdownSpans } from '../resources/js/prose-markdown.js';

const spans = (t, b) => markdownSpans(t, b).map((s) => `${s.role}:${s.text}`);

test('a code span: a backtick pair whose text neither starts nor ends with a space', () => {
  assert.deepEqual(spans('Run `npm test` first'), ['tick:`', 'code:npm test', 'tick:`']);
  assert.deepEqual(spans('a `x` and `y z`'), ['tick:`', 'code:x', 'tick:`', 'tick:`', 'code:y z', 'tick:`']);
  assert.deepEqual(spans('spaced ` x ` is not'), []);
  assert.deepEqual(spans('empty `` is not'), []);
  assert.deepEqual(spans('one ` lone tick'), []);
  // A spaced pair does not swallow the next real span.
  assert.deepEqual(spans('a ` b `c` d'), ['tick:`', 'code:c', 'tick:`']);
});

test('bold: ** after a space or the start, non-space just inside each marker', () => {
  assert.deepEqual(spans('**Note:** read this'), ['star:**', 'bold:Note:', 'star:**']);
  assert.deepEqual(spans('a **big** deal'), ['star:**', 'bold:big', 'star:**']);
  assert.deepEqual(spans('2**8 is 256'), [], 'no space before');
  assert.deepEqual(spans('a ** b ** c'), [], 'spaced inside');
  assert.deepEqual(spans('x **open only'), []);
  assert.deepEqual(spans('**x**', 'a'), [], 'the character before the chain counts');
  assert.deepEqual(spans('**x**', ' '), ['star:**', 'bold:x', 'star:**']);
});

test('code wins over bold; bold never spans into code', () => {
  assert.deepEqual(spans('`**not bold**`'), ['tick:`', 'code:**not bold**', 'tick:`']);
  assert.deepEqual(spans('**a `b` c**'), ['tick:`', 'code:b', 'tick:`']);
});

test('roles are per cell, wide characters keep their second cell', () => {
  assert.deepEqual(markdownRoles(['`', '漢', '', '`']), ['tick', 'code', 'code', 'tick']);
  assert.deepEqual(markdownRoles([]), []);
});
