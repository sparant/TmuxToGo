# HANDOFF 262: PowerShell terminal theme (page)

Branch `feat/theme-powershell-262` from `integ/wave14-page` b3d6f1c, worktree `/workspace/webtmux-262`.
Built only: not merged, landed or pushed.

User (2026-12-01): add a theme like Windows PowerShell's classic console, "Classic navy": navy
background #012456 with light text, a DARK theme listed with the dark themes.

## The theme

Key `powershell`, label **PowerShell**, hint "light text on navy blue, like the classic Windows
console". Group dark, last in the dark list: Soft, WebTmux, Classic, PowerShell.

| role | value | contrast on #012456 | note |
|---|---|---|---|
| background | #012456 | | classic console navy |
| foreground / cursor | #eeedf0 | 12.97 | PowerShell's classic text; cursorAccent #012456 |
| selection | rgba(238, 237, 240, 0.3) | | light wash; text stays readable on it |
| black | #0c0c0c | 1.29 | Campbell; **exception**: a background colour (and text on light fills), never text on navy |
| red | **#f25563** | 4.51 | Campbell #c50f1f is 2.49 on navy: lifted, same hue |
| green | **#16a811** | 4.79 | Campbell #13a10e is 4.42: nudged over 4.5 |
| yellow | #c19c00 | 5.78 | Campbell |
| blue | **#5d86ff** | 4.55 | Campbell #0037da is 1.84, nearly invisible on navy: lifted |
| magenta | **#d456e5** | 4.51 | Campbell #881798 is 1.89: lifted |
| cyan | #3a96dd | 4.75 | Campbell |
| white | #cccccc | 9.42 | Campbell |
| brightBlack | **#8e8e8e** | 4.62 | Campbell #767676 is 3.33; it is the dim / autosuggest grey, so it must read |
| brightRed | **#ff8a92** | 6.70 | Campbell #e74856 (3.93) fails and would sit below the lifted red; kept brighter than red |
| brightGreen | #16c60c | 6.57 | Campbell |
| brightYellow | #f9f1a5 | 13.08 | Campbell |
| brightBlue | **#8fb0ff** | 7.08 | Campbell #3b78ff (3.83) fails and would sit below the lifted blue |
| brightMagenta | **#f08ef5** | 7.13 | Campbell #b4009e is 2.47 |
| brightCyan | #61d6d6 | 8.72 | Campbell |
| brightWhite | #f2f2f2 | 13.51 | Campbell |

Rule for the adjustments: keep the hue, raise lightness to the first value at 4.5:1 on #012456, and
keep every bright colour lighter than its normal one (the unit test checks both).

## Chrome (toolbar, sidebar, menus, popups, overview)

`CHROME.powershell = navyChrome(CHROME.soft, …)` in `term-theme.js`, derived by rule like Classic's
`greenChrome`: every colour soft maps keeps soft's lightness and takes the PowerShell hue (214°); dark
surfaces get a navy saturation boost and are lifted a little, so the bars are a step lighter than the
terminal (bar #0a3165, edge #094ca4, tab #183b68); pale text stays pale blue-white; soft's off-white
text is the theme foreground. The bright blue highlights become a console gold at soft's amber's
luminance (#a6852c for the main highlight), so white text on it reads as on Soft. The pink-red accent
becomes crimson #d94d5e: white text on it 4.06:1 (the original #e94560 is 3.6), and as heading text
(Sessions, Windows, Marks) on the bar 3.15:1. Neutral greys and status colours stay as Soft has them.

The first verify run caught two chrome problems the derivation had (the first accent #c43e4c was 2.5:1
as heading text on the bar; the first gold #c29c34 carried white text at 2.6:1); both fixed in the
second commit, and both now have unit assertions.

## Files

- `resources/js/term-theme.js` (+ `bindata/static/js/term-theme.js`, synced): theme, group, header
  comments, `navyChrome`.
- `resources/index.html` (+ bindata copy): first-paint table and inline `DARK_THEMES`.
- `README.md`: theme and chrome descriptions.
- `test/term-theme.test.mjs`: group test updated; new tests: every theme defines the terminal colours
  and all 16 ANSI colours (webtmux exempt: xterm's stock palette); PowerShell's identity and kept
  Campbell values; PowerShell text colours ≥ 4.5:1 and bright > normal; dark themes ≥ 4.5:1 for every
  text colour with documented exceptions (`black` everywhere; existing floors Soft brightBlack 3.1,
  Classic brightBlack 4.2, so they cannot get worse); PowerShell chrome (navy bar a step lighter than
  the terminal, gold highlight, tab text, accent as fill and as heading text, white on the highlight).
- `test/first-paint.test.mjs`: inline DARK_THEMES / LIGHT_THEMES must equal term-theme.js; a first
  paint with dark theme powershell gets the navy.
- `screenshots/harness/verify-term-look.js`: the 🖱 menu lists powershell after classic; picking it
  reaches xterm and the page colours, the toolbar draws #0a3165, and it is kept as the dark theme
  (state wait, not a sleep).
- `screenshots/harness/verify-chrome-themes.js`: powershell in the walked themes with its bar colour
  and the low-contrast scan; the per-theme fixed sleep after picking a theme is now a wait on the
  theme mark on `<html>`.

No settings, toolbar or host-bridge code changed: the pickers, persistence (view profile look section,
`webtmux-theme-dark`), first paint and the host `theme` message are all driven by `THEMES` /
`DARK_THEMES` / `CHROME`.

## Tests run

- `node --test test/`: 1980 pass, 0 fail.
- `verify-page.sh /workspace/webtmux-262 verify-term-look.js verify-chrome-themes.js` (plus required
  `verify-desktop-layout.js`): run `verify-262b` — see the result line at the end of this file.

## The iPhone app

The app needs no change to work: it draws from the page's `hello.theme` / `theme` message (themeEcho:
name, label, dark, background, foreground, chrome), not from a list of theme names. `dark: true` for
PowerShell, so the app's scheme is dark. Owed in the app repo (test data only, not done here, app
was read-only):

- Regenerate `WebtmuxTests/PageThemeFixture.swift`:
  `node scripts/page-themes-fixture.mjs /workspace/webtmux-262 > WebtmuxTests/PageThemeFixture.swift`
  (the fixture is already stale: it predates the WebTmux rename and the green Classic).
- `PageThemeTests.testFixtureHasEveryPageTheme` then expects
  `["soft", "webtmux", "classic", "powershell", "light", "cream", "linen", "parchment"]`.
- `testContrastRuleHoldsForEveryTheme` will cover PowerShell once the fixture has it (its bar #0a3165
  is dark like its surround).

Owed iOS UI test (targeted, after the pin moves): pick Dark theme → PowerShell in the app's settings
and assert the top row / key row take the navy bar colour and the status bar is light; one
`--only` test, e.g. the existing theme-follow UI test with powershell as its value.

## Result

`verify-262b` (log `/workspace/.runs/verify-262b.log`): EXIT=0 — node 1980/0, go ok, build ok,
verify-term-look.js ALL PASS, verify-chrome-themes.js ALL PASS (powershell in all 9 states, no
low-contrast text, bar rgb(10, 49, 101)), verify-desktop-layout.js 235/235. Screenshots of the theme:
`screenshots/chrome-powershell-*.png`, `screenshots/term-look-powershell.png` (untracked, not committed).
