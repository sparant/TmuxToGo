# Appearance and input

Theme, text size, weight, spacing and font, and how the terminal draws text.

## Where the settings are

| What | Desktop browser | iPhone and iPad app |
|---|---|---|
| Theme (Follow OS, dark or light group, the theme of each) | Settings > Appearance (the 🖱 menu) | Settings > Appearance, Theme section |
| Text size, weight, letter spacing, font | Settings > Appearance, Terminal section | Settings > Appearance, Terminal section |
| Scrollback, mouse and text | Settings > Terminal, or Tools > Scrollback | Settings > Terminal, or Tools > Scrollback |
| WebGL renderer (off by default) | Settings > Terminal | Settings > Diagnostics |

In the app, **All Settings** is always the first row of the settings sheet; the app's own pages (Appearance, Keyboard, Top of Screen, Side Button Visibility, Gestures, Diagnostics) follow it. See [tmuxtogo on iPhone](iphone-app.md).

## Theme, text size and font

- `Ctrl+Option+=` and `Ctrl+Option+−` make the text bigger and smaller in every view (the 🖱 menu, among the ⋯ tools, has the same, and a reset). Bigger text means fewer columns, so tmux resizes its windows to match. The size belongs to this browser: a laptop and a big monitor on one tmux server keep their own.
- **Theme.** Follow OS (the default, live through `prefers-color-scheme`), Always dark or Always light. Themes come in two groups, each with its own default that you can change: **Dark theme** — **Soft** (the default: warm off-white on dark grey, muted colours), **TmuxToGo** (light grey on black, the standard colours), **Classic** (a green-screen terminal: phosphor green #33ff66 on black, ANSI colours pulled toward green) and **PowerShell** (light text #eeedf0 on navy #012456, like the classic Windows console; the console's colours that would vanish on navy are lifted to stay readable) — and **Light theme** — **Light** (dark text on neutral off-white, like the Claude app’s light mode), **Cream** (the default: barely tinted), **Linen** (sand panels, brown-black text, still reads as white) and **Parchment** (sepia). The theme in use is the chosen group's theme. A theme saved by an earlier version carries over: a saved Classic becomes the dark theme TmuxToGo, any other dark theme becomes the dark theme, a light theme becomes the light theme, and the appearance stays Follow OS. Programs that use the terminal's 16 colours follow the theme. Programs that paint their own fixed 24-bit colours do not; on the light themes such text is darkened until it is readable, but a fixed background a program paints stays as it is.
- tmuxtogo around the terminals follows the theme too: the toolbar, sidebar, menus, popups and overview are warm charcoal with an amber highlight on **Soft**, light grey with dark text on **Light**, cream to tan with brown text on **Cream**, **Linen** and **Parchment**, the original navy on **TmuxToGo**, black and green to match on **Classic**, and navy a step lighter than the terminal with a gold highlight on **PowerShell**. Red, green and amber status colours keep their meaning in every theme.
- **Text weight** (Regular or Light) and **letter spacing** (0–2 px in half steps) are in the same menu. More spacing means wider cells and fewer columns.
- The default font is **Monaspace Argon**, built into tmuxtogo, so every device, an iPhone included, draws the same letters. It has Latin characters only. Box drawing, blocks, symbols and spinners come per character from the fallback fonts behind it (DejaVu Sans Mono, Menlo and others). Licence: `resources/fonts/MONASPACE-LICENSE.txt` (SIL Open Font License).
- Theme, weight, spacing, size and font all belong to this browser (or, in the iPhone app, to the phone), kept in your [view profile](view-profiles.md).
- On a touch screen a **pinch** changes the text size too, in 2 px steps, and only for a big movement: the fingers have to move 25% and at least 60 px further apart (or closer) for each step.
- **A window bigger than the phone.** tmux sizes a window to the client that typed or resized last, so a session a bigger computer is typing in shows on the phone as a crop. A chip in the terminal's corner says so (`41×42 of 180×49`), faint markers line the sides that have more, and **two fingers drag the crop around**. Typing on the phone makes the window the phone's size again (and puts the view back on the cursor). Tap the chip for **Fit to phone** (the window takes the phone's size until the other computer types or resizes) or **Show all** (this view's text shrinks until the whole window fits; tap again for the normal size). Panning works on a read-only server; Fit to phone needs `-w`.
- The 🖱 menu's **font** list offers the default, the system's terminal font, and every monospaced face installed on this machine from a list of about twenty (Nerd Fonts included), or any face you name. Each is checked in the browser first, and its row says which of the glyphs terminals use (box drawing, blocks, braille spinners, powerline) it draws at one cell wide.

## How the terminal draws text

![Glyph fidelity: box drawing, block elements, braille and powerline glyphs rendering cleanly across three tmux panes](../screenshots/terminal-rendering.jpg)

- Glyph fidelity: tmux clients attach UTF-8-clean and the DOM renderer is the default (the WebGL renderer is a switch under Diagnostics in the app and Settings > Terminal on desktop, off by default), so box-drawing and pane borders render correctly; pure black terminal background.
- Honors a custom tmux socket and env-based detection (`TMUXTOGO_SOCKET`, `TMUXTOGO_SESSION`).
- Per-connection tmux controller threading: each split view follows its own tmux client by tty+pid, fixing wrong-client switches (including cross-container pty name collisions, backed by a pts-number reservation, `TMUXTOGO_PTS_FLOOR`).
