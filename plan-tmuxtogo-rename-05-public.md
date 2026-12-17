# plan-tmuxtogo-rename-05-public — the public name: domain, GitHub fork, first TmuxToGo release, App Store identity

**Status:** COMPLETE — 8 of 8 tasks — 2026-12-17
**Kind:** subplan of plan-tmuxtogo-rename.md
**ETA:** T+22h 10m (work 2h 10m, wait 20h); launch: 2026-12-10
**Ends on the master's clock:** T+2d 15h 20m

## Problem

See the master's Problem. Here: the public fork is `github.com/sparant/webtmux` (forked from
chrismccord/webtmux, 5 releases v0.1.0–v0.5.0 with `webtmux-*` assets); the app pins
`WEBTMUX_RELEASE` = v0.5.0 and downloads those assets for remote hosts. tmuxtogo.com and the GitHub
name `tmuxtogo` were unclaimed on 2026-12-09. The App Store record does not exist; there is no Apple
developer account yet (`plan-webtmux-ios-tip-jar.md`, open).

## Solution

The user claims the domain and renames the GitHub repo (a rename keeps the fork link "forked from
chrismccord/webtmux" and redirects old URLs, so old release links keep working). Then a normal
release, v1.0.0, through the renamed three-step procedure (`scripts/CLAUDE.md` § Cutting a TmuxToGo
release), ships `tmuxtogo-*` and `tmuxtogo-launch-*` assets. The app's release pin moves to it in 03.
When the developer account exists, the App Store name and bundle id are reserved with final names.

## Done when

- `curl -sI https://github.com/sparant/tmuxtogo` is 200, the page shows "forked from chrismccord/webtmux",
  and `https://github.com/sparant/webtmux` redirects to it.
- Release v1.0.0 exists with 6 server binaries + `SHA256SUMS` and the launchers + `SHA256SUMS.launcher`,
  all `tmuxtogo`-named; `create-tmuxtogo-release.sh`'s unauthenticated download check passed.
- tmuxtogo.com is registered to the user (RDAP shows it registered).
- Either the App Store name TmuxToGo and bundle id `com.sparant.tmuxtogo` are reserved, or the
  tip-jar plan records that as owed with the new ids.

## Next

Nothing — complete.

## Dependencies

- Hard gate: `grep -q '^\*\*Status:\*\* COMPLETE' /workspace/scripts/plan-tmuxtogo-rename-04-tooling.md`.
- 03's task 4.1 reads this plan's task 2.3 (`grep '^- \[x\] 2.3'`); 2.3 keeps its id.
- Overlaps `plan-webtmux-ios-tip-jar.md` (renamed by 03): its App Store Connect steps get the new ids.

## Worktree

`/workspace/tmuxtogo-public`, branch `release-v1.0.0`, base `local-main`, in the renamed repo:
`/workspace/scripts/worktree-new.sh /workspace/tmuxtogo /workspace/tmuxtogo-public release-v1.0.0 local-main`.
Stop if creation fails. Only `release-notes.md`, NEWS and the version change here.

## Phases

### Phase 0 — Claim the name (user; stop line: domain and GitHub renamed; ends T+4h 30m)

- [x] 0.1 (P0, work 10m, T+10m) Gate check; create the worktree. Actual T+5m.
  Deviation: no worktree. The v1.0.0 release notes were already on local-main (086d373c), so there was
  nothing to change on a release branch.
- [x] 1.1 (P0, wait 4h, T+4h 10m) User: register tmuxtogo.com (and .app if wanted); on GitHub rename `sparant/webtmux` → `sparant/tmuxtogo`, set description and topics (tmux, terminal, ios).
  Actual 2026-12-17: GitHub rename done (1.2). Deviation, user ruling 2026-12-17: the domain
  (tmuxtogo.com unregistered) and the GitHub description and topics are follow-up work, tracked as N10
  in `/workspace/tmuxtogo-ios/WORKLIST.md`'s release punch list.
- [x] 1.2 (P0, work 20m, T+4h 30m) Check the rename, the fork link and the redirect; update the Mac bare's GitHub remote URL through a host script line if `publish-tmuxtogo-tag.sh` reads it from git config. Actual T+10m.
  The API shows `sparant/TmuxToGo`, fork of chrismccord/webtmux; `/sparant/webtmux` answers 301 and
  `/sparant/tmuxtogo` 200 (GitHub names are case-insensitive, so the `sparant/tmuxtogo` slug in the
  scripts works). The Mac bare's `github` remote is re-pointed by the 2.1 host script.
  Still open in 1.1: tmuxtogo.com is not registered (RDAP 404); description and topics are unset.

### Phase 1 — Release v1.0.0 (sonnet + user; stop line: assets downloadable; ends T+17h 40m)

- [x] 2.1 (P0, work 40m, T+5h 10m) Release notes entry for v1.0.0 (no mention of the old name, master decision); land; tag on local-main after tests pass; run `publish-tmuxtogo-tag.sh` and `prepare-tmuxtogo-release.sh` (each `--dry-run` first). Actual T+1h.
  Tag on the Mac bare and GitHub, GitHub local-main at eb6eb3f; assets staged in the Mac's
  `~/Uploads/tmuxtogo-v1.0.0/`. The Mac bare's `github` remote now names sparant/TmuxToGo.
- [x] 2.2 (P0, wait 12h, T+17h 10m) User runs `bash ~/Uploads/create-tmuxtogo-release.sh v1.0.0` on the Mac. Actual: published 2026-12-10 17:52 UTC (GitHub API).
- [x] 2.3 (P0, work 30m, T+17h 40m) Verify every asset URL unauthenticated and the sums; tell 03 the pin is ready. Actual 2026-12-17.
  All 13 assets (6 servers, 5 launchers, both sums files) downloaded without a login from
  `github.com/sparant/tmuxtogo/releases/download/v1.0.0/`; `sha256sum -c` OK for all 11 binaries. 03 had
  already moved `TMUXTOGO_RELEASE` to v1.0.0 (ae5fc19) and is COMPLETE.

### Phase 2 — App Store identity and close (user + sonnet; ends T+22h 10m)

- [x] 3.1 (P1, wait 4h, T+21h 40m) If the Apple developer account exists: user reserves the name TmuxToGo and registers `com.sparant.tmuxtogo` in App Store Connect. If not: confirm the tip-jar plan carries the new ids as owed. Actual 2026-12-17.
  No developer account yet. Already carried as owed with the new ids: the app's WORKLIST release item B2
  (App Store Connect record, bundle id `com.sparant.tmuxtogo`, as in `project.yml`) and the tip-jar plan's Q2 (store name).
- [x] 4.1 (P0, work 30m, T+22h 10m) Mark COMPLETE; land and remove the worktree.

## Trade-offs and decisions

- Rename the GitHub repo rather than create a new one: it keeps the fork link, stars, releases and redirects.
- Old releases v0.1.0–v0.5.0 stay as published, with their `webtmux` assets; they are history on GitHub, not in the tree.
- Release notes in the repo do not mention the old name (lint); what the GitHub release page says is the user's choice.

## Status log

- 2026-12-17: COMPLETE; domain, description and topics moved to follow-up (N10, user ruling).
- 2026-12-17: 2.2 found done (published 12-10), 2.3 verified (13 assets, sums OK), 3.1 confirmed owed in the app WORKLIST (B2) and the tip-jar plan (Q2); 1.1 open: tmuxtogo.com still unregistered (RDAP 404), no description or topics.
- 2026-12-10: v1.0.0 published to the Mac bare and GitHub; release assets staged on the Mac.
- 2026-12-10: GitHub renamed by the user; tests green on local-main eb6eb3f (node 2390, go 14 packages, integrations, name-lint); tagged v1.0.0 there.
- 2026-12-10: release is v1.0.0, not v0.6.0: release-notes.md was already drafted as v1.0.0 (local-main 086d373c, "the next release is v1.0.0").
- 2026-12-09: subplan written.
