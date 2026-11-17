// Unit tests for two-finger panning and the stiff pinch (terminal-pan.js). Run with:
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CLASSIFY_PX, PINCH_RATIO, PINCH_MIN_PX, PINCH_STEP_PX,
  TwoFingerGesture, PanCells, normalizeView, isLarger, chipText, edges, fitFontSize, chipCorner, viewRows,
} from '../resources/js/terminal-pan.js';

const P = (x0, y0, x1, y1) => [{ x: x0, y: y0 }, { x: x1, y: y1 }];

test('the numbers are the documented ones', () => {
  assert.equal(CLASSIFY_PX, 10);
  assert.equal(PINCH_RATIO, 1.25);
  assert.equal(PINCH_MIN_PX, 60);
  assert.equal(PINCH_STEP_PX, 2);
});

test('pending until the first significant movement', () => {
  const g = new TwoFingerGesture();
  g.start(P(100, 100, 200, 100));
  assert.deepEqual(g.move(P(103, 102, 203, 102)), { kind: 'pending' });
  assert.deepEqual(g.move(P(100, 100, 206, 100)), { kind: 'pending' });   // distance +6 < 10
});

test('fingers moving together classify as pan, and the classifying travel counts', () => {
  const g = new TwoFingerGesture();
  g.start(P(100, 100, 200, 100));
  const r = g.move(P(88, 100, 188, 100));
  assert.equal(r.kind, 'pan');
  assert.equal(r.dx, -12); assert.equal(r.dy, 0);
  assert.deepEqual(g.move(P(80, 95, 180, 95)), { kind: 'pan', dx: -8, dy: -5 });
});

test('fingers spreading classify as pinch, even with one finger still', () => {
  const g = new TwoFingerGesture();
  g.start(P(100, 100, 200, 100));
  // One finger moves 12px: distance +12, midpoint +6.
  assert.deepEqual(g.move(P(100, 100, 212, 100)), { kind: 'pinch', step: 0 });
});

test('a gesture stays what it was classified as', () => {
  const g = new TwoFingerGesture();
  g.start(P(100, 100, 200, 100));
  assert.equal(g.move(P(85, 100, 185, 100)).kind, 'pan');
  // Now the fingers spread a lot: still a pan, never a size change.
  const r = g.move(P(0, 100, 400, 100));
  assert.equal(r.kind, 'pan');
  assert.equal(r.step, undefined);
  const h = new TwoFingerGesture();
  h.start(P(100, 100, 200, 100));
  assert.equal(h.move(P(90, 100, 210, 100)).kind, 'pinch');
  // Both fingers then slide together: still a pinch (it reports no pan).
  const s = h.move(P(190, 300, 310, 300));
  assert.equal(s.kind, 'pinch');
  assert.equal(s.dx, undefined);
});

test('a small pinch changes nothing; the threshold needs BOTH 25% and 60px', () => {
  const g = new TwoFingerGesture();
  g.start(P(100, 100, 200, 100));                       // d0 = 100
  assert.equal(g.move(P(80, 100, 220, 100)).step, 0);   // 140: +40% but only +40px
  assert.equal(g.move(P(75, 100, 230, 100)).step, 0);   // 155: +55%, +55px
  assert.equal(g.move(P(75, 100, 235, 100)).step, 1);   // 160: +60%, +60px
});

test('a large pinch steps once, and the next step needs the same again', () => {
  const g = new TwoFingerGesture();
  g.start(P(0, 0, 300, 0));                             // d0 = 300
  assert.equal(g.move(P(0, 0, 320, 0)).step, 0);        // pinch, small
  assert.equal(g.move(P(0, 0, 370, 0)).step, 0);        // +70px but only +23%
  assert.equal(g.move(P(0, 0, 375, 0)).step, 1);        // +25% and +75px
  assert.equal(g.move(P(0, 0, 450, 0)).step, 0);        // +20% from 375
  assert.equal(g.move(P(0, 0, 470, 0)).step, 1);        // +25.3% and +95px
  assert.equal(g.move(P(0, 0, 400, 0)).step, 0);        // back -70px but only /1.175
  assert.equal(g.move(P(0, 0, 376, 0)).step, -1);       // 470/376 = 1.25, -94px
});

test('pinching in on small fingers: ratio alone is not enough', () => {
  const g = new TwoFingerGesture();
  g.start(P(0, 0, 100, 0));
  assert.equal(g.move(P(0, 0, 70, 0)).kind, 'pinch');   // -30px
  assert.equal(g.move(P(0, 0, 50, 0)).step, 0);         // /2 but only -50px
  assert.equal(g.move(P(0, 0, 40, 0)).step, -1);        // -60px
});

test('one finger lifting ends the gesture', () => {
  const g = new TwoFingerGesture();
  g.start(P(0, 0, 100, 0));
  assert.equal(g.move([{ x: 0, y: 0 }]), null);
  assert.equal(g.active, false);
  g.start([{ x: 1, y: 1 }]);
  assert.equal(g.active, false);
});

test('PanCells: content follows the fingers, whole cells, remainder kept', () => {
  const c = new PanCells();
  c.add(-15, 0, 10, 20);                  // left 15px: 1 col right, 5px kept
  assert.deepEqual(c.take(), { dx: 1, dy: 0 });
  c.add(-6, 0, 10, 20);                   // 5+6 = 11px: one more
  assert.deepEqual(c.take(), { dx: 1, dy: 0 });
  c.add(0, 45, 10, 20);                   // down 45px: 2 rows UP
  assert.deepEqual(c.take(), { dx: 0, dy: -2 });
  c.add(0, -5, 10, 20);                   // 5 left of 5: back to 0
  assert.equal(c.pending, false);
  c.add(30, -30, 0, 20);                  // no cell size: ignored
  assert.equal(c.pending, false);
});

test('PanCells accumulate between throttled sends', () => {
  const c = new PanCells();
  for (let i = 0; i < 10; i++) c.add(-7, -3, 9, 18);
  assert.deepEqual(c.take(), { dx: 7, dy: 1 });
  assert.deepEqual(c.take(), { dx: 0, dy: 0 });
});

test('view: larger, chip text, edges', () => {
  const v = normalizeView({ cw: 58, ch: 31, sl: 1, ww: 180, wh: 50, ox: 0, oy: 20, win: '@1' });
  assert.equal(viewRows(v), 30);
  assert.equal(isLarger(v), true);
  assert.equal(chipText(v), '58×30 of 180×50');
  assert.equal(chipText(v, { showAll: true }), 'Show all ✓');
  assert.deepEqual(edges(v), { left: false, right: true, top: true, bottom: false });
  const mid = { ...v, ox: 60, oy: 5 };
  assert.deepEqual(edges(mid), { left: true, right: true, top: true, bottom: true });
  const end = { ...v, ox: 122, oy: 20 };
  assert.deepEqual(edges(end), { left: true, right: false, top: true, bottom: false });
  // Fits: not larger, no edges, chip text shows the window as all of it.
  const fits = normalizeView({ cw: 80, ch: 25, sl: 1, ww: 80, wh: 24 });
  assert.equal(isLarger(fits), false);
  assert.deepEqual(edges(fits), { left: false, right: false, top: false, bottom: false });
  // Wider only: rows show the window's.
  assert.equal(chipText(normalizeView({ cw: 60, ch: 40, sl: 1, ww: 100, wh: 20 })), '60×20 of 100×20');
});

test('normalizeView rejects junk', () => {
  assert.equal(normalizeView(null), null);
  assert.equal(normalizeView({ cw: 0, ch: 1, ww: 1, wh: 1 }), null);
  assert.deepEqual(normalizeView({ cw: '10', ch: 5.7, sl: -1, ww: 20, wh: 9, ox: 'x' }),
    { cw: 10, ch: 5, sl: 0, ww: 20, wh: 9, ox: 0, oy: 0, win: '', pan: false });
  // The pan flag is true only for a real true.
  assert.equal(normalizeView({ cw: 1, ch: 1, ww: 1, wh: 1, pan: true }).pan, true);
  assert.equal(normalizeView({ cw: 1, ch: 1, ww: 1, wh: 1, pan: 'yes' }).pan, false);
});

test('fitFontSize: the largest whole size where every cell fits', () => {
  // 390x700 view, cells 8.4x17 at 14px; 180 cols x 51 rows.
  const f = fitFontSize({ cols: 180, rows: 51, availW: 390, availH: 700, cellW: 8.4, cellH: 17, fontSize: 14 });
  assert.equal(f, 3);  // 390/180*14/8.4 = 3.61
  assert.ok(f * 8.4 / 14 * 180 <= 390);
  // Height-bound case.
  assert.equal(fitFontSize({ cols: 40, rows: 100, availW: 1000, availH: 600, cellW: 8, cellH: 16, fontSize: 14 }), 5);
  // Clamped.
  assert.equal(fitFontSize({ cols: 1000, rows: 10, availW: 100, availH: 600, cellW: 8, cellH: 16, fontSize: 14 }), 2);
  assert.equal(fitFontSize({ cols: 0, rows: 10, availW: 100, availH: 600, cellW: 8, cellH: 16, fontSize: 14 }), null);
});

test('chip corner keeps off the cursor row', () => {
  assert.equal(chipCorner(0, 30), 'bottom');
  assert.equal(chipCorner(1, 30), 'bottom');
  assert.equal(chipCorner(2, 30), 'top');
  assert.equal(chipCorner(29, 30), 'top');
  assert.equal(chipCorner(NaN, 30), 'top');
});
