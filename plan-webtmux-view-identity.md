# plan-2026-11-16-webtmux-view-identity — independent views, page side (phase 1 of DESIGN-multiwindow)

**Status:** COMPLETE — 9 of 9 tasks — 2026-11-16 (landing is the operator's)
**Kind:** plan
**ETA:** T+7h (work 6h 20m, wait 40m; range T+6h–T+10h); launch: 2026-11-16

## Problem
Every client of one webtmux server shows the same thing: the primary region attaches the shared
base session (one current window), and the split layout is one shared `split` section that every
browser mirrors live (`/workspace/webtmux-ios/DESIGN-multiwindow.md` §2). A second app window on
the iPhone Duo would therefore be a copy of the first. The user (2026-11-16) wants additional
views to be independent in their split layout only, with one tmux window shown in one view at a
time across views, the first app window and plain browsers staying in sync as today.

## Solution
A page learns at load that it is a secondary view `<id>` (URL parameter `view`, honoured only in
a native host — the gate is one function). Its primary region attaches its own grouped session
`web-v-<id>` (the split regions' mechanism; no server change — only the launcher's attach script joins a still-held name), its layout lives in the store section
`split@<id>` (not mirrored either way), and every view's section, refreshed by a heartbeat while
the view is alive, tells the others which windows it shows. Those windows are treated like
windows shown by the page's own other regions: marked, skipped by walkers and auto-picks, and a
pick of one is refused — posted to the host as `focusView` when the host can bring that view
forward, else a notice "Shown in another view". The bridge says `hello.view` and feature `views`,
and `state.views` counts the windows no view shows. Enables phase 3 (app windows) and phase 2's
"keep this split out of the shared state".

## Design
- New pure module `resources/js/view-identity.js` (node-tested): id parse + gate, section and
  session names, liveness tracker (heartbeat `at`, skew-tolerant), other-view window map,
  prune list, start-window pick, free-window count.
- `split-manager.js`: view id before the primary unit; primary `sessionName` + `startWindow`;
  `SplitPersistence(stateStore, 'split@<id>')`; no live mirror for a secondary; owner-wins merge
  for its own section; heartbeat (secondary always, primary pages only while a secondary
  exists); `occupiedWindowIds` includes other views; pick refusal in the pick paths.
- `terminal-unit.js`: the console-sharing rule of the reconnect landing applies to the base
  session's primary only.
- `host-bridge.js` (small, additive, only with an injected `views` source): `hello.view`,
  feature `views`, profile field `focusView`, `state.views`, the `focusView` message.
- Surfaces: Exposé, Pinned and Last used tiles get the dotted "elsewhere" look for windows
  another view shows; sidebar and recents get it through `occupiedWindowIds`.

## Done when
- `node --test test/` passes, count ≥ baseline 1185 plus the new view-identity tests.
- `go test ./...` in `golang:1.23.12` passes; `make sync-assets && make verify-assets` clean.
- `screenshots/harness/verify-views.js` passes (three contexts: A hosted primary, B hosted view,
  C plain browser with an ignored `?view=`), and fails when the mechanism is broken (break modes
  recorded in the status log).
- The regression drivers listed in the brief keep their baseline counts.

## Next
Nothing — complete. The operator verifies and lands `feat/view-identity`.

## Dependencies
None blocking. Overlaps (shared files, edits kept additive; whoever lands second rebases):
`/workspace/webtmux-host-round` (host-bridge.js, panel-host.js, last-used-panel.js),
`/workspace/webtmux-expose-tap` (expose-overlay.js), `/workspace/webtmux-inline-switch`
(sidebar.js), `/workspace/webtmux-return-redraw` (split-manager.js, terminal-unit.js).

## Worktree
`/workspace/webtmux-view-identity`, branch `feat/view-identity` from `local-main` (5c74545):
`git -C /workspace/webtmux worktree add /workspace/webtmux-view-identity -b feat/view-identity local-main`.
Stop if creation fails. Landing is the operator's (not this plan's executor).

## Phases

### Phase 0 — Setup (opus; stop line: worktree exists, baseline recorded; ends T+15m)

- [x] 0.1 (P0, work 15m, T+15m) Create the worktree; record the `node --test` baseline (1185/1185).

### Phase 1 — Pure logic (opus; stop line: module + tests green; ends T+1h 15m)

- [x] 1.1 (P0, work 40m, T+55m; actual T+1h 30m) `view-identity.js`: parse/gate, names, liveness, other-view map, prune, start pick, free count.
- [x] 1.2 (P0, work 20m, T+1h 15m; actual T+1h 40m) `test/view-identity.test.mjs`.

### Phase 2 — Page wiring (opus; stop line: B runs on its own session and section; ends T+3h 30m)

- [x] 2.1 (P0, work 1h 15m, T+2h 30m; actual T+2h 40m) split-manager: identity, own session, own section, no mirror, heartbeat, pruning, start rule, other-view occupancy, pick refusal; terminal-unit reconnect rule.
- [x] 2.2 (P0, work 30m, T+3h; actual T+3h) Bridge (`hello.view`, `views`, `focusView`, `state.views`) and tile marks in Exposé, Pinned, Last used.
- [x] 2.3 (P1, work 30m, T+3h 30m; actual T+3h 40m) README § Host bridge → *Views*; sync assets.

### Phase 3 — Verify (opus; stop line: harness driver green and break modes red; ends T+7h)

- [x] 3.1 (P0, work 1h 30m, T+5h; actual T+4h 30m) `screenshots/harness/verify-views.js` (A, B, C on one tmux server).
- [x] 3.2 (P0, work 40m, T+5h 40m; actual T+5h) Break modes: run the driver against deliberately broken builds, record which checks go red.
- [x] 3.3 (P0, wait 40m, T+6h 20m; actual T+6h 40m) Regression drivers, Go tests, verify-assets.
- [x] 3.4 (P0, work 40m, T+7h; actual T+7h) Commit; report to the operator (who lands).

## Trade-offs and decisions
- View id from the URL (`?view=`), not the init profile: known synchronously before the first terminal attaches, survives a reload, and is the general form a desktop browser could use later; gated on the host handler being present (`pageViewId` in view-identity.js is the one gate).
- Liveness by heartbeat in each section, not by the grouped session's existence: the server hides `web-*` sessions from the page (pkg/tmux/sessions.go) and renames a hopped view's session `web-h<n>` (controller.go regroupOnto), so existence is not observable without a Go change.
- Primary pages beat only while a secondary view exists, so a server with no views sees no extra writes.
- `focusView` capability is a profile field (`focusView: true`); without it the pick is refused with a notice.
- Sections stop blocking after 90 s without a beat and are deleted after 24 h, so a returning view gets its layout back (decision for the user).

## Risks and open questions
- Last-writer-wins on the shared blob can drop a section write; mitigated by an owner-wins merge for a view's own section and the heartbeat rewriting the whole section.
- A backgrounded app window stops beating (iOS suspends timers); after 90 s its windows are free and another view may take one. Q1 (user): acceptable, or should a resumed view move off a window someone took?
- The launcher's login redirect drops the query: the app must navigate to `/?view=<id>` after signing in.

## Status log
- 2026-11-16: worktree created at 5c74545; node baseline 1185/1185; design read; plan written.
- 2026-11-16: 1.1–3.1 done. Deviations: STALE 90 s (not 45: background tabs beat about once a minute); a small Go change after all — the launcher's attach script joins a held session name instead of failing under `set -e` (a view's stable name makes that reachable on reload; real-tmux test added, red without the fix). verify-views 33/33; node 1203/1203; go ok.
- 2026-11-16: break modes all red — gate 14/33, ungate 27/33, section 18/33, occupy 24/33, beat 32/33; driver gained the empty-state case.
- 2026-11-16: regression (verify-page.sh): node 1203/1203, go ok, host-input 354, host-settings 179, panel-region 160, panel-last-used 77, split-view 52, split-mirror 7, split-window-close 16, state-sync 13, reconnect-restore 7, recents-sync and pip-sync all pass, phone-width 49. The new empty-state case found "New window" targeting the base session (moved the primary view): fixed (c21982c); host-bridge 169→171 after adding focusView to its expected profile (base 171). Final: verify-views 35/35, host-bridge 171/171.
