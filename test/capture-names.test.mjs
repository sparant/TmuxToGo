import test from 'node:test';
import assert from 'node:assert/strict';
import { captureName, parseCaptureName, captureSlug, isCaptureName } from '../resources/js/capture-names.js';

test('a capture name round-trips and matches the server format', () => {
  const n = captureName('@12', 'build logs/α', 1731942000123);
  assert.equal(n, 'tmuxtogo-cap-w12-1731942000123-build-logs');
  assert.deepEqual(parseCaptureName(n), { windowId: '@12', at: 1731942000123, slug: 'build-logs' });
});

test('names that are not captures do not parse', () => {
  for (const bad of ['buffer0', 'tmuxtogo-cap-', 'tmuxtogo-cap-w1-12-x', 'tmuxtogo-cap-w1-1731942000123-a b']) {
    assert.equal(parseCaptureName(bad), null, bad);
  }
  assert.equal(captureName('%3', 'x'), '');
  assert.equal(isCaptureName('tmuxtogo-cap-anything'), true);
  assert.equal(isCaptureName('buffer3'), false);
});

test('the slug is short and tidy', () => {
  assert.equal(captureSlug('  a  b  '), 'a-b');
  assert.ok(captureSlug('ab '.repeat(40)).length <= 40);
  assert.equal(captureSlug(''), '');
  assert.equal(captureName('@1', '', 1731942000123), 'tmuxtogo-cap-w1-1731942000123-');
});
