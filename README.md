# webtmux

**webtmux puts your tmux windows in a browser and on your phone.** See at a glance which windows are working, which are waiting for you and which are idle, jump between them with a sidebar, a recents bar, a mosaic or a keystroke, and keep the ones you care about pinned in view. It is built for people who run long jobs and AI coding agents in tmux on one or more machines, and it runs the same way on a laptop browser, on an iPhone Duo (folded or open), on an iPhone and on an iPad.

<table align="center">
<tr>
<td align="center"><a href="screenshots/sidebar-tree.jpg"><img src="docs/img/grid/desktop-sidebar.jpg" alt="The windows sidebar: every session and window with a stoplight" width="225" height="150"></a><br><sub>Sidebar tree</sub></td>
<td align="center"><a href="screenshots/help-overlay.jpg"><img src="docs/img/grid/desktop-help.jpg" alt="The help overlay pointing at every part of the screen" width="225" height="150"></a><br><sub>Help overlay</sub></td>
<td align="center"><a href="screenshots/expose.gif"><img src="docs/img/grid/desktop-expose.jpg" alt="Exposé: every window as a live tile" width="225" height="150"></a><br><sub>Exposé mosaic</sub></td>
<td align="center"><a href="screenshots/split-view.gif"><img src="docs/img/grid/desktop-split.jpg" alt="Split view: two windows in one tab" width="225" height="150"></a><br><sub>Split views</sub></td>
</tr>
<tr>
<td align="center"><a href="docs/img/duo-recents-closed.jpg"><img src="docs/img/grid/duo-closed.jpg" alt="Duo closed: outer screen with the recents strip" width="225" height="150"></a><br><sub>Duo closed</sub></td>
<td align="center"><a href="docs/img/duo-hero-propped.jpg"><img src="docs/img/grid/duo-propped.jpg" alt="Duo propped: terminal on top, sidebar below" width="225" height="150"></a><br><sub>Duo propped</sub></td>
<td align="center"><a href="docs/img/duo-sidebar-flat-landscape.jpg"><img src="docs/img/grid/duo-flat.jpg" alt="Duo open flat, landscape" width="225" height="150"></a><br><sub>Duo flat</sub></td>
<td align="center"><a href="docs/img/duo-hero-book.jpg"><img src="docs/img/grid/duo-book.jpg" alt="Duo book: terminal left, panel right" width="225" height="150"></a><br><sub>Duo book</sub></td>
</tr>
</table>

[Install](#install) | [Quick start](#quick-start-2-minutes) | [iPhone Duo](#webtmux-on-iphone-duo) | [What you can do](#what-you-can-do) | [Documentation](#documentation) | [Troubleshooting](#troubleshooting) | [Security](#security)

## Install

webtmux needs **tmux** and **ssh** on the machines involved, nothing else. If `ssh <machine>` works, so does the launcher. Missing one? See [Requirements](docs/install.md#installing-ssh-and-tmux).

Download the **launcher**, `webtmux-launch`, for the computer you sit at, from the [latest release](https://github.com/sparant/webtmux/releases/latest):
[Apple Silicon](https://github.com/sparant/webtmux/releases/latest/download/webtmux-launch-darwin-arm64) |
[Intel Mac](https://github.com/sparant/webtmux/releases/latest/download/webtmux-launch-darwin-amd64) |
[Linux x64](https://github.com/sparant/webtmux/releases/latest/download/webtmux-launch-linux-amd64) |
[Windows x64](https://github.com/sparant/webtmux/releases/latest/download/webtmux-launch-windows-amd64.exe) |
[Windows on Arm](https://github.com/sparant/webtmux/releases/latest/download/webtmux-launch-windows-arm64.exe)

```bash
curl -fsSL -o webtmux-launch \
  https://github.com/sparant/webtmux/releases/latest/download/webtmux-launch-darwin-arm64   # pick your platform
chmod +x webtmux-launch
```

The launcher installs webtmux itself on whatever machine it connects to. To run `webtmux` directly instead, or to verify checksums and build from source, see [Install](docs/install.md) and [Building](docs/building.md).

On a phone, install the app instead: <!-- TODO(user): App Store / TestFlight URL --> [App Store link coming]. See [webtmux on iPhone Duo](#webtmux-on-iphone-duo).

## Quick start (2 minutes)

Point the launcher at any machine you can already SSH to:

```bash
./webtmux-launch linuxbox        # or you@203.0.113.10, ssh://you@host:38242, an ~/.ssh/config alias
```

It installs webtmux on that machine if needed, starts it, tunnels it back to you, opens your browser and reconnects when the link drops. You should see your tmux windows with a stoplight dot on each, a recents bar along the top and, on the left, the windows sidebar (`Ctrl+Option+W`).

Then:

1. **Hold `Ctrl+Option` (`Ctrl+Alt` off a Mac) for a second.** A help overlay points at every part of the screen and what its keys do. Nothing else to read.
2. **Press `Ctrl+Option+F`** for the Exposé mosaic of every window, or `Ctrl+Option+W` for the sidebar.
3. **Set up the stoplights** (one time, on the tmux machine) so windows report working, waiting or idle: [Stoplights](docs/stoplights.md). The launcher can do it for you.

For the tmux on the computer you are sitting at, run `./webtmux-launch` with no target. Prefer no launcher? Run `webtmux` on the tmux machine and open <http://localhost:8080>: [Running webtmux](docs/running.md).

## webtmux on iPhone Duo

The Webtmux app is built first for the iPhone Duo. It connects over SSH to a machine with tmux, installs webtmux there the first time, and arranges everything for how the Duo is folded. The layout changes live as you fold and unfold; the connection and your windows stay put.

<table align="center">
<tr>
<td align="center" valign="bottom"><img src="docs/img/duo-recents-closed.jpg" alt="Closed: the outer screen with the recents strip along the top and the side bar buttons down the right edge" height="260"></td>
<td align="center" valign="bottom"><img src="docs/img/duo-sidebar-propped.jpg" alt="Propped: a terminal in the top half and the windows sidebar in the bottom half" height="260"></td>
<td align="center" valign="bottom"><img src="docs/img/duo-sidebar-flat-portrait.jpg" alt="Open flat, portrait: one view with the recents strip on top, the toolbar above the keyboard and the sidebar floating over the terminal" height="260"></td>
<td align="center" valign="bottom"><img src="docs/img/duo-sidebar-flat-landscape.jpg" alt="Open flat, landscape: one view across the inner screen with the recents strip on top, the side buttons on the right and the sidebar floating over the terminal" height="260"></td>
<td align="center" valign="bottom"><img src="docs/img/duo-sidebar-book.jpg" alt="Book: a terminal on the left and the windows sidebar in a panel on the right" height="260"></td>
</tr>
<tr>
<td align="center"><sub>Closed</sub></td>
<td align="center"><sub>Propped: top and bottom</sub></td>
<td align="center"><sub>Flat, portrait</sub></td>
<td align="center"><sub>Flat, landscape</sub></td>
<td align="center"><sub>Book: side by side</sub></td>
</tr>
</table>

**Closed** (outer screen). The window fills the screen with your recents along the top. Everything you need sits in the system's side bar down the right edge: the menu and Servers, the connection status, tools, NORMAL/COPY and the windows sidebar. Works in portrait and landscape.

**Propped** (partly folded, fold across: top and bottom). Terminals fill the top half. The bottom half is a panel for the windows sidebar, pinned windows, Exposé or the keyboard, with a column of buttons down its edge and a row of buttons along its bottom. The terminal you are reading never moves while you browse windows below it.

**Book** (partly folded, fold down the middle: side by side). Terminals on the left, the panel on the right: windows, pinned windows or Exposé, with the keyboard spanning both halves along the bottom when you type.

**Open flat**, landscape or portrait. One full view across the whole inner screen, over the fold, with the recents strip along the top. In landscape the side buttons are down the right edge as in the closed layout; in portrait the full toolbar is in a row along the bottom, just above the keyboard.

**Where things are on the Duo**

| You want | Closed | Propped (top and bottom) | Book (side by side) | Open flat |
|---|---|---|---|---|
| Switch windows | recents strip; windows button opens the sidebar over the terminal | sidebar in the bottom panel | sidebar in the right panel | recents strip on top |
| See every window | Exposé from the app buttons | Exposé in the bottom panel | Exposé in the right panel | Exposé over the view |
| Watch a pinned window | pinned bar floats over the terminal | pins in the bottom panel | pins in the right panel | pinned bar or corner boxes |
| Type | keyboard over the window | keyboard in the bottom half, terminals stay above | keyboard across both halves | keyboard over the lower part |
| Tools, status, NORMAL/COPY | side bar buttons | column of buttons down the panel's edge | side bar buttons | side bar (landscape) or toolbar row along the bottom (portrait) |

Everything below under [What you can do](#what-you-can-do) works on the Duo, and each feature says where it lives in each posture. Details, settings pages and what you need: [webtmux on iPhone, iPhone Duo and iPad](docs/iphone-app.md).

**Also on iPhone and iPad.** A regular iPhone uses the closed layout, with the buttons in a row across the top. An iPad uses the open layout and can show several windows of the app side by side.

## What you can do

### See what needs you: stoplights and alerts
![Stoplights replayed: windows report green, one drops to amber and its tab flashes, another drops to red so the attention arrow flashes](screenshots/stoplights.gif)

A dot on every window shows working, waiting for you or idle and for how long. When a window stops working while you look elsewhere, everything that shows it flashes until you look. Perfect for AI coding agents: know when they are done or need input. On the Duo the dots are in the recents strip, the sidebar and every tile. [Stoplights](docs/stoplights.md)

### Find any window: sidebar, recents and Exposé
<table>
<tr>
<td valign="top"><img src="screenshots/expose.gif" alt="Exposé replayed: every window as a live tile, filter by typing, press to jump" height="220"></td>
<td valign="top">
<img src="docs/img/duo-sidebar-propped.jpg" alt="The windows sidebar in the bottom panel of a propped Duo" height="220"> <img src="docs/img/duo-expose-propped.jpg" alt="Exposé in the bottom panel of a propped Duo" height="220"> <img src="docs/img/duo-recents-closed.jpg" alt="The recents strip on the closed Duo outer screen" height="220">
</td>
</tr>
</table>

The sidebar lists every session and window (create, rename, reorder, link, delete). The recents bar keeps your last windows one tap away. Exposé shows every window as a live tile. Pointing at any of them previews it in place. On the Duo these fill the panel half. [Navigating windows](docs/navigating-windows.md)

### Keep windows in view: pinned windows and picture-in-picture
<table>
<tr>
<td valign="top"><img src="screenshots/preview-pip.gif" alt="Pinned windows: a docked bar plus corner picture-in-picture boxes" height="220"></td>
<td valign="top">
<img src="docs/img/duo-pinned-book.jpg" alt="Pinned windows as tiles in the right panel of a Duo in book posture" height="220"> <img src="docs/img/duo-pinned-propped.jpg" alt="Pinned windows in the bottom panel of a propped Duo" height="220">
</td>
</tr>
</table>

Pin a window to a bar along the screen edge or float it in a corner, and watch it while you work in another. On the Duo the pins fill the panel half as pages of tiles. [Pinned windows](docs/navigating-windows.md#pinned-windows-and-picture-in-picture)

### Work in several places: split views
![Split views: two windows side by side in one browser tab](screenshots/split-view.gif)

Show several windows at once, each following its own tmux client, without touching tmux panes. [Split views](docs/navigating-windows.md#split-views-not-tmux-panes)

### Read, search and mark the whole scrollback
<table>
<tr>
<td valign="top"><img src="screenshots/scrollback-reader.jpg" alt="A capture: a read-only view of a pane's whole history with the find bar matching in it" height="220"></td>
<td valign="top">
<img src="docs/img/duo-find-closed.jpg" alt="Tools, Find on screen on the closed Duo" height="220"> <img src="docs/img/duo-copymode-propped.jpg" alt="Copy mode on in the top half of a propped Duo" height="220">
</td>
</tr>
</table>

Open a read-only capture beside the live pane, find over tmux's history with highlights that stay, and mark lines that stay with their text. On the phone, **Tools > Find on screen**. [Copy, capture, find](docs/copy-capture-find.md)

### Copy several things, paste them one at a time
<table>
<tr>
<td valign="top"><img src="screenshots/copy-buffers.gif" alt="Copy buffers: a list in the sidebar, one of which is the clipboard" height="220"></td>
<td valign="top">
<img src="docs/img/duo-copy-buffers-book.jpg" alt="The copy buffers section in the right panel of a Duo in book posture (empty list)" height="220">
</td>
</tr>
</table>

A list of copy buffers in the sidebar, and a program's "press c to copy" lands on the clipboard of the device you are holding. [Copy buffers](docs/copy-capture-find.md#copy-buffers)

### Move files
<table>
<tr>
<td valign="top"><img src="screenshots/file-transfer.jpg" alt="Save and transfer: saving a pane buffer and uploading files" height="220"></td>
<td valign="top">
<img src="docs/img/duo-transfer-flat-portrait.jpg" alt="The Save Buffer sheet on a Duo opened flat in portrait" height="220">
</td>
</tr>
</table>

Save a pane's buffer to a file on either machine, upload and download files. [Saving and transfers](docs/saving-and-transfers.md)

### Make it yours: themes, fonts and settings
<table>
<tr>
<td valign="top"><img src="screenshots/terminal-rendering.jpg" alt="Glyph fidelity: box drawing and powerline glyphs rendering cleanly across three tmux panes" height="220"></td>
<td valign="top">
<img src="docs/img/duo-settings-first-closed.jpg" alt="Settings on the closed Duo, opening on the terminal page, with All Settings as the first row" height="220">
</td>
</tr>
</table>

Dark and light themes, text size, weight, spacing and a built-in font so every device draws the same letters. In the app: Settings > Appearance. [Appearance](docs/appearance-and-input.md)

### Your tmux muscle memory carries over
<table>
<tr>
<td valign="top"><img src="screenshots/keyboard-shortcuts.jpg" alt="The shortcuts overlay: every global chord with modifier labels matching your OS" height="220"></td>
<td valign="top">
<img src="docs/img/duo-keyboard-propped.jpg" alt="The app keyboard and its key row in the bottom half of a propped Duo" height="220"> <img src="docs/img/duo-keyboard-book.jpg" alt="The keyboard across the bottom of a Duo in book posture" height="220">
</td>
</tr>
</table>

`Ctrl+Option` replaces tmux's `Ctrl+B` prefix: `Ctrl+Option+W` is `Ctrl+B, w`. On the Duo, a key row with the keys tmux needs sits above the keyboard. [Keyboard shortcuts](docs/keyboard-shortcuts.md)

### Stay connected
<table>
<tr>
<td valign="top"><img src="screenshots/connection-spinner.gif" alt="The link light: green while connected, orange while waiting on tmux, red when the link is lost" height="220"></td>
<td valign="top">
<img src="docs/img/duo-link-closed.jpg" alt="The link light on the closed Duo outer screen, green while connected" height="220"> <img src="docs/img/duo-linkmenu-closed.jpg" alt="The link menu on the closed Duo" height="220">
</td>
</tr>
</table>

A link light shows the connection's health; the launcher and the app reconnect by themselves after a network change or a sleep, and your layout comes back exactly as it was ([view profiles](docs/view-profiles.md), [connection](docs/connection-and-tmux.md)).

## Documentation

**Getting started**: [Install](docs/install.md) | [Running webtmux](docs/running.md) | [The launcher, `webtmux-launch`](docs/launcher.md) | [webtmux on iPhone, iPhone Duo and iPad](docs/iphone-app.md) | [Troubleshooting](docs/troubleshooting.md)

**Using it**: [Navigating windows](docs/navigating-windows.md) | [Stoplights and work alerts](docs/stoplights.md) | [Copy, capture, find and marks](docs/copy-capture-find.md) | [Saving and transfers](docs/saving-and-transfers.md) | [Appearance and input](docs/appearance-and-input.md) | [Keyboard shortcuts](docs/keyboard-shortcuts.md) | [View profiles and saved state](docs/view-profiles.md) | [Connection health and tmux settings](docs/connection-and-tmux.md)

**For developers**: [Building from source](docs/building.md) | [Releasing](docs/releasing.md) | [Contributing](CONTRIBUTING.md) | Reference: [WebSocket protocol](docs/reference/websocket-protocol.md), [launcher socket](docs/reference/launcher-socket.md), host bridge ([overview](docs/reference/host-bridge.md), [layout](docs/reference/host-bridge-layout.md), [settings](docs/reference/host-bridge-settings.md), [input](docs/reference/host-bridge-input.md), [views](docs/reference/host-bridge-views.md))

## Troubleshooting

| Problem | Try |
|---|---|
| Stoplights stay grey | They need a one-time setup on the tmux machine: [Stoplights](docs/stoplights.md). |
| Link light orange or red, terminal silent | Click the light and choose **Reconnect now**. [Connection health](docs/connection-and-tmux.md). |
| Controls greyed out | webtmux was started without `-w`, so it is watch-only. [Running](docs/running.md#watch-only-mode). |
| Refuses to start on a network address | Plain HTTP is served on this machine only; use the launcher or a tunnel. [Reaching webtmux](docs/running.md#reaching-webtmux-from-other-machines). |
| Window looks cropped on the phone | tmux sizes to the last device that typed; tap the chip for **Fit to phone**. [Appearance](docs/appearance-and-input.md). |
| Launcher cannot connect | If `ssh <target>` fails, fix ssh first. [Launcher](docs/launcher.md). |

More in [Troubleshooting](docs/troubleshooting.md).

## Security

- SSH is the way in: the launcher and the app sign you in over an SSH login you control; nothing about the URL is secret.
- webtmux listens on this machine only (loopback or a Unix socket) and refuses plain HTTP on any other address.
- The app's SSH key is created on the phone and never leaves it; the first connection to a server shows its fingerprint and pins it.
- The launcher carries no webtmux binary; it installs the release it was built with, from GitHub, and never upgrades your machine mid-session.
- `--no-auth` exists for testing and is marked not recommended in [Running](docs/running.md).

Reviewing before you trust it, or reporting a vulnerability: [SECURITY.md](SECURITY.md).

## Contributing, license and credits

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and [Building from source](docs/building.md). webtmux is a fork of [gotty](https://github.com/yudai/gotty) by Iwasaki Yudai. MIT License, see [LICENSE](LICENSE).
