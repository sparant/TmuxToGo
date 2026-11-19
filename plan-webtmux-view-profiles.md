# plan-2026-11-18-webtmux-view-profiles — saved view profiles: UI state per platform and name, with a small state shared by all

**Status:** COMPLETE — 7 of 7 tasks — 2026-11-18
**Kind:** master
**ETA:** T+22h 15m (work 1h 15m, wait 21h; range T+20h–T+30h); launch: 2026-11-18

## Problem

Every client of one webtmux server shares one UI state blob, the tmux option `@wt_state`
(`resources/js/state-store.js`, written at `webtty/tmux.go` `case TmuxSetState`, read at
`pkg/tmux/controller.go` `RefreshLayout`). The iPhone app and a desktop browser therefore fight
over one set of pins, one recents bar, one last-used order, one split layout and one set of
sidebar / Exposé / pinned-bar options, although the two screens want different arrangements.
The opposite fault also exists: theme, font size, font weight, letter spacing, font family and
the bottom-bar choice live in each browser's `localStorage` (`font-size.js`, `term-theme.js`,
`font-family.js`, `bottom-bar.js`), so they are lost when the app is reinstalled and are not
shared by two devices that should look alike.

## Solution

A **view profile** is the UI state of one kind of device under one name. Its key is
`<platform>-<name>` (`iphone-default`, `desktop-default`, `desktop-work`).

- Each profile is its own tmux option `@wt_state_<key>`; a page tells the server its key when it
  connects, and the server reads and writes that option for the connection. Devices on the same
  key stay in sync exactly as all devices do today; devices on different keys do not.
- A small blob every profile shares, `@wt_common_state`, holds what describes the machine or the
  work rather than the screen: the save directory, the session order and the list of profiles.
- The look settings move from `localStorage` into the profile.
- A "View profile" setting picks or creates a name; picking reloads the page onto it. A new
  profile starts as a copy of the one it was created from.
- `@wt_state` is never written again. It stays as the seed every first-used key copies.

Enables: a phone arrangement that a desktop does not disturb, several named arrangements per
platform, and later per-profile main windows (not in this plan).

## Design

Full detail, the field-by-field table and the wire additions: `plan-artifacts/view-profiles/design.md`
(read it before any subplan). The rules every subplan relies on:

- **Key.** Platform is `iphone` when the page runs in a native host (the host bridge's handler is
  present), else `desktop`. Name matches `^[a-z0-9][a-z0-9-]{0,23}$`, default `default`. The
  server accepts a key only if it matches `^[a-z0-9]{1,16}-[a-z0-9][a-z0-9-]{0,23}$`; anything
  else means "no profile" and the connection behaves exactly as before this plan.
- **Naming.** The host bridge already calls the host's layout description a `profile`. In code
  and wire names this feature is always `viewProfile` / `Profile` (init message) / `vp`, never a
  bare `profile` in `host-bridge.js`.
- **Two stores, one class.** `stateStore` (the profile) and `commonStore` are two instances of
  `StateStore`. The five convergence rules in `state-store.js` are not edited; each instance
  runs them on its own blob with its own rev.
- **What is where.** Profile: `sidebar`, `renderer`, `expose`, `pip`, `toolbar` (except
  `saveDir`), `split`, `split@<id>`, `recentTabs`, `recent`, `look`. Common: `save.dir`,
  `sessionOrder`, `profiles`. Unchanged and outside both: ClientStore (per tab), marks
  (`@webtmux-marks`), copy buffers and captures (tmux paste buffers), `@wt_newcmds`, tmux
  settings, the working lights, alert acknowledgement (per tab, on purpose).
- **The main view's current window stays shared** between profiles (both attach the base tmux
  session). Only the UI state is separated.

## Done when

- Every row of `## Subplans` is COMPLETE and landed (`git -C /workspace/webtmux log local-main
  --oneline | head` shows each subplan's landing; the app row's branch is in `stage/phone`).
- On `local-main`: `node --test test/` passes; `go test ./...` passes in `golang:1.23.12`;
  `make verify-assets` is clean; `screenshots/harness/verify-view-profiles.js` passes all parts.
- After the user rebuilds the host's webtmux: `tmux show-options -g | grep -c '^@wt_state_'` is at
  least 2 (a desktop and the phone have connected) and `tmux show-options -gqv @wt_state` is
  byte-identical to its value before the rebuild.

## Next

Nothing — complete (all Done-when items met 2026-11-18). The by-hand phone checks in `/workspace/webtmux-ios/PHONE-VALIDATION.md` § View profiles are optional.

## Dependencies

- None blocking.
- Overlaps: any page lane in flight that edits `split-manager.js`, `state-store.js`,
  `components/toolbar.js` or `host-bridge.js` (check `/workspace/webtmux-ios/WORKLIST.md` § START
  HERE at launch; whoever lands second rebases).
- Must not contradict: `plan-webtmux-multimachine-state.md` (not started; it moves the blob to a
  hub and keeps `TmuxSetState` and `Layout.state` as they are — this plan keeps both too, so that
  plan's hub would terminate one blob per key plus the common one; note this in that plan when it
  is next revised). `plan-webtmux-view-identity.md` (complete): its `split@<id>` sections stay
  inside the profile blob, so one app's windows still see each other.

## Worktree

The master edits only plan files. Plan set written in `/workspace/webtmux-view-profiles-plan`,
branch `plan/view-profiles` from `local-main` (`3af513c`); task 0.1 lands it with
`/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-view-profiles-plan --target local-main --remove`.
Each subplan declares its own worktree. Stop if a worktree cannot be created.

## Subplans

| Plan | Status | Depends on | ETA | Next |
|---|---|---|---|---|
| `plan-webtmux-view-profiles-01-profile-state.md` | COMPLETE | — | T+9h 45m | — |
| `plan-webtmux-view-profiles-02-common-state.md` | COMPLETE | 01 | T+11h 15m | — |
| `plan-webtmux-view-profiles-03-look.md` | COMPLETE | 01 | T+14h | — |
| `plan-webtmux-view-profiles-04-picker.md` | COMPLETE | 02 | T+12h 30m | — |
| `/workspace/webtmux-ios/plan-webtmux-ios-view-profiles.md` (app repo) | COMPLETE | 01–04 | T+15h | — |

## Operating rules

- Each subplan is executed by a fresh agent in the subplan's own worktree, briefed with the
  subplan file and `plan-artifacts/view-profiles/design.md`. 02 and 03 may run side by side.
- **Which model runs what** (recommendation, 2026-11-18; each subplan's phase headings say the same):

  | Subplan | Model | Why |
  |---|---|---|
  | 01 phases 0–2 and 4 | sonnet | Server and page edits are spelled out file by file. |
  | 01 phase 3, task 3.3 | opus | About 50 drivers are re-run; each new failure needs a judgment: the check changed meaning, or the code is wrong. A wrong call passes its own tests. |
  | 02 (all) | sonnet | Mechanical: one message, a second store instance, two call sites moved, one migration function. |
  | 03 phases 0, 1, 3, 4 | sonnet | A storage adapter and a driver part. |
  | 03 phase 2 | opus | Splits five setters in `split-manager.js` and applies remote changes; a mistake is a resize loop between two devices. |
  | 04 (all) | sonnet | A settings group copied from an existing one and one menu block. |
  | app (all) | sonnet | A pin bump, one unit test, one UI test. |
  | review and landing of every subplan | opus | The operator reads the diff and re-verifies before landing. |

  If only Sonnet is used, the operator reads the diffs of 01 task 3.3 and 03 phase 2 line by line.
- Three expectations in the subplans were not confirmed in the code; the executor follows the
  code where they differ and notes it under the task: the next free message letter is `'f'`; the
  gear menu block in `components/toolbar.js` is found by `termTheme`; the app's settings screen
  draws a new group with no code change.
- The operator (the session orchestrating) re-verifies each page subplan in the browser harness
  before landing it, rebasing without a pipe and testing the exit status, and lands with
  `/workspace/scripts/git-merge-worktree.sh <worktree> --target local-main --remove`.
- Long runs (driver batches, `go test`) are started with `/workspace/scripts/run-detached.sh` and
  awaited with `/workspace/scripts/wait-for.sh`; no agent polls a run.
- Agents never `pkill` or `killall`; commits never mention the tooling and are never pushed.
- The app is not touched until 01–04 are on `local-main`: the app bundles the page at
  `WEBTMUX_PIN`, so nothing in an app build changes while the page subplans are in work.

## Phases

### Phase 0 — Land the plan set (opus; stop line: plan files on `local-main` and app `master`; ends T+15m)

- [x] 0.1 (P0, work 15m, T+15m; actual T+10m) Land `plan/view-profiles` in `/workspace/webtmux` with the wrapper above; land the app repo's `plan/view-profiles` (one plan file) with `/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-ios-view-profiles-plan --target master --remove`.

### Phase 1 — Page subplans (sonnet agents, opus review; stop line: 01–04 COMPLETE on `local-main`; ends T+16h 45m)

- [x] 1.1 (P0, wait 8h, T+8h 15m; actual T+9h 45m) Start subplan 01; review, re-verify, land; copy its Status and Next into the ledger.
- [x] 1.2 (P0, wait 4h, T+12h 15m; actual T+11h 15m) Start subplan 02 (after 01 lands); review, re-verify, land; update the ledger.
- [x] 1.3 (P0, wait 4h 30m, T+12h 45m; actual T+14h) Start subplan 03 (after 01 lands, beside 02); review, re-verify, land; update the ledger.
- [x] 1.4 (P0, wait 4h 30m, T+16h 45m; actual T+12h 30m) Start subplan 04 (after 02 lands); review, re-verify, land; update the ledger.

### Phase 2 — App and close (sonnet agent, opus review; stop line: app row COMPLETE; ends T+20h 45m)

- [x] 2.1 (P0, wait 3h, T+19h 45m; actual T+15h) Start the app subplan (after 01–04 are on `local-main`); review and fast-forward it into `stage/phone` as the app's WORKLIST says; update the ledger.
- [x] 2.2 (P0, work 1h, T+20h 45m; actual T+15h 20m) Run the whole page check on `local-main` (`## Done when`, second item); add an item to `/workspace/webtmux-ios/WORKLIST.md` telling the user to rebuild the host's webtmux and what changes on the phone when they do; mark this plan COMPLETE and commit it.

## Trade-offs and decisions

- One tmux option per profile, not profiles inside one blob: each profile keeps its own 64 KB
  cap and its own rev, and a write on the phone no longer pushes a layout to every desktop.
- A separate common blob, not "everything per profile": the save directory and the session order
  describe the machine and the work (user, 2026-11-18: "lets use the common blob").
- Platforms are `iphone` (the app) and `desktop` (every plain browser, a phone's Safari
  included). Refused: a third `mobile` bucket, because a width rule misjudges a narrow desktop
  window (user, 2026-11-18).
- The main view's current window stays shared between profiles (user, 2026-11-18). Refused for
  now: a grouped session per profile.
- The look settings move into the profile, font size included (user leaning, 2026-11-18). Two
  desktops that need different sizes use two names. The blob stays small: the look section is
  about 150 bytes, and the blob travels only inside a full layout push (sent when something
  other than an activity clock changed), never on the per-second clock updates.
- Picking a profile reloads the page (user, 2026-11-18). Refused for now: rename, delete and
  copy in the UI; a profile is deleted with `tmux set-option -gu @wt_state_<key>`.
- The page chooses `iphone` by itself when hosted, so no app change is needed for the feature
  to work, the app build on the phone today included. The app subplan only moves the pin and
  checks the settings screen.
- Alert acknowledgement stays per tab: it was made so on purpose (`work-alerts.js`, the comment
  above `AlertsPersistence`), and the working light itself is already shared by tmux.
- Registry `scope` values (`shared`, `device`, `tmux`) are not renamed or extended: the app
  decodes them, and an unknown value would be dropped there.

## Risks and open questions

- A webtmux of an older build on the same tmux server keeps using `@wt_state`. Nothing is
  corrupted; that page just does not see profile changes. Stated in the README section.
- A profile nobody has open keeps window ids of windows closed since. Each section already drops
  dead windows when a page loads it, so it heals on next use.
- About 42 harness drivers run a hosted page; any that also open a plain browser and expect the
  two to mirror each other change meaning. Subplan 01 baselines them all first and adjusts only
  those.
- Changing font size through a profile resizes tmux windows on the other devices of that
  profile. Intended; named profiles are the way out.

## Status log

- 2026-11-18: plan set written (master, four page subplans, one app subplan, design artifact). Not started.
- 2026-11-18: user's go. Plan set rebased onto `local-main` `ed366b7` (no overlap) and landed with the app plan (app `master` `3fbe25a` + 1); 0.1 done. Subplan 01 started.
- 2026-11-18: subplan 01 COMPLETE and landed (Sonnet for phases 0–3.2, Opus for 3.3 and the landing; 1h 30m late: driver judgments). ETA T+20h 45m → T+22h 15m.
- 2026-11-18: subplan 02 COMPLETE and landed (message letter 'g': 'f' was taken; a re-record of the page's own profile key covers first-write collisions on an empty common blob). Subplan 04 started.
- 2026-11-18: subplan 04 COMPLETE and landed (the View profile block is in the toolbar's text menu, after the font section).
- 2026-11-18: subplan 03 COMPLETE and landed (Sonnet phases 0–1, Opus phases 2–4; two look-migration races found by the new driver part and fixed in look-storage.js; stale 'this browser only' wording reworded). All four page subplans landed. App subplan started.
- 2026-11-18: app subplan COMPLETE (`stage/phone` `8cab96d`; its WORKLIST/PHONE-VALIDATION/plan edits went to app `master`). 2.2: on `local-main` `0102d51` node 1506/0, go vet + go test (golang:1.23.12) green, verify-assets clean, verify-view-profiles 43/43. The third Done-when item waits on the user's host rebuild. COMPLETE.
- 2026-11-18 18:55: third Done-when item checked on the host after the user's rebuild (`claude_run_me_71118.sh`): `@wt_state_desktop-default` (rev 9147) and `@wt_state_iphone-default` (rev 9156) both seeded from `@wt_state` and claimed; `@wt_common_state` lists both keys; `@wt_state` fingerprint 24383d1a48bd7ead / rev 9145 unchanged across two runs. Every Done-when item met.
