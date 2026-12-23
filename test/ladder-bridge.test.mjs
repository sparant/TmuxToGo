// The page's side of the connection ladder: ladder-bridge.js, link-driven.js, and the host bridge's
// hello/check/reconnect. Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLadderBridge } from '../resources/js/ladder-bridge.js';
import { createOutbox, setDriven, isDriven, onSocketClosed, notifySocketClosed } from '../resources/js/link-driven.js';
import { createHostBridge, FEATURES, LADDER_FEATURE } from '../resources/js/host-bridge.js';

const rec = () => { const m = []; return { m, post: (x) => m.push(JSON.parse(JSON.stringify(x))) }; };
// A unit whose ping and reopen answers the test controls.
const unit = (o = {}) => {
  const u = { primary: !!o.primary, pings: [], reopens: [] };
  u.pingOnce = () => new Promise((r) => u.pings.push(r));
  u.reopenNow = () => new Promise((r) => u.reopens.push(r));
  return u;
};
const tick = () => new Promise((r) => setTimeout(r, 0));

test('hello carries the run id, the bridge version and one doc id per page', () => {
  const r = rec();
  const b = createLadderBridge({ post: r.post, units: () => [unit(), unit()], driven: () => true });
  assert.equal(b.hello('r1'), true);
  b.hello('r2');
  assert.equal(r.m[0].type, 'helloResult');
  assert.equal(r.m[0].runId, 'r1');
  assert.equal(r.m[0].tmuxtogo, true);
  assert.equal(r.m[0].driven, true);
  assert.equal(r.m[0].sockets, 2);
  assert.equal(r.m[1].runId, 'r2');
  assert.equal(r.m[0].docId, r.m[1].docId);
  assert.ok(r.m[0].docId);
});

test('check: every socket answers within its own deadline, tagged by run id', async () => {
  const r = rec();
  const us = [unit({ primary: true }), unit()];
  const b = createLadderBridge({ post: r.post, units: () => us });
  b.check('c1', 1000);
  us[0].pings[0]({ ok: true, rttMs: 12 });
  us[1].pings[0]({ ok: true, rttMs: 30 });
  await tick();
  assert.deepEqual(r.m.map((x) => [x.type, x.runId, x.ok]), [['checkResult', 'c1', true]]);
  assert.equal(r.m[0].sockets[0].primary, true);
  assert.equal(r.m[0].sockets[1].rttMs, 30);
});

test('check: a dead socket fails the check and says why; a mute one fails at its deadline', async () => {
  const r = rec();
  const dead = unit(); dead.pingOnce = () => Promise.resolve({ ok: false, reason: 'closed' });
  const mute = unit();
  const b = createLadderBridge({ post: r.post, units: () => [dead, mute], setTimer: (fn) => { setTimeout(fn, 5); return 1; } });
  b.check('c2', 3000);
  await new Promise((x) => setTimeout(x, 30));
  assert.equal(r.m[0].ok, false);
  assert.deepEqual(r.m[0].sockets.map((s) => s.reason), ['closed', 'deadline']);
});

test('check with no sockets is not a pass', async () => {
  const r = rec();
  createLadderBridge({ post: r.post, units: () => [] }).check('c3');
  await tick();
  assert.equal(r.m[0].ok, false);
});

test('a newer check supersedes an older one: the older never answers', async () => {
  const r = rec();
  const u = unit();
  const b = createLadderBridge({ post: r.post, units: () => [u] });
  b.check('old', 1000);
  b.check('new', 1000);
  u.pings[0]({ ok: true }); u.pings[1]({ ok: true });
  await tick();
  assert.deepEqual(r.m.map((x) => x.runId), ['new']);
});

test('reconnect reopens every socket and reports when each is open; afterReconnect runs once on success', async () => {
  const r = rec();
  const us = [unit(), unit()];
  let after = 0;
  const b = createLadderBridge({ post: r.post, units: () => us, afterReconnect: () => { after++; } });
  b.reconnect('x1', 1000);
  assert.equal(us[0].reopens.length, 1);
  assert.equal(us[1].reopens.length, 1);
  us[0].reopens[0]({ ok: true });
  await tick();
  assert.equal(r.m.length, 0);
  us[1].reopens[0]({ ok: true });
  await tick();
  assert.deepEqual(r.m.map((x) => [x.type, x.runId, x.ok]), [['reconnectResult', 'x1', true]]);
  assert.equal(after, 1);
});

test('reconnect: a socket that closes while opening fails the run and does not re-assert feeds', async () => {
  const r = rec();
  const us = [unit(), unit()];
  let after = 0;
  const b = createLadderBridge({ post: r.post, units: () => us, afterReconnect: () => { after++; } });
  b.reconnect('x2', 1000);
  us[0].reopens[0]({ ok: true });
  us[1].reopens[0]({ ok: false, reason: 'closed' });
  await tick();
  assert.equal(r.m[0].ok, false);
  assert.equal(after, 0);
});

test('socketClosed names the unit', () => {
  const r = rec();
  const us = [unit({ primary: true }), unit()];
  const b = createLadderBridge({ post: r.post, units: () => us });
  b.socketClosed(us[1]);
  assert.deepEqual(r.m, [{ type: 'socketClosed', unit: 1, primary: false }]);
});

test('outbox: keys kept while down go once each, in order, never twice; bounded', () => {
  const o = createOutbox(3);
  ['a', 'b'].forEach((k) => o.push(k));
  const sent = [];
  assert.equal(o.flush((p) => { sent.push(p); }), 2);
  assert.equal(o.flush((p) => { sent.push(p); }), 0);
  assert.deepEqual(sent, ['a', 'b']);
  ['1', '2', '3', '4'].forEach((k) => o.push(k));
  assert.equal(o.size, 3);
  const got = [];
  o.flush((p) => { got.push(p); if (p === '3') return false; });
  assert.deepEqual(got, ['2', '3']);      // a refused send stays kept
  assert.equal(o.size, 2);
});

test('outbox: a terminal reply made while the socket is down is never kept; the keys are (w4-full-ui)', () => {
  // The host's reconnect reopened the socket while xterm still had the old client's device
  // attributes query to parse: its reply and a key typed meanwhile both wait for the new socket.
  const o = createOutbox();
  assert.equal(o.push('\x1b[>0;276;0c', { reply: true }), false);
  assert.equal(o.push('e'), true);
  assert.equal(o.push('\x1b[?1;2c', { reply: true }), false);
  assert.equal(o.push('\x1b[A'), true);   // an arrow key is a key, whatever it looks like
  const sent = [];
  o.flush((p) => { sent.push(p); });   // the new socket opened
  assert.deepEqual(sent, ['e', '\x1b[A']);
});

test('driven mode is a flag the host sets; socket-closed listeners hear it and one that throws is harmless', () => {
  assert.equal(isDriven(), false);
  setDriven(true); assert.equal(isDriven(), true);
  setDriven('yes'); assert.equal(isDriven(), false);
  const heard = [];
  const off = onSocketClosed(() => { throw new Error('x'); });
  const off2 = onSocketClosed((u) => heard.push(u));
  notifySocketClosed('u1');
  off(); off2();
  notifySocketClosed('u2');
  assert.deepEqual(heard, ['u1']);
});

test('the host bridge answers hello/check/reconnect through the handler and announces the feature', async () => {
  const r = rec();
  const us = [unit({ primary: true })];
  const bridge = createHostBridge({ handler: { postMessage: r.post }, init: null, schedule: (fn) => fn() });
  bridge.attach({ units: us, toolbar: { updateComplete: Promise.resolve(true) }, sidebar: {} });
  assert.ok(FEATURES.length > 0 && LADDER_FEATURE === 'ladder');
  await tick();
  const hello = r.m.find((m) => m.type === 'hello');
  assert.ok(hello, 'hello announced');
  assert.equal(hello.features.includes('ladder'), false, 'not driven: no ladder feature, no driven field');
  assert.equal('driven' in hello, false);
  r.m.length = 0;
  bridge.hello('h');
  bridge.check('k', 500);
  us[0].pings[0]({ ok: true });
  bridge.reconnect('q', 500);
  us[0].reopens[0]({ ok: true });
  await tick();
  assert.deepEqual(r.m.map((m) => [m.type, m.runId]), [['helloResult', 'h'], ['checkResult', 'k'], ['reconnectResult', 'q']]);
});

test('driven: the legacy reconnect command is refused (reconnect(runId) is the way)', () => {
  const r = rec();
  const bridge = createHostBridge({ handler: { postMessage: r.post }, init: null, schedule: (fn) => fn() });
  let called = 0;
  bridge.attach({ units: [], reconnectAll: () => { called++; }, toolbar: { updateComplete: Promise.resolve(true) }, sidebar: {} });
  setDriven(true);
  assert.equal(bridge.command('reconnect'), false);
  setDriven(false);
  assert.equal(bridge.command('reconnect'), true);
  assert.equal(called, 1);
});

test('a driven page announces the ladder feature and driven: true', async () => {
  const r = rec();
  setDriven(true);
  try {
    const bridge = createHostBridge({ handler: { postMessage: r.post }, init: null, schedule: (fn) => fn() });
    bridge.attach({ units: [], toolbar: { updateComplete: Promise.resolve(true) }, sidebar: {} });
    await tick();
    const hello = r.m.find((m) => m.type === 'hello');
    assert.equal(hello.driven, true);
    assert.ok(hello.features.includes('ladder'));
  } finally { setDriven(false); }
});

test('only the document\'s first reconnect may keep a unit\'s first socket (socket-rebuild.js)', async () => {
  const r = rec();
  const u = unit();
  const asked = [];
  u.reopenNow = (o) => { asked.push(o); return Promise.resolve({ ok: true }); };
  const b = createLadderBridge({ post: r.post, units: () => [u] });
  b.reconnect('x1', 1000);
  b.reconnect('x2', 1000);
  b.reconnect('x3', 1000);
  await tick();
  assert.deepEqual(asked, [{ firstRebuild: true }, { firstRebuild: false }, { firstRebuild: false }]);
  const other = createLadderBridge({ post: r.post, units: () => [u] });
  other.reconnect('y1', 1000);
  assert.deepEqual(asked.at(-1), { firstRebuild: true }, 'a new document starts again');
});
