// Unit tests for Exposé's grid-size setting. Run with:
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GRID_SIZES, DEFAULT_GRID, normalizeGrid, HALF_BELOW, gridLabel, isHalfBox, gridShape,
  isSmallBox, keyboardCover, KBD_WIDE, KBD_ONE_ROW, SMALL_SHORT, SMALL_LONG, HALF_SMALL_SHORT, HALF_SMALL_AREA,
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

test('with the window unmeasured there is no half; the box alone decides phone-small', () => {
  assert.deepEqual(gridShape(3, { width: 585, height: 421 }), { cols: 2, rows: 2 });
  assert.deepEqual(gridShape(3, { width: 1400, height: 860 }), { cols: 3, rows: 3 });
});

test('an unmeasured box or window is not a half (no adaptation before measuring)', () => {
  assert.deepEqual(gridShape(3, { width: 0, height: 0, ...WIN_PORTRAIT }), { cols: 3, rows: 3 });
  assert.deepEqual(gridShape(3), { cols: 3, rows: 3 });
  assert.deepEqual(gridShape(3, { width: 0, height: 678, viewWidth: 382, viewHeight: 678 }), { cols: 3, rows: 3 });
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

// ---- phone-small: 3×3 lays out 2×2 ----
const full = (w, h) => ({ width: w, height: h, viewWidth: w, viewHeight: h });

test('the thresholds', () => {
  assert.equal(SMALL_SHORT, 500);
  assert.equal(SMALL_LONG, 1000);
  assert.equal(HALF_SMALL_SHORT, 400);
  assert.equal(HALF_SMALL_AREA, 220000);
});

test('the closed phone is 2×2: portrait 382×678, landscape 678×382, side bar hidden 466×678', () => {
  for (const [w, h] of [[382, 678], [678, 382], [466, 678], [678, 466]]) {
    assert.deepEqual(gridShape(3, full(w, h)), { cols: 2, rows: 2 }, `${w}×${h}`);
  }
});

test('an ordinary phone browser is 2×2 (393×659, 430×932, 932×430)', () => {
  for (const [w, h] of [[393, 659], [430, 932], [932, 430]]) {
    assert.deepEqual(gridShape(3, full(w, h)), { cols: 2, rows: 2 }, `${w}×${h}`);
  }
});

test('full-box edges: shorter side 499 is small, 500 is not; longer side 999 is small, 1000 is not', () => {
  assert.equal(isSmallBox(full(499, 800)), true);
  assert.equal(isSmallBox(full(500, 800)), false);
  assert.equal(isSmallBox(full(400, 999)), true);
  assert.equal(isSmallBox(full(400, 1000)), false);
  assert.equal(isSmallBox(full(999, 400)), true);
  assert.equal(isSmallBox(full(1000, 400)), false);
});

test('desktop windows and tablets keep 3×3', () => {
  for (const [w, h] of [[1400, 900], [1280, 720], [800, 600], [768, 1024], [1024, 768], [669, 951]]) {
    assert.deepEqual(gridShape(3, full(w, h)), { cols: 3, rows: 3 }, `${w}×${h}`);
  }
});

test('the fold halves are unchanged: book 440×635 → 2×3, propped 585×421 → 3×2', () => {
  assert.deepEqual(gridShape(3, { width: 440, height: 635, viewWidth: 951, viewHeight: 669 }), { cols: 2, rows: 3 });
  assert.deepEqual(gridShape(3, { width: 585, height: 421, ...WIN_PORTRAIT }), { cols: 3, rows: 2 });
});

test('a half is 2×2 only when its shorter side is under 400 AND its area under 220 000 px²', () => {
  const win = { viewWidth: 1400, viewHeight: 1000 };
  // 399 × 551 = 219 849: both under → small.
  assert.equal(isSmallBox({ width: 399, height: 551, ...win }), true);
  assert.deepEqual(gridShape(3, { width: 399, height: 551, ...win }), { cols: 2, rows: 2 });
  // Shorter side 400 → not small, even with a small area.
  assert.equal(isSmallBox({ width: 400, height: 540, ...win }), false);
  // Shorter side 399 but area 399 × 552 = 220 248 → not small.
  assert.equal(isSmallBox({ width: 399, height: 552, ...win }), false);
  assert.deepEqual(gridShape(3, { width: 399, height: 552, ...win }), { cols: 2, rows: 3 });
  // Wide: 560 × 390 = 218 400 → small.
  assert.deepEqual(gridShape(3, { width: 560, height: 390, ...win }), { cols: 2, rows: 2 });
});

test('2×2 stored stays 2×2 on a phone; an unknown stored size adapts like the default', () => {
  assert.deepEqual(gridShape(2, full(382, 678)), { cols: 2, rows: 2 });
  assert.deepEqual(gridShape(2, full(1400, 900)), { cols: 2, rows: 2 });
  assert.deepEqual(gridShape(9, full(382, 678)), { cols: 2, rows: 2 });
});

test('keyboard up: the closed phone keeps 2×2, the open window drops 3×3 to 3×2', () => {
  const win = { viewWidth: 951, viewHeight: 669 };
  assert.deepEqual(gridShape(3, { width: 951, height: 669, ...win }), { cols: 3, rows: 3 });
  assert.deepEqual(gridShape(3, { width: 951, height: 669, covered: 270, ...win }), { cols: 3, rows: 2 });
  const phone = { viewWidth: 382, viewHeight: 678 };
  assert.deepEqual(gridShape(3, { width: 382, height: 678, covered: 300, ...phone }), { cols: 2, rows: 2 });
});

test('keyboard up: never more tiles than without it, one row when almost nothing shows', () => {
  const win = { viewWidth: 1400, viewHeight: 900 };
  assert.deepEqual(gridShape(3, { width: 600, height: 900, covered: 300, ...win }), { cols: 2, rows: 2 });
  // a 2x3 half stays at most 2 columns
  assert.deepEqual(gridShape(3, { width: 440, height: 635, covered: 250, viewWidth: 951, viewHeight: 669 }), { cols: 2, rows: 2 });
  assert.equal(gridShape(3, { width: 951, height: 669, covered: 669 - KBD_ONE_ROW + 1, ...win }).rows, 1);
  assert.equal(gridShape(3, { width: 951, height: 669, covered: 669 - KBD_ONE_ROW, ...win }).rows, 2);
  assert.equal(KBD_WIDE, 700);
});

test('keyboard up: a fixed 2×2 keeps its columns and loses rows only when hidden', () => {
  const win = { viewWidth: 951, viewHeight: 669 };
  assert.deepEqual(gridShape(2, { width: 951, height: 669, covered: 270, ...win }), { cols: 2, rows: 2 });
  assert.deepEqual(gridShape(2, { width: 951, height: 669, covered: 500, ...win }), { cols: 2, rows: 1 });
});

test('keyboard down (covered 0 or unmeasured) is the normal grid', () => {
  const b = { width: 951, height: 669, viewWidth: 951, viewHeight: 669 };
  assert.deepEqual(gridShape(3, { ...b, covered: 0 }), gridShape(3, b));
  assert.deepEqual(gridShape(3, { ...b, covered: NaN }), { cols: 3, rows: 3 });
  assert.deepEqual(gridShape(3, { covered: 200 }), { cols: 3, rows: 3 });
});

test('keyboardCover counts the keyboard once', () => {
  // browser: keyboard over the bottom of the box, only the small padding clears it
  assert.deepEqual(keyboardCover({ boxBottom: 678, boxHeight: 678, kbdTop: 378, padBottom: 10 }), { overlap: 300, extra: 290, covered: 300 });
  // host inset the page by the keyboard (padding already 300+): nothing more to add
  assert.deepEqual(keyboardCover({ boxBottom: 678, boxHeight: 678, kbdTop: 378, padBottom: 340 }), { overlap: 300, extra: 0, covered: 0 });
  // host lifted the page: the keyboard is below the box
  assert.deepEqual(keyboardCover({ boxBottom: 378, boxHeight: 378, kbdTop: 378, padBottom: 10 }), { overlap: 0, extra: 0, covered: 0 });
  // never more than the overlap, never more than the box
  assert.equal(keyboardCover({ boxBottom: 500, boxHeight: 400, kbdTop: -50, padBottom: 0 }).overlap, 400);
  assert.equal(keyboardCover({ boxBottom: 678, boxHeight: 678, kbdTop: 378, padBottom: 10 }).extra <= 300, true);
  assert.deepEqual(keyboardCover({}), { overlap: 0, extra: 0, covered: 0 });
});
