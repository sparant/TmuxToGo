# Handoff: item 278 phase 1 — prose font, desktop prototype

Plan: `/workspace/webtmux-ios/plan-prose-font.md`. Branch `feat/prose-font-278` (from
integ/wave16-page bcf940e), worktree `/workspace/webtmux-278`. Not merged, not pushed.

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
3. Good things to look at: Claude's answers (inline renderer), `git log`, a compiler error, `man ls`
   (alternate screen → stays monospace), `ls -l` (stays monospace), htop (stays monospace).

## Known limits (phase 1)

- Desktop page only; the phone app shows neither the setting nor the tray button (phase 4).
- The choice is per browser (localStorage), not yet in the view profile.
- Split tmux panes in one window (tmux's own panes, not webtmux split views) → whole screen
  monospace, honestly gated (`split tmux panes`): pane borders and per-pane gates are phase-3 work.
- Selection is the temporary rule (selected rows monospace); no word snapping, no pointer mapping
  through the layer, no mouse translation for fullscreen Claude (steps 5–6, phase 2).
- xterm's minimum-contrast adjustment (light themes, 4.5) is not applied to the layer's colours.
- Inside a prose run, proportional glyphs drift from the cells by design; a click lands on the cell
  under the pointer, not the character drawn there (phase 2).
- Classification is heuristic; misclassification is cosmetic only (cells and copy unchanged).
  Thresholds (30% punctuation, 12% squeeze, the columns rule) are for phase 3 tuning.
- In the Linux verify container the system font has no visible bold face, so bold prose looks
  regular in the screenshots; the CSS weight is 700 (checked) and SF / Segoe draw it bold.
- Layout pushes are needed for the alt-screen/mouse gate: a program entering the alternate screen
  shows prose for up to ~1 s until the next push.

## Phase 2 needs

Pointer → drawn character → cell mapping from the layer's measured runs; word snapping in prose
runs handed to xterm with `terminal.select`; the layer's own highlight on prose rows (hide xterm's
there); Alt-drag / long-press for character precision; double/triple click alignment; translating
mouse reports for fullscreen Claude (step 6); drivers with real drags. Then per-pane classification
for split tmux panes, the per-program override setting, and moving the choice into the view profile.

## Files

- `resources/js/prose-classify.js` (pure algorithm), `resources/js/prose-layer.js` (the layer),
  `resources/js/prose-mode.js` (the switch + URL flag); wiring in `terminal-unit.js`,
  `split-manager.js` (⌃⌥T, setProseText/toggleProseText), `components/toolbar.js` (tray Aa, 🖱 rows),
  `settings/terminal.js` (`terminal.text`), `settings/tools.js` (`tools.proseText`, tray only, host
  exclusion with reason), `components/shortcuts-overlay.js`; mirrored to `bindata/static/js`.
- Go: `pkg/tmux/controller.go`, `types.go`, `events.go` (`#{alternate_on}`), `rows_test.go`.
- Tests: `test/prose-classify.test.mjs`, `test/prose-mode.test.mjs` (+ updated settings/tools tests).
- Drivers: `screenshots/harness/verify-prose-font.js` (comparison screenshots in
  `/workspace/webtmux-278/.scratch-prose/`), `verify-desktop-layout.js` (Smart on/off per size;
  `PROSE=1` runs every scenario in Smart).
