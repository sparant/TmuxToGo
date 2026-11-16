# plan-2026-11-16-webtmux-terminal-pan — two-finger panning, a size chip and a stiff pinch for tmux windows bigger than the phone

**Status:** COMPLETE — 7 of 7 tasks — 2026-11-16
**Kind:** plan
**ETA:** T+6h (work 6h, wait 0); launch: 2026-11-16, ends 2026-11-16

## Problem

When the shared tmux session is also attached from a bigger computer, `window-size latest` sizes
the window to whichever client was active last. Once the computer types, the phone's client is
smaller than the window and tmux shows only a crop that follows the cursor. The page has no way to
see the rest: one finger scrolls scrollback, two fingers scroll the page (for the on-screen
keyboard), and nothing says that the view is cropped.

Facts, measured with tmux 3.2a (the harness's, Ubuntu jammy) in `.pan-exp/` experiments:

- Every websocket runs `attach-web.sh` (harness: `screenshots/harness/attach.sh`) in its own pty:
  the primary region attaches the shared base session (`new-session -A -s <base>`), every split
  region a grouped session of its own (`new-session -t <base> -s <name>`). Each connection is
  one tmux client; the controller knows its tty (`TIOCGPTN`) and pid (`SetClient`).
- `window-size` defaults to `latest`. `latest` moves to a client when it attaches, when it sends
  a key, and when it reports a resize, even a SIGWINCH at an unchanged size (measured: a same-size
  SIGWINCH from the 60×20 client shrank a 180×49 window to 60×19). So the phone is cropped only
  while it watches; typing on the phone shrinks the window to the phone.
- `resize-window -A` sets the window's `window-size` to `manual` for good (measured), so it is
  not a way to "fit".
- `list-clients -F` evaluates `#{client_width}x#{client_height}`, `#{window_width}x#{window_height}`
  and `#{window_offset_x},#{window_offset_y}` per client; the offsets are empty when the window
  is not bigger than that client. `#{status}` is `on`/`off`/`2`..`5`.
- `refresh-client -t <tty> -L|-R|-U|-D <n>` pans one client (clamped by tmux), `-c` returns it
  to following the cursor. One direction flag per command; two commands chain with `;`.

## Solution

Server: the poll already lists clients to find the session; the same `list-clients` row now also
carries the client's view (sizes, offsets, status lines, window id). A new output frame
`TmuxViewInfo` ('K') sends it when it changes. Two new input frames: `TmuxPan` ('b', view-only:
pan or follow-cursor on this connection's own client, integer cells) and `TmuxFitWindow` ('c',
write: re-announce this pty's size so tmux makes this client `latest`).

Page: `terminal-pan.js` (pure: two-finger classifier, cell accumulator, pinch steps, chip text,
show-all fit) and `pan-chip.js` (the chip, edge markers and its two actions), wired into
`terminal-unit.js` touch handling.

## Design

- Gesture: a two-finger gesture is classified once, when the finger distance or the midpoint has
  moved 10 CSS px from the start: pinch if |Δdistance| > |Δmidpoint|, else pan. It stays that.
- Pan: content follows the fingers; travel / cell size → whole cells, remainder kept, sent at most
  every 50 ms. Window not bigger: the pan keeps the old behaviour (moves the page, which only has
  room while the keyboard covers it).
- Pinch: a step needs distance ≥ 1.25× AND ≥ 60 px more (or ≤ 1/1.25 AND ≥ 60 px less) than the
  reference; each step re-bases the reference; a step is 2 px of font size through
  `SplitManager.stepFontSize`. In Show all a pinch step leaves Show all instead.
- Follow-cursor rule: the first keystroke this browser sends after a pan resets the pan
  (`refresh-client -c`, server-side). Typing also makes this client `latest`, so the window
  shrinks to the phone anyway.
- Show all: per-view font override (not stored), the largest whole px (≥ 2) where the window's
  cols × (rows + status lines) fit; xterm is then sized to exactly that, never more, so the
  phone becoming `latest` never grows the window.

## Done when

- `node --test test/` passes (baseline 1006 + new), `go test ./...` in `golang:1.23.12` passes,
  `make verify-assets` passes.
- `screenshots/harness/verify-pan.js` passes, and fails in its break mode.
- Harness drivers keep their baselines (host-bridge 171, host-input 354, host-settings 40,
  panel-region 117, phone-width 49, touch-*).

## Next

Nothing — complete. The operator verifies and lands `feat/terminal-pan`.

## Dependencies

None.

## Worktree

`/workspace/webtmux-pan`, branch `feat/terminal-pan` from `local-main` 25d4154:
`git -C /workspace/webtmux worktree add /workspace/webtmux-pan -b feat/terminal-pan local-main`.
Stop if creation fails. The operator lands it.

## Phases

### Phase 0 — Facts (opus; stop line: facts written above; ends T+1h)

- [x] 0.1 (P0, work 1h, T+1h) Worktree; read attach scripts, controller, touch code; measure tmux 3.2a behaviour.

### Phase 1 — Server (opus; stop line: Go tests green; ends T+2h 30m)

- [x] 1.1 (P0, work 1h, T+2h) Client view in the list-clients row, `TmuxViewInfo` frame, `TmuxPan`/`TmuxFitWindow` handlers, authority, key-resets-pan.
- [x] 1.2 (P0, work 30m, T+2h 30m) Go tests: payload sanitisation, argv shapes, own-client only, authority.

### Phase 2 — Page (opus; stop line: node tests green; ends T+4h 30m)

- [x] 2.1 (P0, work 1h, T+3h 30m) `terminal-pan.js` + unit tests.
- [x] 2.2 (P0, work 1h, T+4h 30m) `pan-chip.js`, terminal-unit wiring, show-all sizing.

### Phase 3 — Verify (opus; stop line: harness green; ends T+6h)

- [x] 3.1 (P0, work 1h, T+5h 30m) `verify-pan.js` with break mode.
- [x] 3.2 (P0, work 30m, T+6h) Baselines; mark complete; commit (no merge, no push).

## Trade-offs and decisions

- Fit to phone = SIGWINCH at the same size (makes this client `latest`), not `resize-window`
  (sets `manual` permanently). It lasts until the other computer types or resizes.
- Pan is view-only (allowed without `-w`): it changes only this connection's own client. Fit is a write.
- Two fingers when the window is not bigger keep scrolling the page (the keyboard case); no new page scroll otherwise.
- Any resize of this client (a pinch step, Show all, Back to normal size, the keyboard) also makes it tmux's latest: the window then takes the phone's size until the other computer types. Inherent in `window-size latest`.
- The view rides the existing per-refresh `list-clients` (no extra fork); it has its own mutex because `session()` runs under `layoutMu` read-held (a first version deadlocked `TestControllerIdentityIsRaceFree`).
- Pinch step 2 px (the toolbar steps 1 px): one stiff gesture should be visible. In Show all a pinch step returns to the normal size.
- Fit to phone is hidden on a read-only server (it would only be refused).

## Status log

- 2026-11-16: worktree created; facts measured; plan written.
- 2026-11-16: server + page + tests built (4d57ff9). node 1006→1021, go ok, verify-assets ok; verify-pan 23/23 (read-only 9/9, break mode 16 fails); host-bridge 171, host-input 354, host-settings 40, panel-region 117, phone-width 49, touch-scroll 8, touch-copy 22, touch-tap-focus 6.
