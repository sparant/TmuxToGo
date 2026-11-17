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

// 3×3 is ADAPTIVE: nine tiles in half a screen (the fold's panel half, a host's
// panel region) are too small to read (the user, 2026-11-17), so there it shows six,
// shaped to the half. The rule, by Exposé's own measured box and the window — never
// by device or user agent:
//   • the box is a "half" when its area is under HALF_BELOW of the window's area
//     (width × height, CSS px; a box or window not measured yet is not a half);
//   • a half that is taller than it is wide (height > width) gets 2 columns × 3 rows,
//     any other half (wide, or square) 3 columns × 2 rows;
//   • everything else, and every other grid size, is the N×N block as stored.
// The stored value stays 3; only the layout adapts.
export const HALF_BELOW = 0.6;

// The sizes whose layout adapts to a half box (the option label says so).
export const ADAPTIVE_GRIDS = [3];

/** The option's label: "2×2", "3×3 (adaptive)". */
export function gridLabel(n) {
  return ADAPTIVE_GRIDS.includes(n) ? `${n}×${n} (adaptive)` : `${n}×${n}`;
}

const positive = (v) => Number.isFinite(v) && v > 0;

/** True when a box of width × height is a "half" of a viewWidth × viewHeight window. */
export function isHalfBox({ width = 0, height = 0, viewWidth = 0, viewHeight = 0 } = {}) {
  if (!positive(width) || !positive(height) || !positive(viewWidth) || !positive(viewHeight)) return false;
  return width * height < HALF_BELOW * viewWidth * viewHeight;
}

/**
 * The columns × rows Exposé lays out for a stored grid size in a measured box.
 * `box` is { width, height, viewWidth, viewHeight } in CSS px.
 */
export function gridShape(grid, box = {}) {
  const n = normalizeGrid(grid);
  if (ADAPTIVE_GRIDS.includes(n) && isHalfBox(box)) {
    return box.height > box.width ? { cols: 2, rows: 3 } : { cols: 3, rows: 2 };
  }
  return { cols: n, rows: n };
}
