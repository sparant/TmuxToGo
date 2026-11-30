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
//
// Item 233: the rules live in tile-grid.js now (pageGrid is the one grid rule for every
// tile surface); this module keeps its names and numbers by delegating.
import { pageGrid, pinnedShape, pageKeeping, pageCount, GAP, PAD, DOTS_H, MIN_TILE_H } from './tile-grid.js';

export { GAP, PAD, DOTS_H, MIN_TILE_H, pinnedShape, pageKeeping, pageCount };

// The page grid for an area: the shape (Exposé's adaptive 3×3 by the area), each cell's
// fixed size, the dots strip off the height. A SHORT AREA (the keyboard up) cuts the
// rows to as many as keep a tile at least MIN_TILE_H tall (at least one row), the columns
// kept, so the page holds fewer cells and the rest go on further pages — never squashed
// tiles. Returns what tileBox takes, plus the page size.
export function pinnedGrid({ width = 0, height = 0, viewWidth = 0, viewHeight = 0, dots = DOTS_H + PAD } = {}) {
  const g = pageGrid({ flow: 'x', shape: 'adaptive', grid: 3, dotsBand: dots }, { width, height, viewWidth, viewHeight });
  return { cols: g.cols, rows: g.rows, size: g.size, tileW: g.tileW, tileH: g.tileH, pageW: g.pageW, pageH: g.pageH, gap: g.gap, pad: g.pad };
}
