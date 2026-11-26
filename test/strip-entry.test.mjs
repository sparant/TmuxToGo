// Unit tests for strip-entry.js: which capture a swipe-strip page shows. Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseEntry, entryKey, needsDraw } from '../resources/js/strip-entry.js';

const cacheOf = (m) => ({ get: (id) => m[id], fresh: (id) => null });
const old = { data: 'QQ==', hash: 'h1', gen: 1, capturedAt: 1 };   // 1970: far older than 10 s

test('a capture of any age is the entry (fresh() would say none)', () => {
  assert.equal(chooseEntry(cacheOf({ a: old }), 'a'), old);
});
test('no capture, or one without a screen: no entry (the label)', () => {
  assert.equal(chooseEntry(cacheOf({}), 'a'), null);
  assert.equal(chooseEntry(cacheOf({ a: { hash: 'x' } }), 'a'), null);
  assert.equal(chooseEntry(null, 'a'), null);
});
test('redraw on arrival: the label gives way, an older capture is replaced, the same one is not redrawn', () => {
  assert.equal(needsDraw(null, null), false);
  assert.equal(needsDraw(null, old), true);
  const k = entryKey(old);
  assert.equal(needsDraw(k, old), false);
  assert.equal(needsDraw(k, { ...old, hash: 'h2', gen: 2, capturedAt: 5 }), true);
});
