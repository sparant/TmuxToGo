// Prose font (item 278), the mouse: where a pointer over a prose row is in the terminal's
// cells. Standing design: DESIGN-prose-font.md in tmuxtogo-ios ("The mouse is translated back
// to cells"). Pure: no DOM, so test/prose-mouse.test.mjs runs it under node; prose-layer.js
// measures the boxes and re-dispatches the event.
//
// On a prose row the layer draws characters away from their cells (the friendly font is
// narrower, and flowing runs follow the run before them). xterm still decides everything by
// cell — selection, double/triple click, links, the program's mouse reports — so a pointer at
// x is moved to the same place in the cell of the character DRAWN under x: the same fraction
// of the way across that cell as across the drawn character. Half-cell rounding (xterm's
// selection ends snap to the nearer cell boundary) therefore works on the drawn letter.
// Between drawn characters (and before the first, after the last) x moves in proportion.

// boxes: the row's drawn characters, [{ left, right, from, to }] — drawn x (px from the
// screen's left edge) and the cells [from, to) the character occupies. width: the screen's
// width in px; cw: a cell's width; cols: the row's cells. → knots [[drawnX, cellX], ...],
// increasing in both (a box that would go back is dropped, so the map stays monotone).
export function cellKnots(boxes, { width, cw, cols }) {
  const knots = [[0, 0]];
  const sorted = [...boxes].filter((b) => b && b.to > b.from && Number.isFinite(b.left) && Number.isFinite(b.right))
    .sort((a, b) => a.from - b.from);
  for (const b of sorted) {
    const [lx, lc] = knots[knots.length - 1];
    const l = Math.max(b.left, lx); const r = Math.max(b.right, l);
    const fc = b.from * cw; const tc = b.to * cw;
    if (fc < lc) continue;                      // overlaps the cells before it: keep the earlier
    if (l > lx || fc > lc) knots.push([l, fc]);
    knots.push([r, tc]);
  }
  const [lx, lc] = knots[knots.length - 1];
  const end = Math.max(width, lx); const endC = Math.max(cols * cw, lc);
  if (end > lx || endC > lc) knots.push([end, endC]);
  return knots;
}

// x (drawn, px from the screen's left) → x in cell space, by the knots.
export function cellXAt(knots, x) {
  if (!knots.length) return x;
  if (x <= knots[0][0]) return knots[0][1] + (x - knots[0][0]);
  for (let i = 1; i < knots.length; i++) {
    const [x1, c1] = knots[i];
    if (x > x1) continue;
    const [x0, c0] = knots[i - 1];
    if (x1 === x0) return c1;
    return c0 + ((x - x0) / (x1 - x0)) * (c1 - c0);
  }
  const [xl, cl] = knots[knots.length - 1];
  return cl + (x - xl);
}

// The other way: x in cell space → drawn x, by the same knots (the layer draws backgrounds,
// the selection and link underlines on prose rows there). Where several drawn x share one cell
// x (a drawn gap between neighbouring cells), side 'start' gives the right-most — a cell's left
// edge is the drawn left edge of its character — and 'end' the left-most — a cell's right edge
// is the drawn right edge of the character before.
export function drawnXAt(knots, c, side = 'start') {
  if (!knots.length) return c;
  if (c <= knots[0][1]) return knots[0][0] - (knots[0][1] - c);
  const [xl, cl] = knots[knots.length - 1];
  if (c >= cl) return xl + (c - cl);
  const seg = (i) => {
    const [x0, c0] = knots[i - 1]; const [x1, c1] = knots[i];
    if (c < c0 || c > c1) return null;
    if (c1 === c0) return side === 'start' ? x1 : x0;
    return x0 + ((c - c0) / (c1 - c0)) * (x1 - x0);
  };
  if (side === 'start') {
    for (let i = knots.length - 1; i > 0; i--) { const x = seg(i); if (x !== null) return x; }
  } else {
    for (let i = 1; i < knots.length; i++) { const x = seg(i); if (x !== null) return x; }
  }
  return c;
}

// The mouse events the layer translates (xterm uses mouse events, not pointer events; the
// wheel scrolls by rows, so it passes untouched).
export const MOUSE_EVENTS = Object.freeze(['mousedown', 'mousemove', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu']);
