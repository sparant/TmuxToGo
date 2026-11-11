// Unit tests for keeping the typing line above the phone keyboard. node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyboardUp, revealDelta, KEYBOARD_MIN_PX } from '../resources/js/keyboard-follow.js';

test('a keyboard is a big drop in the visible height; toolbars are not', () => {
  assert.equal(keyboardUp(844, 500), true);
  assert.equal(keyboardUp(844, 844 - 60), false);      // Safari's bars collapsing
  assert.equal(keyboardUp(844, 844 - KEYBOARD_MIN_PX), true);
});

test('a hidden bottom is scrolled up to just above the keyboard', () => {
  assert.equal(revealDelta({ bottom: 640, visibleTop: 0, visibleBottom: 400, margin: 6 }), 246);
});

test('already visible: nothing moves (a pan to look elsewhere is kept)', () => {
  assert.equal(revealDelta({ bottom: 300, visibleTop: 0, visibleBottom: 400, margin: 6 }), 0);
  assert.equal(revealDelta({ bottom: 394, visibleTop: 0, visibleBottom: 400, margin: 6 }), 0);
});

test('above the visible band: scroll back up to it', () => {
  assert.equal(revealDelta({ bottom: 50, visibleTop: 100, visibleBottom: 500, margin: 6 }), -56);
});
