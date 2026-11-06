import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownsKeyboard } from '../resources/js/keyboard-owner.js';

const a = { name: 'a' };
const b = { name: 'b' };

test('a reconnecting view that is not the highlighted one leaves the keyboard alone', () => {
  assert.equal(ownsKeyboard({ self: b, focused: a }), false);
});

test('the highlighted view takes the keyboard back when its socket opens', () => {
  assert.equal(ownsKeyboard({ self: a, focused: a }), true);
});

test('a reader shown over the view keeps the keyboard', () => {
  assert.equal(ownsKeyboard({ self: a, focused: a, covered: true }), false);
});

test('a focused reader in a pane of its own keeps the keyboard', () => {
  const reader = { name: 'reader' };
  assert.equal(ownsKeyboard({ self: a, focused: reader }), false);
});

test('before anything is focused (first boot) a view may take it', () => {
  assert.equal(ownsKeyboard({ self: a, focused: null }), true);
});
