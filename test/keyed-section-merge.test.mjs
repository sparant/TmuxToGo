// Common-state sections keyed by id keep both browsers' keys when their writes collide
// (item 306: a capture's write in one view replaced the section holding another view's
// newly opened service, which closed it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mergeKeyed } from '../resources/js/section-merge.js';
import { StateStore } from '../resources/js/state-store.js';

test('our changed keys go on top of theirs; untouched keys take theirs', () => {
  assert.deepEqual(mergeKeyed({ a: 1, b: 2, c: 3 }, { a: 1, b: null, d: 4 }, { a: 9, b: 2, c: 3, e: 5 }), { a: 9, b: null, d: 4, e: 5 });
});

const run = (merge) => {
  const sent = [];
  const store = new StateStore({ cacheKey: 'wt-test-common', legacy: false });
  if (merge) store.registerMerge('svcInstances', mergeKeyed);
  store.setSender((j) => { sent.push(JSON.parse(j)); return true; });
  store.load({ v: 1, rev: 1 });
  store.patchSection('svcInstances', { s1: { service: 'nb', name: 'nb' } });
  store.flushNow();
  // Another browser's later write, built before ours reached it: no s1.
  store.load({ v: 1, rev: sent[0].rev + 1, captureApps: { cap: 'shell' } });
  const got = store.section('svcInstances').s1;
  clearTimeout(store._writeTimer);
  return got;
};

test('a service opened here survives another view\'s write that did not have it', () => {
  assert.ok(run(true));
  assert.equal(run(false), undefined, 'without the merge it is lost (else this test is blind)');
});

test('the page registers it for the keyed common sections', () => {
  const src = readFileSync(new URL('../resources/js/split-manager.js', import.meta.url), 'utf8');
  assert.match(src, /\[INSTANCES_SECTION, CAPTURE_NAMES, CAPTURE_APPS\]\) commonStore\.registerMerge\(s, mergeKeyed\)/);
});
