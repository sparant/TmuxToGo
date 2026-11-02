// The browser half of "send a screen only when it changed" (capture.go). Run with:
//
//     node --test test/
//
// The server never remembers what a browser holds; each request names it. So the
// properties that keep a screen from going stale live here: a `same` is taken only
// against the very screen it names, and a reply older than what is held is dropped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CaptureCache } from '../resources/js/capture-cache.js';

const cap = (over) => ({
  windowId: '@1', sessionName: 's', index: 0, name: 'w', cols: 80, rows: 24,
  capturedAt: 100, data: 'AAAA', hash: 'h1', gen: 1, ...over,
});

function cacheWithSends() {
  const sent = [];
  const cache = new CaptureCache((windows, force, have) => sent.push({ windows, force, have }));
  cache.debounceMs = 0;
  return { cache, sent };
}

test('a request names the hash of every screen held', () => {
  const { cache, sent } = cacheWithSends();
  cache.ingest({ epoch: 'e', captures: [cap(), cap({ windowId: '@2', hash: 'h2' })] });
  cache.request('all', true);
  cache.request(['@2', '@9'], true);
  assert.deepEqual(sent[0].have, { '@1': 'h1', '@2': 'h2' });
  assert.deepEqual(sent[1].have, { '@2': 'h2' }, 'only the windows asked about, and only held ones');
});

test('same keeps the held screen and takes the new date and gen', () => {
  const { cache } = cacheWithSends();
  cache.ingest({ epoch: 'e', captures: [cap()] });
  cache.ingest({ epoch: 'e', captures: [cap({ data: '', same: true, capturedAt: 160, gen: 7 })] });
  const c = cache.get('@1');
  assert.equal(c.data, 'AAAA');
  assert.equal(c.capturedAt, 160, 'an unchanged screen is still a fresh one');
  assert.equal(c.gen, 7);
  assert.equal(c.same, false, 'what is held is always a whole screen');
});

test('same for a screen no longer held is dropped, and the next request asks in full', () => {
  const { cache, sent } = cacheWithSends();
  cache.ingest({ epoch: 'e', captures: [cap()] });
  cache.ingest({ epoch: 'e', captures: [cap({ data: 'BBBB', hash: 'h2', gen: 2 })] }); // moved on
  cache.ingest({ epoch: 'e', captures: [cap({ data: '', same: true, hash: 'h1', gen: 3 })] });
  assert.equal(cache.get('@1').data, 'BBBB');
  assert.equal(cache.get('@1').hash, 'h2');
  cache.request(['@1'], true);
  assert.deepEqual(sent.at(-1).have, { '@1': 'h2' });
});

test('same for a window never held is dropped, not drawn blank', () => {
  const { cache } = cacheWithSends();
  cache.ingest({ epoch: 'e', captures: [cap({ data: '', same: true })] });
  assert.equal(cache.get('@1'), undefined);
});

test('an overtaken reply does not take a screen back in time', () => {
  const { cache } = cacheWithSends();
  cache.ingest({ epoch: 'e', captures: [cap({ data: 'NEW', hash: 'hn', gen: 9 })] });
  cache.ingest({ epoch: 'e', captures: [cap({ data: 'OLD', hash: 'ho', gen: 4 })] });
  assert.equal(cache.get('@1').data, 'NEW');
});

test('a restarted server starts a new gen sequence, which is taken', () => {
  const { cache } = cacheWithSends();
  cache.ingest({ epoch: 'e1', captures: [cap({ data: 'OLD', gen: 900 })] });
  cache.ingest({ epoch: 'e2', captures: [cap({ data: 'NEW', hash: 'h9', gen: 1 })] });
  assert.equal(cache.get('@1').data, 'NEW');
});

test('a full reply keeps a placement whose entry was dropped as stale', () => {
  const { cache } = cacheWithSends();
  cache.ingest({ epoch: 'e', full: true, captures: [cap({ gen: 9 })] });
  cache.ingest({ epoch: 'e', full: true, captures: [cap({ gen: 4 })] });
  assert.equal(cache.placementCount, 1);
});

test('a server without hashes or gens still works as before', () => {
  const { cache, sent } = cacheWithSends();
  const old = { windowId: '@1', sessionName: 's', index: 0, name: 'w', cols: 80, rows: 24, capturedAt: 1, data: 'X' };
  cache.ingest({ captures: [old] });
  cache.ingest({ captures: [{ ...old, data: 'Y', capturedAt: 2 }] });
  assert.equal(cache.get('@1').data, 'Y');
  cache.request('all', true);
  assert.deepEqual(sent.at(-1).have, {});
});
