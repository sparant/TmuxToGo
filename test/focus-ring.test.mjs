import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ringStates, viewHolding, isControlFocus, applyRing, RING_CLASSES, isTextField, panelHolding, panelRings } from '../resources/js/focus-ring.js';

const v = (o = {}) => ({ keys: false, previewing: false, focused: false, ...o });

test('single view: focus inside the terminal is the solid ring', () => {
  assert.deepEqual(ringStates({ views: [v({ keys: true, focused: true })] }), ['solid']);
});
test('single view: focus in the sidebar is no ring', () => {
  assert.deepEqual(ringStates({ views: [v({ focused: true })], controlFocus: true }), ['none']);
});
test('single view: focus in a control that is previewing it is the dashed ring', () => {
  assert.deepEqual(ringStates({ views: [v({ focused: true, previewing: true })], controlFocus: true }), ['dashed']);
});
test('a preview with no focused control (mouse only) is not the dashed ring', () => {
  assert.deepEqual(ringStates({ views: [v({ focused: true, previewing: true })], controlFocus: false }), ['none']);
});
test('split: only the view holding the focus is solid; the focused one is not dimmed then', () => {
  assert.deepEqual(ringStates({ split: true, views: [v({ focused: true }), v({ keys: true })] }), ['none', 'solid']);
});
test('split: keys elsewhere dims the focused view and no view is solid', () => {
  const r = ringStates({ split: true, controlFocus: true, views: [v({ focused: true }), v()] });
  assert.deepEqual(r, ['dim', 'none']);
});
test('split: a focused control previewing the other view dashes it, the focused one stays dim', () => {
  const r = ringStates({ split: true, controlFocus: true, views: [v({ focused: true }), v({ previewing: true })] });
  assert.deepEqual(r, ['dim', 'dashed']);
});
test('viewHolding finds the region holding the element', () => {
  const a = { n: 'a' }, b = { n: 'b' };
  const contains = (r, e) => e.in === r.n;
  assert.equal(viewHolding({ in: 'b' }, [a, b], contains), 1);
  assert.equal(viewHolding({ in: 'x' }, [a, b], contains), -1);
  assert.equal(viewHolding(null, [a, b], contains), -1);
});
test('isControlFocus: body and nothing are not controls', () => {
  const body = { tagName: 'BODY' };
  assert.equal(isControlFocus(body, body), false);
  assert.equal(isControlFocus(null, body), false);
  assert.equal(isControlFocus({ tagName: 'INPUT' }, body), true);
});
test('applyRing sets exactly one ring class', () => {
  const set = new Set();
  const cl = { toggle: (c, on) => (on ? set.add(c) : set.delete(c)) };
  applyRing(cl, 'solid'); assert.deepEqual([...set], [RING_CLASSES.solid]);
  applyRing(cl, 'dashed'); assert.deepEqual([...set], [RING_CLASSES.dashed]);
  applyRing(cl, 'none'); assert.deepEqual([...set], []);
});

test('a keyboard panel holding the keys is the one solid place; a text field in it is none', () => {
  const panels = ['A', 'B'];
  const contains = (p, e) => e.panel === p;
  assert.equal(panelHolding({ tagName: 'DIV', panel: 'B' }, panels, contains), 1);
  assert.deepEqual(panelRings({ panels, holding: 1 }), ['none', 'solid']);
  assert.equal(panelHolding({ tagName: 'INPUT', type: 'text', panel: 'A' }, panels, contains), -1);
  assert.equal(panelHolding({ tagName: 'BUTTON', panel: 'A' }, panels, contains), 0);
  assert.equal(panelHolding(null, panels, contains), -1);
  assert.deepEqual(panelRings({ panels, holding: -1 }), ['none', 'none']);
});
test('isTextField: text inputs and textareas yes, buttons and checkboxes no', () => {
  assert.equal(isTextField({ tagName: 'INPUT', type: 'search' }), true);
  assert.equal(isTextField({ tagName: 'TEXTAREA' }), true);
  assert.equal(isTextField({ tagName: 'INPUT', type: 'checkbox' }), false);
  assert.equal(isTextField({ tagName: 'DIV' }), false);
});
