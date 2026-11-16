# plan-webtmux-ios-keyboard-01-page-input — the page takes logical keys, text and paste from a host and says where typing should go

**Status:** IN PROGRESS — 8 of 9 tasks — 2026-11-15 (only the landing remains)
**Kind:** subplan of `/workspace/webtmux-ios/plan-webtmux-ios-keyboard.md`
**ETA:** T+1h 15m (work 1h 15m, wait 0 for the operator's landing; range T+1h 15m–T+2h); launch: 2026-11-15 21:15

## Problem

See the master's `## Problem`. Specific to this subplan: keys reach the page only as real
keyboard events on xterm's hidden textarea. A host cannot inject a key so that both xterm's
encoding and the page's own chords apply, cannot tell the page it supplies the keyboard, and
cannot learn whether a page text field has focus.

## Solution

Extend `resources/js/host-bridge.js` (from layouts subplan 01) as the master's `## Design` says:
commands `key`, `text` and `paste`; profile flag `hostInput`; state field `inputTarget`.
Without `hostInput` nothing changes.

Delivers: everything the app needs for the key row, sequences and full keyboard.

## Design

- **`key`** goes through the same path a real key takes, so the page's chords (the ⌃⌥ family,
  copy-mode keys, reader keys) and xterm's mode-dependent encoding both apply. Task 1.1 decides
  between dispatching a synthetic keyboard event on the focused view's input and calling the
  handlers directly, and records why under the task.
- **`text`** is delivered as typed input to the focused terminal (through xterm's input path, so
  local echo rules and the write guard apply). **`paste`** uses the page's existing paste path,
  including bracketed paste and the paste box.
- **`hostInput`** turns off the page's soft-keyboard helpers (`keyboard-follow.js`,
  `components/mobile-controls.js`) and stops the terminal taking keyboard focus by itself.
- **`inputTarget`** comes from focus tracking: `field` when an input, textarea or
  contenteditable of the page has focus, `terminal` when a terminal or reader view does.
- Encoding is checked against a table: each inventory key × normal and application cursor mode.

- **Amended 2026-11-15 to the bridge as built** (`README.md` § Host bridge): this is bridge
  version 2. Raise `hello.bridge` to `2` and add `key`, `text`, `paste` to `hello.commands`;
  change nothing version 1 defined. Each command takes one argument (an object for `key`, a
  string for `text` and `paste`) and returns a Bool synchronously. `hostInput` is one more
  profile field, dropped to its default when a profile leaves it out, as every field is.
  `inputTarget` is a ninth state field. The gate on the master's K.1 passes.

## Done when

- `node --test test/` passes with new tests for the key-name mapping and the `inputTarget` rule.
- `screenshots/harness/verify-host-input.js` passes: with a fake handler and `hostInput: true`,
  a program in tmux that prints the bytes it receives shows the expected bytes for arrows, Home,
  End, Page keys, F1–F12, Esc, Tab, Shift-Tab, Ctrl-C, Ctrl-Space, Alt-B and Ctrl-Right, in
  normal and application cursor mode; a ⌃⌥ chord sent as `key` runs the page's action; `text`
  and `paste` arrive intact including quotes and dashes; focusing the find field reports `field`.
- Break-the-feature: the driver fails with the `key` command stubbed out.
- Existing harness drivers and `go test ./...` green; `bindata/static` in sync.

## Next

3.1's landing only: the operator verifies the branch and lands it with
`/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-host-input --target local-main --remove`,
then marks this plan COMPLETE and mirrors the row in the master (K.2).

## Dependencies

- Layouts subplan 01 landed: `git -C /workspace/webtmux cat-file -e local-main:resources/js/host-bridge.js`.
- Master task K.1 done (this plan amended to the bridge as built):
  `command grep -q '^- \[x\] K.1' /workspace/webtmux-ios/plan-webtmux-ios-keyboard.md`.
- Overlaps `plan-webtmux-ios-layouts-03-page-panel.md` only in `host-bridge.js`; rebase on whichever lands first.
- Blocks keyboard subplans 02–04.

## Worktree

Repo `/workspace/webtmux`, branch `feat/host-input`, path `/workspace/webtmux-host-input`:
`git -C /workspace/webtmux worktree add /workspace/webtmux-host-input -b feat/host-input local-main`.
Stop if creation fails. Land with
`/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-host-input --target local-main --remove`.

## Phases

### Phase 0 — setup (sonnet; stop line: baseline recorded; ends T+30m) — COMPLETE

- [x] 0.1 (P0, work 10m, T+10m; actual T+10m) Gates, then create the worktree and branch; copy this plan in; stop if it fails.
  Both gates passed; worktree created from `local-main` at `ac6bb77`. The plan was already on
  the branch, so nothing was copied.
- [x] 0.2 (P0, work 20m, T+30m; actual T+25m) Baseline: `node --test test/`, `go test ./...`, `verify-host-bridge`,
  `verify-keyboard-follow`, `verify-touch-tap-focus`.
  node 922/922; go 456 passing (top-level `--- PASS` lines of `go test -v ./...` in docker
  `golang:1.23.12`), 0 failing; drivers host-bridge 150, panel-region 117 (added: the other
  bridge driver), keyboard-follow 7, touch-tap-focus 6, all passing.

### Phase 1 — commands (opus; stop line: the byte table passes; ends T+4h) — COMPLETE

- [x] 1.1 (P0, work 1h, T+1h 30m; actual T+30m) `key`: decide and record the delivery path; arrows, navigation
  and function keys with modifiers; key repeat flag. Unit tests for the name mapping.
  **Delivery path: a synthetic keyboard event dispatched on the focused view's xterm input**
  (`focusedView.terminal.textarea`), not a direct call into handlers. Why: (1) the page's
  chords are one `window` capture listener in `split-manager.js` keyed on `ev.code`, so a
  direct call would need a second copy of that table; (2) xterm's mode-dependent encoding
  (`evaluateKeyboardEvent`) is internal, not public API; (3) the per-view handlers
  (`terminal-unit.js` arrows, Ctrl-N/P/J/K, copy and paste; the reader's keys) run from xterm's
  keydown. The risk (xterm ignoring synthetic events) did not bite: xterm reads `keyCode`, which
  is defined on the event itself since engines ignore it in the init dictionary. Sequence:
  keydown, a keypress (with `charCode`) for a character typed without Ctrl/Alt/Meta, keyup, then
  a keyup per modifier (ends the ⌃⌥L walk). xterm focuses its input on every keyup; the input's
  `focus()` is stubbed while the events run, so a host key never moves focus. `repeat` is the
  event's `repeat`. Key names are DOM names; a character carries its US key's `code` and
  `keyCode`, and Shift agrees with it (`{key:'b',shift}` is `B`, `%` has Shift). Refused: unknown
  names, F13+, lone modifiers, control characters, astral characters (use `text`). Code:
  `resources/js/host-input.js` (`keyEventInit`, `deliverKey`, `createInputHost`); unit tests in
  `test/host-input.test.mjs`.
- [x] 1.2 (P0, work 45m, T+2h 15m; actual T+30m) `key` for Ctrl and Alt combinations and the page's own chords.
  Ctrl-letters, Ctrl-Space/@/[/\/]/_ and Alt-letters/punctuation come from xterm unchanged.
  Addition: where xterm encodes nothing although terminals send something, a live terminal gets
  the bytes through xterm's input (only when no listener took the key and nothing was typed):
  Ctrl-^ 0x1e, Ctrl-/ 0x1f, Ctrl-? 0x7f, Ctrl-2 0x00, and Alt+character as Esc+character (xterm
  drops Alt where the browser reports a Mac, which an iPad does). Real keys are unchanged.
- [x] 1.3 (P0, work 45m, T+3h; actual T+30m) `text` and `paste`.
  `text`: `focusedView.terminal.input(s, true)` → xterm `onData` → copy-mode arbiter, borrowed
  preview hold, `sendInput` and the write guard, as typing. False for a reader (takes no input)
  and read-only. `paste`: new `SplitManager.pasteFromHost` — `pasteText`'s rules (focused pane,
  out of copy mode first, refused read-only, `copyBuffers.pasted`) but typed through xterm's
  `paste()`, so bracketed paste wraps it when the program asked and line ends go as CR.
  Deviation: the page's own pastes (`pasteText`) still send raw text without the wrapping; only
  the host path wraps (changing the page's own path would change behaviour without
  `hostInput`). The paste box is not used: it exists to read a clipboard the page cannot reach,
  and the host sends the text.
- [x] 1.4 (P0, work 1h, T+4h; actual T+40m) `verify-host-input.js`: the byte table in both cursor modes, a
  chord, text and paste. Break-the-feature check.
  326 checks, all passing: 77 keys × normal and application cursor/keypad mode (bytes as the
  program in tmux receives them), and 66 of them × both modes compared with the same key pressed
  for real (identical in every case); ⌃⌥W, ⌃⌥[, ⌃⌥S and ⌃⌥, as `key` run the page's action and
  type nothing; text (quotes, em dash, é, emoji) and paste (CR line ends; wrapped only with
  bracketed paste on) arrive intact. Byte table result: arrows `ESC [ A`… normal, `ESC O A`…
  application; Home `ESC [1~`, End `ESC [4~`, Page `ESC [5~`/`[6~`, Insert/Delete `[2~`/`[3~`,
  F1–F4 `ESC O P`–`S`, F5–F12 `ESC [15~`…`[24~` in both modes (tmux re-encodes every key for the
  pane, so only the cursor keys change with DECCKM); modified keys in xterm form (`ESC [1;5C`,
  `ESC [17;2~`, `ESC [1;5H`, `ESC [5;5~`, `ESC [1;3S`). **Indistinguishable:** Shift-Enter and
  Ctrl-Enter are CR like Enter (xterm.js 5.5 has no extended key reporting; real keys the same);
  Ctrl-Tab is Tab; Shift-Page Up/Down send nothing. Alt-←/→ is Ctrl-←/→ on this Linux client
  (Esc b / Esc f on Apple clients, `arrow-keys.js`). Break-the-feature: `BREAK=1` serves
  `host-bridge.js` with `key` stubbed (answers false); 282 of 326 checks fail, exit 1 (on the
  final 337-check driver: 288 of 337 fail, exit 1).

### Phase 2 — host input mode (opus; stop line: driver green with `hostInput`; ends T+5h 15m) — COMPLETE

Deviation: built alongside phase 1 (the driver tests both from its first run), so 2.1 and 2.2
finished with 1.4.

- [x] 2.1 (P0, work 45m, T+4h 45m; actual T+40m) `hostInput`: soft-keyboard helpers off, no self-focus for the
  terminal; unchanged without the flag.
  A page-wide flag (`hostInput` in `host-input.js`, set by the bridge from every profile).
  Switches off: `keyboard-follow.js` (an `active()` option, false under the flag); the bottom
  bar (`mobile-controls.js` stays hidden although picked; the pick is kept); the terminals'
  self-focus — `bindTerminal` wraps each live and reader terminal's `focus()`, so the page's own
  focus calls (connect, reconnect, sidebar pick, find/rename close) do not focus xterm; they
  blur whatever field or panel had the keyboard instead, which returns `inputTarget` to
  `terminal`. Addition: xterm's input gets `inputmode="none"` under the flag, so a tap that
  focuses it (xterm focuses on a press) raises no web view keyboard over the app's. Without the
  flag every one of these is as before (driver: handler without `hostInput`, and no host).
- [x] 2.2 (P0, work 30m, T+5h 15m; actual T+40m) `inputTarget` state; driver checks for the find field, the
  sidebar filter and a rename field.
  Rule: `field` while the keyboard is in a text field (text-type input, textarea, contenteditable;
  not xterm's input) or inside the windows sidebar or its clipboard/marks (the sidebar filter is
  a type-ahead on the sidebar itself, not an input — the same set as
  `SplitManager._keyboardInPanel`); else `terminal` when the page has a focused view (terminal or
  reader); else `none`. Watched with `focusin`/`focusout`, coalesced per frame. Note: a
  desktop-wide page opens with the sidebar, which has the keyboard, so `hello` says `field` there
  until it closes.

### Phase 3 — land (sonnet; ends T+6h)

- [ ] 3.1 (P0, work 45m, T+6h) Baseline suites green; `bindata/static` in sync; README "Host
  bridge" section gains input; mark COMPLETE; land and remove the worktree.
  T+1h: everything but the landing is done; the operator verifies and lands. Suites on the
  branch: `node --test` 948/948 (was 922: 26 new in `test/host-input.test.mjs`, the version
  checks in `test/host-bridge.test.mjs` moved to 2); `go test ./...` 456 pass, 0 fail
  (`pkg/launch` `TestRunMovesOffATakenRemotePort` failed once on a port collision and passed
  on the rerun; not this branch's code); `make verify-assets` in sync. Harness, 62 of the 63 drivers
  (all but `verify-transfer-ui`, which needs its own `run-transfer.sh`), on the final build: all passing
  except the known `verify-copybuffers` (1) and `verify-sidebar-marks` (2, sometimes 3: its
  "⌃⌥R peeks the sidebar" check flips the same way on a pristine `local-main` build, 2 runs
  each). New `verify-host-input` 337/337 (326 desktop + 11 at phone size); host-bridge 150,
  panel-region 117, keyboard-follow 7, touch-tap-focus 6 — unchanged from the baseline.
  `verify-host-bridge.js` changed only where it asserted bridge 1 and the five-command list
  (now bridge 2, the five first) and the applied profile (gains `hostInput: false`). README
  § Host bridge: version 2 noted, `hostInput` row, `inputTarget` field, the hello example, and
  a new *Input* part. CLAUDE.md: no change. Remaining: Status → COMPLETE,
  `git-merge-worktree.sh … --target local-main --remove`, then the master's ledger row.

## Trade-offs and decisions

- Keys are named as the DOM names them, so the app and the page share one vocabulary and
  hardware keys map with no table.
- Page text fields keep the browser's own input; the bridge only reports that one has focus.

## Risks and open questions

- xterm may ignore synthetic keyboard events for some keys: 1.1 tests the path before building on it.
- Extended key reporting may be off in the page's xterm options: 1.4 records whether Shift-Enter
  is distinguishable and, if not, opens it as a question for the master. Result: not
  distinguishable (nor Ctrl-Enter, Ctrl-Tab); see the questions below.
- Questions opened for the master (2026-11-15, from 1.4 and 2.1–2.2):
  - Q-K1: Shift-Enter / Ctrl-Enter / Ctrl-Tab send what Enter / Tab send, for real keys too:
    xterm.js 5.5 has no extended key reporting (it needs a newer xterm.js and tmux
    `extended-keys`). Leave out, or plan the upgrade?
  - Q-K2: the app's `HostBridge.command(_:_:)` passes only a string argument; `key` takes an
    object, so subplan 02 needs an object-argument form. (`bridge: 2` itself is accepted: the
    app's hello check is `bridge >= 1`, and its state decoder ignores `inputTarget`.)
  - Q-K3: on the device, does a tap on the terminal (xterm focuses its input; `inputmode="none"`
    keeps the web view's keyboard down) take first responder from the app's native input view?
    Subplan 02 should test the hand-off on that tap.
  - Q-K4: the sidebar reports `field` while it has the keyboard (its type-ahead filter), and on
    a desktop-wide page it opens with it. Should the key row stand down for the sidebar as for a
    text field, or stay up (its arrows browse the sidebar only if delivered there)?
  - Q-K5: Ctrl-^, Ctrl-/, Ctrl-? and Ctrl-2 get terminal bytes only as host keys; the same real
    keys still send nothing in the page. Extend the fix to real keys (a change without
    `hostInput`)?

## Status log

- 2026-11-15: plan written; not started. To be amended at the master's K.1.
- 2026-11-15: amended to the bridge as built (version 2); still not started.
- 2026-11-15: phase 0 done (T+25m): gates passed, worktree up, baseline recorded.
- 2026-11-15: phases 1 and 2 done (T+40m): `key`, `text`, `paste`, `hostInput`, `inputTarget`;
  driver 326/326, break-the-feature 282 fail. ETA T+6h → T+2h (well under the estimates).
  Then: the init profile's `hostInput` now holds from the bridge's creation (the terminals open
  before the bridge attaches; the driver's first runs passed only because the desktop sidebar
  had taken the keyboard); the driver counts every focus of xterm's input and gained a phone run.
- 2026-11-15: 3.1 done except the landing (T+1h): suites green, README § Host bridge gains
  *Input*. ETA T+2h → T+1h 15m. The operator verifies and lands.
