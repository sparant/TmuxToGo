# plan-webtmux-ios-settings-07-page-toolbar — the toolbar's options become registry settings and the expanded tools become registry actions a host can draw as a menu

**Status:** READY FOR LANDING — 9 of 11 tasks (the operator's verification and the landing remain) — 2026-11-16
**Kind:** subplan of plan-webtmux-ios-settings.md
**ETA:** T+4h 30m (wait 2h: the operator's verification; work 15m: land); launch: 2026-11-16 (T0, after 04)
**Master:** `/workspace/webtmux-ios/plan-webtmux-ios-settings.md` (the master lives in the app repo)

## Problem

See the master's `## Problem`. Specific to this subplan: "⋯ More tools" (`components/toolbar.js:4227-4235`,
`_toggleTools` `:3341`) expands about 12 tools; the recents options menu holds three settings
(`:3392-3427`, writing `toolbar.recentMax`, `recentShowSession`, `recentTrimName`); the build
chip is a chord only (`toolbar.showBuild`, `:1939`); the save directory is a text field in the
save form (`:2313-2328`). None of the tools can be listed or run by a host except by opening
the whole tray (`toggleTools`).

## Solution

- `resources/js/settings/toolbar.js` (group `toolbar`): `toolbar.recentMax` (range),
  `toolbar.recentShowSession`, `toolbar.recentTrimName`, `toolbar.showBuild` (toggles),
  `toolbar.saveDir` (text), all `shared`.
- `resources/js/settings/tools.js` (group `tools`, actions only, in the tray's order):
  keyboard shortcuts, find in the scrollback, split view (an action with `options`: row,
  column, full span), Exposé, scrollback reader, save and transfer, scrollback buffer, add the
  focused window to the preview, show or hide the preview, clear the recents strip. Each runs
  the same function as its tray button; ones that open a page form (find, save, scrollback
  buffer) open it; ones that ask first ask in the page.
- `runAction` gains the form `command('runAction', { id, value })` for an action with
  `options`; `command('runAction', id)` stays.
- The tray buttons and the recents options call `settings.run` / `settings.set`; with
  `hostSettings` containing `toolbar` the recents options' setting rows are not drawn (Clear
  stays); with `tools` the tray is not opened by the page's own route (the host's menu replaces
  it), while `toggleTools` still works for an app without the menu.

## Done when

- `node --test test/` passes with new `test/settings-toolbar.test.mjs` and
  `test/settings-tools.test.mjs` (each entry; each action calls what its button calls; the
  value form of `runAction`; the one-code-path check for the recents options).
- `verify-host-settings.js` toolbar part passes at 1400×860 and 466×678:
  `setSetting('toolbar.recentMax', …)` changes the number of tabs and is pushed; the label
  toggles change the tabs' text; `runAction('tools.split', 'row')` splits the page as the
  split chooser does; `runAction('tools.expose')` opens Exposé; `runAction('tools.find')`
  shows the find field; `runAction('tools.clearRecents')` asks in the page; with
  `hostSettings: ['toolbar', 'tools']` the recents options' rows are absent and `toggleTools`
  still opens the tray.
- `BREAK=tools` (a tray button bypasses the registry) makes the part fail.
- `go test ./...` and every existing driver as in the baseline (`verify-toolbar-fold.js` and
  the recents drivers included); `make verify-assets` in sync.

## Next

3.1 — the operator verifies `feat/settings-groups` (shared with 03–06; this subplan is its third
commit) and lands it. Subplan 08 (the app's tools menu) can start from it.

## Dependencies

- Subplan 01 landed (hard gate, task 0.1):
  `git -C /workspace/webtmux cat-file -e local-main:resources/js/settings-registry.js`.
- No dependency on the keyboard plans (user decision, 2026-11-16).
- Blocks subplan 08 (the app's tools menu).
- May run beside 03–06; 05 and 06 also edit `toolbar.js` (the mouse menu, the status menu):
  keep this subplan's edits in the tray, the recents options and the save form. Whichever
  lands second rebases onto `local-main` and reruns its suites.

## Worktree

Repo `/workspace/webtmux`, branch `feat/settings-toolbar`, path
`/workspace/webtmux-settings-toolbar`:
`git -C /workspace/webtmux worktree add /workspace/webtmux-settings-toolbar -b feat/settings-toolbar local-main`.
Stop if creation fails. Land with
`/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-settings-toolbar --target local-main --remove`.

**Deviation (the operator, 2026-11-16):** subplans 03–07 run one after the other in ONE
worktree and branch, to avoid five rebases of the same files: branch `feat/settings-groups`,
path `/workspace/webtmux-settings-groups`, created from `local-main` `25d4154`. One commit per
subplan (order 03, 04, 07, 05, 06: 07 early because the app's tools menu waits on it); the
operator lands the branch.

## Phases

### Phase 0 — setup (sonnet; stop line: baseline recorded; ends T+30m)

- [x] 0.1 (P0, work 10m, T+10m) Gate (above); create the worktree and branch; copy this plan in;
  stop if either fails. *actual: the shared worktree (§ Worktree), on top of 04's commit.*
- [x] 0.2 (P0, work 20m, T+30m) Baseline: `node --test test/`, `go test ./...`,
  `verify-host-settings.js`, the toolbar and recents drivers; record counts.
  *actual T+5m: after 04: node 1023, `verify-host-settings` 99; the toolbar and recents
  drivers all exit 0 at 01's landing (`25d4154`).*

### Phase 1 — the groups (opus; stop line: the part and its break check pass; ends T+5h 30m)

- [x] 1.1 (P0, work 1h, T+1h 30m) `settings/toolbar.js` and its unit tests.
  *actual T+25m.* As planned; `toolbar.recentMax` is 1–20 step 1 (`unit` `tabs`); the two
  label toggles each write their own field (before, the menu wrote both at once, same
  values); `toolbar.saveDir` (`maxLength` 1024) writes through the manager's `setSaveDir`,
  which re-asks the server. `test/settings-toolbar.test.mjs` (6 tests).
- [x] 1.2 (P0, work 1h 45m, T+3h 15m) `settings/tools.js`, the value form of `runAction`, and
  their unit tests.
  *actual T+1h.* Ten actions in the tray's order: `tools.shortcuts`, `tools.find`,
  `tools.split` (`options` `row` "Left | right", `col` "Top / bottom", and once the page is
  split `rowSpan` "Full height, on the right", `colSpan` "Full width, along the bottom" — the
  page's chooser's own rows; no value opens the chooser), `tools.expose`, `tools.reader`,
  `tools.save` "Save & transfer…", `tools.history` "Scrollback buffer…",
  `tools.addFocused`, `tools.togglePreview`, `tools.clearRecents` "Clear the recents strip…".
  `applies: false`: `togglePreview` with no window in the preview ("No window in the
  preview"), `clearRecents` with the strip empty ("The strip is empty"), as the tray draws
  them. Registry additions: `run(id, value, ctx)` (a value only for an action with
  `options`; `ctx.anchor` lets the page anchor the clear question at the control clicked),
  an action's `options` are described, and `label`/`help` may be functions (the two preview
  items say Add/Remove and Show/Hide as the tray's tips do). Forms live in the tray, so
  `find`, `save`, `history` and the chooser put the tray out first (as ⌃⌥S always did).
  ⌃⌥S's open branch runs `tools.find` too. `test/settings-tools.test.mjs` (9 tests, including
  the bridge's value form).
- [x] 1.3 (P0, work 1h, T+4h 15m) The tray buttons and recents options through the registry;
  not drawn when taken over.
  *actual T+1h 30m.* Every tray button, the split chooser's rows, the strip's ✕ and the
  menu's Clear item call `settings.run`; the recents options, ⌃⌥B and the save directory's
  Use call `settings.set`. `hostSettings` `toolbar`: the recents menu keeps only Clear;
  `tools`: the ⋯ button is not drawn (the page's own route to the tray), and
  `command('toggleTools')` still opens it. **Fix found by the harness:** without a host the
  registry never had the manager (only the bridge attached it), so its writers and actions
  could not reach the components in a plain browser; `webtmux.js` now attaches the manager
  to the registry whether or not a host is there. This also fixes 04's hide button in a plain
  browser (it did nothing on 04's commit; `preview-no-host` now checks it). **Deviation:** the
  save and scrollback dropdowns hang right-aligned under their buttons; in the tray at 466 px
  the save form ran 24 px off the left edge (also when opened from the page's own tray);
  `_keepMenusOnScreen` nudges it right just enough, and changes nothing when it fits.
- [x] 1.4 (P0, work 1h, T+5h 15m) The harness part and `BREAK=tools`.
  *actual T+2h 20m.* Three parts (`toolbar-desk` 1400×860 with a host with no buttons,
  `toolbar-closed` 466×678 with the host's buttons and `hostSettings` `toolbar`, `tools`,
  `toolbar-no-host`), 33 new checks, plus one in `preview-no-host` (the hide button): 133/133.
  One code path: the recents menu's + and Show session (`settings.set`), the tray's Exposé
  and shortcuts buttons and the chooser's Left | right (`settings.run`, the same effect as
  `runAction`). With the tray closed at 466×678, `tools.save`, `tools.history` and
  `tools.find` open their forms inside the screen and `tools.clearRecents` asks on screen.
  `BREAK=tools` 127/132 (each one-path check and the no-host registry check fail).
- [x] 1.5 (P1, work 15m, T+5h 30m) README § Host bridge, *Settings*: the two groups and the
  value form. *actual T+2h 25m.*

### Phase 2 — full runs (sonnet; ends T+7h)

- [x] 2.1 (P0, wait 1h, T+6h 30m) `node --test`, `go test ./...`, every harness driver.
  *actual T+2h 50m.* Deviation: the drivers this group touches (the full set runs once on the
  branch after 06): `verify-host-settings` (and `BREAK=tools`), `verify-toolbar-fold`,
  `verify-toolbar-left-tools`, every `verify-recents-*` but `-preview` (run with 04),
  `verify-split-view`, `verify-scrollback-find`, `-save`, `-buffer`, `verify-help-overlay`,
  `verify-host-bridge`, `verify-host-input`, `verify-panel-region`, `verify-phone-width`,
  `verify-ux5`, `verify-ux6`, `verify-guards`.
- [x] 2.2 (P0, work 30m, T+7h) Compare with the baseline; `make verify-assets`; record counts
  under this task; leave the branch ready.
  *actual T+3h.* `node --test` 1038 (1023 + 15); `verify-host-settings` 133/133;
  `verify-toolbar-fold` 28, `verify-toolbar-left-tools` all pass, `verify-recents-clear` 20,
  `verify-recents-fit` 13, `verify-recents-queue` 14, `verify-recents-sync` all pass,
  `verify-split-view` 52, `verify-scrollback-find` 23, `-save` 18, `-buffer` 32,
  `verify-help-overlay` 56, `verify-host-bridge` 171, `verify-host-input` 354,
  `verify-panel-region` 117, `verify-phone-width` 49, `verify-ux5` 22, `verify-ux6` 23,
  `verify-guards` 12. `make verify-assets` in sync.

### Phase 3 — land (sonnet; ends T+9h 15m)

- [ ] 3.1 (P0, wait 2h, T+9h) The operator verifies the branch.
- [ ] 3.2 (P0, work 15m, T+9h 15m) Mark COMPLETE; land and remove the worktree; tell the master.

## Trade-offs and decisions

- Two groups: `toolbar` (settings, for the dialogue) and `tools` (actions, for the menu), so
  the app can draw each where it belongs.
- Forms that are used while looking at the output (find, save and transfer, scrollback size)
  stay in the page; the menu opens them.
- Copy mode and the sidebar toggle are already native buttons: not in `tools`.
- The build chip gets its first control here (master Q3 default: keep it).

## Risks and open questions

- The tray hangs below the toolbar when opened by `toggleTools`; with the host's menu, forms the
  menu opens (save, scrollback buffer) must still find a place: 1.4 checks each opens on screen
  at 466×678 with the tray closed.

## Status log

- 2026-11-16: plan written; not started.
- 2026-11-16: 0.1–2.2 done on the shared branch `feat/settings-groups` (ETA was T+9h 15m, now
  T+4h 30m); waits for the operator.
