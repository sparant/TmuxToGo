// An armed recents tab in a narrow cell (item 304): wide enough for its grip, body and ×,
// and shifted so it stays inside the strip. On the screen: verify-recents-close.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ARMED_TAB_MIN, armedShift } from '../resources/js/recents-strip.js';

test('the armed width holds a 30 px grip, a 44 px body and a 30 px ×', () => {
  assert.ok(ARMED_TAB_MIN >= 30 + 44 + 30);
});

test('an armed tab that fits to the right of its cell\'s start stays there', () => {
  assert.equal(armedShift({ left: 45, width: 112, viewLeft: 41, viewRight: 190 }), 0);
});

test('one that would run past the strip\'s end moves left by what runs over', () => {
  assert.equal(armedShift({ left: 117, width: 112, viewLeft: 41, viewRight: 190 }), -39);
});

test('never past the strip\'s start', () => {
  assert.equal(armedShift({ left: 45, width: 112, viewLeft: 41, viewRight: 120 }), -4);
});
