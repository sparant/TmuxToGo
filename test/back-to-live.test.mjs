// Unit tests for the way back to live output (resources/js/back-to-live.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveAffordance, isPanned } from '../resources/js/back-to-live.js';
import { normalizeView } from '../resources/js/terminal-pan.js';

const big = (extra = {}) => normalizeView({ cw: 41, ch: 43, sl: 0, ww: 180, wh: 50, ox: 0, oy: 0, win: '@1', ...extra });
const fits = (extra = {}) => normalizeView({ cw: 41, ch: 43, sl: 0, ww: 41, wh: 43, win: '@1', ...extra });

test('panned: only with the server flag AND a window bigger than the view', () => {
  assert.equal(isPanned(big({ pan: true })), true);
  assert.equal(isPanned(big()), false);
  assert.equal(isPanned(fits({ pan: true })), false);
  assert.equal(isPanned(null), false);
});

test('live: following and not scrolled back shows nothing', () => {
  assert.equal(liveAffordance({ inCopyMode: false, view: big(), touch: true }).show, false);
  assert.equal(liveAffordance({ touch: true }).show, false);
});

test('live: scrolled back (copy mode) shows the button on touch', () => {
  const a = liveAffordance({ inCopyMode: true, view: fits(), touch: true });
  assert.equal(a.show, true);
  assert.equal(a.copy, true);
  assert.equal(a.panned, false);
  assert.match(a.label, /Live/);
  assert.match(a.why, /Scrolled back/);
});

test('live: panned off the cursor shows the button on touch', () => {
  const a = liveAffordance({ inCopyMode: false, view: big({ pan: true }), touch: true });
  assert.equal(a.show, true);
  assert.equal(a.panned, true);
  assert.match(a.why, /follow/);
  const both = liveAffordance({ inCopyMode: true, view: big({ pan: true }), touch: true });
  assert.equal(both.copy && both.panned, true);
});

test('live: with a mouse (no touch, no host) the toolbar does it — no button', () => {
  assert.equal(liveAffordance({ inCopyMode: true, view: big({ pan: true }), touch: false }).show, false);
});
