// Unit tests for the per-browser terminal text size. Run with:
//
//     node --test test/
//
// font-size.js is dependency-free; storage is injected, so no localStorage shim
// is needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FONT_SIZE_KEY, FONT_SIZE_DEFAULT, FONT_SIZE_MIN, FONT_SIZE_MAX,
  clampFontSize, loadFontSize, saveFontSize,
} from '../resources/js/font-size.js';

function memStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    map: m,
  };
}

test('clamp keeps sizes whole and in range', () => {
  assert.equal(clampFontSize(13.6), 14);
  assert.equal(clampFontSize(1), FONT_SIZE_MIN);
  assert.equal(clampFontSize(500), FONT_SIZE_MAX);
  assert.equal(clampFontSize('abc'), FONT_SIZE_DEFAULT);
});

test('an unset browser has no pick, so the server preference can apply', () => {
  assert.equal(loadFontSize(memStorage()), null);
  assert.equal(loadFontSize(memStorage({ [FONT_SIZE_KEY]: '' })), null);
  assert.equal(loadFontSize(memStorage({ [FONT_SIZE_KEY]: 'junk' })), null);
});

test('a saved size round-trips, clamped', () => {
  const st = memStorage();
  assert.equal(saveFontSize(16, st), 16);
  assert.equal(loadFontSize(st), 16);
  assert.equal(saveFontSize(99, st), FONT_SIZE_MAX);
  assert.equal(loadFontSize(st), FONT_SIZE_MAX);
});

test('saving null forgets the pick', () => {
  const st = memStorage({ [FONT_SIZE_KEY]: '18' });
  assert.equal(saveFontSize(null, st), null);
  assert.equal(st.map.has(FONT_SIZE_KEY), false);
  assert.equal(loadFontSize(st), null);
});

test('a throwing storage (private mode) does not break anything', () => {
  const bad = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } };
  assert.equal(loadFontSize(bad), null);
  assert.equal(saveFontSize(12, bad), 12);
});
