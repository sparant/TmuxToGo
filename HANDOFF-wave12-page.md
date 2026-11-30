# HANDOFF wave 12 page integration

Branch `integ/wave12-page` (worktree `/workspace/webtmux-w12`), on local-main 546f760. Not landed.

## Merges
- `0cb23e4` merges feat/tile-grid-233 (item 233: shared tile grid; phases 1-9, one tile-grid module, corner boxes, recents strip, Windows sidebar, Pinned / Last used, Expose / Work Queue all on it).
- `f20d698` merges feat/remote-services-2 (item 106), which already carried 233's phases through 9.1 (`f599569`, `8b0b0b9`) and local-main e24392d (item 232 phase 1; `TmuxSetServices` moved to 'n').
- `ae77c52` merges feat/capture-ring-231 (captures' ring: server prune, `@wt_cap_size`, `@wt_cap_pins`, "Captures kept" setting).
- `2da9fbb` fixes the capture-ring test to read the tile grid module (hold-scrub.js is gone).

## How 106 sits on the grid
Service entries in the recents strip and sidebar are ordinary tiles of the shared grid (tile-grid.js / tile-grid-view.js); 106 keeps its item refs (`tmux:@N` or bare, handled by verify-reconnect-no-detour) and service entries stay in the durable strip without a tab when no launcher knows the kind. No separate grid code remains in 106.

## Verify
Full run w12p-full-1: 169 drivers, 165 passed, 4 failed. Reruns alone (w12p-re-1, w12p-re-2):
- verify-pins-reorder.js: passed alone (40/40), load flake.
- verify-hold-scrub.js: failed in re-1 (1 check, hold arm timing), passed 49/49 in re-2: load flake.
- verify-host-settings.js: REAL, 231 lane: the sidebar group gained `sidebar.captureEntries` and the driver's expected list lacked it (same stale line on /workspace/webtmux-w-capring231). Driver list extended. Passes 186/186.
- verify-capture-rename-filter.js: REAL, 231 lane: ring keeps 10 captures by default, driver makes 14. Driver now sets the limit to 50 first and back to 10 at the end. Passes 17/17.

Only driver files changed (screenshots/harness), so no bindata change; no host-bridge code changed.
