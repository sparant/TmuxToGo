// Touch double tap (resources/js/double-tap.js). Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DoubleTapTracker, DOUBLE_TAP_MS, DOUBLE_TAP_PX } from '../resources/js/double-tap.js';

const tap = (t, key, at, dur = 60, x = 100, y = 100, ex = x, ey = y) => {
  t.start({ key, x, y, at });
  return t.end({ x: ex, y: ey, at: at + dur });
};

test('two quick taps on the same item are a double tap; the first is not', () => {
  const t = new DoubleTapTracker();
  assert.equal(tap(t, 'a', 0), false);
  assert.equal(tap(t, 'a', 200), true);
  assert.equal(tap(t, 'a', 300), false, 'the pair is spent: a third tap starts over');
});

test('too slow, another item, too far, or a hold or drag is not a double tap', () => {
  let t = new DoubleTapTracker();
  tap(t, 'a', 0);
  assert.equal(tap(t, 'a', 60 + DOUBLE_TAP_MS + 1), false, 'too slow');
  t = new DoubleTapTracker();
  tap(t, 'a', 0);
  assert.equal(tap(t, 'b', 100), false, 'another item');
  t = new DoubleTapTracker();
  tap(t, 'a', 0);
  assert.equal(tap(t, 'a', 100, 60, 100 + DOUBLE_TAP_PX + 1), false, 'too far');
  t = new DoubleTapTracker();
  assert.equal(tap(t, 'a', 0, 700), false);
  assert.equal(tap(t, 'a', 750), false, 'the first was a hold');
  t = new DoubleTapTracker();
  tap(t, 'a', 0);
  assert.equal(tap(t, 'a', 100, 60, 100, 100, 100, 130), false, 'second dragged');
  t = new DoubleTapTracker();
  tap(t, 'a', 0, 60, 100, 100, 130, 100);
  assert.equal(tap(t, 'a', 100), false, 'first dragged');
});

test('a second finger or an item-less touch spoils it', () => {
  const t = new DoubleTapTracker();
  tap(t, 'a', 0);
  t.start({ key: 'a', x: 100, y: 100, at: 100 });
  t.move({ x: 100, y: 100, fingers: 2 });
  assert.equal(t.end({ x: 100, y: 100, at: 150 }), false);
  tap(t, 'a', 200);
  assert.equal(tap(t, null, 250), false);
  assert.equal(tap(t, 'a', 300), false, 'an item-less touch in between breaks the pair');
});
