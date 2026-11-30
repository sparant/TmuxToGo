# HANDOFF 233 phase 3 — tile-grid behaviour drivers

Branch `feat/tile-grid-233-drivers` (from local-main), worktree `/workspace/webtmux-w-tilegrid233-drv`. Harness only; no page code touched.

## Drivers (screenshots/harness)

- `tilegrid-surfaces.js`: the shared fixture. 13 surfaces in the poses closed 382x678, book (region 464x669, tall), propped (region 669x540, wide); mouse poses `desk` / `deskfull` for hover. Opens each through the fake host bridge (`setPreviewShown`, `showPanel`, `setExpose`, `setWorkQueue`, `setProfile` panelFull), reads container, tiles, dots, headers, scroll page from the DOM, drives real CDP touches and key presses, and prints PASS / FAIL / PENDING. `SURFACES=a,b` limits a run.
- `tilegrid-pending.js`: the PENDING table `{driver: {surface: [check]}}`. A pending check that fails prints PENDING (exit 0); one that passes prints FAIL "stale PENDING". Phases 4-8 delete rows; phase 9 needs it empty.
- `verify-tilegrid-layout.js` (axis = long side / edge, tiles on the page, one tile size, Pinned size over 1/4/14 pins), `-paging.js` (snap, dots, dot tap, dot drag, swipe lands on a page), `-headers.js` (none on bars/Pinned/Last used/strip; repeated per page elsewhere), `-select.js` (swipe selects nothing, tap selects, compat click cancelled), `-hover.js` (mouse previews, retarget, no glow on source, leave restores; Exposé full screen expects none, Q4), `-scrub.js` (nothing before hold, hold 380 ms previews, slide follows, lift restores, still hold per holdLift), `-edge.js` (one page per zone entry, none while staying, re-entry steps, leading zone back, none past the end), `-keys.js` (arrows+Enter, arrows cross pages, PageDown, PageUp).
- BREAK switches (each verified to fail): layout `size`, paging `nosnap|nodots|noscroll`, headers `noheads`, select/scrub `notap`, hover `nohover`, edge `noscroll`, keys `nokeys`. They sabotage through the DOM (inline styles, a key swallower, `HoverPreview.enter`), so they survive the migration.
- No driver timers beyond `sleep` and bounded poll loops (`settle`, `readUntil`).

## PENDING per surface (all reproduce audit rows; baseline = local-main e24392d)

Audit rows behind them: axis fixed per surface (§1: Pinned and Last used always x, Exposé always y), no snap/dots/pages in Exposé, Work Queue, sidebar, strip, bar (§2), headers scroll away (§3), no Exposé mouse preview (§5), 450 ms hold in strip and sidebar (§6), continuous edge scroll / no edge on Last used (§7), no arrows or PageUp/PageDown outside Exposé (§8).

### pinned-full
- layout: axis
- keys: arrows-then-enter-select, arrows-cross-pages, pagedown-turns-a-page, pageup-turns-back
### pinned-book
- layout: axis
- keys: arrows-then-enter-select, arrows-cross-pages, pagedown-turns-a-page, pageup-turns-back
### last-book
- layout: axis
- paging: swipe-lands-on-a-page
- edge: zone-entry-one-page, reentry-steps-again, leading-zone-steps-back
- keys: arrows-then-enter-select, arrows-cross-pages, pagedown-turns-a-page, pageup-turns-back
### expose-propped
- layout: axis
- paging: snaps, dots, dot-jump, dot-drag, swipe-lands-on-a-page
- headers: header-repeated-per-page
- edge: zone-entry-one-page, staying-steps-no-more, reentry-steps-again, leading-zone-steps-back
- keys: arrows-then-enter-select, arrows-cross-pages, pagedown-turns-a-page, pageup-turns-back
### pinned-bar
- paging: snaps, dots, dot-jump, dot-drag, swipe-lands-on-a-page
- edge: none-past-the-end
- keys: arrows-then-enter-select, arrows-cross-pages, pagedown-turns-a-page, pageup-turns-back
### expose-full
- paging: snaps, dots, dot-jump, dot-drag, swipe-lands-on-a-page
- headers: header-repeated-per-page
- edge: zone-entry-one-page, staying-steps-no-more, reentry-steps-again, leading-zone-steps-back, none-past-the-end
- keys: arrows-cross-pages, pagedown-turns-a-page, pageup-turns-back
### recents
- paging: snaps, dots-while-panning, swipe-lands-on-a-page
- scrub: hold-previews, slide-follows, lift-restores
- edge: zone-entry-one-page, reentry-steps-again, leading-zone-steps-back, none-past-the-end
- keys: arrows-then-enter-select, arrows-cross-pages, pagedown-turns-a-page, pageup-turns-back
### expose-book
- paging: snaps, dots, dot-jump, dot-drag, swipe-lands-on-a-page
- headers: header-repeated-per-page
- hover: hover-previews, retargets
- edge: zone-entry-one-page, staying-steps-no-more, reentry-steps-again, leading-zone-steps-back, none-past-the-end
- keys: arrows-then-enter-select, arrows-cross-pages, pagedown-turns-a-page, pageup-turns-back
### queue-book
- paging: snaps, dots, dot-jump, dot-drag, swipe-lands-on-a-page
- headers: header-repeated-per-page
- hover: hover-previews, retargets
- edge: zone-entry-one-page, staying-steps-no-more, reentry-steps-again, leading-zone-steps-back, none-past-the-end
- keys: arrows-then-enter-select, arrows-cross-pages, pagedown-turns-a-page, pageup-turns-back
### sidebar-book
- paging: snaps, dots, dot-jump, dot-drag, swipe-lands-on-a-page
- headers: header-repeated-per-page
- scrub: hold-previews
- edge: zone-entry-one-page, reentry-steps-again, leading-zone-steps-back, none-past-the-end
- keys: arrows-then-enter-select, arrows-cross-pages, pagedown-turns-a-page, pageup-turns-back
### last-propped
- paging: swipe-lands-on-a-page
- edge: zone-entry-one-page, reentry-steps-again, leading-zone-steps-back
- keys: arrows-then-enter-select, arrows-cross-pages, pagedown-turns-a-page, pageup-turns-back
### sidebar-propped
- paging: snaps, dots, dot-jump, dot-drag, swipe-lands-on-a-page
- headers: header-repeated-per-page
- scrub: hold-previews
- edge: zone-entry-one-page, reentry-steps-again, leading-zone-steps-back, none-past-the-end
- keys: arrows-then-enter-select, arrows-cross-pages, pagedown-turns-a-page, pageup-turns-back
### pinned-propped
- keys: arrows-then-enter-select, arrows-cross-pages, pagedown-turns-a-page, pageup-turns-back

Notes and assumptions to confirm in phase 4+:
- Pinned bar is expected to get snap and dots like the panels (plan: "fixed pages with dots everywhere"); the strip only while panning (Q2). The docked bar shows one 300 px tile per page here, so scrub `slide-follows` is skipped for it.
- Keyboard checks send keys to the page with focus on the body; in a panel region the terminal normally holds the keys, so every region surface is pending until the module defines how a surface takes keys.
- Not in the audit but found: strip `lift-restores` fails after a hold-and-slide (the preview stays armed); full-screen Pinned and Exposé were NOT divergent on still-hold-lift once the driver stopped selecting by lift.
- Sidebar header = the active session tab (`.session-tab.active`); its "repeat per page" fails because it does not scroll with the list.
- Edge, scrub and keys leave state behind on lists; drivers call `hover.cancel()` between steps (never Escape, which closes full-screen grids).
- Flakes met and fixed: a 150 ms press then lift is a tap (use touchCancel); strip reorders by recency (tiles re-read before each gesture); recents max set through `setSetting toolbar.recentMax` (a raw `setRecentsMax` is reset by the state subscriber); unsnapped surfaces' `swipe-lands-on-a-page` is luck-dependent, so pinned-bar lists it.

## Run log

| run | what | result |
|---|---|---|
| local x6 | each driver in the playwright container while writing | driver bugs fixed (hold timing, Escape closing grids, recents cap, touch cancel) |
| p233-drv #1 | detached, args joined into one by run-detached | no drivers ran; wrapper script used from then on |
| p233-drv #2 | first real baseline | paging 1 flake (pinned-bar swipe), scrub 1 flake (strip lift): fixed |
| p233-drv #3 | after hold settle | scrub: sidebar-propped slide-follows stale PENDING, strip lift-restores real: table reconciled |
| p233-drv #4 | final baseline | EXIT=0: layout 39/4 pending, paging 37/40, headers 19/6, select 39/0, hover 29/4, scrub 59/5, edge 40/38, keys 1/51 (passed/pending), 0 failed |

Run 4 was before the last BREAK=nohover rewrite (BREAK paths only; hover driver re-run alone on pinned-book and green). The whole matrix takes about 9 minutes on the shared slot.
