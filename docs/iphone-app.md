# TmuxToGo on iPhone, iPhone Duo and iPad

The TmuxToGo app puts your tmux windows on your phone. It connects over SSH to any machine that runs tmux, installs TmuxToGo on that machine the first time, and shows the same interface as the desktop, arranged for the screen you hold. It is built first for the iPhone Duo, the foldable, and works the same way on a regular iPhone and on an iPad.

<!-- TODO(user): App Store / TestFlight URL -->
[App Store link coming]

## What you need

- A Mac, Linux or Windows machine (or a server) with `tmux` and an SSH server. Nothing else needs to be installed on it; the app does that.
- This iPhone's SSH key in that machine's `~/.ssh/authorized_keys` (the app makes the key and shows it).
- iOS 27 or later (iPhone, iPhone Duo and iPad).
- No account with any service. Everything stays between your phone and your machine.

## Connect

1. Open the app and add a server: its address, your user name, and a key or a password.
2. Connect. The first time, the app installs TmuxToGo on the machine for you and starts it. Later connections reuse it.
3. Pick a tmux session. Your windows appear.

The app keeps the connection through short network changes and brings it back when the phone wakes. If it cannot, **Reload Page** and the Servers list are in the app's menu.

## The iPhone Duo postures

TmuxToGo changes layout live as you fold and unfold the Duo, without reloading or dropping the connection. What the terminal needs (tools, status, mode, windows) is always in reach.

| Posture | What you get |
|---|---|
| **Closed**, portrait or landscape | The window fills the outer screen. The recents strip sits at the top; the buttons for the menu, Servers, connection status, tools, NORMAL/COPY and the windows sidebar sit in the system's side bar. |
| **Propped** (partly folded, fold across: top and bottom) | Terminals fill the top half. The bottom half is a panel that shows the windows sidebar, pinned windows, Exposé or the keyboard, with a column of buttons down its edge and a row of buttons along its bottom. |
| **Book** (partly folded, fold down the middle: side by side) | The recents strip runs across the top. Terminals on the left; the panel on the right with the windows sidebar, pinned windows or Exposé. The keyboard spans both halves. |
| **Open flat, landscape** | One full view across the whole inner screen, with the recents strip, the side buttons as in the closed layout and the pinned bar docked along the bottom. |
| **Open flat, portrait** | One full view with the recents strip along the top, the pinned bar above, and TmuxToGo's full toolbar in a row along the bottom, just above the keyboard. |

<table align="center">
<tr>
<td align="center" valign="bottom"><img src="img/duo-hero-closed.jpg" alt="Closed: the outer screen with the recents strip along the top and the side bar buttons down the right edge" height="220"></td>
<td align="center" valign="bottom"><img src="img/duo-hero-propped.jpg" alt="Propped: the terminal in the top half and the windows sidebar in the bottom half, with a column of buttons down its edge" height="220"></td>
<td align="center" valign="bottom"><img src="img/duo-hero-flat-portrait.jpg" alt="Open flat, portrait: recents strip on top, the terminal, a pinned bar of tiles and the toolbar row along the bottom" height="220"></td>
<td align="center" valign="bottom"><img src="img/duo-hero-flat-landscape.jpg" alt="Open flat, landscape: one view across the inner screen with the recents strip on top, a pinned bar along the bottom and the side buttons on the right" height="220"></td>
<td align="center" valign="bottom"><img src="img/duo-hero-book.jpg" alt="Book: recents strip across the top, the terminal on the left and the windows sidebar in a panel on the right" height="220"></td>
</tr>
<tr>
<td align="center"><sub>Closed</sub></td>
<td align="center"><sub>Propped</sub></td>
<td align="center"><sub>Flat, portrait</sub></td>
<td align="center"><sub>Flat, landscape</sub></td>
<td align="center"><sub>Book</sub></td>
</tr>
</table>

On a regular iPhone the closed layout is used (portrait), with the buttons in a top row. On an iPad the open layout is used, and you can open several windows of the app side by side.

## Tools menu

The menu button opens the tools: split view, save and transfer, scrollback, find on screen, new window and more, each with its state. **Settings** is always last. Forms that a tool needs (save, scrollback, find, split chooser) open alone as a sheet with a close button.

## Settings

**Settings** opens a sheet. It starts on the settings of what you are looking at (Exposé, the sidebar, the terminal), and **All Settings** is always the first row, listing every page:

| Page | What it holds |
|---|---|
| **Appearance** | Theme (follow the system, dark or light group and the theme of each) and Terminal (text size, weight, letter spacing, font). |
| **Keyboard** | Which keyboard types into the terminal (the system keyboard or the app's own with the keys tmux needs), the compose button, and how pastes behave. |
| **Top of Screen** | What the top strip of the screen shows. |
| **Side Button Visibility** | Which of the side buttons are shown or collapsed, per posture and orientation. |
| **Gestures** | Two-finger swipes to move between windows, and the terminal arrows. |
| **Diagnostics** | The connection log, and the WebGL renderer switch. |

Below these are the pages TmuxToGo itself provides: Applications and each application's text, sequences and suggestions, and the stoplight integrations.

## Keyboard and typing

The app's keyboard has a row of the keys tmux needs (Esc, Tab, Ctrl, arrows, the tmux prefix), a compose bar for longer text and pictures, and the system keyboard when you prefer it. See [Keyboard shortcuts](keyboard-shortcuts.md) for the chords on a hardware keyboard.

## Privacy and support

<!-- TODO(user): privacy URL -->
<!-- TODO(user): support URL -->
Privacy policy: [link coming]. Support: [link coming]. The app stores your servers and keys on the phone only; nothing leaves it except your SSH connection to your own machine.

## For developers

The app is a separate project. The page-side contract it uses is in [the host bridge reference](reference/host-bridge.md).
