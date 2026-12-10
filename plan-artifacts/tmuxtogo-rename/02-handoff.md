# Subplan 02 (server repo) handoff — 2026-12-10

Worktree `/workspace/webtmux-rename-tmuxtogo`, branch `rename-tmuxtogo`, base `local-main` 467b7427.
Tasks 0.1–3.1 done and ticked in `plan-tmuxtogo-rename-02-server.md`. 3.2 and 3.3 are running
detached. 3.4 (the independent review) and 4.1 (landing) have not started. Do not land until 3.2,
3.3 and 3.4 are green, and do not rebuild the host until subplan 04 lands.

## Commits (oldest first)

| sha | what | review |
|---|---|---|
| ef0d2b74 | Mechanical rename: `rename-tmuxtogo.sh` output alone (783 files, 54 paths) | covered by the tool's test; skip |
| 9f721f49 | Rename fixes: gofmt alignment (8 Go files), `l[4:]` → `CutPrefix` in `pkg/launch/install.go`, realigned `test/fixtures/docker-usage.txt` | 3.4 |
| 60f92005 | Remove `scripts/make-upstream-pr.sh`, `PR-DESCRIPTION.md`; reword two comments about that branch | 3.4 |
| 162e8ec7 | Prose: TmuxToGo in Markdown, page UI text, server error text the page shows; README fork line; tests follow | 3.4 |
| 2d3245ea | name-lint + `.name-lint-allow` + self-test; `make check-docs`; `test/name-lint.test.mjs` | 3.4 |

## Build (done, in `golang:1.23.12`; no Go toolchain in the agent container)

    W=/workspace/webtmux-rename-tmuxtogo
    docker run --rm --user "$(id -u):$(id -g)" -v /workspace/webtmux:/workspace/webtmux -v "$W":"$W" -w "$W" \
      -e HOME=/tmp -e GOCACHE=/tmp/go-cache -e GOMODCACHE=/tmp/go-mod golang:1.23.12 \
      bash -c 'git config --global --add safe.directory "*"; make cross-compile && make launcher-dev && make build'

(`/workspace/webtmux` is mounted because the worktree's `.git` file points into it.) Result:
`builds/tmuxtogo-{linux-amd64,linux-arm64,linux-arm,darwin-amd64,darwin-arm64,freebsd-amd64}`,
`builds/tmuxtogo-launch`, `./tmuxtogo`. `tmuxtogo --version` → `tmuxtogo version v0.5.0-1030-gef0d2b74…`,
`tmuxtogo-launch --version` → `tmuxtogo-launch v0.5.0-1030-gef0d2b74… (tmuxtogo v0.1.0)`.
`make docker-artifact` (BuildKit) was not run.

## Tests

Already green in the foreground before the detached runs: node 2390/0, `go vet` + `go test ./...`
(verify-go image, tmux 3.4) all ok, stoplight hooks 11/0, integrations 3/0, `make check-docs` ok,
`make verify-assets` ok. gofmt: only the 4 files local-main already has unformatted.

Detached (marker `/workspace/.runs/<name>.exit`, log `/workspace/.runs/<name>.log`):

- `rename-02-tests` — `/workspace/scripts/run-detached.sh rename-02-tests --unattended -- bash /workspace/.runs/rename-02/tests.sh`:
  node tests, `make check-docs`, verify-assets, integrations, then in the verify-go image `go vet`,
  `go test ./...` and `test/stoplight-hooks.sh`. Last line `RESULT fail=0` on success; details in
  `/workspace/.runs/rename-02/{node,go,check-docs,integrations}.log`.
- `rename-02-drivers` — `/workspace/scripts/run-detached.sh rename-02-drivers --unattended -- bash /workspace/.runs/rename-02/drivers.sh`:
  every driver of `screenshots/harness/REQUIRED-DRIVERS` (verify-desktop-layout, ui-font,
  terminal-focus-ring, shared-window, state-seq, view-keys-ring), on verify slot 1 or else slot 2.

Why a copy of verify-page.sh: `/workspace/webtmux-ios/worklist-tools/verify-page.sh` builds the
harness binary as `webtmux-test`, but the renamed `screenshots/harness/run.sh` starts
`/src/tmuxtogo-test`, so the app repo's script cannot drive the renamed tree. The copy at
`/workspace/.runs/rename-02/verify-page-tmuxtogo.sh` changes only that `-o` name and points `HERE`
at the app repo's `worklist-tools` (for `verify-image.sh`). Subplan 04/03 must make the same change
in the app repo; the verify images keep their `webtmux-verify*` tags until then.

## Doubts for the reviewer

- `data-wt-*` attributes (`data-wt-hosted`, `data-wt-blocked`, `data-wt-panel`, … about 20 names)
  are not on the reviewed prefix list, so they kept `wt`. They are consistent across the tree and
  the lint does not flag them; renaming them is a prefix-list decision (and the app may set some).
- The launcher's terminal output and CLI help keep the lowercase program name ("the tmuxtogo this
  app installed earlier"); only page-facing text says TmuxToGo. Code comments were not reworded.
- CONTRIBUTING.md and NEWS.md are still gotty's own text (no old name in them, so untouched);
  CONTRIBUTING says "GoTTY" throughout. Worth a separate decision.
- `docs-plan/README-CAMPAIGN.md` quotes old README headings; they now read TmuxToGo.
- Nothing ran `scripts/readme-check.sh` before (no hook, Makefile target or test). `make check-docs`
  is new, and `make test` now depends on it, so `make test` also fails on a README problem.
- The bare `wt` (Go receiver for `*WebTTY`, the harness credential `wt:wt`, `/tmp/wt.sock`) stays,
  per the prefix list's `drop` entries.
