# plan-webtmux-ios-settings-04-page-preview — the preview's dock, hide, size and default corner become registry settings the host can take over

**Status:** READY FOR LANDING — 8 of 10 tasks (the operator's verification and the landing remain) — 2026-11-16
**Kind:** subplan of plan-webtmux-ios-settings.md
**ETA:** T+3h (wait 2h: the operator's verification; work 15m: land); launch: 2026-11-16 (T0, after 03)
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

3.1 — the operator verifies `feat/settings-groups` (shared with 03, 05–07; this subplan is its
second commit) and lands it.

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

**Deviation (the operator, 2026-11-16):** subplans 03–07 run one after the other in ONE
worktree and branch, to avoid five rebases of the same files: branch `feat/settings-groups`,
path `/workspace/webtmux-settings-groups`, created from `local-main` `25d4154`. One commit per
subplan (order 03, 04, 07, 05, 06); the operator lands the branch.

## Phases

### Phase 0 — setup (sonnet; stop line: baseline recorded; ends T+30m)

- [x] 0.1 (P0, work 10m, T+10m) Gate (above); create the worktree and branch; copy this plan in;
  stop if either fails. *actual: the shared worktree (§ Worktree), on top of 03's commit.*
- [x] 0.2 (P0, work 20m, T+30m) Baseline: `node --test test/`, `go test ./...`,
  `verify-host-settings.js` and the preview drivers; record counts.
  *actual T+5m: after 03: node 1015, `verify-host-settings` 72. The preview drivers were not
  run before the change (01's landing ran them all green at `25d4154`, every one exit 0).*

### Phase 1 — the group (sonnet; stop line: the part and its break check pass; ends T+4h)

- [x] 1.1 (P0, work 1h, T+1h 30m) `settings/preview.js` and its unit tests.
  *actual T+30m.* `preview.edge` (`top`,`right`,`bottom`,`left`), `preview.hidden` (toggle),
  `preview.barSize` (range, px, `min` 80, `max` three quarters of the window along the current
  axis, a function read per snapshot: the registry feature added in 03's commit),
  `preview.corner` (`tl`,`tr`,`bl`,`br`), all `shared`. The writers call the preview's own
  setters (`setEdge`, `setHidden`, new `setBarThick`), which re-lay the bar out, and write the
  store directly only before the preview exists. `test/settings-preview.test.mjs` (8 tests).
- [x] 1.2 (P0, work 1h 15m, T+2h 45m) Dock, hide and the grip's release through the registry;
  not drawn when taken over; `applies` with reasons.
  *actual T+50m.* The grip's double-click reset also goes through `settings.set` (clamped to
  the axis's limit; before, 200 px was set unclamped). With `hostSettings` `preview` the
  bar's whole button cluster (four docks and hide) is not drawn; the grip and the tile
  buttons stay. Edge and size: `applies: false`, "Shown as a grid in the panel", while the
  preview's placement is `region`.
- [x] 1.3 (P0, work 1h, T+3h 45m) The harness part and `BREAK=preview`.
  *actual T+1h 20m.* Three parts (`preview-desk` 1400×860 hosted, `preview-book` 720×1100
  region, `preview-no-host`), 27 new checks: 99/99. One code path for the dock-right and
  dock-top buttons, the hide button and a 60 px grip drag (each its own write and push, equal
  to `setSetting`'s). `BREAK=preview` 94/99 (the four one-path checks and the no-host
  registry check fail).
- [x] 1.4 (P1, work 15m, T+4h) README § Host bridge, *Settings*: the preview group.
  *actual T+1h 25m;* also one sentence that `options`, `min` and `max` can change between
  messages.

### Phase 2 — full runs (sonnet; ends T+5h 30m)

- [x] 2.1 (P0, wait 1h, T+5h) `node --test`, `go test ./...`, every harness driver.
  *actual T+1h 50m.* Deviation: the drivers this group touches (the full set runs once on the
  branch after 06): `verify-host-settings` (and `BREAK=preview`), every `verify-pip-*` and
  `verify-preview-*`, `verify-recents-preview`, `verify-host-bridge`, `verify-panel-region`,
  `verify-phone-width`, `verify-host-input`.
- [x] 2.2 (P0, work 30m, T+5h 30m) Compare with the baseline; `make verify-assets`; record counts
  under this task; leave the branch ready.
  *actual T+2h.* `node --test` 1023 (1015 + 8); `verify-host-settings` 99/99 (72 + 27);
  `verify-pip-drop-closed`, `verify-pip-sync` all pass; `verify-pip-label-format` 15,
  `verify-pip-tile-tip` 20, `verify-preview-bar-resize` 15, `verify-preview-bar-right` 12,
  `verify-preview-glow` 27, `verify-preview-reorder` 32, `verify-preview-selection` 9,
  `verify-preview-slots` 38, `verify-recents-preview` 15; `verify-host-bridge` 171,
  `verify-panel-region` 117, `verify-phone-width` 49, `verify-host-input` 354. `make
  verify-assets` in sync.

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
- 2026-11-16: 0.1–2.2 done on the shared branch `feat/settings-groups` (ETA was T+7h 45m, now
  T+3h); waits for the operator.
- 2026-11-16: found while building 07: in a plain browser (no host) the registry had no manager,
  so this group's hide button did nothing on this subplan's commit (edge and size fell back to
  the store and worked). Fixed in 07's commit (`webtmux.js` attaches the manager to the
  registry); `preview-no-host` now checks the hide button. Land 04 together with 07.
