// Unit tests for the bug-prone parts of the shared StateStore: the debounced
// write-back and the rev-based conflict/echo protocol. Run with:
//
//     node --test test/
//
// state-store.js has no external imports (the browser resolves lit/@xterm via the
// importmap; these stores don't touch either), so it loads cleanly under node.
// localStorage/sessionStorage are absent in node — the stores' try/catch treats
// that as "no cache", which is exactly the fresh-client path we want to exercise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StateStore } from '../resources/js/state-store.js';
import { ClientStore } from '../resources/js/client-store.js';

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

// The first layout push, carrying no @wt_state (a tmux server nobody has written to
// yet). Every test that expects a WRITE has to do this first: nothing may be flushed
// before the authoritative server blob — or its absence — is known (decision 1 of
// plan-webtmux-harden-state.md). In the browser this happens within 500ms of boot,
// because load() runs on every layout push whether or not it carries a blob.
const firstPush = (store, state) => store.load(state);

test('debounced write-back coalesces rapid patches into one send with bumped rev', async () => {
  const store = new StateStore();
  const sends = [];
  store.setSender((json) => sends.push(JSON.parse(json)));
  firstPush(store);

  store.patchSection('sidebar', { overlay: false });
  store.patchSection('sidebar', { pinned: true });
  store.patch({ sessionOrder: ['a', 'b'] });

  assert.equal(sends.length, 0, 'nothing sent before the debounce elapses');
  await delay(500);

  assert.equal(sends.length, 1, 'the three patches coalesce into a single send');
  const blob = sends[0];
  assert.equal(blob.v, 1);
  assert.equal(blob.rev, 1, 'first write bumps rev 0 -> 1');
  assert.deepEqual(blob.sidebar, { overlay: false, pinned: true });
  assert.deepEqual(blob.sessionOrder, ['a', 'b']);
});

test('echo of our own write is suppressed (no re-apply, no rev change)', async () => {
  const store = new StateStore();
  const sends = [];
  store.setSender((json) => sends.push(JSON.parse(json)));
  firstPush(store);
  let emits = 0;
  store.subscribe(() => { emits += 1; });

  store.patch({ toolbar: { showBuild: true } });
  await delay(500);
  assert.equal(sends.length, 1);
  const emitsAfterLocal = emits;
  const ourBlob = sends[0]; // rev 1

  // The server echoes our own write back on the next layout push.
  store.load(JSON.stringify(ourBlob));
  assert.equal(store.appliedRev, 1, 'appliedRev unchanged by our echo');
  assert.equal(emits, emitsAfterLocal, 'no extra emit for our own echo');
});

test('a strictly-newer remote blob is adopted and applied fromRemote', async () => {
  const store = new StateStore();
  store.setSender(() => {});
  const remotes = [];
  store.subscribe((_s, fromRemote) => remotes.push(fromRemote));

  store.load(JSON.stringify({ v: 1, rev: 5, expose: { sort: 'recent' } }));
  assert.equal(store.appliedRev, 5);
  assert.equal(store.section('expose').sort, 'recent');
  assert.deepEqual(remotes, [true], 'exactly one apply, flagged fromRemote');

  // A stale/older push is ignored.
  store.load(JSON.stringify({ v: 1, rev: 3, expose: { sort: 'session' } }));
  assert.equal(store.section('expose').sort, 'recent', 'older rev does not clobber');
  assert.deepEqual(remotes, [true], 'no apply for the stale push');
});

test('a local write after adopting a remote rev bumps past it', async () => {
  const store = new StateStore();
  const sends = [];
  store.setSender((json) => sends.push(JSON.parse(json)));
  store.load(JSON.stringify({ v: 1, rev: 9, sidebar: { pinned: true } }));

  store.patchSection('sidebar', { overlay: false });
  await delay(500);
  assert.equal(sends.length, 1);
  assert.equal(sends[0].rev, 10, 'next write is max(appliedRev,lastWritten)+1');
  assert.equal(sends[0].sidebar.pinned, true, 'remote fields preserved');
  assert.equal(sends[0].sidebar.overlay, false, 'local change merged in');
});

test('the _applying guard blocks a subscriber from looping a write back in', async () => {
  const store = new StateStore();
  const sends = [];
  store.setSender((json) => sends.push(JSON.parse(json)));
  // A misbehaving subscriber that tries to write during an apply must be a no-op.
  store.subscribe(() => { store.patch({ sneaky: true }); });

  store.load(JSON.stringify({ v: 1, rev: 2, foo: 1 }));
  assert.equal(store.get('sneaky', undefined), undefined, 'guarded patch did not mutate');
  await delay(500);
  assert.equal(sends.length, 0, 'guarded patch scheduled no send');
});

// --- decision 1: the first-load gate ------------------------------------------
//
// Every clobber this plan set exists to stop has the same shape: a client writes
// state it read from its own localStorage CACHE before it has seen what the tmux
// server actually holds, and last-writer-wins hands the cache the win. The gate is
// one rule — no flush before the first load() — and it belongs in the store rather
// than in each of the four sections that would otherwise have to remember it.

test('nothing is flushed before the first layout push, and the held write goes out after', async () => {
  const store = new StateStore();
  const sends = [];
  store.setSender((json) => sends.push(JSON.parse(json)));

  // Boot-time write from cached state, before any server blob has been seen.
  store.patchSection('split', { regions: [] });
  await delay(500);
  assert.equal(sends.length, 0, 'the pre-load write is held, not sent');

  // The server's answer arrives: it holds a real split the user arranged elsewhere.
  store.load(JSON.stringify({ v: 1, rev: 4, split: { regions: [{ windowId: '@9' }] } }));
  await delay(500);

  assert.equal(sends.length, 1, 'the held write is flushed once the blob is known');
  assert.deepEqual(sends[0].split.regions, [], 'and it is replayed on top of the adopted blob');
  assert.equal(sends[0].rev, 5, 'on top of the server rev, not from a cached one');
});

test('onFirstLoad fires once after the first push, and immediately once already loaded', () => {
  const store = new StateStore();
  const order = [];
  store.onFirstLoad(() => order.push('early'));
  assert.deepEqual(order, [], 'not fired before any push');

  store.load(JSON.stringify({ v: 1, rev: 1 }));
  assert.equal(store.loadedOnce, true);
  assert.deepEqual(order, ['early']);

  store.onFirstLoad(() => order.push('late'));
  assert.deepEqual(order, ['early', 'late'], 'a late subscriber runs immediately');

  store.load(JSON.stringify({ v: 1, rev: 2 }));
  assert.deepEqual(order, ['early', 'late'], 'and never again on later pushes');
});

test('a push with no @wt_state still counts as loaded (a fresh tmux server)', async () => {
  const store = new StateStore();
  const sends = [];
  store.setSender((json) => sends.push(JSON.parse(json)));
  store.load(undefined);
  assert.equal(store.loadedOnce, true, 'the server answered: it holds nothing');

  store.patchSection('sidebar', { pinned: true });
  await delay(500);
  assert.equal(sends.length, 1, 'writes are allowed against a server with no blob');
});

// --- decision 3: the write-success contract -----------------------------------

test('patch/patchSection report whether the write was accepted', () => {
  const store = new StateStore();
  store.setSender(() => {});
  assert.equal(store.patch({ a: 1 }), true, 'an accepted top-level patch reports true');
  assert.equal(store.patchSection('sidebar', { pinned: true }), true);

  let inner = null;
  store.subscribe(() => { if (inner === null) inner = store.patchSection('sidebar', { pinned: false }); });
  store.load(JSON.stringify({ v: 1, rev: 3 }));
  assert.equal(inner, false, 'a patch swallowed by the _applying guard reports false');
});

// --- decision 4: equal revs are a collision, not a tie -------------------------

test('an equal-rev blob with DIFFERENT content is adopted (last writer wins, visibly)', () => {
  const store = new StateStore();
  store.setSender(() => {});
  store.load(JSON.stringify({ v: 1, rev: 5, expose: { sort: 'recent' } }));

  // Another client wrote rev 5 too — a collision. Under a strict `rev > appliedRev`
  // rule the two clients would sit on different content at the same rev forever.
  store.load(JSON.stringify({ v: 1, rev: 5, expose: { sort: 'session' } }));
  assert.equal(store.section('expose').sort, 'session', 'the server content wins');
  assert.equal(store.appliedRev, 5);
});

test('an equal-rev blob with the SAME content is still ignored (our own echo)', () => {
  const store = new StateStore();
  const sends = [];
  store.setSender((json) => sends.push(JSON.parse(json)));
  let applies = 0;
  store.subscribe((_s, fromRemote) => { if (fromRemote) applies += 1; });

  store.load(JSON.stringify({ v: 1, rev: 5, expose: { sort: 'recent' } }));
  assert.equal(applies, 1);
  // Key order differs; the content does not. A content hash, not a string compare.
  store.load(JSON.stringify({ rev: 5, expose: { sort: 'recent' }, v: 1 }));
  assert.equal(applies, 1, 'no re-apply for an echo of what we already hold');
});

test('two clients colliding on one rev converge on the server content', async () => {
  // One fake tmux server: whatever was written last is what the next push carries.
  let blob = null;
  const a = new StateStore();
  const b = new StateStore();
  // The server keeps the first write of a rev (webtty/tmux.go TmuxSetState).
  const keep = (json) => { if (!blob || JSON.parse(blob).rev < JSON.parse(json).rev) blob = json; return true; };
  a.setSender(keep);
  b.setSender(keep);
  a.load(undefined); b.load(undefined);

  a.patchSection('sidebar', { pinned: true });
  b.patchSection('sidebar', { pinned: false });
  await delay(500);
  // Both wrote rev 1; the server kept A's. B must not sit on its own rev-1 forever: it
  // adopts the stored blob, and its edit (which never landed) goes back on top.
  assert.equal(JSON.parse(blob).rev, 1);
  b.load(blob);
  assert.equal(b.section('sidebar').pinned, false, 'B puts its edit back on the stored blob');
  await delay(500);
  assert.equal(JSON.parse(blob).rev, 2);
  a.load(blob);
  assert.equal(a.section('sidebar').pinned, false, 'A converges on the server');
});

test('un-flushed local patches survive an adopt and are replayed on top', async () => {
  const store = new StateStore();
  const sends = [];
  store.setSender((json) => sends.push(JSON.parse(json)));
  store.load(JSON.stringify({ v: 1, rev: 2, sidebar: { pinned: true } }));

  // A local edit that has not yet reached the wire...
  store.patchSection('sidebar', { overlay: false });
  // ...and a remote blob lands first, replacing the whole state.
  store.load(JSON.stringify({ v: 1, rev: 3, sidebar: { pinned: false }, expose: { sort: 'recent' } }));

  assert.equal(store.section('sidebar').overlay, false, 'the un-flushed local edit is not lost');
  assert.equal(store.section('sidebar').pinned, false, 'the remote value it did not touch is adopted');
  assert.equal(store.section('expose').sort, 'recent');
  await delay(500);
  assert.equal(sends.length, 1);
  assert.equal(sends[0].rev, 4, 'the replayed edit is written on top of the remote rev');
});

test('an acked patch is not replayed a second time', async () => {
  const store = new StateStore();
  let blob = null;
  store.setSender((json) => { blob = json; return true; });
  store.load(undefined);
  store.patchSection('sidebar', { pinned: true });
  await delay(500);
  assert.ok(blob);

  // The server echoes our write, and then another client removes the key entirely.
  store.load(blob);
  store.load(JSON.stringify({ v: 1, rev: 2, sidebar: {} }));
  assert.equal(store.section('sidebar').pinned, undefined,
    'once the server has our write, a later removal is not undone by a replay');
});

// --- decision 5: a flush over a dead socket must not vanish --------------------

test('a send over a non-OPEN socket stays pending and is retried on resync', async () => {
  const store = new StateStore();
  const sends = [];
  let open = false;
  store.setSender((json) => { if (!open) return false; sends.push(JSON.parse(json)); return true; });
  store.load(undefined);

  store.patchSection('sidebar', { pinned: true });
  await delay(500);
  assert.equal(sends.length, 0, 'nothing reached the wire');
  assert.equal(store.lastWrittenRev, 0, 'and the rev was NOT claimed for a write that never left');

  open = true;
  store.resync();
  await delay(500);
  assert.equal(sends.length, 1, 'the reconnect re-flushes what was held');
  assert.equal(sends[0].sidebar.pinned, true);
});

test('a sender that throws is treated as a failed send, not as a completed one', async () => {
  const store = new StateStore();
  let boom = true;
  const sends = [];
  store.setSender((json) => { if (boom) throw new Error('ws closed'); sends.push(JSON.parse(json)); return true; });
  store.load(undefined);
  store.patchSection('pip', { hidden: true });
  await delay(500);
  assert.equal(store.lastWrittenRev, 0);

  boom = false;
  store.resync();
  await delay(500);
  assert.equal(sends.length, 1);
  assert.equal(sends[0].pip.hidden, true);
});

// --- decision 6: the offline cache is keyed per tmux server --------------------

test('the offline cache is scoped to the tmux server it was written under', async () => {
  const store = new StateStore();
  const keys = withFakeStorage(() => {
    const s = new StateStore();
    s.load(JSON.stringify({ v: 1, rev: 9, sidebar: { pinned: true } }), 'server-A');
    return Object.keys(globalThis.localStorage._data);
  });
  assert.ok(keys.some((k) => k.includes('server-A')), `cache key carries the server id: ${keys}`);
  assert.ok(store, 'the un-identified store still boots (old server, no identity)');
});

test('a different tmux server does not inherit the old server rev', () => {
  withFakeStorage(() => {
    const a = new StateStore();
    a.load(JSON.stringify({ v: 1, rev: 40, sidebar: { pinned: true } }), 'server-A');

    // Same browser, same localStorage, but the socket now points at a NEW tmux
    // server whose own blob is at rev 2. Under one shared cache key the cached
    // rev 40 would suppress every push until the new server climbed past it.
    const b = new StateStore();
    b.load(JSON.stringify({ v: 1, rev: 2, sidebar: { pinned: false } }), 'server-B');
    assert.equal(b.section('sidebar').pinned, false, 'the new server blob is adopted');
    assert.equal(b.appliedRev, 2);
  });
});

test('a server with no identity keeps using the legacy shared cache key', () => {
  withFakeStorage(() => {
    const a = new StateStore();
    a.load(JSON.stringify({ v: 1, rev: 3, sidebar: { pinned: true } }));
    assert.ok(Object.keys(globalThis.localStorage._data).includes('webtmux-state'),
      'no identity -> today\'s key, so an older webtmux server keeps its cache');
  });
});

// --- view profiles: a keyed cache and the claim of a seeded blob -----------------

test('view profile: default options leave the cache key and migration as before', () => {
  withFakeStorage(() => {
    localStorage.setItem('webtmux-pinned', 'true');
    const a = new StateStore();
    a.load(JSON.stringify({ v: 1, rev: 3, sidebar: { pinned: true } }), 'srv');
    assert.deepEqual(Object.keys(globalThis.localStorage._data).filter((k) => k.startsWith('webtmux-state')).sort(),
      ['webtmux-state', 'webtmux-state-server', 'webtmux-state:srv']);
  });
});

test('view profile: the cache key carries @<profileKey>, one cache per profile', () => {
  withFakeStorage(() => {
    const a = new StateStore({ profileKey: 'desktop-default' });
    a.load(JSON.stringify({ v: 1, rev: 3, sidebar: { pinned: true } }), 'srv');
    const b = new StateStore({ profileKey: 'iphone-default' });
    b.load(JSON.stringify({ v: 1, rev: 9, sidebar: { pinned: false } }), 'srv');
    const keys = Object.keys(globalThis.localStorage._data);
    assert.ok(keys.includes('webtmux-state:srv@desktop-default'), String(keys));
    assert.ok(keys.includes('webtmux-state:srv@iphone-default'), String(keys));
    const again = new StateStore({ profileKey: 'desktop-default' });
    assert.equal(again.section('sidebar').pinned, true, 'reboots from its own cache');
    assert.equal(again.appliedRev, 3);
  });
});

test('view profile: an empty keyed cache boots from the pre-profile cache and copies it', () => {
  withFakeStorage(() => {
    localStorage.setItem('webtmux-state', JSON.stringify({ v: 1, rev: 5, pip: { wins: ['@1'] } }));
    const s = new StateStore({ profileKey: 'iphone-default' });
    assert.deepEqual(s.section('pip').wins, ['@1']);
    assert.equal(s.appliedRev, 5);
    assert.ok('webtmux-state@iphone-default' in globalThis.localStorage._data, 'written under the new key');
    // The new key now wins over later changes to the plain cache.
    localStorage.setItem('webtmux-state', JSON.stringify({ v: 1, rev: 99, pip: { wins: ['@9'] } }));
    assert.deepEqual(new StateStore({ profileKey: 'iphone-default' }).section('pip').wins, ['@1']);
  });
});

test('view profile: without a profile key the plain cache is the cache, no fallback loop', () => {
  withFakeStorage(() => {
    localStorage.setItem('webtmux-state', JSON.stringify({ v: 1, rev: 5, pip: { wins: ['@1'] } }));
    const s = new StateStore();
    assert.deepEqual(s.section('pip').wins, ['@1']);
    assert.ok(!('webtmux-state@' in globalThis.localStorage._data));
  });
});

test('view profile: legacy:false skips the old-key migration', () => {
  withFakeStorage(() => {
    localStorage.setItem('webtmux-pinned', 'true');
    const keep = new StateStore();
    const skip = new StateStore({ cacheKey: 'webtmux-common', legacy: false });
    assert.ok(Object.keys(keep.state).length > 0, 'the default store migrates it');
    assert.deepEqual(skip.state, {});
  });
});

test('claim: a blob loaded with `from` is written once to the own option', async () => {
  const store = new StateStore({ profileKey: 'iphone-default' });
  const sends = [];
  store.setSender((json) => sends.push(JSON.parse(json)));
  store.load(JSON.stringify({ v: 1, rev: 4, pip: { wins: ['@1'] } }), undefined, { from: '@wt_state' });
  await delay(500);
  assert.equal(sends.length, 1, 'claimed');
  assert.equal(sends[0].rev, 5);
  assert.deepEqual(sends[0].pip.wins, ['@1']);
  // A later push with `from` still set (the write has not been seen back yet) claims no more.
  store.load(JSON.stringify({ v: 1, rev: 4, pip: { wins: ['@1'] } }), undefined, { from: '@wt_state' });
  await delay(500);
  assert.equal(sends.length, 1, 'once per boot');
});

test('claim: no `from` means no write', async () => {
  const store = new StateStore({ profileKey: 'iphone-default' });
  const sends = [];
  store.setSender((json) => sends.push(JSON.parse(json)));
  store.load(JSON.stringify({ v: 1, rev: 4, pip: { wins: ['@1'] } }));
  store.load(JSON.stringify({ v: 1, rev: 4, pip: { wins: ['@1'] } }), undefined, {});
  store.load(JSON.stringify({ v: 1, rev: 4, pip: { wins: ['@1'] } }), undefined, { from: '' });
  await delay(500);
  assert.equal(sends.length, 0);
});

test('claim: a read-only store never claims', async () => {
  const store = new StateStore({ profileKey: 'iphone-default' });
  const sends = [];
  store.setSender((json) => sends.push(JSON.parse(json)));
  store.setReadOnly(true);
  store.load(JSON.stringify({ v: 1, rev: 4, pip: { wins: ['@1'] } }), undefined, { from: '@wt_state' });
  await delay(500);
  assert.equal(sends.length, 0);
  assert.deepEqual(store.section('pip').wins, ['@1'], 'it still reads the seed');
});

// A minimal localStorage, installed only for the duration of `fn`. The stores read
// it lazily (in their constructor), so this works regardless of import order — only
// the module-level singleton is fixed at import time, and these tests never use it.
function withFakeStorage(fn) {
  const data = Object.create(null);
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  globalThis.localStorage = {
    _data: data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; },
  };
  try { return fn(); } finally {
    if (prev) Object.defineProperty(globalThis, 'localStorage', prev);
    else delete globalThis.localStorage;
  }
}

test('ClientStore get/patch works in-memory when sessionStorage is absent', () => {
  const cs = new ClientStore();
  assert.equal(cs.get('focusedIndex', 0), 0);
  cs.patch({ focusedIndex: 2 });
  assert.equal(cs.get('focusedIndex', 0), 2);
  cs.patchSection('sidebar', { collapsed: true });
  assert.deepEqual(cs.section('sidebar'), { collapsed: true });
});

test('dropSection removes a section from the blob it sends, and survives an adopt until acked', async () => {
  const store = new StateStore();
  const sends = [];
  store.setSender((json) => sends.push(JSON.parse(json)));
  firstPush(store, JSON.stringify({ v: 1, rev: 3, 'split@old': { at: 1 }, sidebar: { pinned: true } }));
  assert.equal(store.dropSection('split@absent'), false, 'nothing to remove');
  assert.equal(store.dropSection('split@old'), true);
  assert.equal('split@old' in store.state, false);
  // Another client's blob arrives before our write went out: the drop is replayed on top.
  store.load(JSON.stringify({ v: 1, rev: 4, 'split@old': { at: 1 }, sidebar: { pinned: false } }));
  assert.equal('split@old' in store.state, false, 'replayed over the adopt');
  assert.equal(store.state.sidebar.pinned, false, 'the rest is the server\'s');
  await delay(500);
  assert.equal(sends.length, 1);
  assert.equal('split@old' in sends[0], false, 'not in what is sent');
});
