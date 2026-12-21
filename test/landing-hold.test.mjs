// Item 190: a terminal on its way to its view after a connect is never shown parked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LandingHold, landingPending } from '../resources/js/landing-hold.js';

test('pending: a target window or session the layout does not show yet', () => {
  assert.equal(landingPending({ activeWindowId: '@1', session: 'dev' }), false);
  assert.equal(landingPending({ activeWindowId: '@1', session: 'dev', targetWindowId: '@1', targetSession: 'dev' }), false);
  assert.equal(landingPending({ activeWindowId: '@1', session: 'dev', targetWindowId: '@4' }), true);
  // A linked window: the same id, still in the session being left.
  assert.equal(landingPending({ activeWindowId: '@4', session: 'dev', targetWindowId: '@4', targetSession: 'ops' }), true);
});

test('a first layout already on the view holds nothing', () => {
  const h = new LandingHold();
  h.opened();
  assert.equal(h.layout({ pending: false }), null);
  assert.equal(h.hidden, false);
  h.output();
  assert.equal(h.hidden, false);
});

test('a first layout that must move hides until a layout shows the target', () => {
  const h = new LandingHold();
  h.opened();
  assert.equal(h.layout({ pending: true }), 'hold');
  assert.equal(h.hidden, true);
  h.output();                                   // the parked window's frame: still hidden
  assert.equal(h.hidden, true);
  assert.equal(h.layout({ pending: true }), null);   // an intermediate layout (a hop's)
  assert.equal(h.hidden, true);
  assert.equal(h.layout({ pending: false }), 'release');
  assert.equal(h.hidden, false);
  assert.equal(h.outputSeen, true);
});

test('a landing that cannot complete ends on the Pong after its last command', () => {
  const h = new LandingHold();
  h.opened();
  h.layout({ pending: true });
  h.armed(2);                                   // the 2nd Ping on this socket followed the select
  assert.equal(h.pong(1), null);                // an earlier probe's Pong: the answer may not be in yet
  assert.equal(h.hidden, true);
  h.armed(3);                                   // another landing command (a hop, then a select)
  assert.equal(h.pong(2), null);
  assert.equal(h.pong(3), 'release');
  assert.equal(h.hidden, false);
});

test('output before any layout: a server without tmux, never held', () => {
  const h = new LandingHold();
  h.opened();
  h.output();
  assert.equal(h.layout({ pending: true }), null);
  assert.equal(h.hidden, false);
});

test('only a socket\'s first landing is held, never a later navigation', () => {
  const h = new LandingHold();
  h.opened();
  h.layout({ pending: false });
  assert.equal(h.layout({ pending: true }), null);
  assert.equal(h.hidden, false);
  h.armed(1);
  assert.equal(h.pong(1), null);
  // A reconnect is a new socket: its first layout decides again.
  h.opened();
  assert.equal(h.layout({ pending: true }), 'hold');
});

// 2026-12-21, the phone: a socket died while its terminal was held (the hop sent, its layout
// never came), and the next socket's first layout did not move. The screen stayed hidden and
// state.landing true for good. A hold outlives its socket; the next first layout decides.
test('a hold outlives its socket: the next first layout that does not move shows the screen', () => {
  const h = new LandingHold();
  h.opened();
  assert.equal(h.layout({ pending: true }), 'hold');
  // The socket dies; a new one opens: still hidden until its first layout decides.
  h.opened();
  assert.equal(h.hidden, true);
  assert.equal(h.layout({ pending: false }), 'release');
  assert.equal(h.hidden, false);
});

test('a hold outlives its socket: the next first layout that moves holds on', () => {
  const h = new LandingHold();
  h.opened();
  h.layout({ pending: true });
  h.opened();
  assert.equal(h.layout({ pending: true }), 'hold');
  assert.equal(h.hidden, true);
  assert.equal(h.layout({ pending: false }), 'release');
});

test('a hold outlives its socket: output before any layout (no tmux) shows the screen', () => {
  const h = new LandingHold();
  h.opened();
  h.layout({ pending: true });
  h.opened();
  assert.equal(h.output(), 'release');
  assert.equal(h.hidden, false);
  // Output with nothing held changes nothing.
  h.opened();
  assert.equal(h.output(), null);
});
