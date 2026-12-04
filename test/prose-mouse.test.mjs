// Prose font (item 278): the mouse's reverse translation (resources/js/prose-mouse.js) — a
// pointer over a drawn character lands in that character's cell, at the same fraction across.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellKnots, cellXAt, MOUSE_EVENTS } from '../resources/js/prose-mouse.js';

const cw = 10;
const near = (a, b) => Math.abs(a - b) < 1e-9;

test('a pointer on a drawn character lands in its cell, the same fraction across', () => {
  // "abc" drawn narrower (6 px each) from x = 20, in cells 2..4 (x 20..50).
  const boxes = [0, 1, 2].map((i) => ({ left: 20 + 6 * i, right: 26 + 6 * i, from: 2 + i, to: 3 + i }));
  const k = cellKnots(boxes, { width: 100, cw, cols: 10 });
  assert.ok(near(cellXAt(k, 20), 20), 'left edge of a → left edge of cell 2');
  assert.ok(near(cellXAt(k, 27.5), 32.5), 'a quarter into b → a quarter into cell 3');
  assert.ok(near(cellXAt(k, 29), 35), 'the middle of b → the middle of cell 3');
  assert.ok(near(cellXAt(k, 38), 50), 'right edge of c → right edge of cell 4');
  // After the last drawn character: the blank cells between it and the edge, in proportion.
  assert.ok(near(cellXAt(k, 100), 100) && cellXAt(k, 60) > 50 && cellXAt(k, 60) < 100);
  // Before the first: likewise from the screen's left edge.
  assert.ok(near(cellXAt(k, 10), 10));
});

test('a flowing run drawn left of its cells, and a pinned run after a gap', () => {
  // "xy" in cells 0..1 drawn 0..12; "zz" in cells 8..9 pinned at 80..92 (narrower than 100).
  const boxes = [
    { left: 0, right: 6, from: 0, to: 1 }, { left: 6, right: 12, from: 1, to: 2 },
    { left: 80, right: 86, from: 8, to: 9 }, { left: 86, right: 92, from: 9, to: 10 },
  ];
  const k = cellKnots(boxes, { width: 100, cw, cols: 10 });
  assert.equal(Math.floor(cellXAt(k, 9) / cw), 1, 'on y → cell 1');
  assert.equal(Math.floor(cellXAt(k, 88) / cw), 9, 'on the second z → cell 9');
  const mid = cellXAt(k, 46);
  assert.ok(mid > 20 && mid < 80, 'the gap between them maps onto the blank cells between');
});

test('the map is monotone: an overlapping box is dropped, a wide cell covers two cells', () => {
  const boxes = [
    { left: 0, right: 20, from: 0, to: 2 },            // a wide character, two cells
    { left: 15, right: 22, from: 2, to: 3 },           // starts left of the previous end: clamped
    { left: 30, right: 36, from: 1, to: 2 },           // cells already covered: dropped
  ];
  const k = cellKnots(boxes, { width: 50, cw, cols: 5 });
  for (let i = 1; i < k.length; i++) assert.ok(k[i][0] >= k[i - 1][0] && k[i][1] >= k[i - 1][1], JSON.stringify(k));
  assert.equal(Math.floor(cellXAt(k, 10) / cw), 1, 'the right half of the wide character → its second cell');
  assert.equal(Math.floor(cellXAt(k, 21) / cw), 2);
});

test('no drawn characters: the identity', () => {
  const k = cellKnots([], { width: 100, cw, cols: 10 });
  for (const x of [0, 33, 99]) assert.ok(near(cellXAt(k, x), x));
});

test('mouse events only (xterm uses no pointer events); the wheel passes', () => {
  assert.ok(MOUSE_EVENTS.includes('mousedown') && MOUSE_EVENTS.includes('dblclick') && MOUSE_EVENTS.includes('contextmenu'));
  assert.ok(!MOUSE_EVENTS.includes('wheel') && !MOUSE_EVENTS.some((t) => t.startsWith('pointer')));
});

test('cells back to drawn x: a stretch of cells is drawn from its first letter\'s left edge to its last letter\'s right edge', async () => {
  const { drawnXAt } = await import('../resources/js/prose-mouse.js');
  // "ab" in cells 0..1 drawn 0..12; "cd" in cells 2..3 pinned at 30..42 (a drawn gap between b and c).
  const boxes = [
    { left: 0, right: 6, from: 0, to: 1 }, { left: 6, right: 12, from: 1, to: 2 },
    { left: 30, right: 36, from: 2, to: 3 }, { left: 36, right: 42, from: 3, to: 4 },
  ];
  const k = cellKnots(boxes, { width: 100, cw, cols: 10 });
  assert.equal(drawnXAt(k, 20, 'start'), 30, 'cell 2 starts where c is drawn');
  assert.equal(drawnXAt(k, 20, 'end'), 12, 'cell 1 ends where b is drawn');
  assert.equal(drawnXAt(k, 10), 6);
  assert.equal(drawnXAt(k, 15), 9, 'inside b: in proportion');
  // Round trip on drawn letters.
  for (const x of [3, 9, 33, 40]) assert.ok(near(drawnXAt(k, cellXAt(k, x)), x));
  assert.equal(drawnXAt(k, 100), 100);
});
