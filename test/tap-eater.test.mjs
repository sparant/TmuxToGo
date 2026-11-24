// The tap that dismisses the first-run help ends there (resources/js/tap-eater.js).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TapEater, EATEN_TYPES, AFTER_LIFT_MS } from '../resources/js/tap-eater.js';

test('nothing is eaten until a dismissing pointerdown starts it', () => {
  const e = new TapEater();
  for (const t of EATEN_TYPES) assert.equal(e.eats(t, 1000), false, t);
});

test('the whole touch and its click are eaten, then input flows again', () => {
  const e = new TapEater();
  e.start(1000);
  assert.equal(e.eats('touchstart', 1005), true);
  assert.equal(e.eats('pointerup', 1080), true);
  assert.equal(e.eats('touchend', 1081), true);
  for (const t of ['mousedown', 'mouseup', 'click']) assert.equal(e.eats(t, 1100), true, t);
  assert.equal(e.eats('touchstart', 1081 + AFTER_LIFT_MS + 1), false);
  assert.equal(e.eats('click', 1081 + AFTER_LIFT_MS + 1), false);
});

test('a long press is still the same touch', () => {
  const e = new TapEater();
  e.start(0);
  assert.equal(e.eats('touchmove', 5000), true);
  assert.equal(e.eats('touchend', 5100), true);
});

test('a lift that never reports stops eating after the cap', () => {
  const e = new TapEater();
  e.start(0);
  assert.equal(e.eats('touchstart', 20000), false);
});
