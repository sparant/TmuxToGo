# Item 233, phases 7–9.2 (the Windows sidebar, the recents strip, one module, full verify): handoff

Branch `feat/tile-grid-233`, worktree `/workspace/webtmux-w-tilegrid233`, from be80c72 (phase 6).
Plan: `/workspace/webtmux-ios/plan-tile-grid-233.md`. Its boxes are not ticked here, because the plan is
in the app repo; see "Plan ledger" below. Not landed.

## Phase 7: the Windows sidebar on the module

**Module**

- `tile-grid-view.js`:
  - `TapItems`: the same press rules (the `Gesture` machine, one hold time, select-or-arm, a still
    hold keeps the hover, a held finger slides it, a tap on nothing disarms, a press outside or
    Escape disarms, a finger's outside press is spent) for items the grid does not lay out. The
    item under the finger comes from the DOM. Pointer Events. The sidebar uses it for session
    tabs, clipboard entries, captures and marks.
  - `TileGridView`:
    - `_watchOutside`: while an item is armed, a press outside the grid disarms it. A finger's
      press there is spent; Escape disarms too. The adapter's `outsideRoot()` (the panel around
      the grid, whose items decide for themselves) and `outsideKeeps(path)` (the item's "⋯"
      menu layer) are not outside.
    - A non-passive `touchmove` cancels the pan under a scrub, and a long press on a cell raises
      no context menu.
    - `outerPan`: a list that fits on one page leaves a slide along that axis to the column it
      sits in.
    - `clicks: false`: the cells' own buttons take a mouse's click.
    - `scrubNearest`: a list's scrub over the room between or under its rows looks at the nearest
      row, so the look does not drop out in the edge zone under the last row.
    - `anchor()`: an adapter hook naming the item a re-grid keeps in view (the row being
      renamed).
    - `reveal(id, smooth)`.
    - After a hold or a slide, the browser's click for that touch is cancelled
      (`cancelTapTail`). A tap's act now runs BEFORE its tail is cancelled, so a surface whose act
      is its cell's own `el.click()` is not eaten.
    - A press's look that was only the press (the preview clock) is named again at the hold.
      That is the tile's hint while held, which `verify-touch-no-tips` wanted (it also failed at
      be80c72).
- `tile-grid.js`:
  - `pageGrid` `shape: 'rows'` takes `colMin`: as many columns of at least colMin as fit, at most
    `cols`.
  - `listExtent(settings, width, sections, {headerH})`: the height that shows every row on one
    page.
  - `SURFACES.sidebar` is `cols: 2, colMin: 240, dotsBandY: 22, headerH: 24, outerPan: 'y',
    hover: false, clicks: false, keyTarget: 'window', scrubNearest: true`.

**Sidebar (`components/sidebar.js`)**

- Every window list (`renderWindowList`: the session view's list and each tree branch) is a
  stable `.window-tabs > .tgrid`. Lit never fills it. After every render, `_syncGrids()` keeps one
  `TileGridView` per list, keyed by session.
  - Sections: the session's windows (header = the session name, repeated on every page), then
    "Create New Windows": the "+" entries (`_plusEntry`, which arm then confirm) and "Add new
    start command" (`_plusAdd`, `data-add`, which selects on a tap).
  - Each cell is drawn with lit `render()` from `renderWindowRow` or the "+" templates. The cell
    carries `data-section`.
  - Item ids are the arm keys (`w\n<sess>\n<id>`, `p\n<sess>\n<i>`, `a\n<sess>`).
- `_sizeGrid`: the grid's height is what its rows need (`listExtent`), at most the room from its
  top to the bottom of the panel's VISIBLE scrolling box (never taller than the window), at least
  60% of that box, and never under 3 rows. A list that fits is one page with no dots; a longer one
  pages, with the dots beside. It re-sizes on every render and on every sidebar resize. It holds
  still while a name or command is being edited (the keyboard arriving would re-grid the row away
  from the field).
- A list just drawn opens on the page of the row you are on.
- `_showRow` (reveal, preview, the active row): it turns to the row's page at once, then the
  panel's own scroll brings the cell in (`revealInView`, nearest edge).
- `TapArm` is gone (`tap-arm.js`, `test/tap-arm.test.mjs`). One armed item for the whole panel:
  `_armedKey`, set through `_onArm(key, el, from)`. The other bindings forget theirs, and
  `_disarmAll()` / `_forgetArm()` clear them. `tapArming()` reads `_armedKey`.
- The grid adapter (`_gridAdapter`):
  - A hold or slide look is `_onArm` (outline, preview, hint, grip).
  - `select`, `confirm` and Enter are `_gridConfirm`, which runs the row's own click. That keeps
    the `closePanel` intent path of DESIGN § 2 unchanged: the full-screen list closes as before.
  - The grip and inputs are not the grid's press, and the row controls are `controlPress`.
  - Keys (arrows across pages, PageUp/PageDown, Enter) are taken on the window only in the region
    or full screen, with nothing in the panel focused. They go to the grid of the session shown.
- Drag: `onWinListDragOver` calls `dragEdge` (a page per entry at the list's ends), and
  `onDragEnd` calls `dragEnd`. `_dropIndexAt` reads the rows in `data-widx` order. Link-into-
  session is unchanged (`.window-tabs.link-into`, the session tabs' drops).
- The tree's captures and marks (`_placedGroup`) follow their session's grid. Each is named for
  its row (`.mtree[data-win][data-sess]`, `sidebar-copy.js renderTreeGroup`).
- CSS:
  - the old flex, subgrid and auto-fill rules for `.window-tabs` are gone;
  - rows fill their cells;
  - every placement uses the absolute time badge with `--tw` (`_fitTimeCols` groups by cell
    column, slot = widest time + 6 px);
  - a pending kill's bar runs along the row's foot;
  - the module's CSS is adopted (`TILE_GRID_CSS`).
- `_liftRename` skips the grid's scroller: the box to lift in is the panel's.

**PENDING:** every `sidebar-*` row is gone from `screenshots/harness/tilegrid-pending.js`. Only
recents (phase 8) is left.

**Drivers changed (harness)**

- `tilegrid-surfaces.js`: the sidebar reads its grid (`.window-tabs .tg-host`). The tiles are the
  cells in page/top/left order (the "+" entries page with the rows; only window rows have an id).
  The section is the header band of the cell's `data-section` on its page. `goPage` and
  `sabotage` read it too.
- `verify-hold-scrub.js`:
  - the in-page finger sends positioned `PointerEvent`s with its touches;
  - a move before the hold selects nothing and arms nothing (the list pages with the flick, Q6);
  - the edge zone turns a page;
  - rows are re-read on the shown page before the hold;
  - a row on another page counts as not shown.
- `hold-touch.js`, `verify-captures-hold.js`, `verify-clips-hold.js`: the same positioned pointer
  events.
- `verify-tap-arm.js`: `BREAK=1` now makes `_onArm` return at once.
- `verify-newcmd.js`: the "+" entries are one `.plus-row` cell each.
- `verify-panel-region.js`: a filtered row sits under the list's header band, inside the grid's
  8 px pad.
- `verify-sidebar-marks.js`: a window's group is found by `.mtree[data-win][data-sess]`.
- `verify-rename-keyboard.js`, `verify-rename-scroll.js`: the low row is the lowest row the
  grid's shown page shows.
- `verify-item-menu.js`: a "⋯" is picked on a grid's shown page, and a cell is scrolled in by its
  outer scroll only. Its tile part also failed at be80c72.
- `verify-full-panels.js`: Pinned's scroller is `.tg-scroller`. This failed since phase 4 and was
  not in that run.

**Node:** `test/tile-grid.test.mjs` covers `colMin` and `listExtent`. `test/tile-grid-view.test.mjs`
covers:

- the outside-press and Escape disarm;
- `outerPan` and `clicks: false`;
- the act-then-tail order;
- `TapItems` (tap, hold, keep, slide, arm and confirm, tap on nothing, slide before the hold);
- the re-grid anchor;
- `scrubNearest`.

**Runs (phase 7, single drivers in persistent playwright containers `p233-pw`…`p233-pw5`)**

- The 8 tilegrid drivers on sidebar-book and sidebar-propped all pass: layout 6, paging 12,
  headers 6, select 6, hover 4, scrub 10, edge 12, keys 8.
- The plan's 7.2 set: tap-arm 53/53, sidebar-grid 5/5, sidebar-sections 40/40, tap-confirms
  15/15, tap-empty-dismiss 24/24. hold-scrub: see the slot run.
- Every other driver that touches the sidebar's rows (38, `/workspace/.runs/p233-p7b-*.log` and
  reruns) is green after the fixes above, apart from those noted here. They include
  copybuffers, guards, panel-region, preview-glow, rename-scroll, rename-keyboard,
  sidebar-timeslot, captures-panel, full-panels, host-bridge, host-settings, newcmd,
  pins-reorder, double-tap, grip-webkit, touch-drag, touch-actions, sidebar-marks, split-view,
  ux6, recents-close, parse, preview-pin, capture-rename-filter, captures-hold, clips-hold and
  touch-no-tips.
- Failing at be80c72 too (checked on a build of that commit, `/workspace/.runs/p233-base-1.log`):
  - `verify-touch-no-tips` (fixed here, see above);
  - `verify-item-menu` tile part (driver fixed here);
  - `verify-ux5`, four spinner/connection checks, not touched by this item.
