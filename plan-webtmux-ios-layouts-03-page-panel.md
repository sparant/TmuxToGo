# plan-webtmux-ios-layouts-03-page-panel — the page keeps terminals out of a host-given panel region and shows one panel in it

**Status:** NOT STARTED — 0 of 10 tasks — 2026-11-15
**Kind:** subplan of `/workspace/webtmux-ios/plan-webtmux-ios-layouts.md`
**ETA:** T+8h (work 8h, wait 0; range T+8h–T+12h); launch: not launched, starts when subplan 01 lands (master T+7h)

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

0.1 — after subplan 01 is COMPLETE. Execution has not been requested.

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

- [ ] 0.1 (P0, work 10m, T+10m) Gate, then create the worktree and branch; copy this plan in; stop if it fails.
- [ ] 0.2 (P0, work 50m, T+1h) Survey how the sidebar, the preview dock and Exposé are placed
  today and where the terminal area gets its size; record the file and line of each switch under
  this task, and the baseline test counts.

### Phase 1 — geometry (opus; stop line: terminals stay out of the region; ends T+3h)

- [ ] 1.1 (P0, work 45m, T+1h 45m) `panel-region.js`: terminal area and panel rectangle from the
  profile, hinge excluded, as CSS variables. Unit tests.
- [ ] 1.2 (P0, work 45m, T+2h 30m) The terminal container honours the terminal area; xterm refits
  on a profile change; the panel host element exists and is positioned.
- [ ] 1.3 (P0, work 30m, T+3h) Harness driver, first part: no terminal cell inside the region or
  the hinge, and the normal layout returns when the region is removed.

### Phase 2 — panels in the region (opus; stop line: all three panels show in the region; ends T+7h)

- [ ] 2.1 (P0, work 1h 15m, T+4h 15m) Sidebar `region` placement, with no auto-collapse and no
  keyboard grab; `showPanel('sidebar')`.
- [ ] 2.2 (P0, work 1h, T+5h 15m) Preview `region` placement; `showPanel('preview')`.
- [ ] 2.3 (P0, work 1h, T+6h 15m) Exposé `region` placement; `showPanel('expose')`; `none`;
  `state.panel`.
- [ ] 2.4 (P0, work 45m, T+7h) Harness driver, second part, and the break-the-feature check.

### Phase 3 — land (sonnet; ends T+8h)

- [ ] 3.1 (P0, work 1h, T+8h) Baseline suites green; `bindata/static` in sync; README "Host
  bridge" section gains the panel region; mark COMPLETE; land and remove the worktree.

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
