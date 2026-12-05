import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickFocus, pickTarget, PICK_SOURCE } from '../resources/js/pick-focus.js';

test('a pointer pick moves the keys', () => assert.equal(pickFocus({ source: PICK_SOURCE.POINTER }), 'move'));
test('the default source is a pointer pick', () => assert.equal(pickFocus({}), 'move'));
test('Enter after browsing moves the keys like a click', () => assert.equal(pickFocus({ source: PICK_SOURCE.ENTER }), 'move'));
test('arrow browsing keeps the keys', () => assert.equal(pickFocus({ source: PICK_SOURCE.BROWSE }), 'stay'));
test('hosted: no pick moves focus', () => {
  for (const source of Object.values(PICK_SOURCE)) assert.equal(pickFocus({ source, hosted: true }), 'stay');
});
test('a service instance is picked into its frame, everything else into the terminal', () => {
  assert.equal(pickTarget('svcinst'), 'frame');
  assert.equal(pickTarget('window'), 'terminal');
  assert.equal(pickTarget('capture'), 'terminal');
});
