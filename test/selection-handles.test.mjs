// Unit tests for the selection handles' geometry. Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundaryCell, pointToBoundary, cellToPixel, dragSelection, fixedEnd, handleBox, offsetOf, HANDLE_TARGET }
  from '../resources/js/selection-handles.js';

const box = { left: 10, top: 20, width: 800, height: 480 };   // 80 cols x 24 rows: 10 x 20 px cells

test('pointToBoundary snaps to the nearest column line and the row under the point', () => {
  assert.deepEqual(pointToBoundary({ x: 10, y: 20, box, cols: 80, rows: 24 }), { x: 0, y: 0 });
  assert.deepEqual(pointToBoundary({ x: 10 + 34, y: 20 + 45, box, cols: 80, rows: 24 }), { x: 3, y: 2 });
  assert.deepEqual(pointToBoundary({ x: 10 + 36, y: 20 + 45, box, cols: 80, rows: 24 }), { x: 4, y: 2 });
  assert.deepEqual(pointToBoundary({ x: 5000, y: 5000, box, cols: 80, rows: 24, viewportY: 7 }), { x: 80, y: 7 + 23 });
  assert.deepEqual(pointToBoundary({ x: -9, y: -9, box, cols: 80, rows: 24, viewportY: 7 }), { x: 0, y: 7 });
  assert.equal(pointToBoundary({ x: 1, y: 1, box: null, cols: 80, rows: 24 }), null);
});

test('cellToPixel is the inverse of pointToBoundary and hides rows off screen', () => {
  const p = cellToPixel({ cell: { x: 3, y: 9 }, box, cols: 80, rows: 24, viewportY: 7 });
  assert.deepEqual(p, { x: 40, top: 60, h: 20 });
  assert.deepEqual(pointToBoundary({ x: p.x, y: p.top + p.h / 2, box, cols: 80, rows: 24, viewportY: 7 }), { x: 3, y: 9 });
  assert.equal(cellToPixel({ cell: { x: 0, y: 6 }, box, cols: 80, rows: 24, viewportY: 7 }), null);
  assert.equal(cellToPixel({ cell: { x: 0, y: 31 }, box, cols: 80, rows: 24, viewportY: 7 }), null);
});

test('an end that finishes a row stays at the end of that row', () => {
  assert.deepEqual(boundaryCell(160, 80, true), { x: 80, y: 1 });
  assert.deepEqual(boundaryCell(160, 80, false), { x: 0, y: 2 });
  assert.deepEqual(boundaryCell(163, 80, true), { x: 3, y: 2 });
  assert.deepEqual(boundaryCell(0, 80, true), { x: 0, y: 0 });
});

test('dragging the end handle moves only the end', () => {
  const r = dragSelection({ which: 'end', fixed: 100, point: 110 });
  assert.deepEqual(r, { start: 100, end: 110, holding: 'end' });
  assert.deepEqual(dragSelection({ which: 'end', fixed: 100, point: 103 }), { start: 100, end: 103, holding: 'end' });
});

test('dragging the start handle moves only the start', () => {
  assert.deepEqual(dragSelection({ which: 'start', fixed: 110, point: 104 }), { start: 104, end: 110, holding: 'start' });
});

test('crossing over swaps which end is held', () => {
  assert.deepEqual(dragSelection({ which: 'end', fixed: 100, point: 90 }), { start: 90, end: 100, holding: 'start' });
  assert.deepEqual(dragSelection({ which: 'start', fixed: 100, point: 120 }), { start: 100, end: 120, holding: 'end' });
});

test('meeting the other end keeps one character selected', () => {
  assert.deepEqual(dragSelection({ which: 'end', fixed: 100, point: 100 }), { start: 100, end: 101, holding: 'end' });
  assert.deepEqual(dragSelection({ which: 'start', fixed: 100, point: 100 }), { start: 99, end: 100, holding: 'start' });
  assert.deepEqual(dragSelection({ which: 'start', fixed: 0, point: 0 }), { start: 0, end: 1, holding: 'start' });
  assert.deepEqual(dragSelection({ which: 'end', fixed: 50, point: 50, max: 50 }), { start: 49, end: 50, holding: 'end' });
});

test('the point is clamped to the buffer', () => {
  assert.deepEqual(dragSelection({ which: 'end', fixed: 10, point: 999, max: 100 }), { start: 10, end: 100, holding: 'end' });
  assert.deepEqual(dragSelection({ which: 'start', fixed: 10, point: -5 }), { start: 0, end: 10, holding: 'start' });
});

test('fixedEnd is the end opposite the grabbed handle', () => {
  const sel = { start: { x: 5, y: 1 }, end: { x: 9, y: 2 } };
  assert.equal(fixedEnd('start', sel, 80), offsetOf(sel.end, 80));
  assert.equal(fixedEnd('end', sel, 80), offsetOf(sel.start, 80));
});

test('handleBox: a 44 px target, knob above the start and below the end', () => {
  const s = handleBox({ which: 'start', x: 100, top: 200, h: 17 });
  const e = handleBox({ which: 'end', x: 100, top: 200, h: 17 });
  for (const b of [s, e]) { assert.equal(b.width, HANDLE_TARGET); assert.ok(b.height >= 44); assert.equal(b.left, 78); assert.equal(b.barHeight, 17); }
  assert.equal(e.top, 200);              // the end's bar starts at the row top, the knob hangs below
  assert.equal(e.barTop, 0);
  assert.equal(s.top + s.barTop, 200);   // the start's bar sits on the row; the knob is above it
  assert.equal(s.top + s.height, 217);
});
