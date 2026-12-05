// Item 299: a hold on a recents tab stands for every kind, not only those with a preview.
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KIND, VIEW_KINDS, holdStands, kindTraits } from '../resources/js/view-item.js';

const item = (kind) => ({ kind, id: `${kind}:x` });

test('every kind that takes a recents tab says whether it previews', () => {
  for (const [k, t] of Object.entries(VIEW_KINDS)) assert.equal(typeof t.previews, 'boolean', k);
  assert.equal(kindTraits('nonsense').previews, false);
});

test('a hold on a service tab stands with no preview: it is the same arm as a window\'s', () => {
  assert.equal(holdStands(item(KIND.INSTANCE), false), true);
  assert.equal(holdStands(item(KIND.SERVICE), false), true);
});

test('a hold on a kind that previews stands only while its preview is up', () => {
  for (const k of [KIND.WINDOW, KIND.CAPTURE, KIND.MARK]) {
    assert.equal(holdStands(item(k), true), true, k);
    assert.equal(holdStands(item(k), false), false, k);
  }
  assert.equal(holdStands({ id: '@1' }, false), false);   // an older entry without a kind is a window
});

test('every recents kind has a hold that stands once armed (the base is one rule, not per kind)', () => {
  for (const [k, t] of Object.entries(VIEW_KINDS)) {
    if (!t.recents) continue;
    assert.equal(holdStands(item(k), t.previews), true, k);
  }
});
