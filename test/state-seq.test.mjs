// The server-owned sequence number of the state blobs (item 308): StateStore against a
// stand-in for webtty/statewrite.go, and the merge rules a refused write is rebased
// with (section-merge.js mergeState).
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StateStore } from '../resources/js/state-store.js';
import { mergeState, mergeArrangement, mergeRecency, mergeRecentTabs } from '../resources/js/section-merge.js';
import { mergeOwnView } from '../resources/js/view-identity.js';

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const copy = (o) => (o === null || o === undefined ? o : JSON.parse(JSON.stringify(o)));

// One tmux option behind a server that numbers it. Writes and answers are queued, so a
// test decides what is in flight when.
class Server {
  constructor(blob = null) { this.blob = blob; this.clients = []; this.log = []; }
  connect(store = new StateStore({ legacy: false })) {
    const c = { store, out: [], in: [], last: null, srv: this };
    store.setSender((json) => { c.out.push(JSON.parse(json)); this.log.push(JSON.parse(json)); return true; });
    this.clients.push(c);
    return c;
  }
  push(c) { c.store.load(copy(this.blob), 's', { seq: true }); }
  // The server takes the oldest write of `c` and queues its answer.
  take(c) {
    const w = c.out.shift();
    assert.ok(w, 'a write is waiting');
    const { casBase, casId, casAfter, ...body } = w;
    const cur = Number(this.blob?.rev) || 0;
    const chain = casAfter && !(c.last?.id === casAfter && c.last.ok);
    const ok = !chain && casBase === cur;
    c.last = { id: casId, ok };
    if (ok) {
      this.blob = { ...body, rev: cur === 0 ? Math.max(1, body.rev) : cur + 1 };
      c.in.push({ id: casId, ok, rev: this.blob.rev });
    } else c.in.push({ id: casId, ok, rev: cur, state: copy(this.blob) ?? undefined });
  }
  answer(c) { c.store.result(c.in.shift()); }
  // Deliver everything until nothing is waiting anywhere.
  settle() {
    for (let i = 0; i < 50; i++) {
      let busy = false;
      for (const c of this.clients) {
        c.store.flushNow();
        while (c.out.length) { this.take(c); busy = true; }
        while (c.in.length) { this.answer(c); busy = true; }
      }
      for (const c of this.clients) this.push(c);
      if (!busy && this.clients.every((c) => !c.store._dirty && !c.store._flights.length)) return;
    }
    assert.fail('the clients never settled');
  }
}

const two = (blob) => {
  const srv = new Server(blob);
  const a = srv.connect(); const b = srv.connect();
  srv.push(a); srv.push(b);
  return { srv, a, b };
};

const svc = (name, order = 0) => ({ service: name, name, path: '/', order });
const pin = (id, slot = 'bar') => ({ windowId: id, slot });

// ---- two writers at the same instant ------------------------------------------------

test('one client opens a service while another pins: both are kept, on both', () => {
  const { srv, a, b } = two({ v: 1, rev: 3, svcInstances: {}, pip: { wins: [], hidden: false } });
  a.store.patchSection('svcInstances', { aa: svc('web') });
  b.store.patchSection('pip', { wins: [pin('tmux:@1')] });
  a.store.flushNow(); b.store.flushNow();
  assert.equal(a.out[0].casBase, 3);
  assert.equal(b.out[0].casBase, 3);
  srv.take(a); srv.take(b);                      // b's is stale
  assert.equal(srv.blob.rev, 4);
  srv.answer(a); srv.answer(b);
  assert.deepEqual(b.store.state.svcInstances, { aa: svc('web') }, 'b merged onto the stored blob');
  assert.deepEqual(b.store.state.pip.wins, [pin('tmux:@1')], 'and kept its pin');
  srv.settle();
  for (const s of [srv.blob, a.store.state, b.store.state]) {
    assert.deepEqual(s.svcInstances, { aa: svc('web') });
    assert.deepEqual(s.pip.wins, [pin('tmux:@1')]);
    assert.equal(s.rev, 5);
  }
});

test('the same section at once: items of both are kept', () => {
  const { srv, a, b } = two({ v: 1, rev: 1, svcInstances: { o: svc('old') }, pip: { wins: [pin('tmux:@1')] }, sidebar: { treeCollapsed: ['x'] } });
  a.store.patchSection('svcInstances', { aa: svc('web', 1) });
  a.store.patchSection('pip', { wins: [pin('tmux:@1'), pin('tmux:@2')] });
  a.store.patchSection('sidebar', { treeCollapsed: ['x', 'a'] });
  b.store.patchSection('svcInstances', { o: null });                 // closes the old one
  b.store.patchSection('pip', { wins: [pin('tmux:@3')] });           // unpins @1, pins @3
  b.store.patchSection('sidebar', { treeCollapsed: ['b'] });         // opens x, folds b
  srv.settle();
  assert.deepEqual(srv.blob.svcInstances, { o: null, aa: svc('web', 1) });
  assert.deepEqual(srv.blob.pip.wins.map((w) => w.windowId).sort(), ['tmux:@2', 'tmux:@3']);
  assert.deepEqual([...srv.blob.sidebar.treeCollapsed].sort(), ['a', 'b']);
});

test('a refused write is never dropped, however often it loses', () => {
  const { srv, a, b } = two({ v: 1, rev: 1 });
  a.store.patch({ mine: 'keep' });
  for (let i = 0; i < 12; i++) {
    a.store.flushNow();
    b.store.patch({ theirs: i });
    b.store.flushNow();
    srv.take(b); srv.answer(b);
    srv.take(a); srv.answer(a);
    assert.equal(a.store.state.mine, 'keep');
    assert.ok(a.store._dirty, 'still to be sent');
  }
  assert.ok(a.store._retryDelay() >= 250 && a.store._retryDelay() <= 5000, 'backs off, bounded');
  srv.settle();
  assert.equal(srv.blob.mine, 'keep');
  assert.equal(srv.blob.theirs, 11);
});

test('a refusal is retried by itself', async () => {
  const { srv, a, b } = two({ v: 1, rev: 1 });
  a.store.patch({ mine: 1 }); b.store.patch({ theirs: 1 });
  a.store.flushNow(); b.store.flushNow();
  srv.take(b); srv.take(a); srv.answer(b); srv.answer(a);
  await delay(120);
  assert.equal(a.out.length, 1);
  assert.equal(a.out[0].casBase, 2);
  assert.deepEqual([a.out[0].mine, a.out[0].theirs], [1, 1]);
  a.store.setReadOnly(true);
});

test('one write is out at a time; blobs pushed meanwhile wait for its answer', () => {
  const { srv, a, b } = two({ v: 1, rev: 1 });
  a.store.patch({ x: 1 });
  a.store.flushNow();
  a.store.patch({ y: 1 });
  a.store._flush();
  assert.equal(a.out.length, 1, 'the second change waits');
  b.store.patch({ z: 1 }); b.store.flushNow(); srv.take(b); srv.answer(b);
  srv.push(a);                                    // rev 2, made by b, same rev as ours
  assert.equal(a.store.state.z, undefined);
  srv.take(a); srv.answer(a);
  assert.deepEqual([a.store.state.x, a.store.state.y, a.store.state.z], [1, 1, 1]);
  srv.settle();
  assert.deepEqual([srv.blob.x, srv.blob.y, srv.blob.z], [1, 1, 1]);
});

test('flushNow with a write out chains after it, and falls with it', () => {
  const { srv, a, b } = two({ v: 1, rev: 1 });
  b.store.patch({ other: 1 }); b.store.flushNow(); srv.take(b); srv.answer(b);
  a.store.patch({ x: 1 }); a.store.flushNow();     // stale (base 1, stored 2)
  a.store.patch({ away: 1 }); a.store.flushNow();  // base 2: matches the stored rev, not our blob
  assert.equal(a.out.length, 2);
  assert.equal(a.out[1].casAfter, a.out[0].casId);
  srv.take(a); srv.take(a);
  assert.equal(srv.blob.other, 1, "b's change survived");
  assert.equal(srv.blob.away, undefined);
  srv.answer(a); srv.answer(a);
  srv.settle();
  assert.deepEqual([srv.blob.other, srv.blob.x, srv.blob.away], [1, 1, 1]);
});

test('an accepted chain covers both', () => {
  const { srv, a } = two({ v: 1, rev: 1 });
  a.store.patch({ x: 1 }); a.store.flushNow();
  a.store.patch({ y: 1 }); a.store.flushNow();
  srv.take(a); srv.take(a); srv.answer(a); srv.answer(a);
  assert.equal(srv.blob.rev, 3);
  assert.equal(a.store._pending.length, 0);
  assert.equal(a.store.appliedRev, 3);
});

test('a removal another client made after our write stays removed', () => {
  const { srv, a, b } = two({ v: 1, rev: 1, svcInstances: {} });
  a.store.patchSection('svcInstances', { aa: svc('web') });
  a.store.flushNow(); srv.take(a); srv.answer(a);
  srv.push(b);
  b.store.patchSection('svcInstances', { aa: null }); b.store.flushNow(); srv.take(b); srv.answer(b);
  srv.push(a);
  a.store.patch({ unrelated: 1 });
  srv.settle();
  assert.equal(srv.blob.svcInstances.aa, null);
});

test('a stale push after our accepted write changes nothing', () => {
  const { srv, a } = two({ v: 1, rev: 1, x: 0 });
  const old = copy(srv.blob);
  a.store.patch({ x: 1 }); a.store.flushNow(); srv.take(a); srv.answer(a);
  a.store.load(old, 's', { seq: true });
  assert.equal(a.store.state.x, 1);
});

test('the server holding less than we saw (option reset): its word wins, ours is sent again', () => {
  const { srv, a } = two({ v: 1, rev: 40 });
  srv.blob = null;
  a.store.patch({ x: 1 }); a.store.flushNow(); srv.take(a); srv.answer(a);
  srv.settle();
  assert.equal(srv.blob.x, 1);
});

test('a write refused with a reason is kept and not retried at once', async () => {
  const { srv, a } = two({ v: 1, rev: 1 });
  a.store.patch({ x: 1 }); a.store.flushNow();
  const w = a.out.shift();
  a.store.result({ id: w.casId, ok: false, error: 'too big' });
  await delay(150);
  assert.equal(a.out.length, 0);
  assert.equal(a.store.state.x, 1);
  srv.settle();
  assert.equal(srv.blob.x, 1);
});

test('a reconnect sends again what was never answered', () => {
  const { srv, a, b } = two({ v: 1, rev: 1 });
  a.store.patch({ x: 1 }); a.store.flushNow();
  a.out.length = 0;                                // the socket went away with it
  b.store.patch({ y: 1 }); b.store.flushNow(); srv.take(b); srv.answer(b);
  a.store.resync();
  srv.push(a);
  srv.settle();
  assert.deepEqual([srv.blob.x, srv.blob.y], [1, 1]);
});

// ---- seeds, the offline cache, and the other servers ---------------------------------

test('a fresh server is seeded from the cache, keeping its rev', () => {
  const srv = new Server(null);
  const s = new StateStore({ legacy: false });
  s.state = { rev: 40, x: 1 }; s.appliedRev = 40; s.lastWrittenRev = 40; s._dirtySeed = true;
  const a = srv.connect(s);
  srv.push(a);
  s.flushNow();
  assert.equal(a.out[0].casBase, 0);
  srv.settle();
  assert.deepEqual([srv.blob.x, srv.blob.rev], [1, 41]);
});

test('a seed from another option is claimed with base 0, and two claimers agree', () => {
  const seed = { v: 1, rev: 7, x: 'seed' };
  const srv = new Server(null);
  const a = srv.connect(); const b = srv.connect();
  for (const c of [a, b]) c.store.load(copy(seed), 's', { seq: true, from: '@ttg_state' });
  b.store.patch({ y: 1 });
  a.store.flushNow(); b.store.flushNow();
  assert.deepEqual([a.out[0].casBase, a.out[0].rev], [0, 8]);
  srv.take(a); srv.take(b); srv.answer(a); srv.answer(b);
  a.store.load(copy(seed), 's', { seq: true, from: '@ttg_state' });   // read before the claim landed
  srv.settle();
  assert.deepEqual([srv.blob.x, srv.blob.y, srv.blob.rev], ['seed', 1, 9]);
  assert.equal(a.store.state.y, 1);
});

test('an older server (no stateSeq) gets the old writes, with nothing extra', () => {
  const s = new StateStore({ legacy: false });
  const out = [];
  s.setSender((j) => out.push(JSON.parse(j)));
  s.load({ v: 1, rev: 4 }, 's', { seq: false });
  s.patch({ x: 1 }); s.flushNow();
  s.patch({ y: 1 }); s.flushNow();
  assert.equal(out.length, 2, 'nothing waits for an answer an old server never sends');
  assert.deepEqual(out.map((o) => [o.rev, 'casBase' in o]), [[5, false], [6, false]]);
});

test('what an older server stored of a write’s own fields is dropped', () => {
  const s = new StateStore({ legacy: false });
  s.load({ v: 1, rev: 2, x: 1, casBase: 1, casId: 'z', casAfter: 'y' }, 's', { seq: false });
  assert.deepEqual(Object.keys(s.state).sort(), ['rev', 'v', 'x']);
});

test('read-only: nothing is sent', () => {
  const { a } = two({ v: 1, rev: 1 });
  a.store.setReadOnly(true);
  a.store.patch({ x: 1 });
  a.store._flush();
  assert.equal(a.out.length, 0);
});

// ---- the merge rules ------------------------------------------------------------------

const merge = (base, mine, theirs, merges) => mergeState(base, mine, theirs, merges);

test('rule 1: keys merge one by one; a removal wins over a change', () => {
  const base = { s: { a: 1, b: 1, c: { d: 1, e: 1 } }, m: { k: { name: 'n', path: '/' } }, gone: { x: 1 } };
  const mine = { s: { a: 2, b: 1, c: { d: 2, e: 1 } }, m: { k: { name: 'renamed', path: '/' } }, gone: { x: 1 } };
  const theirs = { s: { a: 1, b: 3, c: { d: 1, e: 3 } }, m: { k: null }, gone: { x: 1 }, new: 1 };
  assert.deepEqual(merge(base, mine, theirs), { s: { a: 2, b: 3, c: { d: 2, e: 3 } }, m: { k: null }, gone: { x: 1 }, new: 1 });
  assert.deepEqual(merge(base, theirs, mine).m, { k: null }, 'ours removed, theirs renamed');
  assert.deepEqual(merge({ n: { a: 'x' } }, { n: {} }, { n: { a: 'y' } }).n, {}, 'a key taken out');
});

test('rule 1: two fields of one item', () => {
  const base = { m: { k: { name: 'n', path: '/' } } };
  const out = merge(base, { m: { k: { name: 'new', path: '/' } } }, { m: { k: { name: 'n', path: '/there' } } });
  assert.deepEqual(out.m.k, { name: 'new', path: '/there' });
});

test('a section we dropped stays when theirs changed it', () => {
  assert.deepEqual(merge({ 'split@a': { at: 1 } }, {}, { 'split@a': { at: 2 } }), { 'split@a': { at: 2 } });
  assert.deepEqual(merge({ 'split@a': { at: 1 }, x: 0 }, { x: 1 }, { 'split@a': { at: 1 }, x: 0 }), { x: 1 });
});

test('rule 2: session order and pins merge by item, removals respected, a reorder kept', () => {
  const base = { sessionOrder: ['a', 'b', 'c'] };
  assert.deepEqual(merge(base, { sessionOrder: ['c', 'a', 'b'] }, { sessionOrder: ['a', 'b', 'c', 'd'] }).sessionOrder, ['c', 'd', 'a', 'b']);
  assert.deepEqual(merge(base, { sessionOrder: ['a', 'b', 'c', 'm'] }, { sessionOrder: ['b', 'a'] }).sessionOrder, ['b', 'm', 'a'], 'theirs reordered: ours goes after its nearest predecessor');
  const p = { pip: { wins: [pin('@1'), pin('@2')] } };
  const out = merge(p, { pip: { wins: [pin('@1', 'tl'), pin('@2')] } }, { pip: { wins: [pin('tmux:@1')] } });
  assert.deepEqual(out.pip.wins.map((w) => w.slot), ['tl'], 'we moved @1, they unpinned @2');
});

test('rule 2: the recents strip and the last-used order, as before', () => {
  const merges = new Map([['recentTabs', mergeRecentTabs], ['recent', mergeRecency]]);
  const t = (id) => ({ id, session: 's' });
  const base = { recentTabs: { windows: [t('@1')] }, recent: { seq: 1, windows: [['@1', 1]] } };
  const out = merge(base,
    { recentTabs: { windows: [t('@1'), t('@2')] }, recent: { seq: 2, windows: [['@1', 1], ['@2', 2]] } },
    { recentTabs: { windows: [] }, recent: { seq: 2, windows: [['@3', 2]] } }, merges);
  assert.deepEqual(out.recentTabs.windows.map((e) => e.id), ['@2'], '@1 stays removed');
  assert.deepEqual(out.recent.windows.map((e) => e[0]).sort(), ['tmux:@2', 'tmux:@3']);
});

test('rule 3: a value or an arrangement both changed is ours, whole', () => {
  assert.equal(merge({ p: { corner: 'a' } }, { p: { corner: 'b' } }, { p: { corner: 'c' } }).p.corner, 'b');
  const base = { regions: [], tree: null, primaryWindowId: '@1', at: 1 };
  const mine = { regions: [{ windowId: '@2' }], tree: { dir: 'row' }, primaryWindowId: '@1', at: 1 };
  const theirs = { regions: [{ windowId: '@3' }], tree: { dir: 'col' }, primaryWindowId: '@4', at: 2 };
  assert.deepEqual(mergeArrangement(base, mine, theirs), { ...mine, at: 2 });
  assert.deepEqual(merge({ 'split@z': base }, { 'split@z': mine }, { 'split@z': theirs })['split@z'], { ...mine, at: 2 });
});

test('a heartbeat does not undo the arrangement another page of the view made', () => {
  const base = { regions: [], primaryWindowId: '@1', at: 1 };
  const mine = { ...base, at: 5 };
  const theirs = { ...base, regions: [{ windowId: '@2' }], at: 3 };
  assert.deepEqual(mergeOwnView(base, mine, theirs), { regions: [{ windowId: '@2' }], primaryWindowId: '@1', at: 5 });
});
