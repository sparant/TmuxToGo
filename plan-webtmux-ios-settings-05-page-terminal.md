# plan-webtmux-ios-settings-05-page-terminal — the terminal's mouse, scroll, theme, font and renderer options become registry settings the host can take over

**Status:** READY FOR LANDING — 8 of 10 tasks (the operator's verification and the landing remain) — 2026-11-16
**Kind:** subplan of plan-webtmux-ios-settings.md
**ETA:** T+3h 45m (wait 2h: the operator's verification; work 15m: land); launch: 2026-11-16 (T0, after 07)
**Master:** `/workspace/webtmux-ios/plan-webtmux-ios-settings.md` (the master lives in the app repo)

## Problem

See the master's `## Problem`. Specific to this subplan: the terminal's options live in the
toolbar's "Mouse capture & text" menu (`components/toolbar.js:1992-2209`) and are stored in two
places: mouse and scroll modes in the shared store (`terminal-unit.js:2727`, `:2739`); theme,
font size, weight, letter spacing and family in local storage, per browser on purpose
(`font-size.js:8-15`, `term-theme.js:18-20`, `font-family.js:23`). The WebGL renderer
(`renderer.webgl`, read at `terminal-unit.js:460`) has no control.

## Solution

- `resources/js/settings/terminal.js`: `terminal.mouseMode` and `terminal.scrollMode` (choice,
  `shared`); `terminal.theme` (choice from `term-theme.js`'s list), `terminal.fontSize`
  (range, `font-size.js`'s limits), `terminal.fontWeight` (choice), `terminal.letterSpacing`
  (range), `terminal.fontFamily` (choice from the probed list, plus a "Custom" option) and
  `terminal.fontCustom` (text; applies only with "Custom"), all `device`; `terminal.webgl`
  (toggle, `shared`, help "Takes effect when the page reloads").
- The menu's controls call `settings.set`; the `split-manager.js` setters (`setFontSize`,
  `setFontFamily`, `setTermTheme`, `setFontWeight`, `setLetterSpacing`, `:2962-3001`) call
  `settings.notify()`.
- With `hostSettings` containing `terminal` the menu's setting rows are not drawn, and the
  "Mouse capture & text" tool is not drawn, since it holds nothing else
  (`/workspace/webtmux-ios/DESIGN-settings.md` § Terminal).

## Done when

- `node --test test/` passes with new `test/settings-terminal.test.mjs` (each entry, the
  probed font list as options, the custom text only with "Custom", range limits, the
  one-code-path check for each menu control).
- `verify-host-settings.js` terminal part passes at 1400×860 and 466×678:
  `setSetting('terminal.fontSize', 18)` changes xterm's cell size and is pushed;
  `terminal.theme` changes the colours; `terminal.mouseMode` changes who gets a drag (as
  `verify-mousemode.js` checks); a font change in a second tab of the same browser is not
  pushed to another browser (scope `device`); with `hostSettings: ['terminal']` the tool is
  absent; `terminal.webgl` is stored and used after a reload.
- `BREAK=terminal` (the font size buttons write local storage directly) makes the part fail.
- `go test ./...` and every existing driver as in the baseline (`verify-mousemode.js`,
  `verify-content-zoom.js`, `verify-chrome-themes.js` included); `make verify-assets` in sync.

## Next

3.1 — the operator verifies `feat/settings-groups` (shared with 03, 04, 06, 07; this subplan is
its fourth commit) and lands it.

## Dependencies

- Subplan 01 landed (hard gate, task 0.1):
  `git -C /workspace/webtmux cat-file -e local-main:resources/js/settings-registry.js`.
- No dependency on the keyboard plans (user decision, 2026-11-16).
- May run beside 03, 04, 06, 07; 07 also edits `toolbar.js` (the tools row) and 06 the status
  menu: keep this subplan's edits inside `_mouseMenu`. Whichever lands second rebases onto
  `local-main` and reruns its suites.

## Worktree

Repo `/workspace/webtmux`, branch `feat/settings-terminal`, path
`/workspace/webtmux-settings-terminal`:
`git -C /workspace/webtmux worktree add /workspace/webtmux-settings-terminal -b feat/settings-terminal local-main`.
Stop if creation fails. Land with
`/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-settings-terminal --target local-main --remove`.

**Deviation (the operator, 2026-11-16):** subplans 03–07 run one after the other in ONE
worktree and branch, to avoid five rebases of the same files: branch `feat/settings-groups`,
path `/workspace/webtmux-settings-groups`, created from `local-main` `25d4154`. One commit per
subplan (order 03, 04, 07, 05, 06); the operator lands the branch.

## Phases

### Phase 0 — setup (sonnet; stop line: baseline recorded; ends T+30m)

- [x] 0.1 (P0, work 10m, T+10m) Gate (above); create the worktree and branch; copy this plan in;
  stop if either fails. *actual: the shared worktree (§ Worktree), on top of 07's commit.*
- [x] 0.2 (P0, work 20m, T+30m) Baseline: `node --test test/`, `go test ./...`,
  `verify-host-settings.js` and the drivers named above; record counts.
  *actual T+5m: after 07: node 1038, `verify-host-settings` 133; the named drivers all exit 0
  at 01's landing (`25d4154`).*

### Phase 1 — the group (opus; stop line: the part and its break check pass; ends T+5h)

- [x] 1.1 (P0, work 1h 30m, T+2h) `settings/terminal.js` and its unit tests.
  *actual T+40m.* Nine entries as planned. `terminal.fontFamily`'s options are a function
  (03's registry feature): Default (`''`), System (`system`), the probe's installed
  monospaced faces, and `custom` ("Other: <face>") only while a face outside that list is in
  use; reading the entry starts the toolbar's probe (only a host reads it). The scroll modes
  are restated (terminal-unit.js loads xterm, not importable under node); a test compares the
  two lists. **Deviation:** `terminal.fontCustom` always applies, rather than only with
  Custom chosen: Custom can only be chosen by naming a face, so tying the two would make
  neither settable; writing it sets the face (empty: Default); choosing `custom` in the
  choice only keeps the face in use. `maxLength` 80, font-family.js's limit.
  `test/settings-terminal.test.mjs` (10 tests).
- [x] 1.2 (P0, work 1h 45m, T+3h 45m) The menu through the registry; the setters notify; not
  drawn when taken over.
  *actual T+1h.* Every row of the menu calls `settings.set` (the font rows: the choice, else
  `terminal.fontCustom` for a face outside the list); ⌃⌥= / ⌃⌥− (`stepFontSize`) too; "reset to
  14px" still calls `setFontSize(null)` (it forgets the pick, which no value can say), and
  `setFontSize`, `setFontFamily` and the look's `_applyLook` call `settings.notify()`. With
  `hostSettings` `terminal` the "Mouse capture & text" tool (button and menu) is not drawn.
- [x] 1.3 (P0, work 1h, T+4h 45m) The harness part and `BREAK=terminal`.
  *actual T+1h 40m.* Three parts (`terminal-desk` 1400×860, `terminal-closed` 466×678,
  `terminal-no-host`), 28 new checks: 161/161. Font size 18 makes xterm's cell 9 → 11 px wide;
  the light theme changes the background; mouse mode `buffer` is the focused view's mode and
  the shared value; another browser's size change is not pushed; one code path for Bigger text,
  the Light theme, click+drag buf, Light weight, More letter spacing and System terminal font;
  `terminal.fontCustom` 'Courier New' leads xterm's font; after `terminal.webgl` true and a
  reload the page fetches the WebGL addon. `BREAK=terminal` 157/161 (the size, theme and mouse
  one-path checks and the no-host registry check fail).
- [x] 1.4 (P1, work 15m, T+5h) README § Host bridge, *Settings*: the terminal group.
  *actual T+1h 45m.*

### Phase 2 — full runs (sonnet; ends T+6h 30m)

- [x] 2.1 (P0, wait 1h, T+6h) `node --test`, `go test ./...`, every harness driver.
  *actual T+2h 10m.* Deviation: the drivers this group touches (the full set runs once on the
  branch after 06): `verify-host-settings` (and `BREAK=terminal`), `verify-mousemode`,
  `verify-content-zoom`, `verify-chrome-themes`, `verify-term-look`, `verify-toolbar-fold`,
  `verify-touch-scroll`, `verify-host-bridge`, `verify-host-input`, `verify-panel-region`,
  `verify-phone-width`.
- [x] 2.2 (P0, work 30m, T+6h 30m) Compare with the baseline; `make verify-assets`; record counts
  under this task; leave the branch ready.
  *actual T+2h 15m.* `node --test` 1048 (1038 + 10); `verify-host-settings` 161/161;
  `verify-mousemode` 40, `verify-content-zoom` 19, `verify-chrome-themes` and
  `verify-term-look` all pass, `verify-toolbar-fold` 28, `verify-touch-scroll` 8, `verify-host-bridge` 171,
  `verify-host-input` 354, `verify-panel-region` 117, `verify-phone-width` 49.
  `make verify-assets` in sync.

### Phase 3 — land (sonnet; ends T+8h 45m)

- [ ] 3.1 (P0, wait 2h, T+8h 30m) The operator verifies the branch.
- [ ] 3.2 (P0, work 15m, T+8h 45m) Mark COMPLETE; land and remove the worktree; tell the master.

## Trade-offs and decisions

- Font and theme stay per browser (`device`): the reason in `font-size.js:8-11` holds for the
  phone too.
- A custom font is a separate `text` entry rather than a choice that accepts free text: the
  five kinds stay simple.
- WebGL gets its first control here (master Q3 default: keep it).

## Risks and open questions

- The probed font list depends on the browser: in the app it is WebKit's list, which may differ
  from a desktop's; the options are read on each snapshot.

## Status log

- 2026-11-16: plan written; not started.
- 2026-11-16: 0.1–2.2 done on the shared branch `feat/settings-groups` (ETA was T+8h 45m, now
  T+3h 45m); waits for the operator.
