// Unit tests for wheel-arrows.js — how many arrows a wheel turn sends to a program
// that does not take the mouse. The count is xterm 5's (Viewport.getLinesScrolled):
// xterm 6 sends one arrow per wheel event, which the page replaces.
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WheelArrows, WHEEL_REPORTED, arrowRun } from '../resources/js/wheel-arrows.js';

const wheel = (deltaY, more = {}) => ({ deltaY, deltaMode: 0, ...more });

test('pixel deltas count rows of the given height', () => {
  const w = new WheelArrows();
  assert.equal(w.lines(wheel(50), 17), 2);       // 2.94 rows: 2 now…
  assert.equal(w.lines(wheel(50), 17), 3);       // …the 0.94 carries: 3.88 -> 3
  assert.equal(new WheelArrows().lines(wheel(-100), 20), -5);
});

test('a slow wheel adds up instead of being dropped', () => {
  const w = new WheelArrows();
  const got = [1, 2, 3, 4, 5].map(() => w.lines(wheel(5), 20));
  assert.deepEqual(got, [0, 0, 0, 1, 0]);
});

test('the fraction carries across a change of direction as xterm 5 did', () => {
  const w = new WheelArrows();
  assert.equal(w.lines(wheel(30), 20), 1);       // 1.5 -> 1, 0.5 left
  assert.equal(w.lines(wheel(-30), 20), -1);     // 0.5 - 1.5 = -1 -> -1
});

test('never returns -0', () => {
  const w = new WheelArrows();
  assert.ok(Object.is(w.lines(wheel(-5), 20), 0));
});

test('no row height, no vertical delta or shift: nothing', () => {
  const w = new WheelArrows();
  assert.equal(w.lines(wheel(50), 0), 0);
  assert.equal(w.lines(wheel(0), 20), 0);
  assert.equal(w.lines(wheel(50, { shiftKey: true }), 20), 0);
  assert.equal(w.lines(null, 20), 0);
});

test('alt is the fast modifier; sensitivity scales', () => {
  const w = new WheelArrows();
  assert.equal(w.lines(wheel(20, { altKey: true }), 20), 5);
  assert.equal(w.lines(wheel(20), 20, { scrollSensitivity: 3 }), 3);
  assert.equal(w.lines(wheel(20, { altKey: true }), 20, { fastScrollSensitivity: 2 }), 2);
});

test('line and page deltas', () => {
  const w = new WheelArrows();
  assert.equal(w.lines({ deltaY: 3, deltaMode: 1 }, 20), 3);
  assert.equal(w.lines({ deltaY: -1.5, deltaMode: 1 }, 20), -2);
  assert.equal(w.lines({ deltaY: 1, deltaMode: 2 }, 20, { rows: 30 }), 30);
});

test('arrowRun: CSI or SS3, one per row', () => {
  assert.equal(arrowRun(0), '');
  assert.equal(arrowRun(-3), '\x1b[A\x1b[A\x1b[A');
  assert.equal(arrowRun(2), '\x1b[B\x1b[B');
  assert.equal(arrowRun(-1, true), '\x1bOA');
  assert.equal(arrowRun(1, true), '\x1bOB');
});

test('the wheel is reported in vt200, drag and any; x10 and none make arrows', () => {
  for (const m of ['vt200', 'drag', 'any']) assert.ok(WHEEL_REPORTED.has(m));
  for (const m of ['x10', 'none', undefined]) assert.ok(!WHEEL_REPORTED.has(m));
});
