// A reconnecting or reloading terminal asks to be attached where it will land, and tells tmux
// its size only once that landing has decided (2026-12-23: on the phone a reconnect's landing
// took 337-822 ms; tmux 3.4 rewrapped the parked window's whole history for a size sent 100 ms
// after the open, then the window the view went back to).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planAttachLanding, planReconnectLanding } from '../resources/js/restore-view.js';
import { LandingHold } from '../resources/js/landing-hold.js';

test('the shared primary reconnecting in another session asks for that session, never a window', () => {
  assert.deepEqual(planAttachLanding({ shared: true, reconnecting: true, desiredSession: 'editors', desiredWindowId: '@7' }),
    { LandSession: 'editors' });
  // Its first layout, attached there, plans no move (the console rule: it follows tmux).
  assert.deepEqual(planReconnectLanding({ primary: true, base: 'editors', activeWindowId: '@3', desiredSession: 'editors', desiredWindowId: '@7', sessions: ['services', 'editors'] }),
    { markSeen: '@3', park: null, hop: null, select: null });
});

test('the shared primary never asks for a window, even with only a window known', () => {
  assert.deepEqual(planAttachLanding({ shared: true, reconnecting: true, desiredWindowId: '@7' }), {});
  assert.deepEqual(planAttachLanding({ shared: true, start: { id: '@7', session: 'x' } }), {});
});

test('a split (its own grouped session) asks for its window through its session', () => {
  assert.deepEqual(planAttachLanding({ shared: false, reconnecting: true, desiredSession: 'editors', desiredWindowId: '@7' }),
    { Window: '@7', WindowSession: 'editors' });
  // Attached there, its first layout plans no move.
  const plan = planReconnectLanding({ primary: false, base: 'editors', activeWindowId: '@7', desiredSession: 'editors', desiredWindowId: '@7', windows: [{ id: '@7', index: 1 }] });
  assert.equal(plan.hop, null);
  assert.equal(plan.select, null);
});

test('a new split keeps its start window; it outranks anything remembered', () => {
  assert.deepEqual(planAttachLanding({ start: { id: 'new', session: 'services' }, reconnecting: true, desiredWindowId: '@7' }),
    { Window: 'new', WindowSession: 'services' });
  assert.deepEqual(planAttachLanding({ start: { id: '@4', session: '' } }), { Window: '@4', WindowSession: '' });
});

test('a reload asks for its restore target (the shared primary: the session only)', () => {
  assert.deepEqual(planAttachLanding({ shared: false, restore: { id: '@5', session: 'ops' } }), { Window: '@5', WindowSession: 'ops' });
  // The primary's reload: the session, on the condition that its window is still placed there
  // (resolveRestoreView's rule; the server checks it and selects nothing).
  assert.deepEqual(planAttachLanding({ shared: true, restore: { id: '@5', session: 'ops' } }), { LandSession: 'ops', LandWindow: '@5' });
  // Blobs from before the session was saved: the primary asks nothing.
  assert.deepEqual(planAttachLanding({ shared: true, restore: { id: '@5', session: null } }), {});
});

test('a reconnect whose view is gone uses the restore target set for it (a revived view)', () => {
  assert.deepEqual(planAttachLanding({ shared: false, reconnecting: true, restore: { id: '@9', session: 'ops' } }), { Window: '@9', WindowSession: 'ops' });
});

test('nothing known: nothing asked (a first visit never moves the shared session)', () => {
  assert.deepEqual(planAttachLanding({ shared: true }), {});
  assert.deepEqual(planAttachLanding({ shared: false }), {});
  // A first connect is no reconnect: what is in memory is not a landing.
  assert.deepEqual(planAttachLanding({ shared: false, reconnecting: false, desiredWindowId: '@7' }), {});
});

test('only a window id is asked for; anything else asks nothing', () => {
  assert.deepEqual(planAttachLanding({ shared: false, reconnecting: true, desiredSession: 'x', desiredWindowId: null }), {});
  assert.deepEqual(planAttachLanding({ shared: false, reconnecting: true, desiredWindowId: 'main:1' }), {});
});

// A guess the attach missed (a window that went, an older server): its first layout plans
// the ordinary landing, unchanged.
test('a missed guess takes the ordinary landing', () => {
  const plan = planReconnectLanding({ primary: false, base: 'services', activeWindowId: '@1', desiredSession: 'services', desiredWindowId: '@7', windows: [{ id: '@1', index: 0 }, { id: '@7', index: 3 }] });
  assert.equal(plan.select, '@7');
  const hop = planReconnectLanding({ primary: true, base: 'services', activeWindowId: '@1', desiredSession: 'editors', desiredWindowId: '@7', sessions: ['services', 'editors'] });
  assert.equal(hop.hop, 'editors');
  assert.equal(hop.select, null);
});

test('no size before the first layout decides; a layout that does not move lets it go', () => {
  const h = new LandingHold();
  h.opened();
  assert.equal(h.sizeMayGo, false);
  h.layout({ pending: false });
  assert.equal(h.sizeMayGo, true);
});

test('no size while the landing is held; the release lets it go', () => {
  const h = new LandingHold();
  h.opened();
  assert.equal(h.layout({ pending: true }), 'hold');
  assert.equal(h.sizeMayGo, false);
  h.output();                               // the parked window's frame
  assert.equal(h.sizeMayGo, false);
  h.layout({ pending: true });              // a hop's intermediate layout
  assert.equal(h.sizeMayGo, false);
  assert.equal(h.layout({ pending: false }), 'release');
  assert.equal(h.sizeMayGo, true);
});

test('a landing that cannot complete lets the size go at its Pong', () => {
  const h = new LandingHold();
  h.opened();
  h.layout({ pending: true });
  h.armed(1);
  assert.equal(h.sizeMayGo, false);
  h.pong(1);
  assert.equal(h.sizeMayGo, true);
});

test('output with no layout (no tmux) lets the size go at once', () => {
  const h = new LandingHold();
  h.opened();
  h.output();
  assert.equal(h.sizeMayGo, true);
});

test('a new socket holds the size again until its own first layout', () => {
  const h = new LandingHold();
  h.opened();
  h.layout({ pending: false });
  h.opened();
  assert.equal(h.sizeMayGo, false);
});

// The wiring, read from the source: the socket's open sends no size on a timer, every size
// goes through the gate, and the init message carries the planned landing.
test('the terminal sends its size through the landing gate, never on a timer after the open', () => {
  const src = readFileSync(new URL('../resources/js/terminal-unit.js', import.meta.url), 'utf8');
  const open = src.slice(src.indexOf('this.ws.onopen = () => {'), src.indexOf('this.ws.onmessage = (event) => {'));
  assert.ok(open.length > 0, 'onopen not found');
  assert.ok(!/setTimeout\(/.test(open), 'the open must not send the size on a timer');
  assert.match(open, /planAttachLanding\(/);
  assert.match(open, /\.\.\.land,/);
  const send = src.slice(src.indexOf('  sendResize() {'), src.indexOf('  ensureSize() {'));
  assert.match(send, /if \(!this\._land\.sizeMayGo\) return;/);
  for (const at of ['this._land.output()', 'this._land.pong(this._pongsSeen)', 'this._land.layout({ pending: this._landingPending() })']) {
    const i = src.indexOf(at);
    assert.ok(i > 0, at);
    assert.match(src.slice(i, i + 200), /this\._sizeOnLanding\(\);/, `${at} is followed by the size gate`);
  }
});
