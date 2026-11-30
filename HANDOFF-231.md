# HANDOFF 231 — captures get a bounded ring like the clipboard

Branch `feat/capture-ring-231` (worktree `/workspace/webtmux-w-capring231`, from local-main e24392d). Not landed.

## Planning checks (answered with evidence before building)

**(a) Previews and scrubs do not touch the recency.** The last-used order is `captureCache.accessed`
(capture-cache.js), persisted as the state blob's `recent` section (`{seq, windows:[[id,seq]…]}`).
Its only writer was `CaptureCache.markAccessed`, called from one place, `SplitManager.noteItemAccess`
(split-manager.js ~3484). Its callers are committed switches only: the select of a window
(~3159, `!suppressed && !unit.cover`), a focus that `focusIsVisit` allows (~2988/3008), the walk's
commit (~6064/6085), the feed commit (~6504), reader/capture opens (~2653–2664). visit-rule.js (item
188) states the rule ("nothing else is recorded: a preview (a hover, a hold-scrub, the switcher bar's
or the picker's stops), a pass-through…") and test/visit-rule.test.mjs pins it; hold-scrub.js and
hover-preview.js call none of markAccessed/noteItemAccess/noteAccess (now asserted in
test/capture-ring.test.mjs). So `accessed` is already the view-switch recency; it is used as is.
The page driver also checks it end to end (a hover preview of C does not save C's capture).

**(b) Creating a capture bumps its window.** It did not before: opening the capture records the
*reader item* (`cap:N`, a local, non-window key), not the window. Now (1) the server ranks the window
of the capture being stored first, outright, at the prune (`CaptureDrops` `top`), so the prune at
creation never depends on a state write racing the capture; (2) the page records the use in
`openReader` for a new stored capture (not a restore, not a preview) — but only when another window
leads the windows in `accessed` (`windowNeedsBump`). Capturing the window being viewed (the usual
case: it is already the newest window) therefore writes nothing, so the Last used toggle (item 188)
keeps its exact A↔B order; only reader/mark keys ever rank above it, and they do not rank captures.

**(c) One owner prunes: the server, at capture creation.** webtty/reader.go: after a stored snapshot
succeeds (the existing `stored` path, which already refreshes the layout), it calls
`PruneCaptures(name)` on the controller before the layout push. All ring read-modify-writes share
`ringMu` (ring.go) with the clipboard ring, so two connections never prune concurrently. The
recency it reads is the one the page records: `Controller.windowRecency` reads the state blob in
the connection's own `stateReadOrder()` (view profile's option, seed, then `@wt_state`), first
valid JSON — the same rule the layout read uses — and keeps only window ids.

**(d) Pins server-side like the clipboard's.** `@wt_cap_pins` (server option, comma list of capture
buffer names; a capture name cannot hold a comma, and each entry is validated with the capture name
pattern), limit in `@wt_cap_size`. Both are read in the clipboard ring's own command list
(`ringOptionsArgs`) and ride `Layout.Ring` as `capSize`/`capPins` — no extra tmux fork per push.
Each capture row in the Captures panel has a Pin/Pinned control (and a Pin/Unpin item in its ⋯
menu); hidden on read-only connections and on servers without the ring.

**(e) Migration — decision needed from the user.** Built as: no prune on upgrade or start. The first
capture made after the upgrade (or the first change of the limit) prunes the existing captures
down to the limit once, by the same rule (pinned ones never). Nothing is deleted just by
upgrading, and before that first capture the user can pin what they want kept. If the user prefers
a one-time "keep all" (raise the limit to cover what exists), that is a few lines in
`pruneCapturesLocked` behind a `@wt_cap_migrated` flag, like `MigrateRing`. **Ask the user.**
(Note the page already restores at most 30 captures, MAX_RESTORE, so older ones were invisible.)

## Design

Server (`pkg/tmux/capring.go`, new; `ring.go` 2 small edits):
- `CaptureDrops(caps, pinned, limit, recency, live, top)` — pure rule: unpinned only; rank class
  top-window (capture being made) < live window < gone window; within a class by window recency
  desc, then capture time desc (newest kept). Everything past `limit` drops.
- `PruneCaptures(made)` — reads the ring, lists buffers, drops stale pins from `@wt_cap_pins`,
  reads recency (state blob) and live windows (`list-windows -a -F #{window_id}`; empty/err = all
  live), deletes the drops (never `made`).
- `SetCapSize(n)` clamps 1..50 and prunes at once (as clipboard SetSize drops slots).
- `PinCapture` / `UnpinCapture`. Unpinning never deletes at once; the ring applies at the next
  capture or limit change (an unpinned old capture would otherwise vanish under the finger).
- webtty: buffer-action ops `capPin`/`capUnpin` (name) and `capSize` (size), write-gated as all
  buffer actions; optional `CapRingController`/`capturePruner` interfaces like the ring's.

Page:
- `resources/js/capture-ring.js` (new, pure): `capRingOf(layout.ring)`, `capRingChanged`,
  `pinAction`, `sizeAction`, `windowNeedsBump`.
- split-manager.js: `capRing` read in `_syncCaptures` (relist + `settings.notify()` on change),
  `pinCapture(key, pin)`, `setCaptureLimit(n)`, the bump in `openReader`, `pinned` on each
  `sidebar.captures` row (null = no ring).
- components/sidebar-copy.js: `capPin(c)` chip in the row's meta line + ⋯ menu item.
- settings/sidebar.js: `sidebar.captureEntries` "Captures kept", shared range 1..50.
- Display unchanged: rows stay grouped by window with marks beneath; dropped captures leave via
  the existing "forgotten elsewhere" path of `_syncCaptures`, their marks via the orphan-mark sweep,
  their names via `_compactCaptureNames`.

## Commits

- 4f3d05a server: captures' ring (limit, pins, prune by last-used window) + Go tests
- 7c18762 page: pin per capture row, Captures kept setting, capture bumps its window + node tests
- 5c7e112 page driver `screenshots/harness/verify-capture-ring.js`
- this handoff

## Results

- Go (docker golang:1.23.12) `go test ./pkg/tmux/ ./webtty/`: ok (new: capring_test.go in both).
- node `node --test test/`: 1881 pass, 0 fail (new test/capture-ring.test.mjs; settings-sidebar
  test now lists seven entries and covers Captures kept).
- `make verify-assets`: OK (bindata synced); `make check-js`: OK.
- Page driver verify-capture-ring.js fails without the change: its first check needs
  `layout.ring.capSize`, absent on local-main, and without pruning the capture counts never fall.
- Page verify p231-verify (EXIT=0, log /workspace/.runs/p231-verify.log): node pass, go ./... ok,
  build ok; verify-capture-ring.js 14/14, verify-captures-in-tmux.js 23/23,
  verify-clipboard-ring.js 193/193, verify-captures-panel.js 9/9.

## App-side changes needed

None. The new setting reaches the app through the settings registry snapshot the bridge already
mirrors (no id lists in webtmux-ios reference the sidebar entries); no new app↔page messages, no
timers.

## Notes / follow-ups

- The page's state writes are debounced ~400 ms; a capture within that window of a switch still
  ranks its own window first (server `top`), only the relative order of the others may lag one
  switch.
- Lanes touching host-bridge.js (232), panels (233) and services (106): 231 changes none of
  host-bridge.js, panel-host.js or services; it edits split-manager.js (3 small hunks),
  sidebar-copy.js (capture row) and settings/sidebar.js (one entry).
