# plan-2026-11-18-webtmux-view-profiles-04-picker — a "View profile" setting that picks or creates a named profile and reloads onto it

**Status:** COMPLETE — 9 of 9 tasks — 2026-11-18
**Kind:** subplan of plan-webtmux-view-profiles.md
**ETA:** T+4h 30m (work 4h 30m); launch: not launched

## Problem

See the master's `## Problem`. Specific to this subplan: after subplans 01 and 02 a named
profile can only be reached by typing `?viewProfile=<name>` into a browser's address. The app
has no address bar, and nothing shows which profiles exist.

## Solution

Delivers the picker, in the settings registry so the page's own menu and the app's settings
screen both get it from one definition:

- `resources/js/settings/profile.js`: group `profile`, label "View profile", two entries —
  `profile.name` (pick an existing name) and `profile.create` (type a new one).
- Picking stores the name in this browser's `localStorage`, stores the profile it was picked
  from as the seed, and reloads the page. A new profile therefore starts as a copy of the one
  on screen.
- Other pages of the same browser, or the app's other windows, reload onto the new name too.
- The page's gear menu shows the current profile, the list and a field for a new name.

## Design

Read `plan-artifacts/view-profiles/design.md` first (§ 1, § 3, § 6). Additional rules:

- Group definition (follow `settings/toolbar.js` for the shape; add the group at the END of
  `GROUPS` in `settings-registry.js`):
  - `profile.name`: `kind: 'choice'`, `scope: 'device'`. `options(deps)`: the names of every key
    in `deps.commonStore.section('profiles').keys` whose platform is this page's, plus the
    current name; `default` first, the rest sorted; `label` equals the name. `read`: the current
    name. `write(deps, v)`: `v` equal to the current name → `true`; else `switchProfile(v)`.
    `applies(deps)`: `{ applies: false, reason: 'Set in the page address' }` when
    `viewProfile.fromUrl`.
  - `profile.create`: `kind: 'text'`, `scope: 'device'`, `maxLength: 24`,
    `placeholder: 'new name'`. `read`: `''`. `write(deps, v)`: `cleanName(v)`; `null` → `false`;
    else `switchProfile(name)`. Same `applies`.
- `switchProfile(name)` (in `view-profile.js`, with `storage`, `flush` and `reload` injected so
  node can test it): write `NAME_KEY = name` and `SEED_KEY = <current key>`; call
  `stateStore.flushNow()` and `commonStore.flushNow()` so nothing of the old profile is lost;
  then `location.reload()`. Returns `true`.
- Other pages: a `storage` event listener (in `webtmux.js`, beside the boot code) reloads the
  page when `NAME_KEY` changes to a valid name different from this page's and this page is not
  `fromUrl`. (The `storage` event fires only in OTHER pages of the origin, so the page that
  picked does not reload twice.)
- The seed is only a hint: once the new key's own option exists the server ignores it
  (design § 4). Leave `SEED_KEY` in place; `pageViewProfile` already drops a seed equal to the key.
- Page UI: in `components/toolbar.js`, in the gear menu that holds the theme and text-size
  controls (find it by `termTheme` in the render code), add one block "View profile": the
  current key as text, a `<select>` bound to `settings.set('profile.name', …)` and a text field
  with an "Add" button bound to `settings.set('profile.create', …)`; a refused name shows the
  hint "letters, digits and - only". When a host draws settings itself for this group
  (`hostSettings` contains `profile`) the block is not drawn, as the other groups do.
- User-facing wording never says "page", "browser" or "reload" in a hosted page ("Switching
  profile…" is enough): the app's rule is that nothing hints it is a web page.

## Done when

- `node --test test/` passes with new `test/settings-profile.test.mjs` (options per platform,
  `default` first, current name always listed, `write` of the current name is a no-op, `create`
  cleans and refuses, `applies` under `fromUrl`) and new `switchProfile` cases in
  `test/view-profile.test.mjs` (keys written, flush before reload, reload called once).
- `make sync-assets && make verify-assets` is clean; `go test ./...` unchanged and green.
- `verify-view-profiles.js` part "picker" passes. Setup: `@wt_state` holds arrangement X and
  `@wt_state_desktop-default` a different arrangement Y. Checks: `settings.set('profile.create',
  'Work 2')` in A reloads A onto `desktop-work-2` showing Y (not X); `@wt_state_desktop-work-2`
  exists; a second page of the same browser context reloads onto it by itself; a pin added now
  is not in `desktop-default`; the registry snapshot lists `default` and `work-2`; picking
  `default` through the gear menu's `<select>` (a real click path) returns to Y without the new
  pin; with `?viewProfile=x` the entry does not apply; hosted context C lists only `iphone`
  names. `BREAK=picker` (no seed written) makes the "showing Y" check fail.
- `verify-host-settings.js` passes (a new group must not break the existing parts).

## Next

Nothing — complete.

## Dependencies

- Subplan 02 is on `local-main`: `git -C /workspace/webtmux show local-main:plan-webtmux-view-profiles-02-common-state.md | grep -q '^\*\*Status:\*\* COMPLETE'`.
- Blocks the app subplan (`/workspace/webtmux-ios/plan-webtmux-ios-view-profiles.md`).
- Overlaps any lane editing `components/toolbar.js`; additive, rebase if second.

## Worktree

`/workspace/webtmux-vp-picker`, branch `feat/vp-picker` from `local-main`:
`git -C /workspace/webtmux worktree add /workspace/webtmux-vp-picker -b feat/vp-picker local-main`.
Stop if creation fails.

## Phases

### Phase 0 — Setup (sonnet; stop line: gate passed, worktree exists; ends T+15m)

- [x] 0.1 (P0, work 15m, T+15m; actual T+10m) Run the dependency gate; create the worktree and branch; record the `node --test test/` count; run `verify-host-settings.js` once as the baseline. Stop if the gate or the worktree fails.

### Phase 1 — Registry (sonnet; stop line: node tests green; ends T+1h 45m)

- [x] 1.1 (P0, work 30m, T+45m; actual T+40m) `switchProfile` in `view-profile.js` and its tests.
- [x] 1.2 (P0, work 45m, T+1h 30m; actual T+1h 20m) `settings/profile.js`, the `GROUPS` line, `test/settings-profile.test.mjs`. If a test of the registry or the bridge counts groups, update the count there and say so in the status log.
- [x] 1.3 (P0, work 15m, T+1h 45m; actual T+1h 30m) The `storage` listener in `webtmux.js`.

### Phase 2 — Page menu (sonnet; stop line: picking works by hand in a browser; ends T+3h)

- [x] 2.1 (P0, work 50m, T+2h 35m; actual T+2h 20m) The "View profile" block in the gear menu of `components/toolbar.js` (current key, select, new-name field, refusal hint, hidden under `hostSettings`).
- [x] 2.2 (P1, work 25m, T+3h; actual T+2h 40m) README "View profiles": how to pick and create one, that a new one copies the current one, how to delete one in tmux. README § Host bridge, *Settings*: the group `profile` and its two entries.

### Phase 3 — Verify (sonnet; stop line: driver part passes and breaks on demand; ends T+4h 15m)

- [x] 3.1 (P0, work 1h, T+4h; actual T+3h 30m) Part "picker" and `BREAK=picker` in `verify-view-profiles.js`; `make sync-assets && make verify-assets`; build and run it and `verify-host-settings.js`.
- [x] 3.2 (P0, work 15m, T+4h 15m; actual T+3h 50m) Run the whole `verify-view-profiles.js` (all parts) and `verify-host-bridge.js`, detached; fix what regressed.

### Phase 4 — Land (sonnet, then the operator; ends T+4h 30m)

- [x] 4.1 (P0, work 15m, T+4h 30m; actual T+1h 10m) All of `## Done when` checked; rebase on `local-main` (test the exit status, no pipe); re-run node tests; mark the plan COMPLETE and commit. The operator re-verifies and lands with `/workspace/scripts/git-merge-worktree.sh /workspace/webtmux-vp-picker --target local-main --remove`.

## Trade-offs and decisions

- The pick is stored per browser (`localStorage`), not per tab: one device shows one
  arrangement; a second arrangement in the same browser uses `?viewProfile=`.
- Reload, not a live swap of the store's blob (user, 2026-11-18): every component reads its
  state at construction, and the server binds the option at connect.
- No rename, delete or copy in the UI (user, 2026-11-18); the README gives the tmux command.
- Two entries instead of one combined control: the registry has `choice` and `text` kinds, and
  the app's settings screen already draws both.

## Risks and open questions

- If the app's settings screen cannot show a `text` entry whose value is always empty, the app
  subplan handles it there; the page side does not change for it.

## Status log

- 2026-11-18: written. Not started.
- 2026-11-18: 0.1-2.2 done on feat/vp-picker. Baseline node count 1485; now 1493 (new settings-profile.test.mjs, switchProfile and pickedElsewhere cases). Gate passed (02 COMPLETE). Edited existing test settings-registry.test.mjs: the group list now ends with `profile` (group count 7 -> 8). `pickedElsewhere` (view-profile.js) holds the storage-listener rule so node tests it; webtmux.js only wires it. Baseline `verify-host-settings.js` run was folded into 3.1's run (no change to the group before it).
- 2026-11-18: 3.1-3.2 done. Driver part "picker" added to verify-view-profiles.js (pages E and F share one context; the gear menu is reached by opening the tools tray, then the text menu, and a real `selectOption`). All of verify-view-profiles.js, verify-host-settings.js and verify-host-bridge.js PASS. BREAK=picker fails only the "showing Y (not X)" check. Edited existing driver verify-host-settings.js: `GROUP_IDS` gains `profile` (the group list is part of what it asserts). 4.1 left for the operator.
- 2026-11-18: 4.1 (operator, opus): re-verified — node 1493/0; verify-view-profiles (all parts), host-settings, host-bridge, host-overlays, tool-forms, term-look pass; a screenshot of the text menu shows the View profile block (Now: desktop-default, the list, new-name field and Add, the copy hint). COMPLETE; landed.
