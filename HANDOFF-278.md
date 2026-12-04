# Handoff: item 278 phase 1 — prose font, desktop prototype

Plan: `/workspace/webtmux-ios/plan-prose-font.md`. Branch `feat/prose-font-278` (from
integ/wave16-page bcf940e), worktree `/workspace/webtmux-278`. Not merged, not pushed.

## Trial 1 (host, 2026-12-03): "Smart text is leaving Claude UI unchanged" — cause and fix

**Cause: program detection.** The user runs Claude Code's fullscreen renderer (alternate screen +
mouse) inside docker. The gate correctly read the pane's own flags from the server
(`activePaneAltScreen`, `activePaneMouse` = tmux's `#{alternate_on}` / `#{mouse_any_flag}`, never
xterm's client-side modes), found alt+mouse on, and then asked "is this a prose program?" — the
server's app key for a dockerised Claude is `docker` (or the wrapper's name), and
`#{pane_current_command}` is `docker`, so the exception never applied and the whole screen was
gated monospace. Reproduced in the driver: the same real fullscreen-Claude screen under a process
named `docker` is gated (`gate: full-screen program`, app `docker`), under `claude` it draws prose.
The user's own trial with the gate removed (trial/prose-no-screen-gate) confirms it. The app key
itself is fixed in item 279 (pane title / container-aware detection); 278 consumes the app key and
shows it, with its source when the server sends one, in the debug readout.

Fixed here as well, found on the same real capture:
- **Frames inside fullscreen Claude.** Drawing glyphs (box, blocks, braille, Nerd Font) are now drawn
  monospace cell by cell and count as spaces for classification: a frame line alone is a separator,
  a box's side borders leave the text inside prose, the logo row's text is prose with the logo cells
  monospace, and a box-drawn table (a bar between pieces of text) stays monospace.
- **Split tmux panes** are classified per pane (each pane its own region and gate, from the layout's
  pane rectangles); only a window that does not fit the screen (cropped/panned) is all monospace.
- **Colours are xterm's own (user decision, trial 2: "nothing over the black background").** The
  layer no longer resolves colours: xterm still builds every row's spans, so the layer reads each
  cell's colour from the span xterm drew it in (theme, bold-as-bright, dim, inverse,
  minimumContrastRatio). The glyphs are hidden with `-webkit-text-fill-color: transparent`, which
  leaves the span's `color` readable. The driver compares exactly, on cream and soft: default text on
  an ANSI-black cell, inverse, bold and dim are identical to xterm's span colours, and cream's
  dark-on-black text is readable (5.1:1). A run is also cut where the cell background changes, so
  text on a coloured or inverse background starts on its first cell, inside its box.
- **Debug readout**: `?prose=debug` (Smart + readout) or **⌃⌥⇧T**. Top right: `program: <app key>
  (app key[ via <source>]) · command: <pane_current_command> → prose program / not`, and `pane %N:
  alternate screen yes/no · mouse yes/no · copy mode yes/no · panes N`. At the end of every row:
  `prose N` or why not — `gate: full-screen program | program takes the mouse | copy mode`,
  `block: drawing | table | columns | punct | wide | rule`, `cursor`, `selection`, `blank`.
  **Please send what it says on the host** for a Claude window that stays monospace.

How the capture was made: Claude Code 2.1.336 with `tui: "fullscreen"` in a temporary
`CLAUDE_CONFIG_DIR`, `ANTHROPIC_BASE_URL` pointed at a local Messages-API stub with a canned answer,
recorded with `script` at 110x36 → `screenshots/harness/fixtures/claude-fullscreen.raw`.

## What works

- **Terminal > Text: Monospace / Smart** (default Monospace). Monospace is exactly the old drawing:
  the layer draws nothing and hides nothing (the driver checks there are no layer rows and no hidden
  rows).
- **Smart**: prose rows are drawn in the system UI font (`system-ui, -apple-system, …`, tabular
  figures) by a layer over xterm's DOM rows (`resources/js/prose-layer.js`). xterm keeps the cells,
  backgrounds, cursor, selection, links, mouse and copy; on a prose row only its glyph colour is made
  transparent. The layer reads characters, colours (palette, 256, true colour, inverse, bold-bright),
  bold, italic, underline, strikethrough and dim from xterm's buffer.
- **Anchored runs**: a row splits at gaps of 2+ spaces (not a typist's double space after a sentence
  end), after the indentation and after a leading list marker (`⏺`, `⎿`, `-`, `12.`, `>` …). Each run
  starts at its column × cell width (driver: every run's left edge within 1 px). A run wider than its
  cells is squeezed by up to 12%, else drawn in the terminal font one cell at a time (this is what
  happens to `⎿`, which is wider than a cell in the system font).
- **Stays monospace**: blocks with box drawing, block elements, braille, Powerline/Nerd private-use
  glyphs, wide characters; ASCII/markdown tables; columns shared by two rows (`ls -l`, `git status`,
  `ps`); dense punctuation (progress bars, ASCII art); horizontal rules (they also split blocks, so
  Claude's input-box rules do not pull the prose above them into monospace). The run holding the
  cursor (incl. just after a prompt) is monospace; the cursor cell is xterm's own.
- **Screen-wide gate** (`prose-classify.js screenGate`): copy mode → all monospace; the active pane on
  the alternate screen or asking for the mouse → all monospace, unless its program is a prose program
  (Claude, Codex, Gemini: the server's app key from item 195 first, else the pane command — the name or
  Claude Code's version-named process). The server now sends `#{alternate_on}` for the active pane
  (`layout.activePaneAltScreen`, pkg/tmux), and watches it and `mouse_any_flag` in the `wt-panes`
  subscription so a change arrives within about a second.
- **Phase-1 selection rule**: rows inside an active selection go back to monospace; copying is
  always xterm's own text (driver: a copied prose line equals the buffer line).
- **Off at once**: switching to Monospace removes the layer and the hidden-glyph class synchronously.
- **The switch**: the 🖱 menu ("text (⌃⌥T): Monospace / Smart"), the settings registry entry
  `terminal.text` (desktop page only: `present()` is false under a native host), the ⋯ tools tray
  button **Aa** (shown "on" while Smart), the chord **⌃⌥T** (in the shortcuts list), and the URL flag
  `?prose=1` / `?prose=0` (overrides the stored choice for that page load). With WebGL on, Smart is
  disabled and the setting/menu say why.

## Try it

1. On the host: `bash ~/Projects/scripts/webtmux-docker/rebuild-host-webtmux.sh --ref feat/prose-font-278`
2. Open webtmux on the desktop, then any one of:
   - press **⌃⌥T** (Ctrl+Option+T on a Mac) — press again for Monospace;
   - ⋯ tools → **Aa**;
   - 🖱 menu → text: **Smart**;
   - open the page as `http://<host>:8090/?prose=1` (just that page load; `?prose=0` to compare).
   - `?prose=debug` (or ⌃⌥⇧T) for the readout of why each row is drawn as it is.
3. Good things to look at: Claude's answers (inline renderer), `git log`, a compiler error, `man ls`
   (alternate screen → stays monospace), `ls -l` (stays monospace), htop (stays monospace).

## Known limits (phase 1)

- Desktop page only; the phone app shows neither the setting nor the tray button (phase 4).
- The choice is per browser (localStorage), not yet in the view profile.
- Split tmux panes: classified per pane, placed from the screen's top-left; with tmux's status line
  at the TOP the pane rows are off by one (cosmetic). A cropped/panned window is all monospace.
- Dockerised Claude is gated until item 279's app key lands (the readout shows `program: docker`).
- Selection is the temporary rule (selected rows monospace); no word snapping, no pointer mapping
  through the layer, no mouse translation for fullscreen Claude (steps 5–6, phase 2).
- Inside a prose run, proportional glyphs drift from the cells by design; a click lands on the cell
  under the pointer, not the character drawn there (phase 2).
- Classification is heuristic; misclassification is cosmetic only (cells and copy unchanged).
  Thresholds (30% punctuation, 12% squeeze, the columns rule) are for phase 3 tuning.
- In the Linux verify container the system font has no visible bold face, so bold prose looks
  regular in the screenshots; the CSS weight is 700 (checked) and SF / Segoe draw it bold.
- Layout pushes are needed for the alt-screen/mouse gate: a program entering the alternate screen
  shows prose for up to ~1 s until the next push.

## Phase 2 needs (mouse: reverse translation, user 2026-12-03 — plan step 6)

"When the mouse is hovering over some text, figure out what monospace cell that would have been
and send that translation to the underlying xterm." The layer intercepts every pointer event on
prose rows (move, down, up, click, double/triple click; wheel unchanged), maps the pointer to the
character drawn there from its own run measurements (DOM ranges of its run spans), and re-dispatches
the event to xterm with clientX/Y at that character's cell centre; monospace rows pass through. That
gives character-exact selection and copy, correct mouse reports for programs that asked for them
(fullscreen Claude), and xterm's double/triple click. The layer draws the selection highlight and
link-hover underline on prose rows (hugging the drawn letters) and hides xterm's cell-shaped ones
there; the phase-1 rule (selected rows monospace) goes. First prove xterm accepts the re-dispatched
synthetic events with a real drag in a driver; fallback: `terminal.select` with the translated cells.
Word snapping is optional (phone, phase 4). Not started in this branch. Then per-pane classification
for split tmux panes, the per-program override setting, and moving the choice into the view profile.

## Files

- `resources/js/prose-classify.js` (pure algorithm), `resources/js/prose-layer.js` (the layer),
  `resources/js/prose-mode.js` (the switch + URL flag); wiring in `terminal-unit.js`,
  `split-manager.js` (⌃⌥T, setProseText/toggleProseText), `components/toolbar.js` (tray Aa, 🖱 rows),
  `settings/terminal.js` (`terminal.text`), `settings/tools.js` (`tools.proseText`, tray only, host
  exclusion with reason), `components/shortcuts-overlay.js`; mirrored to `bindata/static/js`.
- Go: `pkg/tmux/controller.go`, `types.go`, `events.go` (`#{alternate_on}`), `rows_test.go`.
- Tests: `test/prose-classify.test.mjs`, `test/prose-mode.test.mjs` (+ updated settings/tools tests).
- Drivers: `screenshots/harness/verify-prose-font.js` (fullscreen Claude replay, the docker case, the
  light theme; comparison screenshots in
  `/workspace/webtmux-278/.scratch-prose/`), `verify-desktop-layout.js` (Smart on/off per size;
  `PROSE=1` runs every scenario in Smart).
