// The host bridge's hostExposeFilter feature (resources/js/host-bridge.js, README § Host
// bridge, "Exposé filter typed by the host"). Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHostBridge, normalizeProfile, HOST_EXPOSE_FILTER_FEATURE, HOST_EXPOSE_FILTER_COMMANDS } from '../resources/js/host-bridge.js';

const recorder = () => {
  const msgs = [];
  return { msgs, postMessage: (m) => msgs.push(JSON.parse(JSON.stringify(m))) };
};
const tick = () => new Promise((r) => setTimeout(r, 0));

// An Exposé that filters a fixed list of window names by words, as the overlay does.
function fakeManager(names = ['dev editor', 'dev server', 'ops logs']) {
  const e = { open: false, query: '', cursor: -1, hostFilter: false, switched: null };
  const vis = () => e.query.split(' ').filter(Boolean).reduce((l, w) => l.filter((n) => n.includes(w)), names);
  const expose = {
    get open() { return e.open; },
    get hostFilter() { return e.hostFilter; },
    set hostFilter(v) { e.hostFilter = v; },
    hostFilterOpen(q = '') { e.open = true; e.query = q; e.cursor = vis().length ? 0 : -1; return true; },
    hostFilterSet(q) { if (!e.open) return false; e.query = q; e.cursor = vis().length ? 0 : -1; return true; },
    hostFilterMove(d) { const n = vis().length; if (!e.open || !n) return false; e.cursor = Math.max(0, Math.min(n - 1, e.cursor + d)); return true; },
    hostFilterMoveRow(d) { return expose.hostFilterMove(d * 2); },
    hostFilterAccept() { const t = vis()[Math.max(e.cursor, 0)]; if (!e.open || !t) return false; e.switched = t; e.open = false; return true; },
    hostFilterClose() { if (!e.open) return false; e.query = ''; e.open = false; return true; },
    hostFilterState() {
      const v = vis();
      return { open: e.open, query: e.query, count: e.open ? v.length : 0, index: e.open ? e.cursor : -1, window: e.open && v[e.cursor] ? v[e.cursor] : '' };
    },
  };
  return { e, expose, toolbar: { copyMode: false, collapsed: true, updateComplete: Promise.resolve(true) }, sidebar: { collapsed: true } };
}

async function hosted({ hostExposeFilter = true, init = null } = {}) {
  const h = recorder();
  const m = fakeManager();
  const b = createHostBridge({ handler: h, schedule: (fn) => setTimeout(fn, 0), hostExposeFilter, init });
  b.attach(m);
  await tick();
  return { h, m, b };
}
const lastState = (h) => [...h.msgs].reverse().find((x) => x.type === 'state' || x.type === 'hello')?.state;

test('hello lists hostExposeFilter, its commands and state.exposeFilter only with the source', async () => {
  const on = await hosted();
  const hello = on.h.msgs.find((x) => x.type === 'hello');
  assert.ok(hello.features.includes(HOST_EXPOSE_FILTER_FEATURE));
  for (const c of HOST_EXPOSE_FILTER_COMMANDS) assert.ok(hello.commands.includes(c), c);
  assert.equal(hello.state.exposeFilter.open, false);
  assert.equal(hello.profile.hostExposeFilter, false);
  const off = await hosted({ hostExposeFilter: false });
  const h2 = off.h.msgs.find((x) => x.type === 'hello');
  assert.equal(h2.features.includes(HOST_EXPOSE_FILTER_FEATURE), false);
  assert.equal(h2.commands.includes('exposeFilterSet'), false);
  assert.equal('exposeFilter' in h2.state, false);
  assert.equal('hostExposeFilter' in h2.profile, false);
  for (const c of HOST_EXPOSE_FILTER_COMMANDS) assert.equal(off.b.command(c, { query: 'x' }), false, c);
});

test('the profile flag reaches Exposé; only true turns it on', async () => {
  const { m, b } = await hosted({ init: { v: 1, profile: { hostExposeFilter: true } } });
  assert.equal(m.expose.hostFilter, true);
  b.setProfile({ hostExposeFilter: 1 });
  assert.equal(m.expose.hostFilter, false);
  assert.equal(normalizeProfile({ hostExposeFilter: true }, null, { hostExposeFilter: true }).hostExposeFilter, true);
  assert.equal('hostExposeFilter' in normalizeProfile({ hostExposeFilter: true }), false);
});

test('open, set, move, accept, close drive Exposé and the state follows', async () => {
  const { h, m, b } = await hosted();
  assert.equal(b.command('exposeFilterSet', { query: 'dev' }), false, 'set before open');
  assert.equal(b.command('exposeFilterOpen'), true);
  assert.equal(b.command('exposeFilterSet', { query: 'dev' }), true);
  b.exposeFilterChanged();
  await tick();
  let st = lastState(h).exposeFilter;
  assert.deepEqual(st, { open: true, query: 'dev', count: 2, index: 0, window: 'dev editor' });
  assert.equal(b.command('exposeFilterMove', { delta: 1 }), true);
  assert.equal(m.expose.hostFilterState().window, 'dev server');
  assert.equal(b.command('exposeFilterMove', { row: -1 }), true);
  assert.equal(m.expose.hostFilterState().window, 'dev editor');
  for (const bad of [null, {}, { delta: 'x' }]) assert.equal(b.command('exposeFilterMove', bad), false);
  assert.equal(b.command('exposeFilterSet', { query: 5 }), false);
  assert.equal(b.command('exposeFilterOpen', 5), false);
  b.command('exposeFilterMove', { delta: 1 });
  assert.equal(b.command('exposeFilterAccept'), true);
  assert.equal(m.e.switched, 'dev server');
  b.command('exposeFilterOpen', { query: 'ops' });
  assert.equal(m.expose.hostFilterState().count, 1);
  assert.equal(b.command('exposeFilterClose'), true);
  assert.equal(m.expose.hostFilterState().query, '');
  assert.equal(b.command('exposeFilterClose'), false, 'already closed');
});

test('accept with no match is false', async () => {
  const { b } = await hosted();
  b.command('exposeFilterOpen', { query: 'zzz' });
  assert.equal(b.command('exposeFilterAccept'), false);
});

test("profile hostExposeFilter: the page's ask posts { type: exposeFilter }, never before hello", async () => {
  const h = recorder();
  const b = createHostBridge({ handler: h, hostExposeFilter: true, init: { v: 1, profile: { hostExposeFilter: true } } });
  assert.equal(b.exposeFilterRequested(), false, 'before hello');
  b.attach(fakeManager());
  await tick();
  assert.equal(b.exposeFilterRequested(), true);
  assert.deepEqual(h.msgs.filter((x) => x.type === 'exposeFilter'), [{ type: 'exposeFilter' }]);
  b.setProfile({});
  assert.equal(b.exposeFilterRequested(), false);
});
