# HANDOFF — item 106 phase 1 (tasks 1.2, 1.3, page side) — DONE on feat/remote-services-2 (2026-11-29)

Worktree `/workspace/webtmux-services2`, branch `feat/remote-services-2` (not merged into local-main).

## Done (2026-11-29, second agent)
All of steps 1–11 below, as planned: internal code keeps bare tmux ids; every store converts at its boundary.
- `view-item.js`: `kindOfId` ('tmux:' -> window, unknown `kind:` -> ''), `sanitizeItem` reads refs (id, windowId),
  `storedItem` writes refs. `recents-strip.js`: `foreignRecents`, RecentsPersistence carries unknown-kind entries.
- `section-merge.js`: recency and recents-tab keys compared as refs (bare base vs ref mine is no conflict).
- `capture-cache.js`: `readRecencySection` / `storedRecencyPairs` ('recent').
- `preview-slots.js`: `winsFromState` reads refs (tmux only), `storedWins`/`foreignWins`; pip-overlay `_persist` uses it.
- `other-terminal.js`: `storedOther` reads refs, `otherSectionPatch` writes them (split-manager `_otherRemember`).
- `split-state.js`: `readSplitState` via `tmuxIdOf`, exported `storedView` writes refs (also used by `_confirmSwap`).
- `view-identity.js`: `windowsOf`, `planViewSwap` read both forms, write refs (swap mark take/give too).
- `swipe-order.js`: 'tmux:@N' is a stop. split-manager: `_viewBootWindow` reads refs; `_pruneDeletedItems` keeps kind ''.
- Node tests updated/added per store: 1850 -> 1864, 0 fail. bindata synced, `make verify-assets` passes
  (sync-assets' vendor rm hits a permission error; vendor is unchanged, js copied).
- Driver `screenshots/harness/verify-item-ref-migration.js` (A: legacy blob read + ref write, service entries kept;
  B: ref blob read). Drivers updated for the stored ref form: verify-other-terminal (otherTerminal blob check),
  verify-view-swap (store primaryWindowId comparisons), verify-view-profiles (pins in the option).

## Run results
- Baseline 408018a + new driver: verify-item-ref-migration 10 FAILED (A writes bare ids, B refs unread) — as required.
  Log `/workspace/.runs/w10-106-verify.log` (BASELINE section).
- Branch, same log (BRANCH section): node 1864/0, go all ok, verify-item-ref-migration ALL PASS, host-bridge 185/185,
  split-view 51/51, view-items 28/28, preview-pin 14/14, panel-last-used 107/107, recents-strip 16/16, recents-sync,
  recents-pins 15/15, recents-queue 14/14, recents-hosted 44/44, pip-sync, other-terminal-swap 12/12,
  last-used-toggle 45/45, mru-switcher 31/31; other-terminal 157/158 (raw blob check expected bare) -> driver fixed,
  rerun 158/158 (`/workspace/.runs/w10-106-verify2.log`).
- `/workspace/.runs/w10-106-verify3.log`: view-swap 46/46, view-profiles 43/43, views 35/35, primary-views 16/16,
  pinned-place 39/39, pinned-float 17/17.

## Remaining
- 1.4 (app item refs) and 1.5 (the FULL verify-page with every driver + the migration driver) not run here; other drivers
  that read the raw @wt_state window ids may still expect bare ids (grep the harness for `show-options` users).
- Compatibility note: an older page build reading a blob this build wrote sees 'tmux:@N' as an unknown window (accepted by
  the plan: stores migrate on read, everything writes `kind:id`). Not in scope: ClientStore (per-tab), marks store,
  Windows sidebar (session names), Exposé settings.

---

# (original WIP notes, first agent)

Worktree `/workspace/webtmux-services2`, branch `feat/remote-services-2`.

## Done
- `resources/js/item-ref.js`: added the store-boundary helpers `toRef` ('@12' -> 'tmux:@12', other refs as is),
  `fromRef` ('tmux:@12' or '@12' -> '@12', other kinds as is) and `tmuxIdOf` (bare tmux id or null).
- `test/item-ref.test.mjs`: test for them (5/5 pass). The full `node --test test/` baseline was started
  but not read before the stop.

## Approach chosen (not yet applied)
Internal code keeps bare tmux ids; every store converts at its boundary (write `toRef`, read `fromRef`).
The bridge's wire format (bare `@12`) then needs no change. Existing ids `cap:N`, `mark:x`, `clip:x` already
parse as refs.

## Next steps, file by file
1. `view-item.js`: `kindOfId` — a colon id with an unknown prefix -> '' (not WINDOW), `tmux:` -> WINDOW;
   `sanitizeItem` reads `id`/`windowId` through `fromRef`; `storedItem` writes `toRef`.
2. `recents-strip.js` RecentsPersistence ('recentTabs'): carry entries of unknown kinds (valid ref, not
   tmux/cap/mark/clip) read in restore/adopt and append them on persist.
3. `section-merge.js`: `mergeRecency` keys and `mergeRecentTabs` entryKey normalised with `toRef`
   (else a bare base vs a ref mine looks like a conflict).
4. `capture-cache.js` ('recent'): `loadAccess` keys/gone via `fromRef`, `saveAccess` via `toRef`;
   `pruneRecency` already skips non-window ids once `kindOfId` is fixed.
5. `preview-slots.js` `winsFromState`: `windowId` via `fromRef`, skip non-tmux; `pip-overlay.js` `_persist`
   writes `toRef` and appends non-tmux entries from the current 'pip' section.
6. `other-terminal.js` `storedOther`: accept `tmux:@N` or `@N`, return bare; `split-manager.js`
   `_otherRemember` writes `window: toRef(id)`.
7. `split-state.js`: `readSplitState` via `tmuxIdOf` (non-tmux -> null), `storedView` writes `toRef`; export
   `storedView` and use it in `split-manager.js` `_confirmSwap` (duplicate of it at ~line 1623).
8. `view-identity.js`: `windowsOf` via `tmuxIdOf`; `planViewSwap` compares via `tmuxIdOf`, writes `give` and
   the swap mark's take/give as refs.
9. `swipe-order.js` `stop()`: accept `tmux:@N` (strip), keep rejecting other kinds.
10. `split-manager.js`: `_viewBootWindow` raw 'recentTabs' read via `fromRef`; `_pruneDeletedItems` skips
    unknown kinds (kindOfId '').
11. Node tests per store; Playwright driver `screenshots/harness/verify-item-ref-migration.js`
    (`node --check` only); `make sync-assets` + `make verify-assets`.

Not in scope / no stored window ids: Windows sidebar (stores session names only), Exposé settings,
Last Used (derives from 'recent'), marks (tmux-side store), per-tab alerts (ClientStore).
