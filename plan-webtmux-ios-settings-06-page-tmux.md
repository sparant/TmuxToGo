# plan-webtmux-ios-settings-06-page-tmux — the tmux options in the status menu and the history default become registry settings the host can take over

**Status:** READY FOR LANDING — 8 of 10 tasks (the operator's verification and the landing remain) — 2026-11-16
**Kind:** subplan of plan-webtmux-ios-settings.md
**ETA:** T+3h 45m (wait 2h: the operator's verification; work 15m: land); launch: 2026-11-16 (T0, after 05)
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

3.1 — the operator verifies `feat/settings-groups` (03–07; this subplan is its last commit) and
lands it.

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

**Deviation (the operator, 2026-11-16):** subplans 03–07 run one after the other in ONE
worktree and branch, to avoid five rebases of the same files: branch `feat/settings-groups`,
path `/workspace/webtmux-settings-groups`, created from `local-main` `25d4154`. One commit per
subplan (order 03, 04, 07, 05, 06); the operator lands the branch.

## Phases

### Phase 0 — setup (sonnet; stop line: baseline recorded; ends T+30m)

- [x] 0.1 (P0, work 10m, T+10m) Gate (above); create the worktree and branch; copy this plan in;
  stop if either fails. *actual: the shared worktree (§ Worktree), on top of 05's commit.*
- [x] 0.2 (P0, work 20m, T+30m) Baseline: `node --test test/`, `go test ./...`,
  `verify-host-settings.js` and the link drivers; record counts.
  *actual T+5m: after 05: node 1048, `verify-host-settings` 161; the link drivers exit 0 at
  01's landing (`25d4154`).*

### Phase 1 — the group (sonnet; stop line: the part and its break check pass; ends T+4h)

- [x] 1.1 (P0, work 1h, T+1h 30m) `settings/tmux.js` and its unit tests.
  *actual T+40m.* As planned, plus: `value` is `null` until tmux has answered;
  `tmux.renameForward` also has `applies: false` until a rename command exists (the menu
  disables the row then too); while read, the page asks tmux again every 5 s (`TMUX_POLL_MS`,
  only once something reads the entries — a host — never in a plain browser), since tmux tells
  nobody of a `set-option` from a terminal. **Deviation:** `tmux.historyLimit` is bounded by the
  page's own limits (0–1,000,000, step 1, `lines`), not the presets (2,000–100,000): a value set
  in the form or in tmux outside the presets must still read and write. Values come from the
  toolbar's `tmuxSettings` and `historyInfo` (tmux's replies); `persistHistory` saves the
  default in force, or the number typed in the page's form. `test/settings-tmux.test.mjs` (10
  tests, including a refused change keeping the old value).
- [x] 1.2 (P0, work 1h 15m, T+2h 45m) The menu rows through the registry; values from tmux's
  reply; not drawn when taken over.
  *actual T+1h.* The status menu's three rows and the scrollback form's Set default and "Also
  save it for future tmux servers" go through `settings.set` / `settings.run`. With
  `hostSettings` `tmux` the status menu keeps the connection details and the per-window rename
  rows, without the "tmux settings:" rows; the scrollback form drops its "New windows" section.
- [x] 1.3 (P0, work 1h, T+3h 45m) The harness part and `BREAK=tmux`.
  *actual T+1h 40m.* Three parts (`tmux-desk` 1400×860, `tmux-closed` 466×678, `tmux-no-host`),
  each asking tmux itself (`tmux show-options` on the harness's socket), 17 new checks:
  178/178. A `tmux set-option -g status on` from outside is pushed within the 5 s re-ask.
  `BREAK=tmux` 175/178 (the status line and clipboard one-path checks and the no-host
  registry check fail).
  Read-only is the page's own read-only state (`applyWriteAuthority(false)`, what a server
  without `-w` sets), not a second server.
- [x] 1.4 (P1, work 15m, T+4h) README § Host bridge, *Settings*: the tmux group and its
  answer-when-sent rule. *actual T+1h 45m.*

### Phase 2 — full runs (sonnet; ends T+5h 30m)

- [x] 2.1 (P0, wait 1h, T+5h) `node --test`, `go test ./...`, every harness driver.
  *actual T+3h.* The whole branch (03–07): `node --test`, `go test ./...` and all 85 drivers.
- [x] 2.2 (P0, work 30m, T+5h 30m) Compare with the baseline; `make verify-assets`; record counts
  under this task; leave the branch ready.
  *actual T+3h 15m.* On the branch head (03–07 plus this): `node --test` 1058 (1006 at
  `25d4154` + 52: sidebar 8, preview 8, toolbar 6, tools 9, terminal 10, tmux 10, registry 1);
  `go test ./...` ok (every package); all 66 `verify-*.js` drivers under `run.sh`: every one
  passes except the three known before this work, with the same checks failing —
  `verify-copybuffers` 33/34, `verify-sidebar-marks` 16/18, `verify-transfer-ui` 10/15 (needs
  `run-transfer.sh`). `verify-host-settings` 178/178 (40 at `25d4154`), `verify-host-bridge`
  171, `verify-host-input` 354, `verify-panel-region` 117, `verify-phone-width` 49 (all as at
  the baseline). `make verify-assets` in sync.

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
- 2026-11-16: 0.1–2.2 done on the shared branch `feat/settings-groups` (ETA was T+7h 45m, now
  T+3h 45m); waits for the operator.
