// Unit tests for item-actions.js — the order a touch "⋯" menu lists an item's actions
// in, and a Pinned tile's actions built from its placement model. The menu itself
// (item-menu.js) is DOM-bound and verified in a browser (verify-touch-actions.js).
// Run with:
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orderActions, tileActions, barActions, BAR_EDGE_ORDER, TOUCH_MEDIA, TOUCH_TARGET, headerX } from '../resources/js/item-actions.js';
import { tileControls } from '../resources/js/preview-slots.js';

const run = () => {};

test('destructive actions go last, after one separator; order otherwise kept', () => {
  const out = orderActions([
    { label: 'Kill', danger: true, run },
    { label: 'Pin', run },
    null,
    { label: 'Rename', run },
    { label: 'Remove', danger: true, run },
  ]);
  assert.deepEqual(out.map((a) => a.label), ['Pin', 'Rename', 'Kill', 'Remove']);
  assert.deepEqual(out.map((a) => a.sep), [false, false, true, false]);
});

test('no separator when only destructive actions, or none', () => {
  assert.deepEqual(orderActions([{ label: 'Remove this buffer', danger: true, run }]).map((a) => a.sep), [false]);
  assert.deepEqual(orderActions([{ label: 'A', run }, { label: 'B', run }]).map((a) => a.sep), [false, false]);
  assert.deepEqual(orderActions(undefined), []);
});

test('entries without a label are dropped and inputs are not changed', () => {
  const a = { label: 'Pin', run };
  const out = orderActions([a, { run }, false]);
  assert.equal(out.length, 1);
  assert.notEqual(out[0], a);
  assert.equal('sep' in a, false);
});

const WORDS = {
  corner: (c, active) => `${active ? 'Floating in' : 'Float in'} ${c}`,
  toBar: 'Move back to the pinned bar',
  close: 'Unpin',
};

test('a bar tile: the four free corners, then Unpin last as the destructive one', () => {
  const wins = [{ windowId: '@1', slot: 'bar' }, { windowId: '@2', slot: 'bar' }];
  const done = [];
  const act = { corner: (c) => done.push(`corner ${c}`), toBar: () => done.push('bar'), close: () => done.push('close') };
  const out = tileActions(tileControls(wins, '@1'), WORDS, act);
  assert.deepEqual(out.map((a) => a.label), ['Float in tl', 'Float in tr', 'Float in bl', 'Float in br', 'Unpin']);
  assert.equal(out.at(-1).danger, true);
  assert.equal(out.at(-1).sep, true);
  out[1].run();
  out.at(-1).run();
  assert.deepEqual(done, ['corner tr', 'close']);
});

test('a corner box: its own corner checked and inert, taken corners left out, back to the bar offered', () => {
  const wins = [{ windowId: '@1', slot: 'tr' }, { windowId: '@2', slot: 'bl' }];
  const out = tileActions(tileControls(wins, '@1'), WORDS, { corner: run, toBar: run, close: run });
  assert.deepEqual(out.map((a) => a.label), ['Float in tl', 'Floating in tr', 'Float in br', 'Move back to the pinned bar', 'Unpin']);
  const own = out.find((a) => a.key === 'corner-tr');
  assert.equal(own.checked, true);
  assert.equal(own.disabled, true);
});

test('the panel region (no corners, no bar): only Unpin', () => {
  const out = tileActions({ corners: [], toBar: false }, WORDS, { corner: run, toBar: run, close: run });
  assert.deepEqual(out.map((a) => a.label), ['Unpin']);
  assert.equal(out[0].sep, false);
});

test('the touch query and the target size', () => {
  assert.equal(TOUCH_MEDIA, '(hover: none), (pointer: coarse)');
  assert.equal(TOUCH_TARGET, 44);
});

test("the pinned bar's menu: Move to top / bottom / left / right (current ticked), Hide", () => {
  const got = [];
  const act = { move: (e) => got.push(['move', e]), resetSize: () => got.push(['reset']), hide: () => got.push(['hide']) };
  const out = barActions({ edge: 'left' }, act);
  assert.deepEqual(out.map((a) => a.label), ['Move to top', 'Move to bottom', 'Move to left', 'Move to right', 'Hide pinned windows']);
  assert.deepEqual(out.map((a) => !!a.checked), [false, false, true, false, false]);
  assert.equal(out[2].disabled, true, 'the current edge is not a move');
  assert.ok(out.every((a) => !a.danger), 'hiding keeps the pins: not destructive');
  out[0].run(); out[3].run(); out[4].run();
  assert.deepEqual(got, [['move', 'top'], ['move', 'right'], ['hide']]);
  assert.deepEqual(BAR_EDGE_ORDER, ['top', 'bottom', 'left', 'right']);
});

test("the pinned bar's menu offers Reset bar size only while the size is not the default", () => {
  const act = { move() {}, resetSize() {}, hide() {} };
  assert.ok(!barActions({ edge: 'bottom' }, act).some((a) => a.key === 'size-reset'));
  const out = barActions({ edge: 'bottom', sizeChanged: true }, act);
  assert.deepEqual(out.map((a) => a.key), ['edge-top', 'edge-bottom', 'edge-left', 'edge-right', 'size-reset', 'hide']);
  assert.equal(out[1].checked, true);
});

test("the menu's header x dismisses, or closes the item when it says so (item 157)", () => {
  assert.deepEqual(headerX(null), { label: 'Close', run: null });
  assert.deepEqual(headerX({ label: 'Close this view' }), { label: 'Close', run: null }, 'no run: a plain dismiss');
  const run = () => 'closed';
  const x = headerX({ label: 'Close this view', run });
  assert.equal(x.label, 'Close this view');
  assert.equal(x.run, run);
  assert.equal(headerX({ run }).label, 'Close');
});
