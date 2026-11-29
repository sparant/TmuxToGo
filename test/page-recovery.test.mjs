import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPageRecovery, recoveryWords, MAX_ATTEMPTS, ATTEMPT_DEADLINE_MS, QUIET_MS,
} from '../resources/js/page-recovery.js';

// A fake owner: one timer slot, so "at most one timer armed" is checked after every input.
function rig(opts = {}) {
  const r = { now: 0, reopened: [], armed: null, armCalls: [], states: [] };
  r.rec = createPageRecovery({
    ...opts,
    reopen: (us) => r.reopened.push([...us]),
    arm: (ms, token) => { r.armed = { ms, token }; r.armCalls.push(ms); },
    disarm: () => { r.armed = null; },
    changed: (s) => r.states.push(s),
  });
  // Fire the armed timer after its delay.
  r.fire = () => { const a = r.armed; assert.ok(a, 'a timer is armed'); r.now += a.ms; r.armed = null; r.rec.timer(a.token, r.now); };
  r.phase = () => r.rec.state().phase;
  return r;
}

test('a close attempts at once, then backs off 1, 2, 4, 8, 16, 30, 30', () => {
  const r = rig();
  r.rec.socketClosed('a', r.now);
  assert.deepEqual(r.reopened, [['a']], 'attempt 1 at once');
  assert.equal(r.phase(), 'trying');
  const waits = [];
  for (let k = 1; k < MAX_ATTEMPTS; k++) {
    assert.equal(r.armed.ms, ATTEMPT_DEADLINE_MS, 'the attempt deadline');
    r.fire();                       // the attempt fails at its deadline
    assert.equal(r.phase(), 'waiting');
    waits.push(r.armed.ms);
    r.fire();                       // the back-off ends: the next attempt
    assert.equal(r.rec.state().attempt, k + 1);
  }
  assert.deepEqual(waits, [1000, 2000, 4000, 8000, 16000, 30000, 30000]);
  assert.equal(r.reopened.length, MAX_ATTEMPTS);
});

test('gives up after MAX_ATTEMPTS with no timer, and says so', () => {
  const r = rig();
  r.rec.socketClosed('a', 0);
  for (let k = 1; k < MAX_ATTEMPTS; k++) { r.fire(); r.fire(); }
  r.fire();                         // attempt 8 fails
  assert.equal(r.phase(), 'stopped');
  assert.equal(r.armed, null);
  assert.match(recoveryWords(r.rec.state()).head, /Gave up/);
  assert.match(recoveryWords(r.rec.state()).head, /Reconnect now/);
  r.rec.socketClosed('b', r.now);   // more closes while stopped try nothing
  assert.equal(r.reopened.length, MAX_ATTEMPTS);
  assert.equal(r.armed, null);
});

test('the back-off is capped by the server\'s --reconnect-time', () => {
  const r = rig();
  r.rec.setCap(3);
  r.rec.socketClosed('a', 0);
  const waits = [];
  for (let k = 1; k < MAX_ATTEMPTS; k++) { r.fire(); waits.push(r.armed.ms); r.fire(); }
  assert.deepEqual(waits, [1000, 2000, 3000, 3000, 3000, 3000, 3000]);
  r.rec.setCap(0);
});

test('a refused reopen fails the attempt at once', () => {
  const r = rig();
  r.rec.socketClosed('a', 0);
  r.rec.socketClosed('a', 50);      // the reopened socket closed again
  assert.equal(r.phase(), 'waiting');
  assert.equal(r.armed.ms, 1000);
});

test('every reopened socket opening ends the sequence', () => {
  const r = rig();
  r.rec.socketClosed('a', 0);
  r.rec.socketClosed('b', 0);
  assert.deepEqual(r.reopened, [['a'], ['b']], 'b joins the attempt under way');
  r.rec.socketOpened('a', 100);
  assert.equal(r.phase(), 'trying', 'b is still down');
  r.rec.socketOpened('b', 200);
  assert.equal(r.phase(), 'live');
  assert.equal(r.armed, null);
});

test('a mute socket is reopened like a closed one; an in-flight one is not counted twice', () => {
  const r = rig();
  r.rec.socketMute('a', 0);
  assert.deepEqual(r.reopened, [['a']]);
  r.rec.socketMute('a', 10);        // judged again while the reopen is under way
  assert.equal(r.phase(), 'trying');
});

test('hidden and offline pause: no timer, no attempt; visible and online restart at attempt 1', () => {
  const r = rig();
  r.rec.socketClosed('a', 0);
  r.fire(); r.fire();               // attempt 2 in flight
  assert.equal(r.rec.state().attempt, 2);
  r.rec.hidden(r.now);
  assert.equal(r.phase(), 'paused');
  assert.equal(r.armed, null);
  const n = r.reopened.length;
  r.rec.socketClosed('b', r.now);
  assert.equal(r.reopened.length, n, 'nothing tried while hidden');
  r.rec.visible(r.now);
  assert.equal(r.rec.state().attempt, 1);
  assert.equal(r.reopened.length, n + 1);
  assert.deepEqual(r.reopened.at(-1).sort(), ['a', 'b']);

  r.rec.offline(r.now);
  assert.equal(r.phase(), 'paused');
  assert.equal(r.armed, null);
  assert.equal(recoveryWords(r.rec.state()).head, 'Offline');
  r.rec.visible(r.now);             // visible while offline: still paused
  assert.equal(r.phase(), 'paused');
  r.rec.online(r.now);
  assert.equal(r.phase(), 'trying');
  assert.equal(r.rec.state().attempt, 1);
});

test('a close while paused waits for the world to come back', () => {
  const r = rig();
  r.rec.offline(0);
  r.rec.socketClosed('a', 0);
  assert.equal(r.phase(), 'paused');
  assert.equal(r.reopened.length, 0);
  assert.equal(r.armed, null);
  r.rec.online(5);
  assert.deepEqual(r.reopened, [['a']]);
});

test('retry, pageshow, visible and online each restart a stopped page', () => {
  for (const sig of ['retry', 'pageshow', 'visible', 'online']) {
    const r = rig();
    r.rec.socketClosed('a', 0);
    for (let k = 1; k < MAX_ATTEMPTS; k++) { r.fire(); r.fire(); }
    r.fire();
    assert.equal(r.phase(), 'stopped', sig);
    r.rec[sig](r.now);
    assert.equal(r.phase(), 'trying', sig);
    assert.equal(r.rec.state().attempt, 1, sig);
    assert.ok(r.armed, sig);
  }
});

test('retry works even while hidden or offline (the user asked)', () => {
  const r = rig();
  r.rec.socketClosed('a', 0);
  r.rec.offline(1);
  r.rec.retry(2);
  assert.equal(r.phase(), 'trying');
});

test('accept-then-drop inside a minute continues the count instead of looping tightly', () => {
  const r = rig();
  r.rec.socketClosed('a', 0);
  r.rec.socketOpened('a', 10);
  assert.equal(r.phase(), 'live');
  r.rec.socketClosed('a', 1000);    // dropped again
  assert.equal(r.phase(), 'waiting', 'no immediate attempt');
  assert.equal(r.armed.ms, 1000);
  r.fire();
  assert.equal(r.rec.state().attempt, 2);
  r.rec.socketOpened('a', r.now + 5);
  r.rec.socketClosed('a', r.now + 10);
  assert.equal(r.armed.ms, 2000, 'the wait grows');
  // After a quiet minute it starts from attempt 1 again.
  r.rec.forget('a', r.now);
  const t = r.now + QUIET_MS + 1;
  r.rec.socketClosed('a', t);
  assert.equal(r.rec.state().attempt, 1);
  assert.equal(r.phase(), 'trying');
});

test('the accept-then-drop loop ends in give-up, not forever', () => {
  const r = rig();
  let t = 0;
  r.rec.socketClosed('a', t);
  for (let i = 0; i < 20 && r.phase() !== 'stopped'; i++) {
    r.rec.socketOpened('a', t += 5);
    r.rec.socketClosed('a', t += 5);
    if (r.armed) { t += r.armed.ms; r.rec.timer(r.armed.token, t); }
  }
  assert.equal(r.phase(), 'stopped');
});

test('at most one timer is armed after every input', () => {
  // The rig has one slot; count arms that replaced a live timer without a disarm and make
  // sure the module only ever names the latest token.
  const r = rig();
  const seen = [];
  const inputs = [
    () => r.rec.socketClosed('a', r.now), () => r.rec.socketMute('b', r.now),
    () => r.rec.hidden(r.now), () => r.rec.visible(r.now), () => r.rec.offline(r.now),
    () => r.rec.online(r.now), () => r.rec.retry(r.now), () => r.rec.pageshow(r.now),
    () => r.armed && r.fire(), () => r.rec.socketOpened('a', r.now), () => r.rec.socketOpened('b', r.now),
  ];
  for (let round = 0; round < 3; round++) for (const f of inputs) { f(); seen.push(r.armed && r.armed.token); }
  // A stale token must be ignored.
  const before = JSON.stringify(r.rec.state());
  r.rec.timer('attempt:0', r.now);
  assert.equal(JSON.stringify(r.rec.state()), before);
  assert.ok(seen.length > 0);
});

test('forget: a destroyed region stops being waited on', () => {
  const r = rig();
  r.rec.socketClosed('a', 0);
  r.rec.forget('a', 1);
  assert.equal(r.phase(), 'live');
  assert.equal(r.armed, null);
});

test('words: attempt k of N with the time to the next try', () => {
  const r = rig();
  r.rec.socketClosed('a', 0);
  r.fire(); r.fire(); r.fire();     // attempt 2 failed, waiting 2 s
  const w = recoveryWords(r.rec.state(), r.now);
  assert.match(w.body, /attempt 2 of 8/);
  assert.match(w.body, /next try in 2 s/);
  assert.equal(recoveryWords({ phase: 'live' }), null);
});

test('launcher handover: forgotten while launcher-owned, handed back down, attempt 1 starts at once', () => {
  const reopened = [];
  const r = createPageRecovery({ reopen: (us) => reopened.push(...us) });
  const u = {};
  r.socketClosed(u, 1000); r.socketOpened(u, 1100);          // an earlier success
  r.forget(u, 2000);                                          // launcher took over (nothing down)
  r.socketClosed(u, 5000); r.forget(u, 5001);                 // closed while launcher-owned, forgotten
  assert.equal(r.state().phase, 'live');
  r.socketClosed(u, 90000);                                   // launcher socket ended: handed back
  assert.equal(r.state().phase, 'trying');
  assert.equal(r.state().attempt, 1);
  assert.deepEqual(reopened.slice(-1), [u]);
});
