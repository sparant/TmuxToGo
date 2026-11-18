// The Pinned panel's paged grid (resources/js/pinned-grid.js): fixed tiles from a grid
// chosen by the area, pages of them. Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pinnedShape, pinnedGrid, pageKeeping, DOTS_H, PAD, GAP } from '../resources/js/pinned-grid.js';
import { pageCount, tileBox, pageAt, clampPage } from '../resources/js/last-used.js';

const closedPortrait = { width: 382, height: 629, viewWidth: 382, viewHeight: 678 };    // full screen, under the 49 px head
const closedLandscape = { width: 678, height: 333, viewWidth: 678, viewHeight: 382 };
const hiddenBar = { width: 466, height: 547, viewWidth: 466, viewHeight: 678 };          // under the camera, the head
const bookHalf = { width: 440, height: 635, viewWidth: 951, viewHeight: 669 };
const proppedHalf = { width: 585, height: 421, viewWidth: 669, viewHeight: 951 };
const desktopRegion = { width: 900, height: 900, viewWidth: 1000, viewHeight: 1000 };

test('the shape is the area\'s: 2×2 on the closed phone, 2×3 / 3×2 in a half, 3×3 bigger', () => {
  for (const b of [closedPortrait, closedLandscape, hiddenBar]) assert.deepEqual(pinnedShape(b), { cols: 2, rows: 2, size: 4 }, JSON.stringify(b));
  assert.deepEqual(pinnedShape(bookHalf), { cols: 2, rows: 3, size: 6 });
  assert.deepEqual(pinnedShape(proppedHalf), { cols: 3, rows: 2, size: 6 });
  assert.deepEqual(pinnedShape(desktopRegion), { cols: 3, rows: 3, size: 9 });
});

test('tiles have a fixed size from the grid, whatever the pin count', () => {
  const g = pinnedGrid(closedPortrait);
  const pageH = closedPortrait.height - DOTS_H - PAD;
  assert.equal(g.tileW, Math.floor((382 - 2 * PAD - GAP) / 2));
  assert.equal(g.tileH, Math.floor((pageH - 2 * PAD - GAP) / 2));
  assert.equal(g.pageW, 382);
  // pinnedGrid takes no count at all: one pin or nine get the same cell.
  const one = tileBox(0, g, g.size), ninth = tileBox(8, g, g.size);
  assert.equal(one.width, ninth.width);
  assert.equal(one.height, ninth.height);
});

test('pages: 1, 4, 5 and 9 pins on a 2×2 page', () => {
  const g = pinnedGrid(closedPortrait);
  assert.deepEqual([1, 4, 5, 9].map((n) => pageCount(n, g.size)), [1, 1, 2, 3]);
  const b4 = tileBox(4, g, g.size);
  assert.equal(b4.page, 1, 'the fifth pin starts page 2');
  assert.equal(b4.x, g.pageW + PAD, 'at its left');
  assert.equal(b4.y, PAD);
  assert.equal(tileBox(3, g, g.size).col, 1);
  assert.equal(tileBox(3, g, g.size).row, 1);
  assert.equal(pageAt(g.pageW * 1.4, g.pageW, 9, g.size), 1);
  assert.equal(pageAt(g.pageW * 9, g.pageW, 9, g.size), 2, 'clamped to the last page');
});

test('a half: 7 pins on 2×3 pages make two pages, the seventh alone on the second', () => {
  const g = pinnedGrid(bookHalf);
  assert.equal(pageCount(7, g.size), 2);
  const b = tileBox(6, g, g.size);
  assert.equal(b.page, 1);
  assert.equal(b.col, 0);
  assert.equal(b.row, 0);
});

test('a re-grid keeps the first tile of the shown page in view', () => {
  // Page 2 of 2×2 pages starts at pin 8; on 2×3 pages that is page 1 (pins 6–11).
  assert.equal(pageKeeping(2, 4, 6, 9), 1);
  assert.equal(pageKeeping(1, 6, 4, 9), 1, 'pin 6 is on page 1 of 2×2 pages too');
  assert.equal(pageKeeping(5, 4, 4, 9), 2, 'clamped to the pages there are');
  assert.equal(pageKeeping(0, 4, 9, 0), 0);
  assert.equal(clampPage(3, 5, 4), 1);
});

import { MIN_TILE_H } from '../resources/js/pinned-grid.js';
test('a short area (the keyboard up) cuts rows rather than squash the tiles', () => {
  // The closed phone in landscape with the keyboard up: 678 × 133 under the head.
  const g = pinnedGrid({ width: 678, height: 133, viewWidth: 678, viewHeight: 382 });
  assert.equal(g.cols, 2);
  assert.equal(g.rows, 1, 'one row of two');
  assert.equal(g.size, 2);
  assert.ok(g.tileH >= MIN_TILE_H, `${g.tileH}`);
  // Room for two rows: the shape's two.
  assert.equal(pinnedGrid({ width: 678, height: 333, viewWidth: 678, viewHeight: 382 }).rows, 2);
  // Not even one row's minimum: still one row (never none).
  const tiny = pinnedGrid({ width: 734, height: 90, viewWidth: 734, viewHeight: 900 });
  assert.equal(tiny.rows, 1);
  assert.ok(tiny.size >= 1);
});
