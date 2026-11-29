# Item 107: the view-swap race that was left (handoff)

Branch `fix/view-swap-race-107` (worktree `/workspace/webtmux-w10-107`). It is not merged anywhere.

## What failed

The earlier commit a7824cf fixed the swap race itself. After it, `verify-view-swap` failed 1 run in 5
(`/workspace/.runs/w10-rv-107.log`, 44/46). The failure was not in the swap rounds. It came in the
`viewsAway` segment that follows them:

- `FAIL B resumes (nothing said): it moves off the window A took; A keeps it — B @0 A @0`
- `FAIL no window claimed by two views …`: the samples show `@0` claimed by `split` and `split@b2`.
  The first double was about 14.4 s after the last round-4 mark. That is when B is thawed in the
  `viewsAway` step, which the driver does not mark.

## Cause (in the page, not the driver)

1. B is frozen (Debugger.pause). A sends `viewsAway(['b2'])`, which writes `away` into `split@b2`
   (rev N+1), then takes `@0` (rev N+2).
2. B thaws. Its view tick can run before the queued layout push that carries A's writes. Its copy
   of the store is then stale. `markedAway` is false and the claim has not lapsed (the pause is far
   shorter than STALE_MS), so B beats. A named view's beat rewrites its whole section:
   `at: now, away: 0`, still on `@0`.
3. The server drops B's write, because its rev is not past the stored rev (webtty/tmux.go). B then
   adopts A's blob and replays its pending beat on top of it through the section merge
   (StateStore rules 2 and 5).
4. `mergeOwnView` let B's own copy win unless the other blob held an unseen swap mark. So it
   cleared the away mark that B never read, and set `at` past it. B never ran its return check.
   It kept `@0`, and from then on the store had `@0` claimed by two views.

The race depends on whether B's timer task or its WebSocket message runs first after the thaw. In
the real app the same thing happens when the iPhone app resumes a suspended web view.

## Fix (no timer)

`resources/js/view-identity.js` (and its bindata copy): `mergeOwnView` now keeps an away mark that
the page has not seen, the same way it already kept a swap mark it had not seen (`unseenAway`). A
mark counts as unseen when it is live in the other blob (`away >= at`), differs from the base (the
section as the server held it before these edits), and is newer than any away mark of the page's
own. The page's stale beat is dropped. The page then reads the mark, its next tick sees
`markedAway`, the return check moves it off the taken window, and its next beat clears `away` as
before. A mark that is already in the base was seen, and the page's deliberate clear after its
check still wins.

## Evidence

- New unit test `test/view-away-unseen.test.mjs`. It uses two real StateStores and a fake tmux
  server that keeps the first write of a rev. It reproduces the interleaving with no timers, both
  for a beat that was already flushed and for one still in the debounce. On the old
  `mergeOwnView`, tests 1, 2 and 4 fail ("B now sees itself marked away" is false, and the store
  ends with `@0` claimed twice). With the fix, all pass.
- `node --test test/`: 1848 pass, 0 fail.
- Drivers: `/workspace/.runs/w10-107-fix.log` (verify-view-swap ×5, verify-split-view,
  verify-host-bridge in one invocation). Results:
  verify-view-swap 46/46 in 5 of 5 consecutive runs, verify-split-view 51/51, verify-host-bridge
  185/185, no FAIL lines, EXIT=0. The node and go suites in the same run were green. A copy of the
  log is in `run-logs-107-fix.log` next to this file.
- The failing run before the fix: `/workspace/.runs/w10-rv-107.log` (run 5 of 5, 44/46).
