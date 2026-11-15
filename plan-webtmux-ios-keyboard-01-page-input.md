# plan-webtmux-ios-keyboard-01-page-input — the page takes logical keys, text and paste from a host and says where typing should go

**Status:** NOT STARTED — 0 of 9 tasks — 2026-11-15
**Kind:** subplan of `/workspace/webtmux-ios/plan-webtmux-ios-keyboard.md`
**ETA:** T+6h (work 6h, wait 0; range T+6h–T+9h); launch: not launched, starts after the master's K.1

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

0.1 — after the master's K.1 gate. Execution has not been requested.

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

### Phase 0 — setup (sonnet; stop line: baseline recorded; ends T+30m)

- [ ] 0.1 (P0, work 10m, T+10m) Gates, then create the worktree and branch; copy this plan in; stop if it fails.
- [ ] 0.2 (P0, work 20m, T+30m) Baseline: `node --test test/`, `go test ./...`, `verify-host-bridge`,
  `verify-keyboard-follow`, `verify-touch-tap-focus`.

### Phase 1 — commands (opus; stop line: the byte table passes; ends T+4h)

- [ ] 1.1 (P0, work 1h, T+1h 30m) `key`: decide and record the delivery path; arrows, navigation
  and function keys with modifiers; key repeat flag. Unit tests for the name mapping.
- [ ] 1.2 (P0, work 45m, T+2h 15m) `key` for Ctrl and Alt combinations and the page's own chords.
- [ ] 1.3 (P0, work 45m, T+3h) `text` and `paste`.
- [ ] 1.4 (P0, work 1h, T+4h) `verify-host-input.js`: the byte table in both cursor modes, a
  chord, text and paste. Break-the-feature check.

### Phase 2 — host input mode (opus; stop line: driver green with `hostInput`; ends T+5h 15m)

- [ ] 2.1 (P0, work 45m, T+4h 45m) `hostInput`: soft-keyboard helpers off, no self-focus for the
  terminal; unchanged without the flag.
- [ ] 2.2 (P0, work 30m, T+5h 15m) `inputTarget` state; driver checks for the find field, the
  sidebar filter and a rename field.

### Phase 3 — land (sonnet; ends T+6h)

- [ ] 3.1 (P0, work 45m, T+6h) Baseline suites green; `bindata/static` in sync; README "Host
  bridge" section gains input; mark COMPLETE; land and remove the worktree.

## Trade-offs and decisions

- Keys are named as the DOM names them, so the app and the page share one vocabulary and
  hardware keys map with no table.
- Page text fields keep the browser's own input; the bridge only reports that one has focus.

## Risks and open questions

- xterm may ignore synthetic keyboard events for some keys: 1.1 tests the path before building on it.
- Extended key reporting may be off in the page's xterm options: 1.4 records whether Shift-Enter
  is distinguishable and, if not, opens it as a question for the master.

## Status log

- 2026-11-15: plan written; not started. To be amended at the master's K.1.
- 2026-11-15: amended to the bridge as built (version 2); still not started.
