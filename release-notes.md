# webtmux v0.6.0 — phones, themes and shared state

webtmux puts your tmux sessions in a browser: every window visible at a glance,
stoplights that show which windows are working, which are waiting on you and
which are idle, and tmux's own keys with Ctrl+Alt in place of the prefix.
`webtmux-launch` gets it onto any machine you can SSH to in one command, and the
target needs only `ssh` and `tmux`.

What is new since v0.5.0: the page works with a finger. A swipe scrolls the
terminal, a long press selects and copies, two fingers pan, and a window bigger
than the phone can be panned around. The terminal has new themes and a bundled
font, and the rest of the page follows the theme. Copy buffers, the split layout
and the pinned windows (until now "the preview") are shared live by every browser
on the tmux server. Plain HTTP is refused on anything but loopback. Apps that show
the page in a web view get a host bridge to lay it out and drive it.

## Touch and phones

- **A swipe scrolls the terminal, never the page.** A one-finger swipe is sent
  as mouse wheel steps, so it scrolls tmux's history, or reaches the program or
  tmux's `mouse on` just as a wheel does.
- **Long-press to select.** Hold a finger still for about half a second to select
  the word under it, then drag to extend. The pane goes into copy mode as you drag,
  so output cannot move the text away, and dragging past the pane's edge scrolls the
  history. A quick swipe is still a scroll.
- **Copy and paste by touch.** A Copy / Paste bubble appears where the finger
  lifts. Each filled entry in the sidebar's clipboard has a Paste button, the
  sidebar has "Paste clipboard", and the bottom bar has Paste. Where the browser
  will not read the clipboard, a paste box takes iOS's own Paste. A copy made inside
  the terminal (a tmux yank, a program's OSC 52) that the browser refuses shows
  "Tap to copy to clipboard".
- **The on-screen keyboard.** When it opens, the bottom of the focused pane is
  brought just above it. While you type, a cursor line hidden under it is brought
  into view. Two fingers drag the page to see what the keyboard covers. When the
  keyboard closes, the page goes back to the top.
- **A tap focuses the view it lands on**, every time. On iOS a tap on another
  split view used to move the focus only some of the time.
- **A window bigger than the phone.** tmux sizes a window to the client that typed
  last, so a session a bigger computer is typing in shows on a phone as a crop. A
  chip in the terminal's corner says so ("cols × rows of W × H"), markers show the
  sides that have more, and two fingers drag the crop around. The chip offers Fit to
  phone (left out on a read-only server) and Show all, which picks a text size that
  shows the whole window. The first keystroke after a pan brings the view back to
  the cursor.
- **Pinch** changes the text size in 2px steps, only for a large movement.
- **"Live ↓".** While a pane is scrolled back or a crop is panned, a "Live ↓"
  button sits over the terminal on touch screens. A tap leaves copy mode and
  follows the cursor again. Scrolling back down to the bottom by finger now also
  ends up live, rather than frozen in copy mode at the bottom.
- **Scrub the pinned tiles.** Put a finger on a pinned tile and slide it across
  the others: the focused view previews the window under the finger. Lifting the
  finger ends the preview, and a quick tap still switches. Exposé's tiles do the
  same where its header is compact.
- **A tap never opens a hover hint.** Tapped buttons used to bring up their hover
  card after the tap and leave it up. A finger landing closes any open hint.
  A trackpad or mouse on a touch device keeps its hints.
- **The recents strip scrolls sideways on a touch screen** instead of queueing
  tabs out of reach, and keeps the active tab on screen.
- **Phone width opens on the terminal.** Under 660px wide the sidebar starts
  closed, and the first-run help does not show unless asked for (Ctrl+Alt+?). On a
  touch-only device the help says "Tap anywhere to dismiss", and a tap does.
- **Toolbar tools fit a narrow screen.** When the unfolded tools do not fit the
  toolbar, they hang in a tray under it, on as many rows as they need, instead of
  pushing the toolbar's buttons off the right edge.

## Themes and font

- **Terminal themes** in the 🖱 menu: **Soft** (the new default: warm off-white on
  dark grey, muted colours), **Light** (dark text on warm paper), three warmer
  versions of Light (**Cream**, **Linen**, **Parchment**), and **Classic**, the old
  light grey on black.
- **The page follows the theme.** The toolbar, sidebar, menus, popups, overview and
  pinned frames are warm charcoal with an amber highlight on Soft and light grey with
  dark text on the light themes. The accent colour (the active recents tab, the
  focused sidebar row, headings) is clay on Soft, terracotta on the light themes and
  red on Classic. Classic looks as before.
- **Monaspace Argon is built in** and is the default font, so every device, an
  iPhone included, draws the same letters. Box drawing, braille spinners and other
  symbols it lacks still come from the fallback fonts. A font you pick replaces it.
- **Text weight** (Regular or Light) and **letter spacing** (0–2px in half steps)
  are in the same menu. All of these are kept per browser.
- **A loading screen in the theme's colours** shows from the first moment, counting
  seconds and, after 2 seconds, what it is waiting for (the page's code, the server,
  tmux). The page used to stay blank, then blue, for seconds on a slow network.

## Pinned windows, Exposé and the sidebar

- **The preview is now called "Pinned"**, and moving a pinned window to a screen
  corner is called **Float** ("Float in the top-right corner"). Ctrl+Alt+I pins and
  unpins, Ctrl+Alt+Shift+I floats, Ctrl+Alt+H hides and shows all pinned windows.
- **A pin in each sidebar window row.** Hovering a row shows a pin left of its ×; it
  pins or unpins that window without switching to it. A pinned window keeps its pin
  lit.
- **A window that closes leaves the pinned bar and its corner box**, in every
  browser, instead of staying as a dimmed "window closed" tile.
- **Pinned tiles under a finger:** a tap selects the window when the finger lifts,
  wherever on the tile it lands. While a preview shows, a tap anywhere off the tiles
  ends it and does nothing else.
- **Exposé gets a compact header** where room is short (a box under 600px high or
  700px wide, or a touch screen): one row with the filter, the count and an options
  button. Show, Search, Grid and Sort are in the sheet it opens, with Reset, and a
  dot on the button says one of them is not at its default. Its tiles then look and
  behave like the pinned tiles: a picture with one line for the stoplight, index and
  name.
- **Exposé's 3×3 is "3×3 (adaptive)"**: when Exposé has the half of a split screen
  (under 60% of the window's area), it shows 2 × 3 tiles in a tall half and 3 × 2 in
  a wide one. Full-screen Exposé is still 3 × 3.
- **The folded toolbar is shorter**: the status gear, the recents strip, ⋯,
  NORMAL/COPY and ☰. ⌨ (shortcuts) and Recent ▾ lead the ⋯ tools, and 👁 (show /
  hide pinned windows) sits among them.

## Shared between browsers

- **Copy buffers are tmux's paste buffers.** Every browser on the tmux server sees
  the same list, newest first, and so does tmux: its own yanks and `set-buffer` show
  up in the list, and `paste-buffer` and `choose-buffer` see webtmux copies. What
  Ctrl/Cmd+V pastes in one browser is not changed by another browser's copy. Clips
  over 100 KB, read-only servers and older servers keep buffers in the tab as before.
- **The split layout is mirrored live.** A split made in one browser appears in every
  other open browser at once, not on its next reload. Sizes and focus stay per
  browser.
- **The pinned windows are the same everywhere, live.** Two open browsers used to
  keep their own and overwrite each other.
- **Two browsers visiting windows at the same moment keep both visits** in the
  recents strip and the Ctrl+Alt+L order; one used to erase the other's.

## Copying, reading and the terminal

- **Save & transfer can copy the whole buffer to the clipboard.** "Copy entire
  buffer to clipboard" sits beside Download and copies the same text (the whole
  scrollback, or the screen), and says how many lines it copied or why the browser
  refused.
- **Tab and Shift+Tab leave copy mode and reach the program**, so shell completion
  and Claude Code's Shift+Tab work on the first press from a scrolled-back pane.
- **Drag-selecting the top lines works.** A drag now scrolls the history only once
  the pointer is past the pane's edge, not while it is on the first or last lines.
- **A reader re-reads only when asked** (↻, the badge, a mark it lacks). It used to
  replace a fresh copy by itself within seconds, which lost your place in programs
  that redraw their history.
- **A page that comes back on screen redraws.** A terminal that was briefly hidden
  could come back garbled until a window switch, or shrink the tmux window to two
  columns for every client. Now a too-small box is never sent to tmux, and the page
  re-fits and repaints its views when it becomes visible again.

## Connection status

- **Three colours in every theme**: green while connected, orange while
  reconnecting (pulsing) or while tmux answers slowly (steady), and red when the
  connection is gone and nothing is retrying it. Reduced motion stops the pulse.
- **Reconnect now.** When the light is not green, the link menu offers Reconnect
  now: every terminal opens its connection again at once, including a socket that
  is open but silent.

## Security

- **Plain HTTP is refused off loopback.** The default address is now `127.0.0.1`.
  Any other address needs `--tls`, or `--allow-insecure-http`
  (`GOTTY_ALLOW_INSECURE_HTTP=true`) for a network that is already encrypted, such
  as Tailscale, a TLS proxy or a container port published only on the host's
  loopback. webtmux logs a warning while that flag is in effect. Unix sockets are not
  affected. The README's "Reaching webtmux from other machines" lists the options.

## The launcher

- **A launch that has not come up when the network changes is started over** once
  it is 6 seconds old, instead of waiting until the SSH keepalives give up.
- **The browser's port is listened on again if the system takes it away**, as iOS
  does with a suspended app, instead of the page staying dead while SSH reconnects.
- **Stopping a launch stops its downloads.** A cancelled or bad download leaves
  nothing in the cache; a binary is cached only once it is complete and matches the
  release's checksums.
- **Attaching to a session name tmux still holds joins it** instead of failing, when
  a view reconnects before tmux has removed its previous session.

## For apps that host the page (Host bridge)

An app that shows webtmux in a web view (the iPhone app, in a `WKWebView`) can now
lay the page out, drive it and follow its state. The bridge exists only when the
app registers the `webtmuxHost` message handler; in a browser nothing changes. The
page says `bridge: 2`, and everything below is listed in `hello.features` or
`hello.commands`. The README's "Host bridge" section is the contract.

- **The bridge itself**: `hello`, a coalesced `state` message, `setProfile` and
  `command` (`toggleSidebar`, `toggleCopyMode`, `toggleTools`, `openStatus`,
  `showPanel`). The profile's `toolbar: 'recents'` and `hostControls` (`status`,
  `tools`, `mode`, `sidebar`, and later `expose`, `pinned`) leave controls to the app,
  and `insets` keep the page clear of the app's edges. Hosted, the page's background
  in those insets is the terminal's colour.
- **Input** (version 2): `key`, `text` and `paste` commands, the `hostInput` profile
  flag (the page leaves the keyboard to the app, and draws the focused cursor on the
  terminal being typed into) and the `inputTarget` state field.
- **Panel region**: `panelRegion` and `hinge` keep the terminals out of a part of the
  screen, and `showPanel` fills it with the sidebar, the pinned windows, Exposé or a
  **Last used** panel of recent windows (paged by flick, by the dots, or by dragging
  along the dots). A panel shown there changes nothing saved outside it. In a wide
  region the sidebar lists a session's windows in two columns. The layout is
  recomputed on every resize.
- **Placement**: `blocked` rectangles (a camera housing), `sidebar: 'floating'`,
  `toolbarPlace` (`'panel'` puts the toolbar row at the top of the region, `'span'`
  across a side-by-side split), `toolbarHidden` (no toolbar row while the app's
  keyboard is up) and `panelOverlay` (the region over the terminals, without resizing
  them, while a field in it is typed in).
- **State and echo**: `profileEcho` (`getProfile()`, `getLayout()` and a `profile`
  message), `statusOpen`, `exposeOpen` and `lastUsedOpen`, with `setExpose`,
  `setPreviewShown` and `setLastUsed` (Last used over the terminals outside a region).
- **Settings**: `getSettings()`, `setSetting`, `runAction` and a `settings` message
  for Exposé, the sidebar, the pinned windows, the terminal, tmux, the toolbar and
  the tools. `hostSettings` leaves a group's controls to the app, and `openSettings`
  asks the app to open its own settings for a group.
- **Theme**: `hello` carries the terminal theme and a `theme` message follows each
  change, with the toolbar's colours. A `loading` message comes before the page's
  code, with the loading screen's colours.
- **Views**: a page opened at `/?view=<id>` keeps its own split layout and window.
  One window is shown in one view: `state.views`, a `focusView` message when the
  user picks a window another view shows, and a returning view checks the others
  before it claims its windows again (`viewReturn`).
- **Compose**: `pasteDraft`, `getClips()`, `getClip(id)`, `getViewText()` and
  `pasteToHost`, which hands the page's pastes to the app as a `paste` message.
- **Recovery**: `redraw` repaints every view, and `reconnect` reopens every terminal's
  connection; `state.reconnecting` tells reconnecting from lost.
- Hosted, the first-run help shows once per server rather than on every connect, the
  window on screen at connect gets a recents tab, and the status menu opened from the
  app's own status button speaks of the status icon.

## Install

Binaries are release assets, named `webtmux-<os>-<arch>` and
`webtmux-launch-<os>-<arch>` (`.exe` on Windows). No token and no `gh` are
needed. From a laptop:

```bash
curl -fsSL -o webtmux-launch \
  https://github.com/sparant/webtmux/releases/download/v0.6.0/webtmux-launch-darwin-arm64
chmod +x webtmux-launch
./webtmux-launch linuxbox
```

Or run webtmux directly on the tmux machine:

```bash
curl -fsSL -o webtmux \
  https://github.com/sparant/webtmux/releases/download/v0.6.0/webtmux-linux-amd64
chmod +x webtmux
./webtmux -w tmux new-session -A -s main
```

It listens on `127.0.0.1`, and refuses plain HTTP on any other address unless you
pass `--tls` or `--allow-insecure-http`. Reach it from another machine through
`webtmux-launch` or `ssh -L`.

Checksums:

```bash
curl -fsSL -O https://github.com/sparant/webtmux/releases/download/v0.6.0/SHA256SUMS
curl -fsSL -O https://github.com/sparant/webtmux/releases/download/v0.6.0/SHA256SUMS.launcher
sha256sum --check --ignore-missing SHA256SUMS SHA256SUMS.launcher
```

Reproducible from the tag: `make release-from-commit REF=v0.6.0`, and
`make verify-repro REF=v0.6.0` to prove it.

## Upgrading from v0.5.0

- **`-a 0.0.0.0` (or any non-loopback address) without TLS no longer starts.**
  Add `--tls` with a certificate, or `--allow-insecure-http` on a network that is
  already encrypted. A container whose port is published only on the host's loopback
  needs `--allow-insecure-http` too. Leaving out `-a` now means loopback, not every
  interface.
- **"Preview" is now "Pinned"**, and a pinned window in a screen corner is
  "Float". Keys, saved state and settings are unchanged; only the names on screen
  moved.
- **Connection colours are green / orange / red.** Connected used to be the
  toolbar's blue, slow was amber, and red pulsed for any closed socket. Red now means
  nothing is retrying; a reconnect is orange.
- **The terminal starts in the Soft theme** with the bundled Monaspace Argon font.
  Pick Classic in the 🖱 menu for the old black look.
- **Copy buffers are shared through tmux.** A copy in one browser shows in every
  other browser's list, and tmux's own buffers appear in it.
- **The split layout and the pinned windows follow other browsers live.** A change
  made in one open browser rearranges the others.
- **Exposé's 3×3 is "3×3 (adaptive)"** and shows six tiles when Exposé has only
  half the screen. The saved setting is unchanged.
- **A tap on a pinned tile selects when the finger lifts**, and a tap off the
  tiles while a preview shows only ends the preview: it does not reach the terminal.
  Lifting a finger after scrubbing never selects.
- **⌨, Recent ▾ and 👁 moved behind ⋯** in the toolbar.
- **Tab and Shift+Tab in copy mode leave it** and go to the program.
- **At phone width** the sidebar starts closed and the help does not show by
  itself. In an app that hosts the page, the help shows once per server, not on
  every connect.
