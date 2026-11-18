# plan-2026-11-18-webtmux-view-profiles-01-profile-state — one state option per view profile, chosen by the page at connect

**Status:** COMPLETE — 16 of 16 tasks — 2026-11-18
**Kind:** subplan of plan-webtmux-view-profiles.md
**ETA:** T+8h (work 7h 15m, wait 45m); launch: not launched

## Problem

See the master's `## Problem`. Specific to this subplan: the server reads and writes the literal
option `@wt_state` for every connection (`pkg/tmux/controller.go:729`, `webtty/tmux.go:450`), the
connect message has no field for a profile (`server/init_message.go`), and the page's store has
one fixed offline cache key (`state-store.js` `CACHE_KEY`).

## Solution

Delivers the profile key and the per-profile option, as `plan-artifacts/view-profiles/design.md`
§ 1, § 3, § 4, § 5 and § 6 (first bullet) describe:

- `resources/js/view-profile.js`: the key (`iphone-<name>` when hosted, else `desktop-<name>`).
- The connect message carries `Profile` and `ProfileSeed`; the server reads and writes
  `@wt_state_<key>` for that connection and falls back to the seed, then to `@wt_state`, while
  the key's own option is unset, saying so in `layout.stateFrom`.
- `StateStore` takes a profile key (cache key, first-boot cache fallback) and claims a seeded
  blob by writing it once.
- `hello.viewProfile` and feature `viewProfile` on the host bridge.
- Harness: one helper for the option name; a new driver `verify-view-profiles.js`.

After this subplan the feature works with the two default profiles and `?viewProfile=<name>`.
Enables subplans 02, 03 and 04.

## Design

Read `plan-artifacts/view-profiles/design.md` first. Additional rules for this subplan:

- A connection with no valid `Profile` behaves byte-for-byte as before (same tmux commands, same
  layout JSON). `new StateStore()` with no options behaves as before. Existing Go and node tests
  therefore pass unchanged; do not edit them to make them pass.
- Do not edit the sync logic of `state-store.js` (`_loadInner`, `_flush`, the pending and merge
  handling) beyond the two additions in design § 5: the cache key and the claim.
- Harness meaning change: a plain browser and a hosted page are now different profiles. A driver
  check that a plain browser mirrors a hosted page's pins, recents, split or options is replaced
  by a check that it does not. Checks between two plain pages, or between two hosted pages, stay.
  Checks about tmux itself (current window, window list, marks, clips) stay.

## Done when

- `node --test test/` passes: the baseline count recorded in 0.2 plus the new
  `test/view-profile.test.mjs` and the added `state-store` cases.
- `go test ./...` passes in `golang:1.23.12`, with new cases in `pkg/tmux/state_test.go` and a
  `sanitizeProfileKey` test in `server/`.
- `make sync-assets && make verify-assets` is clean.
- `screenshots/harness/verify-view-profiles.js` passes, and fails with `BREAK=profile` (the page
  sends no `Profile`).
- Every driver in `plan-artifacts/view-profiles/baseline-01.txt` that passed before passes after;
  each driver edited is listed in the status log with the reason.

## Next

Nothing — complete.

## Dependencies

- The plan set is on `local-main`: `git -C /workspace/webtmux show local-main:plan-webtmux-view-profiles.md >/dev/null`.
- Blocks subplans 02, 03, 04.
- Overlaps any lane editing `split-manager.js`, `terminal-unit.js`, `host-bridge.js`,
  `state-store.js`; additive edits only, rebase if another lands first.

## Worktree

`/workspace/webtmux-vp-state`, branch `feat/vp-state` from `local-main`:
`git -C /workspace/webtmux worktree add /workspace/webtmux-vp-state -b feat/vp-state local-main`.
Stop if creation fails.

## Phases

### Phase 0 — Setup and baseline (sonnet; stop line: worktree exists, baselines recorded; ends T+1h)

- [x] 0.1 (P0, work 5m, T+5m; actual T+5m) Run the dependency check; create the worktree and branch; stop if either fails.
- [x] 0.2 (P0, work 10m, T+15m; actual T+15m) Record `node --test test/` pass count and the `go test ./...` result in the status log.
- [x] 0.3 (P0, wait 45m, T+1h; actual T+1h) Build `webtmux-test` (sync `bindata/` first) and run, detached, every driver named by `grep -lE "__webtmuxHostInit|messageHandlers|wt_state" screenshots/harness/verify-*.js`; write `<driver> PASS|FAIL` lines to `plan-artifacts/view-profiles/baseline-01.txt` and commit it.

### Phase 1 — Server (sonnet; stop line: `go test ./...` green; ends T+2h 30m)

- [x] 1.1 (P0, work 30m, T+1h 30m; actual T+1h) `server/init_message.go` fields; `sanitizeProfileKey` in `server/handlers.go` with a table test (valid keys, upper case, missing name, too long, shell characters); call `ctrl.SetStateProfile(...)` before `ctrl.Start()`.
- [x] 1.2 (P0, work 40m, T+2h 10m; actual T+1h) `pkg/tmux`: `stateOption`, `seedOption`, `SetStateProfile`, `StateOption`; the `RefreshLayout` read list and the own → seed → `@wt_state` choice with `StateFrom`; `Layout.StateFrom` in `types.go`. Tests in `state_test.go` with the fake tmux: no profile (commands identical to before), own set, own unset with seed set, own and seed unset, own holding invalid JSON.
- [x] 1.3 (P0, work 20m, T+2h 30m; actual T+1h) `webtty/tmux.go` `case TmuxSetState` writes `wt.tmuxCtrl.StateOption()`; test that a profiled connection's write lands in `@wt_state_<key>` and leaves `@wt_state` alone.

### Phase 2 — Page (sonnet; stop line: node tests green, two browsers on two keys diverge by hand; ends T+5h)

- [x] 2.1 (P0, work 40m, T+3h 10m; actual T+3h) `resources/js/view-profile.js` as design § 3, and `test/view-profile.test.mjs`: name rules, `cleanName`, URL over init over storage over default, hosted → `iphone`, seed rules, `hostedWindow` agrees with `findHandler` on five fake windows, storage that throws.
- [x] 2.2 (P0, work 45m, T+3h 55m; actual T+4h) `state-store.js`: constructor options, cache key with `@<profileKey>`, first-boot fallback to the un-suffixed cache, `load(..., { from })` claim; the singleton takes `viewProfile.key`. New cases in `test/state-store.test.mjs`: default options unchanged; keyed cache; fallback cache; claim writes once and only when `from` is set; no claim when read-only.
- [x] 2.3 (P0, work 20m, T+4h 15m; actual T+4h) `terminal-unit.js` init object sends `Profile` and `ProfileSeed` (every unit); `split-manager.js` passes `layout.stateFrom` to `load`.
- [x] 2.4 (P0, work 30m, T+4h 45m; actual T+5h) `host-bridge.js`: `hello.viewProfile = { platform, name, key }` and feature `viewProfile` (always present); cases in `test/host-bridge.test.mjs`; README § Host bridge gains a short *View profile* paragraph.
- [x] 2.5 (P1, work 15m, T+5h; actual T+5h) README: new section "View profiles" (what a profile holds, the two platforms, `?viewProfile=`, the options in tmux, how to delete one, the older-build note from the master's risks). `make sync-assets && make verify-assets`.

### Phase 3 — Harness (sonnet for 3.1 and 3.2, opus for 3.3; stop line: new driver passes and breaks on demand, baseline holds; ends T+7h 30m)

- [x] 3.1 (P0, work 30m, T+5h 30m; actual T+5h30m) `screenshots/harness/state-option.js`: `stateOption({ hosted = false, name = 'default' })` → `@wt_state_<key>`; use it in the drivers that name `@wt_state` in code (`verify-guards.js`, `verify-host-input.js`, `verify-panel-last-used.js`, `verify-panel-region.js`, `verify-preview-bar-resize.js`, `verify-state-sync.js`, `verify-view-swap.js`) and in `boot-tmux.sh`'s printed command.
- [x] 3.2 (P0, work 1h, T+6h 30m; actual T+6h30m) `screenshots/harness/verify-view-profiles.js` with contexts A and B (plain), C (hosted, a stub handler as `verify-host-bridge.js` makes one) and D (plain, `?viewProfile=work`). Arrange pins and a recents bar in A before C and D ever load. Checks: B mirrors A; C's and D's first load show A's arrangement (seeded); a later pin in A reaches B and not C or D; a pin in C reaches none of the others; tmux holds `@wt_state_desktop-default`, `@wt_state_iphone-default`, `@wt_state_desktop-work`; `@wt_state` is byte-identical before and after; `hello.viewProfile.key` in C is `iphone-default`. `BREAK=profile` makes the page send no `Profile` and the driver must fail.
- [x] 3.3 (P0, work 1h, T+7h 30m; actual T+8h 30m) Re-run the 0.3 driver list, detached. For each driver that passed in the baseline and fails now: decide by the rule in `## Design` whether the check changed meaning (edit the check) or the code is wrong (fix the code). Record each in the status log.

### Phase 4 — Land (sonnet, then the operator; ends T+8h)

- [x] 4.1 (P0, work 15m, T+7h 45m; actual T+9h 30m) All of `## Done when` checked; rebase on `local-main` (test the exit status, no pipe); re-run node and go tests.
- [x] 4.2 (P0, work 15m, T+8h; actual T+9h 40m) Mark the plan COMPLETE and commit. The operator re-verifies and lands with `/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-vp-state --target local-main --remove`.

## Trade-offs and decisions

- The server falls back to the seed on read and the page claims it, instead of the server copying
  on first read: a read-only server must never write a tmux option.
- Every unit sends `Profile`, though only the primary uses the blob: one rule, and a split
  region's layout push then stops carrying the frozen `@wt_state`.
- The URL parameter is not remembered: a bookmark with `?viewProfile=work` is the profile for
  that page only; the stored pick comes from the picker (subplan 04).

## Risks and open questions

- The baseline run is long (about 50 drivers). It runs detached; the agent waits with
  `wait-for.sh` in bounded calls and does not poll.
- If the next free message letter or a line number differs from the design note, follow the code
  and note it under the task.

## Status log

- 2026-11-18: written. Not started.
- 2026-11-18: phase 1 done on `feat/vp-state`: 0.1 worktree; 0.2 baselines node 1445 pass / 0 fail, go vet + go test ./... green; 1.1–1.3 server: init fields, `sanitizeProfileKey`, `SetStateProfile`/`StateOption`, own → seed → `@wt_state` read with `stateFrom`, `TmuxSetState` writes the own option. Go tests: no-profile commands identical, own, seed, `@wt_state`, none, invalid JSON, and a real-tmux round trip. 1.3 uses an optional `StateOption()` interface assertion in `webtty`, so the `TmuxController` interface and the existing test fakes are unchanged.
- 2026-11-18: phase 2 done: `view-profile.js`, `StateStore` options (keyed cache, first-boot fallback, claim), `Profile`/`ProfileSeed` on every unit's init, `layout.stateFrom` passed to `load`, `hello.viewProfile` + feature `viewProfile`, README. node 1445 -> 1466 pass, 0 fail. Deviations: (a) feature `viewProfile` is appended to `FEATURES`, so two existing hello assertions in `test/host-bridge.test.mjs` (the full-hello `deepEqual` at the first hello test and the panel-region features list) gain the new feature/field; unavoidable since hello gains a field, no other existing test edited. (b) `createHostBridge` takes an optional `vp` (default the page singleton) so tests can inject a profile. (c) message letter `'f'` is not used here (subplan 02).
- 2026-11-18: phase 3: 3.1 `screenshots/harness/state-option.js` and the seven drivers that named `@wt_state` in code now use it (hosted for panel-last-used, panel-region, view-swap; plain for guards, preview-bar-resize, state-sync; host-input clears the hosted option, and for its as-before page also the plain one and `@wt_state`); `boot-tmux.sh` prints `@wt_state_desktop-default`. 3.2 `verify-view-profiles.js` (17 checks, contexts A, B plain, C hosted stub, D `?viewProfile=work`; C and D seeded from desktop-default via the seed storage key; the old `@wt_state` holds a marker blob that seeds A and must stay byte-identical) passes, and fails with `BREAK=profile` (6 checks fail). Not run yet: the seven edited drivers (3.3).
- 2026-11-18: 0.3 baseline on the base commit `e7de86c` (a copy of the tree, assets synced, binary built in docker): 58 drivers, 58 PASS, 0 FAIL, no known failures; `plan-artifacts/view-profiles/baseline-01.txt`. Run from a copy because the working tree changes while it runs. Implementer session stops here, before 3.3.
- 2026-11-18: 3.1 fix: `verify-guards.js` had a quote error in a check name introduced by 3.1 (syntax error, failed to start); fixed. A first run of the 58-driver list on this branch (not 3.3: nothing decided or edited) had these fail that passed in the baseline: verify-guards.js (the quote error, fixed), verify-host-settings.js, verify-pinned-grid.js, verify-pinned-place.js, verify-touch-no-tips.js, verify-view-swap.js. 3.3 decides each.
- 2026-11-18: 3.3 (opus). Changed meaning: `verify-host-settings` (two "second browser context is pushed" checks) and `verify-pinned-place` (two "second browser follows") paired the app with a plain browser, now two profiles; the second page is now hosted (same profile). Isolation: `verify-host-settings` tools group saw a pin left in iphone-default by an earlier part (a plain page used to clear it); the part clears pins first. `verify-touch-no-tips` fails identically on base `e7de86c` with the hosted part skipped (fresh state, the first inactive recents tab panned off-screen): the probe now picks an on-screen tab; BREAK=1 still fails, incl. the recents tab. Flaky: `verify-pinned-grid`, `verify-view-swap` (2 s pagehide check; 3/3 on branch and base alone, failed twice at the end of long batches). Seven 3.1 drivers pass one by one; `verify-guards` read-only 12/12. Commit 8d83370.
- 2026-11-18: 4.1/4.2: rebased onto `local-main` `d2592a3` (clean); node 1473/0, go vet + go test green, verify-assets clean; 15 drivers pass (view-profiles, host-settings, pinned-place, touch-no-tips, host-bridge, host-overlays and the nine drivers `local-main` changed meanwhile). COMPLETE; landed by the operator.
