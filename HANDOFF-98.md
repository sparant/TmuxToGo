# HANDOFF — item 98, connection ladder (phases 0–2 done, 2026-11-23)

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

## Next task

Phase 3, task 3.1: `hello(runId)` and `check(runId)` in the page's `host-bridge.js`.
Phase 4 will need a way to hand the supervisor the host's rungs 4–6 and its events
(likely `Deps` fields); the `Foreground`/`NetworkChanged` shims still work as events until 5.2.
