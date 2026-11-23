// Tap raises the keyboard: the decision (resources/js/tap-keyboard.js). Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { programWantsMouse, tapRaisesKeyboard } from '../resources/js/tap-keyboard.js';

test('under tmux the pane flag decides, whatever xterm shows', () => {
  // tmux `mouse on` makes xterm track the mouse even for a shell: the pane flag is the answer.
  assert.equal(programWantsMouse({ activePaneMouse: false }, 'vt200'), false);
  assert.equal(programWantsMouse({ activePaneMouse: true }, 'none'), true);
});

test('with no tmux layout xterm decides', () => {
  assert.equal(programWantsMouse(null, 'none'), false);
  assert.equal(programWantsMouse(null, undefined), false);
  for (const m of ['x10', 'vt200', 'drag', 'any']) assert.equal(programWantsMouse(null, m), true, m);
  assert.equal(programWantsMouse({}, 'any'), true, 'a layout without the flag falls back to xterm');
});

test('a tap raises only when nothing took it and no mouse was asked for', () => {
  assert.equal(tapRaisesKeyboard({ tap: true, layout: { activePaneMouse: false } }), true);
  assert.equal(tapRaisesKeyboard({ tap: true, layout: { activePaneMouse: true } }), false);
  assert.equal(tapRaisesKeyboard({ tap: true, taken: true, layout: { activePaneMouse: false } }), false, 'selection or copy mode took it');
  assert.equal(tapRaisesKeyboard({ tap: false, layout: { activePaneMouse: false } }), false, 'a drag or hold is not a tap');
  assert.equal(tapRaisesKeyboard({}), false);
});
