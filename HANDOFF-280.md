# Item 280: system UI font for the page's chrome, monospace only for code-like text

Branch `feat/ui-font-280` (worktree `/workspace/webtmux-280`, from `integ/wave16-page` bcf940e).
Not merged, pushed or landed.

The user (2026-12-03): "the recents bar and sidebar seem ugly now — like they are using monospace
fonts instead of system fonts for some reason. Is there a good reason for that?" There wasn't one.

## What the page actually rendered (verify-ui-font.js, 1440×900, Chromium in the verify image)

| Surface | Before | After |
|---|---|---|
| recents tabs, copy-mode pill, find buttons | `Menlo, Monaco, "Courier New", monospace` | UI font |
| sidebar window rows and session tabs | **`Arial`**: they are `<button>`s, and a button in a shadow root does not inherit the page font, so it gets the browser's own control font (Arial in Chromium on Linux) | UI font |
| sidebar headings | Tailwind's `ui-sans-serif, system-ui…` | UI font |
| sidebar shortcut keys (`Ctrl` `Alt` `W`) | UA `monospace` | code font |
| Pinned labels and indices | Menlo stack | UI font, indices tabular |
| Exposé header, tile labels | `Menlo, Monaco, monospace` | UI font |

## The two variables

Defined once on `:root` in `resources/index.html`:

- `--wt-ui-font: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`
- `--wt-code-font`: the terminal's default stack, exactly `font-family.js` `DEFAULT_STACK`
  (the bundled Monaspace Argon, then the broad fallback stack). The lint test holds them equal.

`body` now draws in `--wt-ui-font`. `resources/js/ui-font.js` exports `UI_FONT_CSS`, the first entry
of every desktop component's `static styles` (toolbar, sidebar, expose, pip/last-used, region-head,
help, shortcuts, mru-switcher, split-chooser): `:host` takes the UI font, `button, input, select,
textarea` inherit it, and `kbd` takes the code font. The touch key row (`mobile-controls.js`) is
left as it was: it is never drawn on a desktop.

`font-variant-numeric: tabular-nums` on: the recents overflow count (`.oflow`), the tab's index
(`.tab .sess`), the find count (`.find-n`) and match line numbers (`.find-row .where`), the
history pane rows, the stoplight duration badge (`.work-age`, shared by every surface), tile/Pinned
indices (`.plabel .idx`, and Exposé's compact labels), region heads. (The loader and the text-size
number already had it.)

## Per place: what each got

UI font (names, labels, tabs, menus, buttons, headings, tooltips, durations):
- toolbar: recents tabs, overflow `+N`, scroll-mode text button, find field container and its
  buttons/count, save menu, copy-mode pill, label (Recent ▾) menu, find dropdown options.
- sidebar: window rows, session tabs, headings, New-window buttons (they *name* what they start),
  filter chip text (a typed filter over window names), rename fields.
- Exposé: header, sort/filter segments, filter field and its prompt (filters window names), section
  bands and chips, tile labels, options sheet, empty message.
- Pinned bar and corner box, Last used panel, tile labels (`TILE_FONT` is now `var(--wt-ui-font)`).
- region heads, MRU switcher, split chooser, help overlay callouts and tips, shortcuts overlay text.
- tooltips (`tooltip.js`), kill confirmation (`confirm-popup.js`), item ⋯ menu, tool forms, paste
  box card, touch bubble/drag hint, pan chip, back-to-live and capture buttons, service frames,
  the split-manager's "reconnect" card, index.html's preview/drop-target labels, swipe-strip
  window tags and placeholder.

Code font (code-like or must align):
- shortcut keys: every `<kbd>` (sidebar hint and empty-state keys, Exposé legend, shortcuts and
  help overlays).
- the find field's input (`.find-q`): it searches terminal text. Its matched lines in the
  dropdown (`.find-row .text`) too.
- file paths and command lines: the save path (`.save-path`), the rename hook's command
  (`.link-menu .mcode`), the pane's running command in the history panel (`.hist-pane .cmd`),
  the sidebar's New-window command editor (`.cmd-edit`).
- captured / clipboard text: copy buffer text (`sidebar-copy.js .btext`), the paste box textarea.
- terminal previews: Exposé's text preview (`.tile-pre`); the xterm tiles of Exposé and Pinned use
  `FALLBACK_STACK` imported from `font-family.js` (an xterm option cannot name a CSS variable;
  Exposé's tiles were Menlo-first before, Pinned's already this stack).
- the build id chip (`.build`): a commit id, copied and read out character by character.

## Exposé / Pinned label sizing

`TILE_FONT` (tile-label.js) is not used for canvas measuring anywhere: it is the CSS family the
Pinned bar and Exposé's compact tiles set on their labels, and the grid fits labels by DOM
layout. It now is `var(--wt-ui-font)`, the same font the Pinned bar's container uses, so both
surfaces measure and draw labels in one font.

## Checks

- `test/ui-font-lint.test.mjs`: fails on a literal `font`/`font-family` stack (or any `…, monospace`
  / `…, sans-serif` string) in `resources/js/*.js`, `components/*.js`, `settings/*.js`; allow-list
  with reasons: `font-family.js`, `terminal-unit.js`, `reader-view.js`, `term-theme.js`,
  `prose-*.js`. Also: both variables defined once in index.html, `--wt-code-font ===
  DEFAULT_STACK`, no other stack in index.html, body uses the UI font. Fixtures prove it fires
  (lit stylesheet, shorthand, style object, `.style.fontFamily =`, a stack constant) and stays
  quiet (variables, inherit, interpolated constant, comments). Run against bcf940e it reports 64
  stacks in 25 modules.
- `screenshots/harness/verify-ui-font.js` (added to REQUIRED-DRIVERS): computed font of the named
  surfaces plus every text element in the toolbar, sidebar and Pinned bar must be one of the two
  fonts; kbd/find input/Exposé key in the code font; Pinned index tabular. 1/15 on bcf940e,
  18/18 after.

## Screenshots (1440×900), `/workspace/webtmux-280/.scratch-font/`

`before/` and `after/`, each: `toolbar-recents-1440.png`, `toolbar-find-1440.png`,
`sidebar-1440.png`, `pinned-1440.png`, `expose-1440.png`, `page-1440.png`. Untracked (not committed).

## Runs

`node --test test/`: 2012 pass, 0 fail (6 new in ui-font-lint).

`verify-page.sh /workspace/webtmux-280` on 3737d5d (exit 0): node 2012/0, go ok, build ok;
verify-ui-font 18/18, verify-recents-strip 16/16, verify-recents-fit 13/13, verify-sidebar-list
19/19, verify-expose-compact 105/105, verify-pinned-grid 27/27, verify-pip-label-format 15/15,
verify-toolbar-fold 28/28, verify-tool-forms 365/365, verify-help-overlay 63/63,
verify-mru-switcher 31/31, verify-scrollback-find 21/21, verify-newcmd 21/21,
**verify-desktop-layout 235/235** (sidebar rows show full names at every size, no section
overlaps, nothing off-screen; the find-row KNOWN entry did not fire).

## How to try

```
bash ~/Projects/scripts/webtmux-docker/rebuild-host-webtmux.sh --ref feat/ui-font-280
```

Look at the recents strip, the Windows sidebar, Exposé (⌃⌥F) and Pinned: names in the system
font, durations steady as they tick, shortcut keys and the find field still monospace.
