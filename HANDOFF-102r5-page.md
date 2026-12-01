# 102 R5 page half: the tools tray (6b.9 (a))
Branch feat/view-tools-tray-102r5 (from local-main f837b16). Names match the app (`toolsTray`, `viewToolsTray`, intent `toolsTray` with `open`).
- view-apply.js: `toolsTray` kept only as a boolean; `planTray(want, now)`.
- host-bridge.js: `viewToolsTray` in FEATURES; applyView step 6b runs the `toggleTools` command (inside gate.run) when the view's tray differs from `toolbar.toolsOpen` (skipped when the toolbar is hidden or formsAlone). `gate.setTray` records whether the applied view carries the field.
- view-gate.js: `toolbar._toggleTools` is wrapped; while the applied view carries `toolsTray` the call posts `{intent:'toolsTray', open:!toolsOpen, rev}` and changes nothing (covers the fold button, the tray's close, the tray folding when the sidebar opens, settings openTray). Open is an intent too, otherwise the next view would undo it. A view without the field (older app) leaves toggling to the page and the `toggleTools` command, as before.
- Tests: view-apply, host-view (full flow incl. older app), view-gate-writes (no `.toolsOpen =` outside toolbar.js; gate wraps `_toggleTools`; runCommand caller count 5), host-bridge feature lists. node: 1878 pass. JS mirrored to bindata/static/js.
- Driver: screenshots/harness/verify-view-tools-tray.js (new, Chromium+WebKit, 22 checks) and verify-host-bridge.js (192) via run r5tray-verify: all pass. BREAK=nogate not run.
- Notes: toolbar.js line numbers in the app handoff are stale (`_toggleTools` is ~4152). I ran `git config --global --add safe.directory` once (the repo needed it).
- BREAK=nogate checked by the lead 2026-11-30 (run r5tray-break): 16/22, the intent checks fail as they should.
