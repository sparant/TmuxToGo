# Host bridge: views

Which window a view shows, views and the other terminal.

Back to the [overview](host-bridge.md).

## Which window a view shows

tmux owns which window is current. A view showing a tmux window shows that session's current
window. It changes tmux only when you act on it.

| View or surface | Behaviour |
|---|---|
| Main view | its session's current window; devices on one session match |
| Device on another session | that session's current window |
| Split regions, the app's second window | their own linked sessions |
| Service, capture | not a tmux window: an outside tmux switch does not leave it; closing it shows tmux's current window |
| Previews (hover, swipe before release) | never change tmux |
| Recents, last used, pins | picks only |

Checks: `resources/js/window-move.js` is the only gate for `select-window` and `switch-session`;
`screenshots/harness/verify-shared-window.js` (required driver).

## Views

Feature `views`, still `bridge: 2`. For an app that shows one server in several windows
(the iPhone Duo's inner screen). Code: `resources/js/view-identity.js`, wired in
`split-manager.js`.

- **The primary view** is every page without a view id: the first app window and every
  browser tab. These stay in sync with each other exactly as before (the main terminal on
  the shared base session, so on the same window as the ssh console; the split layout
  shared and mirrored live).
- **A secondary view** is a page the app opens at `/?view=<id>`, `<id>` being 1 to 32 of
  `A–Z a–z 0–9 _ -` (anything else is ignored, never altered), chosen by the app and kept
  for that window (a scene's persistent identifier is a good one): the same id on a reload
  or a reopened window comes back to the same layout. Only its **split layout** is its own
  — which regions exist and which window each shows, the main terminal's included. Its
  main terminal attaches its own grouped session `web-v-<id>` (tmux removes it when the page
  goes), and its layout is the store section `split@<id>` of the shared `@ttg_state`, never
  mirrored from or into the shared layout. Recents, Pinned windows, sidebar and toolbar
  settings, the theme, clips, marks and the session order stay shared with every other
  view.
- **Only in a native host.** `?view=` is honoured only when the host's message handler is
  present (`window.webkit.messageHandlers.tmuxToGoHost`); in a plain browser it is ignored
  and the tab is the primary view. (The one gate is `pageViewId` in `view-identity.js`.)
- **Where a new view starts.** On its saved layout; with none, on the most recently used
  window no view shows (Pinned windows avoided while there is another), else any window no
  view of the same app shows, else an empty state ("Every window is shown in another view.") with a **New
  window** button.
- **One window, one view — within one app.** A window is shown in one view at a time
  among the windows of ONE app instance (the views a person sees side by side), as the
  split regions of one page already are. It never binds anyone else: a desktop browser,
  the ssh console and another device's app are never refused a window an app window
  shows, never see it marked, and never refuse one — the primary view shares windows as
  it always has. A hosted page's scope is the host's instance id (profile `instance`,
  1 to 64 of `A–Z a–z 0–9 _ -`), or one scope per host when it gives none; a plain browser
  has none. Each page stamps its scope on the section it beats (`scope`) and counts only
  sections of its own scope. Within the app: Windows another view shows are marked as the page marks windows
  its other regions show (dotted: sidebar, recents, Exposé, Pinned, Last used), skipped by
  the keyboard walks and by a new split's pick, and picking one does not show it twice.
  **Picking one trades windows** (feature `viewSwap`): the pane you picked it for shows
  it, and the other view takes the window that pane was showing — from every way of
  picking (the windows list, a recents tab or one dropped on the view, Exposé, Pinned,
  Last used), and also when tmux itself moves a pane onto it (a prefix key, the ssh
  console). Both views' sections change in one store write, so the store never names a
  window twice; the other view's pages follow (the primary view's through their live
  mirror, a secondary view's by a `swap` mark in its own section, which its own writes
  never overwrite). Only a view whose pages can follow is traded with — the primary view
  always, a secondary view whose section says `swaps: 1` (pages from this build on). For
  any other view, with the profile field `focusView: true` the page posts
  `{ "type": "focusView", "view": "b2", "window": "@3" }` (`view` is the view showing it:
  `null` for the primary view, else its id) so the app can bring that window forward;
  without it the page shows the notice "Shown in another view." and nothing changes.
- **A view that has gone.** Each view's section carries a heartbeat (`at`, refreshed every
  15 s while the page runs; the primary view's pages stamp the shared section only while a
  secondary view is alive). A view not heard from for 90 s no longer holds its windows; its
  section is deleted after 24 h. A read-only server (no `-w`) takes no writes, so there
  views cannot claim windows and nothing is refused.
- **A view off screen holds nothing** (feature `viewAway`, with `views`). The host says
  when a page's window goes off screen (`setAway(true)`: closed, in the background, the
  phone folded so the window is not shown) and when it is back (`setAway(false)`); a
  window still on screen can also say it for others of the same host it knows are off
  screen (`viewsAway([ids])`, `null` for the primary view) — the reliable path, since the
  one off screen may already be suspended. A hosted page that is unloaded (`pagehide`)
  says it of itself. Away is written into the view's section (`away`, sent at once, not
  after the store's usual delay); a section whose `away` is at or after its last
  heartbeat holds no window, for every page, immediately — the other window can show
  that window straight away, with no trade (the away view has nothing to be traded
  with). Coming back, the view checks as below (stay if free, move off if taken) and its
  next heartbeat clears `away`. A page that finds its own section marked away while it is
  on screen does the same check and claims its windows again. Plain browser tabs keep
  the 90 s rule when hidden.
- **A view coming back** (feature `viewReturn`, with `views`). A page the app keeps alive
  off screen stops beating while iOS stops its timers, so after 90 s another view may take
  a window it showed. When the page is shown again (`visibilitychange`, `pageshow`), when
  its socket reconnects, or when its own timers wake to find its last beat older than
  90 s, it holds its heartbeat and FIRST checks the other views, once its copy of them is
  current (a Pong after the return on a socket that has delivered a layout, or the first
  layout on a socket opened since; the page probes at once, so about a second). Each
  region whose window no other view shows stays exactly where it was. A region whose
  window another view shows now gives it up — the view that took it keeps it — and lands
  as at load: a secondary view's main terminal on its most recently used window no view
  shows (Pinned windows avoided while there is another), else the empty state; any other
  region likewise, else it closes. Only then does the view beat again, naming the window
  it shows now. **The primary view's** main terminal never moves for this: it is on the
  shared base session, which desktop browsers and the ssh console show too, and the
  primary view is never refused a window (its other regions are checked as above). In
  the empty state a view's
  section names no main window, so its heartbeat does not claim the one parked under
  the notice.

What the bridge carries (only on a page with `views` in `features`):

- `hello.view`: `null` (the primary view) or the id.
- `state.views`: `{ "view": "b2", "windows": 9, "free": 5, "views": 2 }` — the windows on
  the server, how many no view shows (a new window opened now would start on one of them;
  with `0` it starts empty), and the views alive, this one included. Sent with the state.
- Profile field `focusView` (boolean, default `false`): the app can bring another view
  forward when asked.
- Profile field `instance` (string or `null`, default `null`): the app instance's id, the
  scope of the one-window-one-view rule (above); echoed as applied.
- Message `focusView` (above).
- Feature `viewReturn`: listed with `views`; a returning view checks the other views
  before it beats again (above). No field, command or message; nothing for the app to
  do beyond keeping the page.
- Feature `viewAway`, commands `setAway` (a boolean: this page's window off screen or
  back; true when taken) and `viewsAway` (an array of view ids, `null` for the primary
  view: other windows of this host off screen; this page's own id is ignored).
- Feature `viewSwap`: a pick of another view's window trades windows (above). No field,
  command or message; `focusView` is then posted only for a view that cannot trade.

What the app does: open the second window's web view at `/?view=<id>` (after signing in:
the launcher's login redirect goes to `/` and drops the query), with the same host script
and handler as the first window; answer `focusView` by activating the window that shows
`view` (the first window for `null`); and close the window's page when the window closes
(tmux removes the grouped session; the layout is kept for 24 h). With `viewAway`: send
`setAway(true)` when a window goes off screen and `setAway(false)` when it is back, and
from every window on screen `viewsAway` naming the windows that are not.

## The other terminal

For a phone: exactly two views, the **main terminal** and **the other terminal**, and no
way to make another (feature `otherTerminal`; `resources/js/other-terminal.js`).

- Profile field `views`: `'two'` caps the page at the two. While it is set the split tool
  is not in the tools tray nor in the settings snapshot (`runAction('tools.split')` answers
  false), and ⌃⌥⏎, ⌃⌥%, ⌃⌥", ⌃⌥V and ⌃⌥⌫ make no view. A browser never sends it, so
  nothing changes there.
- Closing one of the two by hand: while both are drawn (side by side, stacked, or the other in
  the panel region) each region head offers "Close this view", and ⌃⌥X closes the focused
  one. The remaining terminal is then on screen alone: the other terminal goes off, and
  closing the main one first trades their windows, so the window the other terminal showed
  stays on screen in the main terminal. With a view applied (below) the page changes nothing
  and posts `{ type: 'intent', intent: 'closeView', view: 'main' | 'other', rev }`; the host
  answers with `otherTerminal { on: false, promote? }`. Without one the page does it itself.
- Command `otherTerminal { on?, arrange?, window?, session?, away?, promote? }` (only while capped):
  - `arrange`: `replace` (the other view fills the terminal area; the main view is parked,
    its socket live and not drawn, so switching is instant), `stacked` (top and bottom,
    half each), `sideBySide` (left and right) or `panel` (in the panel region; turning it on
    empties the region, and a panel shown there by any route turns it off). Off, the other
    view is parked, so on again is instant.
  - `window` (+ `session`): a window handed back to it (the app's second window closed).
  - `away: true`: it is shown in the app's other window; it closes here and its window is
    free for that one. Any `on` or `window` ends being away.
  - `promote: true` with `on: false`: the main terminal takes the window the other terminal
    showed, and the parked other terminal takes the main one's (the main view closed by hand).
- First use opens it on the most recent window not on screen; after that it opens on the
  window it showed last (kept in the view profile's blob, section `otherTerminal`) while
  that window is alive and no other view shows it.
- State field `otherTerminal { on, arrange, window, session, away }`. A pick (in the main
  terminal) of the window the parked view holds trades windows with it.
- State field `mainWindow { window, session }`: the window the main terminal shows (null
  before it has one).
- The hand-off to a second app window: after `away`, open that window's page at
  `/?view=<id>&start=@N&startSession=<s>` (the other terminal's window and session). A view
  page with `start` opens on that window, over its saved layout. When that window closes,
  send its last `mainWindow` back with `otherTerminal { window, session, on, arrange }`: a
  handed-back window is the other terminal's even while the closed page's claim lingers.

**The view** (feature `view`, still `bridge: 2`). For a host that describes everything on screen
as one value (the iPhone app's scene) and wants the page to put up its part exactly. The host calls
`window.tmuxToGoHost.view(v)` with `{ rev, panels, recents, pinnedBar, profile, feeds }`: `panels`
holds each panel's frame (`windows`, `clipboard`, `marks`, `pinned`, `expose`, `workQueue`,
`lastUsed`: `shown`, `presentation`, `collapsed`, `section`), `recents` is where the recents bar is
(`pageTop`, `panelTop`, `span`, `hidden`, `fullToolbar`), `pinnedBar` is `{ shown, docked }`,
`profile` is the geometry part (as `setProfile`), and `feeds` names the live screens wanted
(`pinnedTiles`, `exposeTiles`, `sidebarThumbs`, `recentsPreviews`, `hoverPreview`). Every field is
optional; a missing one leaves that part alone. Each panel draws its own inside: the view never
reaches into one. Applying is idempotent (the same view twice changes nothing, no state message),
a view with a lower `rev` than the one applied is dropped (`view()` answers false), and the rev
applied is echoed as `state.viewRev`. Applying `feeds` reconciles the page's capture requests and
the pinned tiles' terminals to the declared set, keyed by window id, so a tile bound to a replaced
terminal is rebuilt by the next view and by every change of the pinned set. From the first view on
the host is the one writer: a tap in the page that would change a panel's frame posts
`{ type: 'intent', intent, panel?, rev }` (`openPanel`, `closePanel`, `pick`; `panel` is a page
panel name, `preview` for the pinned panel; `closeView` with `view`, above) instead of changing it, and the next view shows the
result. The commands still work (they are the host's own changes). A page without a view, and the
desktop, behave as before.

**The other terminal, the focus and the pinned bar in the view** (features `viewOtherTerminal`,
`viewFocus`, listed with `otherTerminal`). The view may carry `otherTerminal: { shown, arrange,
rect }` (`arrange` as the command's; `rect` null while the page lays the two out) and `focus:
'main' | 'other'`. The page applies the first like a panel (it runs its own `otherTerminal` command
when the page differs; a host that sees the feature sends no separate command for it) and moves the
focus to the named terminal while both show. From the first view on, a tap on the terminal without
the focus while both show posts `{ type: 'intent', intent: 'focus', terminal, rev }` instead, and
that tap is the focus move only: no `raiseKeyboard`, no `cursorTap`, no click for the program (a tap on the terminal that has the focus raises the keyboard as before). While both show
the focused one wears the focus frame, also with the other one in a book split's panel region
. The view's `pinnedBar.docked` decides docked or floating outright (profile `pins: 'viewDocked' |
'viewFloating'`, the saved Float/Mount value is left alone); the bar's Float/Mount control (its
button, its menu, the tools, Settings) stays and posts `{ type: 'intent', intent: 'dockPinnedBar',
docked, rev }`, and the next view carries the answer. With the other terminal, the state carries
`pinsSaved: 'float' | 'mount'` (the person's saved Float/Mount for the docked bar), so a host that keeps
the dock as its own choice can take it once as the first value.

**The mounted pinned bar's box** (feature `pinnedBarFrame`). The state carries `pinnedBarFrame: { x,
y, width, height }`, the docked pinned bar's box while it is mounted beside the terminals (they
shrink for it), in CSS px viewport coordinates (the web view's own; a host adds the web view's
origin for its window), rounded outward to whole px; `null` while the bar is hidden, empty,
floating over the terminals, only corner boxes, the full-screen grid or in the panel region. It is
sent again whenever it changes (a resize, show or hide, mount or float, the bar moving edge). A host
that draws over the terminal's area (the iPhone app's service region) leaves this strip showing
beside what it draws; a floating bar would be under such a drawing, so that host mounts it with the
view's `pinnedBar.docked` while it draws there.

**The open sidebar's box** (feature `sidebarFrame`). The state carries `sidebarFrame: { x, y, width,
height, floating }`, the Windows sidebar's box while it is open beside or over the terminals, in CSS
px viewport coordinates (the web view's own; a host adds the web view's origin for its window),
rounded outward to whole px; `floating` is true when it floats over the terminals (the float|mount
setting, or forced by the profile's `sidebar: 'floating'`) and false when it is mounted beside them
(they shrink for it). `null` while the sidebar is closed, in the panel region or full screen (there it
covers everything). It is sent again whenever it changes (open or close, float or mount, a resize). A
host that draws over the terminal's area (the iPhone app's service region) keeps what it draws beside
a mounted sidebar and leaves a floating one showing through what it draws, so the person still sees
the service while the sidebar is open (user, 2026-12-20). While such a host shows a service, the
page draws no window row as current (the shown service is the view's item), so a tap on a row is a
pick: the page posts `closeService` and shows that window.

**One layout message** (feature `viewWithProfile`, still `bridge: 2`). The page applies a view's
`profile` and its panels in one synchronous step: one layout pass, never a frame with the new
panels and the old edges or the reverse. A host that sees the feature sends the whole profile
inside every view instead of `setProfile`, one rev for both, and keeps one view in flight until it
is acknowledged: `view()` answers true once applied (also for the same rev again), the rev is
echoed as `state.viewRev`, and when the profile moved its echo carries it
(`{ type: 'profile', profile, layout, rev }`). A host without it keeps `setProfile` and a view
without `profile`; both still work.

**The version rule.** Versions are additive. A later version adds fields, commands and
messages and raises `bridge`; it never renames or changes what an earlier one defined. The
page ignores profile fields and commands it does not know (an unknown command answers
`false`), so an app can send a newer profile to an older page, and checks `bridge` and
`commands` in `hello` before relying on anything newer.
