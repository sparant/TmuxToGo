# Screenshot shot list (item 351)

Every desktop screenshot the README and docs use, with the iPhone Duo captures each one needs. Duo captures were taken 2026-12-08 (rig: DocShotsUITests) and embedded in README.md and docs/*.md as `docs/img/duo-<feature>-<posture>.jpg` (downscaled to 700 px wide; book and flat-landscape shots rotated upright). The README and docs carry no placeholder for a missing shot; the owed list is the last section of this file.

Postures (the five the README describes): `closed` (outer screen), `propped` (partly folded, fold across, top and bottom), `book` (partly folded, fold down the middle), `flat-landscape` and `flat-portrait` (open flat). Capture size: the screen that hosts the app; inner-screen shots are saved in the screen's own portrait orientation, so rotate book shots before use.

## 1. Table

"Desktop file" is under `screenshots/`. "Used by" lists the pages that embed it (R = README.md, N = docs/navigating-windows.md, and so on, spelled out in full below).

| # | Desktop file | What it shows | Feature | Duo capture(s): posture, what to show, final name | Used by |
|---|---|---|---|---|---|
| 1 | sidebar-tree.jpg | All-windows sidebar, every session and window with stoplights and durations | Windows sidebar | propped: sidebar in the bottom panel, all-windows view, `duo-sidebar-propped.png`; book: sidebar in the right panel, `duo-sidebar-book.png` | README.md, docs/navigating-windows.md |
| 2 | sidebar.gif | Sidebar browse: hover previews windows in the terminal, Esc restores | Windows sidebar, hover preview | propped: still of a window previewed in the top half while the sidebar is in the bottom panel, `duo-preview-propped.png` | docs/navigating-windows.md |
| 3 | sidebar-newcmds.jpg | A session with three kinds of new window (+ shell, + secure, + claude) | Sidebar new-window menu | propped: sidebar with the `+` row, `duo-newcmds-propped.png` | docs/navigating-windows.md |
| 4 | toolbar-recents.jpg | Recents bar with five tabs, stoplight dots, attention arrow | Recents | closed portrait: recents strip at the top, `duo-recents-closed.png`; flat-landscape: `duo-recents-flat-landscape.png` | README.md, docs/navigating-windows.md |
| 5 | toolbar-alerts.gif | A tab flashes amber, the arrow flashes for a window with no tab | Alerts | closed: a flashing tab, `duo-alerts-closed.png` | docs/navigating-windows.md |
| 6 | help-overlay.jpg | The help overlay dimming the terminal with notes and arrows | Help overlay | closed: overlay over the side-bar buttons, `duo-help-closed.png`; propped: overlay over the panel, `duo-help-propped.png` | README.md, docs/navigating-windows.md |
| 7 | expose.gif | Exposé mosaic, filter and jump | Exposé | propped: Exposé in the bottom panel (2x3 tiles), `duo-expose-propped.png`; book: `duo-expose-book.png` | README.md, docs/navigating-windows.md |
| 8 | preview-pip.gif | Docked pinned bar plus corner PiP boxes | Pinned windows | book: pins as pages of tiles in the right panel, `duo-pinned-book.png`; flat-landscape: floating pinned bar over the view, `duo-pinned-flat-landscape.png` | README.md, docs/navigating-windows.md |
| 9 | preview-bar-resize.gif | Dragging the docked bar's edge to resize it | Pinned bar resize | flat-landscape: bar docked and resized, `duo-pinbar-resize-flat-landscape.png` | docs/navigating-windows.md |
| 10 | hover-preview.gif | Pointing at a window previews it full size | Hover previews | propped: as 2 (one shared capture) | docs/navigating-windows.md |
| 11 | split-view.gif | Two views side by side | Split views | flat-landscape: two views across the fold, `duo-split-flat-landscape.png` | README.md, docs/navigating-windows.md |
| 12 | split-views.jpg | The split chooser and views | Split views | flat-landscape: the chooser, `duo-splitchooser-flat-landscape.png` | docs/navigating-windows.md |
| 13 | capture-infra.jpg | Exposé tiles painted from the capture cache | Fast switching | none (same as 7) | docs/navigating-windows.md |
| 14 | stoplights.gif | Windows go green, amber, red; tab and arrow flash | Stoplights | closed: strip with all four colours, `duo-stoplights-closed.png` | README.md, docs/stoplights.md |
| 15 | stoplight-duration.jpg | Durations beside each stoplight in the recents strip | Stoplights | closed: strip with durations, same shot as 14 | docs/stoplights.md |
| 16 | state-persistence.gif | A reload re-assembles the views and recents | Saved state | none (a reload has no still); optional book: before and after, `duo-restore-book.png` | docs/view-profiles.md |
| 17 | copy-buffers.gif | Copy buffers list in the sidebar | Copy buffers | book: sidebar's bottom section with buffers, `duo-copy-buffers-book.png` | README.md, docs/copy-capture-find.md |
| 18 | copy-scroll.gif | Copy mode and scroll | Copy and scroll | propped: copy mode on in the top half with NORMAL/COPY button lit, `duo-copymode-propped.png` | docs/copy-capture-find.md |
| 19 | scrollback-reader.jpg | A capture with the find bar and marks in the sidebar | Capture, find, marks | propped: capture on top, sidebar listing it below, `duo-capture-propped.png`; closed: Tools > Find on screen, `duo-find-closed.png` | README.md, docs/copy-capture-find.md |
| 20 | file-transfer.jpg | Save and transfer form | Files | flat-portrait: the sheet, `duo-transfer-flat-portrait.png` | README.md, docs/saving-and-transfers.md |
| 21 | save-file.gif | Saving a pane buffer to a file | Files | flat-portrait: same sheet after saving, same shot as 20 | docs/saving-and-transfers.md |
| 22 | terminal-rendering.jpg | Box drawing, blocks, braille, powerline in three panes | Appearance, rendering | flat-portrait: Settings > Appearance next to the terminal, `duo-appearance-flat-portrait.png`; propped: three panes of glyphs, `duo-rendering-propped.png` | README.md, docs/appearance-and-input.md |
| 23 | keyboard-shortcuts.jpg | The shortcuts overlay | Keyboard | propped: the app keyboard with the key row in the bottom half, `duo-keyboard-propped.png`; book: keyboard across both halves, `duo-keyboard-book.png` | README.md, docs/keyboard-shortcuts.md |
| 24 | connection-spinner.gif | Link light green, orange, red | Connection | closed: status button in the side bar, `duo-link-closed.png` | README.md, docs/connection-and-tmux.md |
| 25 | link-menu.jpg | The link menu with the tmux settings | Connection | closed: the status button's menu, `duo-linkmenu-closed.png` | docs/connection-and-tmux.md |
| 26 | scrollback-menu.jpg | The scrollback form | Scrollback | closed: Tools > Scrollback sheet, `duo-scrollback-closed.png` | docs/connection-and-tmux.md |
| 27 | build-reliability.jpg | The build-id chip | Troubleshooting | none (desktop shortcut only) | docs/troubleshooting.md |

Hero images in the README top: `duo-hero-propped.png` (propped, sidebar in the bottom half, stoplights visible) and `duo-hero-book.png` (book, Exposé in the right half); overview of all postures: `duo-postures-overview.png`.

Totals: 27 desktop screenshots; 33 distinct Duo file names (30 in the table plus the two heroes and the postures overview); desktop shots 10, 13, 15, 21 and 27 reuse another capture or need none, and 16 is optional.

## 2. How to capture

Each capture is a UI test step in the app repo, with the page repo's `tmuxtogo` and a fixture tmux server with realistic windows (stoplights in all four states, durations, three sessions), as the existing UI tests use.

- Pose first, from the runner: XCUITest cannot fold or rotate the Duo (`XCUIDevice.orientation` does nothing). Use `ios duo closed|half|open|orient <o>` under one `ios hold` lease, or the UI-test control helper's `/pose?orient=...&fold=...`, which calls the same tool. Never rotate while partly folded: go through closed (`duo-plan.sh` does it).
- Posture to command: closed = `duo closed`; propped = `duo orient landscape-left` while closed, then `duo half`; book = `duo orient portrait` while closed, then `duo half`; flat-landscape = `duo open` (device portrait); flat-portrait = `duo closed`, `duo orient landscape-left`, `duo open`. `ios duo reset` at the end, on failure too.
- Save with `shot("<name>")` (`UITestCase.shot`, attaches the screenshot and writes it to the run's folder) using the final file name without the folder; a runner script copies the files into `docs/img/`. Shots come from the screen that hosts the app (`appScreen`), not `XCUIScreen.main`.
- Drive the app into the state with the `--ttg-view` launch argument (a named view description, such as `split.lastUsed`) or the `debug.view.step` steps (`pick:expose`, `pressSplitToggle`, ...), so every capture is reproducible.

## 3. Proposed capture test class (not written yet)

`TmuxToGoUITests/DocShotsUITests.swift`, a subclass of `UITestCase`, one test method per posture (five), each posing once and capturing every feature that makes sense in that posture:

- `testDocShotsClosed`: recents, stoplights, alerts, help, link, linkmenu, scrollback, find.
- `testDocShotsPropped`: sidebar, newcmds, preview, expose, help, capture, copymode, keyboard, rendering, hero.
- `testDocShotsBook`: sidebar, expose, pinned, copy-buffers, keyboard, restore, hero.
- `testDocShotsFlatLandscape`: recents, pinned, pinbar-resize, split, splitchooser.
- `testDocShotsFlatPortrait`: transfer, appearance.

It reads a table of (file name, view description, steps) so a new capture is one row, skips unless an environment flag (a build setting, as the other opt-in tests use) asks for doc shots so it never slows the regular suite, and writes to the run folder; a small script then copies the files to `docs/img/` in the page repo and runs `scripts/readme-check.sh`. The overview image is composed afterwards from the five postures.

## 4. Which page references which image (after captures)

- README.md: hero (propped, book), postures overview, and one Duo image per "What you can do" block as listed in the table (`<!-- duo: ... -->` comments).
- docs/iphone-app.md: postures overview.
- Feature docs: the Duo capture next to its desktop screenshot, as in the table's last column.

## 5. Desktop refresh status (2026-12-08, from page commit efce6d9, ex trial/next, now on local-main)

Refreshed with the harness (`run.sh`, `DRIVER=driver-features.js`, `run-gifs.sh`): rows 1-5, 7-16, 18-20, 22-27 (24 files).

Needs manual capture (or a driver fix), old file kept:
- Row 6 `help-overlay.jpg`: no driver takes it. Show: the hold-Ctrl+Alt help overlay on the 220x50 staged session, terminal dimmed, recents strip outlined, arrows from notes to the options menu, stoplight, time in state, the tab and its hover x, plus the pinned bar Float/Mount control.
- Row 17 `copy-buffers.gif`: scene `copy-buffers` in `driver-gifs.js` fails on the current UI (`tmuxtogo-sidebar h3.clip-h` is not visible, so the hover never happens). Fix the driver (open the Copy buffers section first), then `SCENES=copy-buffers run-gifs.sh`.
- Row 21 `save-file.gif`: scene `save-file` fails (the "Save all" button stays disabled; the save form flow changed). Fix the driver, then `SCENES=save-file`.

## 6. Duo shots still owed (2026-12-08)

Embed each next to its desktop screenshot when taken (see DUO-SHOTS-RIG-LIMITS.md for why the rig cannot):
- duo-stoplights-closed (stoplight colours and durations; also serves rows 14 and 15): README stoplights block, docs/stoplights.md.
- duo-preview-propped (hover preview, rows 2 and 10), duo-newcmds-propped (row 3), duo-alerts-closed (row 5), duo-help-closed and duo-help-propped (row 6, help overlay; a driver gap too): docs/navigating-windows.md.
- duo-split-flat-landscape and duo-splitchooser-flat-landscape (rows 11, 12): README split block, docs/navigating-windows.md.
- duo-capture-propped (capture on top, sidebar below): README and docs/copy-capture-find.md use duo-find-closed and duo-copymode-propped instead.
- duo-appearance-flat-portrait and a usable duo-rendering-propped (the one taken shows escaped `\uXXXX` text instead of glyphs, so it is left out): docs/appearance-and-input.md. The README appearance block shows duo-settings-first-closed instead.
- duo-scrollback-closed (row 26): docs/connection-and-tmux.md. Transfer-files sheet (row 20): the transfer shot taken is the Save Buffer sheet.
- Not embedded though present: duo-lastused-*, duo-keynav-*, duo-sequences-*, duo-workqueue-*, duo-settings-first-flat-portrait, duo-find-flat-landscape (shows a "Signing in" spinner), duo-pinbar-flat-portrait, duo-expose-flat-*, duo-keyboard-closed/flat-*, duo-pinned-flat-portrait, duo-recents-flat-portrait; duo-restore-book (row 16) not scripted.

## 7. Images now in docs/img (2026-12-08, DocShots run r5, plain-ASCII sample text; 760 px high, book and flat-landscape upright)

- duo-copy-buffers-book.jpg: book; copy buffers list in the sidebar
- duo-copymode-propped.jpg: propped; tmux copy mode with the capture
- duo-expose-book.jpg: book; Exposé mosaic of window tiles
- duo-expose-closed.jpg: closed (outer screen); Exposé mosaic of window tiles
- duo-expose-flat-landscape.jpg: open flat, landscape; Exposé mosaic of window tiles
- duo-expose-flat-portrait.jpg: open flat, portrait; Exposé mosaic of window tiles
- duo-expose-propped.jpg: propped; Exposé mosaic of window tiles
- duo-find-closed.jpg: closed (outer screen); Find with highlights in captures
- duo-hero-book.jpg: book; hero view: terminal with recents, sidebar and buttons
- duo-hero-closed.jpg: closed (outer screen); hero view: terminal with recents, sidebar and buttons
- duo-hero-flat-landscape.jpg: open flat, landscape; hero view: terminal with recents, sidebar and buttons
- duo-hero-flat-portrait.jpg: open flat, portrait; hero view: terminal with recents, sidebar and buttons
- duo-hero-propped.jpg: propped; hero view: terminal with recents, sidebar and buttons
- duo-keyboard-book.jpg: book; app keyboard with its key row
- duo-keyboard-closed.jpg: closed (outer screen); app keyboard with its key row
- duo-keyboard-flat-landscape.jpg: open flat, landscape; app keyboard with its key row
- duo-keyboard-flat-portrait.jpg: open flat, portrait; app keyboard with its key row
- duo-keyboard-propped.jpg: propped; app keyboard with its key row
- duo-linkmenu-closed.jpg: closed (outer screen); status button link menu with tmux settings
- duo-pinbar-flat-landscape.jpg: open flat, landscape; docked pinned bar
- duo-pinbar-flat-portrait.jpg: open flat, portrait; docked pinned bar
- duo-pinned-book.jpg: book; pinned windows
- duo-pinned-closed.jpg: closed (outer screen); pinned windows
- duo-pinned-flat-landscape.jpg: open flat, landscape; pinned windows
- duo-pinned-flat-portrait.jpg: open flat, portrait; pinned windows
- duo-pinned-propped.jpg: propped; pinned windows
- duo-sidebar-book.jpg: book; windows sidebar, all sessions and windows
- duo-sidebar-closed.jpg: closed (outer screen); windows sidebar, all sessions and windows
- duo-sidebar-flat-landscape.jpg: open flat, landscape; windows sidebar, all sessions and windows
- duo-sidebar-flat-portrait.jpg: open flat, portrait; windows sidebar, all sessions and windows
- duo-sidebar-propped.jpg: propped; windows sidebar, all sessions and windows

Gallery tiles (450x300) in docs/img/grid: duo-closed, duo-propped, duo-flat, duo-book (from the heroes) and four desktop tiles.
