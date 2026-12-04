// Item 292 step 2: service instances. Ids, default names, rename, reorder, independence,
// closing with the service, and the migration of stored 'service:<name>' entries.
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ServiceInstances, mintInstanceId, defaultInstanceName, cleanInstanceName, reorderIds, INSTANCES_SECTION,
} from '../resources/js/service-instances.js';
import { ServiceFrames } from '../resources/js/service-frames.js';
import { instanceItem, instanceIdOf, kindOf, KIND, sanitizeItem, storedItem, remembers } from '../resources/js/view-item.js';

function memStore() {
  const state = {}; const subs = new Set();
  return {
    state, loadedOnce: true,
    section: (n) => state[n] || {},
    patchSection(n, p) { state[n] = { ...(state[n] || {}), ...p }; for (const f of subs) f(); return true; },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    onFirstLoad() {},
  };
}

test('ids: 16 hex, minted from random bytes, never a taken one (closed ids stay taken)', () => {
  const id = mintInstanceId(new Set());
  assert.match(id, /^[0-9a-f]{16}$/);
  let n = 0;
  const rand = (a) => { a.fill(n < 8 ? 1 : 2); n++; return a; };   // first draw collides, second does not
  assert.equal(mintInstanceId(new Set(['0101010101010101']), rand), '0202020202020202');
  const store = memStore();
  const inst = new ServiceInstances(store);
  const a = inst.create('nb');
  inst.close(a.id);
  assert.equal(inst.has(a.id), false);
  assert.ok(a.id in store.state[INSTANCES_SECTION], 'a closed id stays recorded, so it cannot be minted again');
  const seen = new Set([a.id]);
  for (let i = 0; i < 50; i++) { const b = inst.create('nb'); assert.ok(!seen.has(b.id)); seen.add(b.id); }
});

test('default names: the service name, then "Name 2", "Name 3"; a freed name is used again', () => {
  assert.equal(defaultInstanceName('nb', []), 'nb');
  assert.equal(defaultInstanceName('nb', ['nb']), 'nb 2');
  assert.equal(defaultInstanceName('nb', ['nb', 'nb 2']), 'nb 3');
  const inst = new ServiceInstances(memStore());
  const a = inst.create('nb'); const b = inst.create('nb'); const c = inst.create('nb');
  assert.deepEqual([a.name, b.name, c.name], ['nb', 'nb 2', 'nb 3']);
  inst.close(b.id);
  assert.equal(inst.create('nb').name, 'nb 2');
  assert.equal(inst.create('web').name, 'web', 'another service starts at its own name');
});

test('rename touches only that instance; empty restores the default; names are cleaned', () => {
  const inst = new ServiceInstances(memStore());
  const a = inst.create('nb'); const b = inst.create('nb');
  assert.ok(inst.rename(b.id, '  Reading\n list  '));
  assert.equal(inst.get(b.id).name, 'Reading list');
  assert.equal(inst.get(a.id).name, 'nb');
  inst.rename(b.id, '');
  assert.equal(inst.get(b.id).name, 'nb 2');
  assert.equal(inst.rename('nope', 'x'), false);
  assert.equal(cleanInstanceName('x'.repeat(200)).length, 60);
});

test('reorderIds: insertion gaps; no move when the gap is the row\'s own', () => {
  assert.deepEqual(reorderIds(['a', 'b', 'c'], 'a', 3), ['b', 'c', 'a']);
  assert.deepEqual(reorderIds(['a', 'b', 'c'], 'c', 0), ['c', 'a', 'b']);
  assert.deepEqual(reorderIds(['a', 'b', 'c'], 'a', 2), ['b', 'a', 'c']);
  assert.equal(reorderIds(['a', 'b', 'c'], 'b', 1), null);
  assert.equal(reorderIds(['a', 'b', 'c'], 'b', 2), null);
  assert.equal(reorderIds(['a', 'b'], 'z', 0), null);
});

test('move reorders the list and a new instance goes last', () => {
  const inst = new ServiceInstances(memStore());
  const a = inst.create('nb'); const b = inst.create('web'); const c = inst.create('nb');
  assert.deepEqual(inst.all().map((i) => i.id), [a.id, b.id, c.id]);
  assert.ok(inst.move(c.id, 0));
  assert.deepEqual(inst.all().map((i) => i.id), [c.id, a.id, b.id]);
  assert.ok(inst.move(c.id, 3));
  assert.deepEqual(inst.all().map((i) => i.id), [a.id, b.id, c.id]);
  assert.equal(inst.move(a.id, 0), false);
  assert.equal(inst.create('nb').id !== a.id, true);
  assert.equal(inst.all().at(-1).service, 'nb');
});

test('two instances of one service are independent: path, name, close', () => {
  const inst = new ServiceInstances(memStore());
  const a = inst.create('nb'); const b = inst.create('nb');
  inst.setPath(a.id, '/book/two.html?x=1');
  assert.equal(inst.get(a.id).path, '/book/two.html?x=1');
  assert.equal(inst.get(b.id).path, '/');
  inst.setPath(b.id, 'not-a-path');
  assert.equal(inst.get(b.id).path, '/', 'a bad path is the root');
  inst.close(a.id);
  assert.equal(inst.get(b.id).name, 'nb 2');
  assert.deepEqual(inst.all().map((i) => i.id), [b.id]);
});

test('closeService closes every instance of that service and no other', () => {
  const inst = new ServiceInstances(memStore());
  inst.create('nb'); const w = inst.create('web'); inst.create('nb');
  assert.equal(inst.count('nb'), 2);
  assert.equal(inst.closeService('nb').length, 2);
  assert.deepEqual(inst.all().map((i) => i.id), [w.id]);
  assert.deepEqual(inst.closeService('nb'), []);
});

test('an instance item: id svcinst:<id>, its own kind, persists, reads back from storage', () => {
  const it = instanceItem('abc123', { name: 'nb 2', service: 'nb' });
  assert.equal(it.id, 'svcinst:abc123');
  assert.equal(kindOf(it), KIND.INSTANCE);
  assert.equal(instanceIdOf(it), 'abc123');
  assert.equal(instanceIdOf({ id: '@3' }), '');
  assert.ok(remembers(it, 'persist') && remembers(it, 'recents') && remembers(it, 'mru') && remembers(it, 'expose'));
  const back = sanitizeItem(storedItem(it));
  assert.equal(back.id, 'svcinst:abc123');
  assert.equal(back.kind, 'svcinst');
  assert.equal(back.name, 'nb 2');
});

// ---- the service-frames side: migration and the registered service going away ----------

function frames({ services = [{ name: 'nb', url: 'http://127.0.0.1:1/', frameable: true, alive: true }] } = {}) {
  const subs = new Set();
  const model = {
    services, launcher: true,
    byName(n) { return this.services.find((s) => s.name === n) || null; },
    items() { return []; }, subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }, refresh() {},
    emit() { for (const f of subs) f(); },
  };
  const pins = [];
  const m = {
    recentItems: [], units: [], hosted: false, refreshed: 0, pruned: 0,
    pip: { migrateLegacyRefs(convert) { let c = false; for (const n of ['nb', 'gone']) { const r = convert(n); if (r) { pins.push(r); c = true; } } return c; } },
    _refreshToolbar() { this.refreshed++; }, _pruneDeletedItems() { this.pruned++; }, _pruneDeletedPreview() {},
    noteItemAccess() {},
  };
  const store = memStore();
  m.services = new ServiceFrames(m, { win: {}, model, store, strip: { loadedOnce: true } });
  return { m, model, store, pins };
}

test('migration: stored service:<name> recents become one instance each (shared by every place naming it)', () => {
  const { m, model, pins } = frames();
  m.recentItems = [
    { kind: 'window', id: '@1', session: 's', name: 'bash', index: 1 },
    { kind: 'service', id: 'service:nb', session: '', index: '◍', name: 'nb' },
    { kind: 'service', id: 'service:gone', session: '', index: '◍', name: 'gone' },
  ];
  model.emit();
  const all = m.services.instances.all();
  assert.equal(all.length, 1, 'one instance for nb, none for a service that is not configured');
  assert.equal(all[0].service, 'nb');
  assert.deepEqual(m.recentItems.map((e) => e.id), ['@1', `svcinst:${all[0].id}`, 'service:gone']);
  assert.equal(pins.length, 1, 'the pin of nb was handed the same instance');
  assert.equal(pins[0].id, `svcinst:${all[0].id}`);
  model.emit();
  assert.equal(m.services.instances.all().length, 1, 'a second pass changes nothing');
});

test('migration waits for both stores to have loaded', () => {
  const { m, model, store } = frames();
  store.loadedOnce = false;
  m.recentItems = [{ kind: 'service', id: 'service:nb', session: '', index: '◍', name: 'nb' }];
  model.emit();
  assert.equal(m.services.instances.all().length, 0);
  assert.equal(m.recentItems[0].id, 'service:nb');
});

test('a registered service that goes away closes its instances; others stay', () => {
  const { m, model } = frames({ services: [
    { name: 'nb', url: 'http://127.0.0.1:1/', frameable: true }, { name: 'web', url: 'http://127.0.0.1:2/', frameable: true }] });
  const a = m.services.instances.create('nb'); const b = m.services.instances.create('nb'); const w = m.services.instances.create('web');
  model.services = [model.services[1]];
  model.emit();
  assert.deepEqual(m.services.instances.all().map((i) => i.id), [w.id]);
  assert.ok(!m.services.instances.has(a.id) && !m.services.instances.has(b.id));
});

test('no launcher: nothing is closed (the instances are the machine\'s, not this page\'s)', () => {
  const { m, model } = frames();
  m.services.instances.create('nb');
  model.launcher = false; model.services = [];
  model.emit();
  assert.equal(m.services.instances.all().length, 1);
  assert.deepEqual(m.services.items(), []);
});

test('closeInstancesOf (delete a service) reports how many were open', () => {
  const { m } = frames();
  m.services.instances.create('nb'); m.services.instances.create('nb');
  assert.equal(m.services.closeInstancesOf('nb'), 2);
  assert.equal(m.services.instances.all().length, 0);
});
