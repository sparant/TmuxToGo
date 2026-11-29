// Unit tests for section-merge.js (the three-way merges for the shared list sections)
// and for StateStore rule 5, which applies them when two browsers write at once.
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeRecency, mergeRecentTabs } from '../resources/js/section-merge.js';
import { StateStore } from '../resources/js/state-store.js';
import { fromRef } from '../resources/js/item-ref.js';

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const tab = (id, session = 'dev') => ({ id, session, index: 0, name: id });
const ids = (sec) => sec.windows.map((e) => e.id);

// ---- mergeRecentTabs ----------------------------------------------------------------

test('tabs: both browsers add a window — both are kept', () => {
  const base = { windows: [tab('@1'), tab('@2')] };
  const mine = { windows: [tab('@1'), tab('@2'), tab('@5')] };
  const remote = { windows: [tab('@1'), tab('@2'), tab('@6')] };
  assert.deepEqual(ids(mergeRecentTabs(base, mine, remote)), ['@1', '@2', '@5', '@6']);
});

test('tabs: only the remote changed — the remote wins outright', () => {
  const base = { windows: [tab('@1'), tab('@2')] };
  const remote = { windows: [tab('@2'), tab('@1')] };
  assert.deepEqual(ids(mergeRecentTabs(base, base, remote)), ['@2', '@1']);
});

test('tabs: only we changed — ours wins outright (a reorder survives)', () => {
  const base = { windows: [tab('@1'), tab('@2'), tab('@3')] };
  const mine = { windows: [tab('@3'), tab('@1'), tab('@2')] };
  assert.deepEqual(ids(mergeRecentTabs(base, mine, base)), ['@3', '@1', '@2']);
});

test('tabs: our × stays closed while the remote adds one', () => {
  const base = { windows: [tab('@1'), tab('@2')] };
  const mine = { windows: [tab('@1')] };
  const remote = { windows: [tab('@1'), tab('@2'), tab('@7')] };
  assert.deepEqual(ids(mergeRecentTabs(base, mine, remote)), ['@1', '@7']);
});

test("tabs: the remote's × is kept; a linked window's tabs are per session", () => {
  const base = { windows: [tab('@1'), tab('@2')] };
  const mine = { windows: [tab('@1'), tab('@2'), tab('@2', 'ops')] };
  const remote = { windows: [tab('@1')] };
  const out = mergeRecentTabs(base, mine, remote).windows.map((e) => `${e.session}:${e.id}`);
  assert.deepEqual(out, ['dev:@1', 'ops:@2']);
});

test('tabs: an added entry already in the remote is not doubled', () => {
  const base = { windows: [tab('@1')] };
  const mine = { windows: [tab('@1'), tab('@4')] };
  const remote = { windows: [tab('@4'), tab('@1'), tab('@9')] };
  assert.deepEqual(ids(mergeRecentTabs(base, mine, remote)), ['@4', '@1', '@9']);
});

// ---- mergeRecency -------------------------------------------------------------------

// Recency is written keyed by item refs ('tmux:@1', item 106); read back bare.
const win = (out) => new Map(out.windows.map(([k, v]) => [fromRef(k), v]));

test('recency: a bare base and a ref mine are the same window, not a conflict', () => {
  const base = { seq: 5, windows: [['@1', 3], ['@2', 5]] };
  const mine = { seq: 6, windows: [['tmux:@1', 3], ['tmux:@2', 6]] };
  const out = mergeRecency(base, mine, base);
  assert.deepEqual(out.windows, [['tmux:@1', 3], ['tmux:@2', 6]]);
  assert.equal(out.windows.length, 2, 'no duplicate entry per window');
});

test('recents tabs: a bare base and a ref mine are the same entries', () => {
  const base = { windows: [{ id: '@1', session: 's' }, { id: '@2', session: 's' }] };
  const mine = { windows: [{ id: 'tmux:@1', session: 's' }, { id: 'tmux:@2', session: 's' }] };
  const remote = { windows: [{ id: '@1', session: 's' }, { id: '@2', session: 's' }, { id: '@3', session: 's' }] };
  const out = mergeRecentTabs(base, mine, remote);
  assert.deepEqual(out.windows.map((e) => fromRef(e.id)), ['@1', '@2', '@3']);
});

test('recency: accesses on both sides are both kept, seq the highest', () => {
  const base = { seq: 10, windows: [['@1', 9], ['@2', 10]] };
  const mine = { seq: 11, windows: [['@1', 9], ['@2', 10], ['@5', 11]] };
  const remote = { seq: 11, windows: [['@1', 9], ['@2', 10], ['@6', 11]] };
  const out = mergeRecency(base, mine, remote);
  assert.deepEqual(win(out), new Map([['@1', 9], ['@2', 10], ['@5', 11], ['@6', 11]]));
  assert.equal(out.seq, 11);
});

test('recency: a re-access raises the seq; an older remote one does not lower it', () => {
  const base = { seq: 5, windows: [['@1', 3]] };
  const mine = { seq: 6, windows: [['@1', 6]] };
  assert.equal(win(mergeRecency(base, mine, { seq: 5, windows: [['@1', 4]] })).get('@1'), 6);
  assert.equal(win(mergeRecency(base, mine, { seq: 8, windows: [['@1', 8]] })).get('@1'), 8);
});

test('recency: our forget comes out unless the remote used it since', () => {
  const base = { seq: 5, windows: [['@1', 3], ['@2', 5]] };
  const mine = { seq: 5, windows: [['@2', 5]] };
  assert.equal(win(mergeRecency(base, mine, base)).has('@1'), false);
  assert.equal(win(mergeRecency(base, mine, { seq: 7, windows: [['@1', 7], ['@2', 5]] })).get('@1'), 7);
});

test('recency: a window we used loses its tombstone', () => {
  const base = { seq: 5, windows: [['@1', 3]], gone: [['@1', 1000]] };
  const mine = { seq: 6, windows: [['@1', 6]] };
  const out = mergeRecency(base, mine, base);
  assert.deepEqual(out.gone, []);
});

// ---- StateStore rule 5: two browsers, one tmux server ---------------------------------
//
// A fake server: holds the last blob written, and pushes it to every client on demand.
function twoClients() {
  let held = null;
  const mk = () => {
    const s = new StateStore();
    s.registerMerge('recentTabs', mergeRecentTabs);
    // The server keeps the first write of a rev (webtty/tmux.go TmuxSetState).
    s.setSender((json) => { if (!held || JSON.parse(held).rev < JSON.parse(json).rev) held = json; });
    return s;
  };
  const A = mk(); const B = mk();
  const push = () => { A.load(held); B.load(held); };
  return { A, B, push, held: () => JSON.parse(held) };
}

test('store: simultaneous edits to a merge section keep both, on both clients', async () => {
  const { A, B, push, held } = twoClients();
  A.load(null); B.load(null);
  A.patchSection('recentTabs', { windows: [tab('@1')] });
  await delay(450); push();
  // Both now hold [@1]. Each adds a window within the same debounce window.
  A.patchSection('recentTabs', { windows: [tab('@1'), tab('@5')] });
  B.patchSection('recentTabs', { windows: [tab('@1'), tab('@6')] });
  await delay(450);            // both flush at the same rev; B's lands last
  push();                      // A learns its write was replaced and merges
  await delay(450); push();
  await delay(450); push();
  assert.deepEqual(ids(held().recentTabs).sort(), ['@1', '@5', '@6']);
  assert.deepEqual(ids(A.section('recentTabs')), ids(B.section('recentTabs')));
});

test('store: a pending edit meeting a remote blob is merged, not replayed over it', async () => {
  const { A, B, push, held } = twoClients();
  A.load(null); B.load(null);
  A.patchSection('recentTabs', { windows: [tab('@1')] });
  await delay(450); push();
  B.patchSection('recentTabs', { windows: [tab('@1'), tab('@6')] });
  await delay(450);
  A.patchSection('recentTabs', { windows: [tab('@1'), tab('@5')] });   // still in A's debounce
  push();                                                            // B's blob reaches A
  await delay(450); push();
  assert.deepEqual(ids(held().recentTabs).sort(), ['@1', '@5', '@6']);
});

test('store: a key only the loser changed is put back on the stored blob, one both changed takes the stored value', async () => {
  const { A, B, push, held } = twoClients();
  A.load(null); B.load(null);
  A.patchSection('pip', { hidden: true });
  B.patchSection('pip', { corner: 'tl' });
  B.patchSection('sidebar', { width: 300 });
  await delay(450); push();
  await delay(450); push();
  await delay(450); push();
  assert.equal(held().pip.hidden, true);
  assert.equal(held().pip.corner, 'tl');
  assert.equal(held().sidebar.width, 300);
});

test('store: a section without a merge: the stored value wins a key both changed', async () => {
  const { A, B, push, held } = twoClients();
  A.load(null); B.load(null);
  A.patchSection('sidebar', { width: 200 });
  B.patchSection('sidebar', { width: 300 });
  await delay(450); push();
  await delay(450); push();
  // Both wrote the same key at the same rev: the server kept A's, and B takes it.
  assert.equal(held().sidebar.width, 200);
  assert.equal(A.section('sidebar').width, 200);
  assert.equal(B.section('sidebar').width, 200);
});
