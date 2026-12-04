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

// ---- item 294: tabs per page and tabs kept -------------------------------------------
import {
  clampPerPage, clampKept, recentsPrefs, PER_PAGE_DEFAULT, PER_PAGE_MAX, KEPT_DEFAULT_PANNING, RECENTS_HISTORY_MAX,
} from '../resources/js/recents-strip.js';

test('a panning strip keeps more tabs than a page holds: per page 3, kept 9', () => {
  assert.deepEqual(recentsPrefs({}, true), { perPage: 3, kept: 9 });
  assert.equal(stripCap({ pans: true, max: 9, perPage: 3 }), 9);
  let list = [];
  const seq = new Map();
  const cap = stripCap({ max: 9, perPage: 3, pans: true });
  for (let i = 1; i <= 12; i++) {
    seq.set(`@${i}`, i);
    list = admitRecent(list, { id: `@${i}`, session: 's' }, { max: cap, recency: (e) => seq.get(e.id) ?? 0 });
  }
  assert.equal(visibleRecents(list, null, cap).length, 9, 'nine tabs to pan through, not three');
  assert.ok(list.length <= RECENTS_HISTORY_MAX && cap < RECENTS_HISTORY_MAX, 'never the whole history');
});

test('clamps: per page 1-8, kept per page-20, never below a page', () => {
  assert.equal(clampPerPage(0), 1);
  assert.equal(clampPerPage(99), PER_PAGE_MAX);
  assert.equal(clampPerPage('junk'), PER_PAGE_DEFAULT);
  assert.equal(clampPerPage(null), PER_PAGE_DEFAULT);
  assert.equal(clampKept(2, 5), 5, 'kept is at least a page');
  assert.equal(clampKept(99, 3), 20);
  assert.equal(clampKept(undefined, 3), KEPT_DEFAULT_PANNING);
  assert.equal(clampKept(undefined, 8), KEPT_DEFAULT_PANNING);
  assert.equal(clampKept('', 3), KEPT_DEFAULT_PANNING);
  assert.deepEqual(recentsPrefs({ recentPerPage: 8, recentMax: 4 }, true), { perPage: 8, kept: 8 });
  assert.deepEqual(recentsPrefs({ recentPerPage: 99, recentMax: 99 }, true), { perPage: 8, kept: 20 });
});

test('a fitted (desktop) strip has the single kept count and ignores per page', () => {
  assert.deepEqual(recentsPrefs({}, false), { perPage: 0, kept: MAX_RECENTS });
  assert.deepEqual(recentsPrefs({ recentMax: 7, recentPerPage: 2 }, false), { perPage: 0, kept: 7 });
  assert.equal(stripCap({ max: 7, fit: 20, perPage: 2 }), 7);
  assert.equal(stripCap({ max: 7, fit: 4, perPage: 2 }), 4);
});

test('migration: a stored recentMax is the phone\'s tabs kept; per page defaults to 3 (or the count when fewer)', () => {
  assert.deepEqual(recentsPrefs({ recentMax: 12 }, true), { perPage: 3, kept: 12 });
  assert.deepEqual(recentsPrefs({ recentMax: 5 }, true), { perPage: 3, kept: 5 });
  assert.deepEqual(recentsPrefs({ recentMax: 2 }, true), { perPage: 2, kept: 2 }, 'an old 2 still draws two tabs');
  assert.deepEqual(recentsPrefs({ recentMax: '6' }, true), { perPage: 3, kept: 6 });
});
