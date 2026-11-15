# plan-webtmux-ios-layouts-01-page-bridge — the page takes a layout profile and commands from a host, and reports its state

**Status:** IN PROGRESS — 10 of 11 tasks — 2026-11-15
**Kind:** subplan of `/workspace/webtmux-ios/plan-webtmux-ios-layouts.md`
**ETA:** T+2h (work 2h, wait 0; range T+1h 30m–T+3h); launch: 2026-11-15 08:50

## Problem

See the master's `## Problem`. Specific to this subplan: the page has no host interface. The
toolbar's buttons call `manager.toggleCopyMode()`, `manager.sidebar.toggleCollapsed()` and
`_toggleTools()` directly (`resources/js/components/toolbar.js`), and nothing outside the page
can call them, hide the buttons, or learn `copyMode`, `collapsed` or the link state.

## Solution

A new module `resources/js/host-bridge.js` implements bridge version 1 exactly as the master's
`## Design` specifies: read `window.__webtmuxHostInit`, expose `window.webtmuxHost`, announce
with `hello`, apply the profile, run commands, and post coalesced state. The toolbar gains a
`recents` mode and hides the controls the host provides. With no host handler nothing changes.

Delivers: everything the app needs for the closed layout (subplan 02), and the profile fields
subplan 03 fills in (`panelRegion`, `hinge` are accepted and stored here, not yet acted on).

## Design

- `host-bridge.js` is DOM-light and unit-testable under node: the handler, the init object and
  the manager are injected. It never touches `toolbar.js` internals; the toolbar reads a
  `hostProfile` property the bridge sets.
- State is gathered from the same sources the toolbar uses (the SplitManager's `copyMode`,
  `bufferCount`, preview counts, the sidebar's `collapsed`, the link-health state behind the
  status gear), so the app's buttons and the page's can never disagree.
- `toolbar: 'recents'` renders the recents strip only. `hostControls` hides exactly the named
  controls; a control not named stays in the page.
- A menu or tray whose button is hidden (status menu, tools tray) anchors to the top edge at
  the inset the profile gives, right-aligned.
- `insets` become CSS variables (`--wt-host-inset-*`) on the root; the page pads its chrome by
  them. Zero when absent.

## Done when

- `node --test test/` passes with new `test/host-bridge.test.mjs` (hello contents, every command,
  unknown command returns false, state coalescing, profile changes, inert without a handler).
- `screenshots/harness/verify-host-bridge.js` passes at 402×874 touch and 1400×860: with a fake
  `webkit.messageHandlers.webtmuxHost`, the `recents` profile hides the hosted controls, each
  command changes the page, state messages follow a change made by the page's own keyboard
  chord, and `setProfile` back to `full` restores the toolbar with no reload.
- Break-the-feature: the driver fails with the bridge module stubbed out.
- Every existing harness driver that was green before is green after, and `go test ./...`
  passes with `bindata/static` in sync.

## Next

3.1 — only the landing remains: verify, then
`/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-host-bridge --target local-main --remove`,
and mark COMPLETE. Waits on the user's review.

## Dependencies

- Master gate M.1: `command grep -q '^## Duo findings' /workspace/webtmux-ios/DESIGN-layouts.md`.
- `git -C /workspace/webtmux merge-base --is-ancestor 03652be local-main` (the tools tray this
  reuses).
- Overlaps `plan-webtmux-multimachine-ui.md` in `toolbar.js`; keep edits there small.
- Blocks subplans 02 and 03.

## Worktree

Repo `/workspace/webtmux`, branch `feat/host-bridge`, path `/workspace/webtmux-host-bridge`:
`git -C /workspace/webtmux worktree add /workspace/webtmux-host-bridge -b feat/host-bridge local-main`.
Stop if creation fails. Land with
`/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-host-bridge --target local-main --remove`.

## Phases

### Phase 0 — setup and baseline (sonnet; stop line: baseline counts recorded; ends T+40m) — COMPLETE

- [x] 0.1 (P0, work 10m, T+10m; actual T+5m) Gate, then create the worktree and branch; copy this plan in; stop if it fails.
  Both gates passed; worktree created from `local-main` at `e5031d4`. The plan was already on
  the branch, so nothing was copied.
- [x] 0.2 (P0, work 30m, T+40m; actual T+15m) Record the baseline: `node --test test/`, `go test ./...` in docker
  `golang:1.23.12`, and the harness drivers `verify-phone-width`, `verify-toolbar-fold`,
  `verify-help-overlay`, `verify-recents-fit`.
  Baseline: node 858/858; go 456 passing (`--- PASS` lines of `go test -v ./...`), 0 failing;
  drivers phone-width 49, toolbar-fold 28, help-overlay 56, recents-fit 13 checks, all passing.

### Phase 1 — the bridge (opus; stop line: node tests green; ends T+3h 10m) — COMPLETE

- [x] 1.1 (P0, work 45m, T+1h 25m; actual T+30m) `host-bridge.js`: init object, handler detection, `hello`, and
  the `window.webtmuxHost` object with `setProfile` and `command`; inert without a handler. Unit tests.
  Installed from `webtmux.js` at module evaluation (before DOMContentLoaded); `attach(manager)`
  runs after the SplitManager is built and posts `hello` once the toolbar's first render is done.
  Without a handler with a callable `postMessage`, `installHostBridge` returns null and defines
  nothing. `window.webtmuxHost` is frozen and non-writable. Addition to the Design (additive):
  `window.webtmuxHost.version` (1) and `getState()`, which returns the current state object.
  `setProfile` replaces the whole profile (missing fields go back to defaults) and returns
  `true`, or `false` for a non-object.
- [x] 1.2 (P0, work 45m, T+2h 10m; actual T+30m) Commands `toggleSidebar`, `toggleCopyMode`, `toggleTools`,
  `openStatus`, wired to the same manager and toolbar entry points the buttons use. Unit tests.
  `command` is synchronous and returns `true` when it acted, `false` for an unknown name, a bad
  argument or before the page is up. Deviation: `openStatus` toggles (a second call closes the
  menu), because the menu's open state is not in the version-1 state and the host has one button.
- [x] 1.3 (P0, work 45m, T+2h 55m; actual T+35m) State gathering and coalesced `state` messages, sent on every
  change whatever caused it. Unit tests with a fake manager.
  Source: the toolbar's own properties (`copyMode`, `bufferCount`, `collapsed`, `toolsOpen`,
  `previewCount`, `previewHidden`, `linkState`), which are what the page's buttons render; the
  link state is the toolbar's `linkState` (`live | slow | lost`, from
  `SplitManager._refreshConnection`). The toolbar's `updated(changed)` calls one hook
  (`onHostUpdate`, the only toolbar.js change in this phase); a frame is scheduled only when one
  of those properties changed. Addition: a state equal to the last one sent is not sent again
  (the activity spinner re-renders the toolbar constantly). The frame has a 100 ms timer
  fallback so a page that draws no frames still reports.
- [x] 1.4 (P1, work 15m, T+3h 10m; actual T+35m) `showPanel` accepted and answered `false` until subplan 03;
  `panelRegion` and `hinge` stored on the profile.
  `showPanel` takes its name as a string (`command('showPanel', 'sidebar')`) or `{ name }`.
  node: 858 → 878 (20 new in `test/host-bridge.test.mjs`); go 456 passing, unchanged.

### Phase 2 — the profile in the page (opus; stop line: harness driver green; ends T+6h 10m) — COMPLETE

- [x] 2.1 (P0, work 45m, T+3h 55m; actual T+40m) Toolbar `recents` mode and `hostControls` hiding, driven by a
  `hostProfile` property; desktop and bridge-less rendering untouched.
  `willUpdate` reflects the profile to host attributes (`recents-only`, `hosted-status`,
  `hosted-tools`, `hosted-mode`, `hosted-sidebar`) and CSS hides by them, so `render()` is
  unchanged. Reading of the Design: `recents` puts the strip alone in the toolbar row (no build
  chip, no separator; the tools always open in the tray), while each of the four controls is
  hidden only when `hostControls` names it, so a host that names fewer keeps the rest in the page.
- [x] 2.2 (P0, work 45m, T+4h 40m; actual T+45m) Anchoring for the status menu and the tools tray when their
  buttons are hidden; `insets` as CSS variables.
  Status menu: `position: fixed`, right-aligned under the toolbar, inside the insets. Tools tray:
  forced whenever ⋯ is hidden or `toolbar` is `recents`; it already hangs top right under the
  toolbar and now keeps inside the insets. Insets: `--wt-host-inset-*` (0 in `:root`) pad the
  body; the floating sidebar, the tools tray, the status menu and the docked preview bar keep
  inside them. Not inset-aware: the corner PiP boxes (left for subplan 03, which owns geometry).
- [x] 2.3 (P0, work 1h, T+5h 40m; actual T+1h 5m) `verify-host-bridge.js` with a fake handler, at phone and desktop
  sizes, including `setProfile` round trips with no reload. Break-the-feature check.
  115 checks, all passing. Break-the-feature: `BREAK=1` serves a stub `host-bridge.js`; 87 of
  115 checks fail, exit 1.
- [x] 2.4 (P0, work 30m, T+6h 10m; actual T+1h 25m) Re-run the phase 0 baseline; sync `bindata/static`; fix regressions.
  node 878/878; go 456 passing with `bindata/static` in sync; phone-width 49, toolbar-fold 28,
  help-overlay 56, recents-fit 13, unchanged. Also run, all passing: toolbar-left-tools 12,
  link-menu 17, link-health 13, preview-bar-right 12, preview-slots 38, ux5 22, ux6 23,
  keyboard-follow 7, touch-tap-focus 6, copypeek 43. `verify-copybuffers` (1 failure) and
  `verify-sidebar-marks` (2) fail on the clipboard not being the sidebar's last section; they
  fail the same way on a `local-main` build, so not from this branch. No regressions to fix.

### Phase 3 — land (sonnet; ends T+7h)

- [ ] 3.1 (P0, work 50m, T+7h) Document the bridge in `README.md` (a "Host bridge" section: the
  contract and its version rule); all suites green; mark COMPLETE; land and remove the worktree.
  Done except the landing (T+1h 35m): README "Host bridge" section (under Architecture) written;
  node 878/878, go 456 passing with `bindata/static` in sync, harness as in 2.4. Left for the
  user: verify, land, mark COMPLETE. CLAUDE.md: no change.

## Trade-offs and decisions

- A separate module with injected dependencies, not code inside `toolbar.js`: testable under node
  and small against a much-edited file.
- The bridge is inert without the host's handler: no query flag, no server option, so a normal
  browser can never be put in a hosted layout by a URL.
- `showPanel` is declared in version 1 and answers `false` until 03 lands, so the app can probe it.

## Risks and open questions

- The status gear's state may not be available as one value: 1.3 names the source it used.
- A hidden button that owned a tooltip or a menu anchor may leave a dangling reference: 2.2 covers
  the two known cases; the driver opens both.

## Status log

- 2026-11-15: plan written; not started.
- 2026-11-15: phase 0 done (T+15m): gates passed, worktree up, baseline recorded. ETA unchanged.
- 2026-11-15: phase 1 done (T+35m): bridge module and 20 unit tests. ETA T+7h → T+2h (the work
  ran well under its estimates).
- 2026-11-15: phase 2 done (T+1h 25m): profile in the toolbar, anchoring, insets, harness driver
  (115 checks) and break-the-feature check; baseline unchanged. ETA T+2h unchanged.
- 2026-11-15: 3.1 done except the landing (T+1h 35m): README section, suites green. Landing is
  left to the user's review.
