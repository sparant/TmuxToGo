// The scrollback reader's wording and its keep-your-place arithmetic. Run with:
//
//     node --test test/
//
// The counting itself happens on the server (pkg/tmux/reader.go, against an
// anchor), because counting rows from #{history_size} breaks exactly when a
// full history trims or a resize re-wraps it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { terminalText, newsLabel, keepPlace } from '../resources/js/scrollback-reader.js';

test('capture text becomes terminal text', () => {
  assert.equal(terminalText('a\nb\n'), 'a\r\nb\r\n');
  assert.equal(terminalText('a\r\nb'), 'a\r\nb');
  assert.equal(terminalText(null), '');
});

test('the badge counts new lines, or admits it cannot', () => {
  assert.equal(newsLabel({ found: true, lines: 45 }), '↓ 45 new lines');
  assert.equal(newsLabel({ found: true, lines: 1 }), '↓ 1 new line');
  assert.equal(newsLabel({ found: true, lines: 1234 }), `↓ ${(1234).toLocaleString()} new lines`);
  assert.equal(newsLabel({ found: false, lines: 0 }), '↓ new output');
});

test('nothing new, nothing said', () => {
  assert.equal(newsLabel({ found: true, lines: 0 }), '');
  assert.equal(newsLabel(null), '');
});

test('keepPlace stays the same distance from the end, plus what arrived', () => {
  const rows = Array.from({ length: 200 }, (_, i) => `r${i}`);
  // Old buffer: 150 rows, top at 40 (110 from the end); 20 rows arrived since.
  // With no text to go on, the guess stands.
  assert.equal(keepPlace({ oldLength: 150, oldTop: 40, topText: '', added: 20, newLength: 200, rowText: (i) => rows[i] }), 70);
  // The text that was at the top is found near the guess.
  assert.equal(keepPlace({ oldLength: 150, oldTop: 40, topText: 'r73', added: 20, newLength: 200, rowText: (i) => rows[i] }), 73);
  assert.equal(keepPlace({ oldLength: 150, oldTop: 40, topText: 'r66', added: 20, newLength: 200, rowText: (i) => rows[i] }), 66);
  // …but not across the whole buffer.
  assert.equal(keepPlace({ oldLength: 150, oldTop: 40, topText: 'r199', added: 20, newLength: 200, rowText: (i) => rows[i], window: 5 }), 70);
  // Never above the top.
  assert.equal(keepPlace({ oldLength: 150, oldTop: 0, topText: '', added: 500, newLength: 200, rowText: () => '' }), 0);
});


test('the badge says "updated" when only the screen changed', async () => {
  const { newsLabel } = await import('../resources/js/scrollback-reader.js');
  assert.equal(newsLabel({ lines: 0, found: true, screen: 'a' }, 'a'), '');
  assert.equal(newsLabel({ lines: 0, found: true, screen: 'b' }, 'a'), '↓ updated');
  // New lines say how many, whatever the screen did.
  assert.equal(newsLabel({ lines: 2, found: true, screen: 'b' }, 'a'), '↓ 2 new lines');
  // No snapshot screen to compare with (an older server): no claim.
  assert.equal(newsLabel({ lines: 0, found: true, screen: 'b' }), '');
});

test('the reader corrects itself only on evidence its copy is wrong', async () => {
  const { staleReason } = await import('../resources/js/scrollback-reader.js');
  const found = { lines: 0, found: true, screen: 'x' };
  assert.equal(staleReason({ snapWidth: 80, info: { width: 80 }, news: found }), '');
  assert.equal(staleReason({ snapWidth: 80, info: { width: 60 }, news: found }), 'width');
  assert.equal(staleReason({ snapWidth: 80, info: { width: 80 }, news: { found: false } }), 'anchor');
  // Output arriving, or the screen changing, is the badge's business.
  assert.equal(staleReason({ snapWidth: 80, info: { width: 80 }, news: { lines: 40, found: true, screen: 'y' } }), '');
});

test('a snapshot with no history to anchor on re-reads on any change', async () => {
  const { staleReason } = await import('../resources/js/scrollback-reader.js');
  const info = { width: 80 };
  const base = { snapWidth: 80, info, anchor: '', snapScreen: 's' };
  // Taken between a clear and the redraw: the redraw scrolls lines into history…
  assert.equal(staleReason({ ...base, news: { lines: 32, found: true, screen: 's' } }), 'unanchored');
  // …or only repaints the screen.
  assert.equal(staleReason({ ...base, news: { lines: 0, found: true, screen: 't' } }), 'unanchored');
  // Nothing changed: leave it.
  assert.equal(staleReason({ ...base, news: { lines: 0, found: true, screen: 's' } }), '');
  // With an anchor, the same news is the badge's.
  assert.equal(staleReason({ ...base, anchor: '40:abc', news: { lines: 32, found: true, screen: 't' } }), '');
});
