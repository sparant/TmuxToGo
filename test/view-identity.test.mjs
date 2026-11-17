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
  STALE_MS, RETAIN_MS, SHARED_SECTION,
} from '../resources/js/view-identity.js';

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
    split: { primaryWindowId: '@1', regions: [{ windowId: '@2' }], at: now },
    'split@b': { primaryWindowId: '@3', regions: [], at: now },
    'split@dead': { primaryWindowId: '@4', at: now - STALE_MS - 1 },
  };
  const beats = new ViewBeats();
  beats.observe(state, now);
  const fromB = otherViewWindows(state, { self: 'split@b', beats, now });
  assert.deepEqual([...fromB], [['@1', null], ['@2', null]], 'B sees the primary view\'s windows');
  const fromA = otherViewWindows(state, { self: SHARED_SECTION, beats, now });
  assert.deepEqual([...fromA], [['@3', 'b']], 'A sees B\'s; the dead view holds nothing');
  assert.deepEqual([...otherViewWindows(state, { self: 'split@b' })].length, 3, 'without beats everything counts');
  assert.ok(!otherViewWindows(state, { self: 'split@b', beats, now: now + STALE_MS }).size, 'all stale later');
});

test('anyLiveView: the primary view\'s pages beat only while a secondary view lives', () => {
  const now = 1_000_000;
  const beats = new ViewBeats();
  const none = { split: { primaryWindowId: '@1' } };
  beats.observe(none, now);
  assert.equal(anyLiveView(none, { beats, now }), false, 'no secondary view: no beat, no extra writes');
  const withB = { ...none, 'split@b': { primaryWindowId: '@3', at: now } };
  beats.observe(withB, now);
  assert.equal(anyLiveView(withB, { beats, now }), true);
  assert.equal(anyLiveView(withB, { self: 'split@b', beats, now }), false, 'a view does not count itself');
  assert.equal(anyLiveView(withB, { beats, now: now + STALE_MS }), false, 'gone');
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
