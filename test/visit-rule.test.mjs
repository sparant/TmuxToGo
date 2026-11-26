// Which moves enter the Last used history (resources/js/visit-rule.js, worklist item 188):
// the toggle goes strictly A ↔ B when only committed switches are recorded, the view left
// is recorded by the time it is left, and previews, pass-throughs and a reconnect's return
// never are. The history is read the way the toggle reads it (mru-order.js buildMruOrder:
// the current view pinned first, the toggle goes to index 1).
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { returnIsVisit, feedIsVisit, focusCommitsPreview, focusIsVisit, recordVisit } from '../resources/js/visit-rule.js';
import { buildMruOrder } from '../resources/js/mru-order.js';

const placements = ['@1', '@2', '@3', '@4'].map((id, index) => ({ id, session: 'dev', index }));

// A tiny history: visits recorded through recordVisit, the toggle's target read through
// buildMruOrder, as SplitManager does.
function history() {
  const accessed = new Map();
  let seq = 0;
  let shown = '';
  const h = {
    accessed,
    get shown() { return shown; },
    visit(id) { seq = recordVisit(accessed, id, seq); shown = id; },
    // A move that is not a visit (a preview's landing, a swipe's strip settling).
    show(id) { shown = id; },
    target() { return buildMruOrder({ placements, accessed, currentId: shown, currentSession: 'dev' })[1]?.id; },
    // The toggle: goes to index 1 and records the landing.
    toggle() { const t = h.target(); h.visit(t); return t; },
  };
  return h;
}

test('the toggle goes strictly A ↔ B after a committed switch', () => {
  const h = history();
  for (const id of ['@4', '@3', '@2', '@1']) h.visit(id);
  h.visit('@3');                    // viewing @1, switch to @3
  assert.deepEqual([h.toggle(), h.toggle(), h.toggle()], ['@1', '@3', '@1']);
});

test('a recorded intermediary breaks it — the reason previews and pass-throughs are never recorded', () => {
  const h = history();
  for (const id of ['@4', '@3', '@2', '@1']) h.visit(id);
  h.visit('@2');                    // e.g. a preview, or a window a swipe passed, recorded
  h.visit('@3');
  assert.equal(h.toggle(), '@2', 'the toggle goes to the intermediary, not to @1');
});

test('reconnect: the return to the window the view showed before the drop is no visit', () => {
  assert.equal(returnIsVisit({ returnTo: '@2', id: '@2' }), false);
  // Anything else the layout shows is for the other rules to judge.
  assert.equal(returnIsVisit({ returnTo: '@2', id: '@3' }), true);
  assert.equal(returnIsVisit({ returnTo: null, id: '@2' }), true);
  assert.equal(returnIsVisit({}), true);
});

test('reconnect in a split: recording the other view\'s return would put it above A', () => {
  // Left view: @1 → @3 (committed). Right view shows @2 all along.
  const h = history();
  for (const id of ['@4', '@2', '@1']) h.visit(id);
  h.visit('@3');
  // Both views reconnect; the right one's landing on @2 recorded would be the newest
  // other window. With the rule it is not recorded.
  const rightLanding = { returnTo: '@2', id: '@2' };
  if (returnIsVisit(rightLanding)) h.accessed.set('@2', 99);
  assert.equal(h.target(), '@1');
});

test('a feed\'s settled window is recorded as it is left, never while passing or moving', () => {
  const feed = { id: '@3' };
  // Settled and landed: leaving it records it.
  assert.equal(feedIsVisit({ feed, shown: '@3' }), true);
  // The strip is still on screen (a swipe or its settle in progress): a pass-through.
  assert.equal(feedIsVisit({ feed, shown: '@3', moving: true }), false);
  // The select has not landed (the pane still shows the window the swipe started on).
  assert.equal(feedIsVisit({ feed, shown: '@1' }), false);
  // A reader covers the pane: it shows the reader, not the window.
  assert.equal(feedIsVisit({ feed, shown: '@3', covered: true }), false);
  // The tap into the pane records the window itself: no second record.
  assert.equal(feedIsVisit({ feed, shown: '@3', except: '@3' }), false);
  // Another visit being recorded leaves it first.
  assert.equal(feedIsVisit({ feed, shown: '@3', except: '@4' }), true);
  // No feed window.
  assert.equal(feedIsVisit({ feed: null, shown: '@3' }), false);
});

test('swipe A → B (passing a window), then toggle: A, B, A', () => {
  const h = history();
  for (const id of ['@4', '@3', '@2', '@1']) h.visit(id);
  // Viewing @1, the swipe's strip passes @2 (shown, not recorded) and settles on @3.
  h.show('@2');
  h.show('@3');
  const feed = { id: '@3' };
  // The toggle leaves @3: the feed's window is recorded first, then the toggle's landing.
  const t1 = h.target();
  if (feedIsVisit({ feed, shown: h.shown })) h.visit('@3');
  h.visit(t1);
  assert.equal(t1, '@1');
  assert.deepEqual([h.toggle(), h.toggle()], ['@3', '@1']);
});

test('without recording the feed\'s window as it is left, the second toggle goes to a third view', () => {
  const h = history();
  for (const id of ['@4', '@3', '@2', '@1']) h.visit(id);
  h.show('@3');                     // swiped to @3, never recorded
  assert.equal(h.toggle(), '@1');
  assert.equal(h.toggle(), '@2', 'the third view: @3 was never in the history');
});

test('a preview is committed by a click in its view, never by a focus that is no click', () => {
  assert.equal(focusCommitsPreview({ here: true, tap: true }), true);
  // The terminal taking the keyboard back (a capture view closing), a view closed beside
  // it, a walk's quiet hop: no switch to the window the pointer rests on.
  assert.equal(focusCommitsPreview({ here: true, tap: false }), false);
  // A click in another view: that view's own business (the preview here is cancelled).
  assert.equal(focusCommitsPreview({ here: false, tap: true }), false);
});

test('a focus move between views records nothing; a focus that commits a pending window does', () => {
  // The other half of a split (or the other terminal) shows a window already recorded there.
  assert.equal(focusIsVisit({ shown: '@2', seen: '@2' }), false);
  // A window the sidebar's browse or a swipe left in the view, not yet a visit: the tap commits it.
  assert.equal(focusIsVisit({ shown: '@3', seen: '@2' }), true);
  // A capture view just opened (never recorded in this view).
  assert.equal(focusIsVisit({ shown: 'cap:1', seen: undefined }), true);
  assert.equal(focusIsVisit({ shown: '', seen: '' }), false);
});

test('split: focus into the other half and back, the toggle still flips A <-> B', () => {
  // Left: @1 then @3 (picked). Right shows @2 (recorded when it landed, before).
  const h = history();
  for (const id of ['@4', '@2', '@1']) h.visit(id);
  h.visit('@3');
  const seen = { left: '@3', right: '@2' };
  // Tap into the right half, then back into the left: neither is a visit.
  if (focusIsVisit({ shown: '@2', seen: seen.right })) h.visit('@2');
  if (focusIsVisit({ shown: '@3', seen: seen.left })) h.visit('@3');
  assert.deepEqual([h.toggle(), h.toggle(), h.toggle()], ['@1', '@3', '@1']);
});
