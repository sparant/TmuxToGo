# webtmux v0.5.0 — read the scrollback

webtmux puts your tmux sessions in a browser: every window visible at a glance,
stoplights that show which windows are working, which are waiting on you and
which are idle, and tmux's own keys with Ctrl+Alt in place of the prefix.
`webtmux-launch` gets it onto any machine you can SSH to in one command, and the
target needs only `ssh` and `tmux`.

What is new since v0.4.0: tmux's history can now be read, searched and
bookmarked without leaving the live pane. Find searches the whole scrollback,
and finds can stay highlighted. A reader shows a pane's history in a view of
its own, and marks keep your place in it. The launcher signs the browser in over
SSH instead of with a secret URL. The toolbar folds its tools away so the
recents strip has room, and an idle page sends a small fraction of what it used
to.

## Find, read and mark the scrollback

- **Find in the scrollback** (Ctrl+Alt+S). It searches the focused pane's whole
  tmux history, not just the screen, with real case and regex toggles, an
  "n of N" count and a ▾ list of every match. Stepping to a match scrolls copy
  mode there and tmux highlights it. Matches stay outlined while you scroll.
- **Pinned highlights.** ✎ in the find field pins a find in its own colour, up to
  six of them. Pins stay drawn on every view through scrolling, in normal mode
  and while output arrives.
- **The scrollback reader** (Ctrl+Alt+R, or ≣ among the toolbar's ⋯ tools). It
  draws a copy of the pane's whole buffer, colours kept, in a read-only view in
  place of the focused one. The live pane stays connected underneath and never
  leaves normal mode, so you can read in one place while you type in another.
  Split to see both side by side. Several readers can sit at different places.
  - New output shows as a badge ("N new lines") instead of moving you. When the
    pane is resized or redrawn the reader keeps what it read and says why. A
    click reads again where you are, and "↶ undo" puts back the copy it
    replaced.
  - A reader is a view like any other: a header, the focus frame, Ctrl+Alt+O /
    ; to reach it, Ctrl+Alt+X or Ctrl+Alt+D to close it. Readers appear in the
    recents strip, the Ctrl+Alt+L walk and Exposé.
  - Closing a reader keeps its capture. Captures are listed in the windows
    sidebar under their window, and pointing at one previews it.
- **Marks.** Ctrl+Alt+M marks the line under the cursor (copy mode's cursor in
  copy mode), and `m` marks the clicked line in a reader. A mark on a live pane
  takes a capture first, so it survives a program that clears and redraws itself.
  `[` and `]` step between marks in a reader. Ctrl+Alt+G puts the keyboard on
  the sidebar's marks; pointing at one previews it, and Enter goes there.

## The toolbar and the sidebar

- **The tools fold behind ⋯.** The right edge keeps the sidebar toggle, the
  preview's show / hide and NORMAL/COPY. Split, Exposé, the reader, find, save
  & transfer, scrollback size and the mouse menu sit behind one ⋯ button. The
  page starts with them folded, and at 1366px the strip fits seven tabs instead
  of four.
- **The copy-buffer panel is gone, into the windows sidebar.** The clipboard
  (the copy buffers) is the sidebar's last section, and captures and marks are
  listed by window. Ctrl+Alt+Shift+= puts the keyboard in the clipboard. A copy,
  a mark or a capture floats the sidebar in for a moment with its row lit.
- **The NORMAL/COPY pill flips the focused pane's copy mode.** It no longer opens
  a panel.
- **The sidebar's toggles share one row**: session | all, float | mount and
  pin | auto, each naming both choices and lighting the current one.
- **The bottom bar is picked, not imposed.** The bar of window tabs and
  touch-sized tmux keys used to cover the foot of the terminal in any window
  under 1024px wide. Now it shows only when you pick side | bottom at the foot of
  the sidebar, it takes a row of its own, and its Side button comes back. The
  choice is kept per browser.
- **The mounted windows sidebar is the outermost column**, and a right-docked
  preview bar sits just inside it.

## Text size and font

- **Text size** (Ctrl+Alt+= / Ctrl+Alt+−, or the 🖱 menu): 8–32px, one size for
  every view, kept per browser. A laptop and a large monitor on the same tmux
  server can each have their own.
- **Font**, from the 🖱 menu: Default, the system terminal font, the installed
  faces from a list of about 22 (Nerd Font builds included), or any face you
  name. Each is checked on this machine before it is offered: installed,
  monospaced, and which of the glyphs panes emit (box drawing, braille spinners,
  powerline) it draws at one cell wide. Missing glyphs still fall back as
  before.

## Switching and split views

- **Ctrl+Alt+L opens an alt-tab switcher bar** on a second tap while the chord
  is held, five windows at a time, centred on the view. One tap still flips to
  the last window.
- **Ctrl+Alt+V chooses how to split**, in the middle of the screen: each way the
  screen can split is drawn with the new view lit.
- **A view that needs a window takes the most recent one no view shows.** That
  covers a new split, a view whose window closed, and a view whose recents tab's
  × removed it. A session picked in the sidebar opens on a window no other view
  shows.
- **A window another view shows is not previewed over yours.** That view throbs.
  Picking the window moves the focus there, and nothing moves.
- **Pointing at a view** gives it a dashed cyan border and lights its recents
  tab and sidebar row. Hovering a view's title shows it in full. Double-clicking a
  divider shares the space 50/50.
- **Previews** all wear one throbbing cyan frame, and every other control for the
  previewed window glows on the same beat.
- A window switched into a view takes that view's size at once, instead of on
  the next keystroke.
- After a dropped connection, the keyboard goes back to the highlighted view,
  not to whichever view reconnected last.

## The launcher

- **Signs the browser in over SSH.** The launcher keeps a key per target, hands
  it to webtmux on stdin (never on a command line other users can see), and opens
  the browser on a private login page that trades a one-time token for an
  HttpOnly cookie. On remote targets webtmux listens on a 0600 Unix socket the
  tunnel forwards to, with loopback TCP as the fallback. `--login` signs another
  browser in. The URL path names what it carries: `/tmux/<session>@<host>/`.
- **Reconnects sooner.** A wake from sleep reconnects at once, like a network
  change. The launcher owns the browser's port, so the page's own retries reach
  it and cut a backoff short.
- **Opens the installed Chrome app** on macOS instead of a new tab, when
  webtmux's page is installed as one. If it is not, the launcher says where
  Chrome's "Install page as app…" is.
- **Reports the browser's traffic** through the tunnel: a stamped line a minute
  while there is traffic, with requests and active bandwidth.
  `--traffic-every` sets the interval and `--traffic-log` lists each line's
  requests on the target.
- Every console line is stamped with the local time, and the first line names
  the launcher's own build and path.

## Quieter and smaller

- **An idle page costs little on the wire.** A preview of an unchanged window
  is answered "same", a changed one with only the rows that changed. A layout
  whose only change is activity clocks sends just the clocks. Pane titles, which
  an agent's spinner changed every second, are no longer sent. Two windows
  printing every second used to send 85 KB of layout in 30 seconds, and now send
  about 1 KB.
- A divider or window drag tells tmux the size once it settles, instead of on
  every frame.
- The binaries are 2.6 MB smaller: the pre-fork frontend's unused bundle is gone.

## Security

- A webtmux bound to loopback or a Unix socket requires a loopback `Host`
  header, against DNS rebinding.
- The WebSocket accepts only same-origin connections by default.
- The rate limiter no longer trusts `X-Forwarded-For`.
- Credentials are compared in constant time.
- A secret `--url-path` stays out of the log.

## Install

Binaries are release assets, named `webtmux-<os>-<arch>` and
`webtmux-launch-<os>-<arch>` (`.exe` on Windows). No token and no `gh` are
needed. From a laptop:

```bash
curl -fsSL -o webtmux-launch \
  https://github.com/sparant/webtmux/releases/download/v0.5.0/webtmux-launch-darwin-arm64
chmod +x webtmux-launch
./webtmux-launch linuxbox
```

Or run webtmux directly on the tmux machine:

```bash
curl -fsSL -o webtmux \
  https://github.com/sparant/webtmux/releases/download/v0.5.0/webtmux-linux-amd64
chmod +x webtmux
./webtmux -a 127.0.0.1 -w tmux new-session -A -s main
```

Bind loopback as above unless you mean otherwise: the default address is
`0.0.0.0`, and authentication is HTTP basic auth over plain HTTP.

Checksums:

```bash
curl -fsSL -O https://github.com/sparant/webtmux/releases/download/v0.5.0/SHA256SUMS
curl -fsSL -O https://github.com/sparant/webtmux/releases/download/v0.5.0/SHA256SUMS.launcher
sha256sum --check --ignore-missing SHA256SUMS SHA256SUMS.launcher
```

Reproducible from the tag: `make release-from-commit REF=v0.5.0`, and
`make verify-repro REF=v0.5.0` to prove it.

## Upgrading from v0.4.0

- **Ctrl+Alt+= makes the text bigger.** The copy buffers, which it used to open,
  are on Ctrl+Alt+Shift+=, in the windows sidebar.
- **The copy-buffer panel and the toolbar's marks dropdown are gone.** Their
  lists are in the windows sidebar. The NORMAL/COPY pill flips copy mode instead
  of opening the panel.
- **Most toolbar tools are behind ⋯**, folded on every page load.
- **A narrow window no longer gets the bottom bar by itself.** Pick side |
  bottom at the foot of the windows sidebar to bring it back.
- **Use a v0.5.0 launcher with a v0.5.0 webtmux.** The launcher signs in with
  `--launcher-auth`. A webtmux too old for it fails with a clear message, and a
  launcher installs its own release anyway. `--auth` is now a no-op. Bookmarks to
  the old secret URL no longer work: run `webtmux-launch --login <target>` to
  sign a browser in. The launcher no longer adopts a webtmux that another
  launcher started.
- **Behind a reverse proxy on a loopback-bound webtmux,** pass a loopback `Host`
  through. A cross-origin page can no longer open the WebSocket.
