# Item 233, phase 6 (Exposé and the Work Queue on the shared tile grid): handoff

Branch `feat/tile-grid-233`, worktree `/workspace/webtmux-w-tilegrid233`, from 22f3add (phases 4–5).
Plan: `/workspace/webtmux-ios/plan-tile-grid-233.md`. Its boxes are not ticked here, because the plan is
in the app repo; see "Plan ledger" below. Not landed.

## What changed

**Exposé (`components/expose-overlay.js`)**:

- Every tile is a cell of one `TileGridView` on a stable `.tgrid` inside `.grid`. Lit never fills
  `.tgrid`. The settings are `surfaceSettings('expose' | 'workQueue', { grid: density, keyTarget:
  'adapter', dotsBandY: 22 })`. Exposé and the Work Queue now gain:
  - fixed pages along the overlay's long side, with dots;
  - the session's (or the Work Queue group's) header repeated on every page it reaches;
  - the hold-and-slide scrub on every header: the full header too, not only the compact one;
  - the mouse's hover preview in the panel region (Q4); still none in full screen;
  - the edge page step, the flick and the wheel.
- One section builder, `_sectionsFor(entries)`, covers both modes: sessions (captures after their
  window, "Captures" last) or queue groups, else one untitled list. `_renderHead` draws a band as
  `.tg-head.qhead` with `.qdot` (queue) / `.qname` / `.qn`, carrying `data-group`, or the classes
  `session` / `captures`. The two DOM copies of the section loop are gone.
- Tiles are kept by placement key across rebuilds. `_renderCell` builds a `.tile` once per cell
  (live xterm for the first 24, `<pre>` after) and sets `data-at`, `current` and `elsewhere`. The
  cell carries `data-section`.
- Gone:
  - the CSS grid rows (`100vh`, `layout`-keyed, region `--wt-ex-chrome`), `.qgroup` / `.qgrid`;
  - `_fitRows`, `COMPACT_MIN_ROW`, `_paintTilePan`, the `--tile-touch` variable;
  - the whole scrub binding (`_scrubDown` … `_scrubEnd`, `SCRUB_SWALLOW_MS`), `edgeScroll`,
    `_tileUnder`, `_tileEls`, `colsPerRow`;
  - the per-tile click / pointerdown / touchmove listeners and `revealInView`.
- The ring under a scrubbing finger is now `.tg-over > .tile::after`; the old `.scrub-over` is gone.
  The grid's own cursor and over outlines are switched off, because the tile draws `.tile.cursor`.
- Cursor: the grid's own (`view.cursor`, the placement key), remembered in `_cursorKey`.
  - `_rebuild` puts it back on the same placement, else on the current window's tile, else the first.
  - `_handleKey` sends arrows, PageUp/PageDown and Home/End to `view.navKey`. Enter, Escape,
    Backspace and the type-ahead stay Exposé's, and so does the filter field (↑/↓ from it →
    `navKey`).
  - In the panel region, before Exposé is tapped, it still takes the grid's own keys (nav + Enter)
    while no field or terminal holds the focus. Pinned and Last used do the same, and the keys
    driver needs it. Printable keys and Escape stay the terminal's until a tap.
- `hostFilterMove(delta)` moves by `delta` in reading order across pages. `hostFilterMoveRow(dir)`
  moves by `dir × grid.cols`. `hostFilterAccept` takes the cursor or the first tile.
  `hostFilterState().index` is the cursor's index in `_renderedKeys`. `stepEntries` is unchanged.
- `layout` (reflected) is now the grid as drawn (`view.grid` cols×rows), with `_shape()` used before
  the grid exists. The empty message is a reactive `_empty` drawn in place of `.tgrid`
  (`.grid.is-empty`). A grid coming back from empty lays out after Lit has shown it.
- `_measureKbd` and `updated()` (`_box` / `_kbd` changes) call `view.layout()`. The backdrop's
  `ResizeObserver` no longer watches `.grid`, because the view watches `.tgrid`.

**Module**:

- `tile-grid-view.js`:
  - `navKey(key)` is the cursor walk, shared with `_onKey`: start on the shown page, PageUp and
    PageDown turn the page.
  - `keyTarget: 'adapter'` means no key listener and no tabindex: the surface forwards keys itself.
- `tile-grid.js` `pageGrid`: `box.shapeBox` gives the box the adaptive shape is read from. Exposé
  passes its whole overlay (the backdrop, with `covered` = keyboard), while the pages are the
  container's. Without it, the propped region less the header (565×367) read as a small half (2×2)
  instead of 3×2, and the keyboard was counted twice: the backdrop is already padded by it.
- Node tests:
  - `tile-grid-view.test.mjs`: an adapter-keyed surface gets no listener, and `navKey` walks pages;
  - `tile-grid.test.mjs`: the `shapeBox` cases.

## PENDING

All `expose-*` and `queue-book` rows are gone from `screenshots/harness/tilegrid-pending.js`. What
remains is the sidebar (phase 7) and recents (phase 8).

## Drivers changed (harness)

- `tilegrid-surfaces.js`: READ, `goPage` and `sabotage` read Exposé's `.grid .tg-host`. A tile's
  section is the header band of its cell's `data-section` on the same page.
- `verify-expose-sections.js`, `verify-work-queue.js`, `verify-host-expose-filter.js`: a
  section is its first band (`.tg-head:not(.tg-cont)`) plus the cells of its key, in `data-at`
  order. "Loose" means cells with no titled section.
- `verify-expose-compact.js`: the reader measures the shown page.
  - "grid" is now `.tg-scroller`, and `area0` is the whole `.grid` (pages + dots).
  - Tiles are those whose cell is on the page, in `data-at` order. The full view's cursor tile is
    scaled, so the cell, not the tile, places it.
  - `perRow` and `fullRows` come from cell rectangles, and `area` is clipped on both axes.
  - `headH0` is the band above the first row plus the bottom pad, and `keys` is every tile in
    reading order.
  - `exTileAt` turns to the tile's page (`_view.goPage(p, false)`) instead of `scrollIntoView`.
  - `others(visible)` checks both axes, and `ringed` reads `.tg-over > .tile`.
  - Camera and sheet-target checks skip tiles on other pages.
  - desk-1400's "rows from the CSS" check is now "rows fill the page", and the Sort check compares
    every tile.
- `verify-pinned-expose-scrub.js`: the Exposé part asserts one page step at the end of the flow
  (exactly `extent` scrolled, no continuous scroll), with a tile of the next page previewed.
  `BREAK=edge` now serves `tile-grid-view.js` with `_edge` returning at once.

## Runs

Single drivers ran in the persistent container `p233-pw` (same worktree) first:

- the eight tilegrid drivers on expose-full / expose-book / expose-propped / queue-book: 0 failed,
  0 pending;
- expose-sections 9/9, work-queue 25/25, host-expose-filter 28/28, tmux-chords 21/21,
  swipe-order 13/13, pinned-expose-scrub 17/17;
- expose-compact: the region, small, phone, desk, tiles and desktiles parts green after the
  driver updates.

| run | what | result |
|---|---|---|
| p233-p6-1 | node, go, 48 drivers (`/workspace/.runs/p233-p6-verify.sh`): the 8 tilegrid drivers, the plan's phase-6 set, every other driver that opens Exposé, and the phase 4–5 Pinned / Last used set | EXIT=1. Node 1930/0, go ok, and 45 of the 48 drivers green: all 8 tilegrid drivers (0 failed; the only pending rows are sidebar and recents), every phase-6 driver and every Pinned / Last used driver. Three failures. **verify-panel-reveal** was real: every store change rebuilds Exposé, and `_layoutGrid` turned back to the cursor's page, undoing `revealCurrent`. **verify-view-items** was real: `element.click()` on a tile has no position, so the layout hit-test found nothing. **verify-host-settings** was the driver: it counted tiles per row by `offsetTop` of absolutely placed cells. All three fixed in e911e27. |
| p233-p6-2 | node, go, the 3 failed drivers + tilegrid select / keys / paging + the Exposé set again + tap-empty-dismiss, pinned-grid, panel-last-used (15; `/workspace/.runs/p233-p6-verify2.sh`) at e911e27 | **EXIT=0**: node 1930/0, go ok. host-settings 186, view-items 28, panel-reveal 5, select 39/0, keys 40 (12 pending), paging 64 (13 pending), expose-compact 105, expose-sections 9, work-queue 25, host-expose-filter 28, swipe-order 13, pinned-expose-scrub 17, tap-empty-dismiss 24, pinned-grid 25, panel-last-used 109. All pending rows are sidebar / recents. |

Fixes after run 1 (e911e27):

- `_layoutGrid` keeps the shown page when the tiles are the same (`_laidKeys`). It turns to the
  cursor only for a new view or a changed tile set (a filter, a membership change).
- `TileGridView._onClick`: a click with `detail === 0` selects the cell it was sent to
  (`_cellIdOf`), and a node test covers it.

The phone screenshots that `verify-help-overlay` writes into `screenshots/` are left untracked.

## Plan ledger (for `/workspace/webtmux-ios/plan-tile-grid-233.md`; not edited here)

- Tick 6.1, 6.2 and 6.3. The commits are 6765ea4 and e911e27, and p233-p6-2 is EXIT=0 on top of
  run 1's 45 green drivers.
- Status line: phases 0–6 done; 7 (sidebar), 8 (strip), 9 (one module, full verify, land) and
  10 (app) are open.
- 6.2 note: `hostFilter*` move the cursor across pages. The app's `exposeFilterMove` reaches
  `hostFilterMove`, so it needs no app change.
- Also tick 1.x–5.x, which earlier handoffs report done but never ticked.

## For phase 7 (the Windows sidebar): not started

- The rows are Lit templates (`renderWindowList` / `renderWindowRow`, `sidebar.js` ~2330) with
  rename inputs, kill bars, drag-reorder and link-into-session drop targets, tree indentation, the
  "+" row, and the Clipboard and Captures sections. The grid owns its cells imperatively. The likely
  path follows Pinned's and Exposé's pattern: a stable `.tgrid` per list, each cell rendered with
  Lit's `render(template, cell)` from `renderWindowRow`, and sections = sessions (the active
  `.session-tab` header today). Expect the drag/link handlers (`onWinListDragOver/Drop`) to move to
  the cells, plus `dragEdge`.
- `TapArm` (`tap-arm.js`) is replaced by the grid's Gesture:
  - tap mode `select-or-arm` with `selectsOnTap`;
  - `holdLift: 'keep'`;
  - its controls list becomes `controlPress`;
  - `onArm` / `onConfirm` / `onDisarm` become the adapter's `arm` / `confirm` / `disarm`;
  - `_armEl` and `_touchDrag` still need it.
- `SURFACES.sidebar` is already `flow: 'y'`, `shape: 'rows'`, `headers: true`. The region's
  two-column CSS grid becomes `shape: 'rows', cols: 2`.
- The `closePanel` intent path (DESIGN § 2) must stay untouched. A tap that closes the floating
  sidebar is one transition.
- The harness READ for the sidebar uses `.window-tabs .wrow > .window-tab` and `.session-tab.active`
  as headers. Change it to the grid's markup, as for Exposé.
