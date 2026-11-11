// Unit tests for the swipe -> scroll-lines arithmetic. Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TouchScroll, TOUCH_STEP_PX } from '../resources/js/touch-scroll.js';

test('dragging down shows older history (negative), up shows newer', () => {
  const s = new TouchScroll(20);
  s.start(100);
  assert.equal(s.move(140), -2);
  s.start(100);
  assert.equal(s.move(60), 2);
});

test('slow travel accumulates: the same distance scrolls the same lines', () => {
  const s = new TouchScroll(20);
  s.start(0);
  let total = 0;
  for (let y = 1; y <= 100; y++) total += s.move(y);
  assert.equal(total, -5);
});

test('reversing direction gives back the remainder first', () => {
  const s = new TouchScroll(20);
  s.start(0);
  assert.equal(s.move(15), 0);
  assert.equal(s.move(0), 0);     // back to where it started: nothing owed
  assert.equal(s.move(-20), 1);
});

test('a second finger ends the swipe; nothing scrolls until a fresh start', () => {
  const s = new TouchScroll(20);
  s.start(0, 2);
  assert.equal(s.active, false);
  assert.equal(s.move(100), 0);
  s.start(0);
  assert.equal(s.move(10, 2), 0);
  assert.equal(s.active, false);
  assert.equal(s.move(100), 0);
});

test('end() forgets the gesture', () => {
  const s = new TouchScroll();
  s.start(0); s.move(TOUCH_STEP_PX - 1); s.end();
  assert.equal(s.active, false);
  assert.equal(s.move(500), 0);
});
