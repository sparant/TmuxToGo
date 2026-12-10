// launcher-link.js: the page's probe of the desktop launcher's socket, the owner decision and
// its named changes, message handling, the lp marker. Run with: node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createLauncherLink, validHello, launcherUrl, withLp, ladderWords, HELLO_DEADLINE_MS,
} from '../resources/js/launcher-link.js';
import { createLadderBridge } from '../resources/js/ladder-bridge.js';
import { setLauncherOwned, standsDown, setDriven } from '../resources/js/link-driven.js';

class FakeWS {
  static all = [];
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; this.closed = false; FakeWS.all.push(this); }
  send(d) { this.sent.push(JSON.parse(d)); }
  close() { this.closed = true; this.readyState = 3; }
  // test controls
  open() { this.readyState = 1; }
  say(m) { this.onmessage?.({ data: typeof m === 'string' ? m : JSON.stringify(m) }); }
  end() { this.readyState = 3; this.onclose?.(); }
}
const HELLO = { type: 'hello', launcher: 'tmuxtogo-launch', ladder: 1, page: 'pg1' };

function rig(o = {}) {
  FakeWS.all = [];
  const r = { owners: [], states: [], checks: [], reconnects: [], timers: [], canProbe: o.canProbe ?? true, url: o.url ?? 'ws://x/__launch?t=k' };
  r.link = createLauncherLink({
    WebSocketCtor: FakeWS,
    url: () => r.url,
    canProbe: () => r.canProbe,
    setTimer: (fn, ms) => { const t = { fn, ms, live: true }; r.timers.push(t); return t; },
    clearTimer: (t) => { t.live = false; },
    now: () => 1000,
    onOwner: (ow, id) => r.owners.push([ow, id]),
    onState: (s) => r.states.push(s),
    check: (id, ms) => r.checks.push([id, ms]),
    reconnect: (id, ms) => r.reconnects.push([id, ms]),
  });
  r.fire = () => { const t = r.timers.filter((x) => x.live).pop(); if (t) { t.live = false; t.fn(); } };
  return r;
}

test('hello validation', () => {
  assert.equal(validHello(HELLO), true);
  assert.equal(validHello({ ...HELLO, launcher: 'other' }), false);
  assert.equal(validHello({ ...HELLO, ladder: 0 }), false);
  assert.equal(validHello({ ...HELLO, page: '' }), false);
  assert.equal(validHello({ type: 'state' }), false);
  assert.equal(validHello(null), false);
});

test('url: same host and prefix, token in the query; none without a token', () => {
  assert.equal(launcherUrl({ protocol: 'http:', host: '127.0.0.1:8800', pathname: '/tmux/a@h/' }, 'tok'), 'ws://127.0.0.1:8800/tmux/a@h/__launch?t=tok');
  assert.equal(launcherUrl({ protocol: 'https:', host: 'h', pathname: '/' }, 'a b'), 'wss://h/__launch?t=a%20b');
  assert.equal(launcherUrl({ protocol: 'http:', host: 'h', pathname: '/' }, ''), null);
  assert.equal(withLp('ws://h/ws', 'p1'), 'ws://h/ws?lp=p1');
  assert.equal(withLp('ws://h/ws?a=1', 'p1'), 'ws://h/ws?a=1&lp=p1');
  assert.equal(withLp('ws://h/ws', null), 'ws://h/ws');
});

test('a valid hello within the deadline makes the launcher the owner', () => {
  const r = rig();
  assert.equal(r.link.owner(), 'page');
  assert.equal(r.link.boot(), true);
  assert.equal(r.timers[0].ms, HELLO_DEADLINE_MS);
  FakeWS.all[0].open(); FakeWS.all[0].say(HELLO);
  assert.equal(r.link.owner(), 'launcher');
  assert.equal(r.link.pageId(), 'pg1');
  assert.deepEqual(r.owners, [['launcher', 'pg1']]);
  assert.equal(r.timers[0].live, false, 'the deadline is cleared');
  assert.equal(r.link.lpUrl('ws://h/ws'), 'ws://h/ws?lp=pg1');
});

test('probe outcomes that mean page: index page (socket fails), bad first message, deadline, non-JSON', () => {
  // plain tmuxtogo answers the upgrade with the index page (200): the socket closes unopened
  let r = rig(); r.link.boot(); FakeWS.all[0].end();
  assert.equal(r.link.owner(), 'page'); assert.deepEqual(r.owners, []);
  // a first message that is not a valid hello
  r = rig(); r.link.boot(); FakeWS.all[0].open(); FakeWS.all[0].say({ type: 'state' });
  assert.equal(r.link.owner(), 'page'); assert.equal(FakeWS.all[0].closed, true);
  // not JSON
  r = rig(); r.link.boot(); FakeWS.all[0].open(); FakeWS.all[0].say('<!doctype html>');
  assert.equal(r.link.owner(), 'page');
  // the deadline expires
  r = rig(); r.link.boot(); FakeWS.all[0].open(); r.fire();
  assert.equal(r.link.owner(), 'page'); assert.equal(FakeWS.all[0].closed, true);
  // a hello arriving after the deadline is ignored
  FakeWS.all[0].say(HELLO);
  assert.equal(r.link.owner(), 'page');
});

test('never probes without a token or when app-driven/hosted (canProbe false)', () => {
  let r = rig({ canProbe: false });
  assert.equal(r.link.boot(), false); assert.equal(r.link.visible(), false); assert.equal(r.link.pageSocketOpened(), false);
  assert.equal(FakeWS.all.length, 0);
  r = rig(); r.url = null;
  assert.equal(r.link.boot(), false);
  assert.equal(FakeWS.all.length, 0);
});

test('probes only on named events; a probe in flight or an owning launcher is not repeated', () => {
  const r = rig();
  r.link.boot(); r.link.visible(); r.link.pageSocketOpened();
  assert.equal(FakeWS.all.length, 1, 'one probe in flight');
  FakeWS.all[0].end();
  assert.equal(FakeWS.all.length, 1, 'a failure does not retry by itself');
  r.fire();   // no live timer: nothing happens
  assert.equal(FakeWS.all.length, 1);
  r.link.visible();
  assert.equal(FakeWS.all.length, 2, 'visible re-probes');
  FakeWS.all[1].open(); FakeWS.all[1].say(HELLO);
  r.link.visible(); r.link.pageSocketOpened();
  assert.equal(FakeWS.all.length, 2, 'the launcher is the owner: no probe');
  assert.equal(r.timers.filter((t) => t.live).length, 0, 'no timer is left armed');
});

test('the launcher socket closing means page at once; a later named event re-probes', () => {
  const r = rig();
  r.link.boot(); FakeWS.all[0].open(); FakeWS.all[0].say(HELLO);
  FakeWS.all[0].end();
  assert.equal(r.link.owner(), 'page');
  assert.deepEqual(r.owners, [['launcher', 'pg1'], ['page', null]]);
  assert.equal(r.link.lpUrl('ws://h/ws'), 'ws://h/ws', 'no marker in page mode');
  assert.equal(r.link.post({ type: 'retry' }), false, 'nothing goes up in page mode');
  assert.equal(FakeWS.all.length, 1);
  r.link.pageSocketOpened();
  assert.equal(FakeWS.all.length, 2);
});

test('message handling: state is kept, check/reconnect go to the handlers, junk is ignored', () => {
  const r = rig();
  r.link.boot(); const ws = FakeWS.all[0]; ws.open(); ws.say(HELLO);
  ws.say({ type: 'state', phase: 'backoff', failures: 3, backoffMs: 8000, rungName: 'remote' });
  assert.equal(r.states.at(-1).phase, 'backoff');
  assert.equal(r.link.state().failures, 3);
  ws.say({ type: 'check', runId: 'c1', deadlineMs: 2500 });
  ws.say({ type: 'reconnect', runId: 'r1', deadlineMs: 14500 });
  ws.say('not json'); ws.say({ nope: 1 }); ws.say({ type: 'mystery' });
  assert.deepEqual(r.checks, [['c1', 2500]]);
  assert.deepEqual(r.reconnects, [['r1', 14500]]);
  assert.equal(r.link.owner(), 'launcher');
});

test('up: retry and the bridge answers go over the launcher socket', async () => {
  const r = rig();
  r.link.boot(); const ws = FakeWS.all[0]; ws.open(); ws.say(HELLO);
  const u = { primary: true, pingOnce: async () => ({ ok: true }), reopenNow: async () => ({ ok: true }) };
  let fed = 0;
  const bridge = createLadderBridge({ post: (m) => r.link.post(m), units: () => [u], afterReconnect: () => { fed++; } });
  bridge.check('c1', 500); bridge.reconnect('r1', 500);
  await new Promise((x) => setTimeout(x, 5));
  bridge.socketClosed(u, { mute: true });
  r.link.retry();
  const types = ws.sent.map((m) => m.type);
  assert.deepEqual(types, ['checkResult', 'reconnectResult', 'socketClosed', 'retry']);
  assert.equal(ws.sent[0].runId, 'c1');
  assert.deepEqual(ws.sent[2], { type: 'socketClosed', unit: 0, primary: true, mute: true });
  assert.equal(fed, 1, 'the feeds are re-applied after a good reconnect');
});

test('closed (not mute) socketClosed carries no mute field', () => {
  const posted = [];
  const u = { primary: false };
  createLadderBridge({ post: (m) => posted.push(m), units: () => [u] }).socketClosed(u);
  assert.deepEqual(posted, [{ type: 'socketClosed', unit: 0, primary: false }]);
});

test('launcher ownership makes the page recovery stand down, like driven', () => {
  assert.equal(standsDown(), false);
  setLauncherOwned(true); assert.equal(standsDown(), true);
  setLauncherOwned(false); assert.equal(standsDown(), false);
  setDriven(true); assert.equal(standsDown(), true);
  setDriven(false);
});

test('words for the link menu from the ladder state', () => {
  assert.equal(ladderWords(null), null);
  assert.equal(ladderWords({ phase: 'running' }), null);
  assert.equal(ladderWords({ phase: 'rebuilding', rungName: 'ssh' }).head, 'Signing in…');
  assert.equal(ladderWords({ phase: 'rebuilding', rungName: 'remote' }).head, 'Starting tmuxtogo…');
  const b = ladderWords({ phase: 'backoff', failures: 3, backoffMs: 8000, at: 1000 }, 1000);
  assert.equal(b.body, 'Reconnecting — attempt 3, next in 8 s');
  assert.equal(ladderWords({ phase: 'backoff', failures: 3, backoffMs: 8000, at: 1000 }, 4000).body, 'Reconnecting — attempt 3, next in 5 s');
  const s = ladderWords({ phase: 'stopped' });
  assert.equal(s.stopped, true); assert.equal(s.retrying, false);
  assert.equal(ladderWords({ phase: 'backoff', backoffMs: 1000 }).retrying, true);
});

test('the page arms no timer of its own in launcher mode: only the hello deadline exists in the module', () => {
  const src = readFileSync(new URL('../resources/js/launcher-link.js', import.meta.url), 'utf8');
  assert.equal((src.match(/setTimer\(/g) || []).length, 1);
  assert.ok(!/setInterval/.test(src));
});

test('wiring: terminal sockets take the lp marker; launcher-owned sockets report up', () => {
  const unit = readFileSync(new URL('../resources/js/terminal-unit.js', import.meta.url), 'utf8');
  assert.match(unit, /launcherLpUrl\(/);
  assert.match(unit, /standsDown\(\)\) notifySocketClosed/);
  assert.match(unit, /isLauncherOwned\(\)\) notifySocketClosed\(this, \{ mute: true \}\)/);
});
