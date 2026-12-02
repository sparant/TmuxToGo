# HANDOFF 254: desktop layout invariants (page tests)

Branch `feat/desktop-layout-checks-254` from `integ/wave13-page` 9c59f34 (page), and
`/workspace/webtmux-ios-254` `feat/desktop-layout-checks-254` from master 35ec006 (app tooling).
Built only: not landed, merged or pushed.

Why (user, 2026-12-01): "our tests on desktop are insufficient — even if I liked what you'd done on the
refactoring, the overlapping on the desktop version would have been a bug either way." On wave 13 the
Windows sidebar's paged list (item 233) drew over Captures and Clipboard, and window names were cut to
fixed-width cells with "…", while every page verify passed.

## What was added

Page repo (this worktree):

- `screenshots/harness/verify-desktop-layout.js`: the driver.
- `screenshots/harness/layout-invariants.js`: generic in-page geometry (box, painted box clipped by
  clipping ancestors through shadow roots, paint-outside, pairwise overlaps, deep hit test, on-screen).
- `screenshots/harness/desktop-layout-surfaces.js`: the surface registry + EXEMPT list + `coverage()`.
- `screenshots/harness/REQUIRED-DRIVERS`: drivers every page change must pass (starts with this one).
- `test/desktop-layout-coverage.test.mjs`: the coverage lint (6 tests, fixture tests included).
- `CLAUDE.md` (new; CONTRIBUTING.md is the upstream human guide) and a README section in
  `screenshots/harness/README.md`.

App repo (`/workspace/webtmux-ios-254`, commit 987141a):

- `worklist-tools/verify-page.sh`: always runs REQUIRED-DRIVERS (see below); `--drivers-only` prints the
  resolved list without docker.
- `worklist-tools/verify-page-required-selftest.sh`: fake trees, no docker; run by
  `scripts/design-check.sh` (REQUIRED list), so it runs at every app commit.
- `CLAUDE.md`: a "Required page drivers" paragraph under the page-verify paragraph.
- (`verify-image-selftest.sh` is not hooked anywhere today; it needs docker, so it was left out of
  design-check.)

## What the driver checks

Sizes: 1024×700, 1280×800, 1440×900, 1920×1080 (a plain browser, no host: what the user's desktop
serves) and a tablet-ish 1180×820 with a host panel region (mouse). `SIZES=`, `REGION=0`, `ONLY=` narrow
a run.

Data: 6 sessions, 52 windows. The attached `dev` has 13 (long names), `claude-editors` 24 with long
names (enough to page, like the user's), `llmrefine-lanes` 6, `infra` 4, plus the harness's ops and
scratch. Two captures, a mark, four clipboard entries (one long), three pinned windows, two services
from a faked launcher (`/_launcher/services` routed, token injected in config.js). The tmux-held view
state (`@wt_state*`, `@wt_common_state`) is reset before every page so sizes do not inherit a split or a
session.

Self-proof (every run, a fresh 1280×800 page): pulls the block after the window list up over it with an
inline margin and cuts one tall block to 12px with overflow visible; the same overlap and paint-outside
checks must report both, else `FAIL  layout check is blind`.

Per size, in order: sidebar mounted, session view on the attached session; switch to `claude-editors`
by clicking its session tab (the path that lost the grid's clip); "all" (tree) view; floating; the
toolbar (recents tabs) and the find row with a query; the pinned bar beside the sidebar; Exposé and the
Work Queue; a split view (region heads) with the sidebar; the shortcuts overlay; the help overlay.
Region pose: sidebar, Last used, Pinned grid, Exposé, Work Queue in the region. Toggles are clicked
(session/all, float/mount), not set as properties, so the page re-places itself as for a person.

Invariants (1px tolerance):

- sidebar sections (the visible blocks of `.sidebar-content`) never intersect (laid-out boxes);
- each section's descendants paint inside the section box, clipped by what clips between them
  (including the section itself), unless allowlisted;
- every section header (`h3`s, the Services header, the first painted header band of each list grid)
  is hit-testable: `elementFromPoint` at its centre, resolved through shadow roots, lands on it or its
  child;
- scrolling each scroller inside the sidebar to its end moves no other section and the scrolled
  section still paints inside its box; scrolling the sidebar column moves neither toolbar nor terminal;
- page boxes (toolbar, terminal or each region, sidebar, pinned bar) never intersect except declared
  overlay pairs; none is off-screen; region heads inside their regions and hit-testable;
- panels (Exposé, Work Queue, Last used, Pinned bar/grid, toolbar, shortcuts card): on screen, content
  inside, headers/controls/tiles hit-testable; help callout texts on screen;
- content: at 1280 px and wider, sidebar window rows show the full window name (no element of a row
  clips its text: `scrollWidth > clientWidth` with overflow or `text-overflow: ellipsis`).

## Allowlist (declared overlays, each with its reason)

Inside a section (`OVERLAYS`):

- `.wt-tip`: the shared hover hint, position:fixed by design beside the row it explains.
- `.wt-confirm`: the kill confirmation, position:fixed at the × that asked.
- `.wt-imenu`: a row's touch ⋯ menu, position:fixed at the row.
- `.wt-grip`: an armed row's drag grip (touch), on the row's edge.
- `.grip`: the pinned bar's resize grip, straddles the bar's inner edge by ~2px so it can be grabbed.

Page pairs (`PAGE_OVERLAYS`), only in the float mode:

- sidebar × terminal: the floating sidebar is a declared overlay (the "float" choice).
- sidebar × pinned bar: it floats over the docked bar as it does over the terminal.

Sidebar sections, region only: the session|all switch (`.mode-row`) rides the first heading's line by
design (`sidebar.js` `:host(.wt-panel-region) .mode-row`); the heading's hit test still proves it is not
covered.

`KNOWN` (a local-main failure, prints KNOWN, "stale KNOWN" once every matching check passes):

- toolbar with the find row: controls not hit-testable. Found on local-main f837b16 by this driver: with
  the find row open in a crowded toolbar (always at 1280 px and narrower, once at 1440 px on 9c59f34),
  the tool buttons (⊞, ⇄, ⤓, the pinned toggle) are drawn over the find field's own buttons (Aa, .*, ↑,
  ↓, ✎) and its "no matches" count (`screenshots/verify/desktop-layout-1024x700-find.png`). Needs a
  worklist item number; the entry says "to be filed".

## Results

| tree | result |
|---|---|
| 9c59f34 + this branch (formal `verify-page-slot.sh`, run `wt254-formal`, no driver named: only the required one ran) | node 1936/0; driver FAIL 259/273 (14 FAIL, below); go: one flaky FAIL in that run (the failing package was hidden by verify-page's `tail -15`; a rerun of `go test ./...` alone passed every package; no Go changed here) |
| local-main f837b16 (temp worktree `/workspace/webtmux-254-base`, removed) | PASS 235/235, with the 2 KNOWN find-row checks (1024, 1280) |
| `/workspace/webtmux-250` read-only (HEAD b55aec1 plus its uncommitted edits to sidebar.js / tile-grid.js; copied to `/workspace/.runs/wt254-250copy` and built there) | PASS 235/235, same 2 KNOWN; full names shown, no overlap |

The 14 failures on 9c59f34:

- `<size> sidebar, 24-window session: sidebar sections paint inside their own boxes` at 1024, 1280,
  1440, 1920: the Windows block is 274-580 px tall but its `.tg-scroller`/`.tg-strip` paint 1,680-2,000
  px down over the sections below.
- `<size> sidebar, 24-window session: every sidebar section header is visible and hit-testable` at all
  four: the Marks, Services and Clipboard headers hit `button.window-tab` / `div.tg-strip`.
- `<size> sidebar, attached session / 24-window session: sidebar window rows show the full window name`
  at 1280, 1440, 1920 (6): 9 of 13 and 23 of 24 rows cut at a 330 px sidebar (expected; the user's
  preferred pre-233 sidebar wraps names in full).

Cause seen while building (for the 250 lane): after a session switch the list's grid host is
re-rendered as `class="tgrid"` and loses `tg-host`, so the `overflow: hidden` that clipped the pages is
gone. The load case (attached session, no switch) passes on 9c59f34.

Runtime: about 4-5 min for the driver (5 page contexts plus the self-proof).

## The verify-set change (done in the app worktree)

There is no fixed driver list: "every driver" runs pass `screenshots/harness/verify-*.js` (so this
driver joins those by name), and single-change runs name a few. To make it required regardless,
`verify-page.sh` now reads `screenshots/harness/REQUIRED-DRIVERS` in the page tree:

- each line `<driver>.js  # <reason>`; blank and `#` lines ignored;
- required drivers run after the named ones, deduplicated; with none named only they run;
- a listed driver missing from the tree: `REQUIRED DRIVER MISSING <name>`, exit 1 before docker; a line
  without a reason: `REQUIRED DRIVER WITHOUT REASON <name>`;
- a tree without the file (pins older than this item): `WARNING: no screenshots/harness/REQUIRED-DRIVERS
  …`, the named drivers only, no failure.

Selftest: `worklist-tools/verify-page-required-selftest.sh` (6 cases, all ok; it fails on each bad
fixture), in design-check's REQUIRED list.

## Coverage lint rule

Every module in `resources/js/components/` must be named by a surface in `desktop-layout-surfaces.js`
or be EXEMPT with a reason (at least 10 characters); stale names fail too; each surface must have a
scenario key in the driver's `SCENARIOS`. Fixture tests add `fake-new-panel.js` (reported), drop
`sidebar.js` (stale reported), add an exemption without a reason (reported). Exempt today:
`mobile-controls.js` (touch key row, never on a desktop), `mru-switcher.js` (only while the chord is
held), `split-chooser.js` (transient popup at the pointer; popup-place tests).

## Owed / not done

- Land both branches together (page first or with the app change; older page pins only warn).
- File the find-row bug as a worklist item and put its number in the KNOWN entry.
- Until item 250 (or a fix) lands on the page, every page verify on a wave-13 base fails this driver, as
  intended.
- `/workspace/.runs/wt254-250copy` (a copy of webtmux-250 for the read-only run) and
  `/workspace/.runs/wt254-drv` (exploration scripts, run wrappers) can be deleted.

## 258: the two flaky drivers wait on state; REPEAT=N; a page bug found

Item 258 (WORKLIST): `verify-hold-scrub.js` "holding near the strip's end turns a page (0 -> 0)"
(webkit, w14-vp) and the required `verify-desktop-layout.js` "1920x1080 sidebar beside a split view:
every sidebar section header is visible and hit-testable (tmux) — []" (w14-hs2) failed on an unchanged
tree. Commits on this branch: 952c34b, 505e4cc. App branch (`/workspace/webtmux-ios-254`): see below.

### Causes

- **desktop-layout, split view (driver race).** `splitAdd()` focuses the new region, whose own socket
  has not delivered a layout yet; until it does the sidebar renders its `!this.layout` branch:
  `<h3>tmux</h3>` + "Connecting...". The driver waited only for two `.region`s, then `settle()` (render
  + two fixed frames), so it sometimes measured exactly that: one header ("tmux"), `hits.length < 3`,
  empty miss list. Fix: wait until every unit has its layout and the sidebar has its layout, no pending
  render and window rows; `sidebarSections()` always waits for that (`sidebarDrawn`); `settle()` now
  loops until the measured layout signature (sidebar blocks and their scroll, header/band/row counts,
  toolbar, regions, pinned bar) is the same on two consecutive frames (bounded at 240 frames). Waits that
  pass add no check, so counts are unchanged (235 on wave 14).
- **hold-scrub, strip edge: a PAGE BUG, not only a driver race.** `tile-grid-view.js` arms the hold
  with `setTimeout(…, holdMs)` and the callback calls `g.hold(this.now())`; `Gesture.hold(t)` refuses
  when `t - t0 < holdMs` and nothing re-arms the timer. WebKit fires timers before `performance.now()`
  has advanced by the delay: a probe (`/workspace/webtmux-w14-258/screenshots/harness/probe-timer.js`,
  60 × `setTimeout(300)`) measured 5/60 early in WebKit (min 299.9999999999982 ms; its clock is
  coarsened to 1 ms) and 0/60 in Chromium. So about 1 hold in 12 on WebKit (iPhone Safari, the app's
  WKWebView) never happens: the press stays `pressed`, and the slide that follows is read as a pan
  (`Gesture.move`: past the slop along the pan axis while still `pressed` → `panning`). That is exactly
  the w14-vp state (strip 0 -> 0, nothing hovered, nothing armed). It hits every TileGridView/TapItems
  hold (three sites: `g.hold(this.now())` in TileGridView `_onDown`, TapItems, and the third binding),
  i.e. the recents strip on wave 14, and also the sidebar list on this branch (tile grid; wave 14's
  sidebar is TapArm, which passes the constant `HOLD_MS` and is not affected).
  Suggested page fix (new item, not made here; page code is out of this lane): treat the timer firing as
  the hold, `g.hold(Math.max(this.now(), g.t0 + g.holdMs))` at the three sites (or re-arm for the
  remainder when early), with a tile-grid-view unit test whose injected `setTimeout` fires the callback
  while the injected `now()` reads `t0 + holdMs - 0.0001`. The driver does NOT work around it: it now
  waits for the strip's gesture to be a scrub (`toolbar._grid.pressing.scrubbing`) and has two named
  checks ("a hold on a recents tab becomes a scrub…", "a hold near the strip's start becomes a scrub
  before the slide"); a press still a press is reported as `PAGE BUG (item 258): the hold timer fired
  early…`, so it is never read as a flake.
- **hold-scrub, driver timing generally.** Every other fixed sleep is now a wait for the state its check
  reads (`until(page, pred, { still })`: the predicate holds and, with `still`, the whole state is the
  same on two consecutive frames): page loaded, 24 windows arrived, each visit landed, sidebar
  open/closed, list/strip scrolled to 0 and still, hold armed, row/tab under the finger hovered, edge
  scroll landed and the row/tab beyond hovered, lift cleared. Taps are down+up in one task
  (`window.__tap`), so no hold timer can fire between them. What stays timed is the gesture's own shape:
  the finger's 30 ms step pace, and `PAST_HOLD_MS` (700) for "moved first, waited past every hold time,
  still nothing armed" (a negative needs a duration). Chromium's real-touch quick drag is now one
  ordered CDP burst: paced 16 ms apart it once arrived too slowly (four containers in parallel) to be a
  flick on this branch's paged list (0 -> 0).

### REPEAT=N

- Page harness `screenshots/harness/run.sh`: `REPEAT=N` runs boot-tmux + server + driver N times, each
  from a fresh tmux server and webtmux, prints `== REPEAT i/N` per run and `REPEAT <driver>: k/N green`
  last; non-zero if any failed. `REPEAT` unset or 1: unchanged behaviour.
- App `worklist-tools/verify-page.sh` (`/workspace/webtmux-ios-254`, commit 79b5709) passes
  `REPEAT` into the driver container: `REPEAT=10 verify-page.sh <tree> <driver>…` (each driver,
  required ones included, 10 times). Also there: bare `grep -q` conditions → `command grep -q` in
  `verify-image-selftest.sh` and `verify-page-required-selftest.sh` (the new lint). The page branch has
  no worklist-tools-style shell files (its `grep -q` uses are in integrations/, test/ and harness
  runners that run in bash inside docker; left alone).

### Wave 14 (integ/wave14-page)

`run.sh` and `verify-desktop-layout.js` merge from this branch unchanged (wave 14 has not touched them
since 9fe35ca). `verify-hold-scrub.js` conflicts (item 251's second pass edited its sidebar half): the
resolved file is this branch's version with 251's four sidebar hunks kept, i.e. exactly
`/workspace/webtmux-w14-258/screenshots/harness/verify-hold-scrub.js`. Patch against 8436500:
`/workspace/.runs/w258-wave14-hold-scrub.patch`; its difference from this branch's file (the 251 hunks
only: header comment, "moving before the hold is left to the browser (touchmove not cancelled…)"
check, "scrolls the list on" edge check): `/workspace/.runs/w258-wave14-vs-254-hold-scrub.diff`.

### Proof runs (REPEAT=10)

Trees: this worktree; `/workspace/webtmux-w14-258` (a .git-less copy of `/workspace/webtmux-w14` at
8436500 with the three harness files above); `/workspace/webtmux-254-258fix` and
`/workspace/webtmux-w14-258fix` (the same plus the suggested page fix in resources/ and bindata/, rebuilt
webtmux-test) to show the driver is green once the page bug is fixed.

| run | tree | what | result |
|---|---|---|---|
| `w258-vp-254` | this worktree | `REPEAT=10 verify-page.sh` hold-scrub + required desktop-layout | still running when this was written: read `/workspace/.runs/w258-vp-254.exit` / `.log` |
| `w258-vp-w14` | webtmux-w14-258 | same | still running when this was written: read `/workspace/.runs/w258-vp-w14.exit` / `.log` |
| `w258-fix-254-hs` | webtmux-254-258fix | hold-scrub × 10 | EXIT=0, `REPEAT verify-hold-scrub.js: 10/10 green` (51/51 each) |
| `w258-fix-w14-hs` | webtmux-w14-258fix | hold-scrub × 10 | EXIT=0, `REPEAT verify-hold-scrub.js: 10/10 green` (51/51 each) |

Earlier single runs (`w258-*-1`, four in parallel, before 505e4cc): desktop-layout on wave 14 235/235;
on this branch 259/273 (the known 14); hold-scrub on unfixed wave 14 failed only on the strip hold
(press stuck in `press` 10 s: the page bug), and on this branch only on the paced quick drag (fixed by
the burst). Expected: desktop-layout 10/10 green on wave 14, and on this branch the same 14 wave-13 failures in
every repeat (by design until 250/251); hold-scrub 10/10 on the fixed copies; on unfixed trees any
hold-scrub failure must be the named `PAGE BUG (item 258)` (webkit) and nothing else.

Owed: file the page bug as an item (fix + unit test above) and land it before (or with) 254 on wave 14,
else the required-adjacent hold-scrub stays red about one run in six on WebKit. The copies
`/workspace/webtmux-w14-258`, `/workspace/webtmux-w14-258fix`, `/workspace/webtmux-254-258fix` and
`/workspace/.runs/w258-*` can be deleted afterwards.
