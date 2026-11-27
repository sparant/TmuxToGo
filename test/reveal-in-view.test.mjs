// Unit tests for the shared panel reveal rule (reveal-in-view.js, worklist item 218).
import test from 'node:test';
import assert from 'node:assert/strict';
import { revealDelta, pageOfIndex } from '../resources/js/reveal-in-view.js';

const box = { boxStart: 100, boxEnd: 300 };
test('an entry inside the box does not move it', () => {
  assert.equal(revealDelta({ start: 120, end: 160, ...box }), 0);
  assert.equal(revealDelta({ start: 100, end: 300, ...box }), 0);
});
test('an entry below scrolls down to the nearest edge', () => {
  assert.equal(revealDelta({ start: 320, end: 360, ...box }), 60);
  assert.equal(revealDelta({ start: 280, end: 320, ...box }), 20);
});
test('an entry above scrolls up to the nearest edge', () => {
  assert.equal(revealDelta({ start: 40, end: 80, ...box }), -60);
});
test('pad leaves room at the edge, never more than half the free room', () => {
  assert.equal(revealDelta({ start: 320, end: 360, ...box, pad: 8 }), 68);
  assert.equal(revealDelta({ start: 102, end: 140, ...box, pad: 8 }), -6);
  assert.equal(revealDelta({ start: 100, end: 296, ...box, pad: 50 }), -2);
});
test('an entry larger than the box aligns its start; bad numbers do nothing', () => {
  assert.equal(revealDelta({ start: 150, end: 450, ...box }), 50);
  assert.equal(revealDelta({ start: NaN, end: 1, ...box }), 0);
  assert.equal(revealDelta(), 0);
});
test('pageOfIndex', () => {
  assert.equal(pageOfIndex(0, 4), 0);
  assert.equal(pageOfIndex(7, 4), 1);
  assert.equal(pageOfIndex(-1, 4), 0);
  assert.equal(pageOfIndex(5, 0), 0);
});
