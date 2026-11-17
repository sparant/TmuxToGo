// Unit tests for the pannable recents strip and the hosted boot visit: which strips
// pan, how many tabs each draws, the edge fade, keeping the active tab on screen, and
// the rule that a page in the native app counts the window it opened on as a visit.
//
// The bug these pin (2026-11-16, the iPhone app's closed screen): the strip showed one
// tab with plenty of windows behind it. Two causes, both covered here: the strip was
// FITTED to ~366px (two ~125px tabs, one with longer names) and queued the rest out
// of reach, and the window shown at connect was never a visit, so the strip started
// empty and the window switched away from never got a tab.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  stripPans, stripCap, stripEdges, revealScroll, MAX_RECENTS, RECENTS_MAX,
  visibleRecents, admitRecent,
} from '../resources/js/recents-strip.js';
import { planRestoreLanding, bootIsVisit } from '../resources/js/restore-view.js';

test('stripPans: the native app and touch-only screens pan; a desktop browser fits', () => {
  assert.equal(stripPans({ hosted: true }), true);
  assert.equal(stripPans({ touchOnly: true }), true);
  assert.equal(stripPans({ hosted: true, touchOnly: true }), true);
  assert.equal(stripPans({}), false);
  assert.equal(stripPans(), false);
});

test('stripCap: a fitted strip is the smaller of cap and fit; a panned one is the cap', () => {
  assert.equal(stripCap({ max: 5, fit: 2 }), 2);
  assert.equal(stripCap({ max: 5, fit: 9 }), 5);
  assert.equal(stripCap({ max: 5, fit: 2, pans: true }), 5);
  assert.equal(stripCap({ max: 8, fit: 1, pans: true }), 8);
  // Floors and junk, like the inputs.
  assert.equal(stripCap({ max: 5, fit: 0 }), 1);
  assert.equal(stripCap({ max: 'junk', fit: NaN }), MAX_RECENTS);
  assert.equal(stripCap({ max: 99, pans: true }), RECENTS_MAX);
});

test('the recentMax cap still bounds a panned strip: six visits, five tabs, one queued', () => {
  let list = [];
  const seq = new Map();
  const cap = stripCap({ max: 5, fit: 2, pans: true });
  for (let i = 1; i <= 6; i++) {
    seq.set(`@${i}`, i);
    list = admitRecent(list, { id: `@${i}`, session: 's' }, { max: cap, recency: (e) => seq.get(e.id) ?? 0 });
  }
  assert.equal(list.length, 6);
  assert.equal(visibleRecents(list, null, cap).length, 5);
  assert.ok(visibleRecents(list, null, cap).some((e) => e.id === '@6'), 'the newest has a tab');
  // The same visits on a fitted 2-tab strip: only two tabs.
  assert.equal(visibleRecents(list, null, stripCap({ max: 5, fit: 2 })).length, 2);
});

test('stripEdges: the fade goes on the side that has more', () => {
  assert.deepEqual(stripEdges({ scrollLeft: 0, scrollWidth: 300, clientWidth: 300 }), { start: false, end: false });
  assert.deepEqual(stripEdges({ scrollLeft: 0, scrollWidth: 600, clientWidth: 300 }), { start: false, end: true });
  assert.deepEqual(stripEdges({ scrollLeft: 150, scrollWidth: 600, clientWidth: 300 }), { start: true, end: true });
  assert.deepEqual(stripEdges({ scrollLeft: 300, scrollWidth: 600, clientWidth: 300 }), { start: true, end: false });
  // A momentum scroll resting a fraction short of the end.
  assert.deepEqual(stripEdges({ scrollLeft: 299.6, scrollWidth: 600, clientWidth: 300 }), { start: true, end: false });
  assert.deepEqual(stripEdges({ scrollLeft: 0, scrollWidth: 300.5, clientWidth: 300 }), { start: false, end: false });
  assert.deepEqual(stripEdges(), { start: false, end: false });
});

test('revealScroll: moves only as far as brings the tab into view', () => {
  // Already in view: unchanged.
  assert.equal(revealScroll({ left: 50, right: 150, scrollLeft: 0, width: 300 }), 0);
  // Past the right edge: scroll so its right edge (plus pad) is the box's.
  assert.equal(revealScroll({ left: 400, right: 500, scrollLeft: 0, width: 300, pad: 10 }), 210);
  // Past the left edge: scroll so its left edge (less pad) is the box's.
  assert.equal(revealScroll({ left: 40, right: 140, scrollLeft: 200, width: 300, pad: 10 }), 30);
  // Wider than the box: its start wins.
  assert.equal(revealScroll({ left: 400, right: 800, scrollLeft: 0, width: 300 }), 400);
  // Never negative; junk leaves the scroll alone.
  assert.equal(revealScroll({ left: 2, right: 50, scrollLeft: 100, width: 300, pad: 18 }), 0);
  assert.equal(revealScroll({ left: NaN, right: 5, scrollLeft: 7, width: 300 }), 7);
  assert.equal(revealScroll({ left: 1, right: 5, scrollLeft: 7, width: 0 }), 7);
});

test('bootIsVisit: only in the native app', () => {
  assert.equal(bootIsVisit({ hosted: true }), true);
  assert.equal(bootIsVisit({ hosted: false }), false);
  assert.equal(bootIsVisit(), false);
});

test('planRestoreLanding with bootVisit: staying put marks nothing (the boot window is a visit)', () => {
  assert.deepEqual(planRestoreLanding({ view: null, bootId: '@1', session: 's', bootVisit: true }), { markSeen: null, nav: null });
  assert.deepEqual(planRestoreLanding({ view: { id: '@1', session: 's' }, bootId: '@1', session: 's', bootVisit: true }), { markSeen: null, nav: null });
  // Without it, as before: the boot window is marked seen.
  assert.deepEqual(planRestoreLanding({ view: null, bootId: '@1', session: 's' }), { markSeen: '@1', nav: null });
  assert.deepEqual(planRestoreLanding({ view: { id: '@1', session: 's' }, bootId: '@1', session: 's' }), { markSeen: '@1', nav: null });
});

test('planRestoreLanding with bootVisit: navigating away still passes the boot window by', () => {
  const p = planRestoreLanding({ view: { id: '@2', session: 's' }, bootId: '@1', session: 's', bootVisit: true });
  assert.equal(p.markSeen, '@1');
  assert.deepEqual(p.nav, { id: '@2', session: 's', hop: false });
});
