import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureVisible, capturePlace, CAPTURE_GAP, CAPTURE_MIN_H } from '../resources/js/capture-button.js';

test('visible only in copy mode with room', () => {
  assert.equal(captureVisible({ focused: true, inCopyMode: true, width: 600, height: 300 }), true);
  assert.equal(captureVisible({ focused: true, inCopyMode: false, width: 600, height: 300 }), false);
  assert.equal(captureVisible({ focused: true, inCopyMode: true, width: 40, height: 300 }), false);
  assert.equal(captureVisible({ focused: true, inCopyMode: true, width: 600, height: 20 }), false);
  assert.equal(captureVisible(), false);
});
test('top-right of the box, inset by the gap', () => {
  const p = capturePlace({ left: 10, top: 50, width: 400, height: 300 }, { width: 80 });
  assert.equal(p.left, 10 + 400 - 80 - CAPTURE_GAP);
  assert.equal(p.top, 50 + CAPTURE_GAP);
});
test('touch gets a 44px target; mouse is smaller', () => {
  const box = { left: 0, top: 0, width: 400, height: 300 };
  assert.equal(capturePlace(box, { touch: true }).minHeight, CAPTURE_MIN_H);
  assert.ok(capturePlace(box, {}).minHeight < CAPTURE_MIN_H);
});
test('narrow box never places left of the gap', () => {
  const p = capturePlace({ left: 0, top: 0, width: 90, height: 100 }, { width: 200 });
  assert.ok(p.left >= CAPTURE_GAP);
});
test('stays left of an overlay covering the top-right', () => {
  const box = { left: 0, top: 0, width: 1400, height: 800 };
  const p = capturePlace(box, { width: 80, covers: [{ left: 1070, top: 0, width: 330, height: 800 }] });
  assert.ok(p.left + 80 <= 1070);
  const q = capturePlace(box, { width: 80, covers: [{ left: 1070, top: 400, width: 330, height: 300 }] });
  assert.equal(q.left, 1400 - 80 - CAPTURE_GAP);
});
test('visible while a host find searches the screen (item 164), with room', () => {
  assert.equal(captureVisible({ focused: true, screenFind: true, width: 600, height: 300 }), true);
  assert.equal(captureVisible({ focused: true, screenFind: true, width: 40, height: 300 }), false);
});
import { captureLabel } from '../resources/js/capture-button.js';
test('the pill reads "Find in capture" while a find searches the screen (item 164)', () => {
  assert.equal(captureLabel({ screenFind: true }), 'Find in capture');
  assert.equal(captureLabel({}), 'Capture current window now');
});
import { terminalFocused } from '../resources/js/capture-button.js';
test('shown only while its live terminal is the focused view (item 183)', () => {
  assert.equal(captureVisible({ focused: false, inCopyMode: true, width: 600, height: 300 }), false);
  assert.equal(captureVisible({ focused: false, screenFind: true, width: 600, height: 300 }), false);
  const unit = { cover: null };
  const reader = { id: 1 };
  assert.equal(terminalFocused(unit, unit), true);
  // A capture view focused elsewhere, or shown over this pane (focused in its place).
  assert.equal(terminalFocused(unit, reader), false);
  assert.equal(terminalFocused({ cover: reader }, reader), false);
  assert.equal(terminalFocused({ cover: reader }, null, { hasSplit: false }), false);
  assert.equal(terminalFocused(unit, null, { hasSplit: false }), true);
  assert.equal(terminalFocused(null, null), false);
});
import { captureShown } from '../resources/js/capture-button.js';
test('the visible label follows the terminal region width (item 192)', () => {
  assert.deepEqual(captureShown({ width: 1200 }), { mode: 'full', text: 'Capture current window now' });
  assert.deepEqual(captureShown({ width: 600, screenFind: true }), { mode: 'full', text: 'Find in capture' });
  assert.deepEqual(captureShown({ width: 390 }), { mode: 'short', text: 'Capture now' });
  assert.deepEqual(captureShown({ width: 599, screenFind: true }), { mode: 'short', text: 'Find' });
  assert.deepEqual(captureShown({ width: 259 }), { mode: 'icon', text: '' });
  assert.equal(captureLabel({}), 'Capture current window now');
});
