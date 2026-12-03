# HANDOFF 269: the view's Work Queue in a panel region left the Windows list over it

Branch `fix/wq-region-269` in `/workspace/webtmux-269`, from `integ/wave16-page` 77ae902. Page only;
no app change needed (the app's view already says `workQueue` shown; the page applied it wrong).
Not merged, landed or pushed.

## Cause (diagnosis confirmed)

- `planPanel` (resources/js/view-apply.js), in a panel region, turned the target `workQueue` into
  `setWorkQueue(true)` alone. That command opens Exposé in its queue mode (`ex.openOverlay('queue')`),
  already in the region's placement, but it does not set the region's panel.
- The region's panel (`shown` in resources/js/panel-host.js) follows the page's own Exposé event only
  in `onExpose`, which returns early while the app writes the view (`viewWriter`, the item 227 gate).
  So `shown` stayed `windows` (or `preview`, `lastUsed`, `none`): `place()` never ran, the sidebar was
  never collapsed, the preview stayed in the region, Last used stayed shown.
- Exposé worked because its region plan is `showPanel('expose')`, which sets `shown` and runs `place()`.
- Side effect, same cause: a later view switching the queue to Exposé (`setExpose(true)`, a mode
  switch) also left the stale panel up (the bridge test's expose case caught this).

## Fix

`planPanel`, region, target `workQueue`: `setWorkQueue(true)` and then `showPanel('expose')` unless
the current panel is Exposé already (then it is a mode switch in place). `showPanel('expose')` makes
Exposé the region's panel: `place()` collapses the sidebar, parks the preview, hides Last used, and does
not reopen Exposé (it is open, in queue mode). The order (queue first) avoids opening Exposé in its
windows mode and switching. Leaving the queue needed no change: `showPanel(<other>)` closes Exposé in
`place()`, `setExpose(true)` switches the mode with Exposé the panel. The item 227 gate is untouched:
the change is in how the app's view is applied, inside `gate.run`. `state.panel` reports `expose` for
the queue in a region (README § State fields lists no `workQueue` panel; `workQueueOpen`/`wq` says
which mode), which is what the app's test reads (`wq == true && sidebarOpen == false`).

Mirrored to `bindata/static/js/view-apply.js` (`diff -r resources/js bindata/static/js` clean).

## Tests

| Test | Before fix (44e4161) | After fix (7103325) |
|---|---|---|
| test/view-apply.test.mjs: region, every panel → workQueue; workQueue → every panel | 1 fail | pass |
| test/host-view.test.mjs: bridge + real panel host in a region, view windows/marks/pinned/expose/lastUsed/nothing → workQueue → windows → workQueue → expose → workQueue → nothing | 6 fail (panel stayed windows/marks/preview/lastUsed/none; expose case: stale panel after queue → Exposé) | 6 pass |
| `node --test test/` | 1992/7 | 1999/0 |
| verify-dot-tap-timing.js, new case "item 269 propped, by the view" (propped Duo profile, view writer, region): view Windows → view workQueue: queue open, sidebar closed, panel expose (from the host state messages); the queue's dot topmost under its centre; dot tap turns the page; view Windows again restores the list | 24/27: `{"sidebarOpen":true,"panel":"windows","wq":true}`, topmost `button.window-tab`, tap left page 1/4 | 27/27 |

"The other terminal" as the panel half's content is `kind: 'none'` to `planPanel` (planOther handles the
terminal); the `none` rows cover it.

## Runs

- `v269-before` (`verify-page.sh … verify-dot-tap-timing.js`, tree without the fix): EXIT=1; node 1992/7,
  go ok, verify-dot-tap-timing 24/27 (the three item 269 checks), verify-desktop-layout 235/235.
- `v269-after` (`verify-page.sh … verify-dot-tap-timing.js verify-compact-dots.js verify-work-queue.js
  verify-view.js verify-panel-reveal.js` + required verify-desktop-layout.js): EXIT=1 only by
  verify-view.js 56/58; node 1999/0, go ok, verify-dot-tap-timing 27/27, verify-compact-dots 53/53,
  verify-work-queue 25/25, verify-panel-reveal 5/5, verify-desktop-layout 235/235.
  verify-view's two failures (chromium and webkit: "the same view twice … sends no state message",
  12→13 messages) are on the closed phone's profile with NO region (`panel: null`), a path this change
  does not touch (planPanel's non-region branch is unchanged). See `v269-baseview` below.
- `v269-baseview`: verify-view.js REPEAT=2 on base 77ae902 and on this branch: the same failure on BOTH, unchanged by this branch: base 77ae902 57/58 twice (chromium "the same view twice … sends no state message", 12→13), branch 7103325 57/58 twice (the same check). So it is already on integ/wave16-page (webkit fails it only some runs); it is not this item's and needs its own worklist item (an extra host message after a repeated view on the no-region phone profile, possibly a timing echo from 246/263; not investigated here).

Logs: `/workspace/.runs/v269-{before,after,baseview}.log`.
