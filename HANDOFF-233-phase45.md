# Item 233, phases 4–5 (Pinned, then Last used, on the shared tile grid): handoff

Branch `feat/tile-grid-233`, worktree `/workspace/webtmux-w-tilegrid233`, from 8f13f13 (phases 1–3).
Plan: `/workspace/webtmux-ios-w-tilegrid233/plan-tile-grid-233.md` (its boxes are not ticked here: that
file is in the app worktree). Not landed.

## What changed

**Module (`tile-grid-view.js`, `tile-grid.js`)**, what the two surfaces needed:

- `dragEdge(x, y)` / `dragEnd()`: a drag held over the grid steps one page per entry into an end zone
  (EdgeStep). This replaces Pinned's 550 ms `PAGE_DWELL_MS` timer chain. The zone is the narrowest
  one (`EDGE_ZONE_MIN_PX`, 20 px). With no dwell any more, the scrub's 40 px zone turned the page
  under a drop aimed at the far side of an outer tile.
- Adapter hooks:
  - `keysOn()`: keys taken on the window count only while the surface is on top. A
    `keyTarget: 'window'` surface gets no tabindex, so a tap never takes the focus or the software
    keyboard off the terminal.
  - `controlPress(e)`: a cell's own control (`.tbtn`, `.work-age`, `.wt-more`) keeps its tap, but a
    hold, slide or flick that starts on it is still the grid's. A swipe that began on the time badge
    used to do nothing.
  - `laidOut()`: Pinned re-letterboxes its xterms after every layout.
- `pressing` / `cancelPress()`: a platform drag gives way to a scrub that already moved, and takes
  over one that did not.
- The keys walk from the shown page:
  - with no cursor, or one left on a page that was scrolled away from, the shown page's first tile
    is the base;
  - the first arrow only shows the cursor there;
  - PageUp and PageDown turn from the shown page.
- The same grid (axis, cols, rows) keeps the shown page number on new items or a reorder (Last
  used re-ranks on every pick). A new grid keeps the first tile in view, as before.
- Snap points are kept across layouts. A snap point removed during a smooth scroll ended the scroll
  where it was, so Last used's dot jump bounced back to page 0.
- The dots drag swallows the click that follows it by a timestamp (400 ms). It used a flag before:
  when the browser sent no click, the flag ate the next real tap on a dot.
- The flick also counts when a long slide is released fast:
  - ≥ `FLICK_SPEED` 0.4 px/ms over the last `FLICK_WINDOW_MS` 100 ms of moves;
  - lifted within 100 ms of the last move;
  - along the flow, `FLICK_PX` long.

  Under CDP (and on a loaded phone) a 280 px swipe takes over 300 ms. Gesture.move takes an optional
  `t`.
- `SURFACES.pinnedBar` now has pages, dots (`dotsBand` 20) and keys, as the drivers expect ("fixed
  pages with dots everywhere"). It has no flick: the bar pans natively and snap settles it.
- `dotsBandY`: the band beside y pages, where it costs each tile its width. Pinned's grid uses 22 px
  there (36 px under x pages), so the portrait phone's two columns still show a 20-character name.

**Pinned (`components/pip-overlay.js`)**:

- One `TileGridView` on `.tgrid` serves the docked bar (`pinnedBar`, `aspect` 1.5), the panel region
  and the full-screen grid (`pinnedGrid`, `dotsBand` 36).
- Each cell holds its window's `.ptile`, built in the cell and painted as before. A change of kind
  (bar ↔ grid) remakes the view, and its tiles are rebuilt.
- Gone:
  - `_measurePaged`, `_scrollToPage`, `_onScroll` and its 120 ms timer;
  - `_dots*` and the dots markup, `_placePaged`;
  - `_scrubEdge` and its 1500 ms guard;
  - `_pageTurn` / `PAGE_DWELL_MS`, the dead `.pages` / `.dots` CSS, and `_fullBox`.
- `page`, `pages`, `_grid`, `goPage` and `revealCurrent` delegate to the view.
- Drag-to-place:
  - `_dropIndexAt` and `_paintDrag` read the grid's tiles in order (`_gridTiles`);
  - dragover calls `dragEdge`;
  - a touch on a grid tile makes it not draggable for that touch (`_gridPointerDown`, which keeps
    iOS from lifting it on a long press).
- Corner boxes keep their own `_scrubDown` path, the hover and the frame click. Grid tiles skip
  those, because the grid does that work.

**Last used (`components/last-used-panel.js`)**:

- The same grid with `surfaceSettings('lastUsed')`: six tiles a page, the flick, the default 36 px
  dots band, which takes touches over 36 px as before.
- Removed: its own `_measure` / `_measureOverlay`, the dots markup, `_endSlide`, the `_panOf` and
  pager overrides, `_noClickUntil`, and the `.pages` / `.dots` CSS.
- Only the shown page and its neighbours have tiles: `onPage` → `_applyLive`, with the live range
  by index at the grid's page size.
- `mayReorder`'s order hold and the step picker's highlight stay. `stepHighlight` reveals the page
  after the grid has the order.
- Gained: the long-side flow (the tall book half pages down), the edge step and keys.

## PENDING

Every `pinned-*` and `last-*` row is gone from `screenshots/harness/tilegrid-pending.js`. What
remains there is Exposé, the Work Queue, the sidebar and recents (phases 6–8).

## Drivers changed (harness)

- `tilegrid-surfaces.js`:
  - READ, `goPage` and `sabotage` read a module surface (`.tg-host`): the `.tg-scroller`, the
    `.tg-cell` items sorted by `data-at`, and `.tg-dot` / `.tg-on`.
  - `BREAK=notap` also takes the pointer from a module scroller, since the module hit-tests by its
    layout model.
- `verify-tilegrid-paging.js`: `dot-drag` drags along the strip's long side. A y-flow surface's dots
  stand beside the pages; the driver assumed a horizontal strip.
- Long-side flow, with the module's markup (each check moves its swipes and drags along the flow):
  - `verify-pinned-grid.js` (new check: in portrait the pages go down, with the dots beside them);
  - `verify-panel-last-used.js` (new check: the pages follow the region's long side; the expected
    tileGrid takes the 36 px band off the right side);
  - `verify-host-overlays.js` (the Last used overlay);
  - `verify-pins-reorder.js`:
    - the cross-page drag is held at the end of the pages;
    - the within-page drop aims inside the tile's far quarter, clear of the edge zone.
- `BREAK` swaps moved to the new code: pinned-grid `shape` (in `tile-grid.js`), last-used
  `dotsdrag` / `tap`, preview-scrub `scrub`.
- Selectors only: `verify-preview-scrub.js` (scrub count and ring from the module),
  `verify-preview-reorder.js`, `verify-touch-drag.js`, `verify-grip-webkit.js`.

## Runs

Before the slot runs I ran single drivers in a persistent playwright container (`p233-pw`, which
stops itself after 4 h). That way, all eight tilegrid drivers came out green on the six Pinned and
Last used surfaces, and so did the existing drivers listed above.

| run | what | result |
|---|---|---|
| p233-p45-1 | node, go, the 8 tilegrid drivers, 22 Pinned / Last used / preview / bar drivers | EXIT=1: node 1927/0 and go ok. Tilegrid: layout 42/1 pending, paging 44/33, headers 19/6, select 39/0, hover 29/4, scrub 59/5, edge 47/31, keys 25/27 (passed/pending), 0 failed. Two real failures: `verify-pinned-hidden-tip` d (a control's mouseleave put the tile hint back after the grid's pointerleave took it down; fixed in c3f3059) and `verify-pinned-two-line` (the 36 px band beside portrait pages made the tiles 161 px wide, which clipped a 20-character name; fixed with `dotsBandY` 22 in 1276e7b). All other drivers passed. (Partway through, a local rebuild replaced `webtmux-test` in the worktree. From verify-pinned-live onward, run 1 drivers ran with the hint fix.) |
| p233-p45-2 | the same set at 1276e7b | **EXIT=0**: node 1928/0, go ok, the tilegrid matrix as run 1 (0 failed; the pending rows are only phases 6–8 surfaces), and all 22 other drivers green (pinned-grid 25, dismiss 56, expose-scrub 17, float 17, hidden-tip 15, live, place 39, two-line 23, preview-pin 14, preview-scrub 61, preview-slots 38, pins-reorder 40, panel-reveal 5, host-bridge 192, host-overlays 53, panel-last-used 109, flip 36, flip-slow 28, toggle 45, touch-drag 19, grip-webkit 18, preview-reorder 32). |

## For phase 6 (Exposé, the Work Queue)

- Use Pinned's pattern:
  - a stable container in the template, which Lit never fills;
  - `_ensureGrid()` in `updated()`;
  - `render(item, cell)` moves or builds the surface's element in the cell;
  - `removed()` tears it down.
- Keep `data-at` on the element for the drivers.
- Set `keyTarget: 'window'` with a `keysOn()`. Exposé already listens to keys in the capture phase.
  Drop that listener when it moves, or the arrows act twice.
- Watch for snap points under a smooth scroll: any layout during `goPage` is now safe (snaps are
  kept).

## Still in place on purpose

- Pinned's corner boxes (one tile each) keep `TileScrub` via `_scrubDown`. Phase 9's one-module test
  has to treat it: it either moves it to the module or allows it.
- `pinned-grid.js` and the pager functions of `last-used.js` are no longer used by these two
  surfaces. Their tests still pass, and phase 9 deletes them.
- Drivers outside this run that read the old bar or Last used markup were fixed where a grep found
  them (`.tiles[data-slot="bar"]`, `.bar .tiles`, `.pages`, `.dots`). The full verify in phase 9 is
  the real check.
