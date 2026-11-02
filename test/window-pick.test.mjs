// Unit tests for window-pick.js — what hovering and picking a window does when
// another pane may already show it. Run with:
//
//     node --test test/
//
// The rule they pin: a window another pane shows is NOT drawn over the focused
// pane (which stays solid); that pane throbs, and a pick moves the focus there
// without moving anything. Only a tab dropped on a pane trades.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hoverPlan, pickPlan } from '../resources/js/window-pick.js';

test('a window no pane shows previews in the focused pane', () => {
  assert.deepEqual(hoverPlan({}), { draw: true, throb: false });
});

test('a window another pane shows is not drawn over the focused pane; that pane throbs', () => {
  assert.deepEqual(hoverPlan({ holder: true }), { draw: false, throb: true });
});

test('a window the focused pane already shows draws nothing', () => {
  assert.deepEqual(hoverPlan({ shownHere: true }), { draw: false, throb: false });
});

test('a tab dragged onto a pane previews there, even when another pane shows it', () => {
  assert.deepEqual(hoverPlan({ holder: true, named: true }), { draw: true, throb: true });
});

test('picking a window no pane shows puts it in the pane', () => {
  assert.equal(pickPlan({}), 'place');
  assert.equal(pickPlan({ named: true }), 'place');
});

test('picking a window another pane shows moves the focus there: nothing moves', () => {
  assert.equal(pickPlan({ holder: true }), 'focus');
});

test('dropping a window another pane shows on a pane trades the two', () => {
  assert.equal(pickPlan({ holder: true, named: true }), 'trade');
});
