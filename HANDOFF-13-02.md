# HANDOFF 13-02 — webtmux-launch integrations (subplan -02)

Branch `feat/integrations-cli` in `/workspace/webtmux-integrations-cli`, based on `feat/stoplight-integrations` (-01, 98785ec), NOT local-main (user decision 2026-11-23). Rebase onto local-main after -01 lands. Phases 0-2 done up to, not including, landing (task 2.2).

## What is here
- `webtmux-launch/integrations.go`: `webtmux-launch integrations <status|apply|update|remove> [ids…] [--host T] [--yes] [--dry-run] [--ssh] [--verbose]`. Connects with `chooseTransport` (ssh / local / WSL). `update` = `apply`. Table is plain text (tabwriter), no colour. Default `apply` selection: missing/outdated only; modified/broken only when named. Shows each `Changes` diff, asks `Apply these changes? [y/N]` (needs `--yes` with no terminal). Applying by hand lifts an earlier decline.
- Launch prompt: `launch.Deps.AfterProbe` (new, `pkg/launch/flow.go`) called right after the probe, before adopt/start/browser. `launchPrompt` runs only on a terminal and mode `ask`; offers non-declined missing/outdated; `a` applies, `s` skips, `n` calls `Decline` per integration (machine-side state, phone sees it). Errors are printed, never fail the launch.
- `--integrations=ask|off` (`pkg/launch/options.go`, validated) and config `~/.config/webtmux-launch/launcher.json` `{"integrations":"off"}`; flag wins.
- Tests: `webtmux-launch/integrations_test.go` (args, table, phrase, command flow over a real-sh transport and a toy set made from `integrations/example`, the prompt's three answers + off + no-terminal, once-after-never, flag/config).
- e2e: new `integrations_suite` in `webtmux-launch/test/e2e.sh`; `E2E_ONLY=integrations` runs only it (`run.sh` passes the env through). `Dockerfile.target` gained `jq` and a stub `claude` so bash and claude both apply.

## Results
- Docker golang:1.23.12: `go build ./... && go vet` clean; `go test ./webtmux-launch/... ./pkg/launch/... ./pkg/integrations/...` all ok.
- e2e (`E2E_ONLY=integrations WTL_RIG=wtl-int02 webtmux-launch/test/run.sh`, run detached): 12 passed, 0 failed. The FULL e2e suite was not run (plan 2.1 budgets hours); run it before landing: `WTL_RIG=… /workspace/scripts/run-detached.sh <name> -- webtmux-launch/test/run.sh`.

## Notes
- A pre-fed answer through a pty can race the output stamper (`stamp.go`) and split the prompt line with a timestamp ("S<stamp>toplights"); a person typing after the prompt does not hit it. The e2e matches the prompt's tail for that reason.
- `pkg/launch.Options` gained `Integrations()`; the iOS app's bundled launcher path is unaffected (flag unset = no hook is installed by other front ends, `AfterProbe` nil).

## Before landing
Rebase onto local-main once -01 landed; run full e2e; `/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-integrations-cli --target local-main`.
