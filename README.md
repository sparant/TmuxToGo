# webtmux

**webtmux puts your tmux windows in a browser and on your phone.** See at a glance which windows are working, which are waiting for you and which are idle, jump between them with a sidebar, a recents bar, a mosaic or a keystroke, and keep the ones you care about pinned in view. It is built for people who run long jobs and AI coding agents in tmux on one or more machines, and it runs the same way on a laptop browser, on an iPhone Duo (folded or open), on an iPhone and on an iPad.

<p align="center">
  <img src="screenshots/sidebar-tree.jpg" alt="The windows sidebar: every session with its windows, each row carrying a stoplight and how long it has been that way" width="30%">
  <img src="screenshots/toolbar-recents.jpg" alt="The recents bar: the five most recently used windows with stoplight dots and a flashing attention arrow" width="64%">
</p>
<p align="center">
  <img src="screenshots/help-overlay.jpg" alt="The help overlay: the terminal dimmed with arrows from notes to each part of the screen" width="47%">
  <img src="screenshots/scrollback-reader.jpg" alt="A capture of a pane's whole history with the find bar matching in it" width="47%">
</p>

<!-- TODO(duo-shots): the iPhone Duo images are not captured yet. Each one has a name and a spec in
     docs-plan/SCREENSHOT-SHOTLIST.md. Hero slot: docs/img/duo-hero-propped.png (propped, windows
     sidebar in the bottom half) and docs/img/duo-hero-book.png (book, Exposé in the right half). -->
*iPhone Duo pictures: [coming, see the list of captures](docs-plan/SCREENSHOT-SHOTLIST.md).*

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

<!-- TODO(duo-shots): docs/img/duo-postures-overview.png: all five postures side by side -->

**Closed** (outer screen). The window fills the screen with your recents along the top. Everything you need sits in the system's side bar: the menu and Servers, the connection status, tools, NORMAL/COPY and the windows sidebar. Works in portrait and landscape.
<!-- TODO(duo-shots): docs/img/duo-recents-closed.png, duo-stoplights-closed.png -->

**Propped** (partly folded, fold across: top and bottom). Terminals fill the top half. The bottom half is a panel for the windows sidebar, pinned windows, Exposé or the keyboard, with the recents strip along its top and a column of buttons down its edge. The terminal you are reading never moves while you browse windows below it.
<!-- TODO(duo-shots): docs/img/duo-sidebar-propped.png, duo-expose-propped.png, duo-keyboard-propped.png -->

**Book** (partly folded, fold down the middle: side by side). Terminals on the left, the panel on the right: windows, pinned windows or Exposé, with the keyboard spanning both halves when you type.
<!-- TODO(duo-shots): docs/img/duo-sidebar-book.png, duo-pinned-book.png -->

**Open flat**, landscape or portrait. One full view across the whole inner screen, over the fold. In landscape it keeps the closed layout's recents and side buttons; in portrait it shows the full toolbar with the buttons in a top row, clear of the camera.
<!-- TODO(duo-shots): docs/img/duo-split-flat-landscape.png, duo-appearance-flat-portrait.png -->

**Where things are on the Duo**

| You want | Closed | Propped (top and bottom) | Book (side by side) | Open flat |
|---|---|---|---|---|
| Switch windows | recents strip; windows button opens the sidebar over the terminal | sidebar in the bottom panel | sidebar in the right panel | recents strip (landscape) or full toolbar (portrait) |
| See every window | Exposé from the app buttons | Exposé in the bottom panel | Exposé in the right panel | Exposé over the view |
| Watch a pinned window | pinned bar floats over the terminal | pins in the bottom panel | pins in the right panel | pinned bar or corner boxes |
| Type | keyboard over the window | keyboard in the bottom half, terminals stay above | keyboard across both halves | keyboard over the lower part |
| Tools, status, NORMAL/COPY | side bar buttons | column of buttons down the panel's edge | side bar buttons | side bar (landscape) or top row (portrait) |

Everything below under [What you can do](#what-you-can-do) works on the Duo, and each feature says where it lives in each posture. Details, settings pages and what you need: [webtmux on iPhone, iPhone Duo and iPad](docs/iphone-app.md).

**Also on iPhone and iPad.** A regular iPhone uses the closed layout, with the buttons in a row across the top. An iPad uses the open layout and can show several windows of the app side by side.

## What you can do

### See what needs you: stoplights and alerts
![Stoplights replayed: windows report green, one drops to amber and its tab flashes, another drops to red so the attention arrow flashes](screenshots/stoplights.gif)

A dot on every window shows working, waiting for you or idle and for how long. When a window stops working while you look elsewhere, everything that shows it flashes until you look. Perfect for AI coding agents: know when they are done or need input. On the Duo the dots are in the recents strip, the sidebar and every tile. [Stoplights](docs/stoplights.md)
<!-- duo: docs/img/duo-stoplights-closed.png -->

### Find any window: sidebar, recents and Exposé
![Exposé replayed: every window as a live tile, filter by typing, press to jump](screenshots/expose.gif)

The sidebar lists every session and window (create, rename, reorder, link, delete). The recents bar keeps your last windows one tap away. Exposé shows every window as a live tile. Pointing at any of them previews it in place. On the Duo these fill the panel half. [Navigating windows](docs/navigating-windows.md)
<!-- duo: docs/img/duo-sidebar-propped.png, duo-expose-propped.png, duo-recents-closed.png -->

### Keep windows in view: pinned windows and picture-in-picture
![Pinned windows: a docked bar plus corner picture-in-picture boxes](screenshots/preview-pip.gif)

Pin a window to a bar along the screen edge or float it in a corner, and watch it while you work in another. On the Duo the pins fill the panel half as pages of tiles. [Pinned windows](docs/navigating-windows.md#pinned-windows-and-picture-in-picture)
<!-- duo: docs/img/duo-pinned-book.png -->

### Work in several places: split views
![Split views: two windows side by side in one browser tab](screenshots/split-view.gif)

Show several windows at once, each following its own tmux client, without touching tmux panes. [Split views](docs/navigating-windows.md#split-views-not-tmux-panes)
<!-- duo: docs/img/duo-split-flat-landscape.png -->

### Read, search and mark the whole scrollback
![A capture: a read-only view of a pane's whole history with the find bar matching in it](screenshots/scrollback-reader.jpg)

Open a read-only capture beside the live pane, find over tmux's history with highlights that stay, and mark lines that stay with their text. On the phone, **Tools > Find on screen**. [Copy, capture, find](docs/copy-capture-find.md)
<!-- duo: docs/img/duo-capture-propped.png -->

### Copy several things, paste them one at a time
![Copy buffers: a list in the sidebar, one of which is the clipboard](screenshots/copy-buffers.gif)

A list of copy buffers in the sidebar, and a program's "press c to copy" lands on the clipboard of the device you are holding. [Copy buffers](docs/copy-capture-find.md#copy-buffers)
<!-- duo: docs/img/duo-copy-buffers-book.png -->

### Move files
![Save and transfer: saving a pane buffer and uploading files](screenshots/file-transfer.jpg)

Save a pane's buffer to a file on either machine, upload and download files. [Saving and transfers](docs/saving-and-transfers.md)
<!-- duo: docs/img/duo-transfer-flat-portrait.png -->

### Make it yours: themes, fonts and settings
![Glyph fidelity: box drawing and powerline glyphs rendering cleanly across three tmux panes](screenshots/terminal-rendering.jpg)

Dark and light themes, text size, weight, spacing and a built-in font so every device draws the same letters. In the app: Settings > Appearance. [Appearance](docs/appearance-and-input.md)
<!-- duo: docs/img/duo-appearance-flat-portrait.png -->

### Your tmux muscle memory carries over
![The shortcuts overlay: every global chord with modifier labels matching your OS](screenshots/keyboard-shortcuts.jpg)

`Ctrl+Option` replaces tmux's `Ctrl+B` prefix: `Ctrl+Option+W` is `Ctrl+B, w`. On the Duo, a key row with the keys tmux needs sits above the keyboard. [Keyboard shortcuts](docs/keyboard-shortcuts.md)
<!-- duo: docs/img/duo-keyboard-propped.png -->

### Stay connected
![The link light: green while connected, orange while waiting on tmux, red when the link is lost](screenshots/connection-spinner.gif)

A link light shows the connection's health; the launcher and the app reconnect by themselves after a network change or a sleep, and your layout comes back exactly as it was ([view profiles](docs/view-profiles.md), [connection](docs/connection-and-tmux.md)).
<!-- duo: docs/img/duo-link-closed.png -->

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
