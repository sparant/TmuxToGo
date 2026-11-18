// Pinned windows on screen (resources/js/pins-visible.js): what the recents strip omits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visiblePinnedIds } from '../resources/js/pins-visible.js';

const wins = [{ windowId: '@1', slot: 'bar' }, { windowId: '@2', slot: 'bar' }, { windowId: '@3', slot: 'tr' }];

test('desktop: the bar on screen and a corner box on screen — all three omitted (unchanged)', () => {
  assert.deepEqual(visiblePinnedIds({ wins, barShown: true, cornerShown: (c) => c === 'tr' }), ['@1', '@2', '@3']);
});

test('the bar not drawn (a narrow screen, nothing pinned to it on screen): only a shown corner box', () => {
  assert.deepEqual(visiblePinnedIds({ wins, barShown: false, cornerShown: (c) => c === 'tr' }), ['@3']);
  assert.deepEqual(visiblePinnedIds({ wins, barShown: false }), []);
});

test('a corner box omits only its own window', () => {
  assert.deepEqual(visiblePinnedIds({ wins: [{ windowId: '@3', slot: 'tr' }, { windowId: '@4', slot: 'bl' }], cornerShown: (c) => c === 'bl' }), ['@4']);
});

test('tucked away ("Hide pinned windows"): none omitted', () => {
  assert.deepEqual(visiblePinnedIds({ wins, hidden: true, barShown: true, cornerShown: () => true }), []);
});

test('split: the panel region showing Pinned omits all; showing anything else (parked) omits none', () => {
  assert.deepEqual(visiblePinnedIds({ wins, placement: 'region' }), ['@1', '@2', '@3']);
  assert.deepEqual(visiblePinnedIds({ wins, placement: 'parked', barShown: true, cornerShown: () => true }), []);
});

test('closed phone (full-screen grid): none omitted while it is closed, all while open', () => {
  assert.deepEqual(visiblePinnedIds({ wins, full: true, fullOpen: false, barShown: true }), []);
  assert.deepEqual(visiblePinnedIds({ wins, full: true, fullOpen: true }), ['@1', '@2', '@3']);
});

test('nothing pinned, or junk: nothing omitted', () => {
  assert.deepEqual(visiblePinnedIds({ wins: [], barShown: true }), []);
  assert.deepEqual(visiblePinnedIds({ wins: null, placement: 'region' }), []);
  assert.deepEqual(visiblePinnedIds({ wins: [null, { slot: 'bar' }], barShown: true }), []);
  assert.deepEqual(visiblePinnedIds(), []);
});
