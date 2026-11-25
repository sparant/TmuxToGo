// The tap that dismisses the first-run help ends there (resources/js/tap-eater.js).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TapEater, EATEN_TYPES } from '../resources/js/tap-eater.js';

test('nothing is eaten until a dismissing pointerdown starts it', () => {
  const e = new TapEater();
  for (const t of EATEN_TYPES) assert.equal(e.eats(t), false, t);
});

test('the whole touch and its click are eaten, the click ends it', () => {
  const e = new TapEater();
  e.start(7);
  for (const t of ['touchstart', 'pointerup', 'touchend', 'mousedown', 'mouseup', 'click']) assert.equal(e.eats(t), true, t);
  assert.equal(e.eats('click'), false);
  assert.equal(e.eats('mousedown'), false);
});

test('a new touch right after the click is not eaten', () => {
  const e = new TapEater();
  e.start(7);
  for (const t of ['touchstart', 'touchend', 'click']) e.eats(t);
  e.pointerdown(8);
  assert.equal(e.eats('touchstart'), false);
  assert.equal(e.eats('touchend'), false);
  assert.equal(e.eats('click'), false);
});

test('a new touch before any click (a long press made none) is not eaten', () => {
  const e = new TapEater();
  e.start(7);
  for (const t of ['touchstart', 'touchmove', 'pointerup', 'touchend']) assert.equal(e.eats(t), true, t);
  e.pointerdown(8);
  assert.equal(e.eats('touchstart'), false);
  assert.equal(e.eats('click'), false);
});

test('a second touchstart alone also ends it', () => {
  const e = new TapEater();
  e.start(7);
  assert.equal(e.eats('touchstart'), true);
  assert.equal(e.eats('touchstart'), false);
  assert.equal(e.eats('touchmove'), false);
});

test('a touch with no click (scroll, cancel) leaves nothing armed', () => {
  for (const cancel of ['pointercancel', 'touchcancel']) {
    const e = new TapEater();
    e.start(7);
    assert.equal(e.eats('touchstart'), true);
    assert.equal(e.eats(cancel), true, cancel);
    assert.equal(e.eats('touchstart'), false, cancel);
    assert.equal(e.eats('click'), false, cancel);
  }
});

// The sequence Chrome's touch emulation (CDP Input.dispatchTouchEvent, 720×800) gives
// verify-phone-width.js: the dismissing touch's touchend is prevented, so it makes no
// mouse events and no click — nothing of its own ends the swallow. The next touch (a new
// pointerId) must pass whole, click included, and so must every touch after it.
test('a dismissing touch with no click: every later touch passes whole', () => {
  const e = new TapEater();
  e.pointerdown(2);
  e.start(2);
  for (const t of ['touchstart', 'pointerup', 'touchend']) assert.equal(e.eats(t), true, t);
  for (const id of [3, 4]) {
    e.pointerdown(id);
    for (const t of ['touchstart', 'pointerup', 'touchend', 'mousedown', 'mouseup', 'click']) {
      assert.equal(e.eats(t), false, `${id} ${t}`);
    }
  }
});
