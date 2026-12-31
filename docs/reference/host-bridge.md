# Host bridge: overview, messages, state and profile

In this reference, **the page** means TmuxToGo's web interface (`resources/`), and **the host** means an app that embeds it in a web view, such as the iPhone app (a `WKWebView`). The page owns all state; the host sends it a profile and commands and draws the state it is sent.

Pages: [overview, messages, state and profile](host-bridge.md), [layout](host-bridge-layout.md), [settings, applications and services](host-bridge-settings.md), [input](host-bridge-input.md), [views](host-bridge-views.md).


An app that shows the page in a web view (the iPhone app, in a `WKWebView`) can tell the
page what layout to use, drive it with named commands and learn its state. The page owns
all state; the app's buttons send commands and draw the state they are sent. The page
never learns a device name: the profile describes capabilities. Code:
`resources/js/host-bridge.js`.

## Hosted, the page's edges take the terminal's colour

**Hosted, the page's edges take the terminal's colour.** With the host's handler the
page marks itself (`html[data-ttg-hosted]`) and its background — what shows in the
host's insets, beside a blocked rectangle or over a home indicator — is the terminal's
background colour, not the toolbar's blue.

## Inert without the host

**Inert without the host.** The bridge starts only when
`window.webkit.messageHandlers.tmuxToGoHost` exists and has a `postMessage` function, which
only a native host can register. Otherwise nothing is installed, no global is defined and
the page is exactly as before: no URL, storage key or server option turns it on.

**Version 1**, and **version 2**, which adds input (the `key`, `text` and `paste` commands,
the `hostInput` profile field and the `inputTarget` state field; see *Input*) and changes
nothing version 1 defined. This page says `bridge: 2`.

- **App → page, before load:** a user script at document start sets
  `window.__tmuxToGoHostInit = { v: 1, profile: {…} }`. Optional: without it the profile is
  the default one.
- **Page → app:** `window.webkit.messageHandlers.tmuxToGoHost.postMessage(msg)`, three shapes
  of the bridge, and one before it:
  - `loading`, once per page load, as soon as the page's loading screen is on screen —
    long before `hello`, before any of the page's code has loaded (it comes from the
    inline first-paint block in `index.html`, so it does not mean the bridge is there):
    `{ "type": "loading", "t": 41, "theme": "linen", "background": "#f5efe3", "foreground": "#352c22" }`.
    `t` is ms since the navigation started; `background`/`foreground` are the terminal
    theme's colours, which the loading screen and then the terminal are drawn in. A host
    can keep its own connecting screen up until this arrives, and colour its web view
    with `background`. A page from before it (or a host that ignores it) loses nothing.
  - `ready` (feature `ready`), once per page load, when the terminal has drawn its first
    frame of the window it is meant to show and the page's loading screen leaves (a terminal
    the attach parked on another window is held hidden until its landing shows its own:
    `landing-hold.js`, so the first window drawn is the expected one): `{ "type": "ready", "t": 2310, "steps": [["index", 40], …] }` (`t` is ms
    since the navigation started). `steps` times the connect for a host's log: `[name, ms]` pairs in
    order, each the first time it happened, among `index`, `page code`, `socket opening`,
    `socket open`, `socket closed`, `first layout`, `landing held`, `landed`, `first output` and
    `drawn` (a step that did not happen is absent; an older page sends none). `size`
    `{ "sent": "39x41", "terminal": "39x41" }`: the last size the primary terminal told tmux on
    its socket (`""` before any) and its cols x rows, after the page made sure tmux has the latter
    (`TerminalUnit.ensureSize`); absent on an older page. This is the positive signal that terminal content is on
    screen; it is sent from the same inline block as `loading`, so it can arrive before
    `hello`. A host that covers the web view while the page loads (the iPhone app's
    "Connecting… / Loading…" screen) keeps covering until `ready`, and offers "Reconnect"
    if it has not come after about 15 s. It does not come when the page stays away from its
    first frame (its loading screen steps aside after 8 s with tmux silent): a page without
    `ready` in its `features` never sends it, so treat its `hello` as the signal. `bridge`
    stays 2.
  - `hello`, once per page load, after the page has built its toolbar and drawn it once
    with the init profile applied (tens of ms after `DOMContentLoaded`):
    ```json
    { "type": "hello", "bridge": 2,
      "commands": ["toggleSidebar", "toggleCopyMode", "toggleTools", "openStatus", "showPanel",
                   "key", "text", "paste", "setExpose", "setPreviewShown", "setLastUsed",
                   "reconnect", "lastUsedStep", "setSidebar", "setWorkQueue"],
      "features": ["panelRegion", "profileEcho", "statusOpen", "blocked", "sidebarMode",
                   "toolbarPlace", "panelLastUsed", "toolbarSpan", "toolbarHidden", "overlayState",
                   "lastUsedOverlay", "panelOverlay", "viewControls", "reconnect", "lastUsedStep",
                   "panelFull", "sidebarSections", "pinsMode", "settings", "openSettings", "theme", "ready",
                   "viewProfile"],
      "viewProfile": { "platform": "iphone", "name": "default", "key": "iphone-default" },
      "theme": { "name": "linen", "dark": false, "background": "#f5efe3", "…": "…" },
      "state": { "copyMode": false, "bufferCount": 0, "sidebarOpen": false, "toolsOpen": false,
                 "previewCount": 0, "previewHidden": false, "link": "live", "panel": null,
                 "statusOpen": false, "inputTarget": "terminal", "exposeOpen": false,
                 "lastUsedOpen": false, "sidebarSection": null, "reconnecting": false },
      "profile": { "toolbar": "recents", "hostControls": ["status", "tools", "mode", "sidebar"],
                   "insets": { "top": 0, "right": 0, "bottom": 0, "left": 0 },
                   "panelRegion": null, "hinge": null,
                   "blocked": [{ "x": 382, "y": 0, "width": 84, "height": 82 }],
                   "hostInput": true, "sidebar": "floating", "toolbarPlace": "terminals",
                   "toolbarHidden": false, "panelOverlay": false, "findKeepsSize": false,
                   "panelFull": false },
      "layout": { "viewport": { "width": 466, "height": 562 },
                  "toolbar": { "x": 0, "y": 0, "width": 382, "height": 82 },
                  "terminal": { "x": 0, "y": 82, "width": 466, "height": 480 },
                  "panel": null, "hinge": null,
                  "blocked": [{ "x": 382, "y": 0, "width": 84, "height": 82,
                                "toolbar": "beside", "terminal": "top" }] } }
    ```
    A page that has not said `hello` within a few seconds of loading has no bridge (release
    v0.5.0 and earlier): show it as it is. `features` lists what the page can do beyond the
    commands; `panelRegion` means `panelRegion`, `hinge` and `showPanel` act (see *Panel
    region*). A `hello` without `features` is a version-1 page from before the panel region:
    it stores those fields, `showPanel` answers `false` and `panel` stays `null`. The other
    features, added later (`sidebarMode` under `bridge: 2`, the others still `bridge: 1`): `profileEcho` (`profile` and `layout` in
    `hello`, the `profile` message, `getProfile()`, `getLayout()`), `statusOpen` (the state
    field), `blocked` (the profile field acts; see *Blocked rectangles*) and `sidebarMode`
    (the `sidebar` profile field acts; see *Sidebar mode*), `toolbarPlace` (the profile
    field acts; see *Toolbar in the region*), `panelLastUsed` (`showPanel('lastUsed')`,
    the *Last used* panel; with `panelRegion`), `toolbarSpan` (`toolbarPlace: 'span'`;
    see *Toolbar across the split*), `toolbarHidden` (the profile field acts; see
    *Toolbar hidden*) and `overlayState` (the `setExpose` and `setPreviewShown` commands and
    the `exposeOpen` state field; see *Overlays on and off*) and `lastUsedOverlay` (the
    `setLastUsed` command and the `lastUsedOpen` state field; see *Last used as an
    overlay*), `panelOverlay` (the profile field acts; see *Panel over the
    terminals*), `viewControls` (`hostControls` takes `expose` and `pinned`) and `lastUsedStep`
    (the `lastUsedStep` command; see *Last used as a quick flip*) and `lastUsedRevert`
    (its `{ revert: true, seq }` step; the same section), `panelFull` (the
    profile field acts; see *Full-screen panels*) and `sidebarSections` (the sidebar
    shown as one section; see *Sidebar sections*) and `pinsMode` (the `pins` profile field
    acts; see *Pinned bar placement*) and `viewProfile` (`hello.viewProfile`, always
    present: see *View profile* below). A page without
    one of them in `features` lacks it: no `profile` message, no `statusOpen` in the state
    (treat it as unknown), `blocked` is ignored (send `insets` that clear the
    obstacles instead), `sidebar` is ignored (the sidebar follows the user's saved
    float|mount and pin|auto settings), `toolbarPlace` is ignored (the toolbar stays
    above the terminals: draw the recents elsewhere, or accept them there),
    `showPanel('lastUsed')` answers `false` (do not offer the button), and `'span'` is
    taken as `'terminals'` (the row stays above the terminals), and `toolbarHidden` is
    ignored (the row stays: cover it, as before), and without `overlayState` the two
    commands answer `false` and there is no `exposeOpen` (press the ⌃⌥F / ⌃⌥H chords
    with `key` instead, and treat the overlay's state as unknown); without
    `lastUsedOverlay`, `setLastUsed` answers `false` (do not offer Last used outside a
    region); without `panelOverlay` the field is ignored (a rectangle sent with it cuts the
    terminals as any region does: do not move the region while a panel field is typed in);
    without `viewControls`, `expose` and `pinned` are dropped from `hostControls` (the
    echoed profile shows it) and the tray keeps both buttons; without `lastUsedStep` the
    command answers `false` (keep the host's Last used button opening the overlay);
    without `panelFull` the field is ignored (the sidebar floats as `sidebar` says and the
    pinned windows are the docked bar and the corner boxes, which take room from the
    terminal).
  - `state`, whenever one of the fields changes, by any route (the page's own buttons, a
    keyboard chord, tmux, the server, or a command): at most one per animation frame (with
    a 100 ms fallback while no frames are drawn), never one equal to the last one sent, and
    never before `hello`. `{ "type": "state", "state": { …same fields… } }`.
  - `profile` (feature `profileEcho`), at once after every `setProfile` that returned
    `true` once `hello` has been sent (also when nothing changed): the profile as applied
    and the layout the page made of it, the same shapes as in `hello`.
    `{ "type": "profile", "profile": { … }, "layout": { … } }`. Before `hello` there is no
    `profile` message: `hello` carries the profile.
    Also after the page lays out again for a resize (the window, or its visual viewport
    catching up) when the layout's `viewport` differs from the last one sent: the same shape
    with `"reason": "viewport"` (and `rev`, the view already applied, under one layout
    message). Nothing new was applied: it tells the new viewport, it acknowledges nothing.
  - `find` (feature `hostFind`, profile `hostFind: true`), when the user asks the page to
    find (⌃⌥S, the tools' Find): `{ "type": "find" }`. Open the host's find field. See *Find
    driven by the host*.
  - `exposeFilter` (feature `hostExposeFilter`, profile `hostExposeFilter: true`), when the
    user taps the phrase in Exposé's header: `{ "type": "exposeFilter" }`. Bring up the host's
    filter field. See *Exposé filter typed by the host*.
  - `notice` (feature `hostNotice`, profile `hostNotice: true`), when the page has a one-line
    note for the user (a refusal such as a window that is not available, a read-only note):
    `{ "type": "notice", "text": "..." }`. Show it briefly; the page's toolbar draws no line.
    Without the profile field the toolbar line is drawn as before.
  - `paste` (feature `compose`, profile `pasteToHost: true`), when the user pastes in the
    page: `{ "type": "paste", "text": "make test" }` (`null` text: the system clipboard).
    See *Compose*.
  - `openSettings` (feature `openSettings`, listed with `settings`), when the user presses a
    page control that stands for a settings group the app draws (see *Settings*):
    `{ "type": "openSettings", "group": "expose" }`. Open the native settings on that group.
- **App → page, after load** (`evaluateJavaScript`), on the frozen global
  `window.tmuxToGoHost`:
  - `setProfile(p)` replaces the whole profile (fields left out go back to their defaults)
    and returns `true`, or `false` without changing anything if `p` is not an object. It
    never reloads the page.
  - `command(name, args)` runs synchronously and returns `true` when the page acted, `false`
    for a name it does not know, a bad argument, or before the page is up.
  - `getState()` returns the current state object; `version` is the bridge version (`2`).
  - `getProfile()` (feature `profileEcho`) returns the profile as applied; `getLayout()`
    the current layout object. Both are copies, so changing them changes nothing.

  The global exists from the time the page's script runs, but commands answer `false` until
  the page is up: call after `hello`.

## State fields

**State fields.** `copyMode` (the focused pane is in tmux copy mode), `bufferCount` (copy
buffers holding something), `sidebarOpen`, `toolsOpen` (the ⋯ tools are out), `previewCount`
(pinned windows), `previewHidden` (the pinned windows are hidden), `link` (`live`, `slow` or `lost`: the status
gear's connection state), `panel` (what the panel region shows: `null` with no region in
the profile, `none` for a region showing nothing, else `sidebar`, `preview` or `expose`),
`reconnecting` (feature `reconnect`: a terminal's socket is being opened or retried — the
page is working on it; `link` says `lost` for a closed socket meanwhile, as it always did, so
a host draws reconnecting when this is `true` and red only for `lost` with this `false`),
`landing` (feature `landing`): `true` from the moment a socket closes or a reconnect
begins until the view is settled, then `false`. After a drop the page first paints the base session's
current window and then hops or selects back to the view the person left, so a host cannot trust what
is drawn (`mainWindow` names the target meanwhile). Settled is all of: the socket has opened and
delivered its first layout (or its first output, on a server without tmux); the hop or select the
reconnect asked for (or the view return's re-pick) has landed; the screen is no longer held hidden and
no return is pending; the view-return check has run; and the prose layer has no paint pending for what
is shown. Every path ends without a timer: no restore target (nothing to wait for); window or session
gone from the layout (that goal is dropped); a refused select or hop (the error drops it); a command
that never gets its layout (the Pong of a Ping sent after it drops it); the person picking a window
meanwhile (settled at once); the socket closing again (stays `true` until the next settle). It is a
latch: a settled view never goes `true` again except by a new close or reconnect. `shownWindow` (same
feature, for tests): the id of the window the visible terminal draws, the layout's active window or the
picture painted over it, and `null` while the screen is held hidden. Output follows the layout on the
wire, so the window id is a beat ahead of its text,
`statusOpen` (feature `statusOpen`: the status menu is open — whatever opened it, the
`openStatus` command or the page's own gear; it closes by `openStatus` again, the gear, or a
tap outside the menu; the page has no Escape key binding for it), `inputTarget` (version 2:
`field`, `terminal` or `none` — where typing goes; see *Input*), `exposeOpen` (feature
`overlayState`: Exposé is open, full screen or as the panel region's panel, whatever opened
it; it goes `false` however it closes, the user's Escape, tile pick or backdrop tap
included), `lastUsedOpen` (feature `lastUsedOverlay`: the *Last used* tiles are open as an
overlay; in a panel region they are the panel instead, `panel: "lastUsed"`, and this stays
`false`).

## Profile fields

**Profile fields.**

| Field | Values | Default | Effect |
|---|---|---|---|
| `toolbar` | `full`, `recents` | `full` | `recents`: the toolbar row is the recents strip; the tools always open in the tray under it |
| `hostControls` | any of `status`, `tools`, `mode`, `sidebar`, `expose`, `pinned` | `[]` | hides those page controls (status gear, ⋯, NORMAL/COPY, sidebar toggle; with feature `viewControls`, the tools tray's Exposé button and its show/hide Pinned toggle, the tools whose `hostControl` names them — the chords and the `tools.expose` / `tools.togglePreview` settings actions stay); one not named stays |
| `insets` | `{ top, right, bottom, left }` in CSS px | all `0` | the page's chrome keeps inside them (`--ttg-host-inset-*`) |
| `panelRegion` | `null` or `{ x, y, width, height }` in CSS px | `null` | the terminals keep out of it and one panel fills it (see *Panel region*) |
| `hinge` | `null` or `{ x, y, width, height }` in CSS px | `null` | with a `panelRegion`: kept empty, the terminals keep out of it too; alone, nothing |
| `blocked` | array of `{ x, y, width, height }` in CSS px | `[]` | nothing of the page is drawn under them (see *Blocked rectangles*) |
| `hostInput` | `true`, `false` | `false` | version 2: the app supplies the keyboard (see *Input*); only `true` turns it on |
| `pins` | `saved`, `floating` | `saved` | `floating`: the docked pinned bar always floats over the terminals, which keep their size (see *Pinned bar placement*) |
| `sidebar` | `saved`, `floating` | `saved` | `floating`: the windows sidebar always floats and auto-hides (see *Sidebar mode*) |
| `hostSettings` | array of settings group ids | `[]` | feature `settings`: the page stops drawing those groups' settings, the host draws them (see *Settings*) |
| `hostHandles` | array of capability names from the tools' `hostHandles` | `[]` | feature `hostHandles`: the host does those natively; running the tool hands it over instead (see *Settings*, "Handled by the host") |
| `toolbarPlace` | `terminals`, `panel`, `span` | `terminals` | `panel`: with a usable `panelRegion`, the toolbar row is the top of the region and the terminals get their side whole (see *Toolbar in the region*); `span` (feature `toolbarSpan`): with a usable `panelRegion` beside the terminals, the row spans the whole width above both (see *Toolbar across the split*) |
| `panelOverlay` | `true`, `false` | `false` | feature `panelOverlay`: `true` draws the `panelRegion` over the terminals, which keep the layout they had (see *Panel over the terminals*) |
| `findKeepsSize` | `true`, `false` | `false` | feature `findKeepsSize`: `true` keeps the terminals' layout from before the flag while the host's find is open; the insets are then only what the host covers (see *Find driven by the host*) |
| `panelFull` | `true`, `false` | `false` | feature `panelFull`: outside a panel region the windows sidebar and the pinned windows open full screen over the terminal, which keeps its size (see *Full-screen panels*) |
| `toolbarHidden` | `true`, `false` | `false` | feature `toolbarHidden`: `true` draws no toolbar row and keeps no room for it, wherever `toolbarPlace` would put it (see *Toolbar hidden*) |

## The applied profile

**The applied profile** (`profileEcho`: `hello.profile`, the `profile` message, `getProfile()`)
has every field above, each sanitised: an unknown `toolbar` is `full`; `hostControls` keeps
the known names once each, in the table's order; an inset that is not a positive finite number
is `0`; a rectangle without four finite numbers, or with a negative size, is `null`;
`sidebar` is `saved` unless it is exactly `floating`; `toolbarPlace` is `terminals`
unless it is exactly `panel` or `span`; `toolbarHidden`, `panelOverlay` and `panelFull` are `false` unless exactly `true`;
`blocked` keeps, in order, at most the first 8 rectangles that have four finite numbers and a
size above 0 (others are dropped). Unknown fields are dropped. Rectangles are echoed as sent,
not clipped: clipping depends on the viewport, which can change without a new profile, so the
clipped ones are in the layout.

## The layout

**The layout** (`hello.layout`, the `profile` message, `getLayout()`) is what the page
computed from the profile and its viewport at that moment, in the same coordinates:
`viewport` (`{ width, height }`), `toolbar` (the toolbar row: in the region's top with
`toolbarPlace: 'panel'`, across the top of both halves with `'span'`; `null` with
`toolbarHidden`), `terminal` (the area the
terminals get: every terminal cell is inside it; docked page panels such as a mounted sidebar
are inside it too), `panel` and `hinge` (clipped; `null` without a usable region; `panel` is the part
under the toolbar row when that row is in the region or spans it; `hinge` is then the part
under the row too), and
`blocked`: each blocked rectangle clipped to the viewport (ones wholly outside are left out)
with `toolbar` (`beside`: the row keeps to one side of it; `below`: the row starts under it;
`null`: it is not in the row's way) and `terminal` (`top`, `bottom`, `left`, `right`: the side
of the terminal area that was cut back for it; `null`: no cut needed — it was beside the row,
in an inset, in the region or on the hinge). It is recomputed on every viewport resize while a profile is applied, but
only sent with `hello` and after `setProfile`; `getLayout()` reads the current one.

With the status gear hidden (`status` in `hostControls`), `openStatus` opens a status menu
that is **only the connection**: its headline (*Connected to tmux*, *tmux is answering
slowly*, *Reconnecting to tmux…*, *Connection to tmux lost*), what it means (the seconds
waited while slow; the regions while reconnecting) and, while the link is not live,
## Reconnect now

**Reconnect now**. It is shown alone like a tool's form (*Forms alone* below): wholly on
screen, hung from the toolbar row's right end where the screen is wide and a sheet along
the bottom where it is narrow, a header with ×; closing it any way closes the status
(`statusOpen` false). The tmux server's settings are not in it: they are the settings
registry's `tmux` group (the host's Settings); the rename hook's per-window opt-ins are only
in the desktop menu. With ⋯ hidden or `toolbar: 'recents'`, the tools hang in the tray under
the toolbar.

## Commands

**Commands.** `toggleSidebar`, `toggleCopyMode`, `toggleTools` (each does what the page's
own button does), `openStatus` (opens the status menu; called again, closes it),
`showPanel(name)` with `name` one of `sidebar`, `preview`, `expose`, `lastUsed`, `none`, passed as the
second argument (`command('showPanel', 'sidebar')`; the panel the protocol calls `preview` — in
`showPanel`, `panel`, `previewCount`, `previewHidden` and the settings group `preview` — is the
pinned windows, shown to users as "Pinned"): `true` when the panel region now shows
that panel (or nothing, for `none`), `false` for any other name, when the profile has no
usable `panelRegion`, or before the page is up. Version 2: `key`, `text`, `paste` (see
*Input*). `redraw` (no argument; listed in `hello.commands` when the page has it): the host
shows a web view it kept off screen again, so every terminal re-fits and tmux repaints it
(`refresh-client` for its own client, or a resize when its size changed); `true` when the
page will. The page does the same by itself when it becomes visible again
(`visibilitychange`, `pageshow` from the back/forward cache), and never fits a terminal to,
or sends tmux, a size below 10 columns or 3 rows (a box that collapsed while off screen).
Feature `reconnect`: `reconnect` (no argument): the host's tunnel to the server is back (the
iPhone app sends it when its launcher is `ready` again after a drop), so every terminal makes
its socket a live one now instead of on its retry timer: a closed socket is retried at once
(then quickly for 45 s), one still opening after 3 s is opened again, an open one is pinged
and opened again if it has not answered within 2.5 s (a socket the tunnel's restart left
open but dead is otherwise never retried), a mute one is opened again at once. `true` when
the page will; the host can then watch `link` and `reconnecting`. Feature `overlayState`: `setExpose(open)` and `setPreviewShown(shown)` (see
*Overlays on and off*). Feature `lastUsedOverlay`: `setLastUsed(open)` (see *Last used as
an overlay*). Feature `lastUsedStep`: `lastUsedStep({ back | commit | cancel })` (see *Last
used as a quick flip*).

## The size hold: `view: true`

A host that writes the page's view (feature `view`) puts `view: true` in `__tmuxToGoHostInit`.
Until the first view is applied in that document, the page tells tmux no terminal size: the
layout before it is a guess from the init profile, and a size measured from it resizes the tmux
window (and redraws the program in it) for a terminal nobody sees (`size-hold.js`; the iPhone app,
2026-12-21: a 17-column terminal beside a docked pinned bar reached tmux before the app's next
view). The first view applied releases it: each terminal refits from that view's layout and its
size goes once the layout holds still, the way every box change does (`resize-settle.js`). At `ready` and when a landing ends the page sends the size again
if it differs from the last one sent. A page or host without `view: true` is never held.

## Driven mode and the connection ladder

**Driven mode and the connection ladder** (feature `ladder`; `ladder-bridge.js`, `link-driven.js`).
A host that runs the connection ladder (`pkg/launch/ladder`) puts `driven: true` in
`__tmuxToGoHostInit`. The page then recovers nothing itself: a closed socket stays closed and
is reported as `{ type: 'socketClosed', unit, primary }`, its own retry timer, network and wake
bursts and revive are off, and the `reconnect` command answers `false`. The announce says
`driven: true` and lists `ladder`. The host asks with `window.tmuxToGoHost.hello(runId)`,
`check(runId, deadlineMs)` and `reconnect(runId, deadlineMs)`; each returns `true` and the page
posts its answer tagged with the same run id (a newer run of the same kind supersedes the older,
which never answers): `helloResult { tmuxtogo, bridge, docId, driven, sockets }`, `checkResult
{ ok, sockets: [{ unit, primary, ok, rttMs | reason }] }` (each open socket pings and must be
answered within the deadline; one not open fails at once as `closed` or `connecting`) and
`reconnectResult { ok, sockets }` (every socket reopened now; ok when all are open). The
document's first `reconnect` keeps a region's first socket instead of closing it while it connects
(the rung-4 load that made the document opened it a moment before): once, and only verified, by
its open or, when already open, by one answered ping (else it is reopened then); such a socket says
`kept: true` (`socket-rebuild.js`). Every later `reconnect` reopens. Keys typed
while a socket is down are kept (256 at most) and sent once it opens, each once and never
replayed. Without `driven` (a hosted page that is not driven, and the desktop page) nothing
changes: the page keeps its own reconnect.
