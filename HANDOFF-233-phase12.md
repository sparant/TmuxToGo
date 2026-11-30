# Item 233, phases 1–2 (shared tile grid, page): handoff

Branch `feat/tile-grid-233` from local-main e24392d, worktree `/workspace/webtmux-w-tilegrid233`.
Plan: `/workspace/webtmux-ios-w-tilegrid233/plan-tile-grid-233.md`. Tasks 1.1–1.4 and 2.1–2.3 are done
(the plan's boxes are not ticked: that file is in the app worktree). `node --test test/` is green
(1923 tests) and `make verify-assets` passes (bindata synced). Nothing has been run in a browser yet:
the binding has run only under node on a fake DOM.

## Commits

- a90665c `resources/js/tile-grid.js` + `test/tile-grid.test.mjs`: the pure module (1.1–1.4).
  The re-export identity test in this commit passes only from the next commit on.
- b16e812 The old modules delegate: `tile-scrub.js`, `tap-hover.js`, `hold-scrub.js` (pathFrom,
  scrollParent), `last-used.js` (page arithmetic, dots pan, slideIntent), `pinned-grid.js`
  (pinnedGrid is `pageGrid` now), `expose-density.js` (shape + keyboard cover), `panel-region.js`
  (tileGrid). Same names, same numbers. No behaviour changes: every existing test passes unchanged.
- e2aaf9d `resources/js/tile-grid-view.js` (TileGridView), `TILE_GRID_CSS` in `tile-label.js`,
  `test/tile-grid-view.test.mjs` (2.1–2.3), plus `bar` / `tabs` shapes in `pageGrid`.
- 0163628 `screenshots/harness/tilegrid-fixture.js`: the fixture surface for the drivers.

## The pure module (`tile-grid.js`)

- `flowAxis(settings, box)`: `flow: 'x'|'y'` as given. `'auto'` takes the box's long side (Q1).
  A tie or an unmeasured box falls back to the role (bar → x, panel → y).
- `pageGrid(settings, box)` → `{ axis, cols, rows, size, tileW, tileH, pageW, pageH, gap, pad,
  headerH, dotsBand }`. `box` = `{ width, height, viewWidth, viewHeight, covered }`. Shapes:
  - `'adaptive'`: gridShape at `grid` (2|3), then the keyboard cover, then the MIN_TILE_H row cut.
    The two keyboard-up rules are folded into this one.
  - `{ size: n }`: best-aspect fit.
  - `'rows'`: `rowH`, `cols`.
  - `{ cols, rows }`.
  - `'bar'`: one line, sized by thickness × `aspect`.
  - `'tabs'`: one line of `tabW`.

  Dots come off the height in x flow and off the width in y flow (`dotsBand`, default 36; Last used
  passes 28). `headerH` reserves one header band per page. Tested equal to `pinnedGrid` and to Last
  used's `_measure` in the audit's poses.
- `paginate(sections, grid, { headerH })` → `[{ index, items: [header | tile] }]`:
  - A header repeats at the top of every page its section reaches (`cont: true`).
  - Empty sections are dropped, and a header never ends a page alone.
  - A flat list (`flatSections(items)`, no title) gets no header band. Tiles stay whole.

  Helpers: `pageTiles`, `pageOf`, `pageKeepingIn` (a re-grid keeps the first visible tile),
  `liveIds` (shown page ± 1).
- `Gesture`, which `TileScrub` is now an alias of:
  - One `HOLD_MS` = 300 (Q3).
  - Tap modes `select | arm-confirm | select-or-arm` (with `selectsOnTap(id)`).
  - `holdLift: 'restore'` (tiles) or `'keep'` (lists: a still hold, once lifted, keeps the hover
    and arms the item).
  - `liftSelects`, `flick` (Q6).
  - `axis`: the native pan axis. `edgeAxis`: the axis the edge zones step along. `flowAxis`.
  - `lift(overId, t, x, y)` returns `select | arm | confirm | disarm | keep | page | restore | none`.
  - `EdgeStep`: the item-222 rule as a state. A drag uses it directly in place of the 550 ms dwell.
- `cursorMove(key, cursorId, pages, grid)`:
  - y flow: ←/→ go in reading order, ↑/↓ go by row across pages.
  - x flow: ↑/↓ stay within the page; ←/→ cross to the same row on the next page.
  - PageUp/PageDown keep the row and column; Home/End.
- `dotsModel`, `dotAt`, `dotsPanScroll` (axis-free), `wheelPan` (Q2: the wheel pans x-flow pages;
  native snap settles them).
- `SURFACES` / `surfaceSettings(kind, over)`: the plan's settings table with Q1–Q7 applied (below).

## The binding (`tile-grid-view.js`): the API for surfaces

```js
import { TileGridView } from '../tile-grid-view.js';
import { surfaceSettings } from '../tile-grid.js';
this._grid = new TileGridView(containerEl, surfaceSettings('pinnedGrid', { /* overrides */ }), {
  sections() | items(),                  // [{ key, title, items: [{ id, ... }] }] or a flat array
  render(item, el, { fresh, page }),     // fill or refresh a cell; cells are kept by id across layouts
  renderHeader?(section, el, { cont }),  // default: the title text
  removed?(id, el),                      // a cell left the list
  preview: { enter(id, how), leave(), cancel() },   // how: { touch, press, scrub, immediate, mouse }
  select(id, how), arm?(id), confirm?(id), disarm?(), keep?(id),
  onPage?(page, liveIds), onCursor?(id), escape?(e) → handled,
  placement?() → 'region' | …,           // for hover: 'region'
  box?() → { covered, ... },             // extra pageGrid inputs (keyboard cover, the window)
  ignorePress?(e) → true,                // the cell's own controls (× , ⋯, the grip)
});
view.layout();      // after the app's view, a resize (a ResizeObserver also calls it), new items
view.goPage(p) · view.setCursor(id) · view.reveal(id) · view.disarm() · view.destroy()
view.page, view.pages, view.grid, view.cursor, view.armed, view.tiles, view.tileAt(x, y)
```

What it draws, inside the container:

- `.tg-scroller > .tg-strip` holds `.tg-snap` (one per page), `.tg-head` (one band per page,
  `.tg-cont` when continued) and `.tg-cell[data-id][data-page]`, all absolutely placed.
- `.tg-dots > button.tg-dot[.tg-on]` sits under the pages in x flow and beside them in y flow.
- Marks: `.tg-over` (the scrub), `.tg-cursor`, `.tg-armed`; `.tg-scrubbing` on the host.
- Styles: `TILE_GRID_CSS` (lit, in `tile-label.js`) in a lit surface's `static styles`, or
  `injectStyle: true` in a plain page.

Rules it keeps:

- Timers: only the hold. The edge step settles on `scrollend` or on rAF stillness, with no safety
  timer. A click after a touch is ignored by a timestamp. `cancelTapTail` keeps its own existing
  400 ms guard.
- Hit-testing uses the layout model, not each cell's client rectangle.
- Listeners: Pointer Events only. Move, up and cancel go on the window during a touch.
- The shown page, the cursor and the scrub stay page-local (Q5). It sends no app message.

## Settings per surface (`SURFACES`)

| kind | role / flow | shape | headers | pages / dots | tap | holdLift | hover | flick |
|---|---|---|---|---|---|---|---|---|
| pinnedBar | bar / auto | bar | no | no / no | select | restore | yes | no |
| pinnedGrid | panel / auto | adaptive | no | yes / yes | select | restore | yes | yes |
| lastUsed | panel / auto | { size: 6 } | no | yes / yes | select | restore | yes | yes |
| expose | panel / auto | adaptive (`grid`) | yes | yes / yes | select | restore | `'region'` (Q4) | yes |
| workQueue | panel / auto | adaptive | yes | yes / yes | select | restore | `'region'` | yes |
| recents | bar / x | tabs | no | `'pans'` / `'pans'` (Q2) | select-or-arm | keep | yes | no |
| sidebar | panel / y | rows | yes | yes / yes (Q2) | select-or-arm + `selectsOnTap` | keep | yes | yes |
| fixture | panel / auto | adaptive | yes | yes / yes | select | restore | yes | yes |

Every kind also takes `holdMs` 300, `liftSelects` false, `wheel` and `keys` (`keyTarget: 'window'`
listens on the window rather than on the container). A `dots: 'pans'` surface passes `touch: false`
on a mouse screen to hide its dots.

**Decision to review in phase 4:**
- With `flick` on (Q6: on for every paged panel), the scrub owns every move on the tiles
  (`touch-action: none`). A slow slide looks, and a fast one turns the page; the dots and the edge
  zones turn pages too.
- This is Last used's model today. Pinned's today is a sideways native pan. If the trial wants
  native panning back on Pinned, pass `flick: false`: the browser then pans along the flow and snap
  settles the page.

## Fixture surface

`screenshots/harness/tilegrid-fixture.js`:

- `mountTileGridFixture(page, { kind, box, sections: [{ key, title, count }], over, place })`
  mounts `#tg-fixture`, importing `/js/tile-grid-view.js` from the running page.
- `fixtureState(page)` returns `{ flow, page, pages, cursor, armed, dots, scroll, grid, tiles (DOM
  rects), heads, log }`.
- `FIXTURE_SURFACE` gives the selectors that `tilegrid-surfaces.js` can list.
- It has not been run in Chrome yet. The parallel phase-3 lane (`feat/tile-grid-233-drivers`) can
  add it as a surface that is never pending.

## Still in place on purpose

- `tap-hover.js` keeps `HOLD_MS = 450`, wrapping `classifyPress`, so the strip and the sidebar stay
  unchanged until phases 7–8.
- `hold-scrub.js` keeps `edgeSpeed` / `edgeScroll`, and `tap-arm.js` and `toolbar.js` keep their rAF
  loops (deleted in phases 6–9).
- The surfaces still import the old module names.

## What phase 4 should do first

1. Rebase on the drivers branch, or merge `tilegrid-surfaces.js` and the drivers in, then run the
   fixture through `verify-tilegrid-*` once. That is the binding's first real-browser run: check the
   edge step's `scrollend`, the dots drag and `touch-action` on Chrome before migrating anything.
2. In `pip-overlay.js`, give `.bar.paged .pages` (panel region and full screen) a `TileGridView`
   with `surfaceSettings('pinnedGrid', { dotsBand: 36 })`:
   - `sections()` = one flat section of `visibleWindowIds`.
   - `render` moves the existing `.ptile` element into the cell (or builds it there).
   - `preview` maps to `_tileEnter` / `_tileLeave` / `_tilePreviewEnd`, `select` to `_activate`,
     `ignorePress` to `.tbtn, .work-age, .wt-more`.
   - The pager hooks that Last used overrides (`_pagerCount`, `_pagerSize`, `_pageMoved`) become
     adapter calls, so Last used keeps working until phase 5.
3. Delete Pinned's paged path: `_scrubDown…_paintTilePan` for the paged slot, `_dotsDown/Move/Up`,
   `_dotsStrip`, `_onScroll`'s 120 ms timer, and `_pageTurn`'s `PAGE_DWELL_MS` chain, which becomes
   `EdgeStep` on `dragover`. Keep the docked bar on the old path until the `pinnedBar` settings
   (`pages: false`) are checked.
4. `revealCurrent` becomes `view.reveal(id)`, and `_measurePaged` becomes `view.layout()` with
   `box()` returning the full-screen box less the head.
