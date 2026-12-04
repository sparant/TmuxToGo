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

## Exact next steps (in order; each its own commit, user redeploys between)

1. **Fixtures as permanent regression cases** (coordinator, user 2026-12-03 "are we collecting these examples all as
   test cases…"): every user example a file under `test/fixtures/` (have: claude-bottom, numbered-list, diagrams,
   docker-usage, dua.txt (copied, uncommitted until this step); add claude-limits (text in step 2 below), the
   docker build line `[stage-1 2/6] RUN apt-get update && apt-get install -y --no-install-recommends       libevent-core-2.1-7 libncursesw6 libtinfo6 ca-certificates bash  && rm -rf /var/`
   with a prompt line below and the cursor on the prompt (typing block must not swallow it), and the fullscreen
   Claude recording `screenshots/harness/fixtures/claude-fullscreen.raw`); a manifest
   `test/fixtures/prose-fixtures.json` with per fixture its origin (user's words/date) and expectations as data
   (per row mono/prose, pinned runs and edge, columns that must start/end together, cursor for typing cases); a
   test that fails when a fixture has no manifest entry or an entry has no file (prove it fires with a temp
   fixture); the driver renders every manifest fixture in Monospace and Smart, checks runs on cells ±1 px, and
   writes a gallery to `.scratch-prose/gallery/`; DESIGN "Cases" table names the fixture per row and says new user
   examples go into the manifest before any rule change.
2. **Cut at a column's single space** (coordinator; wording: "A line is cut into runs at gaps of 2+ spaces, wherever
   the font changes, and at a single space when the word after it starts on a column that a gap-started run uses on
   the line above or below"; guard: the neighbour's run itself starts after a 2+ gap). Code written and unit-free
   so far, set aside here; wire it in `screenPlan` as
   `const lines = cutAtColumns(sub.map((cells) => lineRuns(cells)), sub);` before `pinRuns`:
   ```js
// Rule 2's cut, sharpened (user, 2026-12-03): a line is also cut at a single space when the word
// after it starts on a column that a run after a gap of 2+ spaces uses on the line above or below
// — a real column, never an ordinary word start, so wrapped prose never splits by coincidence.
// lines: per line its runs (lineRuns); cells: per line its cells. Returns the lines' runs re-cut.
export function cutAtColumns(lines, cells) {
  const colStarts = lines.map((runs) => new Set(runs.filter((r) => r.gap >= 2).map((r) => r.start)));
  return lines.map((runs, i) => {
    const near = (c) => !!(colStarts[i - 1]?.has(c) || colStarts[i + 1]?.has(c));
    const out = [];
    for (const r of runs) {
      if (r.kind !== 'text') { out.push(r); continue; }
      let from = r.start; let gap = r.gap;
      for (let x = r.start + 1; x < r.end; x++) {
        if (cells[i][x - 1] === ' ' && cells[i][x] !== ' ' && near(x)) {
          out.push(makeRun(cells[i], from, x - 1, gap));
          from = x; gap = 1;
        }
      }
      out.push(from === r.start ? r : makeRun(cells[i], from, r.end, gap));
    }
    return out;
  });
}
const makeRun = (cells, start, end, gap) => {
  const r = { start, end, kind: 'text', text: cells.slice(start, end).join(''), gap };
  if (isArt(r.text)) r.mono = 'art';
  return r;
};
   ```
   Fixture claude-limits (exact):
   ```
CLAUDE LIMITS — max 20x                                                                                                  [0/156124]
official · 60s ago · next poll 4m08s
──────────────────────────────────────────────────────────────────────────────
◆ Weekly (all models) [█████████████████████████████░░░░░]  86.0%  resets 16:00 in 46h 41m
  Weekly (Fable)      [█████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░]  16.0%  resets 16:00 in 46h 41m
──────────────────────────────────────────────────────────────────────────────
   ```
   Expect: the all-models line's `[` its own run pinned at its cell (same x as the Fable line's, touching the bar);
   bars, `]`, percentages, "resets" aligned; `[0/156124]` right-anchored at the edge; plus a 4+ line wrapped-prose
   fixture where words line up by chance: no single-space splits. Re-read the whole rule list; keep it to a few
   lines; tell the coordinator what to merge if it passes ~10 lines.
3. **dua-cli sharpenings** (coordinator, user-approved; fixture `test/fixtures/dua.txt`): (a) column vote wins
   over "begins the line's text" (sizes after the │ end with dua's `|`); (b) a character repeating in the same
   column down 3+ consecutive lines (dua's `|`) is a column on its own: cut on both sides, pinned at its cell, text
   after it judged by the column rule; (c) a frame's top/bottom edge (text starts and ends with a frame corner:
   ┌…┐, └…┘, ╭…╮) is monospace as a whole (rule 1's "drawing characters"). Expect: borders, bars, both `|` columns,
   sizes (right), percents (right), names (left), header/bottom edges on cells ±1 px. Update DESIGN rules + plan
   log in the same commit; the coordinator merges into trial/next when reported.
4. **C. copy mode stays prose** (brief): drop `copyMode` from `screenGate`; `#{rectangle_toggle}` in the Go pane
   rows next to `#{alternate_on}` (pkg/tmux, wt-panes subscription; never run-shell, item 242); gate only on it;
   ~150 ms glide (CSS transform transition on `.wt-prose-run` from drawn x to cell x; reduced motion instant).
   Also decide: rule 3's typing block in copy mode (the copy cursor moving would flip rows) — record in DESIGN/log.
   The copy-mode cursor on prose rows: xterm's `.xterm-cursor` span is still visible at its cell; draw it in
   `_underlay` at the drawn letter and hide xterm's there. Driver: click-drag into copy mode with `steps: 8`
   (the step-A drag uses one move only because copy mode still gates the pane), glyph under the pointer unmoved.
5. **D. Markdown marks** as the brief/DESIGN say (`?prose-md=0/1`, Terminal > Markdown marks, tint via
   `_underlay` boxes).

Helpers: `/tmp/claude-1000/-workspace/11148420-d0e0-4130-b144-a1dbccaaa7b8/scratchpad/one-driver.sh <driver>...`
(mirrors resources/js → bindata, builds, runs drivers on the worktree; may be gone after a reboot — it is the
verify-page.sh build + driver lines). verify-page on a frozen clone: `git clone -q /workspace/webtmux-278
.scratch-prose/vp-X`, then verify-page.sh on it, alone on the machine.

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
- Tests: `test/prose-classify.test.mjs`, `test/prose-mode.test.mjs`, fixtures in `test/fixtures/`
  (claude-bottom, numbered-list, diagrams).
- Drivers: `screenshots/harness/verify-prose-font.js` (fixture `fixtures/claude-fullscreen.raw`:
  Claude Code 2.1.336 fullscreen output recorded against a local API stub), `verify-desktop-layout.js`
  (Smart on/off per size; `PROSE=1` runs it all in Smart).
