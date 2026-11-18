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

test('bindGrip: a finger\'s touchstart is cancelled and stopped at the grip; a refused drag starts nothing', async () => {
  const { bindGrip } = await import('../resources/js/touch-drag.js');
  const handlers = {};
  const grip = { addEventListener: (t, f) => { handlers[t] = f; }, removeEventListener: (t) => { delete handlers[t]; } };
  let started = 0;
  const off = bindGrip(grip, {}, { allow: () => false, start: () => { started++; } });
  const ev = { touches: [{}], changedTouches: [{ clientX: 1, clientY: 2, identifier: 7 }], cancelable: true,
    prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
  handlers.touchstart(ev);
  assert.equal(ev.prevented, true, 'no scroll, no callout, no system drag');
  assert.equal(ev.stopped, true, 'nothing under the grip takes the press');
  assert.equal(started, 0, 'allow() refused');
  // A touch's (or mouse's) pointerdown is left to the touchstart (or HTML drag).
  const pe = { pointerType: 'touch', prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
  handlers.pointerdown(pe);
  assert.equal(pe.stopped, true);
  assert.equal(pe.prevented, false);
  off();
  assert.equal(handlers.touchstart, undefined);
});
