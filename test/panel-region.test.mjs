// The panel region's geometry (resources/js/panel-region.js). Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampRect, intersects, regionLayout, layoutVars, tileGrid, panelState,
  blockedLayout, blockedVars, BLOCKED_VARS, BLOCKED_MAX, toolbarVars, TOOLBAR_VARS,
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
    '--ttg-host-inset-top': '0px', '--ttg-host-inset-right': '0px',
    '--ttg-host-inset-bottom': '480px', '--ttg-host-inset-left': '0px',
    '--ttg-panel-x': '0px', '--ttg-panel-y': '481px', '--ttg-panel-w': '669px', '--ttg-panel-h': '470px',
    '--ttg-panel-pad-bottom': '0px',
  });
  const off = layoutVars(regionLayout(BOOK, { insets: { top: 5, right: 0, bottom: 0, left: 0 }, panelRegion: null, hinge: null }));
  assert.equal(off['--ttg-host-inset-top'], '5px');
  assert.equal(off['--ttg-panel-h'], '0px');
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

// ---- blocked rectangles ------------------------------------------------------------

// The closed foldable's cover screen with the app's buttons hidden: 466×562, the camera
// housing in the top-right corner. (Other cut-outs of the same device below.)
const CLOSED = { width: 466, height: 562 };
const CAMERA = { x: 382, y: 0, width: 84, height: 82 };
const blk = (vp, blocked, profile = {}) => blockedLayout(vp, regionLayout(vp, { insets: Z, panelRegion: null, hinge: null, ...profile }), blocked);
// Nothing of the toolbar row or the terminal area under any blocked rectangle, and both
// inside the box.
const inside = (r, b) => r.x >= b.x - 1e-9 && r.y >= b.y - 1e-9 && r.x + r.width <= b.x + b.width + 1e-9 && r.y + r.height <= b.y + b.height + 1e-9;
function assertClear(L, blocked) {
  for (const r of blocked) {
    assert.ok(!intersects(L.terminal, r), `terminal ${JSON.stringify(L.terminal)} misses ${JSON.stringify(r)}`);
    assert.ok(!intersects(L.toolbar, r), `toolbar ${JSON.stringify(L.toolbar)} misses ${JSON.stringify(r)}`);
  }
  assert.ok(!intersects(L.toolbar, L.terminal), 'toolbar and terminal do not overlap');
  assert.ok(inside(L.terminal, L.box) && inside(L.toolbar, L.box));
}

test('blocked: none, or none touching the box, is inactive and the plain layout', () => {
  for (const b of [[], undefined, [{ x: 600, y: 0, width: 10, height: 10 }]]) {
    const L = blk(CLOSED, b);
    assert.equal(L.active, false);
    assert.deepEqual(L.toolbar, { x: 0, y: 0, width: 466, height: 44 });
    assert.deepEqual(L.terminal, { x: 0, y: 44, width: 466, height: 518 });
  }
  // Inside an inset: the insets already keep everything off it.
  const L = blk(CLOSED, [{ x: 0, y: 0, width: 466, height: 30 }], { insets: { top: 30, right: 0, bottom: 0, left: 0 } });
  assert.equal(L.active, false);
  assert.deepEqual(L.blocked, [{ x: 0, y: 0, width: 466, height: 30, toolbar: null, terminal: null }]);
});

test('blocked: the camera at the top right — toolbar beside it, terminal right under it', () => {
  const L = blk(CLOSED, [CAMERA]);
  assert.equal(L.active, true);
  assert.deepEqual(L.toolbar, { x: 0, y: 0, width: 382, height: 82 }, 'the row uses the 382 px left of it, grown to its height');
  assert.deepEqual(L.terminal, { x: 0, y: 82, width: 466, height: 480 }, 'full-width rows from the camera\'s bottom');
  assert.deepEqual(L.blocked, [{ ...CAMERA, toolbar: 'beside', terminal: 'top' }]);
  assertClear(L, [CAMERA]);
  // Against insets.top = 82 (the only way before): toolbar 82–126, terminal from 126.
  const old = blk(CLOSED, [], { insets: { top: 82, right: 0, bottom: 0, left: 0 } });
  assert.equal(old.terminal.y, 126);
  assert.equal(old.terminal.height - L.terminal.height, -44, '44 px more terminal height');
});

test('blocked: the same at the top left', () => {
  const r = { x: 0, y: 0, width: 84, height: 82 };
  const L = blk(CLOSED, [r]);
  assert.deepEqual(L.toolbar, { x: 84, y: 0, width: 382, height: 82 });
  assert.deepEqual(L.terminal, { x: 0, y: 82, width: 466, height: 480 });
  assertClear(L, [r]);
});

test('blocked: a short rectangle in the toolbar row only narrows the row', () => {
  const r = { x: 426, y: 0, width: 40, height: 30 };
  const L = blk(CLOSED, [r]);
  assert.deepEqual(L.toolbar, { x: 0, y: 0, width: 426, height: 44 });
  assert.deepEqual(L.terminal, { x: 0, y: 44, width: 466, height: 518 });
  assert.deepEqual(L.blocked[0].terminal, null);
  assertClear(L, [r]);
});

test('blocked: a cut-out in the middle of the top edge too wide to sit beside — the row goes under it', () => {
  // The inner screen in portrait: 144×82 at the top centre of 466 px leaves 161 px a side.
  const r = { x: 161, y: 0, width: 144, height: 82 };
  const L = blk(CLOSED, [r]);
  assert.deepEqual(L.toolbar, { x: 0, y: 82, width: 466, height: 44 });
  assert.deepEqual(L.terminal, { x: 0, y: 126, width: 466, height: 436 }, 'no better than insets.top = 82, and no worse');
  assert.deepEqual(L.blocked[0].toolbar, 'below');
  assertClear(L, [r]);
  // In a wider view the row keeps the wider side instead.
  const wide = blk({ width: 800, height: 562 }, [{ x: 500, y: 0, width: 144, height: 82 }]);
  assert.deepEqual(wide.toolbar, { x: 0, y: 0, width: 500, height: 82 });
  assert.deepEqual(wide.terminal, { x: 0, y: 82, width: 800, height: 480 });
});

test('blocked: the inner screen\'s camera in landscape (84×124 at the top right)', () => {
  const vp = { width: 562, height: 466 };
  const r = { x: 478, y: 0, width: 84, height: 124 };
  const L = blk(vp, [r]);
  assert.deepEqual(L.toolbar, { x: 0, y: 0, width: 478, height: 44 });
  // Cut from the right (478×422 = 201716) beats cut from the top (562×342 = 192204).
  assert.deepEqual(L.terminal, { x: 0, y: 44, width: 478, height: 422 });
  assert.deepEqual(L.blocked[0].terminal, 'right');
  assertClear(L, [r]);
});

test('blocked: bottom corners and a lens on a side edge cut the terminal area only', () => {
  const br = { x: 429, y: 525, width: 37, height: 37 };
  let L = blk(CLOSED, [br]);
  assert.deepEqual(L.toolbar, { x: 0, y: 0, width: 466, height: 44 });
  assert.deepEqual(L.terminal, { x: 0, y: 44, width: 466, height: 481 });
  assert.equal(L.blocked[0].terminal, 'bottom');
  assertClear(L, [br]);
  const bl = { x: 0, y: 480, width: 84, height: 82 };
  L = blk(CLOSED, [bl]);
  assert.deepEqual(L.terminal, { x: 0, y: 44, width: 466, height: 436 });
  assertClear(L, [bl]);
  const side = { x: 429, y: 200, width: 37, height: 37 };
  L = blk(CLOSED, [side]);
  assert.deepEqual(L.terminal, { x: 0, y: 44, width: 429, height: 518 }, 'narrower beats shorter');
  assert.equal(L.blocked[0].terminal, 'right');
  assertClear(L, [side]);
  const left = { x: 0, y: 200, width: 30, height: 120 };
  L = blk(CLOSED, [left]);
  assert.deepEqual(L.terminal, { x: 30, y: 44, width: 436, height: 518 });
  assert.equal(L.blocked[0].terminal, 'left');
  assertClear(L, [left]);
});

test('blocked: a rectangle in the middle is cut back from the side that keeps the most', () => {
  const r = { x: 200, y: 250, width: 40, height: 40 };
  const L = blk(CLOSED, [r]);
  // below 466×272 > right 226×518 > left 200×518 > above 466×206
  assert.deepEqual(L.terminal, { x: 0, y: 290, width: 466, height: 272 });
  assert.deepEqual(L.toolbar, { x: 0, y: 0, width: 466, height: 44 }, 'the row does not grow into a gap it is not beside');
  assertClear(L, [r]);
});

test('blocked: several at once, every corner', () => {
  const rs = [CAMERA, { x: 0, y: 0, width: 37, height: 37 }, { x: 429, y: 525, width: 37, height: 37 }, { x: 0, y: 525, width: 37, height: 37 }];
  const L = blk(CLOSED, rs);
  assert.deepEqual(L.toolbar, { x: 37, y: 0, width: 345, height: 82 });
  assert.deepEqual(L.terminal, { x: 0, y: 82, width: 466, height: 443 });
  assertClear(L, rs);
});

test('blocked: with insets, a panel region and a hinge', () => {
  // Insets: the box starts inside them, the rectangle is clipped to it.
  let L = blk(CLOSED, [CAMERA], { insets: { top: 10, right: 0, bottom: 20, left: 0 } });
  assert.deepEqual(L.toolbar, { x: 0, y: 10, width: 382, height: 72 });
  assert.deepEqual(L.terminal, { x: 0, y: 82, width: 466, height: 460 });
  // Book pose: one rectangle in the region (nothing to do), one at the top right.
  const BOOKP = { panelRegion: BOOK_REGION, hinge: BOOK_HINGE };
  const inRegion = { x: 600, y: 900, width: 40, height: 40 };
  const onHinge = { x: 300, y: 471, width: 20, height: 10 };
  L = blk(BOOK, [inRegion, onHinge], BOOKP);
  assert.equal(L.active, false, 'in the region or on the hinge: no extra work');
  const cam = { x: 585, y: 0, width: 84, height: 82 };
  L = blk(BOOK, [inRegion, cam], BOOKP);
  assert.deepEqual(L.box, { x: 0, y: 0, width: 669, height: 471 });
  assert.deepEqual(L.toolbar, { x: 0, y: 0, width: 585, height: 82 });
  assert.deepEqual(L.terminal, { x: 0, y: 82, width: 669, height: 389 });
  assertClear(L, [cam]);
  // Laptop pose: the region on the right; a camera at the top right of the left half.
  const cam2 = { x: 400, y: 0, width: 71, height: 60 };
  L = blk(LAPTOP, [cam2], { panelRegion: LAPTOP_REGION, hinge: LAPTOP_HINGE });
  assert.deepEqual(L.toolbar, { x: 0, y: 0, width: 400, height: 60 });
  assert.deepEqual(L.terminal, { x: 0, y: 60, width: 471, height: 609 });
  assertClear(L, [cam2]);
});

test('blocked: clipped to the viewport, at most BLOCKED_MAX', () => {
  const L = blk(CLOSED, [{ x: 400, y: -20, width: 200, height: 102 }]);
  assert.deepEqual(L.blocked, [{ x: 400, y: 0, width: 66, height: 82, toolbar: 'beside', terminal: 'top' }]);
  const many = Array.from({ length: 10 }, (_, i) => ({ x: 0, y: 100 + i * 40, width: 10, height: 10 }));
  assert.equal(blk(CLOSED, many).blocked.length, BLOCKED_MAX);
});

test('blocked: random rectangles never leave a cell or the toolbar under one', () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let n = 0; n < 2000; n++) {
    const vp = { width: 300 + Math.floor(rnd() * 900), height: 300 + Math.floor(rnd() * 700) };
    const rs = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => ({
      x: Math.floor(rnd() * vp.width) - 20, y: Math.floor(rnd() * vp.height) - 20,
      width: 5 + Math.floor(rnd() * 150), height: 5 + Math.floor(rnd() * 150),
    }));
    const L = blk(vp, rs);
    if (L.terminal.width === 0 || L.terminal.height === 0) continue;
    assertClear(L, rs.map((r) => clampRect(r, vp.width, vp.height)).filter(Boolean));
  }
});

test('blockedVars: the terminal area as insets, the row, the body and #app', () => {
  const v = blockedVars(CLOSED, blk(CLOSED, [CAMERA]));
  assert.deepEqual(v, {
    '--ttg-host-inset-top': '0px', '--ttg-host-inset-right': '0px', '--ttg-host-inset-bottom': '0px', '--ttg-host-inset-left': '0px',
    '--ttg-toolbar-h': '82px',
    '--ttg-blk-body-top': '0px', '--ttg-blk-body-right': '0px', '--ttg-blk-body-bottom': '0px', '--ttg-blk-body-left': '0px',
    '--ttg-blk-bar-left': '0px', '--ttg-blk-bar-right': '84px',
    '--ttg-blk-app-top': '0px', '--ttg-blk-app-left': '0px', '--ttg-blk-app-right': '0px',
    '--ttg-blk-top': '82px', '--ttg-blk-right': '0px', '--ttg-blk-left': '0px',
    '--ttg-blk-maxw': '466px', '--ttg-blk-floor': '0px',
  });
  assert.deepEqual(BLOCKED_VARS, Object.keys(v));
  // A middle cut-out: the row stays 44 px; things hung under it start at the terminal.
  const m = blockedVars(CLOSED, blk(CLOSED, [{ x: 200, y: 250, width: 40, height: 40 }]));
  assert.equal(m['--ttg-toolbar-h'], '44px');
  assert.equal(m['--ttg-host-inset-top'], '246px', '44 + 246 = 290, the terminal\'s top');
  assert.equal(m['--ttg-blk-app-top'], '246px');
  const s = blockedVars(CLOSED, blk(CLOSED, [{ x: 429, y: 200, width: 37, height: 37 }]));
  assert.equal(s['--ttg-host-inset-right'], '37px');
  assert.equal(s['--ttg-blk-app-right'], '37px');
  assert.equal(s['--ttg-blk-maxw'], '429px');
});

// ---- the toolbar row in the region (toolbarPlace 'panel') --------------------------

test('toolbarPlace panel: the row is the top of the region, the panel under it, the terminals keep their side', () => {
  const base = { insets: Z, panelRegion: BOOK_REGION, hinge: BOOK_HINGE };
  const without = regionLayout(BOOK, base);
  const L = regionLayout(BOOK, { ...base, toolbarPlace: 'panel' });
  assert.equal(without.toolbar, null);
  assert.deepEqual(L.toolbar, { x: 0, y: 481, width: 669, height: 44 });
  assert.deepEqual(L.panel, { x: 0, y: 525, width: 669, height: 426 });
  assert.deepEqual(L.terminal, without.terminal, 'the terminal rectangle is the same');
  assert.deepEqual(L.chrome, without.chrome);
  assert.equal(L.side, 'bottom');
  assert.ok(noOverlap(L.toolbar, L.terminal) && noOverlap(L.toolbar, L.hinge) && noOverlap(L.toolbar, L.panel));
});

test('toolbarPlace panel, region on the right (book pose): the row spans the region only', () => {
  const L = regionLayout(LAPTOP, { insets: Z, panelRegion: LAPTOP_REGION, hinge: LAPTOP_HINGE, toolbarPlace: 'panel' }, { toolbarH: 40 });
  assert.deepEqual(L.toolbar, { x: 481, y: 0, width: 470, height: 40 });
  assert.deepEqual(L.panel, { x: 481, y: 40, width: 470, height: 629 });
  assert.deepEqual(L.terminal, { x: 0, y: 0, width: 471, height: 669 });
});

test('toolbarPlace panel does nothing without a region, with terminals, or in a region too short for it', () => {
  assert.equal(regionLayout(BOOK, { insets: Z, panelRegion: null, hinge: BOOK_HINGE, toolbarPlace: 'panel' }).toolbar, null);
  assert.equal(regionLayout(BOOK, { insets: Z, panelRegion: BOOK_REGION, hinge: BOOK_HINGE, toolbarPlace: 'terminals' }).toolbar, null);
  assert.equal(regionLayout(BOOK, { insets: Z, panelRegion: BOOK_REGION, hinge: BOOK_HINGE, toolbarPlace: 'bogus' }).toolbar, null);
  const short = regionLayout(BOOK, { insets: Z, panelRegion: { x: 0, y: 900, width: 669, height: 51 }, hinge: null, toolbarPlace: 'panel' });
  assert.equal(short.active, true);
  assert.equal(short.toolbar, null);
  assert.deepEqual(short.panel, { x: 0, y: 900, width: 669, height: 51 });
});

test('toolbarVars: the row, a zero toolbar height for the terminal side, the tray under the row', () => {
  const L = regionLayout(LAPTOP, { insets: Z, panelRegion: { x: 495, y: 0, width: 372, height: 635 }, hinge: LAPTOP_HINGE, toolbarPlace: 'panel' });
  const v = toolbarVars(LAPTOP, L);
  assert.deepEqual(v, {
    '--ttg-bar-x': '495px', '--ttg-bar-y': '0px', '--ttg-bar-w': '372px', '--ttg-bar-h': '44px',
    '--ttg-toolbar-h': '0px',
    '--ttg-tray-top': '44px', '--ttg-tray-right': '84px', '--ttg-tray-maxw': '372px', '--ttg-tray-maxh': '575px',
  });
  assert.deepEqual(Object.keys(v), [...TOOLBAR_VARS]);
  assert.equal(toolbarVars(LAPTOP, regionLayout(LAPTOP, { insets: Z, panelRegion: LAPTOP_REGION, hinge: null })), null);
});

test('a region run down into the bottom inset: the panel fills it, its content keeps above it', () => {
  const L = regionLayout(BOOK, { insets: { top: 82, right: 0, bottom: 34, left: 0 }, panelRegion: { x: 0, y: 496, width: 585, height: 455 }, hinge: BOOK_HINGE });
  assert.deepEqual(L.panel, { x: 0, y: 496, width: 585, height: 455 }, 'to the screen edge');
  assert.equal(L.padBottom, 34);
  assert.equal(layoutVars(L)['--ttg-panel-pad-bottom'], '34px');
  const inside = regionLayout(BOOK, { insets: { top: 82, right: 0, bottom: 34, left: 0 }, panelRegion: { x: 0, y: 496, width: 585, height: 421 }, hinge: BOOK_HINGE });
  assert.equal(inside.padBottom, 0, 'a region kept above the inset: nothing (as before)');
  const withRow = regionLayout(BOOK, { insets: { top: 0, right: 0, bottom: 34, left: 0 }, panelRegion: { x: 0, y: 496, width: 585, height: 455 }, hinge: BOOK_HINGE, toolbarPlace: 'panel' });
  assert.equal(withRow.padBottom, 34, 'also under the toolbar row');
});

// ---- the toolbar row across a side-by-side split (toolbarPlace 'span') -------------

test('toolbarPlace span, region on the right: the row is the inset box\'s top, full width; terminals, hinge and panel start under it', () => {
  const base = { insets: Z, panelRegion: LAPTOP_REGION, hinge: LAPTOP_HINGE };
  const L = regionLayout(LAPTOP, { ...base, toolbarPlace: 'span' });
  assert.equal(L.toolbarPlace, 'span');
  assert.deepEqual(L.toolbar, { x: 0, y: 0, width: 951, height: 44 }, 'across both halves and the hinge');
  assert.deepEqual(L.terminal, { x: 0, y: 44, width: 471, height: 625 });
  assert.deepEqual(L.panel, { x: 481, y: 44, width: 470, height: 625 });
  assert.deepEqual(L.hinge, { x: 471, y: 44, width: 10, height: 625 }, 'the hinge is empty under the row');
  assert.deepEqual(L.chrome, { top: 44, left: 0, right: 480, bottom: 0 });
  assert.equal(L.side, 'right');
  assert.ok(noOverlap(L.toolbar, L.terminal) && noOverlap(L.toolbar, L.panel) && noOverlap(L.toolbar, L.hinge));
  assert.ok(noOverlap(L.terminal, L.panel) && noOverlap(L.terminal, L.hinge));
});

test('toolbarPlace span, region on the left, with insets: the row keeps inside the insets', () => {
  const ins = { top: 20, right: 10, bottom: 34, left: 30 };
  const L = regionLayout(LAPTOP, { insets: ins, panelRegion: { x: 0, y: 0, width: 470, height: 669 }, hinge: { x: 470, y: 0, width: 10, height: 669 }, toolbarPlace: 'span' });
  assert.equal(L.side, 'left');
  assert.deepEqual(L.toolbar, { x: 30, y: 20, width: 911, height: 44 });
  assert.deepEqual(L.terminal, { x: 480, y: 64, width: 461, height: 571 });
  assert.deepEqual(L.panel, { x: 0, y: 64, width: 470, height: 605 }, 'the region less the part above the row\'s bottom');
  assert.equal(L.padBottom, 34);
});

test('toolbarPlace span behaves as terminals with the region above or below, without a region, or a blocked rectangle in the row', () => {
  const book = { insets: Z, panelRegion: BOOK_REGION, hinge: BOOK_HINGE };
  const asTerm = regionLayout(BOOK, { ...book, toolbarPlace: 'terminals' });
  const span = regionLayout(BOOK, { ...book, toolbarPlace: 'span' });
  assert.equal(span.toolbar, null);
  assert.equal(span.toolbarPlace, null);
  assert.deepEqual(span, asTerm, 'exactly the terminals layout');
  assert.equal(regionLayout(LAPTOP, { insets: Z, panelRegion: null, hinge: LAPTOP_HINGE, toolbarPlace: 'span' }).toolbar, null);
  const cam = regionLayout(LAPTOP, { insets: Z, panelRegion: LAPTOP_REGION, hinge: LAPTOP_HINGE, toolbarPlace: 'span', blocked: [{ x: 867, y: 0, width: 84, height: 82 }] });
  assert.equal(cam.toolbar, null, 'a camera in the row: the row stays with the terminals');
  const low = regionLayout(LAPTOP, { insets: Z, panelRegion: { x: 481, y: 0, width: 470, height: 60 }, hinge: null, toolbarPlace: 'span' });
  assert.equal(low.toolbar, null, 'a region that would keep less than a row under it');
});

test('toolbarVars with span: the row, the tray under its right end, the menu down to the lower bottom', () => {
  const L = regionLayout(LAPTOP, { insets: { top: 0, right: 0, bottom: 0, left: 0 }, panelRegion: { x: 481, y: 0, width: 470, height: 600 }, hinge: LAPTOP_HINGE, toolbarPlace: 'span' });
  const v = toolbarVars(LAPTOP, L);
  assert.equal(v['--ttg-bar-x'], '0px');
  assert.equal(v['--ttg-bar-w'], '951px');
  assert.equal(v['--ttg-toolbar-h'], '0px');
  assert.equal(v['--ttg-tray-top'], '44px');
  assert.equal(v['--ttg-tray-right'], '0px');
  assert.equal(v['--ttg-tray-maxh'], `${669 - 44 - 16}px`, 'the terminal side reaches lower than the region');
});

test('toolbarHidden: no row in the region or across the split; the panel or the terminals have its room', () => {
  const p = regionLayout(BOOK, { insets: Z, panelRegion: BOOK_REGION, hinge: BOOK_HINGE, toolbarPlace: 'panel', toolbarHidden: true });
  assert.equal(p.toolbar, null);
  assert.deepEqual(p.panel, BOOK_REGION);
  const s = regionLayout(LAPTOP, { insets: Z, panelRegion: LAPTOP_REGION, hinge: LAPTOP_HINGE, toolbarPlace: 'span', toolbarHidden: true });
  assert.equal(s.toolbar, null);
  assert.deepEqual(s.terminal, { x: 0, y: 0, width: 471, height: 669 });
  assert.deepEqual(s.panel, LAPTOP_REGION);
});

test('panelOverlay: the panel is the rectangle given, over the terminals, which keep the layout they had', () => {
  const book = { insets: Z, panelRegion: BOOK_REGION, hinge: BOOK_HINGE };
  const before = regionLayout(BOOK, book);
  const top = { x: 0, y: 0, width: 669, height: 471 };
  const L = regionLayout(BOOK, { ...book, panelRegion: top, panelOverlay: true }, { keep: before });
  assert.equal(L.overlay, true);
  assert.deepEqual(L.panel, top);
  assert.deepEqual(L.terminal, before.terminal, 'not cut by the top rectangle: as before');
  assert.deepEqual(L.chrome, before.chrome);
  const fresh = regionLayout(BOOK, { ...book, panelRegion: top, panelOverlay: true });
  assert.deepEqual(fresh.terminal, { x: 0, y: 0, width: 669, height: 951 }, 'nothing kept: the inset box, uncut');
  const row = regionLayout(BOOK, { ...book, panelRegion: top, panelOverlay: true, toolbarPlace: 'panel' }, { keep: before });
  assert.deepEqual(row.toolbar, { x: 0, y: 0, width: 669, height: 44 }, 'the row goes with the region');
  assert.deepEqual(row.panel, { x: 0, y: 44, width: 669, height: 427 });
  const hid = regionLayout(BOOK, { ...book, panelRegion: top, panelOverlay: true, toolbarPlace: 'panel', toolbarHidden: true }, { keep: before });
  assert.equal(hid.toolbar, null);
});
