// rename-lift.js: the row being renamed in the windows sidebar is scrolled above the
// keyboard's top before the keyboard comes up (tmuxtogo-ios item 152).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyboardTop, renameLift, RENAME_LIFT_MARGIN } from '../resources/js/rename-lift.js';

test('keyboardTop: nothing to keep clear of is null', () => {
  assert.equal(keyboardTop({ viewportHeight: 678 }), null);
  assert.equal(keyboardTop({ viewportHeight: 678, profile: { insets: { bottom: 0 }, fieldKeyboard: 0 } }), null);
  assert.equal(keyboardTop({ viewportHeight: 678, visualBottom: 678 }), null);
});

test('keyboardTop: the expected field keyboard counts before the keyboard is up', () => {
  assert.equal(keyboardTop({ viewportHeight: 678, profile: { insets: { bottom: 20 }, fieldKeyboard: 300 } }), 378);
});

test('keyboardTop: the larger of the inset now and the expected one; a shrunk visual viewport lower still wins', () => {
  assert.equal(keyboardTop({ viewportHeight: 678, profile: { insets: { bottom: 320 }, fieldKeyboard: 300 } }), 358);
  assert.equal(keyboardTop({ viewportHeight: 678, profile: { insets: { bottom: 20 } }, visualBottom: 400 }), 400);
  assert.equal(keyboardTop({ viewportHeight: 678, profile: { fieldKeyboard: 200 }, visualBottom: 400 }), 400);
  assert.equal(keyboardTop({ viewportHeight: 678, visualBottom: 380 }), 380);
});

test('keyboardTop: broken values are ignored', () => {
  assert.equal(keyboardTop({ viewportHeight: 678, profile: { insets: { bottom: -5 }, fieldKeyboard: NaN } }), null);
  assert.equal(keyboardTop({ viewportHeight: 678, profile: { fieldKeyboard: '300' } }), null);
});

const box = { top: 48, scrollTop: 100, scrollHeight: 2000, clientHeight: 630 };

test('renameLift: a row above the keyboard does not move', () => {
  assert.deepEqual(renameLift({ row: { top: 200, bottom: 244 }, box, kbTop: 378 }), { scroll: 0, pad: 0 });
  assert.deepEqual(renameLift({ row: { top: 600, bottom: 644 }, box, kbTop: null }), { scroll: 0, pad: 0 });
});

test('renameLift: a low row scrolls so its bottom is the margin above the keyboard', () => {
  const r = renameLift({ row: { top: 600, bottom: 644 }, box, kbTop: 378 });
  assert.deepEqual(r, { scroll: 644 + RENAME_LIFT_MARGIN - 378, pad: 0 });
  assert.equal(644 - r.scroll, 378 - RENAME_LIFT_MARGIN);
});

test('renameLift: near the end of the list the room missing is added as padding', () => {
  const end = { top: 48, scrollTop: 1300, scrollHeight: 2000, clientHeight: 630 };   // 70 px left to scroll
  const r = renameLift({ row: { top: 600, bottom: 644 }, box: end, kbTop: 378 });
  assert.equal(r.scroll, 274);
  assert.equal(r.pad, 274 - 70);
});

test('renameLift: the row top never goes above the box top (a box too short for both)', () => {
  const r = renameLift({ row: { top: 120, bottom: 164 }, box: { ...box, top: 100 }, kbTop: 110 });
  assert.equal(r.scroll, 20);
});
