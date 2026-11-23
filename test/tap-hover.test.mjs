// Tap to hover on the recents strip (resources/js/tap-hover.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isTap, stripTapAction, outsideAction, TAP_SLOP_PX, TAP_MAX_MS,
} from '../resources/js/tap-hover.js';
import { dismissAction } from '../resources/js/preview-dismiss.js';

test('isTap: one finger, still, short, the strip unmoved', () => {
  assert.equal(isTap({ dx: 0, dy: 0, ms: 80, scrolled: 0, fingers: 1 }), true);
  assert.equal(isTap({ dx: TAP_SLOP_PX, dy: TAP_SLOP_PX, ms: TAP_MAX_MS }), true);
  assert.equal(isTap(), true);
});

test('isTap: a pan is not a tap — the finger drifted, or the strip scrolled under it', () => {
  assert.equal(isTap({ dx: TAP_SLOP_PX + 1, ms: 120 }), false);
  assert.equal(isTap({ dy: -(TAP_SLOP_PX + 1), ms: 120 }), false);
  assert.equal(isTap({ dx: 2, ms: 120, scrolled: 40 }), false);
  assert.equal(isTap({ dx: 2, ms: 120, scrolled: -1 }), false);
  assert.equal(isTap({ ms: 120, scrolled: 0.4 }), true);   // a sub-pixel settle is not a pan
});

test('isTap: a hold or a second finger is not a tap', () => {
  assert.equal(isTap({ ms: TAP_MAX_MS + 1 }), false);
  assert.equal(isTap({ ms: 80, fingers: 2 }), false);
  assert.equal(isTap({ ms: 80, fingers: 0 }), false);
});

test('stripTapAction: the first tap on a tab previews it (never a switch)', () => {
  assert.equal(stripTapAction({ current: '', tab: 'dev @1' }), 'hover');
});

test('stripTapAction: a second tap on the previewed tab commits', () => {
  assert.equal(stripTapAction({ current: 'dev @1', tab: 'dev @1' }), 'commit');
});

test('stripTapAction: a tap on another tab moves the preview', () => {
  assert.equal(stripTapAction({ current: 'dev @1', tab: 'dev @2' }), 'hover');
  // the same window through another session is another tab
  assert.equal(stripTapAction({ current: 'dev @1', tab: 'ops @1' }), 'hover');
});

test('stripTapAction: a tap between the tabs cancels a held preview (and is spent), else passes', () => {
  assert.equal(stripTapAction({ current: 'dev @1', tab: '' }), 'cancel');
  assert.equal(stripTapAction({ current: '', tab: '' }), 'pass');
});

test('stripTapAction: the strip\'s "⋯" keeps working — it ends a held preview and still opens', () => {
  assert.equal(stripTapAction({ current: 'dev @1', more: true }), 'cancel-pass');
  assert.equal(stripTapAction({ current: '', more: true }), 'pass');
  assert.equal(stripTapAction({ current: 'dev @1', tab: 'dev @1', more: true }), 'cancel-pass');
});

test('stripTapAction: no argument is a pass', () => {
  assert.equal(stripTapAction(), 'pass');
});

test('outsideAction: nothing held — every press passes', () => {
  for (const pointerType of ['touch', 'mouse', 'pen', '']) {
    assert.equal(outsideAction({ current: '', pointerType }), 'pass', pointerType);
  }
  assert.equal(outsideAction(), 'pass');
});

test('outsideAction: a finger off the tabs cancels and is spent', () => {
  assert.equal(outsideAction({ current: 'dev @1', pointerType: 'touch', isPrimary: true }), 'cancel');
});

test('outsideAction: a mouse, a second finger, or the "⋯" cancels but goes through', () => {
  assert.equal(outsideAction({ current: 'dev @1', pointerType: 'mouse' }), 'cancel-pass');
  assert.equal(outsideAction({ current: 'dev @1', pointerType: 'pen' }), 'cancel-pass');
  assert.equal(outsideAction({ current: 'dev @1', pointerType: 'touch', isPrimary: false }), 'cancel-pass');
  assert.equal(outsideAction({ current: 'dev @1', pointerType: 'touch', more: true }), 'cancel-pass');
});

test('the walk the report asked for: tap → preview, tap other → move, tap same → commit, tap off → cancel', () => {
  let current = '';
  const tap = (tab) => {
    const act = stripTapAction({ current, tab });
    if (act === 'hover') current = tab;
    else if (act === 'commit' || act === 'cancel' || act === 'cancel-pass') current = '';
    return act;
  };
  assert.equal(tap('dev @1'), 'hover');
  assert.equal(current, 'dev @1');
  assert.equal(tap('dev @2'), 'hover');
  assert.equal(current, 'dev @2');
  assert.equal(tap('dev @2'), 'commit');
  assert.equal(current, '');
  assert.equal(tap('dev @3'), 'hover');
  assert.equal(tap(''), 'cancel');
  assert.equal(current, '');
});

test('preview-dismiss leaves a tap-held recents preview to the strip', () => {
  assert.equal(dismissAction({ pointerType: 'touch', isPrimary: true, showing: true, thumb: false, owned: true }), 'pass');
  assert.equal(dismissAction({ pointerType: 'touch', isPrimary: true, showing: true, thumb: false, owned: false }), 'dismiss');
});

import { classifyPress, selectTapAction, HOLD_MS } from '../resources/js/tap-hover.js';

test('classifyPress: tap, hold and move', () => {
  assert.equal(classifyPress({ ms: 80 }), 'tap');
  assert.equal(classifyPress({ ms: HOLD_MS - 1 }), 'tap');
  assert.equal(classifyPress({ ms: HOLD_MS }), 'hold');
  assert.equal(classifyPress({ ms: 2000, dx: 3, dy: 3 }), 'hold');
  assert.equal(classifyPress({ ms: 80, dx: TAP_SLOP_PX + 1 }), 'move');
  assert.equal(classifyPress({ ms: 900, dy: -(TAP_SLOP_PX + 1) }), 'move');
  assert.equal(classifyPress({ ms: 80, scrolled: 12 }), 'move');
  assert.equal(classifyPress({ ms: 80, fingers: 2 }), 'move');
  assert.ok(HOLD_MS >= 400 && HOLD_MS <= 500);
});

test('selectTapAction: a tap on an item always selects; elsewhere ends a hold', () => {
  assert.equal(selectTapAction({ current: '', tab: 'a' }), 'commit');
  assert.equal(selectTapAction({ current: 'a', tab: 'a' }), 'commit');
  assert.equal(selectTapAction({ current: 'a', tab: 'b' }), 'commit');
  assert.equal(selectTapAction({ current: 'a' }), 'cancel');
  assert.equal(selectTapAction({}), 'pass');
  assert.equal(selectTapAction({ current: 'a', more: true }), 'cancel-pass');
  assert.equal(selectTapAction({ more: true }), 'pass');
});

import { selectsOnTap } from '../resources/js/tap-hover.js';
test('selectsOnTap: window rows, session tabs and Captures rows and clips select on tap', () => {
  for (const k of ['w\nmain\n@1', 's\nmain', 'm\nmk-3', 'm\ncap:2', 'b\n4']) assert.equal(selectsOnTap(k), true, k);
  for (const k of ['p\nnew', '', undefined]) assert.equal(selectsOnTap(k), false, String(k));
});
