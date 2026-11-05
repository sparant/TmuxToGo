import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadBottomBar, saveBottomBar, BOTTOM_BAR_KEY } from '../resources/js/bottom-bar.js';

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

test('never picked means the sidebar, not the bar', () => {
  assert.equal(loadBottomBar(memStorage()), false);
});

test('picking the bar survives a reload; picking side clears it', () => {
  const s = memStorage();
  saveBottomBar(true, s);
  assert.equal(s.getItem(BOTTOM_BAR_KEY), '1');
  assert.equal(loadBottomBar(s), true);
  saveBottomBar(false, s);
  assert.equal(s.getItem(BOTTOM_BAR_KEY), null);
  assert.equal(loadBottomBar(s), false);
});

test('storage that throws reads as the sidebar', () => {
  const bad = { getItem() { throw new Error('denied'); } };
  assert.equal(loadBottomBar(bad), false);
  assert.doesNotThrow(() => saveBottomBar(true, { setItem() { throw new Error('full'); } }));
});
