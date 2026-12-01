# Items 250, 251, 252: how the tile grids flow (page lane), handoff

Branch `feat/grid-flow-250`, worktree `/workspace/webtmux-250`, from `integ/wave13-page` 9c59f34.
Page only: no app change, no host-bridge change. Not landed, not merged.

## Commits

- `73916e3` Tile grids: recents tabs share the strip, the sidebar flows on, panels scroll freely (items 250-252)
- `c829923` Sidebar swipe scrolls, column edge step, a page turn keeps its target; drivers for items 250-252
- verify-expose-compact: a slide along Exposé's flow is the pages' pan (item 252)
- Last used keeps the pressed tile while a finger is down (item 252)
- HANDOFF-250.md

`git log 9c59f34..feat/grid-flow-250` lists them. bindata/static/js is synced (`make sync-assets` copy).

Files: `resources/js/tile-grid.js`, `resources/js/tile-grid-view.js`, `resources/js/touch-drag.js`,
`resources/js/components/sidebar.js`, `resources/js/components/toolbar.js` (one CSS rule),
`resources/js/components/last-used-panel.js`, and their bindata copies; tests
`test/tile-grid.test.mjs`, `test/tile-grid-view.test.mjs`; drivers under `screenshots/harness/`.
**`expose-overlay.js` is not touched** (the 249 lane's file): every Exposé change is in the shared
SURFACES table.

## 250: the recents tabs were too narrow. Cause found

The working theory was right, and it was the only cause. I measured it in the verify image, with
the hosted closed profile, the cap at 3 and 3 windows visited:

| strip | before (wave 12) | after |
|---|---|---|
| 700×400, strip 684 px | `cols 6`, 4 cells (3 tabs + "⋯") of **109 px**, 2 empty cells, names cut ("Server-logs…") | one page: 3 tabs of **206 px** + "⋯" 44 px, end to end, names whole |
| 370×640, strip 354 px | 3 tabs of 112 px on page 0, "⋯" alone on page 1 | the same (they already filled the page) |

`pageGrid` shape `'tabs'` with `tabMin` worked out `cols = floor(width / 104)` and gave each cell
1/cols of the page, however few items there were. So 3 tabs plus the "⋯" took 4 of 6 cells. The
phone CSS cap `.tab .wname { max-width: 11ch }` was **not** the cause: it applies only below 660 px,
and at 370 the names were narrower than 11ch anyway. It would still have cut a long name in a cell
that had room for it, so it no longer applies to grid tabs.

The fix:
- `pageGrid` takes the item `count`. TileGridView passes it, and only `'tabs'` reads it. When every
  item fits on one page, the drawn items share the whole width.
- `tailW` (recents: 44) keeps the last item, the "⋯", at its own width. `pageGrid` returns it as
  `lastW`, and `paginate` draws the last item that wide.
- With more items than fit, the strip pages as before.
- `:host([pans]) .tabs-grid .tab .wname { max-width: none }`.

**Recents paging: I left it as it was.** It still snaps, the dots show only while it moves, and
there is no flick. 250 did not need that changed: the strip pages only when there are more tabs
than fit.

## 251: the Windows sidebar flows on

The settings are `SURFACES.sidebar`: `pages: false, dots: false, flick: false` (`outerPan: 'y'` kept).

- **TileGridView with `pages: false`:** one page as long as its content along the flow. There are
  no page breaks, no repeated headers, no dots and no `data-paged`/`data-snap`.
- **`sidebar.js _sizeGrid`:** the list is as tall as all its rows (`listExtent`), so the panel's
  own column scrolls it. The rename guard (hold still while editing) is kept.
- **The user's follow-up:** "I can't swipe to scroll it because it tends to think I'm hovering on
  an item." Cause: wave 12's paged list had the flick on. With the flick on, TileGridView's
  `panAxis` is `''`, so touch-action is `none` and every move is the grid's (a slow slide is a
  look). With no pages, `panAxis` is `outerPan` (`pan-y`). A vertical move past the 10 px slop
  before the hold makes the `Gesture` state `panning`. That ends the press and clears its hold
  timer, and the column scrolls natively. This is what the pre-233 TapArm did (it cancelled its
  hold timer past the slop on a pan-y list). A list's press starts no look (`pressPreviews` is off
  for `holdLift: 'keep'`), so a swipe arms, previews, outlines and selects nothing. Node test and
  driver below.
- **Kept from 233** (none of it depends on pages): the tap rules (select-or-arm, "+" arm then
  confirm), hold = hover and still-lift keeps it, the hold-and-slide scrub, `scrubNearest`, two-up
  columns (`colMin` 240), headers, keys, the shared armed item, controls and grip, `anchor()`.
- **Changed because they depended on pages:**
  - **Edge step:** a held finger entering the end zone of the column's *visible* box scrolls the
    column by that box less a row, once per entry. It uses `EdgeStep` and no timer. The leading
    zone scrolls back. (`_edgeOuter`; the column comes from `adapter.outer()`, else the nearest
    scrolling ancestor.) A scrub can still reach rows beyond the screen.
  - **Keyboard cursor:** the row is brought in by the column (`onCursor` → `revealInView`).
  - **Touch drag of a row:** `touch-drag.js` passes through an unpaged grid's scroller, so the
    column under the drag scrolls. A paged grid still turns its own pages (`dragEdge`).

## 252: Exposé, Pinned, Last used, Work Queue scroll freely

The settings are `PANEL` (pinnedGrid, lastUsed, expose, workQueue) and `pinnedBar`:
`snap: false, flick: false`. They keep `pages: true` and `dots: true`.

- **No scroll-snap.** CSS snap now keys on `data-snap`, which is set only where pages snap (the
  recents strip). `data-paged` still marks "has pages".
- **The browser's own pan and momentum move the pages** (touch-action along the flow). A pan stops
  where it stops, part way between pages too.
- **Hold and slide:**
  - A slide *across* the flow before the hold is still a look at once.
  - A slide *along* it is the pan (verify-expose-compact updated).
  - The hold-and-slide scrub is unchanged.
- **Dots:**
  - Their size and place are unchanged.
  - The lit dot is the **nearest** page. It follows the scroll live (`_nearest` on scroll, and
    again on settle).
  - A tap on a dot squares its page, including the lit one when it rests part way.
  - A drag along the dots stays where it is let go (snapped strips still land on a page).
- **Edge pan while holding (and a drag held at an end, and a flick where one is on):** one step per
  zone entry, to the page **boundary ahead** (`pageStep`). From a boundary that is the next page.
  From part way (say 1.6 pages) it is page 2, not past it, so no part of a page is skipped. The
  leading zone goes to the boundary behind.
- **A page turn we start** (a dot, an edge step, a key) keeps the shown page at its target while it
  scrolls (`_goingTo`, cleared on settle or when a finger takes over). The dots do not walk back,
  and a key pressed mid-turn walks from the target page. Before this, a key pressed during a smooth
  turn started again from page 0.
- **Keyboard:** the cursor squares its page, even when that page is already the nearest one.
- **Last used fix (`last-used-panel.js`):**
  - The problem: Last used drops tiles off the live pages when the page turns. A held scrub that
    stepped two pages dropped the tile the touch started on. Its touchmoves then landed on a
    detached node that no listener sees, and the now-native pan scrolled under the scrub.
  - The fix: while a finger is down, `_applyLive` only adds tiles; the release trims them. With
    wave 12's flick (touch-action `none`) this could not show.

## Tests

- **node:** `node --test test/` 1939 pass, 0 fail. New tests:
  - `pageStep`;
  - `'tabs'` with `count`/`tailW`/`lastW` (the wave 12 numbers included);
  - free pages: rest at 1.4 / 1.6 pages with the dot lit, a dot squares, a re-layout keeps a
    part-way rest, a dots drag stays, edge and drag steps from part way;
  - a key during a page turn;
  - the sidebar: one page, no dots, column pan; a swipe from a row ends the press and its timer
    with nothing logged; the column edge step;
  - the recents strip still snaps and its tabs share the strip;
  - the SURFACES table.
  - Flick tests now pass `flick: true` explicitly: the setting still works.
- **go:** `go test ./...` passes (in golang:1.23.12, as verify-page.sh runs it).
- **New drivers:**
  - `verify-recents-share.js` (250): 700×400 and 370×640 hosted, cap 3 → 14/14.
    `BREAK=1` (the share rule cut) reproduces the wave 12 bug and fails 4 (tabs 109 px, names cut).
  - `verify-grid-flow.js` (251 + 252):
    - Exposé full, Pinned book, Last used propped and the Work Queue rest at 1.4 pages (scroll
      kept, dot 1 lit) and at 1.6 (dot 2). A tap on a tile of the part-shown page selects it, and
      a dot tap squares the page.
    - The sidebar (book, propped): no pages, dots or snap; the column scrolls the list; it rests
      where it is left; a slow pan rests.
    - A swipe starting on a row, quick and slow (finger resting 150 ms first), scrolls the column
      and hovers, arms, outlines or selects nothing, during the swipe or after.
    - `BREAK=snap` is wave 12's settings.
- **233 drivers updated:**
  - The tile-grid fixture knows each surface's `flow` (free, snap or continuous) and reads the
    sidebar's column.
  - `paging`: free surfaces get no-snap, a dots drag that stays and a slow pan that rests part way.
    The strip still gets snap and lands on a page. The sidebar is excluded (covered by grid-flow).
  - `headers`: the sidebar's header is drawn once above its rows.
  - `edge`: free surfaces also step from part way to the boundary ahead. The sidebar's column
    scrolls on and back by entry.
  - `keys`: the sidebar's cursor row is brought in.
  - `layout`: the sidebar is checked across the flow only.
  - `verify-pinned-grid`, `verify-panel-last-used`: a swipe moves freely, then a dot squares the
    page.
  - `verify-hold-scrub`: the sidebar's edge scrolls the column on.
  - `verify-expose-compact`: a slide along the flow pans.
- **Runs** (scratch batches in the prebuilt image, then the formal one):
  - Batch 1 (36 drivers on the first commit) found the fixes above.
  - Batch 2 (24 drivers): all passed except tilegrid-edge `last-*`, which the Last used fix
    resolved (debug run: the leading zone now steps back to page 1).
  - Formal run `g250-vp`: `worklist-tools/verify-page.sh` with node + go + build + 20 drivers.
    Marker `/workspace/.runs/g250-vp.exit`, log `/workspace/.runs/g250-vp.log`. Results below.
  - `g250-brk`: verify-grid-flow `BREAK=snap`. Marker `/workspace/.runs/g250-brk.exit`.


## iOS UI tests owed (not run: the VM is busy; do not use the ios tool from this lane)

Existing ones that touch these surfaces and should be re-run:
- `RecentsStripUITests/testTheRecentsBarReachesTheStripInEveryPoseWithOne` (250: tab widths changed)
- `KeyRowExtrasUITests/testTheRecentsStayOnPageOne` (250: the strip's pages)
- `PhoneBuildUITests/testHoldAndQuickTapsInADrawnStrip` (250)
- `PhoneBuildUITests/testATapOnASidebarRowLeavesTheKeyboardDown` (251)
- `PhoneBuildUITests/testFullWindowsByTapAndByPopout` (251)
- `PhoneBuildUITests/testFindWindowsFiltersInTheComposeBar` (251)
- `TapConfirmsUITests/testAPickInTheWindowsListThenFindKeepsTheListClosed` (251)
- `TapConfirmsUITests/testATerminalTapOverTheFloatingSidebarClosesItOnlyAndStaysClosed` (251)
- `RenameKeyboardUITests/testBookLowestWindowRowTakesATapAboveTheBand` (251: the list now runs
  on in the column)
- `SplitEntryKeyboardUITests/testSidebarShowingKeepsKeyboardDownFromClosed` and
  `testSidebarShowingKeepsKeyboardDownFromOpen` (251)
- `PhoneBuildUITests/testLastUsedTapFlipsToThePreviousWindow` (252: Last used's live tiles)
- `SwipeOrderUITests/testArrowsFollowTheLastPanelUsedWithTheNoteItsPinAndGoBack` (252)
- `WorkQueueUITests/testTheChooserOpensAndClosesTheWorkQueue` (252)
- `SplitLayoutUITests/testFindWindowsProppedExposeOnTopKeyboardBelow`,
  `ViewSceneUITests/testProppedFindWindowsKeepsExposeAsTheView` (252: Exposé)
- `ViewDescriptionUITests/testPinnedOnClosesTheSidebarInOpenLandscape`,
  `testProppedPinnedOneRaiseIsOneChange`, `testThePinnedBarsDockSurvivesARelaunch`,
  `ViewSceneUITests/testClosedPinnedReopensAfterThePageClosedIt` (252: Pinned)

New ones worth adding (real WKWebView touch, which the page drivers cannot prove):
- `SidebarFlowUITests/testASwipeOnAWindowRowScrollsTheListAndArmsNothing`: the user's complaint,
  on device-class touch, closed and book.
- `SidebarFlowUITests/testAHoldOnARowStillHoversItAndTheEdgeScrollsTheColumn`
- `GridFlowUITests/testExposeRestsOnAPartPageWithTheNearestDotLit`
- `GridFlowUITests/testPinnedGridPanStopsWhereItStopsAndADotSquaresThePage`
- `RecentsStripUITests/testThreeTabsFillTheBarInOpenLandscape` (cap 3, tab width ≥ (bar − ⋯) / 3,
  names unclipped)

## Open questions

1. **The hold time.** The sidebar uses the shared 300 ms (Q3); the pre-233 list used 450 ms. A
   swipe that rests more than 300 ms within 10 px before moving is still a hold, by design. If the
   phone still feels hovery after this build, 450 ms for lists only is a one-line setting
   (`holdMs` on `SURFACES.sidebar`). I left it at 300 because Q3 is the user's ruling.
2. **The flick.** It is off on every paged panel. The user's "a flick/pan stops where it stops"
   replaces Q6, and a native pan with momentum is the continuous flow asked for. The `flick`
   setting still works if a surface wants it back.
3. **On the 370 px phone with cap 3,** the 3 tabs fill page 0 and the "⋯" sits alone on page 1.
   Tabs plus "⋯" need 368 px against 346 px of room. To have the "⋯" on page 0 too, tabMin would
   go to about 96 px. Say if wanted.
4. **The Pinned docked bar** flows freely too (I read "pins" as covering it). Making it snap again
   is one setting.

## Results (at hand-off time)

- `g250-brk` (verify-grid-flow `BREAK=snap`, wave 12's settings): EXIT=1, 28 of 42 failed, as it
  should. Among the failures, the sidebar swipe arms and previews the row under the finger
  (`armed w dev @1, preview @1`) and the column does not scroll. That is the user's complaint
  reproduced, and this branch clears it.
- `g250-vp` (formal verify-page.sh) was still running when I handed off:
  - node: 1939 pass / 0 fail.
  - go: ok. build: ok.
  - verify-recents-share: 14/14.
  - verify-grid-flow: 42/42.
  - verify-tilegrid-paging: 65/65.
  - The other 17 drivers are pending. Read `/workspace/.runs/g250-vp.log` once
    `/workspace/.runs/g250-vp.exit` exists. Every one of them passed in the scratch batches, except
    tilegrid-edge `last-*`, which was fixed after them and passed in a targeted debug run.

## Formal verify (lead, 2026-12-01)
`g250-vp` (worklist-tools/verify-page.sh, prebuilt image) finished EXIT=0: node, go, build and all 20 drivers green, including verify-recents-share 14/14, verify-grid-flow 42/42, verify-tilegrid-edge 82/82 and the pinned bar 19/19.

## 251 second pass (2026-12-01): the Windows sidebar is its own list again

**Why.** The user: "did something change in the desktop version of the windows sidebar? i used to
see the entire window name and now i see fixed width and ... after that ... i thought we had
restored the windows sidebar to be the version we liked." A second report, on wave 13's page
9c59f34: "the windows 'claude-editors (cont.)' was flowing into the captures and clipboard
sections making everything unusable as it's all overlapped."

**Cause.** `402151c` (item 233 phase 7) put the sidebar's window lists on the tile grid. Rows
became fixed cells in up to 2 columns of `colMin` 240 px, with the names ellipsized. On the
desktop the grid's pages, and their repeated "(cont.)" header, drew past the Windows section
over Captures and Clipboard. The first pass of 251 (`73916e3`, `c829923`) only took the paging
off. That ended the overlap but kept the cut cells.

Commits: `b2b66f2` (code, tests, drivers) and the commit after it (this section).

### What was restored (pre-402151c, from `402151c^`)

- `resources/js/components/sidebar.js`: the whole file as it was at `402151c^`. That brings back
  the `.window-tabs > .wrow` list (the desktop's one-column subgrid list with full,
  wrapping names; the panel region's own 1–2 column CSS grid as before), `renderPlusRow`, and
  `TapArm` for every touch item in the panel (rows, session tabs, "+", clipboard entries,
  captures and marks), as before 233. No sidebar code uses `TileGridView` or `TapItems` any more.
- `resources/js/tap-arm.js` (deleted by 402151c) is back, with two changes:
  - **The list rules.** The rules it took from `tap-hover.js` / `hold-scrub.js` (deleted by 233
    phase 9.1) are now in the file: `isTap`, `stripTapAction`, `classifyPress`,
    `selectTapAction` and `scrollParent`. The hold time is `LIST_HOLD_MS` = **450 ms**, the
    pre-233 list's (open question 1 above: it was 300 under 233).
  - **The edge scroll.** The frame-by-frame rAF edge auto-scroll is replaced by
    `listEdgeStep`. It makes one step per entry into the edge zone (tile-grid.js `EdgeStep`),
    and the step is the visible box less a row. There is no timer (DESIGN: nothing changes the
    view on a timer).
- `test/tap-arm.test.mjs` is back, with 3 new tests: a swipe from a row is not
  preventDefaulted and arms nothing; 450 ms; `listEdgeStep`.
- Drivers back at `402151c^`: `verify-tap-arm.js`, `verify-panel-region.js`,
  `verify-rename-keyboard.js`, `verify-rename-scroll.js`, `verify-sidebar-marks.js`.
- `verify-hold-scrub.js`: the stronger pre-233 check is back ("moving before the hold is left to
  the browser (touchmove not cancelled, nothing armed)"). The later changes (item 240, the
  recents strip) are kept.

### Later sidebar changes, checked one by one

`git diff 402151c HEAD -- resources/js/components/sidebar.js` is 19 lines:

- **a5221d8, Services group (106):** re-applied. It was on a parallel branch, so it was *not*
  in `402151c^`. The import plus `${this._shows('windows') ? renderServicesGroup(this) : ''}`.
- **f4e5fb3, header colour:** not needed. It changed only the grid's `.tgrid .tg-head`; the old
  list's headers already use `#8aa4cc`.
- **73916e3, `_sizeGrid` pages:false / `onCursor`:** 233 grid plumbing. Dropped with the grid.
- **`sidebar-copy.js`:** left as it is at HEAD. That keeps the 231 capture pin and the
  `renderTreeGroup({win, sess})` signature, whose defaults keep the old call working.

### Tile grid

- `SURFACES.sidebar` is removed from `tile-grid.js`, with a comment citing the user's 12-01
  words. `selectsOnTap` stays: the sidebar imports it.
- The binding's `shape: 'rows'`, `pages: false`, `outerPan` and `_edgeOuter` stay as settings.
  No surface uses them now. They are tested as `ROWS_LIST` in `test/tile-grid-view.test.mjs`
  and `test/tile-grid.test.mjs` (the former `kind: 'sidebar'` tests).
- `test/tile-grid-one-module.test.mjs`:
  - It exempts **only** `tap-arm.js`, and only from the "a second press machine" rule. The head
    comment quotes the user's 12-01 words.
  - Every other rule still applies to tap-arm.js, including the no-edge-auto-scroll rule.
  - "The old copies are gone" no longer lists tap-arm.js.
  - A new test checks that tap-arm.js is imported by `components/sidebar.js` alone.
- `tilegrid-surfaces.js` no longer has the `sidebar-book` / `sidebar-propped` surfaces, so the 8
  tile-grid drivers no longer cover the sidebar.
- `verify-grid-flow.js` now covers 252 only. Its sidebar swipe checks moved to
  `verify-sidebar-list.js`, on the restored list.
- 250 (recents) and 252 (Exposé / Pinned / Last used) are untouched.

### New drivers

- **`verify-sidebar-list.js`** (19 checks):
  - Desktop 1280×800: the sidebar's own list (no `.tg-*`, no "(cont.)"). A 52-character name
    is shown in full: it wraps to 2 lines, and nothing in the row is clipped or ellipsized. The
    rows are as wide as the list.
  - Touch, closed floating and book region:
    - A quick and a slow swipe from a row scroll the list, and hover, arm or select nothing.
    - A hold arms the row; a tap then switches to it.
  - `BREAK=grid` (402151c's 240 px ellipsized cells, plus touch-action none) fails 5: the full
    name, and all 4 swipe-scrolls.
- **`verify-sidebar-sections-overlap.js`** (39 checks):
  - Setup: desktop 1280×800 and 1280×640, a session of 26 windows plus dev / ops / scratch, 5
    captures and 3 clipboard buffers, in the session view and the tree.
  - Each section's box is the union of its parts, each clipped by its overflow ancestors.
  - The Windows, Captures and Clipboard boxes do not intersect, and they come in that order.
  - There is no "(cont.)".
  - Each heading, scrolled into view, is what `elementFromPoint` hits.

### Tests

- **node:** `node --test test/` 1954 pass, 0 fail.
- **Restored tree, scratch runs in the prebuilt image:**
  - verify-sidebar-list 19/19, verify-sidebar-sections-overlap 39/39.
  - verify-tap-arm 53/53, verify-hold-scrub 49/49.
  - A 31-driver batch (`g251b-b3`, results below): the touched sidebar drivers, the 8
    tile-grid drivers, grid-flow, recents-share, phone-width and chrome-themes.
- **Against the old pages** (git archive copies in `/workspace/webtmux-251cmp/<sha>`, the same
  new drivers):
  - **9c59f34:** overlap fails 9 of 39. In the session view at 1280×800, the Windows box runs
    to y 2312 over Captures (838–1300) and Clipboard (1318–1967). A click on the Captures and on
    the Clipboard heading hits a `window-tab`. There are 2–4 "(cont.)" headers. sidebar-list
    fails 11 of 19 (cut names; every swipe arms and previews and does not scroll).
  - **b55aec1 (first pass):** overlap 39/39, since the first pass's pages:false already ended
    it. sidebar-list fails 3 (the name cut 430 > 245 px with an ellipsis, cells not
    full width).
- **Formal run:** `g251b-vp`, `worklist-tools/verify-page.sh` with node, go, build and 20 drivers (the sidebar ones, grid-flow, recents-share, 5 tile-grid drivers, and the restored panel-region, rename, marks, item-menu, newcmd, captures/clips-hold and services drivers). Marker `/workspace/.runs/g251b-vp.exit`, log `/workspace/.runs/g251b-vp.log`. It was still running at hand-off: read the log once the marker exists.

### iOS UI tests owed (not run from this lane)

Re-run, since the sidebar's list and touch binding changed back:
- `PhoneBuildUITests/testATapOnASidebarRowLeavesTheKeyboardDown`
- `PhoneBuildUITests/testFullWindowsByTapAndByPopout`
- `PhoneBuildUITests/testFindWindowsFiltersInTheComposeBar`
- `TapConfirmsUITests/testAPickInTheWindowsListThenFindKeepsTheListClosed`
- `TapConfirmsUITests/testATerminalTapOverTheFloatingSidebarClosesItOnlyAndStaysClosed`
- `RenameKeyboardUITests/testBookLowestWindowRowTakesATapAboveTheBand`
- `SplitEntryKeyboardUITests/testSidebarShowingKeepsKeyboardDownFromClosed`
- `SplitEntryKeyboardUITests/testSidebarShowingKeepsKeyboardDownFromOpen`

New, worth adding (real WKWebView touch):
- `SidebarFlowUITests/testASwipeOnAWindowRowScrollsTheListAndArmsNothing` (closed and book)
- `SidebarFlowUITests/testAHoldOnARowStillHoversIt` (450 ms)
- `SidebarFlowUITests/testAHeldFingerAtTheListEdgeStepsTheListOnce`

The 250 / 252 tests listed above are unchanged by this pass.

### Open

- **Hold time.** It is 450 ms for the sidebar (pre-233) against 300 ms on the tile grid (Q3).
  It is one constant, `LIST_HOLD_MS` in tap-arm.js.
- **The edge.** Before 233 a held finger at the list's end scrolled it continuously. Now it is
  one step per entry into the zone, because of the no-timers rule. The pre-233 feel is otherwise
  kept.
- **Panel-region names.** In the book/propped panel region the names are on one line with an
  ellipsis. That is the pre-233 design (8fc9ab7, `verify-sidebar-grid`), and the user's
  complaint was about the desktop. Say if the region should wrap too.
- **Cleanup.** `/workspace/webtmux-251cmp/` holds the two comparison trees. It can be deleted
  (rm -rf is not allowed from this lane).
