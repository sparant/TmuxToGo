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
3. **Exception**: copy mode makes the pane monospace (until step 5: then only rectangle selection,
   with a glide); the screen-wide gate switch (off).

In the layer: a pinned text run and the runs flowing after it are one span (a chain); pinned
drawing/art runs are drawn cell by cell at their cells. Removed with the simplification: table
delimiters, art/diagram regions, centred labels, character alignment, the structural-vs-quoted
drawing test, the sentence double space, list-marker splits, the squeeze. Visible losses: box labels
left (after the border) instead of centred; `1. Drawing…` marker-line text flows; a markdown table's
inner `|` flow unless lined up; the rule's last `─` follows its label; `( o.o )` friendly font.
Before/after screenshots: `.scratch-prose/before-simplify/` and `.scratch-prose/after-simplify/`
(`prose-fixtures-smart.png`, `prose-compare-*.png`).

- **The cursor is drawn at the drawn character** (step 2 of this round, plan step 5): the cursor
  never changes how a row is classified (the interim "cursor's run is monospace" rule is gone). On a
  prose run, xterm's own cursor cell is moved (CSS variables on its row: offset, drawn width, a
  compensating margin so later cells keep their place) onto the character as the layer drew it
  (a DOM Range over the drawn text); past the text it sits after the last drawn character + the
  remaining cells × the friendly font's space advance. Its look stays xterm's: block/bar/underline,
  blink, the unfocused outline. On a monospace cell it stays at its cell. Typing `word␣␣` then `x`
  never changes the line's font or run positions (driver). Rows in an active selection are
  monospace (phase-1 rule, until step 4); copy mode → the pane monospace (until step 5).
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
- Next, in order: phase 2 mouse reverse translation (plan "Mouse"), layer-drawn backgrounds and
  selection highlight (then drop "selected rows go monospace"), copy mode stays prose (only rectangle
  selection mono, with a ~150 ms glide; `#{rectangle_toggle}` via the pane subscription, no
  run-shell), then Markdown marks (plan "Markdown marks", phase 5).

## Results

- `node --test test/`: 2025 pass, 0 fail (prose-classify: 12 tests on the three rules).
- `verify-prose-font.js`: ALL PASS (119 checks) at 7afe81e.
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
- Tests: `test/prose-classify.test.mjs`, `test/prose-mode.test.mjs`, fixtures in `test/fixtures/`
  (claude-bottom, numbered-list, diagrams).
- Drivers: `screenshots/harness/verify-prose-font.js` (fixture `fixtures/claude-fullscreen.raw`:
  Claude Code 2.1.336 fullscreen output recorded against a local API stub), `verify-desktop-layout.js`
  (Smart on/off per size; `PROSE=1` runs it all in Smart).
