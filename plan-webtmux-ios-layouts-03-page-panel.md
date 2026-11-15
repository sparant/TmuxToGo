# plan-webtmux-ios-layouts-03-page-panel — the page keeps terminals out of a host-given panel region and shows one panel in it

**Status:** IN PROGRESS — 9 of 10 tasks — 2026-11-15
**Kind:** subplan of `/workspace/webtmux-ios/plan-webtmux-ios-layouts.md`
**ETA:** T+1h (work 30m left, wait for the operator's verification; range T+45m–T+2h); launched 2026-11-15 09:27; only the landing remains

## Problem

See the master's `## Problem`. Specific to this subplan: the sidebar floats over the terminal or
docks beside it, the preview docks to an edge, and Exposé is a full overlay. None can be told
"use this rectangle", and the terminal area cannot be told to stay out of one.

## Solution

With `panelRegion` in the host profile (stored by subplan 01), the page lays out in two regions:
terminals in what is left, and a panel host element positioned over the region. `showPanel(name)`
puts the sidebar, the preview or Exposé in the panel host, one at a time, and `none` empties it.
With `panelRegion: null` the page is exactly as before.

Delivers: the page half of the open split layout (subplan 04).

## Design

- A new module `resources/js/panel-region.js` owns the geometry: from the profile's
  `panelRegion` and `hinge` it derives the terminal area and the panel rectangle, as CSS
  variables on the root. Unit-tested under node.
- The terminal area shrinks through the existing layout path (the `#terminal` container's size,
  which its ResizeObserver already turns into an xterm fit), not by covering it.
- Each panel gets a third placement beside its existing ones: the sidebar's `overlay`/mounted
  pair gains `region`; the preview dock and Exposé gain a `region` target. In region placement a
  panel fills the panel host, does not auto-collapse on a click into a terminal
  (`SplitManager._panelsAside`), and does not take the keyboard unless tapped.
- The panel host leaves the hinge rectangle empty.
- The bridge's `state.panel` reports which panel is shown.

## Done when

- `node --test test/` passes with new `test/panel-region.test.mjs`.
- `screenshots/harness/verify-panel-region.js` passes at 720×1100 touch with a bottom-half region
  and a hinge: no terminal cell is drawn inside the region or the hinge; each of sidebar,
  preview and Exposé fills the region when shown and is replaced by the next; a tap in a
  terminal does not close the panel; `panelRegion: null` restores the normal layout with no reload.
- Break-the-feature: the driver fails with the region placement disabled.
- Existing harness drivers and `go test ./...` green; `bindata/static` in sync.

## Next

3.1 — landing only (merge with `git-merge-worktree.sh`, remove the worktree, mark COMPLETE on
`local-main`). Everything else in 3.1 is done; it waits on the operator's verification.

## Dependencies

- Subplan 01 landed:
  `command grep -q '^\*\*Status:\*\* COMPLETE' /workspace/webtmux/plan-webtmux-ios-layouts-01-page-bridge.md`
  or, once that plan is deleted, `git -C /workspace/webtmux cat-file -e local-main:resources/js/host-bridge.js`.
- Overlaps `plan-webtmux-multimachine-ui.md` in `sidebar.js`; keep edits there to the placement switch.
- Blocks subplan 04. May run in parallel with subplan 02.

## Worktree

Repo `/workspace/webtmux`, branch `feat/panel-region`, path `/workspace/webtmux-panel-region`:
`git -C /workspace/webtmux worktree add /workspace/webtmux-panel-region -b feat/panel-region local-main`.
Stop if creation fails. Land with
`/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-panel-region --target local-main --remove`.

## Phases

### Phase 0 — setup and survey (opus; stop line: placement points named; ends T+1h)

- [x] 0.1 (P0, work 10m, T+10m) Gate, then create the worktree and branch; copy this plan in; stop if it fails.
  actual T+1m. Gate passed (01 COMPLETE, `host-bridge.js` on `local-main`); the branch already
  carried this plan.
- [ ] 0.2 (P0, work 50m, T+1h) Survey how the sidebar, the preview dock and Exposé are placed
  today and where the terminal area gets its size; record the file and line of each switch under
  this task, and the baseline test counts.
  actual T+4m. Placement points (at `f409129`):
  - Terminal size: `resources/index.html` body is a flex column padded by `--wt-host-inset-*`;
    `#app` (flex 1) pads by `--wt-preview-*`; each region's terminal has a ResizeObserver
    (`terminal-unit.js:478`) that fits xterm and sends the size to tmux. Shrinking the body's
    padding box is therefore the existing layout path.
  - Sidebar: `components/sidebar.js` `:host(.overlay)` (l.176, fixed, floats) vs in-flow
    (mounted, a flex column of `#app`); `overlay` prop l.742, class toggle in `updated()` l.917;
    open grabs focus in `_opened()` l.932; auto-collapse on a click into a view is
    `SplitManager._panelsAside()` (`split-manager.js:1358`); Enter/Escape collapse unless pinned
    in `dismissAccept` l.2185 / `dismissDiscard` / `dismissQuiet` l.996; peek l.1029.
  - Preview: `components/pip-overlay.js` bar `.bar[edge=…]` l.107–125 reserves space by
    `_applySpace()` l.1578 (`--wt-preview-*`); corner boxes `.pipbox[corner=…]` l.160–175 did
    not follow the host insets.
  - Exposé: `components/expose-overlay.js` `.backdrop` fixed `inset: 0` l.69, grid rows from
    `100vh` l.188; `openOverlay`/`closeOverlay` l.460/479 add a window keydown capture; the
    manager refuses every chord while it is open (`split-manager.js:4818`).
  - Exposé in a region looked cheap (one CSS box, no viewport maths in the tile code), so the
    2h risk did not trigger.
  Baseline: `node --test` 878/878; `go test ./...` 456 pass, 0 fail; harness: all 61
  `verify-*.js` run on a pristine copy (`/workspace/.runs/pr-h-base.log`).

### Phase 1 — geometry (opus; stop line: terminals stay out of the region; ends T+3h)

- [x] 1.1 (P0, work 45m, T+1h 45m) `panel-region.js`: terminal area and panel rectangle from the
  profile, hinge excluded, as CSS variables. Unit tests.
  actual T+6m. `regionLayout()` cuts the inset box back from the region, then the hinge, on
  whichever side keeps most area (any side: bottom, right, top, left); `layoutVars()`;
  `tileGrid()`; `panelState()`. 14 tests in `test/panel-region.test.mjs`.
- [x] 1.2 (P0, work 45m, T+2h 30m) The terminal container honours the terminal area; xterm refits
  on a profile change; the panel host element exists and is positioned.
  actual T+8m. New `panel-host.js` (injected into the bridge as `panels`) writes the layout as
  `--wt-host-inset-*` (the insets widened by the region and hinge) and `--wt-panel-*`, and marks
  `html[data-wt-panel-region=<side>]`; `#wt-panel-host` is styled in `index.html`. Deviation:
  no new terminal-area variable — reusing `--wt-host-inset-*` makes the body padding, and every
  fixed panel already keeping inside the insets, keep out of the region with no other change.
- [x] 1.3 (P0, work 30m, T+3h) Harness driver, first part: no terminal cell inside the region or
  the hinge, and the normal layout returns when the region is removed.
  actual T+11m. `screenshots/harness/verify-panel-region.js` part 1, book (720×1100, bottom
  region) and laptop (1100×720, right region), touch: 27/27. `BREAK=layout` (region insets not
  written): 6 fail.

### Phase 2 — panels in the region (opus; stop line: all three panels show in the region; ends T+7h)

- [x] 2.1 (P0, work 1h 15m, T+4h 15m) Sidebar `region` placement, with no auto-collapse and no
  keyboard grab; `showPanel('sidebar')`.
  actual T+15m. `region` property, `:host(.wt-panel-region)` CSS (not `.region`: that class is
  a split-view region's, styled by `index.html`, and matched the sidebar on the first run). In
  the region it acts pinned (Enter, Escape, a mark's ⏎ and `_panelsAside` keep it open), does not
  focus itself on open, never peeks, publishes no right-edge width and persists no collapse.
  Deviation: while a region exists the sidebar is in region placement for the whole time, so the
  page's own ☰, ⌃⌥W and `toggleSidebar` open it in the region too (replacing the panel there).
- [x] 2.2 (P0, work 1h, T+5h 15m) Preview `region` placement; `showPanel('preview')`.
  actual T+17m. `placement` property: `normal` | `region` (every window, corner ones too, in a
  `tileGrid` grid in the region; no dock/hide controls, grip or drag) | `parked` (drawn nowhere,
  slots kept, no polling). Deviation: the preview is parked whenever it is not the region's
  panel, so the terminal side shows terminals only; a window added (or the preview shown) while
  parked brings it into the region. `showPanel('preview')` un-hides a hidden preview. Corner
  boxes now follow `--wt-host-inset-*` (the gap subplan 01 left) and never grow past them.
- [x] 2.3 (P0, work 1h, T+6h 15m) Exposé `region` placement; `showPanel('expose')`; `none`;
  `state.panel`.
  actual T+18m. `region` attribute: the backdrop takes the region's box; a tile pick or a backdrop
  tap does not close it; it takes keys only after a tap inside it (a window pointerdown decides),
  and its second Escape hands them back to the terminal; the manager no longer refuses chords
  while it is open in the region. Exposé shipped (no 2h overrun). `state.panel`: `null` / `'none'`
  / name. Addition: `hello` gains `features: ['panelRegion']` (additive, still bridge 1).
- [x] 2.4 (P0, work 45m, T+7h) Harness driver, second part, and the break-the-feature check.
  actual T+25m. Driver now 111 checks (both poses): each panel fills the region and replaces
  the last, tiles paint, the keyboard stays in the terminal, taps in a terminal close nothing, an
  Exposé tile pick keeps Exposé, ⌃⌥W lands in the region, `none`, false answers, placement
  restored when the region goes, corner boxes inside insets. `BREAK=placement` fails 30,
  `BREAK=layout` fails 16. Unit tests: `test/panel-host.test.mjs` (7, 4 fail with placement
  stubbed) and a bridge test with injected panels; `node --test` 900/900.

### Phase 3 — land (sonnet; ends T+8h)

- [ ] 3.1 (P0, work 1h, T+8h) Baseline suites green; `bindata/static` in sync; README "Host
  bridge" section gains the panel region; mark COMPLETE; land and remove the worktree.
  T+1h 5m: everything but the landing is done; the operator verifies and lands. Suites on
  `0eff70a`: `node --test` 900/900 (was 878); `go test ./...` 456 pass, 0 fail (unchanged);
  `make verify-assets` in sync; all 62 harness drivers, per-driver pass counts identical to the
  pristine baseline run except the new `verify-panel-region.js` 111/111 — known failures
  unchanged (`verify-copybuffers` 1, `verify-sidebar-marks` 2, `verify-transfer-ui` needs its
  own `run-transfer.sh`); `verify-preview-glow` failed one beat-timing check once while two
  harness containers ran side by side and passed 3 of 3 rerun alone. README § Host bridge
  documents the panel region and `features`. Remaining: Status → COMPLETE,
  `git-merge-worktree.sh … --target local-main --remove`, then the master's ledger row.

## Trade-offs and decisions

- A third placement per panel, not a second copy of each panel: one implementation, one state.
- One panel at a time in the region (user's design, 2026-11-15).
- The system keyboard is not a panel here: iOS draws it over the bottom of the web view, and the
  app adjusts the region while it is up (subplan 04).

## Risks and open questions

- Exposé may assume the full viewport in its tile layout: 0.2 finds out; if a region placement
  costs more than 2h, it ships after sidebar and preview and the master's ledger notes it.
- A preview already docked to an edge when the region appears: 2.2 moves it and restores its old
  place when the region goes.

## Status log

- 2026-11-15: plan written; not started.
- 2026-11-15: phases 0 and 1 done (5 of 10); terminals stay out of the region in both poses.
  ETA T+8h → T+2h.
- 2026-11-15: phase 2 done (9 of 10); all three panels in the region. ETA T+2h → T+1h.
- 2026-11-15: 3.1 done except the landing; full suites green against the baseline. Left at
  9 of 10 for the operator to verify and land.
