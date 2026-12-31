// The "Last used" panel's model (resources/js/last-used.js): the switcher's windows,
// pages of six, tile boxes, the live range, the reorder hold and the slide rule.
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PAGE_SIZE, HOLD_MS, lastUsedWindows, lastUsedStops, isCaptureStop, captureStamp, captureTileName, captureTileRows,
  mayReorder,
} from '../resources/js/last-used.js';
import {
  pageCount, clampPage, liveRange, tileBox, pageAt, slideIntent, FLICK_PX, dotsPanGain, dotsPanScroll, DOTS_TRAVEL,
} from '../resources/js/tile-grid.js';
import { buildMruOrder, mergeViewItems } from '../resources/js/mru-order.js';
import { captureItem, markItem } from '../resources/js/view-item.js';
import { tileGrid } from '../resources/js/panel-region.js';

const W = (n) => Array.from({ length: n }, (_, i) => ({ id: `@${i + 1}`, session: 'main', index: i }));

test('the walk\'s windows, in walk order, readers and marks left out', () => {
  const order = [
    { id: '@3', session: 'main' }, { id: 'cap:1', name: 'reader' }, { id: '@1', session: 'main' },
    { id: 'mark:9', kind: 'mark' }, { id: '@2', session: 'b' }, { id: '@1', session: 'b' },
  ];
  assert.deepEqual(lastUsedWindows(order), [
    { id: '@3', session: 'main' }, { id: '@1', session: 'main' }, { id: '@2', session: 'b' },
  ]);
  assert.deepEqual(lastUsedWindows(null), []);
});

test('the same order the switcher walks: most recent first, the current window pinned first', () => {
  const accessed = new Map([['@1', 1], ['@2', 2], ['@3', 3], ['@4', 4], ['@5', 5], ['@6', 6], ['@7', 7], ['@8', 8], ['@9', 9]]);
  // The user visited @1..@9 in order, then went back to @4: @4 newest.
  accessed.set('@4', 10);
  const walk = buildMruOrder({ placements: W(10), accessed, currentId: '@4', currentSession: 'main' });
  const order = mergeViewItems(walk, [], () => 0, null);
  assert.deepEqual(lastUsedWindows(order).map((e) => e.id),
    ['@4', '@9', '@8', '@7', '@6', '@5', '@3', '@2', '@1', '@10'],
    'current first, then by recency, the never-visited @10 last');
});

// ---- captures in the list (item 181) ----------------------------------------------

test('the panel\'s stops: windows and captures in walk order, marks and buffers left out', () => {
  const order = [
    { id: '@3', session: 'main' }, captureItem(1, { windowId: '@1', title: 'main — window 0: bash' }),
    { id: '@1', session: 'main' }, markItem('m9', { windowId: '@1' }), { id: 'clip:4', kind: 'clip' },
    { id: 'cap:2' }, { id: '@2', session: 'b' }, { id: '@1', session: 'b' }, { id: 'cap:1', kind: 'capture' },
  ];
  assert.deepEqual(lastUsedStops(order), [
    { id: '@3', session: 'main' },
    { id: 'cap:1', session: '', kind: 'capture' },
    { id: '@1', session: 'main' },
    { id: 'cap:2', session: '', kind: 'capture' },
    { id: '@2', session: 'b' },
  ]);
  assert.deepEqual(lastUsedStops(null), []);
  // A capture-kinded entry whose id is not a capture's is no stop.
  assert.deepEqual(lastUsedStops([{ id: '@9', kind: 'capture' }]), []);
  // lastUsedWindows itself is unchanged: windows only.
  assert.deepEqual(lastUsedWindows(order).map((e) => e.id), ['@3', '@1', '@2']);
  assert.ok(isCaptureStop({ id: 'cap:3' }));
  assert.ok(!isCaptureStop({ id: '@3' }));
});

test('a capture opened or focused takes its place in recency order, like a window switch', () => {
  // Visits on the one recency scale (CaptureCache.recencyOf): @1, @2, the capture of @1, @3.
  const seq = new Map([['@1', 1], ['@2', 2], ['cap:7', 3], ['@3', 4]]);
  const recency = (id) => seq.get(id) || 0;
  const caps = [captureItem(7, { windowId: '@1' }), captureItem(8, { windowId: '@2' })];   // cap:8 never visited
  const walk = buildMruOrder({ placements: W(4), accessed: seq, currentId: '@3', currentSession: 'main' });
  const stops = lastUsedStops(mergeViewItems(walk, caps, recency, null)).map((e) => e.id);
  assert.deepEqual(stops, ['@3', 'cap:7', '@2', '@1', '@4'], 'the visited capture between @3 and @2; the unvisited one absent');

  // The capture focused (the focused view shows it): it is the current, first tile.
  seq.set('cap:7', 5);
  const walk2 = buildMruOrder({ placements: W(4), accessed: seq, currentId: '', currentSession: 'main' });
  const stops2 = lastUsedStops(mergeViewItems(walk2, caps, recency, caps[0])).map((e) => e.id);
  assert.deepEqual(stops2, ['cap:7', '@3', '@2', '@1', '@4']);

  // Deleted: the walk lists only the captures the page holds, so it drops out.
  const stops3 = lastUsedStops(mergeViewItems(walk, [caps[1]], recency, null)).map((e) => e.id);
  assert.deepEqual(stops3, ['@3', '@2', '@1', '@4']);
});

test('the quick flip\'s picker order holds captures: landed on one, it reads first', () => {
  const stops = [{ id: '@3', session: 'main' }, { id: 'cap:7', session: '', kind: 'capture' }, { id: '@2', session: 'main' }];
  assert.deepEqual(stepOrder(stops, 'cap:7').map((e) => e.id), ['cap:7', '@3', '@2']);
});

test('a capture tile\'s name: "Capture of <session>:<index> <name> · <time>"', () => {
  const now = new Date(2026, 10, 26, 15, 0, 0).getTime();
  const at = new Date(2026, 10, 26, 14, 3, 22).getTime();
  const stamp = captureStamp(at, now);
  assert.match(stamp, /14.03.22|2.03.22/);
  assert.ok(!/Nov/.test(stamp), 'today: the time alone');
  assert.equal(captureTileName({ session: 'main', index: 2, name: 'build', at, now }), `Capture of main:2 build · ${stamp}`);
  // The window gone: the reader's title.
  assert.equal(captureTileName({ title: 'main — window 2: build', at, now }), `Capture of main — window 2: build · ${stamp}`);
  // Not read yet: no time.
  assert.equal(captureTileName({ session: 'w', index: 0, name: '', at: 0, now }), 'Capture of w:0');
  // Another day: the date before the time.
  const older = new Date(2026, 10, 20, 9, 0, 0).getTime();
  assert.ok(captureStamp(older, now).length > stamp.length);
  assert.equal(captureStamp(0, now), '');
});

test('a capture tile never shows a blank view of a capture with ink', () => {
  // 3 lines of output, then 47 blank screen rows; a 10-row reader at the bottom.
  const buf = ['$ make', 'ok', '$', ...Array(47).fill('')];
  const at = (i) => buf[i];
  assert.deepEqual(captureTileRows(at, 50, 40, 10), [0, 3], 'the rows ending at the last line with ink');
  assert.deepEqual(captureTileRows(at, 50, 0, 10), [0, 10], 'a view with ink is kept');
  const tall = Array.from({ length: 30 }, (_, i) => `l${i}`).concat(Array(20).fill(''));
  assert.deepEqual(captureTileRows((i) => tall[i], 50, 40, 10), [20, 30]);
  assert.deepEqual(captureTileRows(() => '', 50, 40, 10), [40, 50], 'all blank: the view as it is');
  assert.deepEqual(captureTileRows(at, 0, 0, 10), [0, 0]);
});

test('pages of six', () => {
  assert.equal(PAGE_SIZE, 6);
  assert.equal(pageCount(0), 1);
  assert.equal(pageCount(6), 1);
  assert.equal(pageCount(7), 2);
  assert.equal(pageCount(13), 3);
  assert.equal(clampPage(5, 8), 1);
  assert.equal(clampPage(-1, 8), 0);
  assert.equal(clampPage('x', 8), 0);
});

test('live tiles: the page and its neighbours only', () => {
  assert.deepEqual(liveRange(0, 30), [0, 12]);
  assert.deepEqual(liveRange(2, 30), [6, 24]);
  assert.deepEqual(liveRange(4, 30), [18, 30]);
  assert.deepEqual(liveRange(9, 8), [0, 8], 'a page past the end is clamped');
  assert.deepEqual(liveRange(0, 0), [0, 0]);
});

test('tile boxes: row-major on each page, pages side by side', () => {
  const g = { cols: 3, rows: 2, tileW: 100, tileH: 60, pageW: 340, gap: 8, pad: 8 };
  assert.deepEqual(tileBox(0, g), { page: 0, row: 0, col: 0, x: 8, y: 8, width: 100, height: 60 });
  assert.deepEqual(tileBox(2, g), { page: 0, row: 0, col: 2, x: 224, y: 8, width: 100, height: 60 });
  assert.deepEqual(tileBox(3, g), { page: 0, row: 1, col: 0, x: 8, y: 76, width: 100, height: 60 });
  assert.deepEqual(tileBox(6, g), { page: 1, row: 0, col: 0, x: 348, y: 8, width: 100, height: 60 });
  const tall = { cols: 2, rows: 3, tileW: 100, tileH: 60, pageW: 220 };
  assert.equal(tileBox(5, tall).row, 2);
  assert.equal(tileBox(5, tall).col, 1);
});

test('tileGrid picks a page shape for each region shape', () => {
  // Wide bottom half (book pose) and tall side half (laptop pose), six tiles.
  const wide = tileGrid(PAGE_SIZE, 1100 - 16, 470 - 28 - 16);
  const tall = tileGrid(PAGE_SIZE, 540 - 16, 1000 - 28 - 16);
  assert.equal(wide.cols * wide.rows >= 6, true);
  assert.equal(wide.cols > wide.rows, true, `wide: ${wide.cols}x${wide.rows}`);
  assert.equal(tall.rows > tall.cols, true, `tall: ${tall.cols}x${tall.rows}`);
});

test('the page a scroll position shows', () => {
  assert.equal(pageAt(0, 300, 20), 0);
  assert.equal(pageAt(160, 300, 20), 1);
  assert.equal(pageAt(9999, 300, 20), 3);
  assert.equal(pageAt(100, 0, 20), 0);
});

test('reorder: only a changed order, never under a finger or within the hold', () => {
  const a = [{ id: '@1' }, { id: '@2' }];
  const b = [{ id: '@2' }, { id: '@1' }];
  assert.equal(mayReorder({ shown: a, fresh: a, now: 0 }), false);
  assert.equal(mayReorder({ shown: [], fresh: a, pressed: true, now: 0 }), true, 'an empty panel fills at once');
  assert.equal(mayReorder({ shown: a, fresh: b, now: 10 }), true);
  assert.equal(mayReorder({ shown: a, fresh: b, pressed: true, now: 10 }), false);
  assert.equal(mayReorder({ shown: a, fresh: b, heldUntil: 10 + HOLD_MS, now: 10 }), false);
  assert.equal(mayReorder({ shown: a, fresh: b, heldUntil: 10, now: 10 }), true);
});

test('slides on a tile: tap, flick turns the page, slow slide is the scrub\'s', () => {
  assert.equal(slideIntent({ dx: 3, dy: 4, ms: 80 }), 'tap');
  assert.equal(slideIntent({ dx: -FLICK_PX - 10, dy: 5, ms: 150 }), 'page-next');
  assert.equal(slideIntent({ dx: 80, dy: 10, ms: 200 }), 'page-prev');
  assert.equal(slideIntent({ dx: -80, dy: 10, ms: 900 }), 'slide', 'slow: not a page turn');
  assert.equal(slideIntent({ dx: -60, dy: 50, ms: 100 }), 'slide', 'not horizontal enough');
});

test('dots drag: the pages follow the finger, faster with many pages, so one drag reaches them all; release snaps', () => {
  // 21 windows = 4 pages of 720 px, a 720 px strip: 3 pages over 0.75 of the strip.
  const g = dotsPanGain({ pageW: 720, n: 21, stripW: 720 });
  assert.equal(DOTS_TRAVEL, 0.75);
  assert.equal(g, (3 * 720) / (0.75 * 720));
  assert.equal(dotsPanScroll({ startScroll: 0, dx: -0.75 * 720, pageW: 720, n: 21, stripW: 720 }), 3 * 720, 'from the first page to the last');
  // The finger going left brings later pages in; right goes back; clamped at the ends.
  assert.ok(dotsPanScroll({ startScroll: 720, dx: -50, pageW: 720, n: 21, stripW: 720 }) > 720);
  assert.ok(dotsPanScroll({ startScroll: 720, dx: 50, pageW: 720, n: 21, stripW: 720 }) < 720);
  assert.equal(dotsPanScroll({ startScroll: 720, dx: 5000, pageW: 720, n: 21, stripW: 720 }), 0);
  assert.equal(dotsPanScroll({ startScroll: 720, dx: -5000, pageW: 720, n: 21, stripW: 720 }), 2160);
  // Two pages: never slower than 1:1.
  assert.equal(dotsPanGain({ pageW: 382, n: 9, stripW: 382 }), Math.max(1, 382 / (0.75 * 382)));
  assert.equal(dotsPanGain({ pageW: 1000, n: 9, stripW: 3000 }), 1, 'a wide strip: the pages follow the finger 1:1');
  // One page, or no width: nothing to pan.
  assert.equal(dotsPanScroll({ startScroll: 0, dx: -300, pageW: 720, n: 4, stripW: 720 }), 0);
  assert.equal(dotsPanGain({ pageW: 720, n: 21, stripW: 0 }), 1);
  // Each page in turn as the drag goes, and the snap on release is the nearest page.
  const seen = [];
  for (let dx = 0; dx >= -540; dx -= 30) {
    const p = pageAt(dotsPanScroll({ startScroll: 0, dx, pageW: 720, n: 21, stripW: 720 }), 720, 21);
    if (seen.at(-1) !== p) seen.push(p);
  }
  assert.deepEqual(seen, [0, 1, 2, 3]);
  assert.equal(pageAt(dotsPanScroll({ startScroll: 0, dx: -100, pageW: 720, n: 21, stripW: 720 }), 720, 21), 1, '400 px in: snaps forward');
  assert.equal(pageAt(dotsPanScroll({ startScroll: 0, dx: -80, pageW: 720, n: 21, stripW: 720 }), 720, 21), 0, '320 px in: snaps back');
});

// ---- the host's quick flip (lastUsedStep) ---------------------------------------

import { stepIndex, stepOrder, HOST_STEP_IDLE_MS } from '../resources/js/last-used.js';

test('stepIndex: back n goes to index n, next one further, both wrapping', () => {
  assert.equal(stepIndex(1, -1, 5), 1, 'the flip');
  assert.equal(stepIndex(2, -1, 5), 2, 'a second tap: the third most recent');
  assert.equal(stepIndex('next', 2, 5), 3);
  assert.equal(stepIndex('next', 3, 5), 4);
  assert.equal(stepIndex('next', 4, 5), 0, 'wraps to where the flip landed');
  assert.equal(stepIndex('next', 0, 5), 1);
  assert.equal(stepIndex('next', -1, 5), 2, 'a next with no highlight starts as a second tap');
  assert.equal(stepIndex(2, -1, 2), 0, 'two windows: the third wraps to the first');
  assert.equal(stepIndex(7, -1, 5), 2);
});

test('stepIndex: nothing to highlight or no step is -1', () => {
  assert.equal(stepIndex(2, -1, 0), -1);
  assert.equal(stepIndex('next', 1, 0), -1);
  for (const bad of [0, -1, 1.5, '2', null, undefined, 'back']) assert.equal(stepIndex(bad, -1, 5), -1, String(bad));
});

test('stepOrder: the flip\'s snapshot read from where it landed', () => {
  const w = (id) => ({ id, session: 's' });
  const snap = [w('@1'), w('@2'), w('@3'), w('@4')];
  assert.deepEqual(stepOrder(snap, '@2').map((e) => e.id), ['@2', '@1', '@3', '@4'], 'third most recent stays index 2');
  assert.deepEqual(stepOrder(snap, '').map((e) => e.id), ['@1', '@2', '@3', '@4'], 'no landing: as given');
  assert.deepEqual(stepOrder(snap, '@1').map((e) => e.id), ['@1', '@2', '@3', '@4']);
  assert.deepEqual(stepOrder(snap, '@9').map((e) => e.id), ['@1', '@2', '@3', '@4'], 'a landing not in it: as given');
  assert.deepEqual(stepOrder(snap, '@4').map((e) => e.id), ['@4', '@1', '@2', '@3']);
  assert.deepEqual(stepOrder([null, w('@1'), { id: '' }], ''), [w('@1')]);
  assert.deepEqual(stepOrder(null, '@1'), []);
});

test('the page\'s own idle commit is well above any multi-tap window', () => {
  assert.ok(HOST_STEP_IDLE_MS >= 3000);
});

// ---- generations (hostStepGate) -----------------------------------------------------

import { hostStepGate, HOST_TRANSIT_MS, HOST_AIM_MS } from '../resources/js/last-used.js';

test('hostStepGate: a step without a seq always goes (a host from before generations)', () => {
  for (const kind of ['flip', 'step', 'commit', 'cancel']) {
    assert.deepEqual(hostStepGate({ kind, newest: 9, ended: 9, open: true, openSeq: 3 }), { action: 'go' });
    assert.deepEqual(hostStepGate({ seq: '4', kind, newest: 9 }), { action: 'go' });
  }
});

test('hostStepGate: a new sequence goes, becomes the newest, and commits an older one left open', () => {
  assert.deepEqual(hostStepGate({ seq: 1, kind: 'flip' }), { action: 'go', commitOpen: false, newest: 1 });
  assert.deepEqual(hostStepGate({ seq: 5, kind: 'flip', newest: 4, ended: 3, open: true, openSeq: 4 }), { action: 'go', commitOpen: true, newest: 5 });
  assert.deepEqual(hostStepGate({ seq: 5, kind: 'step', newest: 4, ended: 4 }), { action: 'go', commitOpen: false, newest: 5 }, 'a step first: the picker from here');
  assert.deepEqual(hostStepGate({ seq: 5, kind: 'flip', newest: 0, open: true, openSeq: null }).commitOpen, true, 'a legacy sequence left open is committed');
});

test('hostStepGate: the open sequence steps, commits and cancels; a second flip of it is a repeat', () => {
  const open = { newest: 7, ended: 6, open: true, openSeq: 7 };
  assert.deepEqual(hostStepGate({ seq: 7, kind: 'step', ...open }), { action: 'go', commitOpen: false });
  assert.deepEqual(hostStepGate({ seq: 7, kind: 'commit', ...open }), { action: 'go' });
  assert.deepEqual(hostStepGate({ seq: 7, kind: 'cancel', ...open }), { action: 'go' });
  assert.deepEqual(hostStepGate({ seq: 7, kind: 'flip', ...open }), { action: 'repeat' });
});

test('hostStepGate: late steps of an older or ended sequence never act', () => {
  // A newer sequence (8) has its picker up; everything of 7 arrives late.
  const newer = { newest: 8, ended: 7, open: true, openSeq: 8 };
  for (const kind of ['flip', 'step', 'commit', 'cancel']) {
    assert.deepEqual(hostStepGate({ seq: 7, kind, ...newer }), { action: 'refuse' }, kind);
    assert.deepEqual(hostStepGate({ seq: 3, kind, ...newer }), { action: 'refuse' }, kind);
  }
  // Sequence 8 ended (its pause, a tile tap, Escape, the page's idle commit): its late
  // steps do not open a new picker.
  const done = { newest: 8, ended: 8, open: false, openSeq: null };
  for (const kind of ['flip', 'step', 'commit', 'cancel']) assert.deepEqual(hostStepGate({ seq: 8, kind, ...done }), { action: 'refuse' }, kind);
  // A commit or cancel of a sequence that never opened.
  assert.deepEqual(hostStepGate({ seq: 9, kind: 'commit', ...done }), { action: 'refuse' });
  assert.deepEqual(hostStepGate({ seq: 9, kind: 'cancel', newest: 8, ended: 7, open: true, openSeq: 8 }), { action: 'refuse' });
});

test('the transit hold outlasts a slow phone switch; the aim outlasts a flip\'s landing', () => {
  assert.ok(HOST_TRANSIT_MS >= 5000);
  assert.ok(HOST_AIM_MS >= 3000);
});

test('a service is a Last used stop (item 106), drawn from its own copy', async () => {
  const { isServiceStop, isItemStop } = await import('../resources/js/last-used.js');
  const stops = lastUsedStops([{ id: '@1', session: 's' }, { id: 'svcinst:nb', kind: 'svcinst', session: '' }, { id: 'svcinst:nb', kind: 'svcinst' }]);
  assert.deepEqual(stops.map((e) => e.id), ['@1', 'svcinst:nb']);
  assert.equal(stops[1].kind, 'svcinst');
  assert.ok(isServiceStop({ id: 'svcinst:nb' }) && isItemStop({ id: 'svcinst:nb' }) && isItemStop({ id: 'cap:1' }));
  assert.ok(!isItemStop({ id: '@1' }));
});

// ---- the second tap's picker, reverted (feature lastUsedRevert) ---------------------
//
// The host sends only the flip on the first tap and keeps its sequence open for its
// quick-succession window; a second tap in it is { revert: true, seq }. The model below is
// SplitManager.hostLastUsedStep's bookkeeping reduced to its decisions (hostStepGate, the
// picker's order, hostEndPlan, hostIdleCommits), with one recorder: the only thing that
// records a visit, as the page's visit recorder is. A sequence only defers the moment.

import { hostEndPlan, hostIdleCommits, REVERT_HIGHLIGHT } from '../resources/js/last-used.js';

function hostModel(start) {
  let visits = [...start];          // newest first; visits[0] is on screen at the start
  let shown = visits[0];
  let newest = 0, ended = 0, open = null;
  const record = (id) => { visits = [id, ...visits.filter((v) => v !== id)]; };
  const end = (mode, picked = false) => {
    const c = open;
    if (!c) return false;
    open = null;
    ended = Math.max(ended, c.seq);
    if (c.picker) {
      const t = mode === 'commit' ? c.list[c.pick] : '';
      const plan = hostEndPlan({ mode, picker: true, revert: c.revert, picked, pickId: t, here: c.landed || shown });
      if (plan.nothing) return true;
      if (plan.select) { shown = plan.select; record(plan.select); return true; }
    }
    if (c.landed) record(c.landed);
    return true;
  };
  const m = {
    get visits() { return [...visits]; },
    get shown() { return shown; },
    get picker() { return open?.picker ? { list: [...open.list], highlighted: open.list[open.pick], revert: !!open.revert } : null; },
    step(args) {
      const kind = args.commit ? 'commit' : args.cancel ? 'cancel' : args.revert ? 'revert' : args.back === 1 ? 'flip' : '';
      const g = hostStepGate({ seq: args.seq, kind, newest, ended, open: !!open, openSeq: open?.seq ?? null, picker: !!open?.picker });
      if (g.action === 'refuse') return false;
      if (g.newest !== undefined) newest = g.newest;
      if (g.commitOpen) end('commit');
      if (g.action === 'repeat') return true;
      if (kind === 'commit' || kind === 'cancel') return end(kind);
      if (kind === 'flip') {
        const order = [shown, ...visits.filter((v) => v !== shown)];
        open = { seq: args.seq, order, origin: shown, landed: order[1], picker: false };
        shown = order[1];   // on screen at once; no visit yet
        return true;
      }
      // revert: back to the origin, the picker in the order from before the flip
      shown = open.origin;
      open.landed = '';
      open.list = [...open.order];
      open.pick = REVERT_HIGHLIGHT % open.list.length;
      open.picker = open.revert = true;
      return true;
    },
    tile(id) { if (!open?.picker) return false; open.pick = open.list.indexOf(id); return end('commit', true); },
    closed() { return open?.picker ? end('cancel') : false; },   // Escape, the scrim, the view closing it
    idle() { return open && hostIdleCommits(open) ? end('commit') : false; },
  };
  return m;
}

test('reverted picker: the view goes back to the origin, the order as before the flip, the flip\'s window highlighted', () => {
  const m = hostModel(['tests', 'server', 'build', 'editor']);
  assert.equal(m.step({ back: 1, seq: 1 }), true);
  assert.equal(m.shown, 'server', 'the flip shows at once');
  assert.deepEqual(m.visits, ['tests', 'server', 'build', 'editor'], 'no visit while the sequence is open');
  assert.equal(m.step({ revert: true, seq: 1 }), true);
  assert.equal(m.shown, 'tests', 'back on the origin');
  assert.deepEqual(m.picker, { list: ['tests', 'server', 'build', 'editor'], highlighted: 'server', revert: true });
  assert.equal(REVERT_HIGHLIGHT, 1);
});

test('reverted picker: a cancel records nothing and leaves the order unchanged (every way it closes)', () => {
  const ways = {
    'the host\'s cancel': (m) => m.step({ cancel: true, seq: 1 }),
    'Escape / the scrim / the view closing it': (m) => m.closed(),
    'a commit that is no pick': (m) => m.step({ commit: true, seq: 1 }),
  };
  for (const [why, close] of Object.entries(ways)) {
    const m = hostModel(['tests', 'server', 'build', 'editor']);
    m.step({ back: 1, seq: 1 });
    m.step({ revert: true, seq: 1 });
    assert.equal(close(m), true, why);
    assert.equal(m.picker, null, why);
    assert.equal(m.shown, 'tests', `${why}: the view stays on the origin`);
    assert.deepEqual(m.visits, ['tests', 'server', 'build', 'editor'], `${why}: nothing recorded`);
  }
  // A newer sequence ends it the same way: nothing recorded, and its flip starts from the origin.
  const m = hostModel(['tests', 'server', 'build', 'editor']);
  m.step({ back: 1, seq: 1 });
  m.step({ revert: true, seq: 1 });
  assert.equal(m.step({ back: 1, seq: 2 }), true);
  assert.deepEqual(m.visits, ['tests', 'server', 'build', 'editor'], 'a newer sequence: nothing recorded');
  assert.equal(m.shown, 'server', 'its flip goes from the origin to the previous window');
});

test('reverted picker: only the pick is recorded, never the pass-through', () => {
  const m = hostModel(['tests', 'server', 'build', 'editor']);
  m.step({ back: 1, seq: 1 });
  m.step({ revert: true, seq: 1 });
  assert.equal(m.tile('build'), true);
  assert.equal(m.shown, 'build');
  assert.deepEqual(m.visits, ['build', 'tests', 'server', 'editor'], 'the pick first; server (passed through) not moved');
  // And the next single tap, committed by the host's window, comes back to tests.
  m.step({ back: 1, seq: 2 });
  m.step({ commit: true, seq: 2 });
  assert.equal(m.shown, 'tests');
  assert.deepEqual(m.visits.slice(0, 2), ['tests', 'build']);
});

test('reverted picker: the page\'s idle commit never picks from it; a plain open flip it does commit', () => {
  const m = hostModel(['tests', 'server', 'build']);
  m.step({ back: 1, seq: 1 });
  m.step({ revert: true, seq: 1 });
  assert.equal(m.idle(), false, 'the person is looking at it: no idle end');
  assert.ok(m.picker, 'still up');
  assert.deepEqual(m.visits, ['tests', 'server', 'build']);
  assert.equal(hostIdleCommits({ picker: true }), false);
  assert.equal(hostIdleCommits({ picker: false }), true);
  const f = hostModel(['tests', 'server']);
  f.step({ back: 1, seq: 1 });
  assert.equal(f.idle(), true, 'a host gone mid-flip: the flip is recorded');
  assert.deepEqual(f.visits, ['server', 'tests']);
});

test('reverted picker: a stale or foreign seq is refused and changes nothing', () => {
  const m = hostModel(['tests', 'server', 'build']);
  m.step({ back: 1, seq: 4 });
  assert.equal(m.step({ revert: true, seq: 3 }), false, 'an older sequence');
  assert.equal(m.step({ revert: true, seq: 5 }), false, 'a sequence whose flip is not open');
  assert.equal(m.step({ revert: true }), false, 'no seq: nothing to go back from');
  assert.equal(m.shown, 'server', 'the flip still on screen');
  assert.equal(m.step({ revert: true, seq: 4 }), true);
  assert.equal(m.step({ revert: true, seq: 4 }), true, 'a repeat of it: ignored');
  assert.equal(m.step({ cancel: true, seq: 4 }), true);
  for (const late of [{ revert: true, seq: 4 }, { commit: true, seq: 4 }, { cancel: true, seq: 4 }, { back: 1, seq: 4 }]) {
    assert.equal(m.step(late), false, `ended: ${JSON.stringify(late)}`);
  }
  assert.deepEqual(m.visits, ['tests', 'server', 'build']);
  assert.equal(m.shown, 'tests');
  // The gate itself.
  assert.deepEqual(hostStepGate({ seq: 4, kind: 'revert', newest: 4, ended: 3, open: true, openSeq: 4 }), { action: 'go' });
  assert.deepEqual(hostStepGate({ seq: 4, kind: 'revert', newest: 4, ended: 3, open: true, openSeq: 4, picker: true }), { action: 'repeat' });
  assert.deepEqual(hostStepGate({ seq: 4, kind: 'revert', newest: 4, ended: 4, open: false }), { action: 'refuse' });
  assert.deepEqual(hostStepGate({ kind: 'revert', open: true, openSeq: null }), { action: 'refuse' });
});

test('hostEndPlan: the other pickers keep their ends (the commit picks, a cancel records the flip)', () => {
  assert.deepEqual(hostEndPlan({ mode: 'commit', picker: false }), { record: true });
  assert.deepEqual(hostEndPlan({ mode: 'commit', picker: true, pickId: 'b', here: 'a' }), { select: 'b' });
  assert.deepEqual(hostEndPlan({ mode: 'commit', picker: true, pickId: 'a', here: 'a' }), { record: true });
  assert.deepEqual(hostEndPlan({ mode: 'cancel', picker: true, pickId: '', here: 'a' }), { record: true });
  assert.deepEqual(hostEndPlan({ mode: 'commit', picker: true, revert: true, picked: false, pickId: 'b' }), { nothing: true });
  assert.deepEqual(hostEndPlan({ mode: 'commit', picker: true, revert: true, picked: true, pickId: 'a', here: 'a' }), { select: 'a' });
});

test('split-manager ends every host sequence through hostEndPlan and has no flag that suppresses recording', () => {
  const src = readFileSync(new URL('../resources/js/split-manager.js', import.meta.url), 'utf8');
  assert.ok(/const plan = hostEndPlan\(/.test(src));
  assert.ok(/hostIdleCommits\(c\)/.test(src));
  assert.ok(!/noRecord|suppressRecord|skipRecord|dontRecord/i.test(src));
});
