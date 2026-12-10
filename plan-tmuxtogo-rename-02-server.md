# plan-tmuxtogo-rename-02-server — the server repo is TmuxToGo on local-main

**Status:** COMPLETE — 10 of 10 tasks — 2026-12-10
**Kind:** subplan of plan-tmuxtogo-rename.md
**ETA:** T+6h 40m (work 4h 40m, wait 2h); launch: 2026-12-09
**Ends on the master's clock:** T+12h

## Problem

See the master's Problem. Here: 1,392 tracked files, ~2,950 `webtmux`, 54 paths (`webtmux-launch/`,
`plan-webtmux-*`), Go module `webtmux` (`-X webtmux/server.BuildCommit`), `BINARY_NAME = webtmux`,
`RELEASE_REPO ?= sparant/webtmux`, the page bridge (`window.webtmuxHost`, `__webtmuxHostInit`),
`WEBTMUX_*` env, `X-Webtmux`, `application/x-webtmux`, `/__webtmux`, `webtmux_launch_token`, the
`<webtmux-expose>` custom element, ~1,300 `wt-*` CSS classes and `@wt_*` tmux options. The repo has
no link to chrismccord/webtmux today; the README only credits gotty.

## Solution

Run the rename tool on a worktree, fix what the build and tests find, do the prose pass (mapping rule
7) on README, docs, NEWS, release notes and any user-visible page text, add the fork line, remove the
upstream PR tooling, install the name lint, and land on local-main. No fallback for old names:
the code reads only `TMUXTOGO_*`, `~/.config/tmuxtogo`, `@ttg_*` and `tmuxtogo_launch_token`. Committed files only: built
artifacts in the tree (`webtmux-launch.exe`, `webtmux-test`, `builds/`) are regenerated, not edited.

## Done when

- `scripts/name-lint.sh .` passes and runs from the repo's existing check entry (wired where
  `scripts/readme-check.sh` runs).
- `make` produces `builds/tmuxtogo-*` and `tmuxtogo-launch`; `tmuxtogo --version` and
  `tmuxtogo-launch --version` print the new names.
- Go tests, page tests (`test/*.test.mjs`) and every driver in `screenshots/harness/REQUIRED-DRIVERS`,
  including `verify-desktop-layout.js`, pass; no new KNOWN entries.
- README carries the fork line from mapping.md allowlist entry 1.

## Next

None: complete. The host must NOT be rebuilt from local-main until subplan 04 lands (its deploy scripts expect the old names). 2026-12-10.

## Dependencies

- Hard gate: `grep -q '^\*\*Status:\*\* COMPLETE' /workspace/scripts/plan-tmuxtogo-rename-01-tool.md`
  (or its landed copy).
- Blocks 04 and 03. Must not contradict this repo's `CLAUDE.md` desktop layout rules.

## Worktree

`/workspace/webtmux-rename-tmuxtogo`, branch `rename-tmuxtogo`, base `local-main`:
`/workspace/scripts/worktree-new.sh /workspace/webtmux /workspace/webtmux-rename-tmuxtogo rename-tmuxtogo local-main`.
Stop if creation fails. Land with `scripts/git-merge-worktree.sh /workspace/webtmux-rename-tmuxtogo --remove`.

## Phases

### Phase 0 — Rename (sonnet; stop line: builds; ends T+2h 20m) — COMPLETE

- [x] 0.1 (P0, work 10m, T+10m) Gate check, then create the worktree; copy this plan in. Actual T+5m.
- [x] 1.1 (P0, work 20m, T+30m) Run `rename-tmuxtogo.sh` on the worktree; commit the result alone ("mechanical rename"), so review can tell it from the fixes. Actual T+10m.
- [x] 1.2 (P0, work 1h 30m, T+2h) Build both programs; fix what the tool could not see (Makefile ldflags paths, `go.mod` module, embedded asset paths in `bindata/`, generated JS bundles rebuilt, custom element `<tmuxtogo-expose>`); commit "rename fixes". Actual T+45m.
  Found: module, ldflags, bindata, bundles and `<tmuxtogo-expose>` were already right from the tool (no bundler; `resources/` is copied into `bindata/`); the hand fixes are gofmt alignment in 8 Go files, a hard-coded `l[4:]` for the 4-char `WTL_` prefix in `pkg/launch/install.go` (now `CutPrefix`), and one-space realignment of two renamed rows in the `test/fixtures/docker-usage.txt` table.
- [x] 1.3 (P1, work 20m, T+2h 20m) Remove `scripts/make-upstream-pr.sh` and `PR-DESCRIPTION.md`; remove stray built binaries from the tree if tracked. Actual T+55m.
  No built binary is tracked (`webtmux-test`, `webtmux-launch.exe` are untracked leftovers in the main checkout; `.gitignore` covers `/tmuxtogo-test`, `/tmuxtogo`, `/builds/`, `*.exe`). Two comments that described the upstream PR branch were reworded.

### Phase 1 — Words (opus; stop line: prose reads as TmuxToGo; ends T+3h 20m) — COMPLETE

- [x] 2.1 (P0, work 1h, T+3h 20m) Prose pass: README, `docs/`, NEWS, release notes, CONTRIBUTING, SECURITY, page UI text; product name `TmuxToGo`, commands in code formatting `tmuxtogo`; add the fork line; check `scripts/readme-check.sh`. Actual T+1h 40m.
  Markdown prose (214 mentions in 24 files) and user-visible strings of the page and of server/webtty errors the page shows now say TmuxToGo; bare `tmuxtogo-launch` and `tmuxtogo-ios` in prose are in code formatting. The launcher's terminal output and CLI help keep the lowercase program name, as a command. NEWS.md is gotty's own changelog and CONTRIBUTING.md is gotty's text; neither named the old name, so both are untouched. Fixed one docs anchor (`#…-wt_stoplight_delegates`) the tool could not see; tests that assert the changed strings updated. readme-check: ok.

### Phase 2 — Prove (sonnet; stop line: all green; ends T+6h 20m)

- [x] 3.1 (P0, work 30m, T+3h 50m) Install `scripts/name-lint.sh` and `.name-lint-allow`; wire it into the check entry; run it and its self-test. Actual T+2h.
  Nothing called `scripts/readme-check.sh` (no hook, no Makefile target, no test), so the check entry is new: `make check-docs` runs readme-check.sh, name-lint.sh and both self-tests, and `make test` depends on it. `test/name-lint.test.mjs` runs the lint as a page test, so the gate's `node --test test/` step enforces it (proved: a planted old name fails it). The self-test is `scripts/name-lint-selftest.sh` (a copy of the tool's test, paths pointed at the siblings): 14 passed. name-lint: OK, 1263 files.
- [x] 3.2 (P0, wait 1h, T+4h 50m) Go and page tests, detached (`run-detached.sh rename-02-tests`).
- [x] 3.3 (P0, wait 1h, T+5h 50m) REQUIRED-DRIVERS including the desktop layout check, detached.
- [x] 3.4 (P0, work 30m, T+6h 20m) Opus review of the fix commit and prose diff (not the mechanical one, which the tool's test covers); fix findings.

### Phase 3 — Land (sonnet; ends T+6h 40m)

- [x] 4.1 (P0, work 20m, T+6h 40m) Mark COMPLETE; land on local-main with the serialized wrapper; tell the master the host must NOT be rebuilt until 04 lands.

## Trade-offs and decisions

- Mechanical and hand fixes in separate commits, so review reads only the hand part.
- Old plan files are renamed and kept (master Q2 default); `plan-webtmux-multimachine*` become `plan-tmuxtogo-multimachine*`.

## Status log

- 2026-12-10: COMPLETE. Tests: Go + page (`rename-02-tests3`, fail=0), REQUIRED-DRIVERS incl. desktop layout (`rename-02-drivers2`, all pass, no KNOWN added). Extra: 18 `data-wt-*` attributes were missed by the prefix list (candidate rule only looked at a token start); rule widened in scripts 160b24c and renamed here. Independent Opus review: no correctness bugs; fixed 4 lowercase product names in sign-in pages/alt text, check-docs error output, name-lint on a subdirectory. Not done (follow-up after the freeze): legacy fallbacks for never-shipped older TmuxToGo data (`@ttg_state` plain key, `@ttg_newcmd`, sequences.json legacyPath) are dead code under the hard cut.
- 2026-12-09: subplan written.
- 2026-12-09: 0.1–1.2 done; mechanical rename committed, both programs build, Go and node tests green. ETA unchanged.
- 2026-12-10: 1.3 and 2.1 done; README carries the fork line. ETA unchanged.
