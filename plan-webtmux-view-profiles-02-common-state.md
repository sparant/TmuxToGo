# plan-2026-11-18-webtmux-view-profiles-02-common-state — a small state every view profile shares: save directory, session order, profile list

**Status:** COMPLETE — 11 of 11 tasks — 2026-11-18
**Kind:** subplan of plan-webtmux-view-profiles.md
**ETA:** T+4h (work 4h); launch: not launched

## Problem

See the master's `## Problem`. Specific to this subplan: once state is per profile (subplan 01),
two values that describe the machine and the work would differ per profile — the save directory
(`toolbar.saveDir`: a path on the machine webtmux runs on, `settings/toolbar.js`) and the order
of sessions in the sidebar (`sessionOrder`, `components/sidebar.js:2976` and `:3522`). There is
also no place a page can learn which profiles exist.

## Solution

Delivers the common blob, as `plan-artifacts/view-profiles/design.md` § 2 (second table), § 4
(the `(02)` items), § 5 and § 6 (second bullet) describe:

- Server: `Layout.Common` read from `@wt_common_state` in the same tmux command list;
  `TmuxSetCommonState` writes it (16 KB cap, JSON check, write authority).
- Page: `commonStore`, a second `StateStore` instance; the save directory and the session order
  move to it; a `profiles` section lists every key that has connected.
- One-time copy of the two values from the profile blob.

Enables subplan 04 (the picker reads `profiles`).

## Design

Read `plan-artifacts/view-profiles/design.md` first. Additional rules:

- `commonStore` has the same API as `stateStore`. Readers that must redraw on a change subscribe
  to it as they do to `stateStore` (the sidebar for the session order; the settings registry for
  `toolbar.saveDir`: add `commonStore` to the registry's deps at `settings-registry.js:314` and
  let the registry also be notified by `commonStore.subscribe`).
- The registry entry keeps its id `toolbar.saveDir` and its scope `shared`; only its `read` and
  `write` change store. Stored as `commonStore` section `save`, field `dir`.
- `profiles.keys` is `{ '<key>': <ms> }`. The page writes its own key on the common store's
  first load when the key is absent or its time is older than 24 h. Register a merge for the
  section (`commonStore.registerMerge('profiles', …)`, pattern in `section-merge.js`): union of
  keys, the larger time wins.
- Migration runs once per tmux server: design § 6. It needs both stores loaded; use
  `onFirstLoad` on each and run when both have fired.
- After migration nothing reads `toolbar.saveDir` or `sessionOrder` from the profile blob.

## Done when

- `node --test test/` passes with new cases: the `profiles` merge, the migration (both orders of
  first load; already migrated; nothing to migrate), `settings-toolbar` reading and writing the
  save directory through `commonStore`.
- `go test ./...` passes in `golang:1.23.12` with cases for `Layout.Common`, the
  `TmuxSetCommonState` write, its cap, its JSON check and its refusal on a read-only server.
- `make sync-assets && make verify-assets` is clean.
- `verify-view-profiles.js` part "common" passes: a session reordered in A (plain) is reordered
  in C (hosted) without a reload; a save directory set in C shows in A; `@wt_common_state` holds
  `sessionOrder`, `save.dir`, `migrated: 1` and both keys under `profiles.keys`; a value present
  in `@wt_state` before the first load is carried over. `BREAK=common` (the page sends common
  writes as `TmuxSetState`) makes the part fail.
- The drivers of `baseline-01.txt` that touch the session order or the save directory still pass
  (`grep -lE "sessionOrder|saveDir|save-dir" screenshots/harness/verify-*.js`).

## Next

Nothing — complete.

## Dependencies

- Subplan 01 is on `local-main`: `git -C /workspace/webtmux show local-main:plan-webtmux-view-profiles-01-profile-state.md | grep -q '^\*\*Status:\*\* COMPLETE'`.
- Blocks subplan 04. Independent of subplan 03 (both touch `split-manager.js`; additive, whoever
  lands second rebases).

## Worktree

`/workspace/webtmux-vp-common`, branch `feat/vp-common` from `local-main`:
`git -C /workspace/webtmux worktree add /workspace/webtmux-vp-common -b feat/vp-common local-main`.
Stop if creation fails.

## Phases

### Phase 0 — Setup (sonnet; stop line: gate passed, worktree exists; ends T+15m)

- [x] 0.1 (P0, work 15m, T+15m) Run the dependency gate; create the worktree and branch; record the `node --test test/` count. Stop if the gate or the worktree fails. (actual T+10m; node 1473 pass / 0 fail)

### Phase 1 — Server (sonnet; stop line: `go test ./...` green; ends T+1h 15m)

- [x] 1.1 (P0, work 30m, T+45m) (actual T+40m) `Layout.Common` in `types.go`; `@wt_common_state` added to the `RefreshLayout` read list for every connection (profiled or not); tests with the fake tmux (unset, set, invalid JSON ignored).
- [x] 1.2 (P0, work 30m, T+1h 15m) (actual T+1h 10m; letter is `'g'`: `'f'` is `TmuxMarksAction`) `TmuxSetCommonState` in `webtty/message_types.go` (next free letter), handled in `webtty/tmux.go` beside `TmuxSetState` (16 KB cap, JSON check, log and drop), `authWrite` in `webtty/authority.go` with a case in `authority_test.go`.

### Phase 2 — Page (sonnet; stop line: node tests green; ends T+3h)

- [x] 2.1 (P0, work 20m, T+1h 35m) (actual T+1h 35m) `commonStore` singleton in `state-store.js`; `MSG.TmuxSetCommonState` in `terminal-unit.js` (the `MSG` table and the list at `:193` that names the messages a unit may send); in `split-manager.js` the second sender, the second `load` and `setReadOnly`.
- [x] 2.2 (P0, work 25m, T+2h) (actual T+2h 5m) Session order: `components/sidebar.js` reads and writes `commonStore` (`:2976`, `:3522`) and redraws on a `commonStore` change.
- [x] 2.3 (P0, work 25m, T+2h 25m) (actual T+2h 30m) Save directory: `split-manager.js:4183-4189` and `settings/toolbar.js` use `commonStore` section `save`; registry deps gain `commonStore`; update `test/settings-toolbar.test.mjs`.
- [x] 2.4 (P0, work 35m, T+3h) (actual T+3h) `resources/js/common-migrate.js` (pure): `migrateCommon({ profileState, commonState })` → the patch to apply or null; `mergeProfiles`; `profilesPatch(keys, key, now)`. Wire both in `split-manager.js` (both stores' `onFirstLoad`). Tests `test/common-migrate.test.mjs`.

### Phase 3 — Verify (sonnet; stop line: driver part passes and breaks on demand; ends T+3h 45m)

- [x] 3.1 (P0, work 30m, T+3h 30m) (actual T+3h 20m) Add part "common" and `BREAK=common` to `verify-view-profiles.js`; `make sync-assets && make verify-assets`; build and run the driver.
- [x] 3.2 (P0, work 15m, T+3h 45m) (actual T+3h 50m) Run the drivers named in the last `## Done when` item, detached; fix what regressed. README "View profiles" section: what is shared by all profiles.

### Phase 4 — Land (sonnet, then the operator; ends T+4h)

- [x] 4.1 (P0, work 10m, T+3h 55m) (actual T+4h) All of `## Done when` checked; rebase on `local-main` (test the exit status, no pipe); re-run node and go tests.
- [x] 4.2 (P0, work 5m, T+4h; actual T+1h 15m) Mark the plan COMPLETE and commit. The operator re-verifies and lands with `/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-vp-common --target local-main --remove`.

## Trade-offs and decisions

- A second store instance, not a routing table inside one store: the convergence rules run
  unchanged on each blob, and a common write never collides with a profile write.
- A separate message letter, not a target field in the `TmuxSetState` payload: the payload stays
  a bare blob, which `plan-webtmux-multimachine-state.md` relies on.
- The session order is common (user, 2026-11-18, with the common blob); the profile list lives
  in the common blob rather than being listed from tmux, because `show-options -g` would print
  every profile's whole blob on each poll.
- The old copies in the profile blob are not deleted: a page of an older build may still read
  them, and they cost a few bytes.

## Risks and open questions

- A profile deleted with `tmux set-option -gu` stays in `profiles.keys` and so in the picker
  until its entry is removed by hand. Accepted for the first version; noted in the README.

## Status log

- 2026-11-18: written. Not started.
- 2026-11-18: phase 0-1 on `feat/vp-common`: 0.1 gate passed, worktree made, node 1473/0. 1.1 `Layout.Common` + `CommonStateOption`; `@wt_common_state` is read for every connection between the state options and the marks (`show-options -gqv`, same marker split). 1.2 `TmuxSetCommonState = 'g'` (design said expected `'f'`, but `'f'` is `TmuxMarksAction`), 16 KB cap, JSON check, log and drop, `authWrite`; also named in `pkg/launch/traffic_log.go` `wsInput` (`ws:set-common-state`). Existing test edit (meaning changed: the common read joins the command list): `TestNoProfileReadsExactlyTheOldCommands` in `pkg/tmux/state_test.go` now expects the extra `@wt_common_state` read. New tests: layout common (unset, set, invalid, profiled and not), real-tmux round trip, write/cap/invalid/at-cap, read-only refusal frame, nonfatal case. go vet + go test ./... green.
- 2026-11-18: phase 2 done: 2.1 `commonStore` singleton (`cacheKey: 'webtmux-common'`, `legacy: false`), `MSG.TmuxSetCommonState: 'g'` (also in `TMUX_MSG_TYPES`), second sender, `commonStore.load(layout.common, serverStart)` and `setReadOnly` in `split-manager.js` (additive lines). 2.2 sidebar reads and writes `sessionOrder` in `commonStore` and redraws on its changes. 2.3 `saveDir()`/`setSaveDir()` and `settings/toolbar.js` use `commonStore` section `save` field `dir`; registry deps and notify gain `commonStore`. 2.4 `resources/js/common-migrate.js` (`migrateCommon`, `mergeProfiles`, `profilesPatch`, plus `wireCommonState`, which `split-manager.js` calls with both stores; added so the wiring is node-testable with the real stores in both load orders). Existing test edit (meaning changed: the save directory moved stores): `test/settings-toolbar.test.mjs` builds a `commonStore` fake, the defaults/manager/bare cases read and write `save.dir` there, and one case added that the profile blob's `toolbar.saveDir` is not read. node 1473 -> 1484 pass, 0 fail.
- 2026-11-18: phases 3-4. 3.1 part "common" added to `verify-view-profiles.js` (8 checks; the old `@wt_state` marker blob now carries `sessionOrder` and `toolbar.saveDir`): 25/25 pass; `BREAK=common` fails 8 (17/25). Finding: two pages starting together write the same rev and the store keeps the later write, so a profile key could vanish with no pending edit to merge back (seen: `iphone-default` missing). Not a convergence-logic change: `wireCommonState` also re-records the page's own key (deferred past the emit) when a remote blob lacks it; node test added. 3.2 drivers: `verify-host-settings` (meaning changed: `toolbar.saveDir` is now stored in the common store, so its check reads `window.__wtCommon.section('save').dir`; recorder exposes it), `verify-view-profiles`, `verify-host-bridge`, `verify-state-sync`, `verify-guards` (also read-only `WT_PERMIT_WRITE=0 WT_MODE=ro`) all PASS; the only baseline drivers naming `sessionOrder`/`saveDir` are host-settings and view-profiles. README "View profiles" gains the shared-by-all paragraph. 4.1 rebase on `local-main` (already up to date, exit 0); node 1485/0; go vet + go test ./... green (the traffic-log name test lists every message type, so `pkg/launch/traffic_log_test.go` gains `TmuxSetCommonState`; the type is named `ws:set-common-state` in `traffic_log.go`); verify-assets clean. 4.2 is the operator's.
- 2026-11-18: 4.2 (operator, opus): re-verified independently — node 1485/0, go vet + go test green, 7 drivers pass (view-profiles, host-settings, scrollback-save, sidebar-sections, host-bridge, state-sync, guards), BREAK=common fails 17/25. Reviewed the re-record fix: the store merges only after a first adopt, so the first writes to an empty common blob are last-writer-wins; the fix restores the page's own key only and cannot loop. COMPLETE; landed.
