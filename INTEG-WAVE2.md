# INTEG-WAVE2 (page): integration branch for the wave 2 VM set (2026-11-23)

The integration is `integ/wave2` in `/workspace/webtmux-integ`, built from local-main d15086f. It exists only
for the VM pass: fixes go back to each item's branch, and the items land on their own. The app's full record
is in webtmux-ios `integ/wave2`, INTEG-WAVE2.md. The app vendors this branch's 1db56c1 as a TRIAL and pins
WEBTMUX_PIN to it.

Merged with --no-ff, in this order: feat/view-description (102), feat/connection-ladder (98, with the
launcher), feat/recents-under-strip (118). feat/remote-services is not merged yet.

Conflicts and resolutions:
- 98, `host-bridge.js` imports: kept both sets. Then added `reconcileLiveFeeds() { reconcileFeeds(); }` to
  the bridge object (HANDOFF-98).
- 118, `host-bridge.js` FEATURES and the lists in `test/host-bridge.test.mjs`:
  `… 'workQueue', 'view', 'recentsStrip'`.
- `bindata/static/js` was re-copied from `resources/js` and is identical.

Checks: `node --test test/` passes 1652/1652. `go vet` (launch) is clean. `go test ./...` in golang:1.23.12
passes.
