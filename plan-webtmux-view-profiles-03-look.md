# plan-2026-11-18-webtmux-view-profiles-03-look — theme, font and bottom-bar choices live in the view profile

**Status:** COMPLETE — 10 of 10 tasks — 2026-11-18
**Kind:** subplan of plan-webtmux-view-profiles.md
**ETA:** T+4h 30m (work 4h 30m); launch: 2026-11-18

## Problem

See the master's `## Problem`. Specific to this subplan: six look settings are read from and
written to the browser's `localStorage` through an injectable `storage` argument whose default
is `globalThis.localStorage`: font size (`font-size.js`), theme, weight and letter spacing
(`term-theme.js`), font family (`font-family.js`), bottom bar (`bottom-bar.js`). They are not in
any profile, are lost when the app is reinstalled, and a change on one device never reaches
another device of the same profile.

## Solution

Delivers the `look` section of the profile blob, as `plan-artifacts/view-profiles/design.md` § 2
and § 6 (third bullet) describe:

- `resources/js/look-storage.js`: an object with `getItem`, `setItem`, `removeItem` backed by
  `stateStore` section `look`, used as the default `storage` of the six modules' load and save
  functions.
- A one-time copy of this browser's existing values into the profile.
- When another device of the same profile changes a look value, this page applies it without a
  reload.

## Design

Read `plan-artifacts/view-profiles/design.md` first. Additional rules:

- `lookStorage` handles exactly these keys: `FONT_SIZE_KEY`, `THEME_KEY`, `FONT_WEIGHT_KEY`,
  `LETTER_SPACING_KEY`, `FONT_FAMILY_KEY`, `BOTTOM_BAR_KEY` (import the constants). Values are
  stored under the same key names inside `look`, as the same strings `localStorage` held.
  `getItem` returns `null` for an absent or `null` field; `removeItem` writes `null`.
- Until `look.migrated === 1`, `getItem` answers from the real `localStorage` (so the first
  paint after the upgrade keeps this browser's look). `setItem` and `removeItem` always write
  the profile. Any other key goes straight to the real `localStorage`.
- Migration, on `stateStore.onFirstLoad`: if `look.migrated !== 1`, copy each of the six keys
  that is present in `localStorage` and absent in `look`, and set `migrated: 1`, in one
  `patchSection`. The `localStorage` values are left in place.
- The six modules stay free of other imports except `look-storage.js`; their tests already pass
  a `storage` and do not change. Every call site that passes no `storage` then uses the profile
  (list them with
  `grep -rnE "load(FontSize|Theme|Weight|Spacing|FontFamily|BottomBar)|save(FontSize|Theme|Weight|Spacing|FontFamily|BottomBar)|setBottomBar|lookOptions" resources/js`).
  Call sites that name `globalThis.localStorage` themselves (`settings/sidebar.js:84-88`,
  `settings/terminal.js:65`) switch to `lookStorage`.
- Applying a remote change: in `split-manager.js`, split each setter (`setTermTheme`,
  `setFontWeight`, `setLetterSpacing`, the font size setter near `:3904`, the font family setter
  near `:3917`) into "save" and "apply". A `stateStore.subscribe` listener keeps the last applied
  `look` (compared as JSON) and, when a change arrives from another client, calls the apply
  halves only. For the bottom bar dispatch `BOTTOM_BAR_EVENT` on `window`, as `setBottomBar` does.
- The theme the host is told: `host-bridge.js:1056` listens for the `storage` event to notice a
  theme change. Add the same check to the look listener so a hosted page posts `theme` after a
  remote change. Keep the `storage` listener (it still fires before migration).
- `settings/terminal.js` and `settings/sidebar.js` entries keep their ids and their scope
  `device`; the registry is told of a remote change through its existing `stateStore.subscribe`.

## Done when

- `node --test test/` passes with new `test/look-storage.test.mjs`: the six keys round-trip;
  other keys pass through; reads before and after migration; migration copies only what is
  absent; a second run of the migration changes nothing; storage that throws.
- `make sync-assets && make verify-assets` is clean; `go test ./...` unchanged and green.
- `verify-view-profiles.js` part "look" passes: A and B (plain) and C (hosted). A context that
  had theme and font size in `localStorage` before its first load keeps them and they appear in
  `@wt_state_desktop-default` under `look`; a theme and a font size set in A apply in B within
  3 s without a reload (read the terminal's computed font size and the theme's background) and
  do not change C; a bottom-bar pick in A shows the bar in B. `BREAK=look` (the default storage
  is `localStorage` again) makes the part fail.
- `verify-host-theme.js`, `verify-host-settings.js` and the drivers named by
  `grep -lE "font-size|fontSize|theme|bottom-bar|bottomBar" screenshots/harness/verify-*.js`
  pass as in a baseline taken in 0.2.

## Next

Nothing — complete.

## Dependencies

- Subplan 01 is on `local-main`: `git -C /workspace/webtmux show local-main:plan-webtmux-view-profiles-01-profile-state.md | grep -q '^\*\*Status:\*\* COMPLETE'`.
- Independent of subplans 02 and 04 (shared file `split-manager.js`; additive, rebase if second).

## Worktree

`/workspace/webtmux-vp-look`, branch `feat/vp-look` from `local-main`:
`git -C /workspace/webtmux worktree add /workspace/webtmux-vp-look -b feat/vp-look local-main`.
Stop if creation fails.

## Phases

### Phase 0 — Setup (sonnet; stop line: gate passed, worktree and baseline exist; ends T+45m)

- [x] 0.1 (P0, work 15m, T+15m; actual T+10m) Run the dependency gate; create the worktree and branch; record the `node --test test/` count. Stop if the gate or the worktree fails.
- [x] 0.2 (P0, work 30m, T+45m; actual T+55m) Build `webtmux-test`; run, detached, the drivers named in the last `## Done when` item; write `plan-artifacts/view-profiles/baseline-03.txt` and commit it.

### Phase 1 — Storage (sonnet; stop line: node tests green; ends T+2h)

- [x] 1.1 (P0, work 40m, T+1h 25m; actual T+1h 25m) `look-storage.js` and `test/look-storage.test.mjs` (the store is injectable for the tests; the page's `lookStorage` uses `stateStore`).
- [x] 1.2 (P0, work 35m, T+2h; actual T+2h) The six modules' default `storage` becomes `lookStorage`; the two settings files use it; the migration is wired to `stateStore.onFirstLoad`. Run the whole node suite.

### Phase 2 — Apply remote changes (opus; stop line: two browsers follow each other by hand; ends T+3h 15m)

- [x] 2.1 (P0, work 45m, T+2h 45m; actual T+2h 35m) Split the five setters in `split-manager.js` into save and apply; the look listener; the bottom-bar event.
- [x] 2.2 (P0, work 30m, T+3h 15m; actual T+2h 50m) Hosted theme: the bridge posts `theme` after a remote look change; a case in `test/host-bridge.test.mjs`. The toolbar's displayed values (`components/toolbar.js:1993-2000`) refresh after a remote change.

### Phase 3 — Verify (sonnet; stop line: driver part passes and breaks on demand; ends T+4h 15m)

- [x] 3.1 (P0, work 40m, T+3h 55m; actual T+4h 10m) Part "look" and `BREAK=look` in `verify-view-profiles.js`; `make sync-assets && make verify-assets`; build and run.
- [x] 3.2 (P0, work 20m, T+4h 15m; actual T+5h 20m) Re-run the 0.2 list, detached; fix what regressed. README "View profiles": the look settings are part of a profile; two screens that need different sizes use two names.

### Phase 4 — Land (sonnet, then the operator; ends T+4h 30m)

- [x] 4.1 (P0, work 10m, T+4h 25m; actual T+3h) All of `## Done when` checked; rebase on `local-main` (test the exit status, no pipe); re-run node tests.
- [x] 4.2 (P0, work 5m, T+4h 30m; actual T+3h 5m) Mark the plan COMPLETE and commit. The operator re-verifies and lands with `/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-vp-look --target local-main --remove`.

## Trade-offs and decisions

- A storage-shaped adapter, not new getters in every caller: the six modules and their about
  sixty call sites keep their signatures, and their unit tests stay as they are.
- Font size is in the profile too (user leaning, 2026-11-18). The comment at the top of
  `font-size.js` and of `bottom-bar.js` says "this browser only": rewrite both to say the value
  belongs to the view profile and why (the profile is per platform; name a second profile for a
  second screen).
- The first device to migrate a profile sets its look; a second device's differing local values
  are not copied over it. The second device can re-pick, or use its own name.

## Risks and open questions

- A remote font-size change resizes this page's tmux windows. That is the meaning of sharing a
  profile; the driver checks it happens once and settles (no resize loop between A and B: after
  the change both report the same size for 3 s).

## Status log

- 2026-11-18: written. Not started.
- 2026-11-18: 0.1 gate passed, worktree /workspace/webtmux-vp-look made from local-main a512786, node 1473/1473. 0.2 baseline in plan-artifacts/view-profiles/baseline-03.txt: all 14 drivers pass except verify-expose-compact.js, which fails 2 Expose tile-geometry checks before any look edit (pre-existing; compare against that, not green).
- 2026-11-18: 1.1 look-storage.js (createLookStorage, migrateLook, lookStorage; migration registered on stateStore.onFirstLoad inside the module) and test/look-storage.test.mjs (9 tests). Deviation: before migration a key the profile already holds (set since, or removed since) is answered from the profile, not localStorage, so a write is read back at once; otherwise a pick made before the first load would read stale. Key constants are read lazily (lookKeys()) because the four modules import look-storage.js and it imports their keys (import cycle; a top-level read is a TDZ error when a module loads first).
- 2026-11-18: 1.2 the default `storage` of font-size.js, term-theme.js (incl. lookOptions), font-family.js, bottom-bar.js is lookStorage; settings/sidebar.js and settings/terminal.js use it in place of globalThis.localStorage; header comments of font-size, bottom-bar, term-theme rewritten (view profile, name a second profile for a second screen); help text "(this browser only)" / "this browser only" on the bottom-bar and font-size entries now says profile. node 1482/1482 (1473 + 9), no existing test edited. host-bridge.js:1046 (`loadTheme(win.localStorage)` fallback) deliberately left for 2.2.
- 2026-11-18: driver check after 1.2 (committed 986bd5e): verify-first-paint, verify-chrome-themes PASS (verify-host-input: see report). Regressions that are the intended meaning change, all reading `localStorage` directly in the driver, to be rewritten in 3.1/3.2 (read the `look` section of `@wt_state_<key>` or `stateStore` instead): verify-host-theme.js ("another tab of this browser picks Parchment" writes localStorage + a storage event; "no host ... stored" reads localStorage), verify-host-settings.js (`ls: null` for the bottom bar, `v1.ls.size === '18'` for the size), verify-term-look.js ("light is kept in this browser").
- 2026-11-18: 2.1 split-manager.js: setFontSize/setFontFamily split into save + `_applyFontSize(v)`/`_applyFontFamily(c)` (the setter passes the value it saved, so a refused write still changes this page, as before); `_applyLook` was already the apply half of theme/weight/spacing. `_followLook()` (called after `_restoreSplitState`) subscribes to stateStore: a local change only moves the baseline, a remote one queues `_applyRemoteLook` out of the subscriber, which applies only the halves whose key moved and, for the bottom bar, dispatches BOTTOM_BAR_EVENT ({on: loadBottomBar()}) without saving. Deviation: the comparison is not raw `state.look` as JSON but the six values as lookStorage answers them (new `lookSnapshot`/`lookChangedKeys` in look-storage.js, node-tested), so the migration copying this browser's own values, or `migrated` itself, applies nothing. The first load is a remote emit: a device whose localStorage look differs from an already-migrated profile switches to the profile's look then.
- 2026-11-18: 2.2 host-bridge.js: the theme fallback reads `loadTheme(createLookStorage({ local: () => win.localStorage }))` (the profile, or this window's localStorage before migration) instead of `win.localStorage`; a remote look reaches the host through `_applyLook` → `webtmux-look` → `themeChanged` (no new listener needed); the `storage` listener is kept. New last test in test/host-bridge.test.mjs (fails with the old fallback). Toolbar: the apply halves already assign the toolbar's reactive `fontSize`/`fontSizeChosen`/`fontFamily`/`termTheme`/`fontWeight`/`letterSpacing`, so components/toolbar.js is not edited (it is shared with subplan 04). node 1484/1484 (1482 + 2), no existing test edited.
- 2026-11-18: 3.1 verify-view-profiles.js part "look" (A's context has theme light and size 16 in localStorage before load; B plain; C hosted) and BREAK=look (look-storage.js served with `lookStorage = globalThis.localStorage`). The first runs found two real faults, both fixed in look-storage.js (node-tested): (1) a page with no look of its own wrote `{migrated: 1}` and so claimed the profile before A copied its look (B won the race, both pages fell back to the defaults) — a migration with nothing to copy now writes nothing; (2) A's migration was then lost to B's concurrent write of another section (equal-rev collision, state-store.js rule 3: the server's copy wins) — `keepLookMigrated` re-runs the migration, out of the subscriber, whenever a remote blob arrives without the marker, and `mergeLook` is registered as the `look` section's three-way merge (rule 5). Both edits change two assertions of this subplan's own test/look-storage.test.mjs (empty migration: no marker, returns false). state-store.js is not edited. Driver 24/24.
- 2026-11-18: 3.2 drivers whose meaning changed (they read or seeded the look in localStorage), rewritten to read the profile's `look` section (`stateStore.section('look')`): verify-host-theme.js (the "another tab" case is now a second hosted page of iphone-default; BREAK=storage replaced by BREAK=follow, which serves split-manager.js without `_followLook`, since a second tab's pick now arrives through the profile), verify-host-settings.js (bottom-bar and terminal-look reads; its BREAK=sidebar bypass writes the profile's look), verify-term-look.js (two reads), verify-chrome-themes.js (each context picks its theme with `setTermTheme` after load: all its contexts are desktop-default, so the first context's migrated theme won over the later contexts' localStorage). Re-run of the 0.2 list: all PASS except verify-expose-compact.js (the same 2 tile-geometry checks as the baseline) and verify-chrome-themes.js (fixed after the run; re-run below). README "View profiles": the look is part of a profile; two screens that need different sizes use two names. Coordinator request: "this browser only" wording about the look is now about the view profile in components/toolbar.js (text-size hint, two property comments, the theme-rows comment), shortcuts-overlay.js (Bigger text), components/sidebar.js (side | bottom tip and comments), settings/terminal.js and terminal-unit.js comments.
- 2026-11-18: 4.1 checks (not ticked; the operator lands): rebased on local-main d978bda (subplan 04 landed; conflicts in split-manager.js imports and verify-view-profiles.js resolved by keeping both: the look part runs before the picker part, BREAK=look beside BREAK=common/picker). After the rebase: node 1506/1506; `make verify-assets` clean; go vet + go test ./... green (docker, real tmux); drivers of the 0.2 list plus verify-view-profiles.js (43/43, all parts): all PASS except verify-expose-compact.js, the same 2 pre-existing tile-geometry checks as the baseline. Break modes: BREAK=look fails the look part (4 checks: B follows nothing), BREAK=follow fails verify-host-theme's other-page check, BREAK=push fails 4 verify-host-theme checks. Settling measured: after A's change to 18 px both pages showed 18/125x33 and tmux 125x33 for all 12 samples over 3 s.
- 2026-11-18: 4.1/4.2 (operator, opus): re-verified — node 1506/0, go vet + go test green, 9 drivers pass (view-profiles 43/43, host-theme, host-settings, term-look, chrome-themes, first-paint, host-bridge, host-overlays, host-input), BREAK=look fails exactly the 4 look checks (39/43). Reviewed the two migration fixes (an empty migration writes nothing; a lost marker re-migrates only absent keys). No driver logs in history. COMPLETE; landed.
