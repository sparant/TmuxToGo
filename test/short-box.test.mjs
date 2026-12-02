// Unit tests for the shared short-box rule (resources/js/short-box.js): Exposé's head row
// (item 249) and the compact page dots (item 260) read it. Run with `node --test test/`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shortBox, SHORT_BELOW_HEIGHT, SHORT_MIN_WIDTH } from '../resources/js/short-box.js';
import { HEAD_ROW_BELOW_HEIGHT, HEAD_ROW_MIN_WIDTH, exposeHeadRow } from '../resources/js/expose-compact.js';
import { dotsCompact } from '../resources/js/tile-grid.js';

test('thresholds: under 600 high, at least 320 wide', () => {
  assert.equal(SHORT_BELOW_HEIGHT, 600);
  assert.equal(SHORT_MIN_WIDTH, 320);
  assert.equal(HEAD_ROW_BELOW_HEIGHT, SHORT_BELOW_HEIGHT, 'the head row shares it');
  assert.equal(HEAD_ROW_MIN_WIDTH, SHORT_MIN_WIDTH);
});

test('short boxes', () => {
  assert.equal(shortBox({ width: 585, height: 421 }), true, 'the propped panel half');
  assert.equal(shortBox({ width: 844, height: 390 }), true, 'a phone on its side');
  assert.equal(shortBox({ width: 382, height: 678 }), false, 'a phone upright');
  assert.equal(shortBox({ width: 1280, height: 800 }), false, 'a desktop window');
  assert.equal(shortBox({ width: 319, height: 300 }), false, 'too narrow');
  assert.equal(shortBox({ width: 500, height: 600 }), false, 'the threshold is not short');
  assert.equal(shortBox({}), false, 'not measured');
  assert.equal(shortBox({ width: NaN, height: 300 }), false);
});

test('the head row and the dots agree on every box', () => {
  for (const width of [0, 200, 319, 320, 585, 900, 1400]) {
    for (const height of [0, 300, 421, 599, 600, 900]) {
      const box = { width, height };
      assert.equal(exposeHeadRow({ compact: true, ...box }), shortBox(box), JSON.stringify(box));
      assert.equal(dotsCompact({}, box), shortBox(box), JSON.stringify(box));
    }
  }
});
