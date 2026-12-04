// Item 290: exactly one recents tab is active, whatever kind the focused view shows.
// The old window-tab rule (id === activeWindowId && session, minus readerFocused) knew a
// reader but not a service cover, so a focused service lit its tab AND the window under it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tabActive, windowItem, captureItem, markItem, instanceItem } from '../resources/js/view-item.js';

const win = (id, session = 's') => windowItem(id, session, { index: 1, name: 'w' });
const tabs = () => [win('@3'), captureItem(7, { windowId: '@3' }), markItem('m1', { windowId: '@3', text: 'x' }), instanceItem('abc', { name: 'Mdbook' })];
const activeOf = (focused, list = tabs(), o) => list.filter((e) => tabActive(focused, e, o)).map((e) => e.id);

test('a service cover over a region: only its tab is active, not the window under it', () => {
  assert.deepEqual(activeOf(instanceItem('abc', { name: 'Mdbook' })), ['svcinst:abc']);
});
test('a capture reader: only its tab', () => {
  assert.deepEqual(activeOf(captureItem(7, { windowId: '@3' })), ['cap:7']);
});
test('a mark: only its tab', () => {
  assert.deepEqual(activeOf(markItem('m1', { windowId: '@3', text: 'x' })), ['mark:m1']);
});
test('a plain window focused stays active', () => {
  assert.deepEqual(activeOf(win('@3')), ['@3']);
});
test('a window linked into two sessions is two items', () => {
  const list = [win('@3', 'a'), win('@3', 'b')];
  assert.deepEqual(list.map((e) => tabActive(win('@3', 'b'), e)), [false, true]);
});
test('a pending feed outline holds the window tab inactive', () => {
  assert.equal(tabActive(win('@3'), win('@3'), { feedHolds: true }), false);
});
test('nothing focused: nothing active', () => {
  assert.deepEqual(activeOf(null), []);
});
test('split-manager builds every tab through tabActive (no window-only rule)', () => {
  const src = readFileSync(new URL('../resources/js/split-manager.js', import.meta.url), 'utf8');
  assert.ok(!/const readerFocused/.test(src), 'readerFocused rule is gone');
  assert.ok(!/e\.id === activeId && e\.session === focusedSession/.test(src));
  assert.equal((src.match(/active: tabActive\(/g) || []).length, 2);
});
