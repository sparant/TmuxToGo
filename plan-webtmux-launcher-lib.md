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

- [x] **P0** **L1.1** Survey done 2026-11-13 (read-only pass over every non-test file). Findings
  that shape the work:
  - **Where each file goes.** LIB (`pkg/launch`): adopt, attach, config, connect, deploy, front,
    platform, probe, source, staleness, traffic, traffic_log, update, versions, and the flow now in
    `main.go` (`run`, `launch`, `adopt`, `resolveBinary`, `remoteCommand`, `tieToConnection`),
    the supervisor loop (`supervise.go` minus `openBrowser`/`chromeCommands`), the token mint in
    `login.go`, `tmuxInstallHint`, `shellQuote`. CLI (`webtmux-launch`): `ssh.go`, `ssh_*`,
    `proc_*`, `local.go`, `wsl.go`, `netwatch*`, `chromeapp.go`, `prompt.go`, `stamp.go`,
    `openBrowser`/`chromeCommands`, the login file page, `requireSSH` and the other hints, `main()`.
  - **The supervisor is tied to `*exec.Cmd`** in one place: `tunnelCmd` returns a command, and the
    supervisor sets its stdin (a pipe shared across attempts; the open pipe is the liveness signal
    and carries the sign-in key line), tees its stderr into an 8 KiB tail, waits on it and kills it.
    The tail is classified three ways: launcher-auth flag missing (fatal), inner-port collision
    (exec-ssh only, matched on `]:<inner>:`), remote-port collision. The front and every health
    check reach webtmux through `127.0.0.1:<inner>`.
  - **`sshRunner` callers** use `Run` (probe, remote fetch, setup), `RunWithStdin` (push, traffic
    log), `TunnelCommand` (supervisor), `Shutdown` (main), `where()`, and read `.local` (15 places)
    and `.target` (5 places) directly.
  - **Console:** no helper; ~45 bare `fmt.Print*` in `main.go`, `deploy.go:100,102` and
    `connect.go:158` write to the process's stdout/stderr, which `stamp.go` swaps. The supervisor
    already writes to `s.out`.
  - **Paths** all hang off `homeDir()`: `~/.config/webtmux-launch`, `~/.cache/webtmux-launch`,
    `~/.ssh/cm-webtmux-*` (CLI only). Tests set `HOME`.
  - **Build vars** (`Version`, `RepoOwner`, `RepoName`, `DefaultWebtmuxVersion`,
    `DefaultWebtmuxCommit`, `DefaultSource`) are set with `-X main.*` in the Makefile, and
    `makefile_test.go` asserts on `main.DefaultSource`. Tests mutate them.
  - **A release still needs its checksum from the launcher's side** (`Digest` reads `SHA256SUMS`
    over HTTP or from the launcher's cache) even when the target downloads the binary itself.
    No binary bytes pass through the launcher in that case.
  - **Tests:** 117, none run real `ssh`. They build `supervisor{...}` and `sshRunner{...}` literals
    and use the function-typed hooks (`tunnelCmd`, `netReady`, `trafficLogTo`, `signIn`, …).
  - Corrections to the first draft of this plan: there is no `update` subcommand (update.go is a
    "newer release?" notice) and no `ClearStaleMaster` (`Shutdown` does that).
- [x] **P0** **L1.2** Hub overlap (`plan-webtmux-multimachine-launcher.md` decisions 2–5): one
  `Transport` per target and no singleton in the flow keep N targets possible. Left as they are,
  and noted for that plan: `launchRun` is one value per process, each supervisor starts its own
  network watcher (the hub should pass one shared `NetReady`), and the build vars are package-level.
  Adopt keeps its nil `remoteCmd`.

### Design (settled in L1)

**Order of work: seams first, in place; move last.** The 117 tests reach unexported names all
over the package, so files cannot move one at a time without exporting half of it. Instead every
seam is introduced while the code is still one `package main` (tests green at each commit). When
each file is wholly library or wholly CLI, the library files move in one `git mv` commit.

```go
// Transport reaches one target. The CLI's is the system ssh (also: this machine, WSL).
type Transport interface {
    Run(ctx context.Context, remote string) (stdout, stderr string, err error)
    RunWithStdin(ctx context.Context, remote string, stdin io.Reader) (stderr string, err error)
    Start(ctx context.Context, spec AttemptSpec) (Attempt, error)
    Local() bool      // webtmux runs on this machine: no forward and no front
    Where() string    // "the target", "this machine", "WSL": for messages
    Target() string
    Shutdown(ctx context.Context)
}
type AttemptSpec struct {
    Remote    string    // command to run on the target; "" = forward only (adopt)
    ForwardTo string    // far end of the forward, e.g. 127.0.0.1:8090
    Stdin     io.Reader // stays open for the supervisor's lifetime; first line is the sign-in key
    Stdout, Stderr io.Writer
}
type Attempt interface {
    Dial(ctx context.Context) (net.Conn, error) // a connection to ForwardTo
    Wait() error                                // blocks until the attempt has ended
    Kill()                                      // safe from any goroutine, any number of times
}
```

- The exec-ssh `Attempt` owns the inner port (`-L 127.0.0.1:<inner>:<forwardTo>`), and `Dial`
  connects to it. It also implements the optional `ForwardCollision(stderrTail string) bool`, so
  the supervisor keeps its immediate retry without knowing about inner ports. The front and the
  health checks use `Dial` (the health client gets a `DialContext`), which replaces `s.inner` and
  `probeURL`.
- **UI:** `Out()`/`Err()` writers; a `Chooser` interface for the instance menu and the
  republished-binary confirmation; `SignIn(req)` where `req` carries the login URL, a `Mint(ttl)`
  function, the last sign-in time and a `MarkSignedIn()` callback; `Open(url)` when no sign-in is
  needed. The CLI's implementation is today's `prompt.go`, login file page, `chromeapp.go` and
  `openBrowser`.
- **Env:** `ConfigDir`, `CacheDir`, `Getenv`, `NetReady func(ctx, target string, woke func()) <-chan struct{}`
  (nil = backoff only). The CLI fills them from `homeDir()` and `watchNetwork`.
- **Build vars** stay `-X main.*` (the Makefile and its test do not change); `main()` copies them
  into exported `launch` package variables before anything runs.
- **Options:** `launch.ParseArgs(args) (*Options, error)` moves with the flow, so the flag set stays
  defined once. Other front-ends build an `Options` through it for now; exported fields can follow
  when a front-end needs them.
- **Entry points:** `launch.Run(ctx, opts, Deps{Transport, UI, Env, ConfigKey, …})` for a launch
  or adopt, `launch.Login(...)` for `--login`. `main()` keeps: flag errors and exit codes,
  `stampOutput`, signal handling, choosing the transport (ssh / local / WSL) and its config key.

## Phase L2: seams in place, then the move (behaviour-preserving, one commit each)

- [x] **P0** **L2.1** `Transport`/`Attempt` in `webtmux-launch` (still `package main`): `sshRunner`
  implements them (`Start` wraps today's `TunnelCommand` and the stdin/stderr wiring; local and WSL
  attempts have no `Dial`). The supervisor holds a `Transport`, its `tunnelCmd` hook becomes an
  attempt factory, and no `*exec.Cmd` is left in `supervise.go`. Tests adapted, green. Done 2026-11-13: `transport.go`; `execStart` in `ssh.go` adapts a command builder (tests pass their fake through it). ~45m
- [x] **P0** **L2.2** The front and the health checks go through `Attempt.Dial`; `s.inner` and
  `probeURL` are gone; inner-port collision handled by `ForwardCollision`. Traffic accounting
  unchanged. Green. Done 2026-11-13. The health checks now send `Host: 127.0.0.1:<browser port>` instead of the inner port; webtmux compares host names only (`server/launch_auth.go:150`), so nothing changes there. The front half-closes through any `CloseWrite()`, not only `*net.TCPConn`. ~45m
- [x] **P0** **L2.3** Callers stop reading `sshRunner` fields: `probe`, `deploy`, `traffic_log` and
  the flow take a `Transport` (`Local()`, `Where()`, `Target()`). Green. Done 2026-11-13. `run` in `main.go` still picks a concrete `*sshRunner`; that is CLI code after L2.6. ~30m
- [x] **P0** **L2.4** The UI seam: every console write in the flow goes to `UI.Out()`/`Err()`;
  `Chooser` interface; sign-in and browser opening behind `UI`; the token is minted in the flow and
  the file page stays CLI. Green. ~45m Done 2026-11-13 (`ui.go`, CLI `consoleui.go`, `browser.go`). Deviations: the text menu (`chooser`) is library code behind `NewTextChooser` (only the terminal check stays in `prompt.go`), so the instance-choice tests move with `pickInstance`; `SignInRequest` also carries `NoBrowser` and `Explicit` (`--login`: no app, no hint), and the Chrome-app tip is printed by the CLI's `SignIn`/`Open`; `deployment.run` takes the writer for its fallback warnings; the login-page tests mint with their own key, and the new `TestSignInRequestNamesTheLoginPage` keeps the login-URL assertion on the library side. Console compared against `58c3444` (dry runs, plus a live local launch, adopt and `--login` against a stand-in webtmux): identical.
- [x] **P0** **L2.5** The Env seam: config and cache dirs, `Getenv` and `NetReady` injected; no
  `homeDir()` in library-bound files. Tests that set `HOME` pass an `Env` on a temp dir. Green. ~40m Done 2026-11-13 (`env.go`; the CLI's `consoleEnv` in `login.go`). `NetReady` has `watchNetwork`'s signature; nil means backoff only. Only `TestCompareRunningBuild` set `HOME` for library code; it passes an `Env` now (the login-page tests set it for the CLI's own `loginDir`). Console identical.
- [x] **P0** **L2.6** Separate the flow from the process: `run`/`launch`/`adopt`/`resolveBinary` and
  their helpers move out of `main.go` into `flow.go` behind `Run`/`Login` taking `Deps`; split the
  SPLIT files (`supervise.go`, `login.go`, `prereq.go`, `config.go`, `update.go`) so every file is
  wholly library or wholly CLI. No `os.Exit` and no bare `os.Stdout` in library-bound files. Green. ~45m Done 2026-11-13: `flow.go` (`Deps`, `Run`, `Login`, the rest of the flow, `shellQuote`), `options.go` (flags, build vars); `main.go` keeps `main`, `runMain` and `chooseTransport` (ssh / local / WSL, run from `Deps.Connect`). Deviation: `Deps.Connect` (called after the source check and the update-check start, before anything reaches the target) instead of a ready-made `Deps.Transport` from the CLI, so a bad `--webtmux-source` still fails before the `target:` line and before `requireSSH`, as today; `Deps.Host` carries the URL's machine name for local/WSL, and `Run` defers `Transport.Shutdown` itself. `tmuxInstallHint` moved to `probe.go`; `update.go` stays whole in the library (its `runtime.GOOS` only names the launcher's own release asset). Console identical.
- [x] **P0** **L2.7** The move: `git mv` the library files and their tests to `pkg/launch`
  (`package launch`), export the API (`Run`, `Login`, `ParseArgs`, `Options`, `Deps`, `Transport`,
  `Attempt`, `AttemptSpec`, `UI`, `Chooser`, `SignInRequest`, `Env`, the build vars), wire `main()`.
  Makefile and `makefile_test.go` paths checked. Green in both packages. ~45m Done 2026-11-13. 20 files and 9 test files moved with `git mv`; the mixed test files were split by function (`flow_test.go`, `options_test.go`, `config_test.go` in the library; `ssh_test.go`, `browser_test.go` in the CLI); `TestInstallHints` now exists in both packages (tmux half / ssh half). All 117 baseline test names exist: 24 in `webtmux-launch`, 95 in `pkg/launch` (with `TestSignInRequestNamesTheLoginPage` and the second `TestInstallHints`). Deviations: also exported `NewTextChooser`, `ShellQuote`, `IsPortCollision`, `ErrNoForward` (the CLI's exec attempt needs the last three) and read-only `Options` accessors plus `SetTarget`; `ParseArgs(argv, output)` takes the usage writer (the CLI passes `os.Stderr`, as before); `freeLocalPort` is copied into the CLI's `ssh.go`; the supervisor tests use process-backed test doubles in `pkg/launch/exec_test.go` instead of `sshRunner`/`newLocalRunner`; `webtmux-launch/Makefile`'s `test` also runs `../pkg/launch/...` (else `make -C webtmux-launch test` would silently skip the moved tests); `.dockerignore` gains `pkg/launch/` beside `webtmux-launch/`. Makefile `-X main.*` and `makefile_test.go` unchanged: `main()` copies its vars into `launch` first. Console identical.
- [x] **P0** **L2.8** A state callback for front-ends without a console (probing, deploying,
  starting, ready, reconnecting, ended), emitted where the progress lines are printed today, and
  the package doc. Green. ~40m Done 2026-11-13: `Deps.State func(kind, detail string)`, kinds as `State*` constants in `state.go` (probing, deploying, starting, ready, ended, reconnecting, stopped), documented in `doc.go` with the three seams and a sketch of an x/crypto/ssh front-end. `ready` also fires when an attempt answers again after a silent retry (no console line there). Console identical.

## Phase L3: verification

- [x] **P0** **L3.1** A fake-Transport test suite in `pkg/launch` covering launch, adopt,
  port-collision reallocation, health-check bounce and network-change reconnect. It runs with no ssh
  and no network. ~45m Done 2026-11-13: `pkg/launch/fake_transport_test.go`, five tests, ~2 s: launch through `Run` (probe, deploy from a build directory, session, key on stdin, a browser request through the front and `Dial`, sign-in token redeems, states in order), adopt, a taken remote port moving socket/command/config, a `NetReady`-triggered reconnect (through `Run`), and a health-check bounce (supervisor with short `healthEvery`). Checked that unwiring `Env.NetReady` fails the reconnect test; `go test -race ./pkg/launch/` clean.
- [x] **P0** **L3.2** Full regression: `go vet ./...`, `go test ./...`, `make test`, `make launcher`
  (static for all targets; `CGO_ENABLED=0` still builds). Compare `--help` output and a `--verbose`
  dry run against the baseline. ~30m Done 2026-11-13 (golang:1.23.12 image, plus tmux and node where needed): `go vet ./...` clean; `go test ./...` green (one earlier run saw a `pkg/tmux` failure, a package this branch does not touch; it passed on every rerun and at `58c3444` in the same image); `make test` (JS, hooks, assets, Go) exit 0; `make -C webtmux-launch release` builds all five platforms with `CGO_ENABLED=0`, static, and `-X main.DefaultWebtmuxVersion`/`main.DefaultSource` reach the library (flag default, source error); `webtmux-launch/test/run.sh` e2e 90 passed, 0 failed, 4 skipped (the usual: no unshare, `WTL_LONG`, release fetch deferred). Console vs `58c3444`: `--help`, `--version`, flag errors, `--verbose` and failing runs, plus a live local launch, relaunch, adopt and `--login` against a stand-in webtmux, timestamps/ports normalised: identical.
- [x] **P0** **L3.3** Self-containment check, kept as a test: `go list -deps ./pkg/launch` lists
  only the standard library and `webtmux/pkg/...`. The package builds with `GOOS=ios` set aside
  (no `exec.Command` of `ssh`, no netlink/routing sockets in the library; those stay in the CLI). ~25m Done 2026-11-13: `pkg/launch/selfcontained_test.go`. `go list -deps` (non-standard) is `webtmux/pkg/launch` + `webtmux/pkg/launchauth`; the package itself imports no `os/exec`, `os/signal`, `syscall`, `plugin` or `unsafe` and no file has a build constraint (checked that a planted file fails it); `CGO_ENABLED=0 GOOS=ios GOARCH=arm64 go build ./pkg/launch/` compiles (kept as a test). `go vet` with `GOOS=ios` refuses without cgo ("requires external (cgo) linking"), so the ios check is `go build`, which for a non-main package compiles fully with no link; `go vet` passes for darwin/arm64, windows/amd64 and android/arm64.
- [ ] **P1** **L3.4** The user runs the rebuilt launcher from the Air once (`scripts/webtmux-publish.sh feat/launcher-lib`,
  then `bash ~/scripts/webtmux-copy-to-mac.sh`): it connects, survives a Wi-Fi toggle, and signs in. ~15m + user time

## Phase L4: merge

- [x] **P0** **L4.1** Verified independently 2026-11-13 (`go vet` clean; `go test -count=1` green
  in `webtmux-launch`, `pkg/launch`, `pkg/launchauth`, `pkg/tmux`; worktree clean). Task 1.2 ticked
  in `plan-webtmux-multimachine-launcher.md`. Merged to `local-main` with `git-merge-worktree.sh`.
  The iPhone app pins the merge commit (`/workspace/webtmux-ios/plan-webtmux-ios-app.md` A1.1).
  CLAUDE.md: no change (webtmux-launch's flags and behaviour are unchanged).

## Next steps

L3.4 (the user, on the Air), then L4.1 (merge).
