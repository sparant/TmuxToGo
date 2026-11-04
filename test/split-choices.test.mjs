// Unit tests for split-choices.js — what the ⌃⌥V split chooser offers and how its
// keys move. Run with `node --test test/`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitChoices, stepChoice } from '../resources/js/split-choices.js';

test('splitChoices: two ways to split one view, four once the screen is split', () => {
  assert.deepEqual(splitChoices(false).map((c) => [c.dir, c.span]), [['row', false], ['col', false]]);
  assert.deepEqual(splitChoices(true).map((c) => [c.dir, c.span]),
    [['row', false], ['col', false], ['row', true], ['col', true]]);
});

test('stepChoice: Tab and the arrows move, wrapping; ⇧Tab goes back', () => {
  assert.equal(stepChoice(0, 4, { key: 'Tab' }), 1);
  assert.equal(stepChoice(3, 4, { key: 'Tab' }), 0);
  assert.equal(stepChoice(0, 4, { key: 'Tab', shift: true }), 3);
  assert.equal(stepChoice(1, 4, { key: 'ArrowRight' }), 2);
  assert.equal(stepChoice(1, 4, { key: 'ArrowDown' }), 2);
  assert.equal(stepChoice(0, 4, { key: 'ArrowLeft' }), 3);
  assert.equal(stepChoice(2, 4, { key: 'ArrowUp' }), 1);
});

test('stepChoice: Home, End and a digit jump; anything else is not a move', () => {
  assert.equal(stepChoice(2, 4, { key: 'Home' }), 0);
  assert.equal(stepChoice(0, 4, { key: 'End' }), 3);
  assert.equal(stepChoice(0, 4, { key: '3' }), 2);
  assert.equal(stepChoice(0, 2, { key: '3' }), null, 'no third choice');
  assert.equal(stepChoice(0, 4, { key: 'x' }), null);
  assert.equal(stepChoice(0, 0, { key: 'Tab' }), null);
});
