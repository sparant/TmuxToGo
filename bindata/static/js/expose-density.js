// Exposé's grid size — how many tiles fill the screen, as an explicit setting.
//
// Opening and sizing used to share one ladder (closed → 2×2 → 3×3 → closed), so
// the open key doubled as a resize key and you had to press it twice to get the
// bigger grid. They are separate now: the chord and the trackpad only open and
// close Exposé, and the grid size is a toggle in Exposé's own header that is
// remembered (shared @wt_state, `expose.grid`).
//
// The value is the N of the N×N block. Dependency-free and pure so it unit-tests
// without a browser — see test/expose-density.test.mjs.

// Grid sizes the header offers, smallest block first.
export const GRID_SIZES = [2, 3];

// 3×3: nine windows at a glance is what Exposé is for; 2×2 is the opt-in for
// reading tiles on a small screen.
export const DEFAULT_GRID = 3;

/** A stored grid size, or the default for anything we don't offer. */
export function normalizeGrid(value) {
  return GRID_SIZES.includes(value) ? value : DEFAULT_GRID;
}

// 3×3 is ADAPTIVE: nine tiles are too small to read in half a screen (the fold's
// panel half, a host's panel region; the user, 2026-11-17) and on a phone-sized
// screen (the closed phone; the user, 2026-11-17: "should go to 2x2 when the phone is
// closed"). The rule, by Exposé's own measured box and the window — never by device
// or user agent — in this order:
//   1. phone-small → 2×2. A box that is not a half is phone-small when its shorter
//      side is under SMALL_SHORT (500) and its longer side under SMALL_LONG (1000)
//      CSS px: the closed phone's 382×678 / 678×382 and 466×678 (side bar hidden), an
//      ordinary phone's browser (about 390×660 to 430×930). A tablet or a desktop
//      window has a shorter side of 500 or more. A half is phone-small only when its
//      shorter side is under HALF_SMALL_SHORT (400) AND its area under
//      HALF_SMALL_AREA (220 000 px²): three tiles along the long side and two along
//      the short one stay legible above that. The fold's halves (book about 440×635,
//      propped about 585×421) are above it and keep 2×3 / 3×2.
//   2. a half → 2×3 when it is taller than wide (height > width), else 3×2. The box
//      is a "half" when its area is under HALF_BELOW (0.6) of the window's area.
//   3. otherwise 3×3.
// A box not measured yet adapts to nothing; a window not measured makes no half.
// Every other grid size is its N×N as stored. The stored value stays 3.
export const HALF_BELOW = 0.6;
export const SMALL_SHORT = 500;
export const SMALL_LONG = 1000;
export const HALF_SMALL_SHORT = 400;
export const HALF_SMALL_AREA = 220000;

// The sizes whose layout adapts to a half box (the option label says so).
export const ADAPTIVE_GRIDS = [3];

/** The option's label: "2×2", "3×3 (adaptive)". */
export function gridLabel(n) {
  return ADAPTIVE_GRIDS.includes(n) ? `${n}×${n} (adaptive)` : `${n}×${n}`;
}

// KEYBOARD UP (the user, 2026-11-18: "adjust the number of Exposé tiles shown when the
// keyboard overlaps the Exposé — for searching windows"). `box.covered` is how many px
// of the box's bottom the software keyboard hides (0 = none). The tiles must stay above
// it, so the grid is laid out for the VISIBLE box (width × (height − covered)) and never
// grows past what it was without the keyboard: columns are 3 when the visible box is
// KBD_WIDE (700) px or wider, else 2; rows are 2, or 1 when under KBD_ONE_ROW (240) px
// is visible. The closed phone gets 2×2, the open window 3×2 (not 3×3). A fixed grid
// (2×2) keeps its columns and only loses rows when they would be hidden.
export const KBD_WIDE = 700;
export const KBD_ONE_ROW = 240;

/**
 * How much of Exposé's box the keyboard hides, counted ONCE. `boxBottom`/`boxHeight` are the
 * box's layout-viewport bottom and height, `kbdTop` the keyboard's top in the same
 * coordinates (visualViewport offsetTop + height), `padBottom` the box's bottom padding
 * WITHOUT any keyboard allowance (a host that lifted or inset the page already clears the
 * keyboard through it). `overlap` is the keyboard's overlap with the box; `extra` is the
 * padding still to add (0 when the existing padding already clears the keyboard); `covered`
 * is what the grid is laid out around (the overlap when it still bites, else 0).
 */
export function keyboardCover({ boxBottom = 0, boxHeight = 0, kbdTop = 0, padBottom = 0 } = {}) {
  const overlap = Math.min(Math.max(0, boxBottom - kbdTop), Math.max(0, boxHeight));
  const extra = Math.max(0, overlap - Math.max(0, padBottom));
  return { overlap, extra, covered: extra > 0 ? overlap : 0 };
}

const positive = (v) => Number.isFinite(v) && v > 0;

/** True when a box of width × height is a "half" of a viewWidth × viewHeight window. */
export function isHalfBox({ width = 0, height = 0, viewWidth = 0, viewHeight = 0 } = {}) {
  if (!positive(width) || !positive(height) || !positive(viewWidth) || !positive(viewHeight)) return false;
  return width * height < HALF_BELOW * viewWidth * viewHeight;
}

/** True when the box is phone-small (rule 1 above): 3×3 lays out as 2×2. */
export function isSmallBox(box = {}) {
  const { width = 0, height = 0 } = box;
  if (!positive(width) || !positive(height)) return false;
  const short = Math.min(width, height), long = Math.max(width, height);
  if (isHalfBox(box)) return short < HALF_SMALL_SHORT && width * height < HALF_SMALL_AREA;
  return short < SMALL_SHORT && long < SMALL_LONG;
}

/**
 * The columns × rows Exposé lays out for a stored grid size in a measured box.
 * `box` is { width, height, viewWidth, viewHeight } in CSS px.
 */
export function gridShape(grid, box = {}) {
  const n = normalizeGrid(grid);
  const covered = positive(box.covered) ? box.covered : 0;
  if (covered > 0 && positive(box.height) && positive(box.width)) {
    const base = gridShape(grid, { ...box, covered: 0 });
    const vis = box.height - covered;
    const rows = Math.min(base.rows, vis < KBD_ONE_ROW ? 1 : 2);
    if (!ADAPTIVE_GRIDS.includes(n)) return { cols: base.cols, rows };
    return { cols: Math.min(base.cols, box.width >= KBD_WIDE ? 3 : 2), rows };
  }
  if (ADAPTIVE_GRIDS.includes(n) && isSmallBox(box)) return { cols: 2, rows: 2 };
  if (ADAPTIVE_GRIDS.includes(n) && isHalfBox(box)) {
    return box.height > box.width ? { cols: 2, rows: 3 } : { cols: 3, rows: 2 };
  }
  return { cols: n, rows: n };
}
