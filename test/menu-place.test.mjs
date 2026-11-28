// Item menu placement (resources/js/menu-place.js): always wholly inside what can be seen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  menuArea, menuLayout, largestFree, overlaps, menuHeight, MENU_MARGIN, SHEET_MAX_W, ROW_H, HEAD_H,
} from '../resources/js/menu-place.js';

const inside = (b, a) => b.left >= a.left - 0.5 && b.top >= a.top - 0.5
  && b.left + b.width <= a.right + 0.5 && b.top + b.height <= a.bottom + 0.5;

test('menuArea: the viewport minus the margin', () => {
  const a = menuArea({ viewport: { width: 382, height: 678 } });
  assert.deepEqual([a.left, a.top, a.right, a.bottom], [MENU_MARGIN, MENU_MARGIN, 382 - MENU_MARGIN, 678 - MENU_MARGIN]);
});

test('menuArea: the keyboard (visual viewport) and the host insets take their part', () => {
  const a = menuArea({ viewport: { width: 382, height: 678 }, visual: { left: 0, top: 0, width: 382, height: 300 }, insets: { top: 20, bottom: 0, left: 0, right: 0 } });
  assert.equal(a.top, 20 + MENU_MARGIN);
  assert.equal(a.bottom, 300 - MENU_MARGIN);
});

test('menuArea: a blocked rectangle (a camera) is avoided — the largest free part is used', () => {
  const cam = { x: 382, y: 0, width: 84, height: 82 };
  const a = menuArea({ viewport: { width: 466, height: 678 }, blocked: [cam] });
  assert.ok(!overlaps(a, { left: 382, top: 0, right: 466, bottom: 82 }), JSON.stringify(a));
  assert.ok(a.width * a.height > 300 * 500);
});

test('largestFree: no blockers is the area; a blocker across the middle leaves the bigger half', () => {
  const area = { left: 0, top: 0, right: 400, bottom: 600, width: 400, height: 600 };
  assert.deepEqual(largestFree(area, []), area);
  const r = largestFree(area, [{ x: 0, y: 200, width: 400, height: 20 }]);
  assert.deepEqual([r.top, r.bottom], [220, 600]);
});

test('menuLayout: a narrow area gets a sheet along the bottom, full width up to the max', () => {
  const area = menuArea({ viewport: { width: 382, height: 678 } });
  const b = menuLayout({ area, anchor: { left: 330, top: 100, right: 370, bottom: 140 }, rows: 3 });
  assert.equal(b.mode, 'sheet');
  assert.ok(inside(b, area));
  assert.equal(b.width, Math.min(area.width, SHEET_MAX_W));
  assert.equal(b.top + b.height, area.bottom);
});

test('menuLayout: a wide area anchors by the "⋯", flipping above near the bottom, clamped inside', () => {
  const area = menuArea({ viewport: { width: 1280, height: 800 } });
  const below = menuLayout({ area, anchor: { left: 1250, top: 100, right: 1275, bottom: 120 }, rows: 3 });
  assert.equal(below.mode, 'anchored');
  assert.ok(below.top >= 120 && inside(below, area), JSON.stringify(below));
  const above = menuLayout({ area, anchor: { left: 600, top: 760, right: 625, bottom: 780 }, rows: 3 });
  assert.ok(above.top + above.height <= 760 && inside(above, area), JSON.stringify(above));
  const off = menuLayout({ area, anchor: { left: -200, top: 300, right: -180, bottom: 320 }, rows: 3 });
  assert.ok(inside(off, area), 'an anchor off screen still gives a menu on screen');
});

test('menuLayout: a short area (landscape, keyboard up) gets a compact grid that fits', () => {
  const area = menuArea({ viewport: { width: 678, height: 382 }, visual: { left: 0, top: 0, width: 678, height: 170 } });
  const b = menuLayout({ area, anchor: { left: 600, top: 20, right: 640, bottom: 60 }, rows: 3 });
  assert.equal(b.mode, 'compact');
  assert.ok(b.cols >= 2);
  assert.ok(inside(b, area));
  assert.ok(menuHeight(3, b.cols) <= area.height, `${menuHeight(3, b.cols)} > ${area.height}`);
});

test('menuLayout: never larger than the area, whatever the rows — they scroll inside', () => {
  for (const [w, h] of [[382, 678], [678, 382], [190, 678], [382, 160], [160, 160], [1280, 120]]) {
    const area = menuArea({ viewport: { width: w, height: h } });
    for (const rows of [1, 3, 8, 21]) {
      const b = menuLayout({ area, anchor: { left: w - 40, top: 10, right: w - 4, bottom: 50 }, rows });
      assert.ok(inside(b, area), `${w}×${h} rows=${rows} ${JSON.stringify(b)} in ${JSON.stringify(area)}`);
      assert.ok(b.height >= Math.min(area.height, HEAD_H + ROW_H) - 1, 'room for the header and a row when there is any');
    }
  }
});

test('menuLayout: no anchor (it scrolled away) is a sheet', () => {
  const area = menuArea({ viewport: { width: 1280, height: 800 } });
  assert.equal(menuLayout({ area, anchor: null, rows: 2 }).mode, 'sheet');
});

test('menuArea: a keyboard both in the visual viewport and the bottom inset counts once', () => {
  // The iPhone app's closed portrait with its keyboard up (2026-11-27): layout 466x678, the
  // visual viewport 466x361, the app's insets 0/84/317/0 (the bottom one is the same keyboard).
  const a = menuArea({ viewport: { width: 466, height: 678 }, visual: { left: 0, top: 0, width: 466, height: 361 }, insets: { top: 0, right: 84, bottom: 317, left: 0 } });
  assert.deepEqual([a.left, a.top, a.right, a.bottom], [8, 8, 374, 353]);
});
