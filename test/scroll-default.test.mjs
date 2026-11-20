// The scroll-wheel default: the program when hosted by the iPhone app, else adaptive-probe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultScrollMode, setScrollHosted, onScrollDefaultChange } from '../resources/js/scroll-default.js';
import { readScroll } from '../resources/js/settings/terminal.js';

const deps = (scrollMode) => ({ stateStore: { section: () => (scrollMode === undefined ? {} : { scrollMode }) } });

test('not hosted, unset: adaptive-probe', () => {
  setScrollHosted(false);
  assert.equal(defaultScrollMode(), 'adaptive-probe');
  assert.equal(readScroll(deps()), 'adaptive-probe');
});
test('hosted, unset: app', () => {
  setScrollHosted(true);
  assert.equal(defaultScrollMode(), 'app');
  assert.equal(readScroll(deps()), 'app');
  setScrollHosted(false);
});
test('hosted, explicit buffer: buffer', () => {
  setScrollHosted(true);
  assert.equal(readScroll(deps('buffer')), 'buffer');
  setScrollHosted(false);
});
test('listeners hear a change, once', () => {
  let n = 0;
  const off = onScrollDefaultChange(() => { n++; });
  setScrollHosted(true); setScrollHosted(true); setScrollHosted(false);
  off();
  assert.equal(n, 2);
});
