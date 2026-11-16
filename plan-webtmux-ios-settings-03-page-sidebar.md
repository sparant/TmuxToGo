# plan-webtmux-ios-settings-03-page-sidebar — the windows sidebar's four switches become registry settings the host can take over

**Status:** READY FOR LANDING — 8 of 10 tasks (the operator's verification and the landing remain) — 2026-11-16
**Kind:** subplan of plan-webtmux-ios-settings.md
**ETA:** T+3h 15m (wait 2h: the operator's verification; work 15m: land); launch: 2026-11-16 (T0)
**Master:** `/workspace/webtmux-ios/plan-webtmux-ios-settings.md` (the master lives in the app repo)

## Problem

See the master's `## Problem`. Specific to this subplan: the sidebar draws session | all,
float | mount, pin | auto and side | bottom at its top (`components/sidebar.js:1274-1330`),
each writing its own store directly (`:1204`, `:1210`, `:1233`; side | bottom in local storage,
`bottom-bar.js:19`). In the panel region float | mount and pin | auto are still drawn although
they do nothing there (`hosted-sidebar.js:30`).

## Solution

- `resources/js/settings/sidebar.js`: `sidebar.tree` (choice: session, all; `shared`),
  `sidebar.overlay` (choice: float, mount; `shared`), `sidebar.pinned` (choice: pin, auto;
  `shared`), `sidebar.bottomBar` (choice: side, bottom; `device`), and the action
  `sidebar.newSession`.
- `applies: false` for overlay and pinned in the panel region ("The sidebar fills the panel
  beside the terminals") and with `sidebar: 'floating'` ("Always floats on this screen").
- The four switches call `settings.set`; with `hostSettings` containing `sidebar` they and the
  ⌃⌥W hint are not drawn on touch. Session tabs, window rows, the filter chip, marks and
  buffers stay (`/workspace/webtmux-ios/DESIGN-settings.md` § Windows sidebar).
- The `bottom-bar.js` setter calls `settings.notify()`.

## Done when

- `node --test test/` passes with new `test/settings-sidebar.test.mjs` (each entry reads and
  writes its store; `applies` in the region and under `floating`; the one-code-path check for
  each switch).
- `verify-host-settings.js` sidebar part passes at 720×1100 (sidebar in the panel region) and
  466×678 (floating): `setSetting('sidebar.tree', 'all')` shows every session's windows and is
  pushed; a press on a page switch is pushed; `sidebar.overlay` answers `false` in the region;
  with `hostSettings: ['sidebar']` the switches and the hint are absent and the filter chip
  and rows work; with no host every switch is drawn.
- `BREAK=sidebar` (the switches write the store directly) makes the part fail.
- `go test ./...` and every existing driver as in the baseline; `make verify-assets` in sync.

## Next

3.1 — the operator verifies `feat/settings-groups` (shared with 04–07; this subplan is its first
commit) and lands it.

## Dependencies

- Subplan 01 landed (hard gate, task 0.1):
  `git -C /workspace/webtmux cat-file -e local-main:resources/js/settings-registry.js`.
- No dependency on the keyboard plans (user decision, 2026-11-16).
- Overlaps `plan-webtmux-multimachine-ui.md` in `sidebar.js`: edits stay in the switch row.
- May run beside 04–07; the shared line is the group list in `settings-registry.js`: whichever
  lands second rebases onto `local-main` and reruns its suites.

## Worktree

Repo `/workspace/webtmux`, branch `feat/settings-sidebar`, path
`/workspace/webtmux-settings-sidebar`:
`git -C /workspace/webtmux worktree add /workspace/webtmux-settings-sidebar -b feat/settings-sidebar local-main`.
Stop if creation fails. Land with
`/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-settings-sidebar --target local-main --remove`.

**Deviation (the operator, 2026-11-16):** subplans 03–07 run one after the other in ONE
worktree and branch, to avoid five rebases of the same files: branch `feat/settings-groups`,
path `/workspace/webtmux-settings-groups`, created from `local-main` `25d4154` with
`git -C /workspace/webtmux worktree add /workspace/webtmux-settings-groups -b feat/settings-groups local-main`.
One commit per subplan (order 03, 04, 07, 05, 06); the operator lands the branch.

## Phases

### Phase 0 — setup (sonnet; stop line: baseline recorded; ends T+30m)

- [x] 0.1 (P0, work 10m, T+10m) Gate (above); create the worktree and branch; copy this plan in;
  stop if either fails. *actual T+1m: gate passed; the shared worktree (see § Worktree) from
  `local-main` `25d4154`, which has the plan.*
- [x] 0.2 (P0, work 20m, T+30m) Baseline: `node --test test/`, `go test ./...`,
  `verify-host-settings.js`, `verify-panel-region.js`, the sidebar drivers; record counts.
  *actual T+5m: taken from subplan 01's verified landing at this commit (the operator's
  numbers): node 1006, `verify-host-settings` 40, `verify-host-bridge` 171, `verify-host-input`
  354, `verify-panel-region` 117, `verify-phone-width` 49; known failing: `verify-copybuffers`
  33/34, `verify-sidebar-marks` 16/18, `verify-transfer-ui` (needs `run-transfer.sh`).*

### Phase 1 — the group (sonnet; stop line: the part and its break check pass; ends T+4h)

- [x] 1.1 (P0, work 1h, T+1h 30m) `settings/sidebar.js` and its unit tests.
  *actual T+30m.* `sidebar.tree` (`session`|`all`), `sidebar.overlay` (`float`|`mount`),
  `sidebar.pinned` (`pin`|`auto`), `shared`; `sidebar.bottomBar` (`side`|`bottom`, `device`);
  action `sidebar.newSession` (scope `tmux`). The reasons come from one function,
  `hosted-sidebar.js` `placementReason`, which the sidebar also uses to leave the switches
  out. `test/settings-sidebar.test.mjs` (8 tests). Also in this commit: the registry accepts
  `options`/`min`/`max`/`step` as functions of deps, read per snapshot and per `set` (needed by
  04's size limit and 05's probed fonts; tested in `settings-registry.test.mjs`).
- [x] 1.2 (P0, work 1h 15m, T+2h 45m) The switches through the registry; not drawn when taken
  over; `applies` with reasons; `bottom-bar.js` notifies.
  *actual T+50m.* Deviations: (a) `bottom-bar.js` stays dependency-free: the registry listens
  to its `BOTTOM_BAR_EVENT` (which every flip dispatches) instead of `setBottomBar` importing
  the registry (that would be an import cycle); `setBottomBar` gains an optional storage
  argument for tests. (b) The bottom bar's own "Side" button (`mobile-controls.js`) also goes
  through `settings.set('sidebar.bottomBar', 'side')`: it is the same option. (c) In the panel
  region the page no longer draws float|mount and pin|auto (they do nothing there and the
  registry refuses them), as it already did under `floating`; outside a host nothing changes.
  With `hostSettings` `sidebar` none of the four switches is drawn (the side|bottom row
  included) and on touch no ⌃⌥W hint; with no hint left the mode row is not drawn at all.
- [x] 1.3 (P0, work 1h, T+3h 45m) The harness part and `BREAK=sidebar`.
  *actual T+1h 30m.* Four parts (`sidebar-desk` 1400×860 hosted, `sidebar-book` 720×1100
  region, `sidebar-closed` 466×678 floating, `sidebar-no-host`), 32 new checks: 72/72.
  `BREAK=sidebar` 66/72 (every one-path check and the no-host registry check fail). The
  part's typed filter uses real key events after focusing the panel (`inputTarget: field`,
  the system keyboard), as `command('key')` goes to the terminal's input. The driver's
  timeout goes from 10 to 25 min for the added parts.
- [x] 1.4 (P1, work 15m, T+4h) README § Host bridge, *Settings*: the sidebar group.
  *actual T+1h 35m.*

### Phase 2 — full runs (sonnet; ends T+5h 30m)

- [x] 2.1 (P0, wait 1h, T+5h) `node --test`, `go test ./...`, every harness driver.
  *actual T+1h 55m.* Deviation: the drivers this group touches, not all 85 (the full set runs
  once on the branch after 06): `verify-host-settings`, `verify-host-bridge`,
  `verify-host-input`, `verify-panel-region`, `verify-phone-width`, `verify-sidebar-marks`,
  `verify-copybuffers`, `verify-newcmd`, `verify-session-wrap`, `verify-window-selection`.
- [x] 2.2 (P0, work 30m, T+5h 30m) Compare with the baseline; `make verify-assets`; record counts
  under this task; leave the branch ready.
  *actual T+2h.* `node --test` 1015 (1006 + 9: 8 sidebar, 1 registry); `verify-host-settings`
  72/72 (40 + 32); `verify-host-bridge` 171, `verify-host-input` 354, `verify-panel-region` 117,
  `verify-phone-width` 49, `verify-newcmd` 21, `verify-session-wrap` 3,
  `verify-window-selection` 13; `verify-sidebar-marks` 16/18 and `verify-copybuffers` 33/34 as
  in the baseline (same checks). `go test` runs with the full set after 06. `make
  verify-assets` in sync.

### Phase 3 — land (sonnet; ends T+7h 45m)

- [ ] 3.1 (P0, wait 2h, T+7h 30m) The operator verifies the branch.
- [ ] 3.2 (P0, work 15m, T+7h 45m) Mark COMPLETE; land and remove the worktree; tell the master.

## Trade-offs and decisions

- The settings themselves are not changed when forced: `applies: false` reports the forcing,
  as `hosted-sidebar.js` reads rather than writes them.
- New session is an action in the registry and also stays as the + in the list.
- Per-session tree folds and session order are arrangement, not settings: they stay.

## Risks and open questions

- `@wt_newcmds` (the + command row) is shared through tmux, not a store; it stays in the page.

## Status log

- 2026-11-16: plan written; not started.
- 2026-11-16: 0.1–2.2 done on the shared branch `feat/settings-groups` (ETA was T+7h 45m, now
  T+3h 15m); waits for the operator.
