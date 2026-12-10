// windowStart — which five boxes of the ⌃⌥L switcher bar are on screen.
// components/mru-switcher.js imports lit, so the pure helper is loaded by
// stubbing that import out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../resources/js/components/mru-switcher.js', import.meta.url), 'utf8');
const pure = src.slice(src.indexOf('export const VISIBLE'), src.indexOf('class TmuxToGoMruSwitcher'));
const { VISIBLE, windowStart } = await import('data:text/javascript,' + encodeURIComponent(pure));

test('five boxes at a time', () => assert.equal(VISIBLE, 5));

test('a short list never slides', () => {
  for (let pos = 0; pos < 5; pos++) assert.equal(windowStart(pos, 0, 5), 0);
});

test('walking within the row leaves it still', () => {
  assert.equal(windowStart(2, 0, 9), 0);
  assert.equal(windowStart(4, 0, 9), 0);
  assert.equal(windowStart(5, 3, 9), 3);
});

test('stepping past the right edge slides by one', () => {
  assert.equal(windowStart(5, 0, 9), 1);
  assert.equal(windowStart(8, 1, 9), 4);
});

test('stepping back past the left edge slides back', () => {
  assert.equal(windowStart(3, 4, 9), 3);
});

test('wrapping to the front or the back jumps the row there', () => {
  assert.equal(windowStart(0, 4, 9), 0);
  assert.equal(windowStart(8, 0, 9), 4);
});

test('a row left past the end (the list shrank) is pulled back in', () => {
  assert.equal(windowStart(2, 7, 6), 1);
});
