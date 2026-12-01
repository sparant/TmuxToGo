# HANDOFF 246: event-driven layout instead of the 500 ms poll

Branch `feat/event-layout-246` (from local-main f837b16). Not merged, not pushed.

## What changed

- `pkg/tmux/events.go` (new): `LayoutWatcher` replaces the 500 ms per-connection poll
  in `server/handlers.go handleTmuxEvents`. Each connection keeps ONE separate
  `tmux -S <sock> -C attach-session -f no-output,ignore-size -t <session id>` process.
  It refreshes the layout (debounced 10 ms) on `%layout-change`, `%window-add/close/renamed`,
  `%unlinked-window-*`, `%session-window-changed`, `%window-pane-changed`,
  `%pane-mode-changed`, `%session-changed/renamed`, `%sessions-changed`,
  `%client-session-changed`, `%client-detached`, `%paste-buffer-changed/deleted` and
  `%subscription-changed`. Lines inside `%begin…%end/%error` are skipped. Unknown lines are ignored.
- Subscriptions (`refresh-client -B`, evaluated in the tmux server about once a second, sent only on change):
  `wt-panes`: pid and command of each pane in the session, which triggers the app key. `wt-working`:
  every window's `@wt_working` in every session. `wt-state`: the state, common, marks, ring and
  app-rules options.
- Safety refresh: 5 s after the last refresh (`DefaultSafety`). It covers window activity
  clocks and anything missed.
- Fallback: the old 500 ms poll runs only while no control client is attached. It retries
  with backoff up to 10 s and stops retrying after 5 silent failures, for example tmux
  older than 3.2, which rejects `-f`. Setting `WEBTMUX_LAYOUT_EVENTS=0` forces the poll
  as a kill switch.
- The control client sits on the connection's LOGICAL session (`Layout.SessionBase`, by id) and
  follows it (`switch-client -t '$N'` sent on its own stdin). It never sits on a web-* grouped
  shadow, and it refuses any session where `#{destroy-unattached}` is set; that connection polls
  instead. Reason: tmux does not count a control client as attached. When a region's real client
  left, tmux destroyed the shadow with our control client still on it, and **tmux 3.3a crashed**.
  This happened on every page reload in verify-split-view: "server exited unexpectedly", and every
  session was gone. The tmux `-v` server log (SIGUSR2) found it: `session web-h… destroyed
  (server_check_unattached)` with two control clients still attached, then the log ends.
  `TestLiveControlClientNeverSitsOnAShadowSession` covers this.
- `SetGlobalOption` (UI state blobs, app rules) nudges every watcher in the process, so the writer
  and other connections refresh at once. They no longer wait for tmux's once-a-second
  subscription check. Without this, page drivers that rely on state sync failed. It sends only `refresh-client -B` and `switch-client`. It never sends run-shell or
  display-message (item 242), and nothing it sends draws in a pane.
- App recognition (`app.go recogniseActive`) runs only when the active pane id, pid or command
  changes, when the rules generation changes, or after an `AppTrace`. Otherwise the cached
  answer is reused. A refresh alone, safety refreshes included, never re-recognises.
- Control clients are excluded from `clientCount` (selfHeal coupling) and `discoverClient`
  (`#{?client_control_mode,,#{client_tty}}`).
- `SendTmuxLayoutChanges` is unchanged, so only what changed is sent.

## Latency (real tmux 3.3a, verify image, `TestLiveSwitchLatency -v`)

The test measures an outside window switch (`select-window` from another tmux client, which
covers the phone's own Ctrl+B n) until it reaches the controller's layout. Each run makes
12 switches at varied phases.

| mode | mean | p50 | max | one RefreshLayout |
|---|---|---|---|---|
| 500 ms poll (before) | 372 ms | 394 ms | 521 ms | 11 ms |
| events (after) | 27 ms | 28 ms | 32 ms | 13 ms |
| events (after, re-run after the shadow fix) | 21 ms | 22 ms | 23 ms | 7 ms |

Switches from the sidebar or UI are unchanged. They already refresh and send right away
(`afterCmd` → `SendTmuxLayout`), about 11–13 ms. A background program change reached
the app key in about 0.84 s, which is the subscription's once-a-second sampling.
Idle cost: 0 event refreshes in 2.5 s and only safety refreshes, at 12 tmux commands
each. The old poll cost about 24 commands per second.

## Tests

- Unit (`events_test.go`): notification→refresh table, reply-block skipping, subscription
  quoting and coverage, burst coalescing to one refresh, idle runs no tmux commands,
  subscribe and follow session, safety refresh, poll fallback and re-attach,
  events-disabled poll, recognition only on pane, command or trace change.
- Additional e2e checks: an outside `@wt_state` write and an outside `@wt_working` write each
  reach the layout in about 1.0 s through the subscription. The control client never sits on
  a shadow session, and the server survives the shadow being destroyed.
- e2e against REAL tmux (`events_live_test.go`, skipped without tmux; run in
  webtmux-verify image): switch, split, pane switch, resize, rename, copy-mode in/out,
  new window, close all reach the layout. A background `sleep 300` changes the app key
  shell→sleep. No pane is ever in a mode. The control client is not counted by
  clientCount and leaves with the connection. Idle causes no event refreshes.
- Pre-existing flake: `TestLiveSkipNeverServesAStaleScreen` (capture_live_test) failed once on clean
  f837b16 in the verify image and passed in later runs.
- `go test ./...` (verify image, with tmux): all ok. `node --test test/`: 1875 pass / 0 fail.
  (The golang:1.23.12 image used by verify-page has no tmux, so the live tests skip there.)
- Page verify: see "Verify" below.

## Verify

First run `v246-verify`: everything was green except verify-split-view. Its reload step failed
because tmux crashed, as described above. On baseline f837b16 the same driver passed 51/51, and it
also passed with `WEBTMUX_LAYOUT_EVENTS=0`. After the fix (3c1403f) verify-split-view passed 51/51
when run alone. The final run is `v246-verify2` (marker `/workspace/.runs/v246-verify2.exit`, log
`/workspace/.runs/v246-verify2.log`). It uses the same drivers plus verify-view-swap.

The first run was `v246-verify` (marker `/workspace/.runs/v246-verify.exit`, log `/workspace/.runs/v246-verify.log`) with
these drivers: verify-host-bridge, verify-tmux-chords, verify-split-view, verify-split-window-close,
verify-switch-resize, verify-state-sync, verify-session-wrap, verify-recents-sync, verify-split-mirror,
verify-mru-switcher.

RESULT v246-verify2: EXIT=0. node 1875/0, go ./... ok, build ok. Driver results: host-bridge 192/192, tmux-chords 21/21,
split-view 51/51, split-window-close 16/16, switch-resize 7/7, state-sync 13/13, session-wrap 3/3,
recents-sync ALL PASS, split-mirror 7/7, mru-switcher 31/31, view-swap 46/46.

## State

Commits on feat/event-layout-246: cf0f353, 3c1403f, and this handoff. Ready to review and land. Not merged and not pushed.

## Risks / what's left

- Each connection adds one tmux control client to the user's server, on a user session and
  never a web-* shadow. It shows in `list-clients`. Before host rollout, check the host's tmux
  version: anything older than 3.2 falls back to the poll. Also consider whether any other
  3.3a control-client crash paths exist; none were seen beyond the shadow case. Host scripts that run `switch-client` with no `-c` from outside tmux could pick
  it as the "best" client. `client-attached` / `client-session-changed` hooks in the user's tmux.conf
  fire for it.
- `@wt_state` and other option changes made by other clients now arrive within about 1 s
  through the subscription, where the poll took up to 500 ms. Window activity clocks now
  arrive within 5 s (safety refresh), where the poll took 500 ms.
- Host tmux must be 3.2 or newer for `-f no-output,ignore-size`. Older versions fall back to
  the poll automatically.
- Item 242 (argv via tmux) can now be redone on top of this: probe on trace or match only.
- Debug leftovers outside the repo: `/workspace/.runs/v246-base` (an archive copy of f837b16) and
  `/workspace/.runs/v246-repro` (repro scripts and the tmux server log). Both are safe to delete.
