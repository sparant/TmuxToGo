# HANDOFF 274: a drag on the recents strip previewed at once instead of panning

Branch `fix/recents-drag-274` in `/workspace/webtmux-274`, from `integ/wave16-page` 31b3810. Page
only; no app change needed. Not merged, landed or pushed.

User (2026-12-03, phone): "The recents bar used to support tap drag on the phone to move the recents
bar and pan it around. It now immediately starts the hover/preview mode. It's supposed to enter that
after a continued pause, right?" Yes.

## Cause (bisected with git-archive copies, driver `verify-recents-drag.js`)

- Since 233 phase 8 (**a72e82a**, "The recents strip on the shared tile grid") the touch strip is a
  `TileGridView`, and its `Gesture.move` (resources/js/tile-grid.js) turned the first move past the
  slop into a **scrub**, which is a look (the preview, the tab marked, the hint) without any hold:
  - in **any direction** when the grid fits on one page: `panAxis` is `''`, so touch-action is
    `none` and "the scrub owns every move". A strip whose tabs fit (a wide phone pose, or few tabs:
    item 250 lets the tabs share the strip) previewed the tab under the finger on the first move;
  - **across** the pan axis on any strip: a drag that starts more down than across previewed too.
- Before a72e82a the strip used `TapItems` (keep), which ended the press at any move past the slop.
- Not 259 and not 250: the drag checks give the same result on 73916e3^ / 73916e3 (250) and
  b3d6f1c^ / 31b3810 (259). The hold timer itself was fine: `bindHold` and `clearHold` already
  cleared the timer on a move past the slop. The look came from the move, not from the timer.
  250 only made the one-page case more common (3 tabs and the "⋯" share a strip they fit).

| tree | drag checks (A: 700 px wide one page; B, C: 390 px several pages) |
|---|---|
| a72e82a^ (TapItems strip) | all drag checks pass (only grid-only checks n/a: no pages, no touch-action) |
| a72e82a, 73916e3^, 73916e3, b3d6f1c^ | A: the drag previews the tab while the finger is down; B/C: a drag more down than across previews |
| 31b3810 (base) | same, plus D (docked Pinned bar that fits): a slide across the tiles previews |

## Fix (7deb8f4)

- `Gesture` gets the option `slideScrubs`. The default is true, so the panels keep 233's
  slide-to-look. `verify-preview-scrub.js` book/laptop require it (the Pinned grid in the panel
  region: finger down on A, slide to B previews B).
- `SURFACES.recents` and `SURFACES.pinnedBar` (the bars) set `slideScrubs: false`. Before the hold, a
  move past the slop is `panning`. Along the bar the browser pans it; across the bar, or on a bar
  that fits, nothing happens. Either way the press ends. `TileGridView._onMove` already ends a
  panning press, and `clearHold` stops its timer. So once moved, no hold can start for that press.
- No new timers and no clock reads. 259's guarantee stands: a still press (finger within the slop)
  holds when its own timer fires, and after the hold the finger slides the look as before.
- `TileGridView._gestureSettings` passes `slideScrubs`. The change is mirrored to `bindata/static/js`.
- The Windows sidebar (tap-arm.js, item 251) is not on the tile grid. Its swipe already scrolls and
  never holds (`verify-sidebar-list.js`). The corner boxes' `TapItems` (restore) and the panels
  (Exposé, Pinned grid, Last used, Work Queue) are unchanged.

## Tests

- Unit (116500c): `test/tile-grid.test.mjs`: Gesture slideScrubs false (along, across, axis `''`:
  panning, no hold, the lift does nothing; within the slop the hold still scrubs; a tap selects; the
  panels' default still slides to look); SURFACES asserts the bars. `test/tile-grid-view.test.mjs`:
  the recents strip on one page and on several pages (drag along/across: the press ends, timer gone,
  no look even after waiting 2× the hold; a still hold enters and keeps; a tap selects); the docked
  Pinned bar that fits (the press look ends, no scrub look); a one-page panel still slides to look.
  Without the fix 5 tests fail; with it node is 2003/0.
- Driver `screenshots/harness/verify-recents-drag.js` (116500c), real CDP touches: A hosted 700×400
  cap 3 (one page), B 390×700 cap 3, C 390×700 cap 8 (several pages), D the docked Pinned bar with
  two tiles. Before (31b3810): 29/36 (7 FAIL). After: 36/36. BREAK=1 (Gesture's old move rule
  served): 29/36, the documented 7 fail.

## Runs

- `v274-bis2-*` (bisect, above); `v274-drv-base` 29/36; `v274-drv-fixed` 36/36 and BREAK=1 29/36.
- `v274-vp`: `verify-page.sh` with verify-recents-drag, verify-hold-scrub, verify-sidebar-list,
  verify-recents-tap, verify-recents-share, verify-recents-strip, verify-preview-scrub,
  verify-tilegrid-scrub, verify-tilegrid-edge, verify-tilegrid-select, verify-pinned-expose-scrub,
  verify-grid-flow, verify-touch-drag, plus the required verify-desktop-layout. **EXIT=0**: node
  2003/0, go ok, build ok; recents-drag 36/36, hold-scrub 51/51, sidebar-list 19/19, recents-tap
  46/46, recents-share 14/14, recents-strip 16/16, preview-scrub 61/61, tilegrid-scrub 54/54,
  tilegrid-edge 76/76, tilegrid-select 33/33, pinned-expose-scrub 17/17, grid-flow 24/24,
  touch-drag 19/19, desktop-layout 235/235.
- The bisect copies are in `/workspace/webtmux-274-bisect/` (not a worktree, safe to delete).

## Owed: app UI test on the phone simulator

Chromium's CDP touches are not WebKit's. Add to `WebtmuxUITests/RecentsStripUITests.swift`
(closed portrait, and opened/landscape where the tabs fit one page; recents cap 3):
1. press a tab and drag it sideways quickly (`press(forDuration: 0.05, thenDragTo:)`): no preview,
   no tab marked, no switch; with more tabs than fit, the strip scrolled;
2. the same drag, then hold the finger still for 1 s before the lift: no preview;
3. `press(forDuration: 0.6)` on a tab: the preview and the tab's hint show;
4. a tap switches.
Same as 1 to 3 on the docked Pinned bar with two pinned windows.

## Question for the user

Should the panels (Exposé, the Pinned grid in the region, Last used, the Work Queue) also lose the
slide-to-look (233: a slide across the pages, or any slide on a grid that fits, looks at once
without a hold)? It is kept here because `verify-preview-scrub.js` requires it for the Pinned grid
in the panel region. Flipping it would be one setting per surface.
