// The prose layer's cell ↔ drawn-x mapping (item 278, prose-layer.js cellToX / xToCell) and the
// selection handles going through it (selection-handles.js pointToBoundary colAt, cellToPixel
// xAt). The user (2026-12-03): "the selection we render ourselves — with the draggable end
// points — is still using the monospace calculation." On a prose row the handles sit at the
// drawn letters and a drag picks the character drawn under the pointer; on other rows, and with
// the layer off, the cell grid as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProseLayer } from '../resources/js/prose-layer.js';
import { cellKnots } from '../resources/js/prose-mouse.js';
import { pointToBoundary, cellToPixel } from '../resources/js/selection-handles.js';

const CW = 10;
// Row 1 is a prose row: "hello world" in 11 cells (0..10), drawn narrower — each letter 6 px
// wide from x 0, the space 3 px, so "world" starts at 33 (cells: 60).
function proseBoxes() {
  const boxes = []; let x = 0;
  for (let col = 0; col < 11; col++) {
    const w = col === 5 ? 3 : 6;
    boxes.push({ left: x, right: x + w, from: col, to: col + 1 }); x += w;
  }
  return boxes;
}
function layer({ on = true, mono = false } = {}) {
  const noop = () => ({ dispose() {} });
  const screen = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 60 }) };
  const term = {
    onRender: noop, onResize: noop, onSelectionChange: noop, cols: 40, rows: 3,
    element: { querySelector: () => screen }, options: {}, buffer: { active: {} },
  };
  const L = new ProseLayer(term, { mode: { get: () => 'mono', subscribe: () => () => {} } });
  if (on) {
    L._root = {}; L._geo = { cw: CW, ch: 20 };
    L._state = { on: true, reason: '', mono };
    L._rows = [undefined, { knots: cellKnots(proseBoxes(), { width: 400, cw: CW, cols: 40 }), cells: [] }, undefined];
  }
  return L;
}

test('cellToX: on a prose row the drawn edges of the characters', () => {
  const L = layer();
  assert.equal(L.cellToX(1, 0, 'start'), 0);
  assert.equal(L.cellToX(1, 6, 'start'), 33, '"w" drawn at 33');
  assert.equal(L.cellToX(1, 6, 'end'), 33, 'the space before it ends at 33');
  assert.equal(L.cellToX(1, 5, 'end'), 30, '"o" of hello ends at 30');
  assert.equal(L.cellToX(1, 11, 'end'), 63, '"d" ends at 63');
});

test('cellToX: monospace rows are the plain cell edges', () => {
  const L = layer();
  assert.equal(L.cellToX(0, 6), 60);
  assert.equal(L.cellToX(2, 40, 'end'), 400);
});

test('xToCell: the character drawn under x, in proportion across it', () => {
  const L = layer();
  assert.equal(L.xToCell(1, 33), 6);
  assert.equal(L.xToCell(1, 36), 6.5, 'half way across the drawn "w"');
  assert.equal(L.xToCell(1, 63), 11);
  assert.equal(L.xToCell(0, 36), 3.6, 'monospace: x / cell width');
  for (const c of [0, 3, 6, 9, 11]) assert.equal(L.xToCell(1, L.cellToX(1, c, 'start')), c, `round trip ${c}`);
});

test('off, a monospace gate or no drawing: null, the caller keeps its grid', () => {
  assert.equal(layer({ on: false }).cellToX(1, 3), null);
  assert.equal(layer({ on: false }).xToCell(1, 3), null);
  assert.equal(layer({ mono: true }).cellToX(1, 3), null);
  assert.equal(layer({ mono: true }).xToCell(1, 3), null);
});

const box = { left: 100, top: 50, width: 400, height: 60 };
test('handles: placed at the drawn edge on a prose row, the grid elsewhere', () => {
  const L = layer();
  const xAt = (r, c, s) => L.cellToX(r, c, s);
  // End handle after "wor" (boundary 9): drawn right edge of "r" = 33 + 3 × 6 = 51.
  assert.equal(cellToPixel({ cell: { x: 9, y: 1 }, box, cols: 40, rows: 3, xAt, side: 'end' }).x, 151);
  assert.equal(cellToPixel({ cell: { x: 9, y: 1 }, box, cols: 40, rows: 3 }).x, 190, 'without the layer: the cell');
  assert.equal(cellToPixel({ cell: { x: 9, y: 0 }, box, cols: 40, rows: 3, xAt, side: 'end' }).x, 190, 'monospace row');
  const off = layer({ on: false });
  assert.equal(cellToPixel({ cell: { x: 9, y: 1 }, box, cols: 40, rows: 3, xAt: (r, c, s) => off.cellToX(r, c, s) }).x, 190, 'Smart off');
});

test('handle drag: the pointer picks the character drawn under it', () => {
  const L = layer();
  const colAt = (r, x) => L.xToCell(r, x);
  // Pointer at x 52 (just past the drawn "r", inside "l" 51..57): nearest boundary 9.
  assert.deepEqual(pointToBoundary({ x: 152, y: 75, box, cols: 40, rows: 3, colAt }), { x: 9, y: 1 });
  // Past the middle of "l" (55): boundary 10, so "worl" is selected.
  assert.deepEqual(pointToBoundary({ x: 155, y: 75, box, cols: 40, rows: 3, colAt }), { x: 10, y: 1 });
  // The grid would have said 5 (inside "hello").
  assert.deepEqual(pointToBoundary({ x: 152, y: 75, box, cols: 40, rows: 3 }), { x: 5, y: 1 });
  // Monospace row and the layer off: the grid.
  assert.deepEqual(pointToBoundary({ x: 152, y: 55, box, cols: 40, rows: 3, colAt }), { x: 5, y: 0 });
  const off = layer({ on: false });
  assert.deepEqual(pointToBoundary({ x: 152, y: 75, box, cols: 40, rows: 3, colAt: (r, x) => off.xToCell(r, x) }), { x: 5, y: 1 });
});
