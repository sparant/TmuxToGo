// Unit tests for the two-finger swipe recognizer (two-finger-swipe.js). Run with:
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LOCK_PX, COMMIT_PX, FLICK_SPEED, TwoFingerSwipe, stepsFor, feedTarget, feedStart, overshoot, BOUNCE_MAX_PX,
} from '../resources/js/two-finger-swipe.js';

const SIZE = { w: 300, h: 600 };           // a step is 200 px down, 100 px across
const two = (x, y) => [{ x: x - 20, y }, { x: x + 20, y }];
const run = (g, path, size = SIZE) => {
  let r = null;
  for (const [x, y, t] of path) r = g.move(two(x, y), t, size);
  return r;
};

test('the numbers are the documented ones', () => {
  assert.equal(LOCK_PX, 12);
  assert.equal(COMMIT_PX, 60);
});

test('one finger is never a swipe', () => {
  const g = new TwoFingerSwipe();
  g.start([{ x: 10, y: 10 }], 0);
  assert.equal(g.active, false);
  assert.equal(g.move([{ x: 10, y: 200 }], 50, SIZE), null);
  assert.equal(g.end(SIZE), null);
});

test('a second finger landing later does not make it a swipe', () => {
  const g = new TwoFingerSwipe();
  g.start([{ x: 10, y: 10 }], 0);          // one finger at the start
  assert.equal(g.move(two(10, 100), 50, SIZE), null);
  assert.equal(g.end(SIZE), null);
});

test('pending until LOCK_PX of travel, then the axis locks 2:1', () => {
  const g = new TwoFingerSwipe();
  g.start(two(100, 300), 0);
  assert.deepEqual(g.move(two(100, 305), 10, SIZE), { kind: 'pending' });
  const r = g.move(two(102, 286), 20, SIZE);
  assert.equal(r.kind, 'swipe');
  assert.equal(r.axis, 'v');
  assert.equal(r.dir, 'up');
});

test('horizontal lock and direction', () => {
  const g = new TwoFingerSwipe();
  g.start(two(100, 300), 0);
  const r = g.move(two(130, 304), 20, SIZE);
  assert.equal(r.axis, 'h');
  assert.equal(r.dir, 'right');
});

test('a diagonal is not a swipe, and stays dead after it straightens out', () => {
  const g = new TwoFingerSwipe();
  g.start(two(100, 300), 0);
  assert.equal(g.move(two(120, 320), 20, SIZE), null);
  assert.equal(g.move(two(120, 500), 40, SIZE), null);
  assert.equal(g.end(SIZE), null);
});

test('a finger lifted or added mid-gesture ends it', () => {
  const g = new TwoFingerSwipe();
  g.start(two(100, 300), 0);
  g.move(two(100, 250), 30, SIZE);
  assert.equal(g.move([{ x: 100, y: 250 }], 40, SIZE), null);
  assert.equal(g.active, false);
  assert.equal(g.end(SIZE), null);
});

test('steps: nothing under 60 px, then one, then one per third of the size', () => {
  assert.equal(stepsFor(59, 600), 0);
  assert.equal(stepsFor(60, 600), 1);
  assert.equal(stepsFor(-199, 600), -1);
  assert.equal(stepsFor(-200, 600), -1);
  assert.equal(stepsFor(401, 600), 2);
  assert.equal(stepsFor(600, 600), 3);
  assert.equal(stepsFor(-600, 600), -3);
});

test('a slow drag commits at 60 px and steps again each third', () => {
  const g = new TwoFingerSwipe();
  g.start(two(100, 100), 0);
  const slow = (y, t) => g.move(two(100, y), t, SIZE);
  assert.equal(slow(130, 1000).steps, 0);
  assert.equal(slow(165, 2000).steps, 1);
  assert.equal(slow(330, 3000).steps, 1);
  assert.equal(slow(520, 4000).steps, 2);
  const e = g.end(SIZE);
  assert.equal(e.kind, 'end');
  assert.equal(e.steps, 2);
  assert.equal(e.dir, 'down');
});

test('a flick under 60 px still acts, judged by the events\' own timestamps', () => {
  const g = new TwoFingerSwipe();
  g.start(two(100, 300), 0);
  g.move(two(100, 285), 10, SIZE);
  g.move(two(100, 262), 20, SIZE);       // 38 px in 20 ms
  const e = g.end(SIZE);
  assert.equal(e.steps, -1);
  assert.ok(e.flick);
  // the same travel, slowly: nothing
  const s = new TwoFingerSwipe();
  s.start(two(100, 300), 0);
  s.move(two(100, 285), 500, SIZE);
  s.move(two(100, 262), 1000, SIZE);
  assert.equal(s.end(SIZE).steps, 0);
  assert.ok(FLICK_SPEED > 0);
});

test('coming back under the threshold before the lift cancels', () => {
  const g = new TwoFingerSwipe();
  g.start(two(100, 100), 0);
  g.move(two(100, 200), 500, SIZE);
  g.move(two(100, 120), 1500, SIZE);
  assert.equal(g.end(SIZE).steps, 0);
});

test('feedTarget clamps at the ends and reports the overshoot', () => {
  assert.deepEqual(feedTarget(4, 1, 1), { index: 2, bounced: 0 });
  assert.deepEqual(feedTarget(4, 1, 5), { index: 3, bounced: 3 });
  assert.deepEqual(feedTarget(4, 1, -3), { index: 0, bounced: -2 });
  assert.deepEqual(feedTarget(1, 0, 1), { index: 0, bounced: 1 });
  assert.deepEqual(feedTarget(0, 0, 1), { index: -1, bounced: 0 });
});

test('feedStart finds the active window in session order', () => {
  const w = [{ id: '@3' }, { id: '@1' }, { id: '@7' }];
  assert.deepEqual(feedStart(w, '@1'), { ids: ['@3', '@1', '@7'], from: 1 });
  assert.equal(feedStart(w, '@9').from, -1);
  assert.deepEqual(feedStart(null, '@1'), { ids: [], from: -1 });
});

test('the overshoot is damped and capped', () => {
  assert.equal(overshoot(0), 0);
  assert.ok(overshoot(30) > 0 && overshoot(30) < overshoot(300));
  assert.ok(overshoot(5000) <= BOUNCE_MAX_PX);
  assert.ok(overshoot(-100) < 0);
});

// ---- the feed as one tall page ------------------------------------------------

import { rubber, settleIndex, settleMs, stepFling, FLING_MS, SETTLE_MIN_MS, SETTLE_MAX_MS } from '../resources/js/two-finger-swipe.js';

test('rubber: inside the ends as is, past them damped and capped', () => {
  assert.equal(rubber(-300, 4, 600), -300);
  assert.equal(rubber(0, 4, 600), 0);
  assert.ok(rubber(200, 4, 600) > 0 && rubber(200, 4, 600) <= BOUNCE_MAX_PX);
  const min = -3 * 600;
  assert.ok(rubber(min - 200, 4, 600) < min && rubber(min - 200, 4, 600) >= min - BOUNCE_MAX_PX);
  assert.equal(rubber(5, 1, 600) > 0, true, 'a single window bounces both ways');
  assert.ok(rubber(-5, 1, 600) < 0);
});

test('settle: a slow drag snaps to the nearest window, a drag past 60 px still goes one', () => {
  const base = { pageH: 600, count: 4 };
  assert.equal(settleIndex({ ...base, y0: 0, y: -40 }), 0);
  assert.equal(settleIndex({ ...base, y0: 0, y: -80 }), 1, 'past 60 px: one window');
  assert.equal(settleIndex({ ...base, y0: -600, y: -600 + 80 }), 0);
  assert.equal(settleIndex({ ...base, y0: 0, y: -350 }), 1, 'more than half a page');
  assert.equal(settleIndex({ ...base, y0: 0, y: -910 }), 2, 'one and a half pages and then some');
});

test('settle: a flick keeps moving, through several windows, and stops at the ends', () => {
  const base = { pageH: 600, count: 5, y0: 0 };
  assert.equal(settleIndex({ ...base, y: -120, velocity: -1 }), 1);
  assert.equal(settleIndex({ ...base, y: -120, velocity: -3 }), Math.round((120 + 3 * FLING_MS) / 600));
  assert.equal(settleIndex({ ...base, y: -120, velocity: -3 }), 2);
  assert.equal(settleIndex({ ...base, y: -120, velocity: -4 }), 3);
  assert.equal(settleIndex({ ...base, y: -120, velocity: -40 }), 4, 'stops at the last window');
  assert.equal(settleIndex({ ...base, y0: -1200, y: -1100, velocity: 40 }), 0, 'and at the first');
  assert.equal(settleIndex({ ...base, y: -20, velocity: -0.05 }), 0, 'a touch of speed does not move it');
});

test('settle: a strip caught mid-travel snaps from where it is', () => {
  assert.equal(settleIndex({ pageH: 600, count: 4, y0: -250, y: -280 }), 0, 'nearest to y0 is window 0; 30 px is under the commit');
  assert.equal(settleIndex({ pageH: 600, count: 4, y0: -450, y: -450 }), 1);
});

test('settle degenerate sizes', () => {
  assert.equal(settleIndex({ y0: 0, y: -100, pageH: 0, count: 3 }), 0);
  assert.equal(settleIndex({ y0: 0, y: -100, pageH: 600, count: 0 }), 0);
  assert.equal(settleIndex({ y0: 0, y: -100, pageH: 600, count: 1 }), 0);
});

test('settleMs: distance over speed, bounded', () => {
  assert.equal(settleMs(-600, 1, 600), SETTLE_MIN_MS);
  assert.equal(settleMs(0, 3, 600, 0), SETTLE_MAX_MS);
  const m = settleMs(-300, 1, 600, -1);
  assert.ok(m >= SETTLE_MIN_MS && m <= SETTLE_MAX_MS);
});

test('the recognizer reports a velocity from the timestamps', () => {
  const g = new TwoFingerSwipe();
  g.start(two(100, 300), 0);
  g.move(two(100, 270), 10, SIZE);
  const r = g.move(two(100, 230), 20, SIZE);
  assert.ok(Math.abs(r.velocity - -3.5) < 1e-9, String(r.velocity));   // (230 - 300) px over the 20 ms since the start
});

test('stepFling: the host\'s arrow releases the strip as a flick that settles exactly one window on', () => {
  const pageH = 600, count = 4;
  // At rest on window 1: next is window 2, and settleIndex (y0 = y, as after begin()) agrees.
  const n = stepFling({ y: -600, index: 1, delta: 1, pageH, count });
  assert.deepEqual({ index: n.index, moved: n.moved }, { index: 2, moved: true });
  assert.equal(settleIndex({ y0: -600, y: -600, velocity: n.velocity, pageH, count }), 2);
  assert.equal(settleMs(-600, 2, pageH, n.velocity), FLING_MS, 'a page in the fling\'s time, as a flick');
  const p = stepFling({ y: -600, index: 1, delta: -1, pageH, count });
  assert.equal(p.index, 0);
  assert.equal(settleIndex({ y0: -600, y: -600, velocity: p.velocity, pageH, count }), 0);
  // Caught mid-way to window 2 (a second press): on to window 3 from where it is.
  const m = stepFling({ y: -900, index: 2, delta: 1, pageH, count });
  assert.equal(m.index, 3);
  assert.equal(settleIndex({ y0: -900, y: -900, velocity: m.velocity, pageH, count }), 3);
  // At an end it does not move; the speed only finishes the way to the window it was heading to.
  const e = stepFling({ y: -1700, index: 3, delta: 1, pageH, count });
  assert.deepEqual({ index: e.index, moved: e.moved }, { index: 3, moved: false });
  assert.equal(settleIndex({ y0: -1700, y: -1700, velocity: e.velocity, pageH, count }), 3);
  assert.equal(stepFling({ y: 0, index: 0, delta: -1, pageH, count }).moved, false);
  assert.equal(stepFling({ y: 0, index: -1, delta: 1, pageH, count }), null);
  assert.equal(stepFling({ y: 0, index: 0, delta: 1, pageH: 0, count }), null);
});
