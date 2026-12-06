// state.landing (resources/js/landing-state.js, host-bridge.js feature `landing`; item 319).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LandingState } from '../resources/js/landing-state.js';
import { createHostBridge, LANDING_FEATURE } from '../resources/js/host-bridge.js';

const lay = (active, session = 'dev', extra = {}) => ({ active, session, windows: ['@1', '@2', '@3'], sessions: ['dev', 'scratch'], ...extra });
const reopened = () => { const s = new LandingState(); s.begin(); s.opened(); return s; };

test('a first connect is not a landing; a close begins one', () => {
  const s = new LandingState();
  s.opened(); s.layout(lay('@1'));
  assert.equal(s.landing(), false);
  s.begin();
  assert.equal(s.landing(), true);
});

test('true while down, while awaiting the first layout, then false once the layout needs no move', () => {
  const s = new LandingState();
  s.begin();
  assert.equal(s.landing(), true);
  s.opened();
  assert.equal(s.landing(), true);
  s.layout(lay('@1'));                      // exit: no restore target, no goal
  assert.equal(s.landing(), false);
});

test('a hop and select: true on the parked and on the intermediate layout, false at the goal', () => {
  const s = reopened();
  s.layout(lay('@1', 'dev'));
  s.expect({ window: '@3', session: 'scratch' }, 1);
  assert.equal(s.landing(), true);
  s.layout(lay('@2', 'scratch'));           // the hop's intermediate layout: another window shows
  assert.equal(s.landing(), true);
  s.layout(lay('@3', 'scratch'));
  assert.equal(s.landing(), false);
});

test('not settled while the owner says it is not quiet (hold, return check, prose paint); latches false after', () => {
  const s = reopened();
  s.layout(lay('@1'));
  assert.equal(s.landing({ quiet: false }), true);
  assert.equal(s.landing({ quiet: true }), false);
  assert.equal(s.landing({ quiet: false }), false, 'a latch: a later quiet-breaker is not a landing');
});

test('exit: the window is gone from the session it was asked in', () => {
  const s = reopened();
  s.layout(lay('@1', 'dev'));
  s.expect({ window: '@9', session: 'scratch' }, 1);
  s.layout(lay('@1', 'dev'));               // other session's layout: says nothing about @9
  assert.equal(s.landing(), true);
  s.layout(lay('@2', 'scratch'));           // asked session, no @9
  assert.equal(s.landing(), false);
});

test('exit: the session is gone', () => {
  const s = reopened();
  s.layout(lay('@1', 'dev'));
  s.expect({ window: '@3', session: 'gone' }, 1);
  s.layout(lay('@1', 'dev'));
  assert.equal(s.goal, null);
  assert.equal(s.landing(), false);
});

test('exit: a refused select', () => {
  const s = reopened();
  s.layout(lay('@1'));
  s.expect({ window: '@3' }, 1);
  assert.equal(s.landing(), true);
  s.refused();
  assert.equal(s.landing(), false);
});

test('exit: the Pong after the landing command ends a goal that never lands', () => {
  const s = reopened();
  s.layout(lay('@1'));
  s.expect({ window: '@3' }, 2);
  s.pong(1);
  assert.equal(s.landing(), true);
  s.pong(2);
  assert.equal(s.landing(), false);
});

test('exit: the person picks during the landing', () => {
  const s = reopened();
  s.layout(lay('@1'));
  s.expect({ window: '@3' }, 5);
  s.moved();
  assert.equal(s.landing(), false);
});

test('a pick while the socket is down changes nothing', () => {
  const s = new LandingState();
  s.begin();
  s.moved();
  assert.equal(s.landing(), true);
});

test('exit: the socket closes again: true until the next settle', () => {
  const s = reopened();
  s.layout(lay('@1'));
  s.expect({ window: '@3' }, 1);
  s.begin();
  assert.equal(s.goal, null);
  assert.equal(s.landing(), true);
  s.opened(); s.layout(lay('@3'));
  assert.equal(s.landing(), false);
});

test('exit: no tmux on the server (output before any layout)', () => {
  const s = reopened();
  assert.equal(s.landing(), true);
  s.output();
  assert.equal(s.landing(), false);
});

test('exit: the unit is destroyed', () => {
  const s = reopened();
  s.dispose();
  assert.equal(s.landing(), false);
});

test('a view-return re-pick after a quiet layout is one more landing, ended at its goal', () => {
  const s = reopened();
  s.layout(lay('@1'));                       // no goal yet, but the owner is not quiet (return check)
  assert.equal(s.landing({ quiet: false }), true);
  s.expect({ window: '@2' }, 3);
  assert.equal(s.landing(), true);
  s.layout(lay('@2'));
  assert.equal(s.landing(), false);
});

// ---- the bridge ----
const tick = () => new Promise((r) => setTimeout(r, 0));
async function hosted(on = true) {
  const msgs = [];
  const toolbar = { updateComplete: Promise.resolve(true), landing: false, shownWindow: '' };
  const b = createHostBridge({ handler: { postMessage: (m) => msgs.push(JSON.parse(JSON.stringify(m))) }, schedule: (fn) => setTimeout(fn, 0), landing: on });
  b.attach({ toolbar, sidebar: { collapsed: true } });
  await tick();
  return { msgs, b, toolbar };
}

test('hello lists landing and the state carries landing and shownWindow', async () => {
  const { msgs, b, toolbar } = await hosted();
  assert.equal(LANDING_FEATURE, 'landing');
  assert.ok(msgs.find((x) => x.type === 'hello').features.includes('landing'));
  toolbar.landing = true; toolbar.shownWindow = '@2';
  b.themeChanged();
  await tick(); await tick();
  const st = msgs.filter((x) => x.type === 'state').pop().state;
  assert.equal(st.landing, true);
  assert.equal(st.shownWindow, '@2');
});

test('without the source: no feature, no fields', async () => {
  const { msgs, b } = await hosted(false);
  assert.ok(!msgs.find((x) => x.type === 'hello').features.includes('landing'));
  b.themeChanged();
  await tick(); await tick();
  const st = msgs.filter((x) => x.type === 'state').pop()?.state || {};
  assert.ok(!('landing' in st) && !('shownWindow' in st));
});
