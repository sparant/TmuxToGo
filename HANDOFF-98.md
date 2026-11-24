# HANDOFF — item 98, connection ladder (phases 0–1 done, 2026-11-23)

Plan: `/workspace/webtmux-ios/plan-connection-ladder.md` (app master). Worktrees:
`/workspace/webtmux-ladder` (this repo, `feat/connection-ladder` from local-main ca0f097) and
`/workspace/webtmux-ios-ladder` (app, `feat/connection-ladder` from master b4358a3, no changes yet).

## State

- `pkg/launch/ladder` (new, no other package touched):
  - `ladder.go`: the pure `Ladder` (`Step(Input) []Action`). Inputs `Event`, `CheckResult`,
    `RebuildResult`, `Deadline{Run,Rung,Op}`, `BackoffDone{Seq}`, `Stop`. Actions `Check`,
    `Rebuild` (one per rung, in order, from the first failure up), `Cancel{Run}`,
    `ScheduleBackoff`, `CancelBackoff`, `SetState`, `Log`. `Builtin()` = rungs 1–3 (listener,
    ssh, remote; check deadlines 1/2/3 s, rebuild 2/15/20 s).
  - `runner.go`: `Runner` + `Rung` interface (`Spec()`, `Check(ctx, run)`, `Rebuild(ctx, run)`),
    injectable `Clock`, a context per run and per operation (cancelled at its deadline),
    one operation in flight per rung, `OnState`/`OnLog` listeners delivered in order.
  - `flight.go`: `Flight[K]`, single flight per key (for 4.7's feed keys).
  - `rules.go`: the 8 breakable rules (`LADDER_BREAK=<rule>`), each the pre-ladder behaviour.
  - `testdata/replays/`: 10 replays (items 0, 14, 15, 39, 62, 88, 97, logs 21:56, 05:53, and
    the 2026-11-23 18:38 log); README explains the format and the world model.
- Tests: `TestReplays` (pure + Runner on a fake clock), `TestReplaysFailUnderTheirBreak`
  (each replay fails under its rule; every rule is guarded), unit tests in `ladder_test.go`,
  `runner_test.go`, `flight_test.go`. Stable over 150 runs and 20 runs under `-race`.

## How to run Go here (no `go` on PATH)

    docker run --rm -v /workspace/webtmux-ladder:/src -v webtmux-gomod:/go/pkg/mod \
      -v webtmux-gocache:/root/.cache/go-build -w /src -e CGO_ENABLED=0 -e GOTOOLCHAIN=local \
      -e GOFLAGS=-buildvcs=false [-e LADDER_BREAK=<rule>] golang:1.23.12 go test ./pkg/launch/...

(`-race` needs `CGO_ENABLED=1`.) Full `./pkg/launch/...` takes about 45 s, all green.

## Decisions taken in phase 1 (check against the plan before phase 2)

- Rebuild is one action per rung (`Rebuild{run, rung}`), not `Rebuild(from)`, so the cover
  text and log follow the rung being rebuilt. `Deadline` carries the `Op`.
- "Running" is the state reached when all configured rungs are verified, not a rung. With the
  app's rungs (listener ssh remote page sockets [view]) the view rung is index 6, where the plan
  says 7; the icon mapping should read `Verified`/`Rungs` from `State`.
- An event about the rung being rebuilt, or one above still to be rebuilt (e.g. `Dropped(2)`
  from the old SSH while rebuilding 2), is absorbed; a rung already rebuilt in this run is new
  and its loss restarts. Events with `Rung` 0 always restart.
- Back-off level resets only when a run reaches running; an event cancels the wait but keeps
  the level.
- The cover is up until running; a rebuild or back-off raises it with `Delay` 300 ms from
  hidden; alive checks never raise it.
- The phone logs for items 0–97 (2026-11-18…20) are not in `/workspace/webtmux-client-logs/`
  (it starts 11-22): those replays are reconstructed from WORKLIST.md. Worth a look by the user.

## Next task

Phase 2, task 2.1: extract `CheckListener`, `CheckSSH`, `CheckRemote`, `Rebuild(from)` and
`Relisten` from `pkg/launch/supervise.go` (behaviour unchanged, existing supervisor tests
pass), then 2.2 wraps them as `ladder.Rung`s 1–3.
