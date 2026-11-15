// Unit tests for window-gone.js — the one "has this window closed?" test the recents
// strip and the preview (bar tiles, corner PiP boxes) both prune by. Run with:
//
//     node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { windowGoneTest } from '../resources/js/window-gone.js';

const view = (session, windows, allWindows = [], connected = true) =>
  ({ session, windows, allWindows, connected });

test('nothing can be judged before any view lists a window', () => {
  assert.equal(windowGoneTest([]), null);
  assert.equal(windowGoneTest([view('dev', [])]), null);
});

test('with a directory: a window in it lives, one missing from it is gone', () => {
  const gone = windowGoneTest([view('dev', ['@1'], ['@1', '@2', '@9'])]);
  assert.equal(gone('@1', 'dev'), false);
  assert.equal(gone('@9', 'other'), false);   // another session's window, still listed
  assert.equal(gone('@3', 'dev'), true);      // closed
  assert.equal(gone('@4', 'other'), true);    // even in a session no view is on
});

test("a disconnected view's directory is ignored (it may be stale)", () => {
  const gone = windowGoneTest([view('dev', ['@1'], ['@1', '@5'], false)]);
  // No live directory → fall back to the per-session rule.
  assert.equal(gone('@5', 'dev'), true);
  assert.equal(gone('@5', 'ops'), false);
});

test("a connected view's own window list counts alongside the directory", () => {
  const gone = windowGoneTest([
    view('dev', ['@1'], ['@1']),
    view('ops', ['@7']),             // newer push: @7 not yet in the directory
  ]);
  assert.equal(gone('@7', 'ops'), false);
});

test('without a directory: only windows of observed sessions are judged', () => {
  const gone = windowGoneTest([view('dev', ['@1', '@2']), view('ops', ['@3'])]);
  assert.equal(gone('@2', 'dev'), false);
  assert.equal(gone('@4', 'dev'), true);      // closed in a session a view covers
  assert.equal(gone('@4', 'logs'), false);    // session no view is on — never judged
  assert.equal(gone('@3', 'dev'), false);     // live anywhere = live
});
