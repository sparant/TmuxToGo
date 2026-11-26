// Unit tests for capture-head.js — what a capture's info strip says.
// Run with:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureStamp, captureSource } from '../resources/js/capture-head.js';

const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi).getTime();

test('stamp: today shows the time only', () => {
  const now = at(2026, 11, 26, 18, 0);
  assert.equal(captureStamp(at(2026, 11, 26, 7, 14), now, 'en-US'), 'Captured 07:14 AM');
});

test('stamp: an earlier day adds the date', () => {
  const now = at(2026, 11, 26, 18, 0);
  assert.equal(captureStamp(at(2026, 11, 25, 23, 5), now, 'en-US'), 'Captured Nov 25, 11:05 PM');
});

test('stamp: nothing before the copy was read', () => {
  assert.equal(captureStamp(0), '');
  assert.equal(captureStamp(undefined), '');
});

test('source: a live window is a control with its accessibility label', () => {
  const s = captureSource({ win: { id: '@3', name: 'build' }, title: 'main — window 2: build' });
  assert.equal(s.gone, false);
  assert.equal(s.label, 'Show window build');
  assert.equal(s.text, 'main — window 2: build');
  assert.equal(s.hint, '');
});

test('source: a closed window is plain text with a hint', () => {
  const s = captureSource({ win: null, title: 'main — window 2: build' });
  assert.equal(s.gone, true);
  assert.equal(s.hint, '(closed)');
  assert.equal(s.label, '');
  assert.equal(s.text, 'main — window 2: build');
});
