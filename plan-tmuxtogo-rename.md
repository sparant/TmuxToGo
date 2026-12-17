# plan-tmuxtogo-rename — webtmux and webtmux-ios become TmuxToGo everywhere, as if it had always been the name

**Status:** COMPLETE — 9 of 9 tasks — 2026-12-17
**Kind:** master
**ETA:** T+3d 17h 20m (work 2h 50m, wait 3d 14h 30m; range T+3d–T+7d); launch: 2026-12-09 23:45
**Re-plan trigger:** the orchestrator stops for the operator, options costed, when any subplan's landing fails twice, when task 0.1 finds an unmerged branch, or when the P50 end moves later than T+7d.

## Problem

The fork is still called webtmux, the name of the project it was forked from (chrismccord/webtmux),
so it cannot be found or told apart, and the App Store app would be confused with the original. The
name is everywhere: webtmux has 1,392 tracked files with ~2,950 `webtmux`, ~40 `Webtmux` and 54
paths carrying the name; webtmux-ios has 684 files with ~1,840 `webtmux`, ~500 `Webtmux` and 503
paths (`Webtmux/`, `WebtmuxTests/`, `WebtmuxUITests/`, `go/third_party/webtmux/`). The short prefix
`wt` (from webtmux) is in ~1,300 CSS classes, tmux options (`@wt_state`, `@wt_working`,
`@wt_services`) and UI-test ids. Outside the repos: 47 files in `/workspace/scripts` and `Claude/`,
105 memory files, the folders `webtmux-dist`, `webtmux-release` and `webtmux-client-logs`, the GitHub fork `sparant/webtmux` (5 releases),
the bundle id `com.sparant.webtmux` and its tip product ids. The App Store record does not exist yet
(`webtmux-ios/plan-artifacts/tip-jar/app-store-connect.md`), so the bundle id is still free to change.

## Solution

One deterministic, re-runnable rename tool applies a fixed mapping
([mapping.md](plan-artifacts/tmuxtogo-rename/mapping.md)); a name lint in each repo then fails on any
"webtmux" outside a three-entry allowlist, so the old name cannot creep back (rules become checks).
Order: build and test the tool (01) → rename the server repo and land it on local-main (02) →
rename the deploy and release tooling in `/workspace/scripts` and `Claude/`, rename the repo folders
and the Mac bare repos, and redeploy the host (04) → rename GitHub and publish a TmuxToGo release (05)
while the app is renamed in its new folder (03) → remove old-name state, put the new app on the phone, sweep memory and
close (06). 04 comes before 03 because the release, deploy and export scripts all live outside the
repos and name the old folders. Hard cut, no compatibility and no migration: this is the first release, so
there are no existing clients to keep working. The code reads only the new names (env vars, config
folders, tmux options, cookie, bundle id); the user's own host and phone start fresh, and 06 deletes
their old-name leftovers rather than carrying them over. Git history is not rewritten.

What it enables: a findable, unconfused name before the first App Store release; the App Store record
is created once with its final bundle id.

## Done when

- `scripts/name-lint.sh` passes in both repos on their integration branches, and its fixture
  self-test shows it fails on a planted `webtmux` and passes on the allowlist.
- webtmux local-main: `make` builds `tmuxtogo` and `tmuxtogo-launch`; Go and page tests and the
  REQUIRED-DRIVERS desktop layout check pass.
- webtmux-ios master: `scripts/export-tmuxtogo.sh --check` passes; the full UI suite passes on the VM.
- The host runs the renamed build (`tmuxtogo:local`) from `~/Projects/tmuxtogo`; the phone runs
  `com.sparant.tmuxtogo`; the Mac bare repos are `tmuxtogo.git` and `tmuxtogo-ios.git`.
- `grep -rli webtmux /workspace/scripts /workspace/Claude /workspace/CLAUDE.md` lists only allowlisted
  files; `/workspace/webtmux` and `/workspace/webtmux-ios` no longer exist.
- `github.com/sparant/tmuxtogo` shows "forked from chrismccord/webtmux" and a release with
  `tmuxtogo-*` assets.

## Next

Nothing — complete. Follow-up: N10 (domain, GitHub description and topics) in the app WORKLIST.

## Dependencies

- No open work to freeze: on 2026-12-09 both repos had no unmerged branches and no worktrees besides
  the main checkout, and the old scratch folders were removed. Task 0.1 re-checks; no new branches
  in either repo until 02 and 03 have landed.
- **Project freeze (user, 2026-12-09):** webtmux and webtmux-ios take no other work until this master
  is COMPLETE; every other open plan in both repos waits. Enforced by task 0.2: a committed `.freeze`
  file in each repo makes `worktree-new.sh` refuse any branch it does not list (`rename-tmuxtogo*`,
  `plan-tmuxtogo-rename`, `release-v1.0.0`); task 2.1 removes the files.
- Overlaps: every open plan in both repos (`plan-webtmux-multimachine*`, `plan-clipboard-ring`,
  `plan-other-terminal`, `plan-view-description`, …). The rename tool renames their text and files;
  it does not change their content. `plan-webtmux-ios-tip-jar.md` product ids change (05 owns that).
- Must not contradict: `webtmux-ios/DESIGN-view-description.md` (`scripts/design-check.sh` runs on
  every commit; only names change); webtmux `CLAUDE.md` desktop layout check.

## Worktree

Orchestration only edits the plan files: `/workspace/webtmux-tmuxtogo-master`, branch
`plan-tmuxtogo-rename`, base `local-main`, created with
`/workspace/scripts/worktree-new.sh /workspace/webtmux /workspace/webtmux-tmuxtogo-master plan-tmuxtogo-rename local-main`.
Stop if creation fails. Each subplan declares its own worktree.

## Subplans

| Plan | Status | Depends on | ETA | Next |
|---|---|---|---|---|
| `/workspace/scripts/plan-tmuxtogo-rename-01-tool.md` | COMPLETE | — | T+5h | — |
| `/workspace/tmuxtogo/plan-tmuxtogo-rename-02-server.md` | COMPLETE | 01 | T+12h | — |
| `/workspace/scripts/plan-tmuxtogo-rename-04-tooling.md` | COMPLETE | 02 | T+1d 17h 20m | — |
| `/workspace/tmuxtogo/plan-tmuxtogo-rename-05-public.md` | COMPLETE (8 of 8, 2026-12-17; domain is follow-up N10) | 04 | T+2d 15h 20m | — |
| `/workspace/tmuxtogo-ios/plan-tmuxtogo-rename-03-app.md` | COMPLETE (14 of 14, 2026-12-11) | 04; its task 4.1 on 05 task 2.3 | T+2d 12h 20m | — |
| `/workspace/scripts/plan-tmuxtogo-rename-06-cutover.md` | COMPLETE (6 of 6, 2026-12-17) | 03, 05 (release tasks) | T+3d 16h 50m | — |

Paths are today's; after 04 the webtmux and webtmux-ios files live under `/workspace/tmuxtogo` and
`/workspace/tmuxtogo-ios` with `tmuxtogo` in their names.

## Operating rules

- Subagents: sonnet for mechanical runs (tool, renames, tests); opus for the prose pass (rule 7) and
  the review of each rename diff. Brief every app-side agent with `webtmux-ios/DESIGN-view-description.md`.
- No commands that raise permission prompts (`git config --global`, `kill`/`pkill`, `rm -rf`, writes
  under `~/.claude` or `.git`); host steps go in a `/workspace/claude_run_me_<ID>.sh` script for the user.
- Long runs (full UI suite, desktop layout check) use `run-detached.sh` + `wait-for.sh`; a subagent
  launches them detached and ends.
- Never tick a subplan's task from here; copy its Status/ETA/Next into the ledger after each session.

## Phases

### Phase 0 — Set up and freeze (COMPLETE; sonnet; stop line: freeze guard live in both repos; ends T+40m)

- [x] 0.1 (P0, work 10m, T+10m) Actual T+5m. Create the master worktree; `git branch --no-merged` on webtmux local-main and webtmux-ios master must print nothing (if it does, stop and ask the user to land or drop the branch).
- [x] 0.2 (P0, work 30m, T+40m) Actual T+20m. Freeze guard: add the `.freeze` check to `/workspace/scripts/worktree-new.sh` with cases in `worktree-new-selftest.sh` (refuses `feat/x` while the file exists, allows `rename-tmuxtogo`, allows anything once the file is gone); land it; commit `.freeze` (a comment naming this plan, then the allowed branches) in both repos.
  - Deviation: named `.freeze` (generic, any campaign) instead of `.rename-freeze`. Guard landed in scripts 18e37df.

### Phase 1 — Run the subplans (sonnet; ends T+3d 16h 50m)

- [x] 1.1 (P0, work 20m, T+30m) Start 01 (0.2 runs beside it). Actual: 01 landed T+15m after start (scripts 6caa7bb).
- [x] 1.2 (P0, work 20m, T+12h) Start 02 after 01. Started 2026-12-10 00:10.
- [x] 1.3 (P0, work 20m, T+1d 17h 20m) Start 04 after 02 has landed; move this master's worktree with the folders (`git worktree repair`).
- [x] 1.4 (P0, work 20m, T+1d 17h 20m) Start 05 and 03 side by side after 04; 03's last task waits on 05's release.
- [x] 1.5 (P0, work 20m, T+2d 15h 20m) Start 06 after 03 and 05 have landed. Actual 2026-12-17.
  Deviation: started with 05 at 6 of 8. What 06 deletes depends only on the release (05 2.2-2.3, done);
  05's open 1.1 (domain, GitHub description and topics) touches nothing 06 removes. User asked 2026-12-17 to close out the rename.
- [x] 1.6 (P0, wait 1d 1h 30m, T+3d 16h 50m) 06 runs (its user step is most of it); the subplan waits so far are inside this gap.
  Actual 2026-12-17: 06 COMPLETE (scripts master).

### Phase 2 — Close (sonnet; ends T+3d 17h 20m)

- [x] 2.1 (P0, work 30m, T+3d 17h 20m) Remove `.freeze` from both repos (the project reopens). Check every Done-when line; every ledger row COMPLETE; mark this plan COMPLETE; land and remove the master worktree.
  Actual 2026-12-17. `.freeze` removed from both repos. Done when, checked: name-lint OK in both repos,
  its self-test 14/14 in each; `export-tmuxtogo.sh --check` OK (eb6eb3fd); no `/workspace/webtmux*`;
  `grep -rli webtmux` over scripts, Claude, CLAUDE.md finds only allowlisted rename files; GitHub fork
  link and release v1.0.0 assets verified (05 2.3). From the subplans' records, not rerun here: build,
  Go and page tests (02), the full UI suite classified against master (03), host on `tmuxtogo:local` and
  Mac bares (04); the phone on `com.sparant.tmuxtogo` by the user's ruling (06 1.2).

## Trade-offs and decisions

- Hard cut, no compatibility, no migration (user, 2026-12-09: first release, assume no existing clients). No code reads an old env var, folder, tmux option or cookie; the name lint enforces it by failing on `webtmux` and on the old `wt` tokens (01). The user's own settings, sequences and phone hosts start fresh.
- No history rewrite: it would break every ref, worktree and recorded commit id; old commits keep the old name.
- Rename all tracked text, archives and old plans included ("as if from the start"); the only kept mention is the README fork line.
- Short prefix `wt` becomes `ttg`, using a reviewed token list, not a regex.
- camelCase identifiers use `tmuxToGo` (`tmuxToGoHost`); everything lowercase uses `tmuxtogo`.
- The fork-to-upstream PR tooling (`scripts/make-upstream-pr.sh`, `PR-DESCRIPTION.md`) is removed in 02: a renamed tree cannot be offered upstream as a PR. Upstream stays fetchable for reference.

## Risks and open questions

- A branch opened during the rename conflicts on every line it touches → no new branches until 02 and 03 land; if one appears anyway, re-run the tool on it before rebasing (the tool is idempotent).
- The bridge name (`window.webtmuxHost`) changes in page and app together; a new app against an old host page shows a blank view → 04 redeploys the host before 03 lands, and 06 puts the new app on the phone last.
- Between 02 landing and 04 landing, the host deploy scripts expect `builds/webtmux-linux-amd64` and will not build the renamed tree → the running host container keeps the old build; nobody rebuilds the host in that window.
- Renaming the folders breaks absolute paths in live tmux windows, cron prompts and open sessions → 04 does it in one announced step with a host script, after `stack.sh` names change, then `git worktree repair`.
- Losing saved hosts and keys on the phone (new bundle id = new Keychain) → the user re-enters them once; 06 lists them first.
- Q1 (user): keep the upstream PR tooling, reworked to map names back? Default: remove (decision above).
- Q2 (user): rename old plan, worklist and handoff archives too, or leave them as history? Default: rename.

## Status log

- 2026-12-17: COMPLETE. 05 and 06 closed (domain to follow-up N10, user ruling); `.freeze` removed; the project reopens.
- 2026-12-17: ledger caught up (03 COMPLETE 12-11; 05 6 of 8, only the user's 1.1 and the close left); 06 started early (see 1.5).
- 2026-12-10 17:30: 04 COMPLETE (host cut over, folders and Mac bares renamed, worktrees repaired); GitHub repo renamed to sparant/TmuxToGo (fork link kept, old URL redirects); v1.0.0 tagged on local-main eb6eb3f after tests passed; publish and staging wait on the user's host script.
- 2026-12-10 02:00: 02 COMPLETE and landed (local-main 01aa52b1); 04 tooling landed (scripts c9b7bf9, Claude 6a28c67), host script written; 03 started early in parallel (builds, unit/Go/linux tests green; 6 UI classes need the new release).
- 2026-12-10 00:10: 01 COMPLETE (614 prefix tokens kept, 8 dropped; dry-run within 1.5% of census on files and paths); 02 started.
- 2026-12-09 23:45: launched; 0.1 (no unmerged branches) and 0.2 (freeze guard, `.freeze` in both repos) done.
- 2026-12-09: user froze the project until the rename is complete; guard added as task 0.2.
- 2026-12-09: freeze phase dropped (no unmerged branches or worktrees left after the user's cleanup); migration dropped (user: first release, no existing clients); `--carry` dropped from the tool.
- 2026-12-09: plan written; name chosen by the user after comparing EzTmux, PowerTerm, Muxio, TermToGo; tmuxtogo.com, GitHub, npm, Homebrew, PyPI, crates.io all unclaimed on 2026-12-09.
