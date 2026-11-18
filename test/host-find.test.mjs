// The host bridge's hostFind feature (resources/js/host-bridge.js, README § Host bridge,
// "Find driven by the host"): findOpen/findSet/findNext/findPrev/findClose, state.find, the
// profile field hostFind and the `find` message. Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHostBridge, normalizeProfile, HOST_FIND_FEATURE, HOST_FIND_COMMANDS } from '../resources/js/host-bridge.js';

const recorder = () => {
  const msgs = [];
  return { msgs, postMessage: (m) => msgs.push(JSON.parse(JSON.stringify(m))) };
};
const tick = () => new Promise((r) => setTimeout(r, 0));

// A manager whose find behaves as SplitManager's host find over a fixed buffer: matches of
// the query, case and regex options, wrap-around steps, an error for a bad regex.
function fakeManager(lines = ['make test', 'Make all', 'ok', 'make clean']) {
  const calls = [];
  const f = { open: false, query: '', caseSensitive: false, regex: false, matches: [], index: -1, error: '' };
  const match = () => {
    f.matches = []; f.index = -1; f.error = '';
    if (!f.query) return;
    let re;
    try { re = new RegExp(f.regex ? f.query : f.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), f.caseSensitive ? '' : 'i'); }
    catch (e) { f.error = String(e.message); return; }
    lines.forEach((l, i) => { if (re.test(l)) f.matches.push(i); });
    f.index = f.matches.length - 1;
  };
  return {
    calls,
    toolbar: { copyMode: false, collapsed: true, updateComplete: Promise.resolve(true) },
    sidebar: { collapsed: true },
    hostFindOpen() { calls.push('open'); f.open = true; return true; },
    hostFindSet(o) { if (!f.open) return false; calls.push(['set', o]); Object.assign(f, o); match(); return true; },
    hostFindStep(dir) {
      if (!f.open || !f.matches.length) return false;
      const n = f.matches.length; f.index = ((f.index + dir) % n + n) % n; return true;
    },
    hostFindClose() { if (!f.open) return false; calls.push('close'); f.open = false; f.query = ''; match(); return true; },
    hostFindState() {
      return { open: f.open, query: f.query, caseSensitive: f.caseSensitive, regex: f.regex,
        count: f.matches.length, index: f.index, truncated: false, reading: false, error: f.error };
    },
  };
}

async function hosted({ hostFind = true, init = null } = {}) {
  const h = recorder();
  const m = fakeManager();
  const b = createHostBridge({ handler: h, schedule: (fn) => setTimeout(fn, 0), hostFind, init });
  b.attach(m);
  await tick();
  return { h, m, b };
}
const lastState = (h) => [...h.msgs].reverse().find((x) => x.type === 'state' || x.type === 'hello')?.state;

test('hello lists hostFind, its commands and state.find only with the source', async () => {
  const on = await hosted();
  const hello = on.h.msgs.find((x) => x.type === 'hello');
  assert.ok(hello.features.includes(HOST_FIND_FEATURE));
  assert.deepEqual(hello.commands.slice(-HOST_FIND_COMMANDS.length), [...HOST_FIND_COMMANDS]);
  assert.equal(hello.state.find.open, false);
  assert.equal(hello.profile.hostFind, false);
  const off = await hosted({ hostFind: false });
  const h2 = off.h.msgs.find((x) => x.type === 'hello');
  assert.equal(h2.features.includes(HOST_FIND_FEATURE), false);
  assert.equal(h2.commands.includes('findOpen'), false);
  assert.equal('find' in h2.state, false);
  assert.equal('hostFind' in h2.profile, false);
  for (const c of HOST_FIND_COMMANDS) assert.equal(off.b.command(c, { query: 'x' }), false, c);
});

test('findSet before findOpen answers false; then live results in state.find', async () => {
  const { h, b } = await hosted();
  assert.equal(b.command('findSet', { query: 'make' }), false);
  assert.equal(b.command('findOpen'), true);
  assert.equal(b.command('findSet', { query: 'make' }), true);
  b.findChanged();
  await tick();
  const st = lastState(h).find;
  assert.equal(st.open, true);
  assert.equal(st.count, 3, 'case-insensitive by default: make, Make, make');
  assert.equal(st.index, 2, 'lands on the newest');
});

test('findNext and findPrev wrap; false with no match', async () => {
  const { b, m } = await hosted();
  b.command('findOpen');
  b.command('findSet', { query: 'make' });
  assert.equal(b.command('findNext'), true);
  assert.equal(m.hostFindState().index, 1, 'next: the older match');
  b.command('findNext'); b.command('findNext');
  assert.equal(m.hostFindState().index, 2, 'wrapped round');
  assert.equal(b.command('findPrev'), true);
  assert.equal(m.hostFindState().index, 0, 'prev from the newest wraps to the oldest');
  b.command('findSet', { query: 'zzz' });
  assert.equal(b.command('findNext'), false);
});

test('findSet takes case and regex, and a bad regex is an error in the state', async () => {
  const { b, m } = await hosted();
  b.command('findOpen');
  b.command('findSet', { query: 'make', caseSensitive: true });
  assert.equal(m.hostFindState().count, 2);
  b.command('findSet', { query: '^make (test|clean)$', regex: true });
  assert.equal(m.hostFindState().count, 2);
  b.command('findSet', { query: '(', regex: true });
  assert.ok(m.hostFindState().error.length > 0);
  assert.equal(m.hostFindState().count, 0);
  for (const bad of [null, 'make', { query: 5 }]) assert.equal(b.command('findSet', bad), false);
  assert.equal(b.command('findSet', { query: 'make', caseSensitive: 'yes' }), true);
  assert.equal(m.hostFindState().caseSensitive, false, 'only true turns an option on');
});

test('findClose ends the find and clears the query', async () => {
  const { b, m } = await hosted();
  b.command('findOpen');
  b.command('findSet', { query: 'make' });
  assert.equal(b.command('findClose'), true);
  const st = m.hostFindState();
  assert.equal(st.open, false);
  assert.equal(st.query, '');
  assert.equal(st.count, 0);
  assert.equal(b.command('findClose'), false, 'already closed');
});

test("profile hostFind: the page's find entry points post { type: find }, never before hello", async () => {
  assert.equal(normalizeProfile({ hostFind: true }, null, { hostFind: true }).hostFind, true);
  assert.equal(normalizeProfile({ hostFind: 1 }, null, { hostFind: true }).hostFind, false);
  assert.equal('hostFind' in normalizeProfile({ hostFind: true }), false);
  const h = recorder();
  const b = createHostBridge({ handler: h, hostFind: true, init: { v: 1, profile: { hostFind: true } } });
  assert.equal(b.findRequested(), false, 'before hello');
  b.attach(fakeManager());
  await tick();
  assert.equal(b.findRequested(), true);
  assert.deepEqual(h.msgs.filter((x) => x.type === 'find'), [{ type: 'find' }]);
  b.setProfile({});
  assert.equal(b.findRequested(), false, 'not asked: the page opens its own field');
});
