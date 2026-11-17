// Unit tests for Exposé's grid-size setting. Run with:
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GRID_SIZES, DEFAULT_GRID, normalizeGrid, HALF_BELOW, gridLabel, isHalfBox, gridShape,
} from '../resources/js/expose-density.js';

test('Exposé opens at 3×3 unless told otherwise', () => {
  assert.equal(DEFAULT_GRID, 3);
  assert.equal(normalizeGrid(undefined), 3);
});

test('both offered sizes are kept as chosen', () => {
  for (const n of GRID_SIZES) assert.equal(normalizeGrid(n), n);
  assert.deepEqual(GRID_SIZES, [2, 3]);
});

test('anything else falls back to the default rather than an unstyled grid', () => {
  for (const v of [0, 1, 4, 99, '3', null]) assert.equal(normalizeGrid(v), DEFAULT_GRID);
});

test('labels: 3×3 says it adapts, 2×2 does not', () => {
  assert.equal(gridLabel(3), '3×3 (adaptive)');
  assert.equal(gridLabel(2), '2×2');
});

// The fold's poses (README § Host bridge): a 669×951 portrait window with the panel
// half 585×421 under the hinge; a landscape window with the panel half beside it.
const WIN_PORTRAIT = { viewWidth: 669, viewHeight: 951 };
const WIN_LANDSCAPE = { viewWidth: 1400, viewHeight: 860 };

test('3×3 in a wide half (panel under the hinge) is 3 columns × 2 rows', () => {
  assert.deepEqual(gridShape(3, { width: 585, height: 421, ...WIN_PORTRAIT }), { cols: 3, rows: 2 });
});

test('3×3 in a tall half (panel beside the terminals) is 2 columns × 3 rows', () => {
  assert.deepEqual(gridShape(3, { width: 690, height: 860, ...WIN_LANDSCAPE }), { cols: 2, rows: 3 });
});

test('a square half counts as wide', () => {
  assert.deepEqual(gridShape(3, { width: 500, height: 500, ...WIN_LANDSCAPE }), { cols: 3, rows: 2 });
});

test('3×3 full screen stays 3×3, portrait or landscape', () => {
  assert.deepEqual(gridShape(3, { width: 669, height: 951, ...WIN_PORTRAIT }), { cols: 3, rows: 3 });
  assert.deepEqual(gridShape(3, { width: 1400, height: 860, ...WIN_LANDSCAPE }), { cols: 3, rows: 3 });
});

test('the half threshold: under HALF_BELOW of the window area is a half, at it is not', () => {
  assert.equal(HALF_BELOW, 0.6);
  const win = { viewWidth: 1000, viewHeight: 1000 };
  assert.equal(isHalfBox({ width: 1000, height: 599, ...win }), true);
  assert.equal(isHalfBox({ width: 1000, height: 600, ...win }), false);
});

test('an unmeasured box or window is not a half (no adaptation before measuring)', () => {
  assert.deepEqual(gridShape(3, { width: 0, height: 0, ...WIN_PORTRAIT }), { cols: 3, rows: 3 });
  assert.deepEqual(gridShape(3, { width: 585, height: 421 }), { cols: 3, rows: 3 });
  assert.deepEqual(gridShape(3), { cols: 3, rows: 3 });
  assert.deepEqual(gridShape(3, { width: NaN, height: 421, ...WIN_PORTRAIT }), { cols: 3, rows: 3 });
});

test('other densities are unchanged in a half', () => {
  assert.deepEqual(gridShape(2, { width: 585, height: 421, ...WIN_PORTRAIT }), { cols: 2, rows: 2 });
  assert.deepEqual(gridShape(2, { width: 690, height: 860, ...WIN_LANDSCAPE }), { cols: 2, rows: 2 });
  assert.deepEqual(gridShape(2, { width: 1400, height: 860, ...WIN_LANDSCAPE }), { cols: 2, rows: 2 });
});

test('an unknown stored size lays out as the default', () => {
  assert.deepEqual(gridShape(7, { width: 585, height: 421, ...WIN_PORTRAIT }), { cols: 3, rows: 2 });
});
