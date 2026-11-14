# Plan: webtmux launcher as a library (`pkg/launch`)

`plan-webtmux-launcher-lib.md`, created 2026-11-13. A webtmux plan, executed on a worktree of
`/workspace/webtmux` and landed on `local-main`. Split `webtmux-launch/` (`package main`, ~10.2k
lines) into an importable package, so that other front-ends run the **same** probe → deploy →
start → supervise code over a different SSH transport. **The CLI's behaviour and output stay the
same. Every existing launcher test passes unchanged, or moves with its code.**

Two consumers are waiting for it:

- **The iPhone app** (`/workspace/webtmux-ios`, master plan `plan-webtmux-ios.md` there): a
  standalone repo that will ship to the App Store. It copies only `pkg/launch` and what that
  imports into its own tree, and runs it over `golang.org/x/crypto/ssh` (iOS has no `ssh` binary).
  Nothing in webtmux depends on that repo.
- **The multimachine hub** (`plan-webtmux-multimachine-launcher.md`): its decision 1 ("Extract,
  don't rewrite") is this extraction. Its task 1.2 is delivered here, and its later tasks build on
  `pkg/launch`.

## Gate and waiver

No gate: the user directed this split to start on 2026-11-13. It is useful to the hub whatever the
iPhone toolchain work finds, so it does not wait for it.

**Waiver (the user, 2026-11-13):** `plan-webtmux-portable-launcher.md` is 36/38, and its two open
items are verification-only (3.15e, the fetch-path tests deferred until a published release, and
3.21, the real-world Mac check). They do not block this split. Before 3.15e is written, point it
at `pkg/launch`.

## Worktree

- Repo `/workspace/webtmux`, branch `feat/launcher-lib`, path `/workspace/webtmux-launcher-lib`.
- Setup: `git -C /workspace/webtmux worktree add /workspace/webtmux-launcher-lib -b feat/launcher-lib local-main`
  (the plan is already on `local-main`).
- Every edit goes in `/workspace/webtmux-launcher-lib`, never in `/workspace/webtmux` (live webtmux
  instances and other lanes use that checkout).
- Finish: `/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-launcher-lib --target local-main --remove`.

## Worktree Reference

- Go runs in docker (module and build caches in named volumes):
  `docker run --rm -v /workspace/webtmux-launcher-lib:/src -v webtmux-gomod:/go/pkg/mod -v webtmux-gocache:/root/.cache/go-build -w /src golang:1.23.12 go test ./webtmux-launch/... ./pkg/...`.
  `make test` covers JS/hooks/assets. `make launcher` cross-compiles the launcher, which must stay a
  static, cgo-free binary for darwin, linux and windows.
- Move files with `git mv` so their history follows them. One seam per commit; the tests are green at every commit.
- Subagents: Opus for L1 (the survey) and L2.2 (the Transport seam), Sonnet for the mechanical moves and tests.

## Target shape

```
pkg/launch/            probe, connect, deploy, source, versions, config, stamp, staleness,
                       supervise, front, traffic, adopt, update  (library, no os.Exit, no direct stdout)
  transport.go         type Transport interface { Run; RunWithStdin; Attempt(ctx, remoteCmd, stdinLine, forwardTo) (Attempt, error) }
                       type Attempt interface { Dial() (net.Conn, error); Done() <-chan error; Close() }
  ui.go                type UI interface { Out() io.Writer; Prompt(...); SignIn(url string, token string) error }
  env.go               type Env struct { ConfigDir, CacheDir string; NetReady <-chan struct{}; Reachable func(ctx) bool }
  session.go           Session: New(opts, Transport, UI, Env) / Run(ctx) / Stop
webtmux-launch/        main.go (flags), execssh.go (Transport over system ssh: today's ssh.go + -L inner port),
                       consoleui.go (prompt.go, login.go file page, chromeapp.go, openBrowser), netwatch*, local.go, wsl.go
```

**Keep the library self-contained.** `pkg/launch` may import only the standard library and other
`webtmux/pkg/*` packages: never `server/`, `webtty/`, `backend/` or `utils/`, and no new module
dependencies. The iPhone app copies just `pkg/launch` and what it imports into its own repo (it
ships to the App Store without the rest of webtmux), so anything this package pulls in ships there too.

`Attempt.Dial` is the key seam. The CLI's exec-ssh version keeps the current `-L` to an inner port
and dials it. The phone's `x/crypto` version (in the app's own repo, which keeps webtmux's
dependency count unchanged) runs the remote command on a session and uses `client.Dial`. `front.go`
then talks to `Dial` and no longer knows about inner ports.

## Phase L0: worktree

- [x] **P0** **L0.1** Create the worktree. Baseline (2026-11-13, `c7dbdb1`): `go test
  ./webtmux-launch/... ./pkg/...` green in 18 s, 117 tests in `webtmux-launch`; `go vet` clean. ~20m

## Phase L1: survey

- [ ] **P0** **L1.1** Map what ties the code to the CLI: package globals (`main.go:38`, `launchRun`
  at `main.go:608`), `os.Exit`, writes to `os.Stdout`/`Stderr`, `exec.Command` uses (in chromeapp,
  deploy, login, main, netwatch, probe, ssh, supervise, traffic_log and wsl), config/cache paths, and
  the `ssh -G` reachability check. For each one, decide whether it goes to the library or stays in the
  CLI, and through which seam. Write the table into this plan under L1. ~45m
- [ ] **P0** **L1.2** Check the overlap with `plan-webtmux-multimachine-launcher.md` decisions 2–5
  (one runner per target, port allocation, auth policy, teardown asymmetry). Make sure the seams don't
  block them: no singleton state, per-target `Transport`, and adopt's nil `remoteCmd` kept. ~25m

## Phase L2: seams (behaviour-preserving, one commit each)

- [ ] **P0** **L2.1** Create `pkg/launch` and move the leaf files first (versions, stamp, staleness,
  source, config) with their tests. `main` imports them. Green. ~40m
- [ ] **P0** **L2.2** The Transport and Attempt interfaces. Move `sshRunner` behind them as
  `webtmux-launch/execssh.go`. The supervisor's `tunnelCmd func(...) *exec.Cmd` hook becomes an
  `Attempt` factory, and test fakes implement `Attempt`. Green. ~45m
- [ ] **P0** **L2.3** `front.go` dials through `Attempt.Dial` instead of `127.0.0.1:<inner>`. The
  exec-ssh `Attempt` owns the inner port. Traffic accounting is unchanged. Green. ~40m
- [ ] **P0** **L2.4** The UI seam: output, prompts and sign-in (`supervisor.signIn`, `openBrowser`,
  the `login.go` file page, `chromeapp.go`) go behind `UI`, and the console implementation stays in
  the CLI. The library gets the minted token, never a file path. Green. ~45m
- [ ] **P0** **L2.5** The Env seam: config/cache dirs injected (the iOS app's sandbox is
  `Application Support`). `NetReady` comes from the caller (the CLI wires `netwatch`, the phone wires
  `NWPathMonitor`). Reachability goes through `Env.Reachable` (the CLI keeps `ssh -G` + TCP connect). Green. ~40m
- [ ] **P0** **L2.6** Move probe, connect, adopt, deploy, supervise, front, traffic and update into
  `pkg/launch`. Remove `os.Exit` and globals from the library (errors are returned, exit codes are
  mapped in `main`). Check that a deploy needing no local binary (target cache hit or `fetchRemotely`)
  works without a `Source` holding bytes. Green. ~45m
- [ ] **P0** **L2.7** `launch.Session` API (`New`/`Run`/`Stop`, plus a state callback for the UI) and
  package doc. `main.go` is now flags + wiring. Green. ~40m

## Phase L3: verification

- [ ] **P0** **L3.1** A fake-Transport test suite in `pkg/launch` covering launch, adopt,
  port-collision reallocation, health-check bounce and network-change reconnect. It runs with no ssh
  and no network. ~45m
- [ ] **P0** **L3.2** Full regression: `go vet ./...`, `go test ./...`, `make test`, `make launcher`
  (static for all targets; `CGO_ENABLED=0` still builds). Compare `--help` output and a `--verbose`
  dry run against the baseline. ~30m
- [ ] **P0** **L3.3** Self-containment check, kept as a test: `go list -deps ./pkg/launch` lists
  only the standard library and `webtmux/pkg/...`. The package builds with `GOOS=ios` set aside
  (no `exec.Command` of `ssh`, no netlink/routing sockets in the library; those stay in the CLI). ~25m
- [ ] **P1** **L3.4** The user runs the rebuilt launcher from the Air once (`scripts/webtmux-publish.sh feat/launcher-lib`,
  then `bash ~/scripts/webtmux-copy-to-mac.sh`): it connects, survives a Wi-Fi toggle, and signs in. ~15m + user time

## Phase L4: merge

- [ ] **P0** **L4.1** Plan checked off. Tick task 1.2 in `plan-webtmux-multimachine-launcher.md`
  and note the landed commit there. Merge with
  `git-merge-worktree.sh /workspace/webtmux-launcher-lib --target local-main --remove`. Tell the
  iPhone app plan the commit to pin (`/workspace/webtmux-ios/plan-webtmux-ios-app.md` A1.1).
  CLAUDE.md: no change (webtmux-launch's flags and behaviour are unchanged). ~20m

## Next steps

Start at L0.1.
