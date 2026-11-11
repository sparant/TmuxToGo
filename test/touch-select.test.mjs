// Unit tests for long-press selection's pure parts and the bubble's placement.
// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wordAt, touchFlushBand, movedPastSlop, HOLD_SLOP_PX } from '../resources/js/touch-select.js';
import { edgeScrollDir } from '../resources/js/mouse-mode.js';
import { placeBubble } from '../resources/js/touch-bubble.js';

test('a hold selects the word under the finger', () => {
  const line = 'ls -la /var/log  done';
  assert.deepEqual(wordAt(line, 0), { start: 0, end: 2 });        // "ls"
  assert.deepEqual(wordAt(line, 9), { start: 7, end: 15 });       // "/var/log"
  assert.deepEqual(wordAt(line, 14), { start: 7, end: 15 });
  assert.deepEqual(wordAt(line, 17), { start: 17, end: 21 });     // "done", at its first char
});

test('a hold on a blank takes just that cell; past the end clamps to the line', () => {
  assert.deepEqual(wordAt('ab  cd', 2), { start: 2, end: 3 });
  assert.deepEqual(wordAt('ab', 40), { start: 0, end: 2 });
  assert.deepEqual(wordAt('', 3), { start: 0, end: 1 });
});

test('a touch drag on the first or last row does not scroll; past the edge does', () => {
  const rowH = 18;
  const pane = { top: 100, bottom: 500, viewportHeight: 800, flushBand: touchFlushBand(rowH) };
  assert.equal(edgeScrollDir(101, pane), 0);       // on row 0
  assert.equal(edgeScrollDir(499, pane), 0);       // on the last row
  assert.equal(edgeScrollDir(99, pane), -1);
  assert.equal(edgeScrollDir(501, pane), 1);
});

test('flush with the screen bottom, a third of a row inside the edge scrolls', () => {
  const rowH = 18;
  const pane = { top: 100, bottom: 800, viewportHeight: 800, flushBand: touchFlushBand(rowH) };
  assert.equal(edgeScrollDir(800 - 3, pane), 1);
  assert.equal(edgeScrollDir(800 - 12, pane), 0);
  assert.ok(touchFlushBand(rowH) < rowH);
});

test('the hold is cancelled only by a move past the slop', () => {
  assert.equal(movedPastSlop(0, 0, HOLD_SLOP_PX - 1, 0), false);
  assert.equal(movedPastSlop(0, 0, 0, HOLD_SLOP_PX + 1), true);
});

test('the bubble sits above the point, inside the screen', () => {
  assert.deepEqual(placeBubble({ x: 200, y: 300, w: 100, h: 40, vw: 400, vh: 800 }), { left: 150, top: 246 });
  // No room above: below instead.
  assert.deepEqual(placeBubble({ x: 200, y: 20, w: 100, h: 40, vw: 400, vh: 800 }), { left: 150, top: 34 });
  // Near the right edge: kept inside.
  assert.equal(placeBubble({ x: 395, y: 300, w: 100, h: 40, vw: 400, vh: 800 }).left, 294);
});
