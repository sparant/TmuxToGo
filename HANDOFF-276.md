# HANDOFF 276: the chosen Pinned page through the app's real pose change

Branch `fix/pose-keeps-page-276` in `/workspace/webtmux-276`, from `integ/wave16-page` 5d9c8de.
Page only. Not merged, landed or pushed.

## Summary

Item 263's rule ("a re-grid keeps the tile the page was chosen by") was right, but the app's pose
change never reaches it as re-grids of one grid. The UI test's pose goes **book → closed → turned
while closed → propped** (the control helper never turns a partly folded Duo, item 207), and
outside a split pose the app shows Pinned as the **docked pinned bar**. The pinned overlay makes a
**new TileGridView** whenever the grid's kind changes (region grid ↔ bar). Each new view opened on
page 1, so the chosen page was gone before the propped region arrived. A second, smaller cause
showed once that was fixed: the browser **clamps the bar's scroll** when the window gets wider,
before the ResizeObserver re-lays the bar. The scroll's settle then turned the page to where the
clamp left it, so the page was chosen again by a tile the person never chose.

**The app's UI test also expects the wrong tile, and this fix does not make it pass.** See
"The app test" below. The app sends nothing wrong.

## The app's real sequence (evidence)

From u270d (`/workspace/webtmux-ios-270/.build/ui-results/20261203-094259/`):

- `control.log`: `/pose fold=half orient=portrait` (book). Then for the propped pose:
  `ios duo closed`, then `ios duo pose landscape-left half` ("not rotating while partly folded
  (item 207): closed -> orient -> fold").
- `test.log`: after the dot tap, the interface orientation goes Portrait, Landscape Right,
  Landscape Left, Portrait.
- The bridge at the failure: `kbRec … restored after full/bottomStrip 669x951 to split/panelStrip`.
  So the last two layouts were full/bottomStrip 669×951 (no region), then split with the region.
- The app's own fields per pose (ConfigurationMatrixUITests bridge dumps, w13): book
  `win=951x669 region=495,0,371,669 hinge=455,0,40,669`; closed `win=466x678` and `678x466`, no
  region; propped full `669x951`, no region; propped split `region=0,495,585,455`.
- `ViewSceneCompute.panelFrames`: outside a split pose, `pinned` is `docked`/`float`, and is shown
  when `pinnedBar.shown` (default true). So in closed the page gets Pinned as the docked bar.
- Each layout reaches the page as a web-view size change plus one view message carrying the
  profile (`ViewWriter`, `viewWithProfile`). The two can come in either order.

Page side: `pip-overlay.js _ensureGrid` destroys the view and makes a new one when
`_viewKind` changes ('grid' in a region, 'bar' docked). `TileGridView.layout()` opened a view's
first grid on page 0.

Diagnostic log (instrumented `_turned`, scratch tree `/workspace/webtmux-276-diag`), after the
first fix, dot 3 (pin 9), Chromium:

```
closed        bar 1x1  page 8  keep pin 9   (opened on the kept tile: first fix works)
closedTurned  bar 2x1  page 3  keep pin 8   ← "turn 8->7 sl=2396 ext=326 _nearest<_onScroll"
```

The bar's scroller went from 326 to 538 px wide before the re-grid. The browser clamped
scrollLeft 2608 to the new maximum, 2934 − 538 = 2396. The scroll handler read page 7 (2396/326)
and turned there. The old region grid also logged `turn 2->0 … _nearest<_settled<tick` after it was
destroyed: its settle tick was still running.

### Why 263's driver passed

263's pose case goes book → propped directly, with the window size and then the region. That is
one view through two re-grids. It never goes through closed, so the view is never remade. Its
book region (464 px) gives a 2×3 grid, where dot 2 is pins 7–9. The app's region is 371 px, which
gives a 2×2 grid with 3 pages.

## Fix

`resources/js/tile-grid-view.js` and `components/pip-overlay.js` (synced to `bindata/static/js`):

1. **A remade view opens on the chosen page** (ae5ca30). `TileGridView.chosen` returns the tile
   the shown page was chosen by. `settings.keep` seeds it. A grid with no tiles before it (the
   first grid, or one after an empty grid) opens on that tile's page. An empty grid (a hidden
   panel) keeps the tile for when its tiles come back. `pip-overlay._ensureGrid` passes the
   destroyed view's `chosen` to the new view.
2. **A clamped scroll does not choose again** (deb31fc). `layout()` records the scroller box it
   laid out for. A scroll that arrives while the box differs from it is the browser clamping
   before the re-grid. `_nearest` then re-lays the grid first, which keeps the chosen tile's page
   and scrolls there, and only then reads the nearest page. A destroyed view (`_dead`, its settle
   stopped) turns nothing.

There are no timers. Every decision comes from state: the chosen tile and the measured box.

## Tests

- **New driver `screenshots/harness/verify-pose-keeps-page.js`, 18 checks.** It runs in Chromium
  and in WebKit. It replays the app's sizes and views, book → closed (bar) → closed turned →
  propped full (bar) → propped region, with each step applied in both orders (size first, view
  first) and waited for as state. It does this for dot 2 (pins 5–8, chosen by pin 5) and dot 3
  (pin 9). It also runs the direct book → propped as a control.
- **Node tests** (`test/tile-grid-view.test.mjs`), 3 new:
  - a view made with `keep` opens on that tile's page, and passes it on;
  - an empty grid keeps the chosen tile;
  - a scroll clamped by a grown box keeps the chosen page.

  The first two fail on 5d9c8de. The third fails on ae5ca30 (only the first fix applied). All pass
  on deb31fc. Whole suite: **2006 pass, 0 fail**.

### Before / after: verify-pose-keeps-page.js

| Tree | Run | Result |
|---|---|---|
| base 5d9c8de + driver | `v276-base` | **10/18**: all 8 through-closed checks fail (page 0 every time, both browsers, both orders); the 8 direct checks and both no-error checks pass |
| ae5ca30 (first fix only) | `v276-vp` | **15/18**: dot 2 passes; 3 of 4 dot-3 checks fail (pin 9 → page 1, the clamp) |
| deb31fc | diag tree, then `v276-vp2` | **18/18** |

## The app test (not changed: app repo)

`PinnedRegionUITests/testPoseChangeKeepsTheChosenPinnedPage` asserts **pin 7** after the pose. On
the device the book grid is 2×2 (screenshot `pinned-book-page2.png`: dot 2 shows wtpin-05…08), so
the page was chosen by **pin 5**. The propped grid holds 6 per page: 2 dots, and pin 7's label sits
at x 603 = page 2's first tile. Pin 5 is on page 1 there, so keeping the chosen tile shows page 1,
and pin 7 is off it. That holds on the base (a remade view opens on page 0) and with this fix (pin
5's page is page 0). The test's comment "a tap on dot 2 shows pins 7-9" comes from 263's driver
geometry (464 px region), not from the device's 371 px. Suggested test change: tap the **last** dot,
read the first pinned window shown on that page (wtpin-09), and assert that window is in the
region after the pose. With this fix it lands on propped page 2. On the base it lands on page 1.

## Runs

- `v276-base`: the new driver on the base, 10/18 (log `/workspace/.runs/v276-base.log`).
- `v276-vp`: verify-page on ae5ca30, EXIT 1. node 2005/0, go ok. pose-keeps-page 15/18
  (superseded). dot-tap-timing 27/27, compact-dots 53/53, pinned-grid 27/27, pinned-place 39/39,
  pinned-float 17/17, pinned-live ALL PASS, pins-reorder 40/40, preview-bar-resize 15/15,
  preview-scrub 61/61, verify-view 57/58, desktop-layout 235/235.
- **verify-view's one failure is already on the base.** "chromium: the same view twice gives the
  same page and sends no state message" (one extra host message within its 400 ms sleep, closed
  phone, Exposé). With REPEAT=5 it fails **0/5 on base 5d9c8de** (`v276-view-base`) and 0/5 on
  deb31fc (`v276-view-fix`), the same check every time. No KNOWN entry was added, because no item
  owns it yet. It needs one.
- `v276-vp2`: verify-page on **deb31fc** (log `/workspace/.runs/v276-vp2.log`, marker
  `/workspace/.runs/v276-vp2.exit`). When this was written: node **2006/0**, go ok,
  pose-keeps-page **18/18**, dot-tap-timing **27/27**, compact-dots **53/53**, pinned-grid **27/27**,
  pinned-place **39/39**, pinned-float **17/17**, pinned-live **ALL PASS**. Still running:
  pins-reorder, preview-bar-resize, preview-scrub, verify-view (expected 57/58, the base failure
  above) and the required desktop-layout. Its EXIT will be 1 because of verify-view.

## Scratch to delete

`/workspace/webtmux-276-base/` (git-archive base tree), `/workspace/webtmux-276-diag/` (deb31fc
copy used for diagnosis).
