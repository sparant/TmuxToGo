// The cursor's tap target (worklist item 167): a tap on the cursor is how a paste starts.
//
// Starting a paste in the terminal was hard: a finger lands, wobbles a little, and the
// wobble scrolls (tmux copy mode, whose word selection has no Paste) or the touch is no
// longer a tap. So the cursor carries a target a finger can hit:
//   - ALWAYS the cursor's own cell, enlarged to CURSOR_TARGET_PX (44, the touch minimum)
//     around its centre;
//   - plus the rest of the cursor's line to its right (at the same enlarged height), ONLY
//     while the window's stoplight says it accepts input (stoplight.js acceptsInput: the
//     prompt is where the next text goes).
// Inside the target a wobble up to CURSOR_TAP_SLOP_PX stays a tap and scrolls nothing; a
// real drag (past the slop) scrolls as anywhere else, and a long press still selects.
// A tap there asks the host (feature cursorTap) for its keyboard and its edit menu with
// Paste: { type: 'cursorTap', x, y } in page coordinates. Without a host that asked, the
// target is not used and the tap is what it always was.
//
// The target holds while the program has mouse tracking on too (item 174: Claude Code turns
// on ?1000/?1002/?1003/?1006 and parks the real cursor after the typed input): a tap on the
// target is a cursor tap and NOT also the program's click (a click on its own cursor does
// nothing a program needs; sending both would place a click under the edit menu). A tap
// anywhere else stays the program's click, as before. A hidden cursor (?25l) has no target,
// mouse or not.
//
// Pure (no DOM): the terminal unit hands in its geometry; node tests load it.

import { programWantsMouse } from './tap-keyboard.js';

export const CURSOR_TARGET_PX = 44;
// Larger than the 10 px a tap allows elsewhere (touch-select.js HOLD_SLOP_PX) and below a
// scroll's 20 px step (touch-scroll.js TOUCH_STEP_PX): a finger aiming at the cursor
// wobbles more than one tapping anywhere, and a scroll begins only past it.
export const CURSOR_TAP_SLOP_PX = 16;

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

// The cursor's cell on screen, as a client rectangle, or null when the cursor is not on
// the visible screen (scrolled back, hidden by the program, no size yet).
//   box: the xterm screen's client rect { left, top, width, height }
//   cols, rows: the terminal's size; cursorX, cursorY: the cursor (cursorY from baseY)
//   baseY, viewportY: the buffer's live top and the shown top (scrolled back: differ)
//   xAt(screenRow, col, side) → px from the box's left or null (optional): the prose layer's
//   cellToX, where the cell's edges are drawn
export function cursorCell({ box, cols, rows, cursorX, cursorY, baseY = 0, viewportY = 0, hidden = false, xAt = null } = {}) {
  if (hidden || !box || !(cols > 0) || !(rows > 0) || !finite(cursorX) || !finite(cursorY)) return null;
  if (!(box.width > 0) || !(box.height > 0)) return null;
  const row = (baseY || 0) + cursorY - (viewportY || 0);
  if (row < 0 || row >= rows) return null;
  const col = Math.max(0, Math.min(cols - 1, cursorX));
  const w = box.width / cols, h = box.height / rows;
  const l = xAt ? xAt(row, col, 'start') : null, r = xAt ? xAt(row, col + 1, 'end') : null;
  const drawn = finite(l) && finite(r) && r > l;
  return { x: box.left + (drawn ? l : col * w), y: box.top + row * h, width: drawn ? r - l : w, height: h };
}

// The target for a cell: { cell, rects, accepting }. rects[0] is the enlarged cell; with
// `accepting`, rects[1] is the rest of the line, from the cell to `right` (the pane's or
// the screen's right edge), at the enlarged height. Each rect is clipped to `box`.
export function cursorTarget({ cell, box, accepting = false, right = null, size = CURSOR_TARGET_PX } = {}) {
  if (!cell || !box) return null;
  const clip = (r) => {
    const x0 = Math.max(r.x, box.left), y0 = Math.max(r.y, box.top);
    const x1 = Math.min(r.x + r.width, box.left + box.width), y1 = Math.min(r.y + r.height, box.top + box.height);
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
  };
  const w = Math.max(cell.width, size), h = Math.max(cell.height, size);
  const cx = cell.x + cell.width / 2, cy = cell.y + cell.height / 2;
  const big = clip({ x: cx - w / 2, y: cy - h / 2, width: w, height: h });
  if (!big) return null;
  const rects = [big];
  if (accepting) {
    const edge = finite(right) ? right : box.left + box.width;
    const line = clip({ x: cell.x, y: cy - h / 2, width: edge - cell.x, height: h });
    if (line) rects.push(line);
  }
  return { cell: { ...cell }, rects, accepting: !!accepting };
}

export function inTarget(target, x, y) {
  if (!target || !finite(x) || !finite(y)) return false;
  return target.rects.some((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height);
}

// Is a touch that went down at (x0, y0) and is now at (x1, y1) still a tap inside the
// target? (The hold timer, not this, decides a long press.)
export function stillCursorTap(x0, y0, x1, y1, slop = CURSOR_TAP_SLOP_PX) {
  return Math.hypot(x1 - x0, y1 - y0) <= slop;
}

// The target in page coordinates (client + scroll), as the host is told it: the cursor's
// cell and each rect moved by the page's scroll, numbers rounded to a tenth.
export function toPage(target, scrollX = 0, scrollY = 0) {
  if (!target) return null;
  const r1 = (v) => Math.round(v * 10) / 10;
  const mv = (r) => ({ x: r1(r.x + scrollX), y: r1(r.y + scrollY), width: r1(r.width), height: r1(r.height) });
  return { cell: mv(target.cell), rects: target.rects.map(mv), accepting: target.accepting };
}

// Where a plain finger tap (one no selection or copy mode took) goes:
//   'cursorTap' — it landed on the cursor's tap target: the host's keyboard and edit menu,
//                 whether or not the program asked for the mouse (no click is sent then);
//   'click'     — elsewhere, and the program asked for the mouse: the tap is its click;
//   'keyboard'  — elsewhere, and it did not: the tap raises the host's keyboard.
//   onTarget: inTarget(target, x, y) where the touch went down (false without the feature);
//   layout, trackingMode: as tap-keyboard.js programWantsMouse reads them.
export function tapGoesTo({ onTarget = false, layout = null, trackingMode = 'none' } = {}) {
  if (onTarget === true) return 'cursorTap';
  return programWantsMouse(layout, trackingMode) ? 'click' : 'keyboard';
}
