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

// ---- a tap that closed a panel does only that (worklist item 177) ---------------------------
import { tapAfterAside, panelsAside } from '../resources/js/tap-keyboard.js';

test('a tap that closed a panel is spent; any other goes on to the terminal', () => {
  assert.equal(tapAfterAside(true), 'spent');
  assert.equal(tapAfterAside(false), 'terminal');
  assert.equal(tapAfterAside(undefined), 'terminal');
});

test('panelsAside closes a sidebar over the terminal through dismissPanel, and says so', () => {
  const sb = (o) => ({ collapsed: false, pinned: false, region: false, dismissed: 0, dismissPanel() { this.dismissed++; }, ...o });
  const open = sb();
  assert.equal(panelsAside(open), true);
  assert.equal(open.dismissed, 1);
  // Never by writing `collapsed` itself: while the app writes the view that is its intent.
  assert.equal(open.collapsed, false);
  for (const o of [{ collapsed: true }, { pinned: true }, { region: true }]) {
    const s = sb(o);
    assert.equal(panelsAside(s), false, JSON.stringify(o));
    assert.equal(s.dismissed, 0);
  }
  assert.equal(panelsAside(null), false);
});

// Item 217 (user, 2026-11-27): a tap on the terminal without the focus only moves the focus.
import { tapMovesFocus } from '../resources/js/tap-keyboard.js';

test('a tap on the other terminal while both show moves the focus only', () => {
  assert.equal(tapMovesFocus({ focused: 'main', tapped: 'other' }), true);
  assert.equal(tapMovesFocus({ focused: 'other', tapped: 'main' }), true);
});

test('a tap on the focused terminal, or with one terminal on screen, goes on as before', () => {
  assert.equal(tapMovesFocus({ focused: 'main', tapped: 'main' }), false);
  assert.equal(tapMovesFocus({ focused: 'other', tapped: 'other' }), false);
  assert.equal(tapMovesFocus({ focused: null, tapped: 'main' }), false, 'one terminal drawn');
  assert.equal(tapMovesFocus({ focused: 'main', tapped: null }), false, 'not one of the two (a desktop split view)');
  assert.equal(tapMovesFocus({}), false);
  assert.equal(tapMovesFocus({ focused: 'x', tapped: 'other' }), false);
});
