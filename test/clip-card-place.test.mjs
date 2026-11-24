import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipCardPlace, CARD_SHARE } from '../resources/js/clip-card-place.js';

const phone = { sidebar: { left: 60, right: 390 }, pane: { left: 0, right: 390 }, vw: 390, vh: 800 };
test('a phone: the card takes the half the finger is not in', () => {
  assert.deepEqual(clipCardPlace({ ...phone, row: { top: 600, bottom: 640 } }), { at: 'top', height: Math.round(800 * CARD_SHARE) });
  assert.equal(clipCardPlace({ ...phone, row: { top: 100, bottom: 140 } }).at, 'bottom');
});
test('room beside the sidebar: the card keeps the pane', () => {
  assert.equal(clipCardPlace({ sidebar: { left: 0, right: 260 }, pane: { left: 0, right: 1000 }, vw: 1000, vh: 800, row: { top: 100, bottom: 140 } }), null);
});
test('no overlap, or missing input: the pane', () => {
  assert.equal(clipCardPlace({ ...phone, sidebar: { left: 400, right: 700 }, row: { top: 1, bottom: 2 } }), null);
  assert.equal(clipCardPlace({ ...phone, row: null }), null);
});
