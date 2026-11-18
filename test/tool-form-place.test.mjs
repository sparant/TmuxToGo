// A tool's form as its own surface (menu-place.js formLayout, tool-form.js): always
// wholly inside what can be seen — a sheet on a narrow area or with no anchor, a popup
// beside the tray button on a wide one; never taller than the area.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { menuArea, formLayout, FORM_MAX_W, SHEET_BELOW_W } from '../resources/js/menu-place.js';

const inside = (b, a) => b.left >= a.left - 0.5 && b.top >= a.top - 0.5
  && b.left + b.width <= a.right + 0.5 && b.top + b.height <= a.bottom + 0.5;

// The configurations the item-menu sweep uses (phone closed/open, both orientations,
// the keyboard up, a camera, a desktop).
const CASES = [
  ['closed portrait', { viewport: { width: 382, height: 678 } }],
  ['closed portrait, keyboard up', { viewport: { width: 382, height: 678 }, visual: { left: 0, top: 0, width: 382, height: 330 } }],
  ['closed landscape', { viewport: { width: 678, height: 340 } }],
  ['closed landscape, keyboard up', { viewport: { width: 678, height: 340 }, visual: { left: 0, top: 0, width: 678, height: 150 } }],
  ['open portrait, camera', { viewport: { width: 769, height: 832 }, blocked: [{ x: 525, y: 0, width: 144, height: 82 }] }],
  ['open landscape, insets', { viewport: { width: 1150, height: 520 }, insets: { top: 0, bottom: 44, left: 0, right: 60 } }],
  ['desktop', { viewport: { width: 1440, height: 900 } }],
];

test('a form without an anchor (a host listed the tools) is a sheet at the bottom, inside the area, for every size', () => {
  for (const [name, geo] of CASES) {
    const area = menuArea(geo);
    for (const height of [0, 120, 420, 2000]) {
      const b = formLayout({ area, height, wantW: 440 });
      assert.equal(b.mode, 'sheet', name);
      assert.ok(inside(b, area), `${name} h${height}: ${JSON.stringify(b)} in ${JSON.stringify(area)}`);
      assert.ok(b.width <= FORM_MAX_W);
      assert.equal(Math.round(b.top + b.height), Math.round(area.bottom), `${name}: its bottom on the area's bottom`);
      assert.ok(b.height <= area.height + 0.5, `${name}: never taller than the area (the form scrolls inside)`);
    }
  }
});

test('anchored by a tray button: a popup where the area is wide, a sheet where it is narrow', () => {
  const wide = menuArea({ viewport: { width: 1440, height: 900 } });
  const btn = { left: 1200, top: 6, right: 1232, bottom: 38, width: 32, height: 32 };
  const p = formLayout({ area: wide, anchor: btn, height: 400, wantW: 440 });
  assert.equal(p.mode, 'anchored');
  assert.ok(inside(p, wide));
  assert.ok(p.top >= btn.bottom, 'below its button');
  assert.equal(p.left + p.width, btn.right, 'right edges aligned');
  const narrow = menuArea({ viewport: { width: SHEET_BELOW_W - 10, height: 700 } });
  assert.equal(formLayout({ area: narrow, anchor: btn, height: 300 }).mode, 'sheet');
});

test('an anchored popup with no room below goes above, and is clamped in', () => {
  const area = menuArea({ viewport: { width: 1200, height: 600 } });
  const btn = { left: 100, top: 540, right: 132, bottom: 572, width: 32, height: 32 };
  const p = formLayout({ area, anchor: btn, height: 300, wantW: 300 });
  assert.ok(p.top + p.height <= btn.top, JSON.stringify(p));
  assert.ok(inside(p, area));
});
