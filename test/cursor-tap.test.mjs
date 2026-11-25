// The cursor's tap target (resources/js/cursor-tap.js, worklist item 167) and the stoplight's
// "accepts input" (stoplight.js acceptsInput). Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CURSOR_TARGET_PX, CURSOR_TAP_SLOP_PX, cursorCell, cursorTarget, inTarget, stillCursorTap, toPage,
} from '../resources/js/cursor-tap.js';
import { acceptsInput } from '../resources/js/stoplight.js';
import { HOLD_SLOP_PX } from '../resources/js/touch-select.js';
import { TOUCH_STEP_PX } from '../resources/js/touch-scroll.js';

// An 80x24 screen of 8x16 cells at (0, 40).
const box = { left: 0, top: 40, width: 640, height: 384 };
const geo = { box, cols: 80, rows: 24 };

test('acceptsInput: Needs you, Stopped and Busy-but-accepting accept; Busy and no status do not', () => {
  assert.equal(acceptsInput('2'), true);
  assert.equal(acceptsInput('0'), true);
  assert.equal(acceptsInput('3'), true);
  assert.equal(acceptsInput('1'), false);
  assert.equal(acceptsInput(''), false);
  assert.equal(acceptsInput(undefined), false);
  assert.equal(acceptsInput(0), false, 'the raw tmux value is a string');
});

test('cursorCell: the cursor cell on screen, null off it, hidden, or with no size', () => {
  assert.deepEqual(cursorCell({ ...geo, cursorX: 5, cursorY: 3 }), { x: 40, y: 88, width: 8, height: 16 });
  // Scrolled back 2 rows: the live row shows 2 lower; scrolled past it: gone.
  assert.deepEqual(cursorCell({ ...geo, cursorX: 5, cursorY: 3, baseY: 100, viewportY: 98 }), { x: 40, y: 120, width: 8, height: 16 });
  assert.equal(cursorCell({ ...geo, cursorX: 5, cursorY: 23, baseY: 100, viewportY: 90 }), null);
  assert.equal(cursorCell({ ...geo, cursorX: 5, cursorY: 3, hidden: true }), null, 'a program that hid the cursor');
  assert.equal(cursorCell({ ...geo, cols: 0, cursorX: 5, cursorY: 3 }), null);
  assert.equal(cursorCell({ ...geo, box: { ...box, width: 0 }, cursorX: 5, cursorY: 3 }), null);
  assert.equal(cursorCell({ ...geo, cursorX: undefined, cursorY: 3 }), null);
  // The pending-wrap column (cursorX == cols) stays in the last cell.
  assert.equal(cursorCell({ ...geo, cursorX: 80, cursorY: 0 }).x, 632);
});

test('cursorTarget: the cell enlarged to 44 always; the rest of the line only while accepting input', () => {
  const cell = cursorCell({ ...geo, cursorX: 10, cursorY: 5 });   // x 80, y 120, 8x16
  const t = cursorTarget({ cell, box, accepting: false });
  assert.equal(t.rects.length, 1, 'not accepting: the cell alone');
  assert.deepEqual(t.rects[0], { x: 84 - 22, y: 128 - 22, width: 44, height: 44 });
  assert.equal(t.accepting, false);
  const a = cursorTarget({ cell, box, accepting: true });
  assert.equal(a.rects.length, 2);
  assert.deepEqual(a.rects[1], { x: 80, y: 106, width: 560, height: 44 }, 'from the cell to the right edge, enlarged height');
  // The line ends at the pane's edge when one is given.
  const p = cursorTarget({ cell, box, accepting: true, right: 320 });
  assert.equal(p.rects[1].x + p.rects[1].width, 320);
  // A cell at the screen's corner: clipped to the screen.
  const c = cursorTarget({ cell: cursorCell({ ...geo, cursorX: 0, cursorY: 0 }), box });
  assert.deepEqual(c.rects[0], { x: 0, y: 40, width: 4 + 22, height: 8 + 22 });
  assert.equal(cursorTarget({ cell: null, box }), null);
  // Cells already bigger than 44 keep their size.
  const big = cursorTarget({ cell: { x: 100, y: 100, width: 50, height: 60 }, box: { left: 0, top: 0, width: 1000, height: 1000 } });
  assert.deepEqual(big.rects[0], { x: 100, y: 100, width: 50, height: 60 });
  assert.equal(CURSOR_TARGET_PX, 44);
});

test('inTarget: inside the enlarged cell or (accepting) the line; not elsewhere', () => {
  const cell = cursorCell({ ...geo, cursorX: 10, cursorY: 5 });
  const t = cursorTarget({ cell, box, accepting: false });
  const a = cursorTarget({ cell, box, accepting: true });
  assert.equal(inTarget(t, 84, 128), true, 'the cell itself');
  assert.equal(inTarget(t, 63, 107), true, 'the enlarged edge');
  assert.equal(inTarget(t, 200, 128), false, 'further along the line, not accepting');
  assert.equal(inTarget(a, 200, 128), true, 'further along the line, accepting');
  assert.equal(inTarget(a, 50, 128), false, 'the line reaches right only, not left past the enlarged cell');
  assert.equal(inTarget(a, 200, 300), false, 'another row');
  assert.equal(inTarget(null, 84, 128), false);
});

test('stillCursorTap: a wobble up to the slop is a tap; the slop sits between a tap elsewhere and a scroll step', () => {
  assert.equal(stillCursorTap(100, 100, 110, 108), true);
  assert.equal(stillCursorTap(100, 100, 100, 100 + CURSOR_TAP_SLOP_PX), true);
  assert.equal(stillCursorTap(100, 100, 100, 101 + CURSOR_TAP_SLOP_PX), false);
  assert.ok(CURSOR_TAP_SLOP_PX > HOLD_SLOP_PX && CURSOR_TAP_SLOP_PX < TOUCH_STEP_PX);
});

test('toPage: moved by the page scroll and rounded, null stays null', () => {
  const t = cursorTarget({ cell: { x: 10.04, y: 20, width: 8, height: 16 }, box, accepting: true });
  const p = toPage(t, 0, 100);
  assert.equal(p.cell.y, 120);
  assert.equal(p.cell.x, 10);
  assert.equal(p.rects.length, 2);
  assert.equal(p.accepting, true);
  assert.equal(toPage(null), null);
});
