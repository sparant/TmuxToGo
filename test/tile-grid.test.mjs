// Unit tests for tile-grid.js — the one rule set every tile surface uses (item 233):
// the flow along the long side, the page grid, pagination with repeated headers, the
// gesture machine (tap modes, one hold, the lift rule per surface kind, the edge page
// step on both axes, the flick), the keyboard cursor and the per-surface defaults.
// Run with `node --test test/`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  flowAxis, pageGrid, PER_PAGE_TAB_MIN, paginate, flatSections, pageTiles, pageOf, pageKeepingIn, liveIds,
  Gesture, EdgeStep, HOLD_MS, SLOP_PX, flickIntent, cursorMove, dotsModel, dotAt, wheelPan,
  SURFACES, surfaceSettings, DOTS_BAND, DOTS_COMPACT_BAND, DOTS_REACH, dotsCompact, HEADER_H, MIN_TILE_H, tileBox, pageAt, tileGrid,
  gridShape, listExtent, selectsOnTap, slideIntent, pageStep,
} from '../resources/js/tile-grid.js';

// The audit's pose boxes (plan-artifacts/tile-grid-233/audit.md): the surface's box and
// the window it is in.
const POSES = {
  closed: { width: 382, height: 678, viewWidth: 382, viewHeight: 678 },
  closedLand: { width: 678, height: 382, viewWidth: 678, viewHeight: 382 },
  book: { width: 440, height: 635, viewWidth: 890, viewHeight: 635 },
  propped: { width: 585, height: 421, viewWidth: 585, viewHeight: 852 },
  desktop: { width: 1400, height: 900, viewWidth: 1400, viewHeight: 900 },
  desktopRegion: { width: 600, height: 900, viewWidth: 1400, viewHeight: 900 },
};

// ---- the flow ---------------------------------------------------------------------

test('flowAxis: auto follows the long side (Q1), so a wide panel half pages sideways', () => {
  assert.equal(flowAxis({ role: 'panel' }, POSES.closed), 'y');
  assert.equal(flowAxis({ role: 'panel' }, POSES.book), 'y');
  assert.equal(flowAxis({ role: 'panel' }, POSES.propped), 'x');
  assert.equal(flowAxis({ role: 'panel' }, POSES.desktop), 'x');
  assert.equal(flowAxis({ role: 'bar' }, { width: 900, height: 120 }), 'x');
  assert.equal(flowAxis({ role: 'bar' }, { width: 120, height: 600 }), 'y', 'a bar docked on a side runs down');
});

test('flowAxis: a set flow wins; a tie or an unmeasured box goes by role', () => {
  assert.equal(flowAxis({ flow: 'x', role: 'panel' }, POSES.closed), 'x');
  assert.equal(flowAxis({ flow: 'y', role: 'bar' }, { width: 900, height: 100 }), 'y');
  assert.equal(flowAxis({ role: 'panel' }, { width: 400, height: 400 }), 'y');
  assert.equal(flowAxis({ role: 'bar' }, { width: 400, height: 400 }), 'x');
  assert.equal(flowAxis({ role: 'panel' }, {}), 'y');
  assert.equal(flowAxis({ role: 'bar' }, {}), 'x');
});

// ---- the page grid ----------------------------------------------------------------

test('pageGrid adaptive: the shape is Exposé\'s by the area, the cells fixed', () => {
  assert.deepEqual([pageGrid({}, POSES.closed).cols, pageGrid({}, POSES.closed).rows], [2, 2]);
  assert.deepEqual([pageGrid({}, POSES.book).cols, pageGrid({}, POSES.book).rows], [2, 3]);
  assert.deepEqual([pageGrid({}, POSES.propped).cols, pageGrid({}, POSES.propped).rows], [3, 2]);
  assert.deepEqual([pageGrid({}, POSES.desktop).cols, pageGrid({}, POSES.desktop).rows], [3, 3]);
  assert.deepEqual([pageGrid({ grid: 2 }, POSES.desktop).cols, pageGrid({ grid: 2 }, POSES.desktop).rows], [2, 2]);
});

test('pageGrid adaptive: shapeBox reads the shape from another box (Exposé\'s whole overlay)', () => {
  // The propped region less Exposé's header: the container alone reads as a small half (2×2);
  // the overlay's box (585×421) is Exposé's 3×2, as before.
  const inner = { width: 565, height: 367, viewWidth: 669, viewHeight: 951 };
  assert.deepEqual([pageGrid({}, inner).cols, pageGrid({}, inner).rows], [2, 2]);
  const g = pageGrid({}, { ...inner, shapeBox: { width: 585, height: 421 } });
  assert.deepEqual([g.cols, g.rows], [3, 2]);
  assert.equal(g.pageW, 565, 'the pages are the container\'s');
  // The keyboard picked through the shape box takes no room off the pages again.
  const kb = pageGrid({ flow: 'x' }, { ...POSES.desktop, shapeBox: { ...POSES.desktop, covered: 400 } });
  assert.deepEqual([kb.cols, kb.rows], [3, 2]);
  assert.ok(kb.pad * 2 + kb.rows * kb.tileH + (kb.rows - 1) * kb.gap > kb.pageH - 400, 'the whole page is used');
});

test('pageGrid: y flow puts the dots beside the pages (the width loses the band)', () => {
  const g = pageGrid({ role: 'panel' }, POSES.closed);
  assert.equal(g.axis, 'y');
  assert.equal(g.pageW, 382 - DOTS_BAND);
  assert.equal(g.pageH, 678);
  const x = pageGrid({ role: 'panel' }, POSES.propped);
  assert.equal(x.axis, 'x');
  assert.equal(x.pageW, 585);
  // The propped panel half is a short box: the compact strip (item 260).
  assert.equal(x.pageH, 421 - DOTS_COMPACT_BAND);
  const none = pageGrid({ role: 'panel', dots: false }, POSES.closed);
  assert.equal(none.pageW, 382);
});

test('pageGrid: the keyboard rules folded into one (cover, then MIN_TILE_H)', () => {
  // The open window with the keyboard over its lower part: Exposé's 3×2.
  const kb = pageGrid({ flow: 'x' }, { ...POSES.desktop, covered: 400 });
  assert.deepEqual([kb.cols, kb.rows], [3, 2]);
  assert.deepEqual(gridShape(3, { ...POSES.desktop, covered: 400 }), { cols: 3, rows: 2 });
  // The closed phone in landscape with the keyboard: what is visible keeps one row whole.
  const land = pageGrid({ flow: 'x' }, { ...POSES.closedLand, covered: 250 });
  assert.equal(land.rows, 1);
  assert.ok(land.tileH >= MIN_TILE_H || land.tileH > 0);
  // Tiles stay above the keyboard: rows × tileH + gaps fit in the visible page.
  assert.ok(land.pad * 2 + land.rows * land.tileH + (land.rows - 1) * land.gap <= land.pageH - 250);
});

test('pageGrid { size: 6 } with Last used\'s 28 px strip reproduces its _measure', () => {
  for (const [name, b] of Object.entries(POSES)) {
    const w = b.width, h = b.height;
    const t = tileGrid(6, w - 16, h - 28 - 16, { gap: 8 });
    const g = pageGrid({ flow: 'x', shape: { size: 6 }, dotsBand: 28, dotsCompact: false }, b);
    assert.deepEqual([g.cols, g.rows, g.tileW, g.tileH, g.pageW], [t.cols, t.rows, Math.floor(t.tileW), Math.floor(t.tileH), w], name);
  }
});

test('pageGrid rows: fixed-height rows fill the page, header band reserved', () => {
  const g = pageGrid({ flow: 'y', shape: 'rows', rowH: 44, dots: false }, { width: 300, height: 500 });
  assert.equal(g.cols, 1);
  assert.equal(g.tileH, 44);
  assert.equal(g.rows, Math.floor((500 - 16 + 8) / 52));
  const h = pageGrid({ flow: 'y', shape: 'rows', rowH: 44, dots: false, headerH: 28 }, { width: 300, height: 500 });
  assert.equal(h.rows, Math.floor((500 - 16 - 36 + 8) / 52));
  const two = pageGrid({ flow: 'y', shape: 'rows', cols: 2, dots: false }, { width: 600, height: 500 });
  assert.equal(two.tileW, Math.floor((600 - 16 - 8) / 2));
});

test('pageGrid bar / tabs: one line along the flow', () => {
  const bar = pageGrid({ role: 'bar', shape: 'bar', dots: false }, { width: 900, height: 116 });
  assert.deepEqual([bar.axis, bar.rows, bar.tileH, bar.tileW], ['x', 1, 100, 160]);
  assert.equal(bar.cols, Math.floor((900 - 16 + 8) / 168));
  const side = pageGrid({ role: 'bar', shape: 'bar', dots: false }, { width: 176, height: 700 });
  assert.deepEqual([side.axis, side.cols, side.tileW, side.tileH], ['y', 1, 160, 100]);
  const tabs = pageGrid({ role: 'bar', flow: 'x', shape: 'tabs', tabW: 120, dots: false }, { width: 500, height: 40 });
  assert.deepEqual([tabs.rows, tabs.tileW, tabs.cols], [1, 120, Math.floor((500 - 16 + 8) / 128)]);
  // tabMin: as many tabs of at least tabMin as fit share the page's width (the strip).
  const strip = pageGrid({ ...SURFACES.recents }, { width: 366, height: 44 });
  assert.deepEqual([strip.axis, strip.rows, strip.cols, strip.tileW, strip.tileH, strip.dotsBand], ['x', 1, 3, 116, 36, 0]);
  const used = strip.cols * strip.tileW + (strip.cols - 1) * strip.gap + 2 * strip.pad;
  assert.ok(used <= 366 && used > 366 - strip.cols, `the tabs fill the page (${used} of 366)`);
  const narrow = pageGrid({ ...SURFACES.recents }, { width: 150, height: 44 });
  assert.deepEqual([narrow.cols, narrow.tileW], [1, 142]);
});

test('pageGrid: tile size is the same for 1 item or N (the box alone decides)', () => {
  const a = pageGrid({}, POSES.book), b = pageGrid({}, POSES.book);
  assert.deepEqual(a, b);
  const one = paginate(flatSections(['@1']), a);
  const many = paginate(flatSections(Array.from({ length: 20 }, (_, i) => `@${i}`)), a);
  assert.equal(pageTiles(one)[0].width, pageTiles(many)[19].width);
  assert.equal(pageTiles(one)[0].height, pageTiles(many)[19].height);
});

// ---- pagination ------------------------------------------------------------------

const GRID = { cols: 2, rows: 3, tileW: 100, tileH: 60, pageW: 224, pageH: 16 + 3 * 60 + 2 * 8, gap: 8, pad: 8, headerH: 0 };
const ids = (n, p = '@') => Array.from({ length: n }, (_, i) => `${p}${i}`);

test('paginate: a flat list has no header band, pages of cols × rows, reading order', () => {
  const pages = paginate(flatSections(ids(13)), GRID);
  assert.equal(pages.length, 3);
  assert.ok(pages.every((p) => p.items.every((it) => it.kind === 'tile')));
  assert.deepEqual(pages.map((p) => p.items.length), [6, 6, 1]);
  const t = pageTiles(pages);
  assert.deepEqual(t.map((x) => x.n), ids(13).map((_, i) => i));
  assert.deepEqual([t[0].x, t[0].y, t[1].x, t[2].y], [8, 8, 116, 76]);
  // Matches the flat page arithmetic.
  for (let i = 0; i < 13; i++) {
    const b = tileBox(i, GRID, 6);
    assert.deepEqual([t[i].page, t[i].row, t[i].col, t[i].x + t[i].page * GRID.pageW, t[i].y], [b.page, b.row, b.col, b.x, b.y]);
  }
});

test('paginate: a section spanning three pages repeats its header at the top of each', () => {
  const g = { ...GRID, headerH: 28, pageH: 16 + 28 + 8 + 3 * 60 + 2 * 8 };
  const pages = paginate([{ key: 'main', title: 'main', items: ids(16) }], g);
  assert.equal(pages.length, 3);
  for (const [i, p] of pages.entries()) {
    assert.equal(p.items[0].kind, 'header', `page ${i} starts with the header`);
    assert.equal(p.items[0].section, 'main');
    assert.equal(p.items[0].cont, i > 0);
    assert.equal(p.items.filter((it) => it.kind === 'header').length, 1);
  }
  assert.deepEqual(pages.map((p) => p.items.filter((it) => it.kind === 'tile').length), [6, 6, 4]);
  assert.equal(pages[1].items[1].y, 8 + 28 + 8, 'tiles start under the band');
});

test('paginate: an empty section is dropped; a header never ends a page alone', () => {
  const g = { ...GRID, headerH: 28, pageH: 16 + 28 + 8 + 3 * 60 + 2 * 8 };
  const pages = paginate([
    { key: 'a', title: 'a', items: ids(4, 'a') },   // header + 2 rows
    { key: 'gone', title: 'gone', items: [] },
    { key: 'b', title: 'b', items: ids(3, 'b') },   // header + row fits? 8+28+8+60+8+60+8 = 180, + 36 + 60 = 276 > 260
  ], g);
  assert.ok(!pages.some((p) => p.items.some((it) => it.section === 'gone')));
  assert.equal(pages.length, 2);
  assert.deepEqual(pages[0].items.map((it) => it.kind), ['header', 'tile', 'tile', 'tile', 'tile']);
  assert.equal(pages[1].items[0].kind, 'header');
  assert.equal(pages[1].items[0].section, 'b');
  assert.equal(pages[1].items[0].cont, false);
});

test('paginate liftHead (item 249): the header opening a page goes to page.head, taking no room', () => {
  // Three rows fit with no band: 8 + 3 * 60 + 2 * 8 + 8.
  const g = { ...GRID, headerH: 0, pageH: 16 + 3 * 60 + 2 * 8 };
  const pages = paginate([{ key: 'main', title: 'main', items: ids(16) }], g, { headerH: 28, liftHead: true });
  assert.equal(pages.length, 3);
  for (const [i, p] of pages.entries()) {
    assert.deepEqual(p.head, { section: 'main', title: 'main', cont: i > 0 }, `page ${i} carries its heading`);
    assert.ok(p.items.every((it) => it.kind === 'tile'), 'no band drawn on the page');
    assert.equal(p.items[0].y, 8, 'tiles start at the page top');
  }
  assert.deepEqual(pages.map((p) => p.items.length), [6, 6, 4]);
  // Without the lift the same sections draw a band per page and keep page.head unset.
  const plain = paginate([{ key: 'main', title: 'main', items: ids(4) }], { ...GRID, headerH: 28, pageH: 400 });
  assert.equal(plain[0].head, undefined);
  assert.equal(plain[0].items[0].kind, 'header');
});

test('paginate liftHead: a section starting lower on a page still draws its band there', () => {
  const g = { ...GRID, headerH: 0, pageH: 400 };
  const pages = paginate([{ key: 'a', title: 'a', items: ids(1, 'a') }, { key: 'b', title: 'b', items: ids(3, 'b') }], g, { headerH: 28, liftHead: true });
  assert.equal(pages.length, 1);
  assert.deepEqual(pages[0].head, { section: 'a', title: 'a', cont: false });
  assert.deepEqual(pages[0].items.map((it) => it.kind + (it.kind === 'tile' ? it.col : '')), ['tile0', 'header', 'tile0', 'tile1', 'tile0']);
  assert.equal(pages[0].items[1].section, 'b');
});

test('paginate: two short sections share a page, each with its own header, new row each', () => {
  const g = { ...GRID, headerH: 28, pageH: 400 };
  const pages = paginate([{ key: 'a', title: 'a', items: ids(1, 'a') }, { key: 'b', title: 'b', items: ids(3, 'b') }], g);
  assert.equal(pages.length, 1);
  assert.deepEqual(pages[0].items.map((it) => it.kind + (it.kind === 'tile' ? it.col : '')), ['header', 'tile0', 'header', 'tile0', 'tile1', 'tile0']);
});

test('paginate: a page too small for a row still takes one (progress, no loop)', () => {
  const pages = paginate(flatSections(ids(3)), { ...GRID, pageH: 10, cols: 1 });
  assert.equal(pages.length, 3);
});

test('paginate on x and y: the same pages (the axis only places the pages)', () => {
  const a = paginate(flatSections(ids(9)), { ...GRID, axis: 'x' });
  const b = paginate(flatSections(ids(9)), { ...GRID, axis: 'y' });
  assert.deepEqual(a, b);
});

test('pageOf, pageKeepingIn, liveIds', () => {
  const old = paginate(flatSections(ids(20)), GRID);                       // 6 a page
  const wide = paginate(flatSections(ids(20)), { ...GRID, cols: 3 });      // 9 a page
  assert.equal(pageOf(old, '@13'), 2);
  assert.equal(pageOf(old, 'nope'), -1);
  assert.equal(pageKeepingIn(old, 2, wide), 1, '@12, first on old page 2, is on new page 1');
  assert.equal(pageKeepingIn(old, 9, wide), 2, 'an old page past the end clamps');
  assert.deepEqual(liveIds(old, 0), ids(12));
  assert.equal(liveIds(old, 2).length, 6 + 6 + 2);
});

// ---- dots and wheel ------------------------------------------------------------

test('dotsModel: one per page, the shown lit, none for one page', () => {
  assert.deepEqual(dotsModel(1, 0), []);
  const d = dotsModel(3, 1);
  assert.deepEqual(d.map((x) => x.on), [false, true, false]);
  assert.equal(d[2].label, 'Page 3 of 3');
});

test('dotAt: the dot under a point along a centred strip', () => {
  // 3 dots of 18 with gap 4 = 62 px centred in 0..200 → start 69.
  assert.equal(dotAt(70, 0, 200, 3), 0);
  assert.equal(dotAt(69 + 22 + 5, 0, 200, 3), 1);
  assert.equal(dotAt(69 + 18 + 2, 0, 200, 3), -1, 'the gap');
  assert.equal(dotAt(10, 0, 200, 3), -1);
  assert.equal(dotAt(100, 0, 200, 1), -1);
});

test('wheelPan: the wheel turns the pages along the flow axis', () => {
  assert.equal(wheelPan({ deltaY: 120 }, 'y'), 120);
  assert.equal(wheelPan({ deltaY: 120 }, 'x'), 120, 'a plain wheel pans sideways pages');
  assert.equal(wheelPan({ deltaX: -40, deltaY: 5 }, 'x'), -40);
  assert.equal(pageAt(300, 280, 20, 6), 1);
});

// ---- the gesture ---------------------------------------------------------------

test('Gesture: one hold time (300 ms) and slop', () => {
  assert.equal(HOLD_MS, 300);
  assert.equal(SLOP_PX, 10);
  const g = new Gesture();
  g.down(0, 0, 0);
  assert.equal(g.hold(), true, 'the timer firing is the hold: no clock re-check (item 259)');
  assert.equal(g.scrubbing, true);
});

test('Gesture.hold (item 259): only a press still pressed becomes a scrub', () => {
  const lifted = new Gesture(); lifted.down(0, 0, 0); lifted.lift('', 10);
  assert.equal(lifted.hold(), false, 'after the lift');
  const panned = new Gesture({ axis: 'y' }); panned.down(0, 0, 0); panned.move(0, 40, 50);
  assert.equal(panned.state, 'panning');
  assert.equal(panned.hold(), false, 'after a pan');
  const slid = new Gesture(); slid.down(0, 0, 0); slid.move(40, 0, 50);
  assert.equal(slid.state, 'panning', 'item 277: a slide before the hold is a pan, on a grid that fits too');
  assert.equal(slid.hold(), false, 'moved first: no hold for this press');
  assert.equal(slid.held, false);
  const ended = new Gesture(); ended.down(0, 0, 0); ended.end();
  assert.equal(ended.hold(), false, 'after a cancel');
});

test('Gesture tap modes: select, arm-confirm, select-or-arm per item', () => {
  const s = new Gesture({ tap: 'select' });
  s.down(5, 5, 0);
  assert.deepEqual(s.lift('@1', 50), { kind: 'select', id: '@1' });
  s.down(5, 5, 100);
  assert.deepEqual(s.lift('', 150), { kind: 'none' });

  const a = new Gesture({ tap: 'arm-confirm' });
  a.down(0, 0, 0);
  assert.deepEqual(a.lift('+', 10), { kind: 'arm', id: '+' });
  assert.equal(a.armed, '+');
  a.down(0, 0, 100);
  assert.deepEqual(a.lift('x', 110), { kind: 'arm', id: 'x' }, 'another item moves the arm');
  a.down(0, 0, 200);
  assert.deepEqual(a.lift('x', 210), { kind: 'confirm', id: 'x' });
  assert.equal(a.armed, '');
  a.down(0, 0, 300); a.lift('x', 310);
  a.down(0, 0, 400);
  assert.deepEqual(a.lift('', 410), { kind: 'disarm' });

  const m = new Gesture({ tap: 'select-or-arm', selectsOnTap });
  m.down(0, 0, 0);
  assert.deepEqual(m.lift('w\n@1', 10), { kind: 'select', id: 'w\n@1' });
  m.down(0, 0, 100);
  assert.deepEqual(m.lift('+\nnew', 110), { kind: 'arm', id: '+\nnew' });
});

test('Gesture still hold then lift: tiles end the look (restore), lists keep it (Q3)', () => {
  const tiles = new Gesture({ holdLift: 'restore' });
  tiles.down(0, 0, 0); tiles.hold();
  assert.deepEqual(tiles.lift('@1', 400), { kind: 'restore' });
  const list = new Gesture({ holdLift: 'keep', tap: 'select-or-arm', selectsOnTap });
  list.down(0, 0, 0); list.hold();
  assert.deepEqual(list.lift('w\n@1', 400), { kind: 'keep', id: 'w\n@1' });
  assert.equal(list.armed, 'w\n@1');
  // The next tap: on it selects; elsewhere disarms.
  list.down(0, 0, 500);
  assert.deepEqual(list.lift('w\n@1', 510), { kind: 'select', id: 'w\n@1' });
  list.down(0, 0, 600); list.hold(); list.lift('w\n@2', 950);
  list.down(0, 0, 1000);
  assert.deepEqual(list.lift('', 1010), { kind: 'disarm' });
  // A hold that then slid is a scrub: its lift restores on lists too.
  list.down(0, 0, 2000); list.hold(); list.move(0, 80);
  assert.deepEqual(list.lift('w\n@3', 2400), { kind: 'restore' });
  // The lift rule switch.
  const sel = new Gesture({ liftSelects: true });
  sel.down(0, 0, 0); sel.hold(); sel.move(0, 50);
  assert.deepEqual(sel.lift('@2', 100), { kind: 'select', id: '@2' });
});

// Item 277 (user, 2026-12-03): "There should be a pause before beginning to show previews on a
// tap hold. But once showing previews they should be able to scroll and pan the page to
// continue to show previews without additional hold" — "Without additional pause time I mean."
test('Gesture item 277: before the hold, a move past the slop is a pan on every axis and every surface; never a look', () => {
  // Along, across, and on a grid that fits (axis ''), each surface's settings: the press is over.
  for (const kind of ['pinnedBar', 'pinnedGrid', 'lastUsed', 'expose', 'workQueue', 'recents', 'fixture']) {
    const S = SURFACES[kind];
    for (const [axis, dx, dy] of [['x', 30, 2], ['x', 4, 30], ['y', 2, 30], ['y', 30, 4], ['', 30, 0], ['', 0, 30], ['', -20, -20]]) {
      const g = new Gesture({ axis, tap: S.tap, holdLift: S.holdLift, liftSelects: S.liftSelects, selectsOnTap });
      g.down(100, 100, 0);
      g.move(100 + dx, 100 + dy);
      const what = `${kind} axis ${axis || "''"} ${dx},${dy}`;
      assert.equal(g.state, 'panning', `${what}: a pan`);
      assert.equal(g.scrubbing, false, `${what}: no look`);
      assert.equal(g.hold(), false, `${what}: moved, so the hold timer (if it still fired) starts nothing`);
      assert.equal(g.edge(395, BOX_277), null, `${what}: no edge step without the hold`);
      assert.deepEqual(g.lift('w\n@1'), { kind: 'none' }, `${what}: the lift does nothing`);
    }
  }
});

test('Gesture item 277: within the slop it is still a press — a tap selects, the hold starts preview mode', () => {
  const t = new Gesture({ axis: 'y' });
  t.down(100, 100, 0); t.move(106, 104);
  assert.equal(t.state, 'pressed', 'inside the slop');
  assert.deepEqual(t.lift('@2'), { kind: 'select', id: '@2' }, 'a tap selects');
  const g = new Gesture({ axis: 'y' });
  g.down(100, 100, 0); g.move(104, 106);
  assert.equal(g.hold(), true, 'a still press holds when its timer fires');
  assert.equal(g.scrubbing, true);
  assert.equal(g.held, true);
});

test('Gesture item 277: in preview mode every move keeps looking — along, across, far — and the edges step pages, until the lift', () => {
  for (const axis of ['x', 'y', '']) {
    const g = new Gesture({ axis, edgeAxis: axis || 'y' });
    g.down(200, 200, 0); g.hold();
    for (const [x, y] of [[260, 200], [200, 300], [40, 40], [390, 20]]) {
      g.move(x, y);
      assert.equal(g.scrubbing, true, `axis ${axis || "''"}: still scrubbing at ${x},${y}`);
      assert.deepEqual([g.x, g.y], [x, y], 'the finger is where the look is read');
    }
    assert.equal(g.moved, true);
    g.edge(200, BOX_277);
    assert.deepEqual(g.edge(395, BOX_277), { kind: 'page', dir: 1, by: 400 }, 'the edge turns a page while previewing');
    g.edge(200, BOX_277);
    assert.deepEqual(g.edge(395, BOX_277), { kind: 'page', dir: 1, by: 400 }, 'and again on re-entry: no new hold');
    assert.deepEqual(g.lift('@3'), { kind: 'restore' }, 'the lift ends the look (LIFT_SELECTS false)');
    assert.equal(g.state, 'idle');
    assert.equal(g.edge(395, BOX_277), null, 'lifted: no more steps');
  }
});

test('Gesture item 277: the rule has no per-surface switch (slideScrubs and the flick are gone)', () => {
  const g = new Gesture({ axis: '', slideScrubs: true, flick: true });
  g.down(0, 0, 0); g.move(40, 0);
  assert.equal(g.state, 'panning', 'old options are ignored');
  for (const k of Object.keys(SURFACES)) {
    assert.equal('slideScrubs' in SURFACES[k], false, `${k}: no slideScrubs`);
    assert.equal('flick' in SURFACES[k], false, `${k}: no flick`);
  }
  assert.equal(flickIntent({ dx: 0, dy: -60, ms: 100, axis: 'y' }), 'page-next', 'the pure intent stays (last-used.js)');
  assert.equal(slideIntent({ dx: -60, dy: 0, ms: 100 }), 'page-next');
});

const BOX_277 = { lo: 0, hi: 400, scroll: 400, scrollMax: 1200, tileSize: 400, snaps: true };

// The edge step on both axes: a scroller 400 px long, pages of 400, 1600 of content.
const BOX = { lo: 0, hi: 400, scroll: 400, scrollMax: 1200, tileSize: 400, snaps: true };
for (const axis of ['x', 'y']) {
  test(`Gesture edge (${axis}): one page per zone entry, none at the end, re-entry steps again`, () => {
    const g = new Gesture({ axis });
    g.down(200, 200, 0); g.hold();
    assert.equal(g.edge(200, BOX), null);
    assert.deepEqual(g.edge(395, BOX), { kind: 'page', dir: 1, by: 400 });
    assert.equal(g.edge(398, BOX), null, 'still in the zone: no repeat, no timer');
    assert.equal(g.edge(200, BOX), null);
    assert.deepEqual(g.edge(395, BOX), { kind: 'page', dir: 1, by: 400 }, 're-entry steps again');
    g.edge(200, BOX);
    assert.equal(g.edge(395, { ...BOX, scroll: 1200 }), null, 'at the end');
    assert.deepEqual(g.edge(5, BOX), { kind: 'page', dir: -1, by: 400 });
  });
}

test('EdgeStep for a drag: the same rule without a scrub (no dwell timer)', () => {
  const e = new EdgeStep();
  assert.deepEqual(e.step(395, BOX), { kind: 'page', dir: 1, by: 400 });
  assert.equal(e.step(396, BOX), null);
  e.step(200, BOX);
  assert.deepEqual(e.step(2, BOX), { kind: 'page', dir: -1, by: 400 });
  e.reset();
  assert.deepEqual(e.step(2, BOX), { kind: 'page', dir: -1, by: 400 });
});

// ---- the keyboard ------------------------------------------------------------

test('cursorMove y flow: ←/→ in reading order across pages, ↑/↓ by row across pages', () => {
  const pages = paginate(flatSections(ids(13)), { ...GRID, axis: 'y' });   // 2×3, pages of 6
  const g = { axis: 'y' };
  assert.deepEqual(cursorMove('ArrowRight', '@5', pages, g), { id: '@6', page: 1, moved: true });
  assert.deepEqual(cursorMove('ArrowLeft', '@6', pages, g), { id: '@5', page: 0, moved: true });
  assert.deepEqual(cursorMove('ArrowDown', '@4', pages, g), { id: '@6', page: 1, moved: true });
  assert.deepEqual(cursorMove('ArrowDown', '@11', pages, g), { id: '@12', page: 2, moved: true }, 'clamped to the short row');
  assert.deepEqual(cursorMove('ArrowUp', '@1', pages, g), { id: '@1', page: 0, moved: false });
  assert.deepEqual(cursorMove('ArrowRight', '@12', pages, g), { id: '@12', page: 2, moved: false });
});

test('cursorMove x flow: ↑/↓ stay in the page, ←/→ cross to the next page\'s row', () => {
  const pages = paginate(flatSections(ids(13)), { ...GRID, axis: 'x' });
  const g = { axis: 'x' };
  assert.deepEqual(cursorMove('ArrowRight', '@1', pages, g), { id: '@6', page: 1, moved: true });
  assert.deepEqual(cursorMove('ArrowRight', '@3', pages, g), { id: '@8', page: 1, moved: true });
  assert.deepEqual(cursorMove('ArrowLeft', '@8', pages, g), { id: '@3', page: 0, moved: true });
  assert.deepEqual(cursorMove('ArrowDown', '@4', pages, g), { id: '@4', page: 0, moved: false });
  assert.deepEqual(cursorMove('ArrowRight', '@9', pages, g), { id: '@12', page: 2, moved: true }, 'the next page has only row 0');
});

test('cursorMove: PageUp/PageDown keep the row and column, Home/End, unknown cursor', () => {
  const pages = paginate(flatSections(ids(13)), GRID);
  assert.deepEqual(cursorMove('PageDown', '@3', pages), { id: '@9', page: 1, moved: true });
  assert.deepEqual(cursorMove('PageDown', '@9', pages), { id: '@12', page: 2, moved: true });
  assert.deepEqual(cursorMove('PageDown', '@12', pages), { id: '@12', page: 2, moved: false });
  assert.deepEqual(cursorMove('PageUp', '@9', pages), { id: '@3', page: 0, moved: true });
  assert.deepEqual(cursorMove('Home', '@9', pages), { id: '@0', page: 0, moved: true });
  assert.deepEqual(cursorMove('End', '@0', pages), { id: '@12', page: 2, moved: true });
  assert.deepEqual(cursorMove('ArrowDown', 'gone', pages), { id: '@0', page: 0, moved: true }, 'a filtered-out cursor restarts');
  assert.deepEqual(cursorMove('ArrowDown', '', []), { id: '', page: 0, moved: false });
});

test('cursorMove through sections: rows of a section, headers skipped', () => {
  const g = { ...GRID, headerH: 28, pageH: 600, axis: 'y' };
  const pages = paginate([{ key: 'a', title: 'a', items: ids(3, 'a') }, { key: 'b', title: 'b', items: ids(2, 'b') }], g);
  assert.deepEqual(cursorMove('ArrowDown', 'a1', pages, g).id, 'a2');
  assert.deepEqual(cursorMove('ArrowDown', 'a2', pages, g).id, 'b0');
  assert.deepEqual(cursorMove('ArrowRight', 'a2', pages, g).id, 'b0');
});

// ---- per-surface defaults ---------------------------------------------------

test('pageGrid: dotsBandY narrows the band beside y pages only', () => {
  const y = pageGrid({ shape: 'adaptive', dotsBand: 36, dotsBandY: 22 }, { width: 382, height: 629, viewWidth: 382, viewHeight: 678 });
  assert.equal(y.axis, 'y');
  assert.equal(y.pageW, 360);
  const x = pageGrid({ shape: 'adaptive', dotsBand: 36, dotsBandY: 22, dotsCompact: false }, { width: 678, height: 333, viewWidth: 678, viewHeight: 382 });
  assert.equal(x.pageH, 297);
});

// ---- the compact dots (item 260) --------------------------------------------

test('compact dots: sizes (12–16 px band, a 30 px finger target with the reach)', () => {
  assert.ok(DOTS_COMPACT_BAND >= 12 && DOTS_COMPACT_BAND <= 16, `${DOTS_COMPACT_BAND}`);
  assert.equal(DOTS_BAND, 36, 'a roomy box keeps today\'s band');
  assert.ok(DOTS_COMPACT_BAND + DOTS_REACH >= 30, 'the target stays a finger\'s');
});

test('compact dots: a short box (under 600 high, at least 320 wide) — the same rule as the head row', () => {
  assert.equal(dotsCompact({}, POSES.propped), true, 'the propped panel half 585×421');
  assert.equal(dotsCompact({}, POSES.closedLand), true, 'a phone on its side');
  assert.equal(dotsCompact({}, POSES.closed), false, 'a phone upright: tall');
  assert.equal(dotsCompact({}, POSES.desktop), false);
  assert.equal(dotsCompact({}, POSES.desktopRegion), false);
  assert.equal(dotsCompact({}, { width: 1400, height: 599 }), true, 'by the height');
  assert.equal(dotsCompact({}, { width: 1400, height: 600 }), false, '600 itself is not short');
  assert.equal(dotsCompact({}, { width: 319, height: 400 }), false, 'a sliver under 320 wide');
  assert.equal(dotsCompact({}, { width: 320, height: 400 }), true);
  assert.equal(dotsCompact({}, { width: 0, height: 0 }), false, 'not measured yet');
});

test('compact dots: the surface\'s box decides — the shape box (Exposé\'s overlay), a bar\'s window', () => {
  // Exposé's grid container is short under a tall header, but the overlay is roomy.
  assert.equal(dotsCompact({}, { width: 1280, height: 560, shapeBox: { width: 1280, height: 800 } }), false);
  // The overlay in the propped panel half.
  assert.equal(dotsCompact({}, { width: 585, height: 381, shapeBox: { width: 585, height: 421 } }), true);
  // A bar is always thin: it reads the page's window.
  assert.equal(dotsCompact({ role: 'bar' }, { width: 1200, height: 96, viewWidth: 1280, viewHeight: 800 }), false);
  assert.equal(dotsCompact({ role: 'bar' }, { width: 800, height: 96, viewWidth: 844, viewHeight: 390 }), true);
  // The Pinned grid / Last used panel (surfaceBox) over the container, and over a shape box.
  assert.equal(dotsCompact({}, { width: 382, height: 560, surfaceBox: { width: 382, height: 678 } }), false, 'an upright phone\'s full-screen panel');
  assert.equal(dotsCompact({}, { width: 585, height: 380, surfaceBox: { width: 585, height: 421 }, shapeBox: { width: 1400, height: 900 } }), true);
  // Forced either way.
  assert.equal(dotsCompact({ dotsCompact: false }, POSES.propped), false);
  assert.equal(dotsCompact({ dotsCompact: true }, POSES.desktop), true);
});

test('compact dots: pageGrid gives the tiles the height, per surface', () => {
  const PROPPED = { ...POSES.propped, shapeBox: { width: 585, height: 421 } };
  for (const [kind, over, full] of [
    ['expose', { dotsBandY: 22 }, DOTS_BAND], ['workQueue', { dotsBandY: 22 }, DOTS_BAND],
    ['lastUsed', {}, DOTS_BAND], ['pinnedGrid', { dotsBand: 36, dotsBandY: 22 }, 36],
  ]) {
    const s = surfaceSettings(kind, over);
    const box = kind === 'expose' || kind === 'workQueue' ? PROPPED : POSES.propped;
    const small = pageGrid(s, box);
    assert.equal(small.axis, 'x', kind);
    assert.equal(small.dotsCompact, true, kind);
    assert.equal(small.dotsBand, DOTS_COMPACT_BAND, kind);
    assert.equal(small.pageH, 421 - DOTS_COMPACT_BAND, kind);
    const roomy = pageGrid(s, POSES.desktop);
    assert.equal(roomy.dotsCompact, false, kind);
    assert.equal(roomy.dotsBand, full, `${kind}: a roomy box keeps today's band`);
    const before = pageGrid({ ...s, dotsCompact: false }, box);
    assert.equal(small.pageH - before.pageH, full - DOTS_COMPACT_BAND, `${kind}: the tiles' page gained the band's difference`);
    assert.ok(small.tileH >= before.tileH, `${kind}: tiles no shorter (${small.tileH} vs ${before.tileH})`);
  }
  // Beside y pages in a short box: never wider than the surface's own narrow band.
  const y = pageGrid(surfaceSettings('expose', { dotsBandY: 22, flow: 'y' }), { width: 400, height: 500 });
  assert.equal(y.dotsBand, DOTS_COMPACT_BAND);
  assert.equal(y.pageW, 400 - DOTS_COMPACT_BAND);
  // The Pinned bar (20 px) in a short window: compact too; in a roomy one: its 20.
  const bar = pageGrid(surfaceSettings('pinnedBar'), { width: 800, height: 96, viewWidth: 844, viewHeight: 390 });
  assert.equal(bar.dotsBand, DOTS_COMPACT_BAND);
  const barRoomy = pageGrid(surfaceSettings('pinnedBar'), { width: 1200, height: 96, viewWidth: 1280, viewHeight: 800 });
  assert.equal(barRoomy.dotsBand, 20);
  // No dots, no band, compact or not.
  assert.equal(pageGrid({ dots: false }, POSES.propped).dotsBand, 0);
  assert.equal(pageGrid({ dots: 'moving' }, POSES.propped).dotsCompact, false);
});

test('SURFACES: the plan\'s table with the user\'s answers', () => {
  for (const k of ['pinnedGrid', 'lastUsed', 'expose', 'workQueue']) {
    assert.equal(SURFACES[k].pages, true, k);
    assert.equal(SURFACES[k].dots, true, `${k} (Q2)`);
    assert.equal(SURFACES[k].snap, false, `${k} (item 252: free pages)`);
    assert.equal(SURFACES[k].holdMs, 300, k);
  }
  // Item 251, second pass (user, 2026-12-01: "i used to see the entire window name and now i
  // see fixed width and ... after that"): the Windows sidebar is off the tile grid again
  // (its own list, tap-arm.js).
  assert.equal(SURFACES.sidebar, undefined);
  assert.equal(SURFACES.recents.snap, true, 'the strip still snaps');
  assert.equal(SURFACES.pinnedBar.snap, false, 'the bar flows as the panels do');
  assert.equal(SURFACES.recents.dots, 'moving', 'Q2: the strip\'s dots only while it moves');
  assert.equal(SURFACES.recents.pages, true);
  assert.equal(SURFACES.recents.tap, 'select-or-arm');
  assert.equal(SURFACES.recents.holdLift, 'keep');
  assert.equal(SURFACES.pinnedGrid.holdLift, 'restore');
  assert.equal(SURFACES.expose.hover, 'region', 'Q4: hover previews in the panel region only');
  assert.equal(SURFACES.expose.headers, true);
  assert.equal(SURFACES.pinnedBar.headers, false);
  assert.equal(SURFACES.pinnedBar.pages, true, 'the docked bar pages too (phase 4)');
  assert.equal(SURFACES.pinnedBar.dots, true);
  assert.equal(SURFACES.recents.flow, 'x');
  assert.deepEqual(SURFACES.lastUsed.shape, { size: 6 });
  const s = surfaceSettings('expose', { grid: 2 });
  assert.equal(s.grid, 2);
  assert.equal(s.kind, 'expose');
  assert.equal(HEADER_H, 28);
});

test('Gesture edgeAxis: a grid that fits (axis \'\') can still step another axis at the edge, after the hold', () => {
  const g = new Gesture({ axis: '', edgeAxis: 'y' });
  g.down(200, 200, 0); g.hold();
  g.move(200, 260);
  assert.deepEqual(g.edge(395, BOX), { kind: 'page', dir: 1, by: 400 });
  assert.equal(new Gesture({ axis: '' }).edgeAxis, '', 'no edgeAxis: the edge axis is the pan axis');
});

// ---- a continuous list of rows (the Windows sidebar's settings under item 233 phase 7,
// 402151c, until item 251's second pass took the sidebar off the grid; the binding keeps
// the shape) ----------------------------------------------------------------------------
const ROWS_LIST = { ...SURFACES.fixture, pages: false, dots: false, flow: 'y', shape: 'rows', cols: 2, colMin: 240, dotsBandY: 22, headerH: 24, headers: true, tap: 'select-or-arm', holdLift: 'keep', outerPan: 'y', hover: false, clicks: false, keyTarget: 'window', scrubNearest: true };

test('pageGrid rows: colMin gives two columns where they fit, at most cols', () => {
  const s = ROWS_LIST;
  assert.equal(pageGrid(s, { width: 620, height: 600 }).cols, 2);
  assert.equal(pageGrid(s, { width: 440, height: 600 }).cols, 1);
  assert.equal(pageGrid({ ...s, cols: 1 }, { width: 900, height: 600 }).cols, 1);
  assert.equal(pageGrid({ shape: 'rows', cols: 2 }, { width: 100, height: 600 }).cols, 2, 'no colMin: cols as given');
});

test('listExtent: the height one page needs for every row, header band included', () => {
  const s = ROWS_LIST;
  const secs = [{ key: 'dev', title: 'dev', items: ['a', 'b', 'c', 'd', 'e'] }];
  // pad 8, header 24 + gap 8, five rows of 44 with four gaps of 8, pad 8
  assert.equal(listExtent(s, 300, secs, { headerH: 24 }), 8 + 24 + 8 + 5 * 44 + 4 * 8 + 8);
  // two columns: three rows
  assert.equal(listExtent(s, 620, secs, { headerH: 24 }), 8 + 24 + 8 + 3 * 44 + 2 * 8 + 8);
  assert.equal(listExtent(s, 300, [], { headerH: 24 }), 0);
});

// ---- items 250 and 252 -----------------------------------------------------------------

test('pageStep (item 252): from a boundary the neighbour, from part way the boundary ahead', () => {
  assert.equal(pageStep(0, 100, 1, 4), 1);
  assert.equal(pageStep(100, 100, -1, 4), 0);
  assert.equal(pageStep(140, 100, 1, 4), 2);
  assert.equal(pageStep(140, 100, -1, 4), 1);
  assert.equal(pageStep(160, 100, 1, 4), 2, 'nearest is 2, but the step finishes page 1 → 2 only');
  assert.equal(pageStep(160, 100, -1, 4), 1);
  assert.equal(pageStep(300, 100, 1, 4), 3, 'none past the last page');
  assert.equal(pageStep(0, 100, -1, 4), 0);
  assert.equal(pageStep(99.95, 100, 1, 4), 2, 'a hair short of a boundary counts as on it');
  assert.equal(pageStep(50, 0, 1, 4), 0);
});

test('pageGrid tabs (item 250): fewer items than fit share the whole strip; the tail keeps its width', () => {
  const s = surfaceSettings('recents');
  const box = { width: 684, height: 40 };
  // the wave 12 bug: 3 tabs + "⋯" on a 684 px strip were laid out as 6 cells of 109 px
  const old = pageGrid({ ...s, count: 0 }, box);
  assert.equal(old.cols, 6);
  const g = pageGrid({ ...s, count: 4 }, box);
  assert.equal(g.cols, 4);
  assert.equal(g.lastW, 44);
  assert.equal(g.tileW, Math.floor((684 - 8 - 44 - 4 - 2 * 4) / 3));
  const pages = paginate(flatSections(['a', 'b', 'c', 'more']), g);
  assert.equal(pages.length, 1);
  const t = pageTiles(pages);
  assert.equal(t[3].width, 44);
  assert.equal(t[3].x, 4 + 3 * (g.tileW + 4));
  assert.ok(t[3].x + t[3].width <= 684 - 4);
  // more than fit: pages of tabMin-or-wider cells, as before (no lastW)
  const many = pageGrid({ ...s, count: 10 }, box);
  assert.equal(many.cols, 6);
  assert.equal(many.lastW, 0);
  // 3 tabs on a 354 px phone strip: they fit, the "⋯" does not — a page of 3 tabs, the "⋯" next
  const phone = pageGrid({ ...s, count: 4 }, { width: 354, height: 40 });
  assert.equal(phone.cols, 3);
  assert.equal(phone.lastW, 0);
  // no tail: the items alone share the width
  const plain = pageGrid({ ...s, tailW: 0, count: 2 }, box);
  assert.equal(plain.cols, 2);
  assert.equal(plain.tileW, Math.floor((684 - 8 - 4) / 2));
  // only the tail
  const solo = pageGrid({ ...s, count: 1 }, box);
  assert.equal(solo.cols, 1);
  assert.equal(solo.tileW, 44);
});

test('pageGrid tabs (item 294): perPage tabs on every page, however wide the strip', () => {
  const s = { ...surfaceSettings('recents'), perPage: 3 };
  for (const width of [366, 684]) {
    const g = pageGrid({ ...s, count: 10 }, { width, height: 40 });   // 9 tabs + "⋯"
    assert.equal(g.cols, 3, `${width}px: three per page`);
    assert.equal(g.tileW, Math.floor((width - 8 - 2 * 4) / 3));
    const pages = paginate(flatSections(['1', '2', '3', '4', '5', '6', '7', '8', '9', 'more']), g);
    assert.equal(pages.length, 4, 'three pages of tabs, then the "⋯"');
    assert.deepEqual(pages.map((p) => p.items.length), [3, 3, 3, 1]);
  }
  // Not set: the old tabMin rule (as many as fit).
  assert.equal(pageGrid({ ...surfaceSettings('recents'), count: 10 }, { width: 684, height: 40 }).cols, 6);
  // Fewer tabs than a page share the strip (item 250).
  const two = pageGrid({ ...s, count: 3 }, { width: 366, height: 40 });
  assert.equal(two.cols, 3);
  assert.equal(two.lastW, 44);
  assert.equal(two.tileW, Math.floor((366 - 8 - 44 - 4 - 4) / 2));
});

test('pageGrid tabs (item 300): perPage never draws tabs narrower than PER_PAGE_TAB_MIN', () => {
  const s = { ...surfaceSettings('recents'), perPage: 3 };
  // A strip beside a camera housing: 3 tabs would be 18 px wide; fewer are drawn instead.
  const g = pageGrid({ ...s, count: 10 }, { width: 120, height: 40 });
  assert.ok(g.tileW >= PER_PAGE_TAB_MIN, `tab ${g.tileW}px`);
  assert.ok(g.cols < 3);
  // Five per page still fit a 382 px strip.
  assert.equal(pageGrid({ ...s, perPage: 5, count: 10 }, { width: 366, height: 40 }).cols, 5);
});
