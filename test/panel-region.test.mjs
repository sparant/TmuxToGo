// The panel region's geometry (resources/js/panel-region.js). Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampRect, intersects, regionLayout, layoutVars, tileGrid, panelState,
} from '../resources/js/panel-region.js';

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
// The open foldable's inner screen, 669×951, as a book: region below, hinge between.
const BOOK = { width: 669, height: 951 };
const BOOK_REGION = { x: 0, y: 481, width: 669, height: 470 };
const BOOK_HINGE = { x: 0, y: 471, width: 669, height: 10 };
// …and as a laptop on its side: 951×669, region on the right.
const LAPTOP = { width: 951, height: 669 };
const LAPTOP_REGION = { x: 481, y: 0, width: 470, height: 669 };
const LAPTOP_HINGE = { x: 471, y: 0, width: 10, height: 669 };

const noOverlap = (a, b) => !intersects(a, b);

test('clampRect keeps the part inside the viewport, or null', () => {
  assert.deepEqual(clampRect({ x: -10, y: 900, width: 100, height: 100 }, 669, 951), { x: 0, y: 900, width: 90, height: 51 });
  assert.equal(clampRect({ x: 700, y: 0, width: 10, height: 10 }, 669, 951), null);
  assert.equal(clampRect(null, 669, 951), null);
  assert.equal(clampRect({ x: 0, y: 0, width: 0, height: 10 }, 669, 951), null);
});

test('no region: inactive, chrome is the insets, the terminal is the inset box', () => {
  const L = regionLayout(BOOK, { insets: { top: 10, right: 0, bottom: 34, left: 0 }, panelRegion: null, hinge: null });
  assert.equal(L.active, false);
  assert.equal(L.panel, null);
  assert.equal(L.side, null);
  assert.deepEqual(L.chrome, { top: 10, right: 0, bottom: 34, left: 0 });
  assert.deepEqual(L.terminal, { x: 0, y: 10, width: 669, height: 907 });
});

test('a hinge alone does nothing', () => {
  const L = regionLayout(BOOK, { insets: Z, panelRegion: null, hinge: BOOK_HINGE });
  assert.equal(L.active, false);
  assert.deepEqual(L.chrome, Z);
  assert.deepEqual(L.hinge, BOOK_HINGE);
});

test('book pose: region below, the terminals above the hinge', () => {
  const L = regionLayout(BOOK, { insets: Z, panelRegion: BOOK_REGION, hinge: BOOK_HINGE });
  assert.equal(L.active, true);
  assert.equal(L.side, 'bottom');
  assert.deepEqual(L.panel, BOOK_REGION);
  assert.deepEqual(L.terminal, { x: 0, y: 0, width: 669, height: 471 });
  assert.deepEqual(L.chrome, { top: 0, right: 0, bottom: 480, left: 0 });
  assert.ok(noOverlap(L.terminal, L.panel) && noOverlap(L.terminal, L.hinge));
});

test('laptop pose: region on the right, the terminals left of the hinge', () => {
  const L = regionLayout(LAPTOP, { insets: Z, panelRegion: LAPTOP_REGION, hinge: LAPTOP_HINGE });
  assert.equal(L.side, 'right');
  assert.deepEqual(L.terminal, { x: 0, y: 0, width: 471, height: 669 });
  assert.deepEqual(L.chrome, { top: 0, right: 480, bottom: 0, left: 0 });
  assert.ok(noOverlap(L.terminal, L.panel) && noOverlap(L.terminal, L.hinge));
});

test('a region on the top or the left works the same way', () => {
  const top = regionLayout(BOOK, { insets: Z, panelRegion: { x: 0, y: 0, width: 669, height: 400 }, hinge: null });
  assert.equal(top.side, 'top');
  assert.deepEqual(top.chrome, { top: 400, right: 0, bottom: 0, left: 0 });
  const left = regionLayout(LAPTOP, { insets: Z, panelRegion: { x: 0, y: 0, width: 300, height: 669 }, hinge: null });
  assert.equal(left.side, 'left');
  assert.deepEqual(left.chrome, { top: 0, right: 0, bottom: 0, left: 300 });
});

test('insets still hold: chrome is never less than an inset', () => {
  const insets = { top: 20, right: 12, bottom: 34, left: 8 };
  const L = regionLayout(BOOK, { insets, panelRegion: BOOK_REGION, hinge: BOOK_HINGE });
  assert.deepEqual(L.chrome, { top: 20, right: 12, bottom: 480, left: 8 });
  for (const s of ['top', 'right', 'bottom', 'left']) assert.ok(L.chrome[s] >= insets[s]);
});

test('the panel leaves the hinge empty when the region overlaps it', () => {
  // The host sent a region that includes the hinge band.
  const L = regionLayout(BOOK, { insets: Z, panelRegion: { x: 0, y: 471, width: 669, height: 480 }, hinge: BOOK_HINGE });
  assert.deepEqual(L.panel, BOOK_REGION);
  assert.ok(noOverlap(L.panel, L.hinge));
  assert.deepEqual(L.chrome.bottom, 480);
});

test('a region outside the viewport, or inside the hinge, is ignored', () => {
  assert.equal(regionLayout(BOOK, { insets: Z, panelRegion: { x: 0, y: 2000, width: 669, height: 400 }, hinge: null }).active, false);
  assert.equal(regionLayout(BOOK, { insets: Z, panelRegion: { x: 0, y: 472, width: 669, height: 5 }, hinge: BOOK_HINGE }).active, false);
});

test('a region past the viewport edge is clamped, and follows the viewport', () => {
  // The same absolute region in a shorter viewport covers less of it.
  const L = regionLayout({ width: 669, height: 700 }, { insets: Z, panelRegion: BOOK_REGION, hinge: BOOK_HINGE });
  assert.deepEqual(L.panel, { x: 0, y: 481, width: 669, height: 219 });
  assert.deepEqual(L.chrome, { top: 0, right: 0, bottom: 229, left: 0 });
});

test('a region in the middle of the page cuts the terminals on its larger side', () => {
  const L = regionLayout({ width: 1000, height: 800 }, { insets: Z, panelRegion: { x: 300, y: 500, width: 400, height: 100 }, hinge: null });
  assert.equal(L.side, 'bottom');
  assert.deepEqual(L.terminal, { x: 0, y: 0, width: 1000, height: 500 });
});

test('layoutVars: inset and panel variables in px', () => {
  const L = regionLayout(BOOK, { insets: Z, panelRegion: BOOK_REGION, hinge: BOOK_HINGE });
  assert.deepEqual(layoutVars(L), {
    '--wt-host-inset-top': '0px', '--wt-host-inset-right': '0px',
    '--wt-host-inset-bottom': '480px', '--wt-host-inset-left': '0px',
    '--wt-panel-x': '0px', '--wt-panel-y': '481px', '--wt-panel-w': '669px', '--wt-panel-h': '470px',
  });
  const off = layoutVars(regionLayout(BOOK, { insets: { top: 5, right: 0, bottom: 0, left: 0 }, panelRegion: null, hinge: null }));
  assert.equal(off['--wt-host-inset-top'], '5px');
  assert.equal(off['--wt-panel-h'], '0px');
});

test('tileGrid: picks the column count with the biggest tiles', () => {
  assert.equal(tileGrid(1, 669, 470).cols, 1);
  // Two tiles in a wide, short band go side by side; in a tall one, stacked.
  assert.equal(tileGrid(2, 669, 300).cols, 2);
  assert.equal(tileGrid(2, 300, 669).cols, 1);
  const g = tileGrid(4, 669, 470);
  assert.equal(g.cols * g.rows >= 4, true);
  assert.equal(g.cols, 2);
  // Never shorter than minH: many tiles scroll instead.
  assert.ok(tileGrid(40, 669, 300, { minH: 90 }).tileH >= 90);
  assert.equal(tileGrid(0, 669, 470).cols, 1);
});

test('panelState: null without a region, none for an empty one, else the name', () => {
  assert.equal(panelState(false, 'sidebar'), null);
  assert.equal(panelState(true, null), 'none');
  assert.equal(panelState(true, 'none'), 'none');
  for (const p of ['sidebar', 'preview', 'expose']) assert.equal(panelState(true, p), p);
});
