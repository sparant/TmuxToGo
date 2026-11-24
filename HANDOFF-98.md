# HANDOFF — item 98, connection ladder (phases 0–3 done, 2026-11-23)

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

## Next task

Phase 4, task 4.1: bind the ladder in `go/mobile` (start/stop, `Event(kind)`, the `Rung` callback
interface for rungs 4–6 with `Check/Rebuild/Cancel(runId)`, state and log listeners). The page side
it calls is the Phase 3 API above. Phase 4 also needs a way to hand the supervisor the host's rungs
4–6 and events (likely `Deps` fields); `Foreground`/`NetworkChanged` shims still work as events until 5.2.
