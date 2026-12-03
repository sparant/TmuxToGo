# HANDOFF 263: lost / undone page-dot taps

Branch `fix/lost-dot-tap-263` in `/workspace/webtmux-263`, from `integ/wave15-page` b8ad780. Page only;
the app is not involved. Built and verified here; not merged, landed or pushed.

## Summary

There were two separate causes. Neither was "a re-layout soon after opening", the cause item 260
suspected.

1. **Lost tap: the browser sent no click.** The dots turned the page on `click`. A touch that lands
   while the browser still carries the **fling** of a fast swipe just before it gets `pointerdown`,
   `touchstart`, `pointerup` and `touchend`, and then **no `click`**: Chromium uses that tap to stop
   the fling. In verify-compact-dots, every surface ends with a fast drag along the dots. The next
   surface opens, and its first dot tap came ~200 ms after that drag, which is why it lost its click.
   The 1.2 s quiet wait only hid this by outlasting the fling.
2. **Undone tap: a two-step pose change moved off the chosen page.** A re-grid kept "the tile first
   on the shown page" of whatever grid was there just before. A pose change comes as two re-grids:
   the window's new size first (with the old region), then the app's new region. In between, the grid
   is 182 px wide (2×2), and its page 1 starts at pin 5. The second re-grid then kept pin 5 and landed
   on page 0, so pin 7 was lost. This was verify-pinned-grid's flake: its dot tap had taken (page 1).
   It only failed when load let a layout run between `setViewportSize` and `setProfile`. On the device
   the app always makes these two steps.

## Evidence

Diagnostic drivers (not committed; copies in
`/tmp/claude-1000/-workspace/11148420-d0e0-4130-b144-a1dbccaaa7b8/scratchpad/diag/`):

- `diag-dot-tap.js`: opens each surface (Exposé, Work Queue, Last used, Pinned; propped and roomy)
  and taps a dot **the moment its dots are drawn**. On base b8ad780: **56/56 landed** (24 plain, 32
  after verify-compact-dots' own pre-tap steps: goPage(0), the band force on and off). So the
  moment of opening is not the cause.
- `diag-cd-noquiet.js`: verify-compact-dots with the quiet wait switched off, logging every
  touch/pointer/click event on the window. On base: **0/3 green, 48/53 each**, the same 5 checks each
  time (propped queue and lastUsed, roomy queue, lastUsed and pinned). Each is the first tap after
  the previous surface's dots drag. The log for each lost tap shows
  `pointerdown → touchstart → pointerup → touchend` on the right `BUTTON.tg-dot`, nothing
  `defaultPrevented`, and **no click**, ~180–220 ms after the drag's `touchend`.
- `diag-drag-tap.js`: a drag along Exposé's dots, then a tap on a dot after a delay (3 rounds each).
  This isolates the cause:

  | Before the tap | +0 ms | +150 ms | +300 ms | +600 ms | +1 s | +2 s |
  |---|---|---|---|---|---|---|
  | fast drag (lift while moving) | **0/3 clicks** | **0/3** | 3/3 | 3/3 | 3/3 | 3/3 |
  | same drag, held still 300 ms before the lift | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
  | no drag | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |

- `diag-pin-tap.js`: verify-pinned-grid's regionCase, 20 rounds per page. The tap right after pinning
  9 landed in **20/20** rounds, also at 6× CPU throttle. With the pose change added: 19/20 kept pin 7
  unthrottled, and **0/20 at 6× CPU throttle**. The grid log of a miss:
  `y 2x3 464x625 page 1` → (viewport) `y 2x2 182x625 page 1` (pins 5–8) → (region)
  `x 3x2 669x540 page 1->0`.

## Fix (`resources/js/tile-grid-view.js`, synced to `bindata/static/js`)

- **The dots act at the lift.** `_dotsUp` on a `pointerup` that did not move past `TAP_PX` (and is
  not a non-primary mouse button) turns to the dot under the lift. The click that may follow is
  spent: `_dotsPressed` ('tap' | 'drag') names the press that already acted, and the next
  `pointerdown` clears it. A click that never comes therefore swallows nothing later, with no time
  window. This replaces the old `_dotsSwallowUntil = now + 400` time stamp after a drag. A click
  with `detail === 0` (Enter or Space on a focused dot, assistive activation) still activates. A
  spent tap click is still `stopPropagation`'d, as the old click handler did, so Last used's
  tap-outside-closes never sees it.
- **A re-grid keeps the chosen tile.** `_keep` is the first tile of the page when the page was
  turned (`goPage`, `_nearest` on a scroll, a dots drag, all through `_turned`). A new grid takes the
  page that holds `_keep`, as long as `_keep` was still on the shown page. Otherwise it falls back to
  the adapter's `anchor()` and then to `pageKeepingIn` as before. The adapter's `anchor()` still
  wins. A same-grid re-layout keeps the page, as before, and refreshes `_keep` if it left the page.

Neither fix uses a timer or a time stamp (DESIGN-view-description §2, §4).

## Tests

- Node (`test/tile-grid-view.test.mjs`), 3 new:
  - a tap turns the page at its lift, and its click is spent and stopped;
  - a tap whose click never came swallows nothing after it (a key click, a tap right after a drag,
    a cancelled press turning nothing);
  - a round trip through a grid that holds everything comes back to the chosen page.

  All 3 fail on base b8ad780's `tile-grid-view.js` and pass here. Whole suite: **1991 pass, 0 fail**.
- New driver `screenshots/harness/verify-dot-tap-timing.js`, 21 checks. For each pose (propped,
  roomy) and surface (Exposé, Work Queue, Last used, Pinned) it taps a dot **the moment the dots are
  drawn**, again **right after a fast drag along the dots**, and for Pinned **right after a re-pin**.
  Then, once, it runs the book → propped pose change **in two steps with a state wait between**
  (the window first, the grid re-lays, then the region). That makes the in-between grid
  deterministic, with no throttle and no load needed.

### Before / after: verify-dot-tap-timing, REPEAT=20

| Tree | Run | Result |
|---|---|---|
| base b8ad780 (git-archive copy `/workspace/webtmux-263-base` + the new driver) | `r263-base20` | **0/11 green so far** (every finished repetition 12/21, the same 9 checks: all 8 "right after a fast drag" taps and the two-step pose change; the 8 "moment the dots are drawn" taps and both "right after a re-pin" taps passed every time). It was still running when this was written: log `/workspace/.runs/r263-base20.log`, marker `/workspace/.runs/r263-base20.exit` |
| fix c9b3d97 | `r263-fix20` | **20/20 green** (21/21 checks each, 420/420), EXIT 0 |

### Driver changes

- `verify-compact-dots.js`: the 1.2 s `quiet()` wait (and its two calls) is **removed**. Taps are
  made at once after the state reads that were already there.
- `verify-pinned-grid.js`: regionCase now **checks** its dot tap ("book half, 9 pins: a tap on dot 2
  right after pinning turns to page 2"), so a lost tap fails there and not one step later.

### verify-page (worklist-tools/verify-page.sh, REPEAT=10)

Run `vp263-r10`: verify-pinned-grid, verify-compact-dots, verify-dot-tap-timing, plus the required
verify-desktop-layout, each 10×. Node passed (1991/0) and go passed. The drivers were still running when this was written: log `/workspace/.runs/vp263-r10.log`, marker `/workspace/.runs/vp263-r10.exit` (wrapper `/workspace/webtmux-263-base/vp263.sh`, one driver per argument via mapfile). **Not yet confirmed green.**

## Owed

- iOS UI tests (VM, after merge; none were run here):
  1. `LastUsedRegionUITests/testDotTapRightAfterADotsDragTurnsThePage`: propped panel half, Last used.
     Drag fast along the dots, then tap another dot at once: the page turns. Same for Exposé and the
     Work Queue if wanted (one is enough to show WebKit agrees).
  2. `PinnedRegionUITests/testPoseChangeKeepsTheChosenPinnedPage`: book half, 9 pins, tap dot 2, then
     the Duo pose to propped: pin 7 is in view.
  3. HANDOFF-260's 5 compact-dots tests are still unwritten. Its note "tap a dot right after opening"
     can now assert, not just look.
- `screenshots/harness/run.sh`: `wait_up`'s loop variable `i` is not `local`, so with REPEAT the
  "REPEAT i/N" lines print the wrong i (always 2 after a first-boot retry, for example). Only the
  wording is wrong; the green count is right. Not fixed here: run.sh was executing in a run (`vp263-r10`) and must not be edited mid-run.
- Scratch to delete when done: `/workspace/webtmux-263-base/` (git-archive base tree, runs' wrapper).
- verify-dot-tap-timing could join `REQUIRED-DRIVERS`: it is fast and catches both causes. That is
  the lead's call.
