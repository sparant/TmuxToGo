# HANDOFF — item 98, connection ladder (phases 0–3 done, phase 4 written, 2026-11-23)

Plan: `/workspace/webtmux-ios/plan-connection-ladder.md` (app master). Worktrees:
`/workspace/webtmux-ladder` (this repo, `feat/connection-ladder`, rebased on local-main 88fd6d5) and
`/workspace/webtmux-ios-ladder` (app, `feat/connection-ladder` from master b4358a3, no changes yet).

## State

- `pkg/launch/ladder` (phase 1): the pure `Ladder` (`Step(Input) []Action`), the `Runner`
  (fake-clock capable, a context per run and per operation, one operation per rung), `Flight`,
  the 8 `LADDER_BREAK` rules, and 16 replays (10 incidents + 6 `desktop-*`). Phase 2 added
  `EventBrowser`, `DeadlineExpired(ctx)` (an operation's context says its deadline ended it,
  cause `ErrDeadline`), and no empty segment in a superseded log line.
- `pkg/launch/rungs.go` (phase 2): rungs 1–3 on the supervisor.
  1. listener: dial the front's port; rebuild = close it, serveFront relistens, wait for the new one.
  2. ssh: attempt alive and `Dial` opens; rebuild = start (or adopt) an attempt, wait for `Dial`.
  3. remote: `answerErr` through the forward; rebuild = wait for an answer, replacing an attempt
     that cannot be it. A successful check of an attempt not yet up also marks it ready.
  Adoption: an attempt alive, never up, and this run's own or younger than `wakeStuck`
  (foreground/wake/retry), `nudgeStuck` (network) or the rebuild deadline (others). Port
  collisions restart inside the rebuild (as before); `launcher-auth` is fatal (run returns it).
- `pkg/launch/supervise.go`: `run` only turns signals into ladder events (start, foreground +
  Prewarm, netReady as `network` or `wake`, the browser knock, `Dropped(2)` when an up attempt
  ends, `Dropped(3)` from the health check: 5 s × 3). `onState` words the console/state lines
  and runs the health check while running. Old bounce channels, stuck timers and back-off loop
  are gone.
- `pkg/launch/front.go`: a connection kicks and is piped only after its first byte (the
  listener check connects and closes silently).
- `webtmux-launch/wake_*.go`: Linux wake = CLOCK_BOOTTIME − CLOCK_MONOTONIC grew (exact; the
  wall-clock heuristic is off there); macOS = `kern.waketime` changed, heuristic beside it (not
  confirmed on a Mac); other = heuristic. Network change was already native (netlink/route socket).
- Tests: every listed supervisor test passes unchanged; of the six that change on purpose three
  still pass unchanged, three were adapted (deadline bounds; the stuck test's third part
  dropped), and all six are replays. `rungs_test.go` = whole ladder over the fake transport.
  `go test ./...` green; `-race` green on `./pkg/launch/... ./webtmux-launch/`.

## How to run Go here (no `go` on PATH)

    docker run --rm -v /workspace/webtmux-ladder:/src -v webtmux-gomod:/go/pkg/mod \
      -v webtmux-gocache:/root/.cache/go-build -w /src -e CGO_ENABLED=0 -e GOTOOLCHAIN=local \
      -e GOFLAGS=-buildvcs=false [-e LADDER_BREAK=<rule>] golang:1.23.12 go test ./pkg/launch/...

(`-race` needs `CGO_ENABLED=1`; ~105 s with `-count=2`.) Plain `./pkg/launch/...` ~50 s.
`gofmt` via the same image (`gofmt -l pkg/launch webtmux-launch`).

## Decisions (accepted by the operator 2026-11-23; plan text updated)

- One `Rebuild{run, rung}` action per rung, not `Rebuild(from)`.
- "Running" is a state, not a rung: the app's view rung is 6, not 7.
- A rung-tagged event at or above the rung being rebuilt is absorbed; outside events
  (no rung) always cancel and restart from rung 1.
- Back-off level resets only on reaching running; the cover is up until running.

## Desktop behaviour changes (intended)

- A foreground/network check of a dead connection now takes the rung's check deadline (ssh
  2 s, remote 3 s) instead of the 2 s quickCheck.
- A young attempt nudged by an event is no longer restarted on its own timer when it reaches
  `nudgeStuck`; the rebuild adopting it fails at its deadline (20 s), then back-off.
- An attempt that ends by itself while being waited for is a failed rebuild (back-off 1 s…),
  not an immediate "fresh" retry.
- The console prints one `ladder:` line per run segment.

## Merge notes

- item 13-02 (`feat/integrations-cli`) adds `Deps.AfterProbe` in `flow.go`; this branch does
  not touch `flow.go` or `cmd/`, so the rebase should be clean.

## Phase 3 (page, hosted driven mode) — done, commit 4595354 (rebased on local-main 92692c4)

- New `resources/js/ladder-bridge.js` (pure; `createLadderBridge`), `resources/js/link-driven.js`
  (`setDriven/isDriven`, `onSocketClosed`, `createOutbox`). `bindata/static/js` identical.
- `host-bridge.js` (kept in separate blocks so item 102's merge is mechanical): two imports, a
  `LADDER_FEATURE` const after `BRIDGE_VERSION`, a `// ---- the connection ladder` block before
  `scheduleState`, four methods (`hello/check/reconnect/socketClosed`) before `getProfile`, a
  `hello.features.push('ladder'); hello.driven = true` only when driven, `isDriven()` guard in the
  legacy `reconnect` command, `setDriven(init.driven === true)` + `onSocketClosed` wiring in
  `installHostBridge`, three API lines before `command:`. `terminal-unit.js`: `isDriven()` guards in
  onclose (report instead of retry timer), `_retryBurst`, `revive`; new `reopenNow`, `pingOnce`, outbox
  flush on open. Messages: `helloResult`, `checkResult`, `reconnectResult` (all tagged `runId`),
  `socketClosed { unit, primary }`. README § Host bridge documents it.
- Driven is set by the host in `__webtmuxHostInit.driven`; hello/features only say so when driven.
- `reconnectNow()` (split-manager's gone-window revival) is still on: it is a deliberate action,
  not recovery.
- Tests: `test/ladder-bridge.test.mjs`; driver `screenshots/harness/verify-ladder-bridge.js` (22
  checks); run `node --test test/` (1627 pass).
- Merge with `feat/view-description` (`/workspace/webtmux-view`, aff3baf): expected textual
  conflicts are only the `FEATURES` line / test feature lists (they add `'view'`; mine adds nothing
  there) and neighbouring inserts in `host-bridge.js`. After the merge add to the bridge object
  `reconcileLiveFeeds() { reconcileFeeds(); }`: `afterReconnect` already calls
  `bridge.reconcileLiveFeeds()` when present (plan 3.5 / 4.7), after a good `reconnectResult`.
  Re-copy `resources/js` to `bindata/static/js` after resolving.
- Detached run: `ladder-page-v1` (verify-page.sh with verify-host-bridge, verify-ladder-bridge,
  verify-reconnect-restore, verify-reconnect-status, verify-link-health, verify-return-redraw,
  verify-view-return). Marker `/workspace/.runs/ladder-page-v1.exit`.

## Phase 4 (app integration) — written, VM runs owed (2026-11-23)

Worktrees: this repo `feat/connection-ladder` rebased on local-main a5b27ae (7cdfe52, e62c25e on top
of phase 3); app `/workspace/webtmux-ios-ladder` `feat/connection-ladder` rebased on master 8e66be3
(239ac35 trial vendor, ddda678 go/mobile, 50fc1c6 Swift). Plan ticked on app master 5d740c1.

- **Go, webtmux** (`go test ./pkg/launch/... ./webtmux-launch/` green): `Deps.Ladder *LadderHost`
  (`Rungs` above 3, `Events <-chan ladder.Event`, `State`, `Log`), carried to the supervisor through
  an unexported `Env.ladder` so `launch()`/`adopt()` signatures did not change (13-02 merge stays
  clean). The supervisor appends the rungs, takes host events (a rung-tagged one keeps its rung so
  a run rebuilding that rung absorbs it; foreground also prewarms), and tees states and lines to
  the host. Tests: `host_ladder_test.go`. 4.7: `feeds-reconnect-storm.replay` + rule
  `no-feed-flight` (world model: the feed rung's rebuild re-applies each window's feed through
  `Flight`; README of replays documents `feeds:` and `slow feed`).
- **Go, app** (`scripts/go-test.sh ./...` green; `-race` on the ladder tests): `go/mobile/ladder.go`
  — `Session.UseLadder(PageRungs, LadderListener)` before Start; `Event(kind)` (foreground, network,
  retry, nav-failed→rung 4, socket-closed→rung 5; non-blocking, folds into one waiting);
  `RungDone(run, rung, rebuild, ok, detail) bool`; `PageRungs.Check/Rebuild(rung, run, deadlineMs)`,
  `Cancel(run)` (only for a superseded or stopped run, never a deadline); `LadderState`. Rung specs
  4–6: page 1 s/20 s, sockets 3 s/15 s, view 1 s/2 s. In ladder mode `Foreground`/`NetworkChanged`
  are shims for `Event`, and `NetworkChanged` no longer abandons the connection (the SSH check decides).
  The vendored copy is a TRIAL (239ac35, from e62c25e): redo with `scripts/export-webtmux.sh` after
  this branch lands on local-main (5.2); export-webtmux refuses a non-local-main pin.
- **Swift** (cannot compile here): `PageLadder.swift` (pure: answers by run id; `LadderLook` icon and
  cover mapping), `LadderBridge.swift` (go/mobile callbacks → main actor; `WebLadderIO`; the
  `StatusLook.ladder` builder), `Connection` ladder extension + hooks, `HostBridge` ladder block,
  `WebController` ladder block + three delegate hooks, `PageCoverOverlay` ladder branch,
  `StatusLook.lit` drawing, `--wt-ladder`. Linux: `scripts/linux-ladder-tests.sh` 15/15 (a broken drop
  rule fails 8 of them).
- **Decisions to confirm:** rung 4's rebuild loads with a fresh `Session.Login` (SignIn/Open are
  only kept); a page without the bridge (release v0.5.0) or without `ladder` passes rungs 4–5 on its
  hello/absence and link state, so the ladder works against the release page the plain UI target
  runs; Retry/Check Connection while live are a `retry` event, not a new session.

### Owed to the VM (in this order)

1. `scripts/bind-ios.sh` (the framework gains `MobilePageRungsProtocol`, `MobileLadderListenerProtocol`,
   `MobileLadderState`, `useLadder`, `event`, `rungDone`), then build; fix compile errors in
   `LadderBridge.swift`, `Connection.swift` (extension), `HostBridge.swift`, `WebController.swift`,
   `HostControls.swift`, `PageTheme.swift`, `ConnectionView.swift`.
2. `ios test … -only-testing:WebtmuxTests/PageLadderTests -only-testing:WebtmuxTests/LadderLookTests
   -only-testing:WebtmuxTests/ConnectionLadderTests -only-testing:WebtmuxTests/HostBridgeLadderTests
   -only-testing:WebtmuxTests/DebugLaunchTests` (branch rule: touched classes only), plus
   `HostBridgeTests`, `PageCoverTests`, `ReconnectStatusTests`, `ConnectionHealthTests`,
   `PageRelinkTests` (unchanged behaviour with the ladder off).
3. 4.2a: on the device bar, check the template rendering still shows the dim arcs of
   `wifi` + `variableValue` (baked `.alwaysOriginal` image); if not, draw the parts ourselves.
4. 4.4: `WTUI_LADDER=1 scripts/ui-tests.sh --only LadderUITests/testConnectAndTheStatusIconClimbs
   --only LadderUITests/testBackgroundReturnKeepsThePage`, then `WTUI_LADDER=1` over ConnectUITests,
   ReturnUITests, SplitLayoutUITests (the plain target runs the release page: for driven mode build
   the app's bundled webtmux from this branch). No true NWPath change on the simulator: Check
   Connection stands in; the device soak covers it.
5. 4.6: `scripts/ui-tests.sh --only LadderUITests/testKilledRemoteWebtmuxRecovers --only
   LadderUITests/testDroppedSSHRecovers --only LadderUITests/testSixtySecondsInTheBackgroundRecovers`
   (new control route `/kill-webtmux`); read the first failing rung in the attached `ladder:` lines,
   and whether rung 2's check pays its 2 s deadline after a suspend (plan risk).

### Shared with item 102 (view-description, `/workspace/webtmux-ios-view`)

Touched by both: `HostBridge.swift` (mine: `initScript(driven:)` + its two call sites, `onLadderPage()`
after `hellos += 1` and after `presence = .absent`, a `case "helloResult", …` before `default:`, a
`// MARK: the connection ladder` block before `// MARK: views off screen`; 102 adds `viewRev`,
`onScene*`, `case "intent"`, `sendView` — different hunks, `sendView` sits just before the same MARK
as my block, so expect one adjacent-insert conflict there), `WebController.swift` (mine: a ladder block
at the end of the class and three delegate hooks; 102: `scene`, `wireScene`), `HostControls.swift`
(mine: `StatusLook.lit`, the status icon branch, `value`; 102: 5 lines elsewhere). Not touched:
`TerminalScreen.swift`. Rung 6 (view applied) is a passing stub in `WebLadderIO.checkView/applyView`;
after 102 lands, wire it to `SceneHost`'s rev echo, and the page's `reconcileLiveFeeds() { reconcileFeeds(); }`.

## Next task

Phase 4 task 4.4 after the VM list above (1–3) passes; then 4.5 (fix what 4.4 finds, each
behaviour fix with a replay or ladder unit case) and 4.6's runs. Phase 5 then deletes the old
recovery and does the real vendor (5.2).
