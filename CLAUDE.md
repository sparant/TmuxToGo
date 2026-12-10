# TmuxToGo: instructions for agents

## Desktop layout check: required on every page change (item 254)

The user (2026-12-01): "our tests on desktop are insufficient — even if I liked what you'd done on
the refactoring, the overlapping on the desktop version would have been a bug either way." Wave 13's
Windows sidebar drew its paged list over Captures and Clipboard while every page driver passed: the
drivers tested grids alone, at phone sizes, with small data.

- `screenshots/harness/verify-desktop-layout.js` checks whole desktop screens (1024×700, 1280×800,
  1440×900, 1920×1080 and a tablet-ish 1180×820 panel region) with realistic data (6 sessions, 50+
  windows, long names, captures, clipboard, pins, services). Generic invariants, from
  `layout-invariants.js`: sibling sections never intersect; content paints inside its own section box
  unless it is a declared overlay (an explicit list with a reason each); every section header is
  hit-testable; scrolling one section moves no other; nothing important is off-screen; sidebar window
  rows show the full name. It proves itself on every run: an injected overlap must be reported, or it
  fails "layout check is blind".
- `screenshots/harness/REQUIRED-DRIVERS` lists drivers every page change must pass (one per line,
  `<driver>.js  # <reason>`). The app repo's `worklist-tools/verify-page.sh` runs them in addition to
  the drivers named on its command line and fails "REQUIRED DRIVER MISSING <name>" when one is not in
  the tree. Never remove a line to make a run pass.
- `test/desktop-layout-coverage.test.mjs` fails when a module in `resources/js/components/` is
  neither opened by a surface in `screenshots/harness/desktop-layout-surfaces.js` (with a scenario in
  the driver) nor exempt there with a reason. A new panel, bar, overlay or grid gets a surface.
- A failure local-main already has goes in the driver's `KNOWN` list with the item that owns it (it
  prints KNOWN, and "stale KNOWN" once fixed). Never add a KNOWN entry for a new branch's failure.
