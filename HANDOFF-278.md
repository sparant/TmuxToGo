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
   copy mode (and "(rectangle)" during rectangle selection). At the end of every row: `prose N` (N prose runs) and the notes for that row —
   `drawing`, `table`, `art`, `diagram`, `right-anchored`, `cursor` — or why the row is all
   monospace (`gate: …`, `selection`, `blank`). If something looks wrong, send what it says.
4. **The screen-wide gate is OFF in this build** (the user is evaluating without it): the alternate
   screen and mouse do not make a pane monospace; only tmux's rectangle selection does (copy mode itself stays in the
   friendly font). Turn it on for a page with
   `?prose-gate=1` (or `proseMode.setGate(true)` in the console, stored per browser); `?prose-gate=0`
   off.
5. Things to look at: fullscreen Claude (inline and fullscreen), its agents table at the bottom,
   `git log`, `ls -l`, `tree`, a box diagram, a compiler error, htop/man (alternate screen).
6. Copy mode: click-drag over a prose line (the text stays put as copy mode starts; the highlight hugs the drawn
   letters); in copy mode press `v` (vi keys) or `R` (emacs keys) for rectangle selection: the letters glide onto the grid,
   and back when it is toggled off.
7. Markdown marks: `cat README.md` — `code` in the terminal font on a tint, `**bold**` bold, markers dimmed;
   Terminal > Markdown marks Off (or `?prose-md=0`) removes them, Smart stays on.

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
   docker build's output; none in copy mode); tmux's rectangle selection makes the pane monospace, with a
   150 ms glide; the screen-wide gate switch (off).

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

## Round 5 (2026-12-03): steps 5 and 6, commits newest last (DESIGN/plan in webtmux-ios)

- 581b535 **Step 5, copy mode stays prose**: `screenGate` gates on `rectSelect` only (reason `rectangle selection`);
  Go reads `#{rectangle_toggle}` in the pane rows (`Pane.RectSelect`, `layout.ActivePaneRectSelect`) and the
  wt-panes subscription. Live tmux test `TestLiveRectangleToggleReachesTheLayout` (events_live_test.go) fails without
  the subscription change (the window name is pinned: copy mode's automatic rename otherwise refreshed the layout by
  chance). Run it with tmux: build the test binary in golang:1.23.12 (`go test -c`), run it in the verify image
  (`.scratch-prose/gt/build.sh <name>`, `run.sh <name> <regex>`). `screenPlan(..., { copyMode })` drops the typing
  block; the layer draws the copy-mode cursor (`_cursorLook`, `.wt-prose-cursor`, xterm's hidden via
  `wt-prose-cursor-drawn`). Glide: `_startGlide('toCells'|'fromCells')`, per letter, Web Animations 150 ms, ended by
  the animation's `finished` (no timer), skipped under reduced motion; `prose.lastGlide` for drivers.
  (webtmux-ios fb8ba0f.)
- bf07b5b **Step 6, Markdown marks**: `resources/js/prose-markdown.js` (pure, `test/prose-markdown.test.mjs`),
  drawn in `_drawRow` (`data-mark` on segments), switch `proseMode.md()/setMd()`, `?prose-md=0/1`, setting
  `terminal.proseMarks` (toggle, device, applies only with Smart). Fixture `readme-raw` with `marks`/`nomarks` fields.
  (webtmux-ios 628b2da.)
- Results: node 2052/0. verify-page v278e-vp5 (581b535, clone `.scratch-prose/vp-e5`): node 2045/0, go ok, prose-font,
  term-look, chrome-themes ALL PASS, mousemode 40/40, find-highlights 16/16, capture-selection 27/27,
  selection-reflow 24/24, top-edge-select 6/6, copy-tap 22/22, copypeek 43/43, touch-copy 28/28, desktop-layout
  255/255. verify-prose-font at bf07b5b: ALL PASS (176 checks). verify-page v278e-vp6 (bf07b5b, `.scratch-prose/vp-e6`):
  node 2052/0, go ok, prose-font, term-look, chrome-themes ALL PASS, mousemode 40/40, capture-selection 27/27,
  selection-reflow 24/24, top-edge-select 6/6, copy-tap 22/22, copypeek 43/43, touch-copy 28/28, desktop-layout
  255/255; **find-highlights 14/16 — a real regression of bf07b5b, open** (below).

## RESOLVED: find-highlights 14/16 at bf07b5b was a driver race, not a regression

Cause: `verify-find-highlights.js` waited for **tmux** to have the 30 new lines, then clicked the pin. A find on a
live window reads the **page's** screen (xterm's buffer, `screenText`) when the pin is loaded and does not re-read on
output (item 164), and tmux has the lines a few ms before the page has parsed them. Timed in the page (scratch clones
`.scratch-prose/dbg-a` = bf07b5b, `dbg-b` = 581b535, an onWriteParsed probe plus a wrapped requestBuffer): send-keys at
0 ms, tmux has the lines at 3–4 ms, pin loaded and screen read at 7–8 ms (7 hits), last lines parsed at 11–13 ms (33).
With that probe **581b535 fails the same 14/16**; with a page-state dump before the click (a few ms more), bf07b5b
passes 16/16. No console errors or page errors on either. bf07b5b just lost the race on every run; the bisect's
"revert either file passes" was timing too. Nothing in step 6 runs with Smart off (`_md` is read after the off check).
Fix b5ff2aa: the driver waits until the focused unit's `screenText` has the last line before clicking (a check of its
own, so 17 checks now); 3/3 at 17/17 on a fresh clone. Guard for "Off does nothing": `test/prose-layer-off.test.mjs`
(Smart off, renders read nothing past the switch: no screen, plan, marks switch, options or DOM; it fails when the
marks read is moved ahead of the off check; a Smart-on case proves the probe is not blind).
verify-page v278f-vp1 (clone `.scratch-prose/vp-f1`, 124066a): node 2054/0, go ok, find-highlights
17/17, prose-font, term-look, chrome-themes ALL PASS, mousemode 40/40, capture-selection 27/27, selection-reflow 24/24,
top-edge-select 6/6, copy-tap 22/22, copypeek 43/43, touch-copy 28/28, desktop-layout 255/255. Step 6 is done.
- Pre-existing flake, not this branch's: `TestLiveSkipNeverServesAStaleScreen` (capture_live_test.go) fails "the skip
  never engaged" when run with real tmux in the verify image, on efbf688 as well (4/4); verify-page's go step has no
  tmux, so it skips there.

## Phone preview (2026-12-03, user: "let's have a small test setting as the rough preview")

Page commits on this branch: 286cdf2 (feature), 64ac86a (verify-host-bridge expectation). App side:
`/workspace/webtmux-ios-prose`, branch `feat/prose-preview-278` (`HANDOFF-prose-preview.md` there).
- **Feature `proseText`** (host bridge, still bridge 2; README § Host bridge "Prose text, the phone preview"):
  profile field `proseText` (only `true`) → Smart text + Markdown marks (`proseMode.setHost`); under a native host
  nothing else turns Smart on (stored choice, `?prose=`, ⌃⌥T: `set()` refuses), and the page's Text / Markdown marks /
  Aa stay hidden as before. State field `prose: 'on'|'off'` (the focused unit's `ProseLayer.state.on`; the layer
  fires `webtmux-prose` when it flips, the bridge sends a state message). Before the bridge is installed,
  `createProseMode` reads `__webtmuxHostInit.profile.proseText` when the native handler exists, so no frame uses
  the WebView's stored choice.
- **Touch fallbacks** (`proseMode.touch()`, true under a native host): rows in an xterm selection (long press,
  handles) are monospace (`prose-layer.js selectedRows`; the phase-1 rule); copy mode → the pane monospace
  (`screenGate({ touchCopy })`, reason `copy mode (touch)`, no glide). The mouse translation is unchanged (pointer
  events only). Everything else as on the desktop (typing block, rectangle selection, gate off).
- Tests: node 2058/0 (host-bridge: flag on/off under a native-host profile, no feature without a source;
  prose-mode: host decides alone; prose-classify: touchCopy). verify-prose-font ALL PASS (192 PASS lines, 15 new
  `hosted` checks with a fake native host: hello lists proseText, Monospace without the flag whatever is stored or
  in the URL, Text/marks hidden, chord refused, flag → Smart + marks + `state.prose: on` + echo, selected row mono,
  copy mode mono, field gone → Monospace + `state.prose: off`). verify-page `pp-vp1` (clone `.scratch-prose/vp-pp1`,
  286cdf2): node 2058/0, go ok, prose-font ALL PASS, term-look ALL PASS, desktop-layout 255/255, host-bridge 191/193
  (its fold-466 expected profile lacked the new `proseText: false`; fixed 64ac86a, re-run 193/193).
- **Host:** the user updates `trial/next` by merging this branch; the phone's trial build bundles this commit too.

## Phone alignment report (2026-12-03): "aligning things after a bunch of spaces" works on desktop, not in the app

Commits (page, newest last): 65c3050 + 4eea1fa (readout `ProseLayer.alignment()` / `alignmentLine()`, driver
`verify-prose-align.js`, fixture `screenshots/harness/fixtures/prose-align-narrow.txt`), cf0bfa8 (fix: pinned runs,
right-anchored ends and monospace cells at xterm's real cell edges, `_cellLefts` from its row spans; glide and mouse
knots too), 2b86bda (readout: friendly font measured vs drawn, each row's anchors), d855079 + 4161404 (scaled-terminal
safety; d855079 alone is broken, take 4161404). App (`/workspace/webtmux-ios-prose`): 3eae383 (page probe
`proseAlign=`, control helper `/pane-run what=prose-align`, `testProsePinnedRunsSitOnXtermsCells`), 679166b (1 px).

**Evidence (iPhone simulator, iPhone-Duo, 42 cols, 14 px Monaspace, dpr 3), same fixture as the desktop driver:**
- xterm's cells vs column × cell width (`grid`, where the layer drew before cf0bfa8): **0.28 px** at most (cw 8.6905;
  xterm's spans slightly narrower). After the fix, drawn vs xterm (`drawn`): **0.15 px** (a right-anchored end;
  sub-pixel snapping of the translated span). Runs ppx-align3/4/5 passed.
- A first reading said 1.17 px (xterm 303 vs grid 304.17 at col 35): an artifact. WebKit returns Range rects of
  single characters on whole pixels (Linux WebKit too: 263 where Chromium says 263.89); the readout now measures span
  boxes.
- Friendly font: canvas measure 236.01 px vs drawn 236.02 px (canvas font `14px system-ui`), so (c) is ruled out;
  no page zoom (scale 1, viewport meta user-scalable=no), no transform on the terminal (a); layer root is inside
  `.xterm-screen`, so no offset parent difference (d); DOM renderer, 14 px as measured (e).
- Anchors per row are the same on iOS as in Linux WebKit except the header row (`NAME`, `CPU %`, `MEM` are wider
  in SF than their cells there, so they draw monospace — still on their cells).
- So on this fixture at this width the phone matches the desktop to under 0.3 px; the fix removes even that and keeps
  it right for any engine whose xterm advances differ from cw (driver `drift`: 0.1 px/cell injected, grid 3.8 px,
  drawn 0.01 px). **The user's visible case is not reproduced yet.** Both screenshots show runs separated from
  the column by a SINGLE space (`llmrefine-1648 234.00%`) flowing, on desktop as well (a rule-2 limit, not phone-only).

**Next steps (alignment):** get the user's actual screen (a phone screenshot, or the command whose output misaligns:
width, font size, pose — landscape/unfolded is ~90 cols); put its text into `prose-align-narrow.txt` or a manifest
fixture and rerun `ppx-*` (`WEBTMUX_BUILD_REF=<page sha> scripts/ui-tests.sh --only
ProsePreviewUITests/testProsePinnedRunsSitOnXtermsCells`; the readout's `runs=` lists each row's anchors). Candidates
still open: a fractional font size from pinch (only 14 px measured), wide characters/emoji before a gap (Apple Color
Emoji advance vs 2 cells), and the desktop/phone tmux window size differing (the phone may show a window sized for
another client).

**Follow-on not started (coordinator, same session):** a Tools entry "Prose Text" (with its on/off state) when
Settings > Diagnostics "Prose text (preview)" is on: the single tools-entries function (item 275, ToolsEntriesTests),
a named transition flipping the per-device choice the profile's `proseText` follows (Diagnostics switch stays the
"available" gate: off → entry absent, prose off), ToolsEntriesTests in every pose, a UI step (Tools → off → `prose=off`
→ on → `prose=on`), HANDOFF-prose-preview.md and DESIGN-prose-font.md Phone preview updated.

Tests: node 2058/0; `verify-prose-align.js` ALL PASS (Chromium + WebKit × desktop, phone, drift); `verify-prose-font.js`
ALL PASS on rerun (one run failed "rectangle off: … gliding back" with g2 null — a 4 s wait; passed on the rerun).

## Alignment after a text size change (2026-12-03): FOUND and fixed

User: gap-pinned columns align on the desktop but not in the app; "the font size may have changed, ya", then "when
I pinch it back to the smaller size it aligns again".
- **Cause** (not a stale cache or a second font-size source): a bigger text size narrows the screen (phone 14 → 17 px:
  41 → 34 columns). xterm keeps an unwrapped line's old length, and its DOM renderer still writes the cells past the
  new last column into the row's last element (clipped by the screen), e.g. `"   3 …   e:"` 36 characters on a
  34-column row. `_cellLefts` spread that element's whole width over the visible cells only: 396 px / 34 = 11.65 px a
  cell instead of 11. Back at the smaller size there is no text past the edge, so it aligned again. The readout was
  blind to it (`xterm` comes from the same `_cellLefts`); only `grid` showed it (33.65 px on Linux, where it is
  otherwise 0).
- Audited the size sources: one, xterm's `options.fontSize` (layer rows' font-size, canvas measures, row geometry
  key); cell width from xterm's render dimensions; lefts measured live each paint. The page's pinch (terminal-unit
  `_pinchStep` → `SplitManager.stepFontSize`, 2 px steps, `clampFontSize` whole px) is also the app's: the app has no
  native pinch and sends no size. Fractional sizes come only from setting xterm's option directly (tested anyway).
- Fix 15c6929: `_cellLefts` counts the characters past the last column in the last element's advance (wide ones as
  two); `isWide` exported from prose-classify.js. Readout 853e115: `ref=` / item `ref`, a Range over the cell's own
  character in xterm's row (independent of `_cellLefts`; WebKit whole px, so 2 px tolerance).
- Numbers (verify-prose-align, Linux container, phone 390 px): before (853e115) 17 px live ref 33.64 px, 20 px live
  84 px, 17.75 px raw 33.64 px, Chromium and WebKit, **6 FAILED**; after (15c6929, db60658) every step ref=0 drawn=0,
  ALL PASS. Desktop 1280 px never had text past the edge on this fixture (cols ≥ 105).
- Regression: `verify-prose-align.js` size sweep (desktop + phone × Chromium + WebKit: live 12, 10, 13, 17, 20, 15;
  at load 11, 17; raw 12.5, 15.3, 17.75; 14 → 18.5 → 14; each: xterm at the size, layer rows at the size, drawn within
  1.5 px, ref within 2 px; `ALIGN_ONLY=base|sizes`); `test/prose-cell-lefts.test.mjs` (3 of 4 fail on the old code).
  App: `ProsePreviewUITests/testProsePinnedRunsStayOnXtermsCellsAfterAPinch`.
- Tests: node 2062/0; verify-page `ppf-vp1` (clone `.scratch-prose/vp-ppf`, 15c6929): node 2062/0, prose-align,
  prose-font, term-look ALL PASS, desktop-layout 255/255; driver at db60658 (with the 14 → 18.5 → 14 steps) ALL PASS.

## Selection handles + columns from runs that stand apart (2026-12-04)

- 90bfb11 **The page's selection handles follow the drawn letters** (user: "the selection we render ourselves — with the
  draggable end points — is still using the monospace calculation"). The overlay is `resources/js/selection-handles.js`
  (`SelectionHandles`, one per terminal unit and per capture view; the highlight under it is xterm's selection, which
  the layer already draws at the drawn letters). It placed the handles by `cellToPixel` (column / cols × screen width)
  and mapped drags by `pointToBoundary` the same way. Now `ProseLayer.cellToX(row, col, side)` / `xToCell(row, x)`
  (the knots the mouse and the backgrounds use; plain cell edges on other rows; null with the layer off, a gate or a
  glide) are passed in as `xAt` / `colAt`; a capture view has no layer and keeps the grid. Also: a press that began off
  the terminal (a handle) is no longer translated by `_translate` — a handle drag over a prose row was mapped twice
  when the pointer's target was a terminal row. Tests: `test/prose-cell-map.test.mjs` (6: mapping, round trip, off/
  gate null, handle placement and drag on prose / mono / off); driver `verify-prose-font.js` `handlesSection` on the
  prose-chance fixture (9 checks: handles at the drawn edges of "The", blind check, a real end-handle drag to the
  drawn "s" of "redraws" selects exactly "The layer redraws", end handle within 1 px of the drawn edge, start handle
  stays, highlight hugs "T"…"s", drag back to before the drawn "a", Smart off: handles on the cell edges and the same
  text).
- 4799368 **Columns only from runs that stand apart** (user's phone screens 887a39b6 / 80e2c62c via the coordinator:
  fullscreen Claude's "  - Monospace lines and Smart off:" drawn far right, "It's logged under item 278. I'll"
  right-aligned; right after one scroll). Cause confirmed: Claude wraps at 34 of 36 columns, so wrapped lines end on one
  column and the vote right-anchored them (old rules reproduce it on the new fixture: rows 9, 22, 23, 24 right).
  `pinRuns`: a friendly-font run's column takes only runs set off from a neighbour (before OR after) by a 2+ gap, a
  column cut (`cut` flag from `cutAtColumns`), a mark, or a change of font, or at the right edge. Needed beyond the
  coordinator's wording to keep every old fixture: "or after" (right-aligned first runs `   12  a`, dua sizes), the
  font change (`● main`, `◆ Weekly`), drawing/art runs unrestricted (box borders through the box edges). Fixtures
  `claude-scroll-a/-b` (36 columns, transcribed; cursor at the prompt) in the manifest; prose-chance gains row 3
  (it flowed by chance-right before). Unit test in prose-classify.test.mjs (fails on the old rules).
  **Open for the user:** at 36 columns the update notice starts at column 3 (left half), so the edge rule does not
  apply and it is drawn left on its cells; in the screenshots it was right only by the same coincidence.
- ee4f335 **A line's first run joins a column by its start only** (else `● Your …` flowed off its continuation
  lines' column once wrapped lines stopped counting). **Phone screenshot 0525db61** (a continuation line drawn from ~45%
  across to the right edge; the coordinator suspected `_cellLefts`): transcribed with Claude's wrap the line
  `    a neighbouring line ended. So it was drawn against the right side, far` ends on column 74 like the two lines
  above, and the OLD rules right-anchor it (row 10 `right` at widths 76/78/80); its drawn width matches its natural
  width and its right edge sits at its end cell, so it is the same rules bug, not a cell-edge fault. Fixture
  `claude-answer-wrap` (fails on the old rules; all four new/changed fixture entries fail on the old classifier and
  pass now). `_cellLefts` was not changed: it maps xterm's own row text to the buffer cells xterm rendered it from, and
  verify-prose-align (ref= readout independent of `_cellLefts`) passes; no case was found where they differ.
- 4c4dbd7 driver: verify-prose-font restores the page width after the fixtures (the 36-column fixtures had left the
  markdown section's line wrapped; it failed 1 check until this).
- webtmux-ios eddf50e, 65a4813: DESIGN-prose-font.md (rule 2 "stand apart", the handles in the mouse section, case rows, a
  known limit) and the plan's decisions log.
- Results: node 2071/0; verify-prose-font at 90bfb11 ALL PASS (202 PASS lines); verify-page `v278g-vp1` (clone
  `.scratch-prose/vp-g1`, 4799368): all pass except verify-prose-font 1 failure (the markdown check: the 36-column
  fixtures left the page narrow; fixed in the driver, 4c4dbd7). verify-page `v278g-vp3` (clone `.scratch-prose/vp-g3`,
  e61e194): node 2072/0, go ok, copypeek 43/43, touch-copy 28/28, copy-tap 22/22, prose-font ALL PASS (209 PASS
  lines at 4c4dbd7 incl. 9 handle checks and the 3 new fixtures), prose-align ALL PASS, capture-selection 27/27,
  selection-reflow 24/24, selection-handles 36/36, desktop-layout 255/255; exit 0.

## Next steps

Phase 1 steps 1–6 are built. Open questions for the user: MEM % tie (left-anchored), docker's truncated build line
(typing block at exactly the pane width). Then phase 3 (gate decision, tuning) and phase 4 (phone) per the plan.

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

- The phone has only the rough preview (the app's Settings > Diagnostics > Prose text (preview), feature
  `proseText`); the page's own setting and tray button stay hidden there (phase 4 proper).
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
