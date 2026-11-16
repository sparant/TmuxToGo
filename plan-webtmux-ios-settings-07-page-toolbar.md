# plan-webtmux-ios-settings-07-page-toolbar — the toolbar's options become registry settings and the expanded tools become registry actions a host can draw as a menu

**Status:** NOT STARTED — 0 of 11 tasks — 2026-11-16
**Kind:** subplan of plan-webtmux-ios-settings.md
**ETA:** T+9h 15m (work 6h 15m, wait 3h; range T+7h–T+1d 2h); launch: not launched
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

0.1 — gate on subplan 01, then create the worktree.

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

## Phases

### Phase 0 — setup (sonnet; stop line: baseline recorded; ends T+30m)

- [ ] 0.1 (P0, work 10m, T+10m) Gate (above); create the worktree and branch; copy this plan in;
  stop if either fails.
- [ ] 0.2 (P0, work 20m, T+30m) Baseline: `node --test test/`, `go test ./...`,
  `verify-host-settings.js`, the toolbar and recents drivers; record counts.

### Phase 1 — the groups (opus; stop line: the part and its break check pass; ends T+5h 30m)

- [ ] 1.1 (P0, work 1h, T+1h 30m) `settings/toolbar.js` and its unit tests.
- [ ] 1.2 (P0, work 1h 45m, T+3h 15m) `settings/tools.js`, the value form of `runAction`, and
  their unit tests.
- [ ] 1.3 (P0, work 1h, T+4h 15m) The tray buttons and recents options through the registry;
  not drawn when taken over.
- [ ] 1.4 (P0, work 1h, T+5h 15m) The harness part and `BREAK=tools`.
- [ ] 1.5 (P1, work 15m, T+5h 30m) README § Host bridge, *Settings*: the two groups and the
  value form.

### Phase 2 — full runs (sonnet; ends T+7h)

- [ ] 2.1 (P0, wait 1h, T+6h 30m) `node --test`, `go test ./...`, every harness driver.
- [ ] 2.2 (P0, work 30m, T+7h) Compare with the baseline; `make verify-assets`; record counts
  under this task; leave the branch ready.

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
