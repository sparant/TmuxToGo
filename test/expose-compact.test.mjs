// Unit tests for Exposé's compact header decision and its options button's dot
// (resources/js/expose-compact.js). Run with:
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  exposeCompact, exposeNonDefault, EXPOSE_DEFAULTS, COMPACT_BELOW_HEIGHT, COMPACT_BELOW_WIDTH,
  exposeHeadRow, HEAD_ROW_BELOW_HEIGHT, HEAD_ROW_MIN_WIDTH,
} from '../resources/js/expose-compact.js';

test('thresholds: compact below 600 px high or 700 px wide', () => {
  assert.equal(COMPACT_BELOW_HEIGHT, 600);
  assert.equal(COMPACT_BELOW_WIDTH, 700);
});

test('a big desktop window with a mouse keeps the full header', () => {
  assert.equal(exposeCompact({ width: 1400, height: 900 }), false);
  assert.equal(exposeCompact({ width: 700, height: 600 }), false, 'the thresholds themselves are not small');
});

test('a small box is compact, by either side', () => {
  assert.equal(exposeCompact({ width: 1400, height: 599 }), true);
  assert.equal(exposeCompact({ width: 699, height: 900 }), true);
  assert.equal(exposeCompact({ width: 585, height: 421 }), true, "the fold's panel half");
  assert.equal(exposeCompact({ width: 382, height: 678 }), true, 'a phone');
});

test('the panel region, a coarse pointer, or a host drawing the settings: compact whatever the size', () => {
  assert.equal(exposeCompact({ region: true, width: 1400, height: 900 }), true);
  assert.equal(exposeCompact({ coarse: true, width: 1400, height: 900 }), true);
  assert.equal(exposeCompact({ hosted: true, width: 1400, height: 900 }), true);
});

test('a box not measured yet (0, NaN, missing) does not count as small', () => {
  assert.equal(exposeCompact({}), false);
  assert.equal(exposeCompact(), false);
  assert.equal(exposeCompact({ width: 0, height: 0 }), false);
  assert.equal(exposeCompact({ width: NaN, height: 900 }), false);
  assert.equal(exposeCompact({ width: 0, height: 400 }), true, 'the measured side still counts');
});

test('defaults are what an empty store reads as', () => {
  assert.deepEqual({ ...EXPOSE_DEFAULTS }, { statusFilter: 'all', searchBuffers: false, grid: 3, sort: 'session' });
  assert.ok(Object.isFrozen(EXPOSE_DEFAULTS));
});

test('the dot: no option off its default, no dot', () => {
  assert.deepEqual(exposeNonDefault({ ...EXPOSE_DEFAULTS }), []);
  assert.deepEqual(exposeNonDefault({}), [], 'nothing known, nothing changed');
});

test('the dot: each option off its default is named, in a fixed order', () => {
  assert.deepEqual(exposeNonDefault({ ...EXPOSE_DEFAULTS, statusFilter: 'attention' }), ['statusFilter']);
  assert.deepEqual(exposeNonDefault({ ...EXPOSE_DEFAULTS, searchBuffers: true }), ['searchBuffers']);
  assert.deepEqual(exposeNonDefault({ ...EXPOSE_DEFAULTS, grid: 2 }), ['grid']);
  assert.deepEqual(exposeNonDefault({ ...EXPOSE_DEFAULTS, sort: 'recent' }), ['sort']);
  assert.deepEqual(exposeNonDefault({ sort: 'recent', grid: 2, statusFilter: 'idle', searchBuffers: true }),
    ['statusFilter', 'searchBuffers', 'grid', 'sort']);
});

test('the dot compares exactly (a stored "3" is not the default 3)', () => {
  assert.deepEqual(exposeNonDefault({ grid: '3' }), ['grid']);
});

test('head row (item 249): a short compact box carries the session name; a tall or narrow one does not', () => {
  assert.equal(HEAD_ROW_BELOW_HEIGHT, 600);
  assert.equal(HEAD_ROW_MIN_WIDTH, 320);
  assert.equal(exposeHeadRow({ compact: true, width: 520, height: 300 }), true, "a propped split's panel region (portrait)");
  assert.equal(exposeHeadRow({ compact: true, width: 585, height: 421 }), true, "the fold's panel half");
  assert.equal(exposeHeadRow({ compact: true, width: 800, height: 360 }), true, 'a phone on its side');
  assert.equal(exposeHeadRow({ compact: true, width: 382, height: 678 }), false, 'a phone held upright has the room');
  assert.equal(exposeHeadRow({ compact: true, width: 300, height: 400 }), false, 'too narrow: the field keeps its width');
  assert.equal(exposeHeadRow({ compact: false, width: 900, height: 500 }), false, 'the full header is not touched');
  assert.equal(exposeHeadRow({ compact: true, width: 0, height: 0 }), false, 'a box not measured yet does not count');
});
