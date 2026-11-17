// The finger-off-the-thumbnails dismissal rule (resources/js/preview-dismiss.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  previewShowing, onThumbnail, dismissAction, THUMB_SOURCES, OWN_DISMISS_SOURCES,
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
