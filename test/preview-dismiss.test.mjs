// The finger-off-the-thumbnails dismissal rule (resources/js/preview-dismiss.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  previewShowing, onThumbnail, dismissAction, THUMB_SOURCES, OWN_DISMISS_SOURCES,
  cancelTapTail, TAP_TAIL_EVENTS,
} from '../resources/js/preview-dismiss.js';

test('previewShowing: a preview drawn in a region, whatever surface started it', () => {
  assert.equal(previewShowing({ activeUnit: {}, windowId: '@1', source: 'tile' }), true);
  assert.equal(previewShowing({ activeUnit: {}, windowId: '@1', source: 'sidebar' }), true);
  assert.equal(previewShowing({ activeUnit: {}, windowId: '@1', source: 'recents' }), true);
});

test('previewShowing: a thumbnail pointing at a window shown elsewhere (nothing drawn) counts', () => {
  for (const source of THUMB_SOURCES) {
    assert.equal(previewShowing({ activeUnit: null, windowId: '@2', source }), true, source);
  }
});

test('previewShowing: nothing drawn from a non-thumbnail surface, or nothing at all, is not a preview', () => {
  assert.equal(previewShowing({ activeUnit: null, windowId: '@2', source: 'sidebar' }), false);
  assert.equal(previewShowing({ activeUnit: null, windowId: '', source: '' }), false);
  assert.equal(previewShowing(null), false);
  assert.equal(previewShowing(undefined), false);
});

test("previewShowing: the switcher bar's preview is its own to end", () => {
  assert.deepEqual([...OWN_DISMISS_SOURCES], ['switcher']);
  assert.equal(previewShowing({ activeUnit: {}, windowId: '@1', source: 'switcher' }), false);
});

test('onThumbnail: any element on the path marked data-thumb', () => {
  const thumb = { dataset: { thumb: '' } };
  const plain = { dataset: { window: '@1' } };
  assert.equal(onThumbnail([{ dataset: {} }, thumb, plain]), true);
  assert.equal(onThumbnail([plain, { dataset: {} }]), false);
  assert.equal(onThumbnail([null, {}, { nodeType: 3 }]), false);   // text nodes, window, document
  assert.equal(onThumbnail([]), false);
  assert.equal(onThumbnail(undefined), false);
});

test('dismissAction: a finger off the thumbnails while a preview shows dismisses', () => {
  assert.equal(dismissAction({ pointerType: 'touch', isPrimary: true, showing: true, thumb: false }), 'dismiss');
});

test('dismissAction: a finger on a thumbnail is the tile\'s (a tap selects, a scrub moves the preview)', () => {
  assert.equal(dismissAction({ pointerType: 'touch', isPrimary: true, showing: true, thumb: true }), 'pass');
});

test('dismissAction: no preview showing — every touch passes', () => {
  assert.equal(dismissAction({ pointerType: 'touch', isPrimary: true, showing: false, thumb: false }), 'pass');
});

test('dismissAction: a mouse or pen is not affected, nor a second finger', () => {
  assert.equal(dismissAction({ pointerType: 'mouse', isPrimary: true, showing: true }), 'pass');
  assert.equal(dismissAction({ pointerType: 'pen', isPrimary: true, showing: true }), 'pass');
  assert.equal(dismissAction({ pointerType: 'touch', isPrimary: false, showing: true }), 'pass');
  assert.equal(dismissAction(), 'pass');
});

// cancelTapTail: the tap that closed Exposé must not click what is under it. The
// touchend goes to the tile it started on, which Exposé has disposed (detached: the
// window never hears it), so the compat mouse events and the click are eaten too.
function withWindow(fn) {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const prev = globalThis.window;
  globalThis.window = new EventTarget();
  return Promise.resolve(fn(globalThis.window)).finally(() => { if (had) globalThis.window = prev; else delete globalThis.window; });
}
const fire = (win, type) => { const e = new Event(type, { cancelable: true }); win.dispatchEvent(e); return e; };

test('cancelTapTail: the compat mousedown, mouseup and click after the tap are eaten, once', () => withWindow((win) => {
  const seen = [];
  cancelTapTail();
  for (const t of TAP_TAIL_EVENTS) win.addEventListener(t, () => seen.push(t));   // what is under the point
  const evs = TAP_TAIL_EVENTS.map((t) => fire(win, t));
  assert.deepEqual(seen, [], 'nothing under the point hears them');
  assert.ok(evs.every((e) => e.defaultPrevented));
  fire(win, 'mousedown'); fire(win, 'click');
  assert.deepEqual(seen, ['mousedown', 'click'], 'the next press is an ordinary one');
}));

test('cancelTapTail: a touchend that reaches the window is cancelled and ends it', () => withWindow((win) => {
  const seen = [];
  cancelTapTail();
  win.addEventListener('click', () => seen.push('click'));
  assert.equal(fire(win, 'touchend').defaultPrevented, true);
  fire(win, 'click');
  assert.deepEqual(seen, ['click']);
}));

test('cancelTapTail: after 400 ms a later touch is left alone', () => withWindow(async (win) => {
  const seen = [];
  cancelTapTail();
  win.addEventListener('click', () => seen.push('click'));
  await new Promise((r) => setTimeout(r, 450));
  assert.equal(fire(win, 'click').defaultPrevented, false);
  assert.deepEqual(seen, ['click']);
}));
