# plan-webtmux-ios-settings-03-page-sidebar — the windows sidebar's four switches become registry settings the host can take over

**Status:** NOT STARTED — 0 of 10 tasks — 2026-11-16
**Kind:** subplan of plan-webtmux-ios-settings.md
**ETA:** T+7h 45m (work 4h 45m, wait 3h; range T+6h–T+1d); launch: not launched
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

0.1 — gate on subplan 01, then create the worktree.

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

## Phases

### Phase 0 — setup (sonnet; stop line: baseline recorded; ends T+30m)

- [ ] 0.1 (P0, work 10m, T+10m) Gate (above); create the worktree and branch; copy this plan in;
  stop if either fails.
- [ ] 0.2 (P0, work 20m, T+30m) Baseline: `node --test test/`, `go test ./...`,
  `verify-host-settings.js`, `verify-panel-region.js`, the sidebar drivers; record counts.

### Phase 1 — the group (sonnet; stop line: the part and its break check pass; ends T+4h)

- [ ] 1.1 (P0, work 1h, T+1h 30m) `settings/sidebar.js` and its unit tests.
- [ ] 1.2 (P0, work 1h 15m, T+2h 45m) The switches through the registry; not drawn when taken
  over; `applies` with reasons; `bottom-bar.js` notifies.
- [ ] 1.3 (P0, work 1h, T+3h 45m) The harness part and `BREAK=sidebar`.
- [ ] 1.4 (P1, work 15m, T+4h) README § Host bridge, *Settings*: the sidebar group.

### Phase 2 — full runs (sonnet; ends T+5h 30m)

- [ ] 2.1 (P0, wait 1h, T+5h) `node --test`, `go test ./...`, every harness driver.
- [ ] 2.2 (P0, work 30m, T+5h 30m) Compare with the baseline; `make verify-assets`; record counts
  under this task; leave the branch ready.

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
