// Unit tests for tile-scrub.js — the DOM-free rules of scrubbing the preview tiles
// with a finger: which tile is under a point, when a touch is a tap / a scrub / a
// scroll, and what lifting the finger does. Run with `node --test test/`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TileScrub, SCRUB_SLOP_PX, SCRUB_HOLD_MS, LIFT_SELECTS,
  tileAtPoint, panAxis, tileTouchAction, liftAction,
} from '../resources/js/tile-scrub.js';

// A 2×2 grid of 100×60 tiles with an 8 px gap, as the panel region lays them out.
const rect = (id, x, y, w = 100, h = 60) => ({ id, left: x, top: y, right: x + w, bottom: y + h });
const GRID = [rect('@1', 0, 0), rect('@2', 108, 0), rect('@3', 0, 68), rect('@4', 108, 68)];

test('tileAtPoint: the tile containing the point', () => {
  assert.equal(tileAtPoint(GRID, 50, 30), '@1');
  assert.equal(tileAtPoint(GRID, 150, 30), '@2');
  assert.equal(tileAtPoint(GRID, 50, 100), '@3');
  assert.equal(tileAtPoint(GRID, 207, 127), '@4');
});

test('tileAtPoint: the gap between tiles and outside them is no tile', () => {
  assert.equal(tileAtPoint(GRID, 104, 30), '');   // column gap
  assert.equal(tileAtPoint(GRID, 50, 64), '');    // row gap
  assert.equal(tileAtPoint(GRID, 500, 500), '');
  assert.equal(tileAtPoint(GRID, -1, 10), '');
  assert.equal(tileAtPoint([], 1, 1), '');
  assert.equal(tileAtPoint(null, 1, 1), '');
});

test('tileAtPoint: a shared edge belongs to exactly one tile (left/top inclusive)', () => {
  const touching = [rect('a', 0, 0), rect('b', 100, 0)];
  assert.equal(tileAtPoint(touching, 100, 10), 'b');
  assert.equal(tileAtPoint(touching, 99.9, 10), 'a');
  assert.equal(tileAtPoint(touching, 0, 0), 'a');
  assert.equal(tileAtPoint(touching, 200, 10), '');
});

test('tileAtPoint: entries without an id are skipped', () => {
  assert.equal(tileAtPoint([{ left: 0, top: 0, right: 10, bottom: 10 }, rect('x', 0, 0, 10, 10)], 5, 5), 'x');
});

test('panAxis / tileTouchAction: none while the tiles fit, the scroll axis when not', () => {
  assert.equal(panAxis({ scrollWidth: 300, clientWidth: 300, scrollHeight: 200, clientHeight: 200 }), '');
  assert.equal(panAxis({ scrollWidth: 301, clientWidth: 300, scrollHeight: 200, clientHeight: 200 }), '', 'a rounding pixel is not overflow');
  assert.equal(panAxis({ scrollWidth: 300, clientWidth: 300, scrollHeight: 400, clientHeight: 200 }), 'y');
  assert.equal(panAxis({ scrollWidth: 900, clientWidth: 300, scrollHeight: 200, clientHeight: 200 }), 'x');
  assert.equal(panAxis(), '');
  assert.equal(tileTouchAction(''), 'none');
  assert.equal(tileTouchAction('x'), 'pan-x');
  assert.equal(tileTouchAction('y'), 'pan-y');
});

test('liftAction: not a scrub is a tap on the tile under the finger', () => {
  assert.deepEqual(liftAction({ scrubbing: false, overId: '@1' }), { kind: 'tap', id: '@1' });
  assert.deepEqual(liftAction({ scrubbing: false, overId: '' }), { kind: 'tap', id: '' });
  assert.deepEqual(liftAction({ scrubbing: false }), { kind: 'tap', id: '' });
});

test('liftAction: the default rule — a scrub only previews, every lift restores', () => {
  assert.equal(LIFT_SELECTS, false);
  assert.deepEqual(liftAction({ scrubbing: true, overId: '@3' }), { kind: 'restore' });
  assert.deepEqual(liftAction({ scrubbing: true, overId: '' }), { kind: 'restore' });
  assert.deepEqual(liftAction({ scrubbing: false, overId: '@3' }), { kind: 'tap', id: '@3' });
});

test('liftAction: flipped to "lift selects", lifting over a tile selects it, elsewhere restores', () => {
  assert.deepEqual(liftAction({ scrubbing: true, overId: '@3', liftSelects: true }), { kind: 'select', id: '@3' });
  assert.deepEqual(liftAction({ scrubbing: true, overId: '', liftSelects: true }), { kind: 'restore' });
  assert.deepEqual(liftAction({ scrubbing: false, overId: '@3', liftSelects: true }), { kind: 'tap', id: '@3' });
});

test('TileScrub: a quick still touch stays a press (a tap)', () => {
  const g = new TileScrub();
  g.down(50, 30, 1000);
  assert.equal(g.state, 'pressed');
  assert.equal(g.move(53, 34), false);           // 5 px: within the slop
  assert.equal(g.hold(1000 + SCRUB_HOLD_MS - 1), false);
  assert.equal(g.scrubbing, false);
  assert.equal(g.moved, false);
});

test('TileScrub: moving past the slop starts the scrub, once', () => {
  const g = new TileScrub();
  g.down(50, 30, 0);
  assert.equal(g.move(50 + SCRUB_SLOP_PX, 30), false, 'exactly the slop is still a tap');
  assert.equal(g.move(50 + SCRUB_SLOP_PX + 1, 30), true);
  assert.equal(g.scrubbing, true);
  assert.equal(g.moved, true);
  assert.equal(g.move(150, 30), false, 'already scrubbing: no second start');
  assert.equal(g.scrubbing, true);
});

test('TileScrub: holding still for the hold time starts the scrub', () => {
  const g = new TileScrub();
  g.down(50, 30, 1000);
  assert.equal(g.hold(1000 + SCRUB_HOLD_MS), true);
  assert.equal(g.scrubbing, true);
  assert.equal(g.moved, false, 'a hold has not moved (so a drag may still take it)');
  assert.equal(g.hold(5000), false, 'only once');
});

test('TileScrub: on scrollable tiles, a move along the scroll axis is a scroll', () => {
  const g = new TileScrub({ axis: 'y' });
  g.down(50, 30, 0);
  assert.equal(g.move(52, 60), false);
  assert.equal(g.state, 'panning');
  assert.equal(g.hold(SCRUB_HOLD_MS * 3), false, 'a scroll never turns into a scrub');
  assert.equal(g.move(150, 60), false);
  assert.equal(g.scrubbing, false);
});

test('TileScrub: on scrollable tiles, a move across the scroll axis scrubs at once', () => {
  const gy = new TileScrub({ axis: 'y' });
  gy.down(50, 30, 0);
  assert.equal(gy.move(80, 35), true);
  assert.equal(gy.scrubbing, true);
  // …and then keeps the finger whichever way it goes.
  gy.move(80, 300);
  assert.equal(gy.scrubbing, true);
  const gx = new TileScrub({ axis: 'x' });
  gx.down(50, 30, 0);
  assert.equal(gx.move(52, 60), true);
  const gx2 = new TileScrub({ axis: 'x' });
  gx2.down(50, 30, 0);
  gx2.move(90, 32);
  assert.equal(gx2.state, 'panning');
});

test('TileScrub: on scrollable tiles, a hold first makes any later move a scrub', () => {
  const g = new TileScrub({ axis: 'y' });
  g.down(50, 30, 0);
  assert.equal(g.hold(SCRUB_HOLD_MS), true);
  g.move(50, 200);
  assert.equal(g.scrubbing, true);
});

test('TileScrub: end() stops it, and a new down() starts clean', () => {
  const g = new TileScrub();
  g.down(0, 0, 0);
  g.move(100, 0);
  g.end();
  assert.equal(g.state, 'idle');
  assert.equal(g.move(200, 0), false);
  assert.equal(g.hold(10000), false);
  g.down(0, 0, 0);
  assert.equal(g.state, 'pressed');
  assert.equal(g.moved, false);
});
