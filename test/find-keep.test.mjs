// Find keeps the terminal's size (find-keep.js; tmuxtogo-ios worklist item 245).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  panBounds, clampPan, openBox, visibleBox, revealPan, spanInView, dragPan, createFindKeep, FIND_KEEP_FEATURE,
} from '../resources/js/find-keep.js';
import { normalizeProfile } from '../resources/js/host-bridge.js';

// A 400x800 viewport; the kept terminal fills it below a 44 px toolbar down to the home
// indicator (34); the keyboard and the find bar cover the bottom 380 px.
const VP = { width: 400, height: 800 };
const TERM = { x: 0, y: 44, width: 400, height: 722 };
const COVER = { top: 0, right: 0, bottom: 380, left: 0 };

test('the feature name is the one the host sends', () => {
  assert.equal(FIND_KEEP_FEATURE, 'findKeepsSize');
});

test('the open box is the viewport less the covered edges', () => {
  assert.deepEqual(openBox(VP, COVER), { x: 0, y: 0, width: 400, height: 420 });
  assert.deepEqual(openBox(VP, { bottom: -5 }), { x: 0, y: 0, width: 400, height: 800 });
});

test('the pan reaches the covered bottom rows and no further', () => {
  const b = panBounds(TERM, openBox(VP, COVER));
  assert.deepEqual(b, { minX: 0, maxX: 0, minY: 420 - 766, maxY: 0 });
  assert.deepEqual(clampPan({ x: 30, y: -1000 }, b), { x: 0, y: -346 });
  assert.deepEqual(clampPan({ x: 0, y: 50 }, b), { x: 0, y: 0 });
});

test('nothing covered: no pan at all', () => {
  assert.deepEqual(panBounds(TERM, openBox(VP, { bottom: 34 })), { minX: 0, maxX: 0, minY: 0, maxY: 0 });
});

test('reveal: a covered row comes up into the open part by the least pan', () => {
  const open = openBox(VP, COVER);
  const bounds = panBounds(TERM, open);
  // A row at 600..620 (covered): moved up so it ends 12 px above the cover.
  const p = revealPan({ top: 600, bottom: 620, pan: { x: 0, y: 0 }, open, bounds });
  assert.equal(p.y, -(620 - (420 - 12)));
  assert.ok(spanInView(600 + p.y, 620 + p.y, open));
  // A row already shown does not move it.
  assert.deepEqual(revealPan({ top: 100, bottom: 120, pan: { x: 0, y: -50 }, open, bounds }), { x: 0, y: -50 });
  // A row above the open part (after a pan up) brings the terminal back down, never past 0.
  const back = revealPan({ top: -100, bottom: -80, pan: { x: 0, y: -300 }, open, bounds });
  assert.ok(back.y > -300 && back.y <= 0);
  // The last row clamps at the bound.
  assert.equal(revealPan({ top: 760, bottom: 780, pan: { x: 0, y: 0 }, open, bounds }).y, -346);
});

test('the visible part stops at the terminals\' own box: a top-row match brings the pan back to 0', () => {
  // The viewport's top 44 px are the toolbar row: no inset covers them, but #app clips the
  // terminals there (the VM saw the top match stop at pan -40, its row under the toolbar).
  const open = visibleBox(openBox(VP, COVER), TERM);
  assert.deepEqual(open, { x: 0, y: 44, width: 400, height: 376 });
  const bounds = panBounds(TERM, open);
  assert.deepEqual(bounds, { minX: 0, maxX: 0, minY: 420 - 766, maxY: 0 });
  // Row 0 (44..60 unpanned) drawn after a pan of -326: back to 0, and shown there.
  const p = revealPan({ top: 44 - 326, bottom: 60 - 326, pan: { x: 0, y: -326 }, open, bounds });
  assert.equal(p.y, 0);
  assert.ok(spanInView(44, 60, open));
  // A row under the toolbar is not shown.
  assert.equal(spanInView(19, 35, open), false);
  assert.equal(visibleBox(open, null), open);
});

test('a drag adds the finger travel to the pan it started from, clamped', () => {
  const b = panBounds(TERM, openBox(VP, COVER));
  assert.deepEqual(dragPan({ x: 0, y: -10 }, { x: 5, y: 500 }, { x: 40, y: 400 }, b), { x: 0, y: -110 });
  assert.deepEqual(dragPan({ x: 0, y: -10 }, { x: 5, y: 500 }, { x: 5, y: 900 }, b), { x: 0, y: 0 });
});

// A minimal document for the controller.
function fakeDoc() {
  const attrs = new Map(); const props = new Map(); const listeners = {};
  const root = {
    setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k),
    style: { setProperty: (k, v) => props.set(k, v), removeProperty: (k) => props.delete(k) },
  };
  const doc = { documentElement: root, addEventListener: (t, f) => { listeners[t] = f; } };
  return { win: { document: doc }, attrs, props, listeners };
}
const inRoot = { classList: { contains: (c) => c === 'split-root' } };
const touch = (x, y) => ({ identifier: 1, clientX: x, clientY: y });
const ev = (touches) => {
  const e = { touches, target: inRoot, cancelable: true, stopped: false, prevented: false };
  e.stopPropagation = () => { e.stopped = true; };
  e.preventDefault = () => { e.prevented = true; };
  return e;
};

test('the controller: on with the flag, the pan painted, off resets it in the same step', () => {
  const d = fakeDoc();
  const k = createFindKeep({ win: d.win });
  let changes = 0;
  k.onChange = () => { changes += 1; };
  k.apply({ keep: true, terminal: TERM, viewport: VP, insets: COVER });
  assert.equal(k.on, true);
  assert.ok(d.attrs.has('data-ttg-find-keep'));
  assert.equal(k.reveal(600, 620), true);
  assert.equal(d.props.get('--ttg-find-pan-y'), `${-(620 - 408)}px`);
  assert.equal(k.state().inView, true);
  assert.ok(changes >= 2);
  k.apply({ keep: false, terminal: TERM, viewport: VP, insets: { bottom: 34 } });
  assert.equal(k.on, false);
  assert.deepEqual(k.pan, { x: 0, y: 0 });
  assert.ok(!d.attrs.has('data-ttg-find-keep'));
  assert.equal(d.props.has('--ttg-find-pan-y'), false);
  assert.equal(k.reveal(600, 620), false, 'no reveal while off');
});

test('a one-finger drag over the terminals pans, past the slop only, and ends the unit\'s gesture', () => {
  const d = fakeDoc();
  const k = createFindKeep({ win: d.win });
  let cancelled = 0;
  k.onDragStart = () => { cancelled += 1; };
  k.apply({ keep: true, terminal: TERM, viewport: VP, insets: COVER });
  d.listeners.touchstart(ev([touch(100, 500)]));
  const small = ev([touch(100, 495)]);
  d.listeners.touchmove(small);
  assert.equal(small.stopped, false, 'inside the slop the touch is the unit\'s');
  assert.deepEqual(k.pan, { x: 0, y: 0 });
  const big = ev([touch(100, 400)]);
  d.listeners.touchmove(big);
  assert.equal(big.stopped, true);
  assert.equal(big.prevented, true);
  assert.equal(cancelled, 1);
  assert.deepEqual(k.pan, { x: 0, y: -100 });
  const end = ev([]);
  d.listeners.touchend(end);
  assert.equal(end.stopped, true, 'the drag\'s end is no tap for the unit');
  // Off: a drag does nothing.
  k.apply({ keep: false });
  d.listeners.touchstart(ev([touch(100, 500)]));
  const m = ev([touch(100, 300)]);
  d.listeners.touchmove(m);
  assert.equal(m.stopped, false);
});

test('two fingers are never a find drag', () => {
  const d = fakeDoc();
  const k = createFindKeep({ win: d.win });
  k.apply({ keep: true, terminal: TERM, viewport: VP, insets: COVER });
  d.listeners.touchstart(ev([touch(100, 500), { identifier: 2, clientX: 200, clientY: 500 }]));
  const m = ev([touch(100, 300), { identifier: 2, clientX: 200, clientY: 300 }]);
  d.listeners.touchmove(m);
  assert.equal(m.stopped, false);
  assert.deepEqual(k.pan, { x: 0, y: 0 });
});

test('the profile takes findKeepsSize only as true', () => {
  assert.equal(normalizeProfile({ findKeepsSize: true }).findKeepsSize, true);
  assert.equal(normalizeProfile({ findKeepsSize: 'yes' }).findKeepsSize, false);
  assert.equal(normalizeProfile({}).findKeepsSize, false);
});
