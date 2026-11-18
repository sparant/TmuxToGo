// The Pinned panel's paged grid: where the pinned windows go when the Pinned view owns
// an area — the full-screen grid on the closed phone (host profile panelFull) and a
// native host's panel region (the fold's half). The docked bar and the corner boxes are
// not this (preview-slots.js).
//
// FIXED TILES, IN PAGES (the user, 2026-11-17: "a fixed size and scrollable list — and
// adaptive depending on the size of the screen"). The grid is chosen by the area alone,
// never by how many windows are pinned, with the same rule as Exposé's adaptive 3×3
// (expose-density.js gridShape, one place for the thresholds):
//   • phone-small (the closed phone's full screen: 382×678, 678×382, 466×678; an
//     ordinary phone)                                     → 2×2 per page;
//   • a half of the window (the fold's panel region)     → 2×3 when taller than wide,
//                                                          else 3×2;
//   • anything bigger                                    → 3×3.
// Each cell is the page's width and height (less padding and gaps) shared by its
// columns and rows, so a tile has the same size with 1 pin or 9; fewer pins than a page
// holds leave empty cells. More pins than a page holds go on further pages, side by
// side, swiped sideways, with the page dots under them — the Last used panel's pager
// (last-used.js tileBox / pageCount / pageAt / dotsPanScroll, the element's pager in
// components/pip-overlay.js, which components/last-used-panel.js shares).
//
// Dependency-free but for its two pure imports, so `node --test` loads it
// (test/pinned-grid.test.mjs).
import { gridShape } from './expose-density.js';
import { pageCount, clampPage } from './last-used.js';

export const GAP = 8;
export const PAD = 8;
// The dots strip under the pages (as the Last used panel's): 28 px, plus its padding.
export const DOTS_H = 28;
// The grid Exposé's adaptive rule gives at its 3×3 setting.
const ADAPTIVE = 3;

// The columns × rows (and tiles per page) for an area: `box` is the area's
// { width, height } and the window's { viewWidth, viewHeight }, CSS px.
export function pinnedShape(box = {}) {
  const { cols, rows } = gridShape(ADAPTIVE, box);
  return { cols, rows, size: cols * rows };
}

// The page grid for an area: the shape, and each cell's fixed size. `width`/`height`
// are the pages' box (the area less a head, if any); the dots strip comes off the
// height. Returns what last-used.js tileBox takes, plus the page size.
//
// A SHORT AREA (the keyboard up: the closed phone in landscape leaves about 130 px under
// the head, the fold's lower half under 100) cannot give the shape's rows a legible
// height: the rows are cut to as many as keep a tile at least MIN_TILE_H tall (at least
// one row), the columns kept, so the page holds fewer cells and the rest go on further
// pages — never squashed tiles (whose label and "⋯" lost their 44 px target).
export const MIN_TILE_H = 72;
export function pinnedGrid({ width = 0, height = 0, viewWidth = 0, viewHeight = 0, dots = DOTS_H + PAD } = {}) {
  const s = pinnedShape({ width, height, viewWidth, viewHeight });
  const pageH = Math.max(0, height - dots);
  const fit = Math.floor((pageH - 2 * PAD + GAP) / (MIN_TILE_H + GAP));
  const rows = Math.max(1, Math.min(s.rows, fit));
  const tileW = Math.max(0, Math.floor((width - 2 * PAD - (s.cols - 1) * GAP) / s.cols));
  const tileH = Math.max(0, Math.floor((pageH - 2 * PAD - (rows - 1) * GAP) / rows));
  return { cols: s.cols, rows, size: s.cols * rows, tileW, tileH, pageW: width, pageH, gap: GAP, pad: PAD };
}

// After a re-grid (a rotation, a resize, another area): the page that keeps the tile
// that was first on the shown page in view.
export function pageKeeping(page, oldSize, newSize, n) {
  const first = Math.max(0, Math.floor(Number(page) || 0)) * Math.max(1, oldSize || 1);
  return clampPage(Math.floor(first / Math.max(1, newSize || 1)), n, Math.max(1, newSize || 1));
}

export { pageCount };
