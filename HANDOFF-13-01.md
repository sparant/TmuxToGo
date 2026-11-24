# HANDOFF 13-01 — stoplight integrations, shared package (subplan -01)

Branch `feat/stoplight-integrations` in `/workspace/webtmux-integrations` (from local-main ca0f097). Phases 0-3 done up to, not including, landing.

## What is here
- `integrations/README.md` the contract; `integrations/{bash,claude,example}/`; `integrations/gate.sh` (requires/applies -> not-applicable, run in front of detect); `integrations/testlib.sh`.
- `integrations/embed.go` (package `integrations`): go:embed of the tree, because embed cannot reach a parent dir; `pkg/integrations` imports it as `intfs`.
- `pkg/integrations`: `Supported, Check, Changes, ChangesRemove, Apply, Remove, Verify, Decline, Undecline, State`, package-level over `Default` and as methods on `*Set` (`New(fs.FS)` for tests). Works over any `launch.Transport` (Run + RunWithStdin only).
- `test/integrations.sh` runs every `integrations/*/test.sh`; wired into `make test` (`test-integrations`).
- `install_stoplight_hooks_bash.sh` (repo root) is now a thin file that sets `WT_STOPLIGHT_SITE_FILE` to `scripts/stoplight-delegates.env.sh` and sources `integrations/bash/files/hooks.sh`. `test/stoplight-hooks.sh` copies that file tree for its site-file case (one added `cp -R`).

## Deviations from the plan text (all deliberate)
1. Detect sees the carried payload too: the runner stages it at `~/.local/state/webtmux/stage/<id>` (removed afterwards) and passes `WT_INT_SRC`. Detect for `claude` and the bash block comparison need it. `WT_INT_SRC` is a new env var beyond the four in the plan; documented in the README. Real apply: stage is moved to `WT_INT_DIR`, `WT_INT_SRC=WT_INT_DIR`.
2. `Transport.RunWithStdin` returns only stderr, so scripts are run with `Transport.Run("sh -c '<quoted>'")` (the environment is set in the same text); the payload tar goes through `RunWithStdin`.
3. bash detect uses `TMUX=/tmp/…,0,0 TMUX_PANE=%0 bash -ic …`, not `TMUX= …` (the hooks need a non-empty `$TMUX`), and unsets `WT_STOPLIGHT_SUPPRESS`. verify.sh runs `sleep 1` rather than `true` so the green is observable.
4. The payload's `stoplight-delegates.env.sh` is a neutral stub (empty default), not a copy of the fork's `scripts/stoplight-delegates.env.sh` (that lists this fork's launchers and is stripped from the upstream PR).
5. `claude` handles the README's seven hook events (the plan says five).
6. `not-applicable` is produced by `integrations/gate.sh` (shared), so test.sh can test it.
7. Apply on `current` and `newer` runs nothing and returns `Result.Skipped`.

## Tests (all green)
- `go build ./... && go vet ./... && go test ./...` in docker `golang:1.23.12` (jq copied in so the claude cases run): all ok, `pkg/integrations` 13 tests (fake transport, real `sh` on a temp HOME, bash and claude through the runner).
- `bash test/integrations.sh`: example 11, bash 28 (with tmux verify, in docker `wt-tmux-test`; 26 on this box where tmux is absent), claude 37. `test/stoplight-hooks.sh`: 11 passed.
- This box has no `go` and no `tmux`. Go: `docker run golang:1.23.12 -v <worktree>:/src`. tmux: image `wt-tmux-test:latest`.

## For -02 / -03
- Export: the app's `scripts/export-webtmux.sh` must carry the root `integrations/` directory (the embed) together with `pkg/integrations`; check it before the pin bump.
- `Check` ships a payload tar per integration (one RunWithStdin + two Run); never call it on the connect path.

## Before landing (operator)
- 3.1b: read each script and run the dry runs on a temp HOME (`WT_INT_DRYRUN=1`; `Changes` in Go or `wt_dry apply` in a test.sh).
- Land: `/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-integrations --target local-main`; then tick 3.2 in the subplan (-02 and -03 read `^- \[x\] 3.2`).
