// A visit made before the shared state's first load survives that load.
//
// Found by instrumenting the phone app: on a freshly started tmux server the recents
// strip sometimes stayed empty (no tab, no "…") until the next switch. The page had
// recorded the window it opened on (noteItemAccess -> admitRecent), but the first load
// then handed RecentsPersistence.adopt the stored strip — empty, or another list — and
// SplitManager's subscriber replaced the strip with it. Nothing recorded the window
// again until the user switched. The visit is now kept (noteVisit) and put back on
// top of whatever the first load brings, so the next persist publishes it.
//
// These drive SplitManager's boot order against the real StateStore: restore at
// construction, the visit, the first load (adopt in the store subscriber, exactly as
// _restoreRecents does), then the refresh's persist.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RecentsPersistence, admitRecent, mergePageLocal } from '../resources/js/recents-strip.js';
import { StateStore } from '../resources/js/state-store.js';

const entry = (id, extra = {}) => ({ id, index: 1, name: id, session: 'services', ...extra });
const ids = (list) => list.map((e) => e.id);

// A Map-backed localStorage, so a page can boot from an offline cache.
function withStorage() {
  const m = new Map();
  globalThis.localStorage = {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
  return () => { delete globalThis.localStorage; };
}

// SplitManager's half: the strip, the subscriber _restoreRecents installs, and the
// visit path of noteItemAccess.
function bootPage(store) {
  const p = new RecentsPersistence(store, 'recentTabs');
  const page = { p, items: p.restore() };
  store.subscribe((_s, fromRemote) => {
    if (!fromRemote) return;
    const next = p.adopt();
    if (next) page.items = mergePageLocal(next, page.items);
  });
  page.visit = (e) => {
    page.items = admitRecent(page.items, e);
    p.noteVisit?.(e);
  };
  return page;
}

test('a visit before the first load is on the strip after it, though the stored strip is empty', () => {
  const restoreStorage = withStorage();
  try {
    // The browser last talked to a tmux server that has since been killed: its cache
    // still holds that server's strip.
    const old = new StateStore();
    old.load(JSON.stringify({ v: 1, rev: 9, recentTabs: { windows: [entry('@3'), entry('@4')] } }), 'srv-old');

    // The page boots from that cache, and the window it opens on is a visit — all
    // before the new server's state has arrived.
    const store = new StateStore();
    const page = bootPage(store);
    assert.deepEqual(ids(page.items), ['@3', '@4'], 'booted from the old server\'s cache');
    page.visit(entry('@0'));
    assert.equal(page.p.persist(page.items), false, 'nothing is written before the first load');

    // The freshly started server's state: an empty strip.
    store.load(JSON.stringify({ v: 1, rev: 1, recentTabs: { windows: [] } }), 'srv-new');
    assert.equal(store.loadedOnce, true);
    assert.deepEqual(ids(page.items), ['@0'], 'the visited window keeps its tab');

    // The next refresh publishes it.
    assert.equal(page.p.persist(page.items), true);
    assert.deepEqual(store.section('recentTabs').windows.map((e) => e.id), ['tmux:@0']);
  } finally {
    restoreStorage();
  }
});

test('a stored strip keeps its entries, with the early visits on top, most recent first', () => {
  // A cold browser: nothing cached. The tmux server holds a strip built earlier.
  const store = new StateStore();
  const page = bootPage(store);
  page.visit(entry('@6'));   // in the stored strip already: moves on top, once
  page.visit(entry('@0'));

  store.load(JSON.stringify({ v: 1, rev: 4, recentTabs: { windows: [entry('@5'), entry('@6'), entry('@7')] } }));
  assert.deepEqual(ids(page.items), ['@0', '@6', '@5', '@7']);

  assert.equal(page.p.persist(page.items), true, 'the merged strip is published');
  assert.deepEqual(store.section('recentTabs').windows.map((e) => e.id), ['tmux:@0', 'tmux:@6', 'tmux:@5', 'tmux:@7']);
});
