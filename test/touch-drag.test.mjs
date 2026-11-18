// Touch drag helpers (resources/js/touch-drag.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { edgeSpeed, makeTransfer, EDGE_ZONE, EDGE_MAX } from '../resources/js/touch-drag.js';

test('edgeSpeed: nothing in the middle, toward the start near the start, toward the end near the end', () => {
  assert.equal(edgeSpeed(300, 0, 600), 0);
  assert.ok(edgeSpeed(5, 0, 600) < 0);
  assert.ok(edgeSpeed(595, 0, 600) > 0);
});

test('edgeSpeed: ramps to the maximum at (and past) the edge', () => {
  assert.equal(edgeSpeed(0, 0, 600), -EDGE_MAX);
  assert.equal(edgeSpeed(-30, 0, 600), -EDGE_MAX);
  assert.equal(edgeSpeed(600, 0, 600), EDGE_MAX);
  assert.ok(Math.abs(edgeSpeed(EDGE_ZONE / 2, 0, 600)) < EDGE_MAX);
});

test('edgeSpeed: a small box keeps a middle third still; an empty box never scrolls', () => {
  assert.equal(edgeSpeed(50, 0, 100), 0);
  assert.equal(edgeSpeed(5, 10, 10), 0);
});

test('makeTransfer: the parts the app\'s drag handlers use', () => {
  const dt = makeTransfer();
  dt.setData('application/x-webtmux-recent', 'dev\n@1');
  dt.setData('text/plain', '@1');
  assert.deepEqual(dt.types, ['application/x-webtmux-recent', 'text/plain']);
  assert.ok(Array.prototype.includes.call(dt.types, 'application/x-webtmux-recent'));
  assert.equal(dt.getData('text/plain'), '@1');
  assert.equal(dt.getData('nope'), '');
  dt.effectAllowed = 'all'; dt.dropEffect = 'link';
  assert.equal(dt.dropEffect, 'link');
  dt.clearData('text/plain');
  assert.deepEqual(dt.types, ['application/x-webtmux-recent']);
});

test('bindGrip: a finger\'s touchstart is cancelled and stopped; a lift without moving is a tap; a move past the slop starts the drag (unless refused)', async () => {
  const { bindGrip, GRIP_SLOP } = await import('../resources/js/touch-drag.js');
  const win = {};
  globalThis.window = { addEventListener: (t, f) => { (win[t] ||= new Set()).add(f); }, removeEventListener: (t, f) => { win[t]?.delete(f); } };
  const handlers = {};
  const grip = { addEventListener: (t, f) => { (handlers[t] ||= new Set()).add(f); }, removeEventListener: (t, f) => { handlers[t]?.delete(f); } };
  const fire = (set, ev) => { for (const f of [...(set || [])]) f(ev); };
  const ev = (type, x, y, extra = {}) => ({ type, touches: type === 'touchend' ? [] : [{ identifier: 7 }], changedTouches: [{ clientX: x, clientY: y, identifier: 7 }],
    cancelable: true, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, ...extra });
  let taps = 0, starts = 0, allowed = 0;
  const off = bindGrip(grip, {}, { allow: () => { allowed++; return false; }, start: () => { starts++; }, tap: () => { taps++; } });
  // A tap.
  const s1 = ev('touchstart', 10, 10);
  fire(handlers.touchstart, s1);
  assert.equal(s1.prevented, true, 'no scroll, no callout, no system drag');
  assert.equal(s1.stopped, true, 'nothing under the grip takes the press');
  fire(win.touchmove, ev('touchmove', 10 + GRIP_SLOP, 10));
  fire(win.touchend, ev('touchend', 10 + GRIP_SLOP, 10));
  assert.equal(taps, 1, 'a lift within the slop is a tap on the item');
  assert.equal(allowed, 0, 'and no drag was asked for');
  // A drag, refused.
  fire(handlers.touchstart, ev('touchstart', 10, 10));
  fire(win.touchmove, ev('touchmove', 10, 10 + GRIP_SLOP + 4));
  assert.equal(allowed, 1, 'moving past the slop asks to drag');
  assert.equal(starts, 0, 'allow() refused');
  fire(win.touchend, ev('touchend', 10, 30));
  assert.equal(taps, 1, 'a drag is not a tap');
  // A touch's (or mouse's) pointerdown is left to the touchstart (or HTML drag).
  const pe = { pointerType: 'touch', prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
  fire(handlers.pointerdown, pe);
  assert.equal(pe.stopped, true);
  assert.equal(pe.prevented, false);
  off();
  assert.equal(handlers.touchstart.size, 0);
});
