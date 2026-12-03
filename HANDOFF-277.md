# HANDOFF 277: hold, then slide to look, on every tile-grid surface

Branch `feat/hold-then-scrub-277` in `/workspace/webtmux-277`, from `integ/wave16-page` bcf940e.
Page only; no app change needed. Not merged, landed or pushed.

The user (2026-12-03), asked whether the panels should also wait for a hold: "Yes. They might be
just scrolling the panel around. There should be a pause before beginning to show previews on a
tap hold. But once showing previews they should be able to scroll and pan the page to continue to
show previews without additional hold." And, on "without additional hold": "Without additional
pause time I mean."

## The rule as built (one rule, no per-surface option)

For a touch on any tile-grid surface: Exposé, the Pinned grid in the panel region or full screen,
Last used, the Work Queue, the recents strip and the docked Pinned bar. The Pinned corner tiles
(`TapItems` restore) follow it too.

1. **The press** asks for the tile's capture (`preview.prime` → `HoverPreview.prime`). It shows
   nothing.
2. **A move past the slop before the hold** (10 px, any direction) ends the press. It is `panning`:
   along the pan axis the browser scrolls the surface; across it, or on a grid that fits, nothing
   happens. The hold timer is stopped, and no hold or look can start for that press, even if the
   finger then stays still.
3. **A still press for the hold time (300 ms)** starts preview mode when its own timer fires (item
   259 unchanged). The tile under the finger is previewed.
4. **In preview mode**, every move looks at the tile under the finger on that same move. Each look
   is `immediate`, so there is no enter dwell (windows, captures, marks or clips), and none after a
   page turn either. The edge zones turn pages (item 222's EdgeStep), one per zone entry, while the
   look goes on. No second hold.
5. **The lift** ends the look (LIFT_SELECTS false; the recents strip's still hold keeps its hover:
   `holdLift: 'keep'`, unchanged).
6. **A tap** (lifted within the slop before the hold) selects, as before.

No surface differs. 274's `slideScrubs` option is gone, and so is 233's slide-to-look: a slide
across the pan axis, or any slide on a grid that fits, used to look at once. The Gesture's flick is
gone too. It had been off on every surface since 252, and once a move before the hold pans it can
no longer happen. The pure `flickIntent` / `slideIntent` stay, because last-used.js and its tests
use them.

### Found on the way: the press's look came before the hold

Until now the press itself started the tile's look ("the preview's clock"). The preview appeared at
HoverPreview's 220 ms enter dwell, 80 ms before the 300 ms hold. A finger lifted between the two was
then a tap, and it switched to the window it had just shown. `verify-recents-drag.js` D hit this on
base (`held ; …`). The press now only primes. The hold's immediate `enter` reuses the primed request
(within REQUEST_TRUST_MS), so the hold's preview still draws as soon as the frame is in.

## Commits

- 63613df tests: node (Gesture, view, TapItems) and drivers for the move rule.
- ba023b7 fix: the one move rule; slideScrubs, the slide-to-look and the flick removed; immediate
  looks in preview mode through Exposé, the Pinned overlay, Last used and the recents strip.
- 41908a7 tests: nothing before the hold itself (240 ms read), the press primes; drag-along fixes.
- 7768221 fix: the press primes; nothing previews before the hold.
- (this file)

Files: `resources/js/tile-grid.js` (Gesture, SURFACES), `tile-grid-view.js` (TileGridView,
TapItems), `hover-preview.js` (prime), `components/{expose-overlay,pip-overlay,last-used-panel,
toolbar}.js` (prime and immediate), mirrored to `bindata/static/js`. Drivers:
`verify-tilegrid-scrub.js`, `verify-tilegrid-edge.js`, `verify-preview-scrub.js`,
`verify-recents-drag.js`, and `verify-grid-flow.js` (its BREAK string, which has no flick now).

## Tests

- Node: `test/tile-grid.test.mjs` covers Gesture item 277: before the hold, a pan on every axis and
  every surface's settings; within the slop, a tap or a hold; in preview mode every move keeps
  looking and the edges step; no slideScrubs or flick. `test/tile-grid-view.test.mjs` covers the
  view's drag before the hold on a paged panel, a panel that fits, the recents strip and the docked
  bar (no look, press over, timer gone), and after the hold every move onto another tile looks at it
  on that move (`immediate`), including across an edge page turn. It also covers TapItems corners and
  that the press primes. `test/hover-preview.test.mjs` checks that prime asks and shows nothing, and
  that the hold reuses the request. The new tests run against the base code (a git-archive copy):
  11 fail before the first fix. Full suite after: see Runs.
- Drivers, real CDP touches. Before = base code with the new drivers, in
  `/workspace/webtmux-277-before`; after = 7768221, in `/workspace/webtmux-277-after`. Both are
  git-archive copies, not worktrees, and safe to delete. See Runs for counts.
  - `verify-tilegrid-scrub.js`, all 11 surfaces: nothing-before-the-hold (240 ms),
    drag-along-before-hold-scrolls-no-preview, drag-across-before-hold-no-preview, hold-previews,
    slide-follows, lift-restores, first-move-switches (the next tile's preview is read right after
    the first move over it, with no wait), still-hold-lift.
  - `verify-tilegrid-edge.js`, all surfaces: the existing page-step checks plus
    after-turn-looks-on-first-move (after the edge turned the page, the still-held finger slides onto
    a tile of the new page and it is the preview on arrival).
  - `verify-preview-scrub.js`: book and laptop (the Pinned grid in the panel region) no longer
    require slide-to-look without a hold. Step 0 now checks that a slide with no hold previews
    nothing, starts no scrub and chooses nothing. Every scenario holds first.
  - `verify-recents-drag.js`: on the strip (A/B/C), held, a slide onto the next tab previews it on
    the first move over it, and the lift ends it. The same on the docked Pinned bar (D). Its BREAK
    serves the old slide-to-look.
  - Tap selects: `verify-tilegrid-select.js` (all surfaces), unchanged.
  - `verify-hold-scrub.js` and `verify-pinned-expose-scrub.js` are unchanged: they already hold
    before sliding.

## Runs

- Node: `node --test test/` 2011/0 on 7768221. The new tests on the base code: 11 fail.
- `v277-before2`, base code with the final drivers (`/workspace/webtmux-277-before`): **33 FAIL**.
  - tilegrid-scrub 68/86. nothing-before-the-hold fails on the 9 panel and bar tile surfaces (the
    press look at 220 ms); drag-across-before-hold fails on the 9 panels (233's slide-to-look).
  - tilegrid-edge 77/87. after-turn-looks-on-first-move fails on all 10 tile surfaces: after the
    turn the look waited for the enter dwell.
  - preview-scrub 63/67. book and laptop step 0: a slide with no hold previewed and scrubbed.
  - recents-drag 42/43. D: the still press's lift switched to the tile its press look showed.
- `v277-after2`, 7768221 (`/workspace/webtmux-277-after`): **all pass**. tilegrid-scrub 86/86,
  tilegrid-edge 87/87, preview-scrub 67/67, recents-drag 43/43.
- An earlier after-run (`v277-after`, before the prime commit) once failed recents in tilegrid-edge:
  the strip started 3 pages on, at page 4. It did not recur in `v277-after2`. Watch for it.
- `v277-vp`: `verify-page.sh` with 39 named drivers (every verify-tilegrid-*, verify-recents-*,
  verify-pinned-*, preview-scrub, hold-scrub, sidebar-list, grid-flow, touch-drag, captures-hold,
  clips-hold, pip-tile-tip, panel-last-used, work-queue, expose-compact) plus the required
  verify-desktop-layout. Marker `/workspace/.runs/v277-vp.exit`, log `/workspace/.runs/v277-vp.log`.

## Owed: app UI tests on the phone simulator

Chromium's CDP touches are not WebKit's, so the app's UI tests should cover each surface in its
usual pose:

- `RecentsStripUITests` (closed portrait, recents cap 8);
- `WorkQueueUITests` (Work Queue in the region);
- an Exposé, Pinned and Last used case in the book or propped pose. `SplitLayoutUITests`, or a new
  `HoldThenScrubUITests` driving `showPanel` for each.

For each surface:

1. **Drag before the hold:** `press(forDuration: 0.05, thenDragTo:)` along the flow. The surface
   scrolled; no preview (the region has no `previewing` label); no switch. Then the same drag with
   the finger held still for 1 s before the lift: still no preview.
2. **Drag across before the hold:** onto the next tile across, or off a bar. No preview.
3. **Still hold:** `press(forDuration: 0.6)` on a tile. The preview shows, and the lift ends it
   (tiles) or keeps the hover (recents).
4. **Hold, then slide:** `press(forDuration: 0.5, thenDragTo:)` from tile A to tile B with no pause
   at B. B's preview is up while the finger is down (the region's label names B). It is the shot
   taken at once, not after a wait.
5. **Hold, slide to the edge:** the page turns (the dots move) and a tile of the new page previews
   without lifting.
6. **A short press under the hold** (`press(forDuration: 0.25)`): it acts as a tap (it switches). No
   preview showed first.
7. **A tap** switches.

On the iPhone, check 1 and check 4 matter most: WebKit's touch-action and its long-press callout
are where the CDP model could differ.

## Notes

- One rule for all surfaces. Nothing differs per surface except what was already per-surface:
  holdLift (the strip keeps its hover after a still hold) and scrubNearest (the strip's gaps look at
  the nearest tab).
- No new timers. The hold's own timer is still the only one (259). Item 274's owed
  RecentsStripUITests cases are folded into the list above.
