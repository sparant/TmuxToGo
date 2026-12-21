// Unit tests for when the page may tell tmux its terminal's size (size-hold.js). Run with:
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSizeHold } from '../resources/js/size-hold.js';
import { ResizeSettle } from '../resources/js/resize-settle.js';

test('a page whose host writes the view is held until the first view', () => {
  const h = createSizeHold({ expectsView: true });
  const calls = [];
  h.onRelease(() => calls.push('a'));
  h.onRelease(() => calls.push('b'));
  assert.equal(h.held, true);
  assert.equal(h.viewApplied(), true, 'the first view ends the hold');
  assert.equal(h.held, false);
  assert.deepEqual(calls, ['a', 'b'], 'every terminal is told, once');
  assert.equal(h.viewApplied(), false, 'later views change nothing');
  assert.deepEqual(calls, ['a', 'b']);
});

test('a page without such a host is never held', () => {
  for (const expectsView of [false, undefined, 'yes']) {
    const h = createSizeHold({ expectsView });
    let called = false;
    h.onRelease(() => { called = true; });
    assert.equal(h.held, false);
    assert.equal(h.viewApplied(), false);
    assert.equal(called, false);
  }
});

test('a terminal torn down before the release is not called', () => {
  const h = createSizeHold({ expectsView: true });
  let called = false;
  const stop = h.onRelease(() => { called = true; });
  stop();
  h.viewApplied();
  assert.equal(called, false);
});

test('one failing terminal does not stop the others', () => {
  const h = createSizeHold({ expectsView: true });
  let other = false;
  h.onRelease(() => { throw new Error('gone'); });
  h.onRelease(() => { other = true; });
  h.viewApplied();
  assert.equal(other, true);
});

// ResizeSettle.ensure: the size tmux should have now (the release, ready, a landing's end).
function settle(size) {
  const sent = [];
  const r = new ResizeSettle(() => ({ ...size }), (d) => { sent.push(`${d.columns}x${d.rows}`); r.sent(d); }, {
    repaint: () => sent.push('repaint'), setTimer: () => 1, clearTimer: () => {}, now: () => 1,
  });
  return { r, sent, size };
}

test('ensure sends the size when tmux has another one, and nothing (no repaint) when it has it', () => {
  const { r, sent, size } = settle({ columns: 39, rows: 41 });
  assert.equal(r.ensure(), 'resize', 'nothing sent yet on this socket');
  assert.deepEqual(sent, ['39x41']);
  assert.equal(r.ensure(), 'none', 'tmux has it');
  assert.deepEqual(sent, ['39x41'], 'no repaint either');
  size.columns = 17;
  r.changed();   // a change waiting to settle
  assert.equal(r.ensure(), 'resize');
  assert.deepEqual(sent, ['39x41', '17x41']);
  assert.equal(r.since, 0, 'nothing waits after it');
});

test('ensure never sends a degenerate size', () => {
  const { r, sent } = settle({ columns: 2, rows: 1 });
  assert.equal(r.ensure(), 'none');
  assert.deepEqual(sent, []);
});
