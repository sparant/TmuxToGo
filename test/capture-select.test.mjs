// Touch selection in a capture view (item 204): the pure rules. Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureBubbleActions, capturePasteUnit, holdSelection, dragTo, ACTION_LABELS }
  from '../resources/js/capture-select.js';
import { edgeFixed } from '../resources/js/selection-handles.js';

test('the bubble offers Copy and Mark on a selection, Copy and Paste only with a paste target', () => {
  assert.deepEqual(captureBubbleActions({ has: true, canPaste: false }), ['copy', 'mark']);
  assert.deepEqual(captureBubbleActions({ has: true, canPaste: true }), ['copy', 'copypaste', 'mark']);
  for (const a of captureBubbleActions({ has: true, canPaste: true })) assert.ok(ACTION_LABELS[a]);
});

test('no selection: no bubble — a read-only copy takes no Paste', () => {
  assert.deepEqual(captureBubbleActions({ has: false, canPaste: true }), []);
  assert.deepEqual(captureBubbleActions(), []);
});

test('Copy and Paste types into the window the capture came from, only while the focused pane shows it', () => {
  const unit = { layout: { activeWindowId: '@3' } };
  assert.equal(capturePasteUnit({ windowId: '@3', focusedUnit: unit }), unit);
  assert.equal(capturePasteUnit({ windowId: '@4', focusedUnit: unit }), null, 'another window is in front');
  assert.equal(capturePasteUnit({ windowId: '@3', focusedUnit: unit, readOnly: true }), null, 'read-only server');
  assert.equal(capturePasteUnit({ windowId: '@3', focusedUnit: null }), null);
  assert.equal(capturePasteUnit({ windowId: '', focusedUnit: unit }), null);
});

test('a hold selects the word under the finger on that buffer row', () => {
  assert.deepEqual(holdSelection('$ echo hello-world done', 9, 120), { x: 7, y: 120, length: 11 });
  assert.deepEqual(holdSelection('a  b', 1, 4), { x: 1, y: 4, length: 1 }, 'a blank selects one cell');
  assert.deepEqual(holdSelection('', 30, 0), { x: 0, y: 0, length: 1 });
});

test('a drag grows the selection away from the far end of the held word, either way', () => {
  const cols = 80;
  const sel = { start: { x: 10, y: 5 }, end: { x: 15, y: 5 } };
  // Right: the start is the anchor.
  let r = dragTo({ anchor: null, sel, point: { x: 30, y: 6 }, cols });
  assert.deepEqual(r.anchor, { x: 10, y: 5 });
  assert.deepEqual(r.span, { x: 10, y: 5, length: 100 });
  // Then back up past the anchor: the anchor holds, the span runs backwards from it.
  r = dragTo({ anchor: r.anchor, sel: { start: { x: 10, y: 5 }, end: { x: 30, y: 6 } }, point: { x: 2, y: 4 }, cols });
  assert.deepEqual(r.anchor, { x: 10, y: 5 });
  assert.deepEqual(r.span, { x: 2, y: 4, length: 88 });
  // Left from scratch: the end is the anchor.
  r = dragTo({ anchor: null, sel, point: { x: 0, y: 5 }, cols });
  assert.deepEqual(r.anchor, { x: 15, y: 5 });
});

test('an edge scroll keeps a capture\'s fixed end (real scrollback) and moves a live view\'s', () => {
  assert.equal(edgeFixed({ fixed: 500, dir: -1, cols: 80, keepsRows: true }), 500);
  assert.equal(edgeFixed({ fixed: 500, dir: 1, cols: 80, keepsRows: true }), 500);
  assert.equal(edgeFixed({ fixed: 500, dir: -1, cols: 80 }), 580);
  assert.equal(edgeFixed({ fixed: 500, dir: 1, cols: 80 }), 420);
  assert.equal(edgeFixed({ fixed: 40, dir: 1, cols: 80 }), 0);
  assert.equal(edgeFixed({ fixed: 990, dir: -1, cols: 80, max: 1000 }), 1000);
});
