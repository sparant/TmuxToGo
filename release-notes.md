# TmuxToGo v1.0.0 — phones, themes and shared state

TmuxToGo puts your tmux sessions in a browser: every window visible at a glance,
stoplights that show which windows are working, which are waiting on you and
which are idle, and tmux's own keys with Ctrl+Alt in place of the prefix.
`tmuxtogo-launch` gets it onto any machine you can SSH to in one command, and the
target needs only `ssh` and `tmux`.

What is new since v0.5.0: the page works with a finger. A swipe scrolls the
terminal, a long press selects and copies, two fingers pan, and a window bigger
than the phone can be panned around. A first tap previews and a second tap
confirms, grips drag windows, tabs and pins, and every control a mouse finds by
hovering is in a "⋯" menu. The terminal has new themes and a bundled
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
  the others: the focused view previews the window under the finger. Only the grip
  drags, so a hold on a tile's body scrubs and never lifts it. Holding at the edge of
  the tiles, or of Exposé, scrolls them while the preview follows. Lifting the
  finger ends the preview, and a quick tap still switches. Exposé's tiles do the
  same where its header is compact.
- **A tap selects, a hold previews.** On the recents strip and the windows list a
  tap on a tab, window row or session tab switches at once. Touch and hold is the
  hover: the item is outlined, its window previews in the focused view with its hint,
  and its pin, × and grip appear. Slide the held finger along the list or strip and
  the preview follows it from entry to entry instead of panning. From a hold, a tap
  on the item switches, a hold on another item moves there, and a tap anywhere else,
  or Escape, goes back to the window you were on and does nothing else. The "+"
  entries and clipboard buffers, marks and captures keep a first tap that previews
  and a second that switches, chooses the mark, copies the buffer or opens the new
  window.
- **The held item shows its controls.** A held recents tab shows its ×, which takes
  it out of Recent. A held window row shows its pin and ×, and a held session tab,
  buffer, mark or capture its ×, all at touch size.
- **"⋯" menus for hover-only controls.** On a touch screen, every item whose
  controls only appear on mouse hover shows a "⋯" that lists its actions in words,
  destructive ones last in red: a window row (Pin / Unpin, Rename, Kill window or
  Remove from this session), a session tab (Rename, Kill session), a "+" entry (Edit
  command, Remove), clipboard, capture and mark rows, a pinned tile (Float in a free
  corner, Move back to the pinned bar, Unpin), and split view headers (move or close
  the view). The recents strip's "⋯", at the end of the strip, holds "Clear the
  recents strip…". The menu is always wholly on screen, clear of the keyboard: beside
  its "⋯" where there is room, a sheet along the bottom on a narrow screen, a grid of
  buttons when a column would not fit. A mouse sees no "⋯" and nothing changes.
- **Drag by the grip.** An armed window row or session tab, the tapped recents tab
  and every pinned tile show a grip of six dots. Drag it to reorder windows (or drop
  a window on another session to link it there), session tabs, recents tabs (or drop
  a tab on a view to show it there) and pinned tiles, in the bar, from a corner back
  into it, and in the paged grid, where holding at the left or right edge turns the
  page. Holding near the edge of a list or strip scrolls it. A lift without moving
  is a tap, and Escape or a second finger cancels. A long press on a tab or row no
  longer starts the system's own drag.
- **Tool forms open alone on a touch screen.** Find, the split chooser, save &
  transfer and the scrollback size open as a panel of their own, laid out like the
  "⋯" menus, instead of a dropdown in the tray.
- **Hover hints stay out of the way of taps.** Tapped buttons used to bring up their
  hover card after the tap and leave it up. A finger landing closes any open hint. A
  trackpad or mouse on a touch device keeps its hints.
- **The recents strip scrolls sideways on a touch screen** instead of queueing
  tabs out of reach, and keeps the active tab on screen.
- **Phone width opens on the terminal.** Under 660px wide the sidebar starts
  closed, and the first-run help does not show unless asked for (Ctrl+Alt+?). On a
  touch-only device the help says "Tap anywhere to dismiss", and a tap does.
- **Toolbar tools fit a narrow screen.** When the unfolded tools do not fit the
  toolbar, they hang in a tray under it, on as many rows as they need, instead of
  pushing the toolbar's buttons off the right edge.
- **Double tap is a double-click.** On a window or session name in the windows
  list it renames, on a divider between split views it evens them out, and on the
  pinned bar's resize grip it resets the bar's size. A single tap never waits for a
  second.
- **A tap in copy mode selects a word.** It used to leave copy mode, as the
  NORMAL/COPY button still does. With a selection showing, a tap only dismisses the
  selection and changes no mode.
- **Drag handles on a selection.** A bar and a knob at each end of a text selection
  can be dragged, by finger or mouse, to extend or shrink it. A terminal that
  reflows dismisses the selection and its handles instead of leaving them behind.
- **Mark and Capture from where you are.** The bubble over a selection has Mark, a
  find's bubble follows its current match as tmux scrolls and can mark it, and a pane
  in copy mode shows a floating Capture button that opens its buffer in the reader.
  Captures has an Add mark button.
- **Renaming keeps its row in view** when the keyboard comes up over the windows list.
- **Keyboard hints only with a keyboard.** The Keyboard shortcuts tool, and the key
  names in hints and menus, show on a touch screen only while a hardware keyboard is
  attached.
- **Copying leaves the keyboard alone.** Copying a selection no longer dismisses the
  on-screen keyboard only for it to bounce straight back.

## Themes and font

- **Terminal themes** in the 🖱 menu: **Soft** (the new default: warm off-white on
  dark grey, muted colours), **Light** (dark text on warm paper), three warmer
  versions of Light (**Cream**, **Linen**, **Parchment**), **TmuxToGo**, the old
  light grey on black, and a new **Classic**, a green-screen terminal in phosphor
  green on black.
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
- **Appearance.** Themes come in a dark and a light group, each with its own
  default, and an Appearance setting picks **Follow OS**, **Always dark** or
  **Always light**. A theme saved by an earlier version carries over: the old
  Classic becomes TmuxToGo. Inside an app that sets light or dark itself the row is
  not offered.
- **Light looks like the Claude app's light mode**: a neutral off-white with
  near-black text. Cream stays the warmer one, and Cream, Linen and Parchment have
  more readable greys and dim text.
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
- **Pinned bar position** (Top, Bottom, Left, Right) is a setting, and a tool in the
  ⋯ tray (▤ ▾) while the docked bar shows, with Reset bar size. On a touch screen the
  bar draws no buttons of its own.
- **Where Pinned owns an area** (the app's full-screen grid and its panel region),
  pinned windows are pages of fixed-size tiles, laid out by Exposé's rule, swiped
  sideways with page dots. A short area gets fewer rows rather than squashed tiles.
- **A pinned window leaves the recents strip only while its tile is on screen.** A
  pinned bar or grid that is not shown no longer hides its windows from the strip.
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
- **Exposé's 3×3 is "3×3 (adaptive)"**: in a phone-sized box it shows 2 × 2 tiles,
  in the half of a split screen 2 × 3 in a tall half and 3 × 2 in a wide one, and
  3 × 3 anywhere bigger.
- **Full-screen Exposé with the compact header has a ×** that closes it without
  picking. A tap that picks a tile and closes Exposé no longer also clicks what was
  under it.
- **The folded toolbar is shorter**: the status gear, the recents strip, ⋯,
  NORMAL/COPY and ☰. ⌨ (shortcuts) and Recent ▾ lead the ⋯ tools, and 👁 (show /
  hide pinned windows) sits among them. The ◳ pin / unpin tool is gone from the tray:
  Ctrl+Alt+I, the sidebar row's pin and the "⋯" menus pin a window.
- **The pinned bar floats or mounts.** *Float* draws it over the terminal, *Mount*
  beside it with the terminal narrowed. Pinned bar placement is a setting and a
  button on the bar, and a pin's hint goes away with its control.
- **Pinned tiles name their window on a line of its own** above the controls, and a
  tile keeps updating after its window moves to another session.
- **The windows list lines its times up.** Each row reserves a right-aligned time,
  as wide as the widest in its column, so the rows' right edges align. Names stay on
  one line with an ellipsis, in boxes of equal size where the list is a grid.
- **Exposé fits the part of the screen the keyboard leaves.** The grid is 3×2 with
  the keyboard open and 2×2 when it is closed, with the compact header clear of the
  keyboard. Exposé's filter keeps its phrase when closed and brings it back when
  opened without a query, as on a desktop.
- **Last used re-ranks at once** when you pick a window, rather than after the hold.

## Shared between browsers

- **Copy buffers are tmux's paste buffers.** Every browser on the tmux server sees
  the same list, newest first, and so does tmux: its own yanks and `set-buffer` show
  up in the list, and `paste-buffer` and `choose-buffer` see TmuxToGo copies. What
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
- **Captures and marks are kept in tmux.** A scrollback capture is a named tmux
  buffer and the marks are a tmux option, so they survive a reload, show in every
  browser on the server and stay out of the copy buffer list.

## View profiles

- **Each kind of device keeps its own layout.** The pins, recents strip, split
  layout and Exposé settings are saved per view profile, so a phone and a desktop no
  longer overwrite each other. A phone's Safari is a desktop profile, the iPhone app
  its own. Name a second one for another screen with `?viewProfile=work`, or pick or
  add one from the 🖱 menu; a new profile starts as a copy of the one you chose it
  from.
- **The look follows the profile.** Text size, theme, weight, spacing and font apply
  on every device of that profile within a moment, without a reload. The save
  directory and the session order are shared by every profile.
- **Upgrading carries your state over.** A profile's first use copies another
  profile's state, or the old shared one; an earlier browser's own look is copied in
  once.

## Connection status

- **Three colours in every theme**: green while connected, orange while
  reconnecting (pulsing) or while tmux answers slowly (steady), and red when the
  connection is gone and nothing is retrying it. Reduced motion stops the pulse.
- **Reconnect now.** When the light is not green, the link menu offers Reconnect
  now: every terminal opens its connection again at once, including a socket that
  is open but silent.
- **The status menu explains the tmux switches.** Its tmux toggles say they change
  the tmux server for every client, and the per-window rename opt-ins have a heading
  and a one-line key.
- **A terminal stuck on "connecting" after quick network changes** now retries: a
  closed connection always reconnects, an old one is ignored, and Reconnect now
  restarts a connection that is only connecting.

## Security

- **Plain HTTP is refused off loopback.** The default address is now `127.0.0.1`.
  Any other address needs `--tls`, or `--allow-insecure-http`
  (`GOTTY_ALLOW_INSECURE_HTTP=true`) for a network that is already encrypted, such
  as Tailscale, a TLS proxy or a container port published only on the host's
  loopback. TmuxToGo logs a warning while that flag is in effect. Unix sockets are not
  affected. The "Reaching TmuxToGo from other machines" section of docs/running.md lists the options.

## The launcher

- **Adopting a running TmuxToGo asks about instances, not sessions.** One port is one
  instance: with one, there is no question; with several, the list has one row per
  port, and the answer is remembered per target while the same ports are running.
  TmuxToGo processes in other containers on the same port no longer show as extra
  rows, and the grouped sessions of split regions and views are never offered. When
  the launcher starts its own TmuxToGo, it takes the session last used with that target
  while it exists.
- **A TmuxToGo this launcher started earlier for the same target is replaced** at
  connect: stopped and started again, tied to the new connection, on the same socket
  or port, instead of a second one starting beside it. The same build is reused, an
  older one is updated to the bundled build, and a newer one is kept: never
  downgraded. A TmuxToGo someone else started is still adopted untouched, and another
  launcher's is left alone.
- **`--tmuxtogo-bundle <dir>`** deploys from a directory of gzipped builds with a
  manifest, as an app ships them: a target whose platform has a build gets it, any
  other target the pinned release. `--tmuxtogo-source` and `--tmuxtogo-binary` still win.
- **Every pushed binary is checked by its hash on the target** before it is
  installed; a transfer cut short is removed instead.
- **A launch that has not come up when the network changes is started over** once
  it is 6 seconds old, instead of waiting until the SSH keepalives give up.
- **After a network change** a tunnel that is up is checked within 2 seconds and
  reconnected at once if the check fails, and a connection that ends is followed at
  once instead of after the grown backoff. A connection kept across sleep counts as
  long-lived when the backoff is reset.
- **Back in the foreground** (for a front-end that reports it, such as the iPhone
  app), the tunnel gets the same 2-second check with a spare connection dialled
  meanwhile, a stuck attempt is started over, and a backoff wait is cut short.
- **The browser's port is listened on again if the system takes it away**, as iOS
  does with a suspended app, instead of the page staying dead while SSH reconnects.
- **Stopping a launch stops its downloads.** A cancelled or bad download leaves
  nothing in the cache; a binary is cached only once it is complete and matches the
  release's checksums.
- **Attaching to a session name tmux still holds joins it** instead of failing, when
  a view reconnects before tmux has removed its previous session.
- **Install tmux from the launcher.** When the target has no tmux, `tmuxtogo-launch`
  offers to install it there over the same connection, asking for the `sudo`
  password only if one is needed, and never logging it.

## For apps that host the page (Host bridge)

An app that shows TmuxToGo in a web view (the iPhone app, in a `WKWebView`) can now
lay the page out, drive it and follow its state. The bridge exists only when the
app registers the `tmuxToGoHost` message handler; in a browser nothing changes. The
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
  One window is shown in one view, counted among one app instance's windows only
  (profile `instance`): a desktop browser is never refused a window. `state.views`, a
  `focusView` message when the user picks a window another view shows, a returning
  view that checks the others before it claims its windows again (`viewReturn`),
  views off screen that hold no window (`viewAway`: `setAway`, `viewsAway`), and a
  pick of another view's window that trades the two views' windows (`viewSwap`).
- **Full screen** (`panelFull`): outside a panel region the windows sidebar and the
  pinned windows open over the whole screen, as pickers, and the terminal keeps its
  size. Both keep clear of blocked rectangles, as Exposé over the whole screen does.
- **Last used as a quick flip** (`lastUsedStep`): one tap flips to the previous
  window, further steps walk the Last used picker, then commit or cancel; `seq`
  numbers each sequence of taps so late steps are refused.
- **Sidebar sections** (`sidebarSections`): `toggleSidebar({ section })`,
  `setSidebar({ open, section })` and `showPanel('windows' | 'marks' | 'clipboard')`
  show one of the sidebar's lists alone, and `state.sidebarSection` says which. The
  marks list shown alone is titled Captures.
- **Find from the host's own field** (`hostFind`): `findOpen`, `findSet`, `findNext`,
  `findPrev`, `findClose`, `state.find`, and with profile `hostFind` the page's find
  posts a `find` message instead of opening its field.
- **Tools**: the tray and the host's tools list come from one definition. Entries
  carry `symbol` (a system symbol name), `on` (shown, or the current choice),
  `hostControl` and `hostHandles`; an entry that only applies while something is on
  screen (`tools.pinnedBar`) is listed only then. Profile `hostHandles` (feature
  `hostHandles`) makes such a tool post `hostTool` instead of opening in the page.
  With `tools` in `hostSettings` a tool's form shows alone. `tools.addFocused` is gone.
- **Compose**: `pasteDraft`, `getClips()`, `getClip(id)`, `getViewText()` and
  `pasteToHost`, which hands the page's pastes to the app as a `paste` message.
- **Recovery**: `redraw` repaints every view, and `reconnect` reopens every terminal's
  connection; `state.reconnecting` tells reconnecting from lost.
- Hosted, the first-run help shows once per server rather than on every connect, and
  the window on screen at connect gets a recents tab. With `status` in `hostControls`
  the status menu shows alone and holds only the connection, speaks of the status
  icon, and Reconnect now closes it.
- **Ready.** A `ready` message says the terminal's first frame is drawn and the
  loading screen has gone; `hello.features` lists it.
- **Exposé filter typed by the host** (`hostExposeFilter`): the app can own the
  Exposé filter field.
- **Pinned windows can float or mount** in the app, and the host's profile carries
  the choice (`pins`).
- **Appearance** (`appearance`: `dark` or `light`) in the profile picks the theme
  group, over TmuxToGo's own Appearance setting.
- **The scroll wheel goes to the program by default** when hosted.
- The windows list in the panel region keeps clear of the bottom inset, and its
  backdrop takes the sidebar's colour so the reserve never shows the terminal's. A
  hosted view can no longer be scrolled sideways in WebKit. With `find` in
  `hostControls`, hints name the host's search button.

## Install

Binaries are release assets, named `tmuxtogo-<os>-<arch>` and
`tmuxtogo-launch-<os>-<arch>` (`.exe` on Windows). No token and no `gh` are
needed. From a laptop:

```bash
curl -fsSL -o tmuxtogo-launch \
  https://github.com/sparant/tmuxtogo/releases/download/v1.0.0/tmuxtogo-launch-darwin-arm64
chmod +x tmuxtogo-launch
./tmuxtogo-launch linuxbox
```

Or run TmuxToGo directly on the tmux machine:

```bash
curl -fsSL -o tmuxtogo \
  https://github.com/sparant/tmuxtogo/releases/download/v1.0.0/tmuxtogo-linux-amd64
chmod +x tmuxtogo
./tmuxtogo -w tmux new-session -A -s main
```

It listens on `127.0.0.1`, and refuses plain HTTP on any other address unless you
pass `--tls` or `--allow-insecure-http`. Reach it from another machine through
`tmuxtogo-launch` or `ssh -L`.

Checksums:

```bash
curl -fsSL -O https://github.com/sparant/tmuxtogo/releases/download/v1.0.0/SHA256SUMS
curl -fsSL -O https://github.com/sparant/tmuxtogo/releases/download/v1.0.0/SHA256SUMS.launcher
sha256sum --check --ignore-missing SHA256SUMS SHA256SUMS.launcher
```

Reproducible from the tag: `make release-from-commit REF=v1.0.0`, and
`make verify-repro REF=v1.0.0` to prove it.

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
  Pick TmuxToGo in the 🖱 menu for the old black look.
- **Copy buffers are shared through tmux.** A copy in one browser shows in every
  other browser's list, and tmux's own buffers appear in it.
- **The split layout and the pinned windows follow other browsers live.** A change
  made in one open browser rearranges the others.
- **Exposé's 3×3 is "3×3 (adaptive)"**: 2 × 2 in a phone-sized box, six tiles when
  Exposé has only half the screen. The saved setting is unchanged.
- **On a touch screen a tap on a recents tab or a window row switches**, and a
  hold previews it. Hover controls are in "⋯" menus, and dragging needs the grip.
  A tap in copy mode selects a word instead of leaving it.
- **Layout is saved per view profile.** A phone and a desktop no longer share pins,
  recents and splits; each device kind starts from a copy of the shared state.
- **A pinned window stays in the recents strip while its tile is not on screen.**
- **The ◳ pin / unpin tool left the ⋯ tray.** Ctrl+Alt+I still pins.
- **A tap on a pinned tile selects when the finger lifts**, and a tap off the
  tiles while a preview shows only ends the preview: it does not reach the terminal.
  Lifting a finger after scrubbing never selects.
- **⌨, Recent ▾ and 👁 moved behind ⋯** in the toolbar.
- **The launcher replaces a TmuxToGo it started earlier for the same target** rather
  than starting another beside it, and asks about ports, not sessions, when it finds
  several running.
- **Tab and Shift+Tab in copy mode leave it** and go to the program.
- **At phone width** the sidebar starts closed and the help does not show by
  itself. In an app that hosts the page, the help shows once per server, not on
  every connect.
