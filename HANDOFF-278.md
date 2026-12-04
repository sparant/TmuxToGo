# Handoff: item 278 phase 1 — prose font, desktop prototype

Plan: `/workspace/webtmux-ios/plan-prose-font.md`. Branch `feat/prose-font-278` (from
integ/wave16-page bcf940e, with fix/app-detect-container-279 merged in), worktree
`/workspace/webtmux-278`. Not merged into an integration branch, not pushed.

## Try it (this build)

1. On the host: `bash ~/Projects/scripts/webtmux-docker/rebuild-host-webtmux.sh --ref feat/prose-font-278`
2. Open webtmux on the desktop and switch Smart text on, any of:
   - **⌃⌥T** (Ctrl+Option+T on a Mac); again for Monospace;
   - ⋯ Tools → **Aa**;
   - 🖱 menu → text: **Smart**;
   - `http://<host>:8090/?prose=1` (that page load only; `?prose=0` to compare).
3. **Debug readout**: `?prose=debug` (Smart + readout) or **⌃⌥⇧T**. Top right: the pane's program
   (`program: claude (app key via pane_title)`), `command:` (tmux's pane_current_command), whether
   it counts as a prose program, the screen gate's state, and the pane's alternate screen / mouse /
   copy mode. At the end of every row: `prose N` (N prose runs) and the notes for that row —
   `drawing`, `table`, `art`, `diagram`, `right-anchored`, `cursor` — or why the row is all
   monospace (`gate: …`, `selection`, `blank`). If something looks wrong, send what it says.
4. **The screen-wide gate is OFF in this build** (the user is evaluating without it): the alternate
   screen and mouse do not make a pane monospace; only copy mode does. Turn it on for a page with
   `?prose-gate=1` (or `proseMode.setGate(true)` in the console, stored per browser); `?prose-gate=0`
   off.
5. Things to look at: fullscreen Claude (inline and fullscreen), its agents table at the bottom,
   `git log`, `ls -l`, `tree`, a box diagram, a compiler error, htop/man (alternate screen).

## How a line is drawn: three rules (user, 2026-12-03 — "an easy to understand heuristic")

1. **Which font**: drawing characters (box, blocks, geometric shapes ▶●◯, braille, Nerd Font, wide
   CJK/emoji) and art-like runs (>30% punctuation) are monospace glyphs; the rest the friendly font.
2. **Where it sits**: runs are cut at gaps of 2+ spaces and where the font changes (each border is its
   own run). A run is **pinned** to its cell when it begins the line's text, its start or end lines up
   with a run start/end on the line above or below, or it follows a 4+ space gap; pinned by its end
   only it is **right-anchored** (also the line's last run in the right half near the right edge).
   Every other run **flows** after the run before it (gaps as friendly spaces); a quoted `─` or
   `│ text │` in a sentence lines up with nothing, so it flows inline in the terminal font. A run too
   wide for its cells is monospace (no squeeze).
3. **Exceptions (monospace)**: **what is being typed** — inside a frame (rule lines, 60%+ box
   drawing, within 30 rows above and below the cursor) the frame's interior (Claude's input box);
   otherwise the cursor's input line and the rows it wraps onto (a filled last cell continues),
   never the output above (user, 2026-12-03: the first "up to a blank line" block swallowed a
   docker build's output); copy mode makes the pane monospace (until step 5: then only rectangle
   selection, with a glide); the screen-wide gate switch (off).

In the layer: a pinned text run and the runs flowing after it are one span (a chain); pinned
drawing/art runs are drawn cell by cell at their cells. Removed with the simplification: table
delimiters, art/diagram regions, centred labels, character alignment, the structural-vs-quoted
drawing test, the sentence double space, list-marker splits, the squeeze. Visible losses: box labels
left (after the border) instead of centred; `1. Drawing…` marker-line text flows; a markdown table's
inner `|` flow unless lined up; the rule's last `─` follows its label; `( o.o )` friendly font.
Before/after screenshots: `.scratch-prose/before-simplify/` and `.scratch-prose/after-simplify/`
(`prose-fixtures-smart.png`, `prose-compare-*.png`).

- **The cursor is xterm's**: the block being typed in is monospace (rule 3), so xterm draws the
  cursor and the typed text as always. (e857e3e's layer-drawn cursor was tried on the host and
  dropped: "the heuristic … still leaves it jumping".) Rows in an active selection are monospace
  (phase-1 rule, until step 4); copy mode → the pane monospace (until step 5).
- **Colours are xterm's own**: the layer reads each cell's colour from the span xterm drew it in
  (theme, bold-as-bright, dim, inverse, minimum contrast); glyphs are hidden with
  `-webkit-text-fill-color`, which leaves `color` readable. A run is cut where the cell background
  changes, so text on a background starts in its box.
- **Split tmux panes** are classified per pane, each with its own gate.
- Off (Monospace) removes the layer and the hidden-glyph class at once; Monospace draws exactly as
  before.

## Trial history

- **Trial 1, "Smart text is leaving Claude UI unchanged"**: cause was program detection — Claude runs
  in docker, so the app key was `docker` and the gate's prose-program exception never applied (the
  driver reproduces it with Claude's real fullscreen output under a process named `docker`). Fixed
  by item 279 (detection via the pane title, merged here) and by the gate now being off by default.
- **Trial 2, "nothing over the black background" (cream)**: the layer drew raw colours; now it reads
  xterm's own (exact match checked on cream and soft: default-on-black, inverse, bold, dim).
- **User decisions** since: per-run classification, which gaps anchor, right/centre anchoring,
  diagram regions, the gate as a switch; the phase-2 mouse plan below.

## This round (commits, newest last; each can be redeployed on its own)

- e8c7f85 quoted drawing characters flow inline (superseded in form by 7afe81e, same result).
- e857e3e the layer places xterm's cursor at the drawn character; typing never flips the font.
- 7afe81e the classifier is three rules (above); plan rewritten (webtmux-ios 1e93e86).
- 6aae03c rule 3 gains the block being typed in; the layer-drawn cursor is removed.
- 4cfc835 prose-classify.js points at the standing design `/workspace/webtmux-ios/DESIGN-prose-font.md`
  (update it in the same commit as any behaviour change; new decisions also go in the plan's log).
- (next commit) what is being typed = frame interior or input line + wrapped rows.
- verify-page at 4cfc835 (`v278b-vp4`, clone `.scratch-prose/vp-s4`): node 2026/0, prose-font,
  term-look, chrome-themes ALL PASS, mousemode 40/40, desktop-layout 255/255; go and find-highlights
  (2 list-scroll checks) failed only while other driver runs shared the machine — re-run alone: go
  rc=0, find-highlights 16/16. e67b4e9 (frame/wrapped typing block): node 2026/0, prose-font ALL PASS
  (116); its own verify-page not run yet.

## Round 3 (2026-12-03, this session): commits, newest last

- 36626a6 **A. mouse reverse translation** (`resources/js/prose-mouse.js` pure + `test/prose-mouse.test.mjs`;
  `ProseLayer._translate`/`_knots`): real mouse events over prose rows are replaced at the window (capture) by the
  same event at the drawn character's cell (same fraction across). Only `isTrusted` events (the unit's own
  re-dispatches already carry cells). xterm accepts the re-dispatched events (no `terminal.select` fallback needed).
  Driver: real drag selects exactly the drawn letters, dblclick the drawn word, SGR mouse reports give the drawn
  character's cell. verify-page (`v278c-vpa`, clone `.scratch-prose/vp-a`): node 2031/0, go ok, prose-font,
  term-look, chrome-themes ALL PASS, mousemode 40/40, find-highlights 16/16, capture-selection 27/27,
  desktop-layout 255/255.
- 4a17869 **B. layer-drawn backgrounds / selection / link underline** (`_underlay`, `_selectionColour`,
  `_clipSelection`, `_observe`, `_xtermStyles` → {color, bg, under(style)}): xterm's spans on hidden rows get
  `opacity:0` (computed colours stay readable); boxes at the drawn letters via `drawnXAt(knots)`; xterm's
  `.xterm-selection` clip-pathed to mono rows; a MutationObserver redraws on link-hover row rebuilds (skipped
  during onRender). The selection rule in `screenPlan` and the bg-change chain cut are gone. Note: the light-theme
  bg check in the driver meets a row-wide `xterm-decoration-top` band (a reader-view mark?) on row 0, so it only
  checks coverage there; the strict per-stretch hug is checked by the selection highlight check. OSC 8 hover does
  not change xterm's underline in this build; the link check uses a registered link provider. verify-page
  (`v278c-vpb`, `.scratch-prose/vp-b`): all of the above plus selection-reflow 24/24, top-edge-select 6/6 PASS.
- b539c65 **Rule 2 per column** (coordinator, user-approved): see DESIGN rule 2. Sharpened while building (in the
  plan's log): the overlapping run sharing start/end is preferred; for text a longer monospace run (==== / ────)
  ends the walk (else the docker title line went right by coincidence through the rules); ties go by start, so
  **MEM % is left-anchored — the user's list said right: open question** (tie-break by end would flip
  `name   value / other  thing` and justified first runs). Driver: docker-usage 78 runs on their cells; markdown
  table's closing `|` is now pinned left (tie with the next row's) instead of right. prose-font driver ALL PASS
  (128 checks); verify-page for b539c65 not run yet.

## Round 4 (2026-12-03): commits, newest last (page repo; DESIGN/plan commits in webtmux-ios)

- 9dc2ef3 **Fixture manifest suite**: `test/fixtures/prose-fixtures.json` (9 entries: claude-bottom, numbered-list,
  diagrams, docker-usage, dua, claude-limits, prose-chance, docker-build, claude-fullscreen.raw) with origin and
  expectations as data; `test/prose-fixtures.test.mjs` checks them and fails on a fixture without an entry / an entry
  without a file (proved on a temp copy); the driver renders every fixture at the user's width, checks runs/cells
  ±1 px, gallery `.scratch-prose/gallery/index.html`. (webtmux-ios 9b5284a: DESIGN case table names each fixture.)
  Open question for the user: docker's build line ends in `/var/` (truncated); if it filled the pane's last cell it
  counts as wrapped onto the prompt below (typing block); the fixture assumes width 166; DESIGN known limit.
- 2743bfd **Cut at a column's single space**: guard sharpened to a **3+** gap (a sentence's double space put a column
  under a wrapped word in prose-chance); art is not cut (diagrams' ASCII box row). (webtmux-ios 9c01bc9.)
- b1cb53c **dua sharpenings**: mark columns (`cutAtMarks`: not letter/digit/drawing, spaces both sides, same char
  in one column 3+ lines; side effect: docker-usage's NET I/O `/` where it repeats 3+ rows), frame edges
  (`isFrameEdge`: text runs on a corner-to-corner line are mono 'edge', borders stay separate runs), column vote
  first (already so). (webtmux-ios 7b052ed.)
- ba618a3 + webtmux-ios 52e3580 **DESIGN rule list consolidated** (comment/doc only; "stands apart" clause; "How it's
  detected" note).
- Tie rule kept: ties go by the start (MEM % left-anchored; values are header-wide so it looks the same) — tell the user.
- Results: node 2045/0; verify-prose-font ALL PASS (156 checks); verify-page v278d-vp1 (9dc2ef3), v278d-vp2
  (2743bfd): prose-font, term-look, chrome-themes ALL PASS, mousemode 40/40, find-highlights 16/16,
  capture-selection 27/27, selection-reflow 24/24, top-edge-select 6/6, copy-tap 22/22, copypeek 43/43,
  touch-copy 28/28, desktop-layout 255/255. v278d-vp3 (b1cb53c): the same, all pass (node 2045/0). ba618a3 is comment-only.

## Exact next steps (in order; each its own commit)

1. **C. copy mode stays prose** (coordinator brief): drop `copyMode` from `screenGate` (prose-classify.js) and from
   `_prosePlan`'s gateOf (terminal-unit.js ~l.431; keep `copy` in info for the readout); add `#{rectangle_toggle}`
   to the Go pane rows: `pkg/tmux/controller.go` `panesFormat` (insert after `#{alternate_on}`, `panesFields` 14→15,
   shift parse indices; title stays last), `Pane.RectSelect bool json:"rectSelect"` in `pkg/tmux/types.go` next to
   `AltScreen` (l.211), `layout.ActivePaneRectSelect` next to `ActivePaneAltScreen` (controller.go ~l.810, types.go
   l.52), the `wt-panes` subscription string in `pkg/tmux/events.go` l.253 (append `#{rectangle_toggle}` so a toggle
   refreshes the layout; never run-shell over the attached client, item 242); fix `pkg/tmux/rows_test.go`
   TestParsePaneRows (add the field). Gate only on it (`rectSelect` → mono, reason 'rectangle selection'). Glide:
   CSS transform transition ~150 ms on `.wt-prose-run` from drawn x to cell x when the gate turns on; instant under
   `prefers-reduced-motion`. The typing block does not apply while copy mode is on (no typing happens in copy mode;
   pass `cursor: null` to screenPlan when `inCopyMode || activePaneInMode`) — state it in DESIGN rule 3 + log. The
   copy-mode cursor on prose rows: xterm's `.xterm-cursor` span stays visible at its cell; draw it in `_underlay`
   at the drawn letter and hide xterm's there. Driver: click-drag into copy mode with `steps: 8` (mouseSection's
   drag uses one move only because copy mode still gates the pane), glyph under the pointer unmoved (rect before /
   after), rectangle selection (`send-keys -X rectangle-toggle`) turns the rows monospace. Update the driver's
   checks that expect copy mode → monospace. DESIGN: drop the "(Phase 2, being built…)" notes; case table rows.
2. **D. Markdown marks** as DESIGN "Markdown marks" says (`?prose-md=0/1`, Terminal > Markdown marks, tint via
   `_underlay` boxes); add a markdown fixture to the manifest first.

Helpers: `/tmp/claude-1000/-workspace/11148420-d0e0-4130-b144-a1dbccaaa7b8/scratchpad/one-driver.sh <driver>...`
(mirrors resources/js → bindata, builds, runs drivers on the worktree; may be gone after a reboot — it is the
verify-page.sh build + driver lines). verify-page on a frozen clone: `git clone -q /workspace/webtmux-278
.scratch-prose/vp-X`, then verify-page.sh on it, alone on the machine (scratchpad `vp278.sh <clone-name>` does both,
with the copy-mode drivers verify-copy-tap/copypeek/touch-copy).

## Results

- `node --test test/`: 2026 pass, 0 fail (prose-classify: 13 tests on the three rules).
- `verify-prose-font.js`: ALL PASS (116 checks) with the typing block.
- verify-page at e8c7f85: node, go, build, prose-font, term-look, chrome-themes ALL PASS; mousemode
  40/40, find-highlights 16/16, desktop-layout 255/255.

## Known limits

- Desktop page only; the phone app shows neither the setting nor the tray button (phase 4).
- The choice is per browser (localStorage), not yet in the view profile.
- Selection is the phase-1 rule (selected rows monospace); clicks land on the cell under the pointer,
  not the character drawn there (phase 2).
- Split panes are placed from the screen's top-left; with tmux's status line at the top, pane rows
  are off by one.
- In the Linux verify container bold prose looks regular (its system font has no bold face); the CSS
  weight is 700.
- Thresholds (30% art, 4-space wide gap, 3-cell right edge) are first guesses for tuning.

## Phase 2 (mouse: reverse translation, user 2026-12-03 — plan step 6)

"When the mouse is hovering over some text, figure out what monospace cell that would have been
and send that translation to the underlying xterm." The layer intercepts pointer events on prose
rows (move, down, up, click, double/triple click; wheel unchanged), maps the pointer to the
character drawn there from its own run measurements, and re-dispatches the event to xterm with
clientX/Y at that character's cell centre; monospace rows pass through. Character-exact selection
and copy, correct program mouse reports (fullscreen Claude), xterm's double/triple click. The layer
draws the selection highlight and link-hover underline on prose rows and hides xterm's there; the
phase-1 selection rule goes. First prove xterm accepts the re-dispatched events (a real drag in a
driver); fallback `terminal.select`. Word snapping optional (phone). Not started.

## Phase 2, part 2 (copy mode stays prose, user 2026-12-03 — plan step 5)

"A click-drag automatically goes to copy mode; that auto-go-to-copy-mode isn't compatible if what's
under the mouse before the transition is different." So: (a) the mouse reverse translation above;
(b) the layer draws cell backgrounds under prose runs itself, per drawn character advance, hiding
xterm's cell backgrounds on those runs (tmux's copy-mode cursor, selection and search matches are
cell backgrounds; also less highlights, coloured status lines, inverse text); (c) the layer draws
the cursor on prose runs (removing the cursor-run rule); then the copy-mode gate goes, and only
tmux's rectangle selection keeps the pane monospace (`#{rectangle_toggle}` via the existing
wt-panes subscription, no run-shell). Driver: enter copy mode by click-drag on a prose line — the
glyph under the pointer does not move at the transition (its rect before/after), the copy-mode
cursor and selection backgrounds hug the drawn letters, rectangle selection turns monospace.
Not started.

## Files

- `resources/js/prose-classify.js` (pure: runs, anchors, art, diagrams, gate, panes),
  `resources/js/prose-layer.js` (the layer, xterm's colours, debug readout), `resources/js/prose-mode.js`
  (switch, URL flags, gate, debug); wiring in `terminal-unit.js` (`_prosePlan`), `split-manager.js`
  (⌃⌥T, ⌃⌥⇧T), `components/toolbar.js` (tray Aa, 🖱 rows), `settings/terminal.js` (`terminal.text`),
  `settings/tools.js` (`tools.proseText`, tray only), `components/shortcuts-overlay.js`; mirrored to
  `bindata/static/js`.
- Go: `#{alternate_on}` in the pane rows and layout (`activePaneAltScreen`), the wt-panes
  subscription (with 279's title key).
- Tests: `test/prose-classify.test.mjs`, `test/prose-mode.test.mjs`, `test/prose-fixtures.test.mjs`, fixtures and
  their manifest `test/fixtures/prose-fixtures.json` (new user examples go there before any rule change).
- Drivers: `screenshots/harness/verify-prose-font.js` (fixture `fixtures/claude-fullscreen.raw`:
  Claude Code 2.1.336 fullscreen output recorded against a local API stub), `verify-desktop-layout.js`
  (Smart on/off per size; `PROSE=1` runs it all in Smart).
