# plan-webtmux-ios-settings-01-page-registry — one settings registry the page and the host both change options through, the bridge messages for it, and Exposé's options as its first group

**Status:** COMPLETE — 13 of 13 tasks — 2026-11-16
**Kind:** subplan of plan-webtmux-ios-settings.md
**ETA:** T+3h (wait 2h: the operator's verification; work 15m: land); launch: 2026-11-16 11:50 (T0)
**Master:** `/workspace/webtmux-ios/plan-webtmux-ios-settings.md` (the master lives in the app repo)

## Problem

See the master's `## Problem`. Specific to this subplan: each component writes its options
straight into a store (Exposé: `components/expose-overlay.js:553`, `:932`, `:942`, `:951`), so
there is no single place a host could read or change them; the bridge has no message for
options (`resources/js/host-bridge.js:41`); and Exposé's header in the panel region spends most
of the half screen on four rows of option buttons (`:414-476`). Exposé's type-to-filter has no
text field (`_handleKey`, `:1000-1030`) and Exposé is not a key-taking panel
(`host-input.js:329`), so under `hostInput` typed text most likely reaches the terminal instead.

## Solution

Delivers the registry, the bridge additions and the Exposé group, as designed in
`/workspace/webtmux-ios/DESIGN-settings.md` (§ The registry, § The bridge, § Exposé):

- `resources/js/settings-registry.js`: entries, validation, change detection, the `settings`
  singleton; `resources/js/settings/expose.js`: Show, Search, Grid, Sort.
- Exposé's header buttons call `settings.set(id, value)`; nothing in Exposé writes the store.
- Bridge: feature `settings`, `getSettings()`, commands `setSetting` and `runAction`, the
  `settings` push, `current`, and the profile field `hostSettings`.
- With `hostSettings` containing `expose`, Exposé's header is one short row: title, count,
  filter and Show as one compact menu on the same line (`inView`; the user's decision on Q1,
  2026-11-16: Show stays in the view only if it costs no real space); Search, Grid and Sort
  are not drawn; no key-hint line on touch. The header is at most 36 px high (25 px measured).
- Exposé's filter is typeable under host input: a real text field while hosted.

Enables subplan 02 (the app's dialogue) and the group subplans 03–07.

## Design

- The registry core is pure (no DOM, no store import): `createSettings({ schedule })` takes
  group definitions `{ id, label, entries: (deps) => [...] }` and deps (`stateStore`, the
  manager once attached). The page's singleton is built in `settings-registry.js` from the
  group list; tests build their own with fake deps.
- Each entry definition has `read(deps)`, `write(deps, value)` (returns `true`/`false`),
  optional `applies(deps)` → `{ applies, reason }`, and the descriptive fields of the design
  note. `set(id, value)` validates against `kind` and `options`/`min`/`max`/`maxLength` before
  calling `write`.
- `snapshot()` gives `{ rev, current, groups, entries }` with values read fresh. A change is
  any difference from the last snapshot sent; `rev` goes up by one per change.
- `current`: `expose` while `manager.expose.open`; `sidebar` while the sidebar is open;
  `preview` while the panel region's panel is the preview; else `terminal`.
- The bridge posts `settings` with its existing one-per-frame scheduler and the state's
  equality rule, from `subscribe` on the registry; the registry is notified by
  `stateStore.subscribe`, `settings.notify()` and the toolbar's re-render hook.
- `hostSettings` is normalised against the registry's group ids, kept in the profile echo, and
  applied by setting `hostSettings` on the components that draw options (Exposé here; the group
  subplans add the others), as `hostProfile` is set today (`host-bridge.js:182-184`).
- Exposé's filter field: while `hostSettings` has `expose` and the device is touch, the filter
  display becomes an `<input>` bound to the same search words, and Exposé is added to the
  key-taking panels, so `inputTarget` is `field` while it has focus. Without a host it is as now.

## Done when

- `node --test test/` passes with new `test/settings-registry.test.mjs` (kinds, validation,
  bad ids and values, `applies`, change detection, `rev`, `current`) and
  `test/settings-expose.test.mjs` (each Exposé entry reads and writes `expose.*`), and new
  cases in `test/host-bridge.test.mjs` (feature, commands, push timing, no push before `hello`,
  `hostSettings` normalisation and echo).
- A test proves one code path: pressing each Exposé header button and calling
  `setSetting` with the same value produce the same store write and the same push.
- `screenshots/harness/verify-host-settings.js` passes at 720×1100 touch (book pose, Exposé
  in a bottom panel region) and 466×678 touch (closed Duo, Exposé full):
  `hello.features` has `settings`; a `settings` message follows `hello`; `getSettings()` equals
  it; `setSetting('expose.grid', 2)` changes the tile rows and is pushed; a press on the page's
  own Sort button is pushed; a change written by a second browser context on the same tmux
  server is pushed; bad ids and values answer `false`; with `hostSettings: ['expose']` the
  header is one row and Search, Grid and Sort are absent; text sent with `command('text', …)`
  after a tap on the filter field filters the tiles; with the handler absent every control is
  drawn as before.
- Break-the-feature: `BREAK=onepath` (Exposé's buttons write the store directly) and
  `BREAK=push` (no `settings` messages) each make the driver fail.
- `go test ./...` and every existing harness driver as in the baseline; `make verify-assets`
  in sync; README § Host bridge documents the additions.

## Next

Nothing — complete.

## Dependencies

- None to start: the bridge (version 2) and the panel region are on `local-main`.
- Blocks subplans 02 and 03–07. No dependency on the keyboard plans (user decision, 2026-11-16).
- Must not change any version-1 or version-2 behaviour of the bridge (`verify-host-bridge.js`,
  `verify-host-input.js`, `verify-panel-region.js` unchanged).

## Worktree

Repo `/workspace/webtmux`, branch `feat/settings-registry`, path
`/workspace/webtmux-settings-registry`:
`git -C /workspace/webtmux worktree add /workspace/webtmux-settings-registry -b feat/settings-registry local-main`.
Stop if creation fails. Land with
`/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-settings-registry --target local-main --remove`.

## Phases

### Phase 0 — setup and checks (opus; stop line: baseline recorded and the filter question answered; ends T+45m)

- [x] 0.1 (P0, work 10m, T+10m) Create the worktree and branch; copy this plan in if the branch
  lacks it; stop if creation fails. *actual T+1m: created from `local-main` `ee93f82`, which has
  the plan.*
- [x] 0.2 (P0, work 35m, T+45m) Baseline: `node --test test/`, `go test ./...`, all harness
  drivers; record counts here. Check in the harness whether text sent with `command('text', …)`
  under `hostInput` after a tap on Exposé in the panel region reaches Exposé's filter; record
  the answer.
  *actual T+15m.* Baseline on `ee93f82`: `node --test` 975/975 (973 on `4c5d2f0`; the two
  commits since add 2); `go test ./...` ok; drivers (all 85 under `run.sh`): `verify-host-bridge`
  171/171, `verify-host-input` 354/354, `verify-panel-region` 117/117, `verify-phone-width`
  49/49; failing before any change: `verify-copybuffers` 33/34, `verify-sidebar-marks` 16/18,
  `verify-transfer-ui` 10 passed 5 failed (it needs `run-transfer.sh`, not `run.sh`); every
  other driver exit 0.
  **Answer (probe at 720×1100 touch, `hostInput`, Exposé in the bottom panel region, after a
  tap on its header):** `inputTarget` stays `terminal` (nothing is focused: Exposé has no
  field and is not a key panel), so an app keeps the keyboard. `command('text', 'zqx')`
  answered `true` and the bytes went to the program in the terminal; the filter stayed empty.
  `command('key', { key: 'a' })` did filter (Exposé's capture listener on `window` catches the
  synthetic keydown once tapped), and so did real key events. So the filter is not usable with
  the system keyboard or dictation under `hostInput`, only key by key from a key row.

### Phase 1 — the registry and the Exposé group (opus; stop line: Exposé changes options only through the registry; ends T+3h 45m)

- [x] 1.1 (P0, work 1h 30m, T+2h 15m) `settings-registry.js`: entry shape, validation for the
  five kinds, `get`, `set`, `snapshot`, `subscribe`, `notify`, `rev`, `current`, the singleton;
  `test/settings-registry.test.mjs`.
  *actual T+25m.* Deviation: `set(id, value, { strict })`: the bridge passes `strict`, which
  also refuses a `shared`/`tmux` write on a read-only server (design § The bridge); the page's
  own buttons keep changing this browser's copy there, as they always did, so a plain browser
  behaves as before. `createSettings` takes `{ groups, deps }` (no `schedule`: the bridge's
  scheduler coalesces per frame). The registry's own listeners run synchronously.
- [x] 1.2 (P0, work 45m, T+3h) `settings/expose.js`: `expose.statusFilter` (`inView`),
  `expose.searchBuffers`, `expose.grid`, `expose.sort`, all `shared`;
  `test/settings-expose.test.mjs`.
  *actual T+30m.* A write of the value already stored writes nothing and answers `true`.
- [x] 1.3 (P0, work 45m, T+3h 45m) Exposé's `_setSort`, `_setStatusFilter`,
  `_setSearchBuffers` and `setDensity` call `settings.set`; the rebuild happens in the store
  subscription Exposé already has (`:382`); the one-code-path test.
  *actual T+35m.* Exposé's readers go through `settings.get` too. One-path tests: node (the page
  route and `setSetting` give equal writes and pushes; a source check that Exposé has no direct
  `patchSection('expose'`), and the driver presses each real button.

### Phase 2 — the bridge and the hosted Exposé (opus; stop line: a fake host can read and change Exposé's options; ends T+7h)

- [x] 2.1 (P0, work 1h 30m, T+5h 15m) Bridge: `settings` feature, `getSettings()` on the global,
  `setSetting` and `runAction` commands, the push after `hello` and on change, `hostSettings`
  in the profile; unit tests in `test/host-bridge.test.mjs`.
  *actual T+40m.* `createHostBridge({ settings })`; without it nothing changes (hello, profile,
  commands as before, so the existing unit tests stand unchanged). With it `hostSettings` is
  always in the applied profile (`[]` by default) and `setSetting`/`runAction` end
  `hello.commands`. Deviation: two existing driver checks compared the whole hello exactly and
  were adjusted to the additive contract, same check count: `verify-host-input.js` (the
  commands start with the version-2 list) and `verify-host-bridge.js` (`want` gains
  `hostSettings: []`). `current` changes on Exposé opening outside a region are heard through
  its `webtmux-expose-open` event.
- [x] 2.2 (P0, work 1h 15m, T+6h 30m) Exposé under `hostSettings: ['expose']`: one header row,
  no key hints on touch; the filter as a text field on touch, Exposé a key-taking panel
  (`host-input.js` `KEY_PANELS`) while hosted; `test/host-input.test.mjs` case for it.
  *actual T+55m.* Show is a compact `<select>` chip on the filter's line (the user's Q1
  decision). Deviation: Exposé is **not** added to `KEY_PANELS`: the filter is a real
  `<input type="search">`, which the existing text-field rule already reports as `field`;
  making all of Exposé a key panel would also report `field` for its Show menu, so the app
  would raise the system keyboard for a picker. The host-input test pins both. One template
  for both headers, so the imperatively built grid survives a `hostSettings` change (the first
  driver run caught it emptying); in the region the rows take back the height the option rows
  gave up (`--wt-ex-chrome`). Deviation from `## Done when`: text sent with `command('text', …)`
  still goes to the terminal, as version 2 defines `text`; the driver types with real key
  events (the system keyboard the app hands over on `field`) and with `command('key')`.
- [x] 2.3 (P1, work 30m, T+7h) README § Host bridge: *Settings* (feature, method, commands,
  message, profile field, the entry fields and kinds).
  *actual T+1h.* One new subsection and one profile-table row; the hello example is unchanged.

### Phase 3 — harness (sonnet; stop line: driver and break checks pass, baseline unchanged; ends T+10h)

- [x] 3.1 (P0, work 1h 30m, T+8h 30m) `verify-host-settings.js` as in `## Done when`, with
  `BREAK=onepath` and `BREAK=push`; a part list at the top so 03–07 append their group's part.
  *actual T+1h 15m.* 40/40. `BREAK=onepath` 34/40 (each button's one-path check, the Show
  menu, the no-host Grid check fail); `BREAK=push` 28/40. Rebuilds per `setSetting` in the
  region: 1. Header: 25 px hosted in both poses (limit 36), 152 px (closed) and 95 px (book)
  as drawn today. Also `Makefile` `check-js` now parses `resources/js/settings/*.js`.
- [x] 3.2 (P0, wait 1h, T+9h 30m) Full runs: `node --test`, `go test ./...`, every harness driver.
- [x] 3.3 (P0, work 30m, T+10h) Compare with the 0.2 baseline; `make verify-assets`; record
  counts under this task; leave the branch ready.
  *actual T+1h 50m.* After (full run, then the bridge drivers again after one fix): `node --test`
  1006/1006 (975 + 31 new); `go test ./...` ok; `verify-host-settings` 40/40;
  `verify-host-bridge` 171/171, `verify-host-input` 354/354, `verify-panel-region` 117/117,
  `verify-phone-width` 49/49; `verify-copybuffers` 33/34, `verify-sidebar-marks` 16/18,
  `verify-transfer-ui` 10/15 as in the baseline (same failing checks); every other driver
  exit 0 as in the baseline. The full run first had `verify-host-bridge` 169/171: its "no
  state message repeats" check read `state` off every message, and two `settings`/`profile`
  messages in a row both read as undefined; it now looks at hello and state messages only
  (same check count). `make verify-assets` in sync.

### Phase 4 — land (sonnet; ends T+12h 15m)

- [x] 4.1 (P0, wait 2h, T+12h) The operator verifies the branch.
- [x] 4.2 (P0, work 15m, T+12h 15m) Mark COMPLETE; land and remove the worktree; tell the master.

## Trade-offs and decisions

- Group definitions in their own files: the group subplans can run side by side.
- `current` is computed by the page: only the page knows what is in front of the terminal
  outside the panel region (Exposé over the whole closed screen has no `state.panel`).
- Show stays in Exposé's view as one compact menu beside the filter, and is in the registry
  too (the user's decision on Q1, 2026-11-16; it replaced the default).
- `runAction` is defined here, with no Exposé action yet, so 03–07 add only entries.

## Risks and open questions

- Exposé rebuilds on every store change while open (`:382-389`), so a push storm could rebuild
  often: the registry's push is per frame, but the rebuild is not; 3.1 measures rebuilds per
  `setSetting` and limits them to one if needed.
- A text field in Exposé could take the system keyboard on open: it takes focus only on a tap.

## Status log

- 2026-11-16: plan written; not started.
- 2026-11-16: 0.1–3.1 done on `feat/settings-registry` (ETA was T+12h 15m, now T+3h 15m: the
  work went faster than estimated; the operator's verification remains). The user decided Q1
  mid-run: Show compact on the filter's line; built and checked (header ≤ 36 px).
- 2026-11-16: 3.2–3.3 done; full runs as the baseline plus the new driver; ready for the
  operator (ETA T+3h).
- 2026-11-16: verified independently (node 1006, go ok, host-settings 40, bridge 171, host-input
  354, panel-region 117, phone-width 49) and landed.
