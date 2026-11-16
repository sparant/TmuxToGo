# plan-webtmux-ios-settings-06-page-tmux — the tmux options in the status menu and the history default become registry settings the host can take over

**Status:** NOT STARTED — 0 of 10 tasks — 2026-11-16
**Kind:** subplan of plan-webtmux-ios-settings.md
**ETA:** T+7h 45m (work 4h 45m, wait 3h; range T+6h–T+1d); launch: not launched
**Master:** `/workspace/webtmux-ios/plan-webtmux-ios-settings.md` (the master lives in the app repo)

## Problem

See the master's `## Problem`. Specific to this subplan: the status menu ("tmux settings:",
`components/toolbar.js:3975-4012`) toggles the tmux status line, copying from a program to the
browser and the rename hook, and the scrollback menu sets the default history limit
(`:2706-2725`). These are tmux options and hooks, not store values: the page sends a command
(`split-manager.js:3431-3512`) and redraws from tmux's reply.

## Solution

- `resources/js/settings/tmux.js`: `tmux.statusLine`, `tmux.clipboard`, `tmux.renameForward`
  (toggles), `tmux.historyLimit` (range, the menu's presets as its limits), and the action
  `tmux.persistHistory`, all `tmux`. `applies: false` with "Waiting for tmux" while
  `tmuxSettingsBusy`, and "Read-only server" when the server is read-only.
- A writer answers `true` when the command was sent; the value changes, and the push goes, when
  tmux replies (through the toolbar re-render hook the registry watches).
- The menu rows call `settings.set`; with `hostSettings` containing `tmux` they are not drawn;
  the status menu keeps the connection details and the per-window rename rows
  (`/workspace/webtmux-ios/DESIGN-settings.md` § tmux).

## Done when

- `node --test test/` passes with new `test/settings-tmux.test.mjs` (each entry, busy and
  read-only `applies`, a write that tmux refuses leaves the old value, the one-code-path check).
- `verify-host-settings.js` tmux part passes at 1400×860 and 466×678:
  `setSetting('tmux.statusLine', true)` turns tmux's status line on (asked of tmux over its
  socket) and is pushed after the reply; a change made with `tmux set-option` outside the page
  is pushed; with `hostSettings: ['tmux']` the rows are absent and the connection details stay;
  on a read-only server `setSetting` answers `false`.
- `BREAK=tmux` (the menu rows call the manager directly) makes the part fail.
- `go test ./...` and every existing driver as in the baseline (`verify-link-menu.js`,
  `verify-link-health.js` included); `make verify-assets` in sync.

## Next

0.1 — gate on subplan 01, then create the worktree.

## Dependencies

- Subplan 01 landed (hard gate, task 0.1):
  `git -C /workspace/webtmux cat-file -e local-main:resources/js/settings-registry.js`.
- No dependency on the keyboard plans (user decision, 2026-11-16).
- May run beside 03–05, 07; 05 and 07 also edit `toolbar.js`: keep this subplan's edits in the
  status menu and the history default rows. Whichever lands second rebases onto `local-main`
  and reruns its suites.

## Worktree

Repo `/workspace/webtmux`, branch `feat/settings-tmux`, path `/workspace/webtmux-settings-tmux`:
`git -C /workspace/webtmux worktree add /workspace/webtmux-settings-tmux -b feat/settings-tmux local-main`.
Stop if creation fails. Land with
`/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-settings-tmux --target local-main --remove`.

## Phases

### Phase 0 — setup (sonnet; stop line: baseline recorded; ends T+30m)

- [ ] 0.1 (P0, work 10m, T+10m) Gate (above); create the worktree and branch; copy this plan in;
  stop if either fails.
- [ ] 0.2 (P0, work 20m, T+30m) Baseline: `node --test test/`, `go test ./...`,
  `verify-host-settings.js` and the link drivers; record counts.

### Phase 1 — the group (sonnet; stop line: the part and its break check pass; ends T+4h)

- [ ] 1.1 (P0, work 1h, T+1h 30m) `settings/tmux.js` and its unit tests.
- [ ] 1.2 (P0, work 1h 15m, T+2h 45m) The menu rows through the registry; values from tmux's
  reply; not drawn when taken over.
- [ ] 1.3 (P0, work 1h, T+3h 45m) The harness part and `BREAK=tmux`.
- [ ] 1.4 (P1, work 15m, T+4h) README § Host bridge, *Settings*: the tmux group and its
  answer-when-sent rule.

### Phase 2 — full runs (sonnet; ends T+5h 30m)

- [ ] 2.1 (P0, wait 1h, T+5h) `node --test`, `go test ./...`, every harness driver.
- [ ] 2.2 (P0, work 30m, T+5h 30m) Compare with the baseline; `make verify-assets`; record counts
  under this task; leave the branch ready.

### Phase 3 — land (sonnet; ends T+7h 45m)

- [ ] 3.1 (P0, wait 2h, T+7h 30m) The operator verifies the branch.
- [ ] 3.2 (P0, work 15m, T+7h 45m) Mark COMPLETE; land and remove the worktree; tell the master.

## Trade-offs and decisions

- The per-window rename rows stay in the page: they are a list that changes with the windows,
  not a fixed option.
- Resizing or clearing one window's history stays in the page's scrollback form (an action on
  what is being looked at, and it asks first); only the default limit is a setting.

## Risks and open questions

- tmux may be slow to reply: the app shows the old value until the push; `applies: false`
  ("Waiting for tmux") keeps a second change from racing the first.

## Status log

- 2026-11-16: plan written; not started.
