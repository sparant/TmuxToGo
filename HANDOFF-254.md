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
