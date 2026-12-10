# Screenshot & gif harness

Regenerates every screenshot and animated gif in `screenshots/` by launching
the real tmuxtogo binary against a staged tmux server and driving the UI with
Playwright in a throwaway container. No host setup beyond Docker.

```sh
# 1. Build the binary with the build-id stamped (chip shows the commit)
docker run --rm -v "$PWD":/src -w /src -e CGO_ENABLED=0 -e HOME=/tmp golang:1.23 \
  bash -c 'git config --global --add safe.directory "*" >/dev/null; \
    C=$(git rev-parse --short HEAD); T=$(date -u "+%Y-%m-%d_%H:%M:%S"); \
    go build -buildvcs=false -ldflags "-s -w -X main.Version=dev \
      -X tmuxtogo/server.BuildCommit=$C -X tmuxtogo/server.BuildTime=$T" \
      -o tmuxtogo-test .'

# 2. Stills (installs tmux/htop/pygments + playwright npm pkg on first run)
docker run --rm -v "$PWD":/src mcr.microsoft.com/playwright:v1.48.0-jammy \
  bash /src/screenshots/harness/run.sh

# 3. Animated gifs (also needs ffmpeg, installed on first run)
docker run --rm -v "$PWD":/src mcr.microsoft.com/playwright:v1.48.0-jammy \
  bash /src/screenshots/harness/run-gifs.sh

# ...or just the scenes you changed. Re-encoding all nine for a one-feature
# change rewrites binaries nobody looked at and makes the diff unreviewable.
docker run --rm -v "$PWD":/src -e SCENES=copy-buffers \
  mcr.microsoft.com/playwright:v1.48.0-jammy bash /src/screenshots/harness/run-gifs.sh
```

Check what a re-recorded gif actually shows before committing it — pull frames out
with `ffmpeg -i screenshots/<name>.gif -vf "select=not(mod(n\,12))" -vsync 0 f%02d.png`
and look at them. Two takes of the copy-buffers scene were wrong in ways no
assertion would have caught: a row's hover hint covered the very list the frame
existed to show, and every Ctrl+V was a silent no-op because the recording context
had no clipboard permission (the paste path only `console.warn`s).

Pieces:

- `boot-tmux.sh` — stages 3 tmux sessions / 9 windows of realistic content
  (pygmentized source, a rolling build, request logs, htop, a pane grid, …) on a
  private socket.
- `attach.sh` — the command tmuxtogo spawns per connection. Like the real
  `attach-web.sh`, it puts each added split view on its own grouped session; attaching
  them to the base made a split a mirror of the primary whenever both were on it.
- `driver.js` — Playwright script that poses each feature (split, sidebar,
  Exposé, pinned windows, stoplights, copy mode, save dropdown, …) and writes one jpg
  per README feature section into `screenshots/`.
- `run.sh` — container entry: deps → tmux → tmuxtogo on :8090 → driver. `DRIVER=<file>.js`
  runs an ASSERTION driver instead of the screenshot one; those print PASS/FAIL lines and
  exit non-zero on a failure (the pinned windows, shown to users as "Pinned", are still preview /
  pip in the code and in driver names such as `verify-pip-*`, `verify-preview-slots.js` and
  `verify-preview-bar-*`; `verify-preview-glow.js` and `verify-preview-selection.js` are about
  hover previews): `verify-ux5.js` (recents cap, pin, arrow nav, lost-socket
  spinner), `verify-mousemode.js` (who gets a click/drag over a mouse-grabbing program),
  `verify-ux6.js` (MRU chord with an empty capture cache, Exposé's status filter, the
  mouse-capture dropdown, the sidebar's row of segmented toggles, paste-trim on rename),
  `verify-tmux-chords.js` (the tmux-shaped chords, each asked of tmux over its socket:
  ⌃⌥0–9 selects window N, ⌃⌥% and ⌃⌥" split the focused view, ⌃⌥O / ⌃⌥; move focus between
  regions, ⌃⌥& asks and then kills, ⌃⌥] types the focused copy buffer into the pane — and
  Exposé: ⌃⌥F opens at 3×3 and closes on the next press, ⌃⌥E does nothing, the header's
  Grid toggle re-lays-out the tiles and is remembered, a trackpad spread only opens and
  a pinch only closes. Forges a Mac platform for the gesture, as Chromium answers
  `userAgentData.platform` from the real OS),
  `verify-recents-preview.js` (a pinned window gives up its recents tab and
  gets it back — in its old slot — when the pinned windows are hidden or it is unpinned, the cap
  counting drawn tabs rather than held entries, ⌃⌥N/P skipping what has no tab while
  ⌃⌥L still walks to it, and the "Recent ▾" menu surviving an all-pinned strip),
  `verify-recents-queue.js` (a window pushed past the last tab is queued, not closed:
  the head of that queue takes the next slot × frees, a dismissed window never returns,
  visiting a queued one gives it a tab back, the tab-count control is reversible, and
  the queue survives a reload),
  `verify-hover-retarget.js` (a recents tab is a slot, not a window: with the pointer
  held still, × on the hovered tab, and a removal that shifts the strip sideways, both
  re-point the preview at whatever window landed under the pointer — and a strip that
  shrinks past the pointer drops the preview instead of leaving it up),
  `verify-recents-fit.js` (the strip is fitted to the toolbar rather than scrolled:
  nothing overflows at any viewport width, narrowing the window queues the tabs that
  no longer fit and widening brings them back in order, the user's cap is never
  rewritten by the width, and the terminal's dead scrollbar reserves no space),
  `verify-shift-extend.js` (shift-click adjusts the end of an existing selection from
  its original anchor — in a plain shell and over a mouse-grabbing program, where it
  must reach neither the program nor the copy-mode exit),
  `verify-window-selection.js` (a highlight ends when the window under it does —
  on the UI's own switch and on one it never made, with nothing left painted, while
  an unrelated layout push still leaves a selection alone),
  `verify-state-sync.js` (TWO browser contexts against one tmux server: a cold-cache
  client must not erase the other's split/pinned windows, must converge on it, and a killed
  window must not be resurrected by the next push),
  `verify-copybuffers.js` (the sidebar's clipboard: ⌃⌥⇧= opens the sidebar with the
  keyboard there at one empty buffer and closes it from there, a real ⌘C over a real
  xterm selection fills it AND the system clipboard, copying again before pasting keeps
  both while copying after a paste reuses the slot, clicking a row decides what ⌘V
  types into the pane, "+"/×/Clear, the toolbar pill flipping copy mode with its count,
  the clipboard as the sidebar's last section, and the buffers surviving a reload —
  needs `permissions: ['clipboard-read','clipboard-write']`),
  `verify-copypeek.js` (the sidebar's auto-peek: a copy floats it in with the row lit,
  without taking focus or resizing the terminal even when the pref says mount, it
  closes itself and is not persisted as open, an already-open sidebar is left alone,
  typing/Escape/click/scroll elsewhere dismisses it early WITHOUT swallowing the
  keystroke, reaching for it (a click, ⌃⌥⇧=, ⌃⌥W) promotes it, a second copy re-arms
  rather than stacking, and a mark peeks it the same way),
  `verify-sidebar-marks.js` (captures and marks in the windows sidebar: below the
  windows by window in the default view, whatever the session; beneath each window's
  row in the tree, and below the tree when its session is folded; ⌃⌥G and ↑/↓ over the
  rows as drawn; the clipboard last in both views),
  `verify-scrollback-save.js` (the ⤓ dropdown saves the WHOLE buffer, asserted against
  the downloaded file),
  `verify-scrollback-buffer.js` (the ⛁ dropdown: reported sizes match `tmux display -p`,
  setting the default leaves existing windows alone, a confirmed resize rebuilds a
  3-pane window in place at the new size, keeps its shape AND carries the scrollback
  across (oldest line + colours), a window tmux launched with a command offers to
  start it again and does, saving for next time writes the tmux config and a SEPARATE
  tmux server started afterwards comes up at that size, clear empties every pane —
  and with `TTG_PERMIT_WRITE=0` the sizes are still shown but nothing can change them),
  `verify-content-zoom.js` (the content crop: a window drawing a dozen rows into a
  54-row grid is zoomed ~3.4× in its PiP tile and its Exposé thumbnail while a window
  that fills its grid keeps the plain letterbox scale it always had, the crop never
  clips a cell of ink — re-measured in the page against the crop that was applied —
  it doesn't move on most captures of a rolling log, and a hover preview into a
  half-width region shows the window at native size instead of at 0.49×. Stages its
  own full-screen fixture, because nothing `boot-tmux.sh` starts actually fills its
  grid. `SHOTS=1` also writes a before/after pair of the pinned bar to
  `/src/.zoomshots` — worth looking at, since "the numbers say it zoomed" and "you
  can read it now" are different claims),
  `verify-stoplight-bg.js` (the background green, `@ttg_working 3`: a value the server
  had never heard of before reaches the strip as a dot with a rule behind it — asserted
  from `getComputedStyle`, since a class nobody styled looks fine in the DOM — the ring
  is the SAME green as a working window but hollow, an agent parking on its own work
  (1 → 3) raises no attention flash while 3 → 0 still does (with a 1 → 0 control first,
  so "no flash" can't be a driver that never sees one), and Exposé's Background button
  selects exactly those windows without Working swallowing them. Writes the strip to
  `screenshots/verify/` — whether a 2px ring is distinguishable at 8px is not something
  an assertion can tell you),
  `verify-preview-selection.js` (a preview does not leave a highlight on the region it
  borrowed: the highlight ends when the previewed screen is blitted in — so ⌘C can't
  copy the previewed window's text out from under it — nothing is left painted when
  the region comes back, a hover with NOTHING selected paints nothing (the ghost
  rectangle a resize used to repaint from a selection long gone), a resize with no
  selection paints nothing either, and pointing at the window the region already shows
  leaves its highlight alone),
  `verify-link-health.js` (the connection spinner's three states: a healthy link is
  never coloured by typing or by coming back to the tab, an INTERACTION with a mute
  link goes amber in ~2s and red at the stall deadline, amber is a state it climbs back
  out of, a red link heals itself when the server answers again — no reload — a hidden
  tab is not probed on spec, and returning to a tab whose link died while you were away
  is coloured in ~1s rather than the ~11s the old heartbeat took. Writes live/slow/lost
  spinner crops for `check-link-ink.sh`, which asserts the three are told apart ON THE
  PIXELS — a third state is worth nothing if it renders like one of the other two),
  `verify-preview-slots.js` (WHERE a pinned window is drawn, now that it is a
  per-window choice rather than a function of the set's size: ⌃⌥I puts a lone window in
  the docked BAR — which the count-derived layout could not do — its own hover controls
  pin it to a corner and hand the reserved edge back, a second window sits in the bar
  while the first stays pinned, two windows hold two different corners at once, a corner
  another window is in is not offered at all while the tile's own is drawn active, ⌃⌥⇧I
  pins and unpins from the keyboard, a box of the window you are looking at is the mini
  hint and one of a window you are not is full size, a corner box clears the space the
  bar reserved, and every placement survives a reload. The one-code-path claim is
  asserted by moving ONE window between the two surfaces and diffing the control cluster
  it renders on each — they must differ by exactly the "back to the bar" button.
  `SHOTS=1` writes the two clusters and both surfaces to `screenshots/verify/`, because
  whether six buttons are legible on a 300px tile is not a DOM assertion),
  `verify-preview-reorder.js` (the pinned bar's ORDER is the user's: a tile dropped in
  an earlier gap lands in it and one dragged FORWARDS lands in the gap the insertion line
  promised rather than one past it, the line marks that gap before the drop, a tile
  dropped where it already is rewrites nothing, a LEFT-docked bar reorders on the vertical
  axis, a corner box dropped on the bar docks at the position it was dropped in, the
  windows that stayed pinned stay pinned, and the arrangement survives a reload. Its
  private MIME type is asserted both ways: it is what the bar reads, and a terminal region
  does NOT light up for it the way it does for a recents tab.
  Most of the drags are dispatched as DragEvents with a hand-made DataTransfer, but the
  FIRST one is real: `page.dragAndDrop` does drive a native HTML5 drag here (contrary to
  what the old recents-target driver's comment assumed), and it is the only way to test the one
  thing a synthetic driver cannot see — whether the browser makes a tile a drag source at
  all. It runs first on purpose: a native drag is the flakiest thing in this harness, and
  the same call later in the run, over a page also holding a floating corner box, timed
  out once and crashed the renderer outright the next time.
  `SHOTS=1` writes the bar mid-drag and a column-docked bar to `screenshots/verify/`,
  since whether a 3px line inside a tile's edge reads as "it lands HERE" is not a DOM
  assertion),
  `verify-split-view.js` (the split view end to end: the ⊞ ▾ menu and ⌃⌥" build a
  left | right split with a top / bottom one nested in it, only the focused view wears
  the frame, each view's header strip has its own height (the terminal starts below
  it), its controls appear only as the pointer nears the top and offer exactly the
  directions it can move in, ↑ swaps a view with the one above it, ↑ on a full-width bottom
  view puts it on top with every view keeping its size, a recents tab
  never grows a pane picker and always previews and lands in the FOCUSED view — trading
  with the view that had the window, never jumping the focus there — a tab dropped on a
  view still puts it there, a top/bottom divider drags, a reload brings the shape and
  sizes back, and ✕ closes a view (the primary's too) and focuses the next one),
  `verify-split-window-close.js` (closing a tmux WINDOW never closes the split view
  showing it: a window killed under a view — the first view's too — is replaced by the
  most recently used window no other view shows, never mirroring the other view;
  killing the last window of a session, which takes the view's tmux client with it,
  re-attaches the view and lands it the same way; × on a tab and ⌃⌥D move the view on
  the same way and never close it),
  `verify-pip-label-format.js` (a pinned tile's label strip follows the Recent ▾
  "Labels" toggles: every combination of show-session and trim-name, flipped through
  the real menu, labels each tile exactly as the toolbar's own formatter labels its
  tab, and a tmux rename reaches the tile still formatted),
  `verify-pip-tile-tip.js` (what a pinned tile says when you point at it — the recents
  tab's answer, at the recents tab's speed: no native `title` anywhere in the pinned windows,
  the tile's hint leads with the full "session — window N: name" and does not explain
  the stoplight, the dot in the label strip is what does, and with the view split the
  tile says the same and previews in the focused view — no pane picker),
  `verify-link-menu.js` (the dropdown the spinner opens: attaching hides tmux's own
  status line and remembers what it hid WITHOUT recording it as the user's choice, the
  menu's connection row agrees with the spinner's state, the settings row is drawn from
  what tmux actually reports rather than from a default, clicking it puts the bar back
  and takes a row off the tmux window, and clicking again restores the SAVED value.
  Every claim about tmux is asked of tmux over its socket, never of the UI's opinion of
  it — and note that `xterm.rows` is NOT the assertion to make: the browser's row count
  is set by the viewport and does not move, so it passes identically in both states).
  `verify-osc52.js` (a program's "(c to copy)" reaching the BROWSER's clipboard:
  attaching turns tmux's `set-clipboard` on and remembers what it found, an application's
  OSC 52 lands in both the copy ring and `navigator.clipboard`, a sequence deliberately
  torn across websocket frames still copies exactly once and leaves nothing painted in
  the terminal, and the link menu's row switches the forwarding off for real — after
  which reconnecting does NOT switch it back on. Emits the escape from a staged script
  rather than an inline `printf`, because `send-keys` types the command onto the pane and
  a base64 body echoed there would defeat the "was it painted?" assertion).
  `verify-hover-keys.js` (Escape and Enter answer a hover preview from a recents tab and
  from a pinned-bar tile — Escape leaves tmux where it was, Enter switches it — still do
  with focus left on a toolbar button, and with no preview up Enter reaches the shell),
  `verify-recents-clear.js` (emptying the strip: the ✕ beside the "Recent" label holds
  its space while invisible and comes out on hover, it asks before acting and No changes
  nothing, and Clear empties the tabs, the off-strip QUEUE and the entries that are
  pinned — nothing slides into the freed slots, unpinning does not bring a
  cleared window back, and a reload does not resurrect the list from `@ttg_state`. Also
  that the windows all keep running and no split region is torn down, that the label
  survives an empty strip so the menu is still reachable, and that the menu's own clear
  row does the same thing. The queue is what the feature is about: × on a tab frees a
  slot and the next window in line takes it, which is why clicking × down the strip never
  emptied it),
  `verify-close-tab-tip.js` (a recents tab's × names ⌃⌥D only on the current window's
  tab, since the chord removes the window you are on, and ⌃⌥D really takes it off),
  `verify-mru-switcher.js` (the ⌃⌥L switcher: one tap flips to the last window, two taps
  in one hold open the bar, ←/→ walk it and Enter switches, putting the chosen window
  at the front of the order),
  `verify-session-wrap.js` (hovering a session tab at the sidebar's wrap boundary does
  not flicker it between two lines: the kill × keeps its space reserved),
  `verify-newcmd.js` (the per-session new-window menu, `@ttg_newcmds`: one "+" per entry,
  each starting the right command, and editing in place without the sidebar's
  type-ahead filter eating the keystrokes),
  `verify-rename-hook.js` (the link menu's `after-rename-window` row: inert and saying
  so with no hook installed, the command shown verbatim when there is one, and the
  windows that opted in listed under it),
  `verify-help-overlay.js` (the hold-⌃⌥ help overlay: shown unasked on a tab's first
  connection, dismissed for good by a tap, revealed by a 0.75 s hold and cancelled by a
  hotkey, and explaining whatever the pointer is near while hotkeys and clicks still
  work),
  `verify-first-paint.js` (the loading screen, with the page's code held back 3 s: by
  300 ms the page has painted in the stored terminal theme — none, classic, linen — with
  "Loading…", the seconds then advance and a second line names the wait; it leaves only
  once the terminal has text, shows again on a reload, names a module that 404s, steps
  aside for a closed socket, and posts `loading` to a native host first. `MEASURE=1` /
  `MEASURE=throttle` print timings and a colour timeline on any build instead),
  `verify-phone-width.js` (the first look at 402px with touch: sidebar closed, no help
  unasked, the help brought up says tap anywhere and a tap or a passed-through Enter
  dismisses it, a sidebar opened on purpose survives a reload; a fingers-only 820px
  tablet gets the touch card unasked; 1400px desktop unchanged),
  `verify-preview-glow.js` (whatever starts a preview, the region showing it throbs
  cyan and every other control for that window glows, except the one it came from),
  `verify-preview-scrub.js` (real CDP touches on the pinned tiles — in the panel
  region at 669 and 455 px and in the docked bar: a finger slid A → B → C previews B
  then C without switching tmux, lifting (over C, outside, or after a still hold)
  only ends the look and selects nothing, a quick tap still selects; desktop hover
  unchanged; BREAK=scrub / BREAK=lift prove the checks),
  `verify-pinned-place.js` (where the pinned bar docks, by touch and from a host: the
  "Pinned bar position" setting, and the tool tools.pinnedBar listed only while the docked
  bar is on screen — gone when hidden, with only a corner box, in a panel region, in the
  full-screen grid; runAction and setSetting move the bar, a second browser follows; on touch
  the bar draws no "⋯", the page's tray carries the moves unhosted; the mouse's dock buttons
  and the setting in sync both ways; flat portrait and landscape, a 382 px phone, a 1400 px
  desktop),
  `verify-pinned-dismiss.js` (real CDP taps on the Pinned bar, the Pinned / Last used /
  Exposé panels: a tap on a tile's label strip selects, a tap's compat mouseenter with
  no mouseleave (WebKit) previews nothing; with a preview up, a tap on the terminal
  ends it and the terminal gets no event, focus or switch, Escape ends it, a tap on
  another tile selects that; BREAK=nodismiss / BREAK=tapclick prove the checks),
  `verify-status-hosted.js` (the status menu a host's status button opens: the connection
  only — headline, what it means, Reconnect now while not live, no tmux rows and no
  per-window rename rows — shown alone (tool-form.js), a sheet on a phone, wholly on screen and clear of the camera,
  × and openStatus close it; the tmux toggles in the registry say they change the server;
  the desktop link menu unchanged, with the rename list's heading),
  `verify-item-menu.js` (an item's "⋯" menu always wholly on screen and tappable, swept
  over the app's closed portrait and landscape, with the keyboard up, beside the camera,
  the full-screen lists, the fold's split halves (and the toolbar spanning both), flat, and unhosted phone and tablet
  browsers: each "⋯" — windows rows first/middle/last, a session tab, a buffer, the
  recents strip's, a pinned tile's — hit-tested and tapped for real; the panel inside
  the visible area and off blocked rectangles, header larger than the rows, every row
  and the close button on top at its centre, the close button closes it; Rename by touch
  focuses the name field; screenshots `verify/imenu-{closed,split}-{soft,light}.png`;
  ONLY= / SURF= narrow the sweep (ONLY=none: the Rename check alone); BREAK=place ignores the keyboard, insets and camera and the keyboard-up configurations fail),
  `verify-recents-tap.js` (tap to hover on the recents strip, tap-hover.js: real CDP
  taps at phone size, hosted and in a phone browser — a tap previews the tab's window,
  marks the tab and shows its hint within 300 ms, all still up 3 s later with no switch,
  its touchend cancelled and no mouse event or click sent; a tap on another tab moves
  it; a second tap switches; a tap on the terminal or Escape cancels and the terminal
  sees nothing; a pan previews and switches nothing and leaves a held preview held; the
  strip's "⋯" opens its menu and ends a held preview; a mouse still previews after the
  dwell and a click switches at once; BREAK=1 drops the strip's touchend handler and the
  tap checks fail),
  `verify-recents-close.js` (the tapped recents tab's × at touch size: on screen, clear
  of the camera, on top, 44 px tall, grip leading and × trailing; tapping it takes only
  that tab out, no switch; a second tap on the body still switches; a pan does nothing;
  the strip's "⋯" holds Clear only; the preview label in a tap's and a mouse's words;
  hosted beside the camera, closed, in the fold's bottom half, across both halves, and a
  phone browser; an armed sidebar row shows its pin and ×, a session tab and a buffer
  their ×; screenshots verify/recents-armed-*.png; BREAK=1 hides the × and fails),
  `verify-tap-arm.js` (tap to arm in the windows sidebar, tap-arm.js: real CDP taps,
  hosted closed, hosted full-screen list and a phone browser — a tap on a row arms it,
  previews its window and shows its hint within 300 ms, still up 3 s later with no
  switch; another row moves it; a second tap switches (and closes the full-screen list);
  the armed row's "⋯" menu opens, closes, and Pin acts with the row still armed; a tap on
  the list's background, on the terminal (which sees nothing) or Escape disarms; a
  vertical drag arms nothing; a session tab and a clipboard buffer arm and confirm the
  same way; the strip's "⋯" menu closes on Escape; desktop mouse unchanged; BREAK=1
  drops the sidebar's TapArm and the arm checks fail),
  `verify-grip-webkit.js` (the touch drag grips in WebKit, the iPhone web view's engine:
  an armed window row in the closed full-screen list and in the fold's panel region, an
  armed session tab, a tapped recents tab and a pinned tile each show a grip ≥ 28×44,
  inside its item and the viewport, on top, its six dots drawn by CSS with no glyph;
  rows and tabs refuse the system's own lift (-webkit-user-drag: none); a drag from each
  grip — touch events built in the page, WebKit/Linux cannot inject a moving finger —
  moves it, its touchstart cancelled; screenshots verify/grip-webkit-*.png; BREAK=glyph
  serves the old glyph grip and the dots checks fail),
  `verify-touch-drag.js` (touch drag through the grips, touch-drag.js, real CDP touch
  drags: windows rows reorder (tmux order) and link onto another session's tab, a
  session tab reorders, a drag held at the edge of a short list (keyboard up) scrolls
  it, Escape and a second finger cancel, a plain vertical drag never starts a drag; a
  tapped recents tab reorders and drops onto the terminal, a pan never drags; pinned
  tiles reorder in the bar (scrolling it at the screen's edge) and come back from a
  corner, a tap on a tile's body never drags; PART=sidebar|strip|pinned; BREAK=1 never
  sends the pump's dragstart and the drag checks fail),
  `verify-recents-pins.js` (the strip leaves out only pinned windows ON SCREEN,
  pins-visible.js: hosted closed — the full-screen grid closed keeps the tab, opened
  stands it down; hosted split — the region on Pinned stands it down, on Windows / Last
  used / nothing brings it back; desktop — the bar shows them (omitted), hidden brings
  them back, a corner box keeps its window out; live within 700 ms, the other tabs'
  order kept; BREAK=1 asks the old "is the preview drawn" and the split checks fail),
  `verify-pins-reorder.js` (every reorder on touch through the grips, never the system's
  drag and drop — an iPhone web view has none: in Chromium with real CDP touch drags and
  in WebKit with touch events built in the page — the bar docked at each edge, corner →
  bar, the full-screen paged grid and the panel region within a page and across pages
  (a drag held at the edge turns the page, the dots follow), armed rows in the closed
  full-screen list, the panel region and the windows section alone (and a row dropped on
  a session tab links it), and no draggable row or tab left to the system's lift;
  ENGINE=chromium|webkit; BREAK=grid refuses the grid's drag and fails),
  `verify-touch-no-tips.js` (a tap never opens a hover hint — except a recents tab's own
  tap hint, the one tap-to-hover surface: real CDP taps at phone
  sizes on the sidebar's session|all switch (fold panel region and floating sidebar),
  a recents tab, a toolbar button, pinned tiles, Exposé's Show filter, "Live ↓" and
  the size chip, each sampled 2 s — also with WebKit's compat mouse events dispatched
  by hand after the tap and a simulated sticky `:hover` on the recents tab; a held
  touch on a button opens nothing, a press held on a tile (the scrub) shows the tile's
  hint until lift; a mouse still opens hints (desktop, and > 800 ms after a touch) and
  a finger landing closes them; Playwright's WebKit taps the switch for real; BREAK=1
  serves tooltip.js without the rule and must fail),
  `verify-preview-bar-resize.js` (the pinned bar's grip: a live drag resize that the
  tiles scale with, a remembered size per axis, and a clamp at 75% of the viewport),
  `verify-preview-bar-right.js` (a right-docked pinned bar sits inside a mounted
  sidebar, terminal | bar | sidebar, and goes back to the screen edge when the sidebar
  floats),
  `verify-stoplight-surfaces.js` (each stoplight state draws the same dot, by computed
  style, in the recents strip, the pinned tiles and Exposé, and the tiles carry the
  tab's time-in-state badge),
  `verify-find-highlights.js` (pinned find highlights land on the right text of a real
  xterm, each in its own colour, and follow it through a copy-mode scroll, back into
  normal mode and as new output arrives),
  `verify-scrollback-find.js` (find in scrollback end to end: every claim about where the
  pane went is asked of tmux, `#{copy_cursor_line}` and `#{search_match}`, not read off
  the UI),
  `verify-parse.js` (a window called `a, b | c` in a session called `ops | staging`
  is still named, lit and navigated to correctly: the tmux format parse against a real
  server),
  `verify-guards.js` (write authority and save confinement against the real stack, in
  two boots: `DRIVER=verify-guards.js TTG_MODE=rw`, and `TTG_PERMIT_WRITE=0` with
  `TTG_MODE=ro` to prove a server without `-w` still works as a viewer and refuses
  everything else).
- `diag-osc52.js` — a DIAGNOSTIC rather than a gate, for when a copy from a pane does
  not arrive. It emits all three channels a real program uses (raw OSC 52, the
  `ESC Ptmux;` DCS passthrough, and `tmux load-buffer -w -`) under several `set-clipboard`
  / `allow-passthrough` combinations and prints which arrive, plus whether each reached
  the system clipboard. This is what established that stock tmux drops the raw sequence
  (`set-clipboard external`) and that tmux ≥3.3 drops the DCS one too
  (`allow-passthrough off`), leaving nothing for the browser to hear.
- `check-spinner-ink.sh` — asserts the toolbar spinner's colour on the PIXELS of the two
  crops `verify-ux5.js` writes, because twice the page's computed style said one thing
  and the screen showed another (a colour-emoji glyph, then an `<svg>` lit drew empty).
- `fake-tui.sh` — a stand-in for Claude Code / vim / htop that the mouse-mode drivers
  run: a chosen mouse-tracking mode (1000/1002/1003) and repaint style (in place, a
  scrolling sub-region, or the whole screen scrolling).
- `verify-toolbar-fold.js` — the toolbar's tools fold behind ⋯ (folded on every load,
  the right edge is ☰ / 👁 / NORMAL, folded the strip fits more tabs) and the ⌃⌥V split
  chooser (centred, Tab / arrows / digits, Esc and a click outside cancel, keys never
  reach the terminal, Enter splits the way chosen).
- `verify-host-bridge.js` — the host bridge (README "Host bridge") with a fake
  `window.webkit.messageHandlers.tmuxToGoHost`, at 402×874 touch and 1400×860: one `hello`
  soon after load, the recents profile hiding exactly the hosted controls, each command
  changing the page (copy mode asked of tmux) and answered in a state message, the tools
  tray and status menu opening on screen with their buttons hidden, state following the
  page's own ⌃⌥W / ⌃⌥[ / NORMAL pill and a `q` inside tmux, `setProfile` round trips with no
  reload, insets moving the chrome in — and without the handler, no global and no hosted
  layout from a URL, an init object or storage. `BREAK=1` serves a stub `host-bridge.js`;
  the driver must then fail.
- `unfold-tools.js` — an init script for a driver's browser context that puts the ⋯
  tools out on every load: `await ctx.addInitScript(require('./unfold-tools.js'))`.
- `run-transfer.sh` — the container entry for `verify-transfer-ui.js`: boots tmuxtogo
  with a declared shared directory (`TMUXTOGO_SAVE_DIR`) instead of the staged sessions.
  Run it as the command in place of `run.sh`.
- `annotate.js` — the magenta ring / arrow / label call-outs that point at the toolbar
  control a README screenshot is about (`annotate`, `clearAnnotations`, `rectOf`).
- `driver-features.js` — stills for the sections added after the first tour (the
  sidebar's all-windows view and new-window menu, stoplight durations, split views,
  file transfer, the ⛁ and link menus, and the scrollback reader with a pinned find and
  marks). Run it with `DRIVER=driver-features.js`; `SHOTS=a,b` re-takes just those.
- `driver-gifs.js` — records one video per animated feature, each scene
  replaying its README section's bullets in order (split → drag divider →
  close; hover → preview → restore; lights change → tabs flash until viewed;
  reload → state restores; …). A fake cursor div is injected because Playwright
  videos don't render the pointer, and janitor navigation runs in separate
  unrecorded contexts so it never bloats a recording.
- `run-gifs.sh` — records via `driver-gifs.js`, then ffmpeg (two-pass palette)
  converts each webm to `screenshots/<scene>.gif`, plus `toolbar-alerts.gif`
  cropped from the stoplights take.

The driver navigates via Exposé's type-to-filter, so it observes real UI state
(the filter persists across close/reopen by design — see `exposeState()`).

## The tile-grid behaviour drivers (item 233)

Every surface that shows windows as tiles or rows and lets a person browse them (the
Pinned bar, grid and full screen, Last used, Exposé, the Work Queue and the recents strip)
runs on one module, `resources/js/tile-grid.js` (the rules) and
`resources/js/tile-grid-view.js` (the DOM binding). Eight drivers ask the same question of
every surface in every pose, through `tilegrid-surfaces.js` (the surfaces, the poses, the
in-page reader and the `BREAK=` sabotage switches):

- `verify-tilegrid-layout.js` — the flow axis (the long side; bars along their edge), the
  tiles inside the container, one tile size;
- `verify-tilegrid-paging.js` — fixed pages that snap, a dot per page (the strip: only
  while it moves), a dot tap jumps, a drag along the dots pans, a swipe lands on a page;
- `verify-tilegrid-headers.js` — section headers repeated at the top of every page;
  none on bars;
- `verify-tilegrid-select.js` — a swipe selects nothing, a tap selects and its compat
  click is cancelled;
- `verify-tilegrid-hover.js` — a mouse previews, retargets and restores (Exposé full
  screen does not preview);
- `verify-tilegrid-scrub.js` — nothing before the hold, the hold previews, a slide
  follows, the lift restores; a still hold then lift ends the look on tiles, keeps it on
  lists;
- `verify-tilegrid-edge.js` — the edge zone turns one page per entry, re-entry steps
  again, the leading zone steps back, none past the end;
- `verify-tilegrid-keys.js` — arrows walk the cursor across pages, Enter selects,
  PageDown / PageUp turn a page.

`SURFACES=a,b` runs only those surfaces. `tilegrid-pending.js` lists surfaces that do not
match yet; it is empty, and a check listed there that passes fails the run, so the list
cannot go stale. `test/tile-grid-one-module.test.mjs` keeps a second copy (an edge
auto-scroll, another press machine or scrub binding, page dots drawn by a surface) out of
the rest of the page.

The Windows sidebar is not on the tile grid (item 251, second pass, user 2026-12-01: "i used
to see the entire window name and now i see fixed width and ... after that"): its own list
and `resources/js/tap-arm.js` are back. Its drivers: `verify-sidebar-list.js` (desktop: the
sidebar's own list, a long name shown in full, rows as wide as the list; touch, closed and
book: a swipe on a row scrolls the list and hovers, arms or selects nothing, quick and slow;
a hold hovers; a tap switches; BREAK=grid draws 402151c's cut cells and fails),
`verify-sidebar-sections-overlap.js` (desktop, 26 windows in one session, captures and
clipboard entries, session view and tree: the Windows, Captures and Clipboard sections do
not overlap and come in that order, no "(cont.)" header, each heading takes a click),
`verify-hold-scrub.js` and `verify-tap-arm.js`.

## Desktop layout invariants (required on every page change)

`verify-desktop-layout.js` (item 254) opens every desktop surface — the sidebar with every section,
the toolbar and find row, Pinned (bar and region grid), Exposé and the Work Queue, Last used, a split
view, the shortcuts and help overlays — at 1024×700, 1280×800, 1440×900, 1920×1080 and a 1180×820
panel region, with realistic data, and asserts generic geometry from `layout-invariants.js`: sibling
sections never intersect, content stays in its section box (declared overlays listed with reasons),
headers are hit-testable, scrolling one section moves no other, nothing is off-screen, sidebar names
show in full. With the find row open it holds the field's own controls and every toolbar button on
top, at each size and swept from 1920 to 1024 and back (item 255: a row too crowded for the field
hangs it under the toolbar). It proves itself first (an injected overlap must be reported, else "layout check is
blind"). Its surfaces are `desktop-layout-surfaces.js`, which `test/desktop-layout-coverage.test.mjs`
holds every component in `resources/js/components/` to. It is listed in `REQUIRED-DRIVERS`, which the
app repo's `verify-page.sh` always runs. `ONLY=sidebar,expose`, `SIZES=1440x900` and `REGION=0` narrow
a run while you work.
