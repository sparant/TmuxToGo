// Unit tests for mark-groups.js — how the windows sidebar lists the readers'
// captures and the scrollback marks: grouped by window, and in the tree placed
// beneath their window's row. Run with `node --test test/`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markGroups, groupRowIds, placeGroups, rowKeyOf } from '../resources/js/mark-groups.js';

const cap = (id, windowId, at, key = id) => ({ id, windowId, title: `t${windowId}`, at, key });
const mark = (id, windowId, at, c = '') => ({ id, windowId, title: `t${windowId}`, at, cap: c });

test('markGroups: one group per window, the most recent first', () => {
  const g = markGroups([cap('cap:1', '@1', 10)], [mark('m1', '@2', 30), mark('m2', '@1', 5)]);
  assert.deepEqual(g.map((x) => x.windowId), ['@2', '@1']);
  assert.deepEqual(g[1].caps.map((c) => c.id), ['cap:1']);
  assert.deepEqual(g[1].list.map((m) => m.id), ['m2']);
});

test('markGroups: a mark set in a capture is listed under that capture', () => {
  const g = markGroups([cap('cap:1', '@1', 10, 'k1')], [mark('m2', '@1', 20), mark('m1', '@1', 15, 'k1')]);
  assert.deepEqual(g[0].caps[0].marks.map((m) => m.id), ['m1']);
  assert.deepEqual(g[0].list.map((m) => m.id), ['m2']);
  assert.deepEqual(groupRowIds(g[0]), ['cap:1', 'm1', 'm2'], 'captures, their marks, then the window\'s own');
});

test('markGroups: a window\'s marks are in the order they were set', () => {
  const g = markGroups([], [mark('b', '@1', 20), mark('a', '@1', 10)]);
  assert.deepEqual(g[0].list.map((m) => m.id), ['a', 'b']);
});

test('placeGroups: beneath the first on-screen row of the window; the rest after', () => {
  const groups = markGroups([cap('cap:1', '@1', 10)], [mark('m', '@9', 20), mark('n', '@2', 5)]);
  const rows = [{ id: '@2', session: 'b' }, { id: '@1', session: 'a' }, { id: '@1', session: 'b' }];
  const { placed, rest } = placeGroups(groups, rows);
  assert.equal(placed.get(rowKeyOf('@1', 'a'))?.windowId, '@1', 'a linked window: under its first row only');
  assert.equal(placed.has(rowKeyOf('@1', 'b')), false);
  assert.equal(placed.get(rowKeyOf('@2', 'b'))?.windowId, '@2');
  assert.deepEqual(rest.map((g) => g.windowId), ['@9'], 'a window with no row on screen is still listed');
});

test('placeGroups: nothing on screen leaves every group in the rest, in order', () => {
  const groups = markGroups([], [mark('a', '@1', 1), mark('b', '@2', 2)]);
  const { placed, rest } = placeGroups(groups, []);
  assert.equal(placed.size, 0);
  assert.deepEqual(rest.map((g) => g.windowId), ['@2', '@1']);
});
