# plan-webtmux-ios-settings-04-page-preview — the preview's dock, hide, size and default corner become registry settings the host can take over

**Status:** NOT STARTED — 0 of 10 tasks — 2026-11-16
**Kind:** subplan of plan-webtmux-ios-settings.md
**ETA:** T+7h 45m (work 4h 45m, wait 3h; range T+6h–T+1d); launch: not launched
**Master:** `/workspace/webtmux-ios/plan-webtmux-ios-settings.md` (the master lives in the app repo)

## Problem

See the master's `## Problem`. Specific to this subplan: the preview bar draws four dock
buttons and a hide button (`components/pip-overlay.js:817`, `:826`) and a resize grip (`:784`),
each writing `pip.*` directly (`:681`, `:718`, `:885`); the default corner for the next pin
(`pip.corner`, `:710`) has no control at all.

## Solution

- `resources/js/settings/preview.js`: `preview.edge` (choice: top, right, bottom, left),
  `preview.hidden` (toggle), `preview.barSize` (range in px for the bar's current axis, the
  grip's limits), `preview.corner` (choice of four corners), all `shared`; actions
  `preview.addFocused` and `preview.toggleHidden` are left to the tools group (subplan 07).
- `applies: false` for edge and bar size while the preview is in the panel region ("Shown as
  a grid in the panel").
- The dock and hide buttons and the grip's release call `settings.set`; with `hostSettings`
  containing `preview` the dock and hide buttons are not drawn; the grip and the tile buttons
  (pin to a corner, back to the bar, remove) stay: they act on what is being looked at
  (`/workspace/webtmux-ios/DESIGN-settings.md` § Preview).

## Done when

- `node --test test/` passes with new `test/settings-preview.test.mjs` (reads, writes, range
  limits per axis, `applies` in the region, the one-code-path check for dock, hide and grip).
- `verify-host-settings.js` preview part passes at 1400×860 (bar) and 720×1100 (panel region):
  `setSetting('preview.edge', 'right')` moves the bar and is pushed; `preview.barSize`
  changes the bar's thickness; `preview.corner` decides where the next pin goes; a press on a
  page dock button is pushed; edge answers `false` in the region; with
  `hostSettings: ['preview']` the dock and hide buttons are absent and the grip works.
- `BREAK=preview` (dock buttons write the store directly) makes the part fail.
- `go test ./...` and every existing driver as in the baseline (the preview drivers
  `verify-preview-*.js`, `verify-pip-*.js` included); `make verify-assets` in sync.

## Next

0.1 — gate on subplan 01, then create the worktree.

## Dependencies

- Subplan 01 landed (hard gate, task 0.1):
  `git -C /workspace/webtmux cat-file -e local-main:resources/js/settings-registry.js`.
- No dependency on the keyboard plans (user decision, 2026-11-16).
- May run beside 03, 05–07; the shared line is the group list in `settings-registry.js`:
  whichever lands second rebases onto `local-main` and reruns its suites.

## Worktree

Repo `/workspace/webtmux`, branch `feat/settings-preview`, path
`/workspace/webtmux-settings-preview`:
`git -C /workspace/webtmux worktree add /workspace/webtmux-settings-preview -b feat/settings-preview local-main`.
Stop if creation fails. Land with
`/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-settings-preview --target local-main --remove`.

## Phases

### Phase 0 — setup (sonnet; stop line: baseline recorded; ends T+30m)

- [ ] 0.1 (P0, work 10m, T+10m) Gate (above); create the worktree and branch; copy this plan in;
  stop if either fails.
- [ ] 0.2 (P0, work 20m, T+30m) Baseline: `node --test test/`, `go test ./...`,
  `verify-host-settings.js` and the preview drivers; record counts.

### Phase 1 — the group (sonnet; stop line: the part and its break check pass; ends T+4h)

- [ ] 1.1 (P0, work 1h, T+1h 30m) `settings/preview.js` and its unit tests.
- [ ] 1.2 (P0, work 1h 15m, T+2h 45m) Dock, hide and the grip's release through the registry;
  not drawn when taken over; `applies` with reasons.
- [ ] 1.3 (P0, work 1h, T+3h 45m) The harness part and `BREAK=preview`.
- [ ] 1.4 (P1, work 15m, T+4h) README § Host bridge, *Settings*: the preview group.

### Phase 2 — full runs (sonnet; ends T+5h 30m)

- [ ] 2.1 (P0, wait 1h, T+5h) `node --test`, `go test ./...`, every harness driver.
- [ ] 2.2 (P0, work 30m, T+5h 30m) Compare with the baseline; `make verify-assets`; record counts
  under this task; leave the branch ready.

### Phase 3 — land (sonnet; ends T+7h 45m)

- [ ] 3.1 (P0, wait 2h, T+7h 30m) The operator verifies the branch.
- [ ] 3.2 (P0, work 15m, T+7h 45m) Mark COMPLETE; land and remove the worktree; tell the master.

## Trade-offs and decisions

- The grip stays as well as the range: dragging is the natural way on a desktop; the range is
  for the host and for exact values.
- The preview's labels are the recents strip's options and belong to the toolbar group (07).
- Default corner gets its first control here (master Q3 default: keep it).

## Risks and open questions

- `pip.barSize` keeps one value per axis: the range shows the current axis's; changing the edge
  to the other axis changes which value the row shows (the push carries it).

## Status log

- 2026-11-16: plan written; not started.
