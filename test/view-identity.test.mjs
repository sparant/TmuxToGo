// Unit tests for view-identity.js — independent views of one tmux server. Run with:
//
//     node --test test/
//
// What is pinned: the gate (a view id counts only in a native host), the names built
// from an id, which windows count as shown by another view (and when a view stops
// counting), which sections are pruned, and the window a new view starts on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  VIEW_PARAM, parseViewId, pageViewId, viewSection, viewSession, viewOfSection, layoutSections,
  windowsOf, ViewBeats, otherViewWindows, anyLiveView, prunableSections, pickViewStart, freeWindowCount,
  STALE_MS, RETAIN_MS, SHARED_SECTION, BEAT_MS,
  ViewReturn, claimLapsed, planViewReturn, viewBeatStep,
} from '../resources/js/view-identity.js';
import { SplitPersistence } from '../resources/js/split-state.js';

test('parseViewId: only [A-Za-z0-9_-], 1 to 32 characters; nothing is altered', () => {
  assert.equal(parseViewId('b'), 'b');
  assert.equal(parseViewId('Scene_2-ab'), 'Scene_2-ab');
  assert.equal(parseViewId('x'.repeat(32)), 'x'.repeat(32));
  assert.equal(parseViewId('x'.repeat(33)), null, 'too long: refused, not cut');
  for (const bad of ['', 'a b', 'a.b', 'a/b', 'ä', 'a;kill-server', null, undefined, 7, {}]) {
    assert.equal(parseViewId(bad), null, `refused: ${String(bad)}`);
  }
});

test('pageViewId: the gate — a view id only in a native host', () => {
  assert.equal(VIEW_PARAM, 'view');
  assert.equal(pageViewId({ search: '?view=b', hosted: true }), 'b');
  assert.equal(pageViewId({ search: '?x=1&view=w2', hosted: true }), 'w2');
  assert.equal(pageViewId({ search: '?view=b', hosted: false }), null, 'a plain browser ignores ?view=');
  assert.equal(pageViewId({ search: '?view=b' }), null, 'hosted defaults to no');
  assert.equal(pageViewId({ search: '', hosted: true }), null, 'no parameter: the primary view');
  assert.equal(pageViewId({ search: '?view=', hosted: true }), null);
  assert.equal(pageViewId({ search: '?view=a%20b', hosted: true }), null, 'invalid: the primary view');
  assert.equal(pageViewId({ search: '?view=a&view=b', hosted: true }), 'a', 'the first one');
  assert.equal(pageViewId(), null);
});

test('names: the section and the grouped session built from an id', () => {
  assert.equal(viewSection(null), 'split');
  assert.equal(viewSection('b'), 'split@b');
  assert.equal(viewSection('bad id'), 'split', 'an invalid id is the primary view');
  assert.equal(viewSession(null), '', 'the primary view attaches the shared base');
  assert.equal(viewSession('b'), 'web-v-b');
  assert.ok(viewSession('x'.repeat(32)).length <= 64, 'fits the server cap on a session name');
  assert.equal(viewOfSection('split'), null);
  assert.equal(viewOfSection('split@b'), 'b');
  assert.equal(viewOfSection('split@bad id'), undefined);
  assert.equal(viewOfSection('recentTabs'), undefined);
});

test('layoutSections and windowsOf: total over an untrusted blob', () => {
  const state = {
    split: { primaryWindowId: '@1', regions: [{ windowId: '@2' }, { windowId: null }, null, 'x'] },
    'split@b': { primaryWindowId: '@3', regions: [{ windowId: '@3' }] },
    'split@bad id': { primaryWindowId: '@9' },
    'split@c': 'not an object',
    recentTabs: { windows: [] },
  };
  assert.deepEqual(layoutSections(state).map(([n, v]) => [n, v]), [['split', null], ['split@b', 'b']]);
  assert.deepEqual(windowsOf(state.split), ['@1', '@2']);
  assert.deepEqual(windowsOf(state['split@b']), ['@3'], 'each window once');
  assert.deepEqual(windowsOf(null), []);
  assert.deepEqual(layoutSections(null), []);
});

test('ViewBeats: alive while the beat changes, by this page\'s clock', () => {
  const beats = new ViewBeats({ stale: 1000 });
  const t0 = 1_000_000;
  beats.observe({ 'split@b': { at: t0 } }, t0 + 200);
  assert.ok(beats.live('split@b', t0 + 200), 'a fresh beat');
  assert.ok(beats.live('split@b', t0 + 900));
  assert.ok(!beats.live('split@b', t0 + 1000), 'no new beat within stale: gone');
  beats.observe({ 'split@b': { at: t0 + 1500 } }, t0 + 1600);
  assert.ok(beats.live('split@b', t0 + 1600), 'a new beat brings it back');
  beats.observe({}, t0 + 1700);
  assert.ok(!beats.live('split@b', t0 + 1700), 'a section that went away');
  assert.ok(!beats.live('split@zz', t0), 'never seen');
});

test('ViewBeats: a long-dead section is stale at once; a skewed clock costs at most one beat', () => {
  const beats = new ViewBeats({ stale: 1000 });
  const now = 5_000_000;
  beats.observe({ 'split@old': { at: now - 10_000 } }, now);
  assert.ok(!beats.live('split@old', now), 'its beat is long past');
  // A writer whose clock is behind: its first beat looks old…
  beats.observe({ 'split@slow': { at: now - 60_000 } }, now);
  assert.ok(!beats.live('split@slow', now));
  // …and the next one, a change, is timed by our clock: alive.
  beats.observe({ 'split@slow': { at: now - 45_000 } }, now + 500);
  assert.ok(beats.live('split@slow', now + 500));
  // A writer whose clock is ahead counts as just seen, and goes stale by our clock.
  beats.observe({ 'split@fast': { at: now + 60_000 } }, now);
  assert.ok(beats.live('split@fast', now + 999));
  assert.ok(!beats.live('split@fast', now + 1000));
  // No beat yet (the shared section before any primary page has beaten): just seen.
  beats.observe({ split: { primaryWindowId: '@1' } }, now);
  assert.ok(beats.live('split', now + 999));
  assert.ok(!beats.live('split', now + 1000), 'and stale if no beat ever comes');
});

test('otherViewWindows: windows of other live views, by view; never our own', () => {
  const now = 1_000_000;
  const state = {
    split: { primaryWindowId: '@1', regions: [{ windowId: '@2' }], at: now, scope: 'host' },
    'split@b': { primaryWindowId: '@3', regions: [], at: now, scope: 'host' },
    'split@dead': { primaryWindowId: '@4', at: now - STALE_MS - 1, scope: 'host' },
  };
  const beats = new ViewBeats();
  beats.observe(state, now);
  const scope = 'host';
  const fromB = otherViewWindows(state, { self: 'split@b', beats, now, scope });
  assert.deepEqual([...fromB], [['@1', null], ['@2', null]], 'B sees the primary view\'s windows');
  const fromA = otherViewWindows(state, { self: SHARED_SECTION, beats, now, scope });
  assert.deepEqual([...fromA], [['@3', 'b']], 'A sees B\'s; the dead view holds nothing');
  assert.deepEqual([...otherViewWindows(state, { self: 'split@b', scope })].length, 3, 'without beats everything counts');
  assert.ok(!otherViewWindows(state, { self: 'split@b', beats, now: now + STALE_MS, scope }).size, 'all stale later');
});

test('anyLiveView: the primary view\'s pages beat only while a secondary view lives', () => {
  const now = 1_000_000;
  const beats = new ViewBeats();
  const none = { split: { primaryWindowId: '@1' } };
  beats.observe(none, now);
  assert.equal(anyLiveView(none, { beats, now }), false, 'no secondary view: no beat, no extra writes');
  const withB = { ...none, 'split@b': { primaryWindowId: '@3', at: now, scope: 'host' } };
  beats.observe(withB, now);
  assert.equal(anyLiveView(withB, { beats, now, scope: 'host' }), true);
  assert.equal(anyLiveView(withB, { beats, now }), false, 'a plain browser (no scope) never beats for it');
  assert.equal(anyLiveView(withB, { beats, now, scope: 'other' }), false, 'another app instance\'s view');
  assert.equal(anyLiveView(withB, { self: 'split@b', beats, now, scope: 'host' }), false, 'a view does not count itself');
  assert.equal(anyLiveView(withB, { beats, now: now + STALE_MS, scope: 'host' }), false, 'gone');
});

test('prunableSections: other views older than the retention; never shared, own, or unbeaten', () => {
  const now = 10 * RETAIN_MS;
  const state = {
    split: { at: 1 },
    'split@old': { at: now - RETAIN_MS - 1 },
    'split@recent': { at: now - RETAIN_MS + 1000 },
    'split@me': { at: 1 },
    'split@new': { primaryWindowId: '@5' },
  };
  assert.deepEqual(prunableSections(state, { self: 'split@me', now }), ['split@old']);
  assert.deepEqual(prunableSections(state, { self: 'split', now }).sort(), ['split@me', 'split@old']);
});

test('pickViewStart: most recent window no view shows; then any unshown; then none', () => {
  const placements = [
    { id: '@1', session: 'dev', index: 0 }, { id: '@2', session: 'dev', index: 1 },
    { id: '@3', session: 'dev', index: 2 }, { id: '@4', session: 'ops', index: 0 },
  ];
  const accessed = new Map([['@1', 9], ['@2', 8], ['@4', 5]]);
  // A shows @1, the most recent: B starts on the next most recent.
  assert.deepEqual(pickViewStart({ placements, accessed, occupied: ['@1'] }), { id: '@2', session: 'dev' });
  // Pinned windows are avoided while there is anything else.
  assert.deepEqual(pickViewStart({ placements, accessed, occupied: ['@1'], previewed: ['@2'] }), { id: '@4', session: 'ops' });
  // Every visited window shown: the never-visited one.
  assert.deepEqual(pickViewStart({ placements, accessed, occupied: ['@1', '@2', '@4'] }), { id: '@3', session: 'dev' });
  // Only pinned windows are free: one of them rather than nothing.
  assert.deepEqual(pickViewStart({ placements, accessed, occupied: ['@1', '@2', '@3'], previewed: ['@4'] }), { id: '@4', session: 'ops' });
  // Every window shown elsewhere: null (the page shows its empty state).
  assert.equal(pickViewStart({ placements, accessed, occupied: ['@1', '@2', '@3', '@4'] }), null);
  assert.equal(pickViewStart({}), null);
});

test('freeWindowCount: distinct windows no view shows', () => {
  const placements = [{ id: '@1', session: 'a' }, { id: '@1', session: 'b' }, { id: '@2', session: 'a' }, { id: '@3', session: 'a' }, null];
  assert.equal(freeWindowCount({ placements, shown: ['@2'] }), 2, 'a linked window counts once');
  assert.equal(freeWindowCount({ placements, shown: ['@1', '@2', '@3'] }), 0);
  assert.equal(freeWindowCount({}), 0);
});

// ---- a view coming back (feature viewReturn) ---------------------------------------
//
// B (a named view) was kept off screen past STALE_MS; meanwhile another view may have
// taken the window B showed. What B's regions do when it comes back:

const RET_PLACEMENTS = [
  { id: '@1', session: 'dev', index: 0 }, { id: '@2', session: 'dev', index: 1 },
  { id: '@3', session: 'dev', index: 2 }, { id: '@4', session: 'ops', index: 0 },
];
const RET_ACCESSED = new Map([['@1', 9], ['@2', 8], ['@3', 7], ['@4', 5]]);

test('planViewReturn: window still free → the view stays exactly where it was', () => {
  // Another view shows @1; B shows @3: nothing moves, even though @3 is not B's most
  // recent free window (@2) — a free window is never re-picked.
  const plan = planViewReturn({
    named: true,
    units: [{ key: 'main', window: '@3', session: 'dev', main: true }, { key: 'r1', window: '@4', session: 'ops' }],
    others: new Map([['@1', null]]),
    placements: RET_PLACEMENTS, accessed: RET_ACCESSED,
  });
  assert.deepEqual(plan, [{ key: 'main', action: 'stay' }, { key: 'r1', action: 'stay' }]);
  // Nobody else at all: stays.
  assert.deepEqual(planViewReturn({ named: true, units: [{ key: 'm', window: '@1', main: true }], placements: RET_PLACEMENTS, accessed: RET_ACCESSED }),
    [{ key: 'm', action: 'stay' }]);
});

test('planViewReturn: window taken → moves to its most recently used window no other view shows', () => {
  // A took @1 (B's window). B's most recent free window is @2.
  const plan = planViewReturn({
    named: true,
    units: [{ key: 'main', window: '@1', session: 'dev', main: true }],
    others: new Map([['@1', null]]),
    placements: RET_PLACEMENTS, accessed: RET_ACCESSED,
  });
  assert.deepEqual(plan, [{ key: 'main', action: 'move', id: '@2', session: 'dev' }]);
  // The windows B's own other regions show are not picked; a region moved first claims
  // its landing before the next one picks.
  const two = planViewReturn({
    named: true,
    units: [
      { key: 'main', window: '@1', session: 'dev', main: true },
      { key: 'r1', window: '@3', session: 'dev' },
      { key: 'r2', window: '@4', session: 'ops' },
    ],
    others: new Map([['@1', null], ['@4', 'c']]),
    placements: RET_PLACEMENTS, accessed: RET_ACCESSED,
  });
  assert.deepEqual(two, [
    { key: 'main', action: 'move', id: '@2', session: 'dev' },
    { key: 'r1', action: 'stay' },
    { key: 'r2', action: 'close' },   // @1 and @4 are other views', @2 and @3 B's own
  ]);
  // Pinned windows are avoided while there is another (the load rule, pickViewStart).
  assert.deepEqual(planViewReturn({
    named: true, units: [{ key: 'm', window: '@1', main: true }], others: ['@1'],
    placements: RET_PLACEMENTS, accessed: RET_ACCESSED, previewed: ['@2'],
  }), [{ key: 'm', action: 'move', id: '@3', session: 'dev' }]);
});

test('planViewReturn: no free window → what the load rule does', () => {
  const others = new Map([['@1', null], ['@2', 'c'], ['@3', 'c'], ['@4', null]]);
  // A named view: the empty state (as a new view with every window shown elsewhere).
  assert.deepEqual(planViewReturn({
    named: true, units: [{ key: 'm', window: '@1', main: true }], others, placements: RET_PLACEMENTS, accessed: RET_ACCESSED,
  }), [{ key: 'm', action: 'empty' }]);
  // The primary view's main region: stays put, as a reload with nothing restorable.
  assert.deepEqual(planViewReturn({
    named: false, units: [{ key: 'm', window: '@1', session: 'dev', main: true }], others, placements: RET_PLACEMENTS, accessed: RET_ACCESSED,
  }), [{ key: 'm', action: 'stay' }]);
  // Any other region closes.
  assert.deepEqual(planViewReturn({
    named: true,
    units: [{ key: 'm', window: '@9', main: true }, { key: 'r', window: '@2' }],
    others, placements: RET_PLACEMENTS, accessed: RET_ACCESSED,
  }), [{ key: 'm', action: 'stay' }, { key: 'r', action: 'close' }]);
});

test('planViewReturn: the primary view never moves off a window another view shows (it is the desktop\'s too)', () => {
  const recents = [{ id: '@2', session: 'dev' }, { id: '@4', session: 'ops' }];
  assert.deepEqual(planViewReturn({
    named: false, units: [{ key: 'm', window: '@1', session: 'dev', main: true }], others: ['@1'],
    placements: RET_PLACEMENTS, recents, accessed: RET_ACCESSED,
  }), [{ key: 'm', action: 'stay' }]);
  assert.deepEqual(planViewReturn({
    named: false, units: [{ key: 'm', window: '@1', session: 'dev', main: true }], others: ['@1'],
    placements: RET_PLACEMENTS, recents: [], accessed: new Map(),
  }), [{ key: 'm', action: 'stay' }]);
});

test('ViewReturn: holds the heartbeat until the page\'s copy of the other views is current', () => {
  const r = new ViewReturn();
  r.opened(1000);
  assert.equal(r.layout(), false, 'not returning: nothing to check');
  assert.equal(r.mayBeat(), true);
  // Shown again at t=100 000 on the socket it kept.
  r.begin(100000);
  assert.equal(r.mayBeat(), false, 'no heartbeat before the check');
  assert.equal(r.layout(), false, 'a layout alone may be one the socket buffered before the return');
  assert.equal(r.pong(99999), false, 'a Pong from before the return proves nothing');
  assert.equal(r.mayBeat(), false);
  assert.equal(r.pong(100500), true, 'a Pong after the return: everything queued before it is read');
  r.done();
  assert.equal(r.mayBeat(), true);
  // A reconnect: a new socket opened after the return; its Pong may beat its first layout.
  r.begin(200000);
  r.opened(200100);
  assert.equal(r.pong(200150), false, 'no layout on this socket yet');
  assert.equal(r.mayBeat(), false);
  assert.equal(r.layout(), true, 'the first layout on a socket opened since the return is current');
  r.done();
  // A second return before the check keeps the first one's start.
  r.begin(300000);
  r.begin(300500);
  assert.equal(r.since, 300000);
});

test('claimLapsed: only a page that beat, and only past the stale limit', () => {
  assert.equal(claimLapsed({ lastBeat: 0, now: 1e9 }), false);
  assert.equal(claimLapsed({ lastBeat: 1000, now: 1000 + STALE_MS - 1 }), false);
  assert.equal(claimLapsed({ lastBeat: 1000, now: 1000 + STALE_MS }), true);
});

test('viewBeatStep: the heartbeat is not rewritten before the check', () => {
  const t0 = 1_000_000;
  // Alive and on time: beats every BEAT_MS.
  assert.deepEqual(viewBeatStep({ named: true, lastBeat: t0, now: t0 + BEAT_MS }), { begin: false, beat: true });
  assert.deepEqual(viewBeatStep({ named: true, lastBeat: t0, now: t0 + BEAT_MS - 1 }), { begin: false, beat: false });
  // Timers stopped past STALE_MS: the tick starts a return and does NOT beat.
  assert.deepEqual(viewBeatStep({ named: true, lastBeat: t0, now: t0 + STALE_MS + 5000 }), { begin: true, beat: false });
  // Holding (shown again, or reconnected, not checked yet): no beat, however late.
  assert.deepEqual(viewBeatStep({ named: true, holding: true, lastBeat: t0, now: t0 + 10 * STALE_MS }), { begin: false, beat: false });
  // The primary view's pages: only while another view is alive.
  assert.deepEqual(viewBeatStep({ named: false, anyLive: false, lastBeat: t0, now: t0 + STALE_MS }), { begin: false, beat: false });
  assert.deepEqual(viewBeatStep({ named: false, anyLive: true, lastBeat: t0, now: t0 + STALE_MS }), { begin: true, beat: false });
  // Checked since the last beat: the claim is renewed, the next tick beats (no new return).
  assert.deepEqual(viewBeatStep({ named: true, lastBeat: t0, checked: t0 + STALE_MS + 9000, now: t0 + STALE_MS + 10000 }), { begin: false, beat: true });
  // The store's transport down: no beat (it would be queued and sent on the reconnect,
  // before the return's check).
  assert.deepEqual(viewBeatStep({ named: true, connected: false, lastBeat: t0, now: t0 + BEAT_MS }), { begin: false, beat: false });
  // First beat ever: no claim to have lapsed.
  assert.deepEqual(viewBeatStep({ named: true, lastBeat: 0, now: t0 }), { begin: false, beat: true });
});

test('a returning view, end to end: no `at` written until the check, then the beat names the window it moved to', () => {
  // The store B writes its section to (SplitPersistence's stub contract).
  const state = {};
  const writes = [];
  const store = {
    loadedOnce: true,
    section: (n) => state[n] || {},
    patchSection: (n, p) => { state[n] = { ...(state[n] || {}), ...p }; writes.push({ n, p }); return true; },
  };
  const split = new SplitPersistence(store, 'split@b');
  split.restore();
  const ret = new ViewReturn();
  let shown = '@1';
  let lastBeat = 0;
  const tick = (now) => {
    const step = viewBeatStep({ named: true, holding: ret.holding, lastBeat, checked: ret.checked, now });
    if (step.begin) ret.begin(now);
    if (step.beat && split.beat({ primaryWindowId: shown, primarySession: 'dev', regions: [] }, now, { full: true })) lastBeat = now;
  };
  ret.opened(0);
  ret.layout();
  const T = 1_000_000;
  tick(T);
  assert.equal(state['split@b'].at, T);
  assert.equal(state['split@b'].primaryWindowId, 'tmux:@1');
  // Off screen for five minutes (no ticks). A took @1 meanwhile. B comes back: the
  // first tick after the gap starts the return and writes nothing.
  const back = T + 5 * 60000;
  const n = writes.length;
  tick(back);
  assert.ok(ret.holding);
  tick(back + 5000);
  tick(back + 20000);
  assert.equal(writes.length, n, 'no heartbeat before the check');
  // The probe's Pong: the check runs against the current state.
  assert.equal(ret.pong(back + 800), true);
  const [step] = planViewReturn({ named: true, units: [{ key: 'm', window: shown, session: 'dev', main: true }], others: ['@1'], placements: RET_PLACEMENTS, accessed: RET_ACCESSED });
  assert.equal(step.action, 'move');
  shown = step.id;
  ret.done(back + 21000);
  tick(back + 25000);
  assert.equal(state['split@b'].at, back + 25000);
  assert.equal(state['split@b'].primaryWindowId, 'tmux:@2', 'the beat claims the window it moved to, not the taken one');
});

// ---- scope: one app instance (the primary view is never refused) ------------------

import { pageScope, inScope, HOST_SCOPE } from '../resources/js/view-identity.js';

test('pageScope: a plain browser has none; a host its instance id, else one scope per host', () => {
  assert.equal(pageScope({ hosted: false, instance: 'abc' }), null);
  assert.equal(pageScope({ hosted: true }), HOST_SCOPE);
  assert.equal(pageScope({ hosted: true, instance: 'phone-1' }), 'phone-1');
  assert.equal(pageScope({ hosted: true, instance: 'bad id' }), HOST_SCOPE);
  assert.equal(inScope({ scope: 'phone-1' }, 'phone-1'), true);
  assert.equal(inScope({ scope: 'phone-1' }, null), false);
  assert.equal(inScope({}, HOST_SCOPE), false, 'a section from before scopes counts for nobody');
});

test('otherViewWindows: a desktop browser counts no claims; a phone view counts only its own app\'s', () => {
  const now = 1_000_000;
  const state = {
    split: { primaryWindowId: '@1', at: now },                     // the desktop (no scope)
    'split@b2': { primaryWindowId: '@3', at: now, scope: 'host' },  // the phone's second window
    'split@x9': { primaryWindowId: '@5', at: now, scope: 'tab' },   // another device's app
  };
  const beats = new ViewBeats();
  beats.observe(state, now);
  assert.equal(otherViewWindows(state, { self: SHARED_SECTION, beats, now, scope: null }).size, 0,
    'the desktop is never refused the phone\'s window');
  assert.deepEqual([...otherViewWindows(state, { self: 'split@b2', beats, now, scope: 'host' }).keys()], [],
    'the phone is never refused the desktop\'s window, nor another device\'s');
  const sib = { ...state, split: { primaryWindowId: '@1', at: now, scope: 'host' } };
  beats.observe(sib, now);
  assert.deepEqual([...otherViewWindows(sib, { self: 'split@b2', beats, now, scope: 'host' }).keys()], ['@1'],
    'its own first window (stamped with its scope) does count');
});

// ---- away and swap (features viewAway, viewSwap) ---------------------------------

import {
  sectionAway, planViewSwap, mergeOwnView, incomingSwap, awayTargets, canSwapWith, swapToken,
} from '../resources/js/view-identity.js';

test('sectionAway: away at or after the last heartbeat holds nothing; a later beat claims again', () => {
  assert.equal(sectionAway({ at: 100 }), false);
  assert.equal(sectionAway({ at: 100, away: 0 }), false);
  assert.equal(sectionAway({ at: 100, away: 100 }), true);
  assert.equal(sectionAway({ at: 100, away: 150 }), true);
  assert.equal(sectionAway({ at: 200, away: 150 }), false, 'beat again after its return check');
  assert.equal(sectionAway({ away: 5 }), true, 'never beat: away is enough');
  assert.equal(sectionAway(null), false);
});

test('otherViewWindows / anyLiveView: an away view holds no window, at once (no stale wait)', () => {
  const now = 1_000_000;
  const state = {
    split: { primaryWindowId: '@1', at: now - 1000, scope: 'host' },
    'split@b': { primaryWindowId: '@2', regions: [{ windowId: '@3' }], at: now - 1000, away: now - 500, scope: 'host' },
    'split@c': { primaryWindowId: '@4', at: now - 1000, scope: 'host' },
  };
  const beats = new ViewBeats();
  beats.observe(state, now);
  const scope = 'host';
  const others = otherViewWindows(state, { self: 'split@c', beats, now, scope });
  assert.deepEqual([...others.keys()].sort(), ['@1']);
  assert.equal(anyLiveView(state, { self: 'split', beats, now, scope }), true, 'c is still there');
  const onlyB = { split: state.split, 'split@b': state['split@b'] };
  assert.equal(anyLiveView(onlyB, { self: 'split', beats, now, scope }), false, 'b is away');
});

test('viewBeatStep: away writes nothing and starts nothing; declared away while shown is a return', () => {
  const now = 100_000;
  assert.deepEqual(viewBeatStep({ named: true, away: true, lastBeat: 1, now }), { begin: false, beat: false });
  assert.deepEqual(viewBeatStep({ named: true, markedAway: true, lastBeat: now - 1000, now }), { begin: true, beat: false });
  assert.deepEqual(viewBeatStep({ named: true, markedAway: true, holding: true, lastBeat: now - 1000, now }), { begin: false, beat: false });
  assert.deepEqual(viewBeatStep({ named: false, anyLive: false, markedAway: true, now }), { begin: false, beat: false },
    'a primary page that does not beat has nothing to claim');
});

test('planViewSwap: the other view takes the window this one shows; one patch, a swap mark', () => {
  const state = {
    'split@b': { primaryWindowId: '@5', primarySession: 'dev', regions: [{ windowId: '@6', session: 'ops' }], swaps: 1, at: 1 },
    split: { primaryWindowId: '@1', primarySession: 'dev', regions: [] },
    'split@old': { primaryWindowId: '@7', at: 1 },
  };
  const p = planViewSwap({ state, owner: 'b', take: '@6', give: '@1', giveSession: 'dev', by: null, now: 50, n: 'x1' });
  assert.equal(p.section, 'split@b');
  assert.equal(p.takeSession, 'ops', 'this view lands in the session the other showed it in');
  assert.deepEqual(p.patch.regions, [{ windowId: 'tmux:@1', session: 'dev' }], 'written as an item ref');
  assert.equal(p.patch.primaryWindowId, undefined, 'its main window is left as it was');
  assert.deepEqual(p.patch.swap, { n: 'x1', take: 'tmux:@6', give: 'tmux:@1', by: null, at: 50 });
  const q = planViewSwap({ state, owner: null, take: '@1', give: '@6', giveSession: 'ops', by: 'b', now: 60, n: 'x2' });
  assert.equal(q.section, 'split');
  assert.equal(q.patch.primaryWindowId, 'tmux:@6');
  assert.equal(q.patch.primarySession, 'ops');
  assert.equal(q.takeSession, 'dev');
  assert.equal(planViewSwap({ state, owner: 'old', take: '@7', give: '@1' }), null, 'a view whose pages cannot follow: no trade');
  assert.equal(planViewSwap({ state, owner: 'b', take: '@9', give: '@1' }), null, 'not shown there');
  assert.equal(planViewSwap({ state, owner: 'b', take: '@5', give: '@5' }), null);
  assert.equal(planViewSwap({ state, owner: 'b', take: '@5', give: null }), null, 'nothing to give (a reader pane)');
  assert.equal(canSwapWith(null, {}), true, 'primary pages always follow their shared section');
  assert.equal(canSwapWith('b', { at: 1 }), false);
  assert.notEqual(swapToken(1), swapToken(1));
});

test('planViewSwap applied: no window is claimed twice in the store', () => {
  const state = {
    'split@b': { primaryWindowId: '@5', swaps: 1, at: 1 },
    split: { primaryWindowId: '@1', at: 1 },
  };
  const p = planViewSwap({ state, owner: 'b', take: '@5', give: '@1', by: null, n: 'n' });
  // The requester's own section changes in the same write (SplitManager persists it).
  const next = { ...state, [p.section]: { ...state[p.section], ...p.patch }, split: { ...state.split, primaryWindowId: '@5' } };
  const all = [...windowsOf(next.split), ...windowsOf(next['split@b'])];
  assert.deepEqual(all.sort(), ['@1', '@5']);
  assert.equal(new Set(all).size, all.length);
});

test('mergeOwnView: its own copy wins, except over a swap it has not followed', () => {
  const mine = { primaryWindowId: '@5', at: 9, swap: { n: 'a' } };
  assert.equal(mergeOwnView({}, mine, { primaryWindowId: '@7', swap: { n: 'a' } }), mine);
  const theirs = { primaryWindowId: '@1', swap: { n: 'b' } };
  assert.equal(mergeOwnView({}, mine, theirs), theirs);
  assert.equal(mergeOwnView({}, { primaryWindowId: '@5' }, theirs), theirs);
  assert.deepEqual(mergeOwnView({}, mine, { primaryWindowId: '@7' }), mine);
});

test('incomingSwap: a mark not followed yet, not one this view wrote', () => {
  const sec = { swap: { n: 'q', by: null } };
  assert.equal(incomingSwap(sec, { last: null, self: 'b' }).n, 'q');
  assert.equal(incomingSwap(sec, { last: 'q', self: 'b' }), null);
  assert.equal(incomingSwap({ swap: { n: 'r', by: 'b' } }, { self: 'b' }), null);
  assert.equal(incomingSwap({}, { self: 'b' }), null);
});

test('awayTargets: valid ids and null (the primary view), once each, never this page', () => {
  assert.deepEqual(awayTargets(['b', null, 'b', 'bad id', 'c'], 'c'), ['b', null]);
  assert.deepEqual(awayTargets([null], null), []);
  assert.equal(awayTargets('b'), null);
});

test('SplitPersistence.beat: extra fields go with the heartbeat', () => {
  const sections = { 'split@b': { primaryWindowId: '@1', away: 40 } };
  const store = {
    loadedOnce: true,
    section: (n) => sections[n] || {},
    patchSection: (n, p) => { sections[n] = { ...(sections[n] || {}), ...p }; return true; },
  };
  const sp = new SplitPersistence(store, 'split@b');
  sp.restore();
  sp.beat({ primaryWindowId: '@1' }, 50, { full: true, extra: { swaps: 1, away: 0 } });
  assert.equal(sections['split@b'].swaps, 1);
  assert.equal(sections['split@b'].away, 0);
  assert.equal(sections['split@b'].at, 50);
  assert.equal(sectionAway(sections['split@b']), false);
});

// ---- item refs (item 106) -------------------------------------------------------
test('windowsOf and planViewSwap read stored refs and legacy bare ids alike', () => {
  assert.deepEqual(windowsOf({ primaryWindowId: 'tmux:@1', regions: [{ windowId: '@2' }, { windowId: 'service:g' }] }), ['@1', '@2']);
  const state = { 'split@b': { primaryWindowId: 'tmux:@5', regions: [{ windowId: '@6', session: 'x' }], swaps: 1, at: 1 } };
  const p = planViewSwap({ state, owner: 'b', take: '@5', give: '@1', n: 'n1', now: 1 });
  assert.equal(p.patch.primaryWindowId, 'tmux:@1');
  const q = planViewSwap({ state, owner: 'b', take: '@6', give: '@1', n: 'n2', now: 1 });
  assert.deepEqual(q.patch.regions, [{ windowId: 'tmux:@1', session: null }]);
});
