// The order the host's arrows and the vertical two-finger swipe step in (worklist item 191):
// resources/js/swipe-order.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SWIPE_ORDERS, normalizeSwipeOrder, swipeStops, stripStops, runFor } from '../resources/js/swipe-order.js';
import { sectionEntries } from '../resources/js/expose-sections.js';
import { queueEntries } from '../resources/js/work-queue.js';

const ids = (stops) => stops.map((s) => s.id);
// tmux order in session dev: @1 editor, @2 build, @3 server, @4 tests.
const windows = [{ id: '@1', name: 'editor', index: 0 }, { id: '@2', name: 'build', index: 1 }, { id: '@3', name: 'server', index: 2 }, { id: '@4', name: 'tests', index: 3 }];

test('the orders, and anything else is none', () => {
  assert.deepEqual([...SWIPE_ORDERS], ['windows', 'expose', 'pinned', 'lastUsed', 'workQueue']);
  for (const o of SWIPE_ORDERS) assert.equal(normalizeSwipeOrder(o), o);
  assert.equal(normalizeSwipeOrder('captures'), null);
  assert.equal(normalizeSwipeOrder(undefined), null);
});

test('windows: tmux\'s order in the focused view\'s session', () => {
  const s = swipeStops('windows', { session: 'dev', windows });
  assert.deepEqual(ids(s), ['@1', '@2', '@3', '@4']);
  assert.deepEqual(s[1], { id: '@2', session: 'dev', name: 'build' });
});

test('lastUsed: recency, the current window first, captures left out', () => {
  const lastUsed = [{ id: '@3', session: 'dev', name: 'server' }, { id: 'cap:1', session: '', kind: 'capture', name: 'Capture of dev:0' },
    { id: '@1', session: 'dev', name: 'editor' }, { id: '@4', session: 'dev' }, { id: '@2', session: 'dev' }];
  assert.deepEqual(ids(swipeStops('lastUsed', { session: 'dev', windows, lastUsed }, '@3')), ['@3', '@1', '@4', '@2']);
});

test('pinned: the pinned order; bare ids take the focused session', () => {
  const s = swipeStops('pinned', { session: 'dev', windows, pinned: ['@4', { id: '@2', session: 'dev', name: 'build' }] }, '@1');
  assert.deepEqual(ids(s), ['@4', '@2']);
  assert.equal(s[0].session, 'dev');
});

test('pinned with nothing pinned (or only the window on screen) steps in tmux\'s order', () => {
  assert.deepEqual(ids(swipeStops('pinned', { session: 'dev', windows, pinned: [] }, '@1')), ['@1', '@2', '@3', '@4']);
  assert.deepEqual(ids(swipeStops('pinned', { session: 'dev', windows, pinned: ['@1'] }, '@1')), ['@1', '@2', '@3', '@4']);
});

test('expose: Exposé\'s sections by session, a capture after its window left out, a linked window once', () => {
  // The cache's session sort: dev's windows, then ops's; @2 is linked into ops too.
  const cache = [
    { windowId: '@1', sessionName: 'dev', name: 'editor', index: 0 }, { windowId: '@2', sessionName: 'dev', name: 'build', index: 1 },
    { windowId: '@9', sessionName: 'ops', name: 'logs', index: 0 }, { windowId: '@2', sessionName: 'ops', name: 'build', index: 1 },
  ];
  const items = [{ item: { id: 'cap:1', windowId: '@1' }, windowId: 'cap:1', sessionName: '', recency: 5 }];
  const entries = sectionEntries(cache, items, cache);
  const s = swipeStops('expose', { session: 'dev', windows, expose: entries }, '@1');
  assert.deepEqual(ids(s), ['@1', '@2', '@9']);
  assert.equal(s[2].session, 'ops', 'a window of another session keeps its session (the pane hops there)');
});

test('workQueue: its groups in order', () => {
  const cache = [
    { windowId: '@1', sessionName: 'dev', name: 'editor', index: 0 }, { windowId: '@2', sessionName: 'dev', name: 'build', index: 1 },
    { windowId: '@3', sessionName: 'dev', name: 'server', index: 2 },
  ];
  // @3 needs you (amber), @1 is busy (green), @2 has no status: Needs you, Busy, No status.
  const working = new Map([['@3', '2'], ['@1', '1']]);
  const entries = queueEntries(cache, working, {});
  const s = swipeStops('workQueue', { session: 'dev', windows, workQueue: entries }, '@2');
  assert.deepEqual(ids(s), ['@3', '@1', '@2']);
});

test('an unknown order is tmux\'s', () => {
  assert.deepEqual(ids(swipeStops('captures', { session: 'dev', windows })), ['@1', '@2', '@3', '@4']);
});

test('the strip: the current window\'s place, or first when the order does not list it', () => {
  const stops = swipeStops('pinned', { session: 'dev', windows, pinned: ['@4', '@2'] }, '@1');
  assert.deepEqual(stripStops(stops, { id: '@2', session: 'dev' }).start, 1);
  const r = stripStops(stops, { id: '@1', session: 'dev', name: 'editor' });
  assert.deepEqual([ids(r.list), r.start], [['@1', '@4', '@2'], 0], 'the first step forward goes to the first pinned window');
  assert.equal(stripStops(stops, null).start, -1);
});

test('a run keeps its list and origin while its order holds, and starts afresh for another order', () => {
  let made = 0;
  const fresh = () => { made += 1; return [{ id: `@${made}` }]; };
  const r1 = runFor(null, 'lastUsed', { id: '@1', session: 'dev' }, fresh);
  const r2 = runFor(r1, 'lastUsed', { id: '@3', session: 'dev' }, fresh);
  assert.equal(r2, r1, 'the same run: the list is not re-ranked by the windows stepped to');
  assert.deepEqual(r2.origin, { id: '@1', session: 'dev' }, 'Go back returns to where the run began');
  const r3 = runFor(r2, 'expose', { id: '@3', session: 'dev' }, fresh);
  assert.deepEqual([r3.order, r3.origin.id, made], ['expose', '@3', 2]);
});

test('a tmux item ref is a stop (bare); another kind is none (item 106)', () => {
  const stops = swipeStops('pinned', { pinned: ['tmux:@3', 'service:g', { id: 'tmux:@4', session: 's' }] });
  assert.deepEqual(stops.map((s) => s.id).filter((id) => id === '@3' || id === '@4' || id.includes(':')), ['@3', '@4']);
});
