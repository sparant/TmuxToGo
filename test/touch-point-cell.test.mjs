// A finger's point -> a cell (selection-handles.js pointToCell, what terminal-unit.js
// _cellAtPoint uses), on a prose row (drawn letters narrower than cells, prose-mouse.js knots)
// and on a monospace row. Item 301: a long press picked its word by monospace columns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pointToCell, pointToBoundary } from '../resources/js/selection-handles.js';
import { cellKnots, cellXAt } from '../resources/js/prose-mouse.js';
import { wordAt } from '../resources/js/touch-select.js';
import { cursorCell } from '../resources/js/cursor-tap.js';

const box = { left: 10, top: 20, width: 400, height: 60 };   // 40 cols x 3 rows: 10 x 20 px cells
const line = 'one two three four five six seven end';
// Row 1 is prose: each character drawn 7 px wide from the left, so "seven" (cells 28..33) is
// drawn at 196..231 px, 8 cells left of where the grid has it. Rows 0 and 2 are monospace.
const knots = cellKnots([...line].map((_, i) => ({ left: i * 7, right: (i + 1) * 7, from: i, to: i + 1 })), { width: 400, cw: 10, cols: 40 });
const colAt = (row, x) => (row === 1 ? cellXAt(knots, x) / 10 : x / 10);
const wordUnder = (p, row, opts) => {
  const c = pointToCell({ x: p, y: 20 + row * 20 + 10, box, cols: 40, rows: 3, floor: true, ...opts });
  const w = wordAt(line, c.x);
  return line.slice(w.start, w.end);
};

test('prose row: the finger on a drawn word names that word, where the grid names another', () => {
  const finger = 10 + 30 * 7 + 3;                      // on the drawn "v" of "seven"
  assert.equal(wordUnder(finger, 1, { colAt }), 'seven');
  assert.equal(wordUnder(finger, 1, {}), 'five', 'the cell grid alone picks another word (else this test is blind)');
  assert.deepEqual(pointToCell({ x: 10 + 30 * 7 + 6, y: 45, box, cols: 40, rows: 3, viewportY: 5, colAt, floor: true }), { x: 30, y: 6 }, 'floor: the character under the finger');
  assert.deepEqual(pointToCell({ x: 10 + 30 * 7 + 6, y: 45, box, cols: 40, rows: 3, colAt }), { x: 31, y: 1 }, 'else the nearest boundary of the drawn letter');
  assert.deepEqual(pointToBoundary({ x: 10 + 30 * 7 + 6, y: 45, box, cols: 40, rows: 3, colAt, floor: true }), { x: 31, y: 1 }, 'a boundary is never floored');
});

test('monospace row, or no layer: plain grid math, clamped', () => {
  const finger = 10 + 30 * 10 + 3;
  assert.equal(wordUnder(finger, 0, { colAt }), 'seven');
  assert.equal(wordUnder(finger, 0, {}), 'seven');
  assert.equal(wordUnder(finger, 0, { colAt: () => null }), 'seven', 'the layer draws nothing: the grid');
  assert.deepEqual(pointToCell({ x: 5000, y: 5000, box, cols: 40, rows: 3, floor: true }), { x: 39, y: 2 });
  assert.deepEqual(pointToCell({ x: -50, y: -50, box, cols: 40, rows: 3, floor: true }), { x: 0, y: 0 });
});

test("the cursor's cell goes where the layer draws it", () => {
  const xAt = (row, col) => 3 + col * 7;
  const c = cursorCell({ box, cols: 40, rows: 3, cursorX: 4, cursorY: 1, xAt });
  assert.deepEqual([c.x, c.width], [10 + 31, 7]);
  const g = cursorCell({ box, cols: 40, rows: 3, cursorX: 4, cursorY: 1, xAt: () => null });
  assert.deepEqual([g.x, g.width], [50, 10]);
});
