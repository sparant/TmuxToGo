# HANDOFF — item 106 phase 1 (tasks 1.2, 1.3, page side) — STOPPED EARLY (container restart)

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
