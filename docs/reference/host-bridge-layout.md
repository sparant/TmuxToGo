# Host bridge: layout

Panel regions, toolbar placement, overlays, panels, sidebar sections and pinned bar placement.

Back to the [overview](host-bridge.md).

## Panel region

**Panel region.** For a screen split in two (an open foldable: terminals in one half, a
panel in the other, a hinge between). Code: `resources/js/panel-region.js` (geometry),
`resources/js/panel-host.js`.

- *Coordinates.* `panelRegion` and `hinge` are rectangles in CSS px of the page's viewport
  (the web view), origin top left: the space of `position: fixed` and
  `getBoundingClientRect()`. They are absolute, so the page recomputes the layout on every
  `setProfile` and whenever its viewport changes size; on a rotation or a fold the app sends
  the new rectangles. Parts outside the viewport are ignored; a region wholly outside it, or
  wholly inside the hinge, counts as no region.
- *The terminals keep out.* The page cuts its terminal area back from the region and then the
  hinge, each on the side that leaves the most room, so the region may be below, beside,
  above or left of the terminals (book and laptop poses alike). The terminals really shrink:
  xterm refits and tmux is resized; nothing is drawn under the panel. The toolbar stays with
  the terminals (with a region on the right it spans only the left part). Floating chrome —
  the floating sidebar, the tools tray, the status menu, the pinned bar and corner boxes —
  keeps out of the region and the hinge as it keeps inside the insets.
- *The panel* fills the region. If the region overlaps the hinge, the overlap is cut off (the
  larger remaining piece is kept); the hinge itself is left empty. The page does not apply
  `insets` inside the region, with one exception: where the region reaches into the bottom
  inset (a region run down to the screen's edge, under a home indicator), the panel's
  background fills it and the panel's content keeps above it (`--ttg-panel-pad-bottom`), so
  there is no band of the page's colour under the panel. Otherwise the app sizes the region
  to what is usable.
- *In the region the windows sidebar* draws its session|all switch only: float|mount and
  pin|auto do nothing there (it fills the region and stays open) and are not drawn.
- *One panel at a time.* A region starts empty (`panel: "none"`), including on load with a
  region in the init profile: the app chooses with `showPanel`. While a region exists, the
  windows sidebar and Exposé always open in it, by any route (the page's own buttons and
  chords, `toggleSidebar`), replacing what was there; closing them leaves it empty. The
  pinned windows are drawn in the region only while they are the panel, as a grid of all of
  them (corner-pinned ones too); otherwise they are not drawn, and pinning a window, or showing
  them, brings them into the region. `showPanel('preview')` draws hidden pinned windows in the
  region without un-hiding them.
- *Beside, not over.* A panel in the region does not close on a tap in a terminal, does not
  take the keyboard when it is shown (the terminal keeps focus, so the system keyboard stays
  up), and takes it only when it is tapped. A pick in the sidebar or in Exposé switches the
  window and the panel stays.
- *Last used* (`showPanel('lastUsed')`, `panel: "lastUsed"`; listed in `features` as
  `panelLastUsed`): live previews of the most recently used windows, in exactly the order the
  ⌘⌥L / ⌃⌥L switcher walks (newest first; the window the focused terminal shows is the first
  tile, marked current; readers and marks the switcher also visits are left out). Six tiles a
  page in the grid that fits the region (2×3 in both the 720×540 bottom half and the 540×720
  side half of the test poses), under the toolbar row when `toolbarPlace` is `panel`; further pages to the right, reached by a fast horizontal flick
  on the tiles, a press-and-drag along the page-dots strip under them, or a tap on a dot;
  nothing scrolls vertically. A drag on the dots strip pans the pages continuously, as
  dragging the pages would (the finger going left brings later pages in), at a gain of at
  least 1:1 and enough that a drag over three quarters of the strip's width goes from the
  first page to the last; the dot of the page nearest the view lights as it goes, and the
  release snaps to the nearest page. The strip's dots are drawn small, in a 28 px band, but
  it takes touches over 36 px (the pages' bottom padding; no tile height is lost). A tile is a pinned tile (live capture, index and name, stoplight dot,
  attention ring). A tap on a tile selects that window in the focused terminal as a pick in
  the switcher does (a window another split view shows focuses that view); the panel stays and
  the keyboard stays in the terminal. The order is re-read on every layout push, but held
  while a finger is in the panel and for 2.5 s after the last touch, so tiles do not move under
  the next tap. A held or slow slide on a tile is the pinned tiles' scrub (the window under the finger is previewed; lifting ends the look and selects nothing). Only the
  page shown and its neighbours have tiles and are polled. It writes nothing to the shared
  state, and is gone when another panel is shown or the region goes. Code:
  `resources/js/components/last-used-panel.js`, `resources/js/last-used.js`.
- *`showPanel('none')`* empties the region, and the terminals still keep out of it: the app
  may draw a native key row or let the system keyboard cover it there.
- *The region going* (`panelRegion: null`) gives the terminals the space back and puts each
  panel back where it was and as it was before the region came (an open floating or mounted
  sidebar, the pinned bar's edge and corner boxes, an open Exposé), with no reload.
- *No trace outside the region.* What the region shows is the host's choice for the split
  alone: nothing it does writes the panels' ordinary state — the pinned windows' hidden flag, set
  and places, the sidebar's open or closed and float|mount, pin|auto, an open Exposé — to the
  shared state in tmux (`@ttg_state`, which every other browser reads) or to this tab's
  storage. When the region goes, each panel is exactly as it was when the region came.

## Toolbar in the region

**Toolbar in the region** (feature `toolbarPlace`). For a split where the terminal half
should show terminals only: the toolbar row — with `toolbar: 'recents'`, the recents
strip — moves into the panel half. Code: `resources/js/panel-region.js` (`regionLayout`'s
`toolbar`, `toolbarVars`), applied by `resources/js/panel-host.js`.

- *`toolbarPlace: 'panel'`*, with a usable `panelRegion`: the toolbar row (44 px) is the
  top of the panel rectangle, as wide as it (after the hinge is cut off). The one panel
  fills the rest of the region under the row (`layout.panel` is that part; the region the
  app sent is unchanged). The terminal side has no toolbar row: the terminals start at
  its top (the insets still apply there) and keep out of the region and the hinge as
  before. The row is the same toolbar, so it shows what `toolbar` and `hostControls` say.
- *Under the row* hang the tools tray and the status menu (`toggleTools`, `openStatus`, a
  hidden ⋯ or gear): at the region's right edge, no wider than the row, the menu stopping
  at the region's bottom. Floating chrome on the terminal side starts at the terminals'
  top, since no toolbar is above them.
- *A region shorter than twice the row* keeps the toolbar above the terminals, as without
  the field. *Without a usable region* the field does nothing.
- *`toolbarPlace: 'terminals'`* (the default), or the field going, puts the row back above
  the terminals and gives the panel the whole region again, with no reload.
- *With blocked rectangles* on the terminal side the rule below runs with no toolbar row
  there: the terminal area alone is cut back from them.
- *The app sizes the region* to leave room for anything of its own (a button column
  beside the panel, say): the row spans the region's width only.

## Toolbar across the split

**Toolbar across the split** (feature `toolbarSpan`). For a side-by-side split (the open
foldable held as a laptop, or flat in landscape) where the recents row should run across
both halves. Code: `resources/js/panel-region.js` (`regionLayout`'s `toolbar`,
`toolbarVars`), applied by `resources/js/panel-host.js` as for `'panel'`.

- *`toolbarPlace: 'span'`*, with a usable `panelRegion` on the LEFT or RIGHT of the
  terminals: the toolbar row (44 px) is the top of the area inside the `insets`, across its
  full width — over the terminal side, the hinge and the region. The terminal area starts
  under the row; the panel is the region less the part above the row's bottom
  (`layout.panel`), so it starts under the row too; the hinge stays empty under the row
  (`layout.hinge` is that part). `layout.toolbar` is the row. The recents strip re-fits to
  the wider row.
- *Under the row* the tools tray and the status menu hang at its right end (the inset box's
  right edge), no wider than the row, the menu stopping at the lower of the two halves'
  bottoms.
- *With the region above or below the terminals*, without a usable region, when either
  half would keep less than the row's height under it, or when a `blocked` rectangle lies in
  the row, `'span'` does what `'terminals'` does (the row stays above the terminals).
- *Switching* between `'span'`, `'panel'` and `'terminals'` with `setProfile` moves the row
  with no reload.

## Toolbar hidden

**Toolbar hidden** (feature `toolbarHidden`). For a host that shows its own row where the
page's toolbar row is (the top-and-bottom fold with the app's keyboard up: its key row in
that band). Code: `resources/js/panel-host.js`, `resources/js/panel-region.js`.

- *`toolbarHidden: true`*: the toolbar row is not drawn at all and no room is kept for it,
  wherever `toolbarPlace` would put it: above the terminals, the terminals start at the top
  of their area; in the region (`'panel'`) the panel fills the whole region; across the
  split (`'span'`) the terminals and the panel both start at the top. xterm refits and tmux
  is resized as for any layout change. `layout.toolbar` is `null`. With `blocked`
  rectangles the rule runs with no toolbar row.
- *While hidden* the tools tray and the status menu are closed (open ones close when the
  field arrives) and stay closed: `toggleTools` and `openStatus` answer `false`, and the
  page's own routes to them (⌃⌥S's find field) do nothing.
- *`false`*, or the field left out, puts the row back as before. Toggling is a
  `setProfile` like any other: no reload, the same terminals. Since `setProfile` replaces
  the whole profile, send the rest of the profile unchanged with it.

## Overlays on and off

**Overlays on and off** (feature `overlayState`). For a host button that toggles Exposé or
the preview and draws whether it is on: explicit commands and the state to draw from,
instead of pressing the chords blind. Code: `resources/js/host-bridge.js`.

- *`command('setExpose', true | false)`* opens or closes Exposé (as ⌃⌥F does). `true` when
  Exposé is now as asked, also when it already was (nothing changes then); `false` for an
  argument that is not a boolean. With a panel region it opens in the region, as by any
  other route.
- *`exposeOpen`* (state) says whether it is open; a state message follows every change,
  including the user closing Exposé in the page (Escape, a tile pick, a tap on the
  backdrop).
- *Work Queue* (feature `workQueue`): Exposé's window tiles grouped by work status, in the
  order Needs you (`attention`), Stopped (`idle`), Busy but accepting input (`background`, the
  hollow green), Busy (`working`) and No status (`none`, windows with no indicator), with a row
  of five chips (one per group, with its count) that hide or show a group. One overlay, two
  modes. *`command('setWorkQueue', true | false)`* opens or closes it (in the panel region
  when there is one); `true` when it is now as asked, `false` for an argument that is not a
  boolean. `setWorkQueue(false)` leaves Exposé open and `setExpose(false)` leaves the Work
  Queue open; `setExpose(true)` while the Work Queue is open switches it to Exposé, and the
  other way round. *`workQueueOpen`* (state) says whether it is open (`exposeOpen` is then
  `false`); a state message follows every change, including Escape, a tile pick and the ×.
  hello lists the command `setWorkQueue` and the feature `workQueue`. The chips are five
  shared toggles in the settings registry, group `expose`: `expose.queueAttention`,
  `expose.queueIdle`, `expose.queueBackground`, `expose.queueWorking`, `expose.queueNone` (on = shown, the
  default), so a host's settings sheet and `setSetting` reach them. Tools gains the action
  `tools.workQueue` (symbol `list.bullet.rectangle`, `hostControl` `workQueue`, on while the
  Work Queue is open); `hostControls` takes `workQueue`, which hides the page's own tray
  button. On the desktop it is the Work Queue button beside Exposé in the toolbar's tools.
- *`command('setPreviewShown', true | false)`* shows or hides the Pinned preview (the
  person's hidden flag, shared like the toolbar's show / hide; the windows are kept).
  `true` when done (also when it already was so). With nothing pinned (`previewCount: 0`)
  showing does nothing and answers `false`; hiding answers `true` and changes nothing.
  `false` for a non-boolean. The preview is on screen when `previewCount > 0` and
  `previewHidden` is `false`. With a panel region, showing also brings the preview into the
  region, and hiding empties the region when the preview is its panel.

## Last used as an overlay

**Last used as an overlay** (feature `lastUsedOverlay`). For a layout with no panel region
(the closed phone, a flat landscape screen) where the host's button should show the *Last
used* tiles over the terminal. It is the same component as the panel (`showPanel('lastUsed')`)
in another placement. Code: `resources/js/components/last-used-panel.js`.

- *`command('setLastUsed', true | false)`* opens or closes it. `true` when it is now as
  asked (also when it already was); `false` for a non-boolean, and while the profile has a
  usable `panelRegion` (use `showPanel('lastUsed')` there). Opening it closes an open
  Exposé; Exposé opening closes it; a panel region coming closes it.
- *Placement*: over the terminal area inside the host's `insets`, under the toolbar row (the
  box the floating chrome keeps to, so off `blocked` rectangles too), on a dimmed scrim. The
  same tiles, order, grid, paging and dots as the panel: six a page (2×3 at 382×678 and at
  867×669), further pages to the right, nothing scrolls vertically.
- *A picker*: a tap on a tile selects that window as the panel's tap does, and closes the
  overlay. Escape, a tap on the scrim (outside the tiles' box) or on the gaps between tiles
  closes it without a pick. The tiles' slides (scrub, flick) are the panel's. The keyboard
  stays where it was.
- *`lastUsedOpen`* (state) follows every opening and closing, by any route.

## Last used as a quick flip

**Last used as a quick flip** (feature `lastUsedStep`, still `bridge: 2`). For a host
button whose current choice is *Last used*: a tap flips straight to the previous window, as
the ⌃⌥L chord's single tap does, and quick further taps step back through the *Last used*
overlay as a picker. The HOST keeps the time (its multi-tap window); the page owns the order,
which is the chord's and the panel's (`SplitManager.mruWalkOrder`). Code:
`SplitManager.hostLastUsedStep` in `resources/js/split-manager.js`, the arithmetic in
`resources/js/last-used.js` (`stepIndex`, `stepOrder`).

- *`command('lastUsedStep', { back: 1 })`*, the first tap: switches the focused view to the
  most recently used other window at once (a window another view shows is skipped, so are
  readers and marks). The visit is held back until the commit, as the chord holds it until
  its release. `false` when there is nowhere to go. A flip still open is committed first, and
  an open *Last used* overlay closes.
- *`{ back: 2 }`*, a second tap within the host's window: the *Last used* overlay opens as the
  picker with the third most recent window highlighted — index 2 of its order, which is the
  flip's order read from where it landed (index 0 the window the flip landed on, index 1 the
  one it came from). *`{ back: n }`* highlights index `n`, *`{ back: 'next' }`* one further
  back; both wrap. The tiles keep their order while the picker is up and the page with the
  highlighted tile is shown. Nothing switches or counts as a visit while stepping. `false`
  while the profile has a usable `panelRegion` (the overlay is not offered there) or with
  fewer than two windows to show.
- *`{ commit: true }`*, the taps stopped: with the picker up, the highlighted window is
  selected (the panel's tap: recorded as a visit; the window the flip passed through is not)
  and the picker closes; without it, the flip is recorded. So A → B → A works repeatedly:
  each committed flip makes the window it left the next flip's target. `false` with no flip
  open.
- *`{ cancel: true }`*: the picker closes and the view stays where the flip landed (recorded
  as a commit of the flip alone). Escape or a tap on the scrim during a step is the same
  cancel; a tap on a tile selects that tile at once (the step's commit, on that tile).
- If the host says nothing for 5 s after a flip the page commits it by itself (a host gone
  mid-flip leaves no flip unrecorded). A picker that is up is never committed or closed by
  time: it stays until a tile tap, Escape or the scrim, or the host's commit or cancel. A
  chord pressed meanwhile commits the open flip first. A blur does not end it (a tap on the
  host's button may blur the page).
- The simplest host use (the iPhone app from 2026-11-17 until it used `lastUsedRevert`): every
  tap of its button is a flip, `{ back: 1, seq }` followed at once by `{ commit: true, seq }`,
  so two quick taps flip and flip back; the previews are the *Last used* overlay opened with `setLastUsed`
  (it stays open until a pick, Escape, the scrim or `setLastUsed(false)`). The steps
  (`back: n`, `'next'`) stay for hosts that use them.
- *`{ revert: true, seq }`* (feature `lastUsedRevert`), for a host that sends only
  `{ back: 1, seq }` on the first tap and keeps that sequence open for its quick-succession
  window (it sends `{ commit: true, seq }` when the window runs out, and only then does the
  window the flip landed on count as a visit): a second tap within the window. The view goes
  back, quietly, to the window the sequence started from (the origin), and the *Last used*
  overlay opens over it as the picker with the order as it stood before the flip (the origin
  first) and the window the flip went to highlighted. The window the flip passed through is
  never a visit (held out of the visits as below). The picker then ends only by its own ends:
  a tile tap selects that window and records it; Escape, the scrim, `{ cancel: true, seq }`,
  `setLastUsed(false)` (or the view closing it) or a newer sequence leave the view on the
  origin and record nothing; a `{ commit: true, seq }` that is no pick records nothing too.
  The page's idle commit never picks from it: it stays until the person acts. `false` when
  that sequence's flip is not the one open (an older or ended `seq`, none at all, no `seq`),
  while a usable `panelRegion` is shown, or with fewer than two windows to show; a second
  revert of the same sequence is ignored (`true`). `setLastUsed(true)` while it is up leaves
  it as it is (the app's view carries the same picker). Code: `SplitManager._hostRevert`,
  `resources/js/last-used.js` (`hostEndPlan`, `hostIdleCommits`).
- `lastUsedOpen` follows the picker as it follows the overlay.
- *Service instances* (item 292, with a launcher): they are stops too. One the app shows in its
  own region (the page drew no cover, so its view still holds the window under it) is where the
  walk starts: a flip from it goes back to the window (the app is posted `closeService`), or to
  another instance (`openService` naming it); a flip to one posts `openService`. Each of these,
  and the one a revert posts going back to where the sequence started, carries `hop: <seq>` (the
  step's sequence): the view passing through, not a pick. An app keeps that sequence open (a
  quick second tap is still its revert) and keeps the reverted picker up over the instance; a
  service message without `hop` is a pick, or the page's own close.
- *Generations*: send `seq`, a whole number raised for each new sequence of taps, with every
  step of it (`{ back: 1, seq: 12 }`, `{ back: 2, seq: 12 }`, `{ commit: true, seq: 12 }`). A
  step of an older sequence than the newest seen, or of one that has ended (committed,
  cancelled, picked from, closed by Escape, or committed by the page), answers `false` and
  changes nothing, so a late or repeated message never closes or moves a newer picker; a
  second `{ back: 1 }` of the open sequence is ignored (`true`); a newer sequence's first step
  commits an older one still open; a commit or cancel of a sequence that is not open answers
  `false`. Steps without `seq` are taken as they come (as before).
- *Independent of rendering*: a switch takes a while to land (tmux's reply, the layout, the
  repaint). The walk starts from the window the view was last sent to, not from the last
  layout; the picker's order is captured at the first tap and kept; the picker closes only on
  a commit, a cancel, a tile tap, Escape or the scrim, or the idle commit — never because a
  switch landed; a window the flip passed through stays out of the visits for 10 s when the
  sequence ends elsewhere (its switch may land after the pick's); and a window picked while a
  hop to another session is still landing is selected against the session the view is going
  to (a quick flip back across sessions).

## Panel over the terminals

**Panel over the terminals** (feature `panelOverlay`). For the top-and-bottom fold, where
the host's keyboard comes up over the bottom half — the panel's half: while a panel's text
field (Exposé's filter) or the windows sidebar's type-ahead has the keyboard, the host
moves the panel to the top half, over the terminals, and back when the keyboard goes.
Code: `resources/js/panel-region.js` (`regionLayout`'s `overlay`, `keep`),
`resources/js/panel-host.js`.

- *`panelOverlay: true`*, with a usable `panelRegion`: the region is drawn OVER the
  terminals instead of beside them. The terminals keep exactly the layout they had under
  the last profile without the field (same viewport): no re-fit, no tmux resize — they are
  covered. `layout.terminal` stays that; `layout.panel` is the new rectangle. Without such
  a layout (the field in the init profile, or after a viewport change) the terminals take
  the inset box, uncut.
- *The panel is moved, not rebuilt*: the same element is placed in the new rectangle, so a
  focused field keeps its focus, text and caret, Exposé its filter, cursor tile and scroll,
  the sidebar its filter and scroll; `inputTarget` stays `field` throughout. `toolbarPlace:
  'panel'` keeps the toolbar row at the top of the region wherever it is (unless
  `toolbarHidden`); `'span'` places nothing while the field is set.
- *Typical use*: on `inputTarget: field` with a panel shown, send the top half's rectangle
  with `panelOverlay: true`; on `inputTarget: terminal`, send the bottom half again without
  it.
- *Leaving the field* (hosted, `html[data-ttg-hosted]`): Enter in Exposé's filter picks the
  cursor's (or the first) tile as before and leaves the field — also with no tile to pick;
  Escape clears a filter and leaves the field in one press (then, empty, it hands the keys
  back as before). In the windows sidebar Enter accepts the window as before and hands the
  keyboard back to the terminal; Escape with a type-ahead filter clears it and hands the
  keyboard back. So `inputTarget` goes to `terminal` and the host restores its layout.

## Full-screen panels

**Full-screen panels** (feature `panelFull`). For a phone-sized screen (the iPhone app
sends it for its closed layout: the closed iPhone Duo, an ordinary iPhone), where the
windows list and the pinned windows must not compete with the terminal for room. Code:
`resources/js/full-panels.js` (the rules), `components/sidebar.js`,
`components/pip-overlay.js`, `host-bridge.js`.

- *`panelFull: true`*, with no usable `panelRegion` (in a region the panels fill it as
  before): the windows sidebar, when open, covers the whole box inside the `insets` —
  the toolbar row too — opaque, with a close button (×, 44 px) at the right of its head.
  It is out of the flow, so the terminal keeps its exact size: no re-fit, no tmux
  resize. Float and auto-hide are forced as with `sidebar: 'floating'` (the switches and
  the ⌃⌥W hint are not drawn). It is a picker: a tap on a window selects it and closes
  the list; the rows' other actions (the touch "⋯" menu: pin, rename, kill) leave it
  open. Wide enough (about 560 px) its rows go two to a line, row-wise.
- *The pinned windows* are neither the docked bar (which takes its room from the
  terminal) nor the corner boxes: nothing of them is drawn or reserved until they are
  opened, by `setPreviewShown(true)` or ⌃⌥H; then every pinned window is a live tile in
  pages of fixed tiles that fill the same box (2×2 per page on a phone-sized screen; see
  *Pinned Windows*), the page dots under them, a head with a close button at the right. A tap on a
  tile selects that window and closes the grid; holding or sliding over the tiles
  previews as on every Pinned tile. `setPreviewShown(false)`, the close button, Escape
  and ⌃⌥H close it; so does unpinning the last window (pinning later does not reopen
  it). Opening and closing is this page's alone: the shared hidden flag (the bar's
  hide/show, other browsers) is neither read nor written, and the state's
  `previewHidden` says `true` while the grid is closed (`false` while open), so a host's
  button that reads `previewCount > 0 && !previewHidden` shows the grid's state. With
  nothing pinned, `setPreviewShown(true)` answers `false` as before.
- *Keys while one is open*: the host's `key` and `text` commands go to it, not to the
  covered terminal — the windows list takes the arrows, Enter, Escape and type-ahead as
  from a keyboard (it never takes focus, so `inputTarget` stays `terminal` and the
  host's keyboard stays as it was); the pinned grid closes on Escape and swallows the
  rest. ⌃⌥ chords still reach the page's chord handler. Escape on a real keyboard closes
  either.
- *Layout changes*: a rotation (a new viewport, the field still set) keeps an open list
  or grid open, laid out for the new size. A `panelRegion` coming, or the field going,
  closes both first (a region then starts with `panel: "none"` as always), and they do
  not come back by themselves when the field returns.
- *Where they are drawn*: the page's layout size (what the terminal is laid out in)
  inside the profile's `insets`, kept off every `blocked` rectangle by cutting the box
  back from its nearer top or bottom edge (with the side bar swiped away, the list starts
  under the camera housing). Placed in document coordinates, measured on opening and
  again on every resize, viewport change and profile, never against the viewport: on the
  iPhone a fixed element follows WebKit's layout viewport, which it brings up to date
  lazily (the list showed displaced until a tap). No transform, never a sideways scroll.
- Exposé and the *Last used* overlay are unchanged: they already open over the terminal.

## Sidebar sections

**Sidebar sections** (feature `sidebarSections`). The windows sidebar holds three lists:
the windows (sessions, windows, the "+" entries), the *Marks* (the scrollback reader's
captures, each with the marks set in it, and the marks set in live windows: one list),
and the *Clipboard* (the copy buffers and their actions). A host that offers them as
separate choices names one when it opens the panel, and the panel shows that list alone,
filling its area, in every form it takes (full screen under `panelFull`, a panel
region, the floating or mounted sidebar). Code: `resources/js/sidebar-sections.js`.

- *`toggleSidebar({ section })`*, `section` one of `windows`, `marks`, `clipboard`: closed,
  it opens on that section; open on another, it switches to it and stays open; open on
  that one, it closes. Any other argument answers `false`. With no argument it is as
  before: opening shows everything.
- *`setSidebar({ open, section })`*: explicitly open on a section (none: everything) or
  closed; `true` when it now is as asked (also when it already was). The panel shown for a
  moment after a mark, a capture or a copy the browser kept off the clipboard (a peek) counts as closed: opening makes it a real
  opening, closing shuts it.
- *In a panel region*: `showPanel` takes `windows`, `marks` and `clipboard` (and
  `sidebar`, everything); `state.panel` says which; both commands above act on the
  region's panel there.
- *State*: `sidebarSection` is `null` while the sidebar is closed, `all` while it shows
  everything, else the section shown. A section lasts for one opening: closed, the next
  opening by anything else (the page's own controls, ⌃⌥W) shows everything.
- *Headings*: the `marks` section shown alone is *Captures* (the iPhone app's name for
  it): the full-screen head says `Windows`, `Captures` or `Clipboard`, with the close
  button, and in a panel region the list's own heading says `Captures`. With everything
  shown the list is still headed *Marks*. Each section keeps its rows' behaviour (tap is
  hover, item menus, grips) and has an empty state ("No captures yet" with how to capture
  a buffer in the scrollback reader and mark a line with its ⚑ — on a touch screen no
  keyboard chord — and "Nothing copied yet").

## Blocked rectangles

**Blocked rectangles.** For obstacles that are not a whole edge: a camera housing, a lens, a
cut-out, when the app lets the web view draw under them. Before this the only tool was
`insets`, which gives up a strip across the whole edge. Code: `resources/js/panel-region.js`
(`blockedLayout`), applied by `resources/js/panel-host.js`.

- *Coordinates* as `panelRegion`: CSS px of the web view, absolute, recomputed on every
  `setProfile` and viewport resize.
- *The guarantee.* No terminal cell and no page control is drawn under a blocked rectangle.
  There the page shows its background colour only. Terminal rows stay full width: xterm has one
  column count, so the terminal area is always one rectangle.
- *The rule*, applied to the box the toolbar and terminals have without blocked rectangles
  (inside the `insets`, out of the panel region and the hinge); rectangles are first clipped to
  that box, and ones that miss it are already clear and change nothing:
  1. *The toolbar row* (44 px) starts at the top of the box, full width. For each rectangle it
     overlaps it keeps to one side of it: away from the edge of the box the rectangle touches,
     else the wider side (left on a tie). If that would leave the row less than half the box's
     width, or the rectangle spans the full width, the row moves down to start under the
     rectangle instead. This repeats until the row is clear.
  2. *The terminal area* starts under the row, full width, down to the bottom of the box. Each
     rectangle that overlaps it cuts it back on the side that keeps the most area (the panel
     region's rule; ties go above, below, left, right in that order). A rectangle in the
     middle of the view is cut back like this from its best side.
  3. *The row grows* down beside a rectangle it flowed around that reaches lower than the row,
     down to the terminal area's top (at most twice its height, never onto a rectangle). The
     tabs stay vertically centred in it. Any other gap is left empty.
- *Floating chrome* (the floating sidebar, the tools tray, the status menu, the pinned bar,
  the corner boxes, and Exposé when it is not in the region) keeps inside the terminal area:
  the page sets `--ttg-host-inset-*` to the terminal area's distances from the edges while a
  rectangle is in play.
- *With `blocked: []`*, or with every rectangle outside the box, the page is exactly as
  without the field: no variable or attribute is written.
- *Examples*, in a 466×562 view, toolbar `recents`:
  - camera 84×82 at the top right (`{ x: 382, y: 0, width: 84, height: 82 }`): the toolbar is
    0–382 × 0–82, beside the camera, and the terminal area is the full width from y = 82.
    With `insets.top: 82` instead the toolbar is at 82–126 and the terminal starts at 126, so
    the rectangle gives the terminal 44 px more height (480 against 436 px, about two or three
    more rows depending on the font) with the same columns. No layout with full-width rows can
    start the terminal higher than the camera's bottom.
  - the same at the top left: the toolbar is 84–466, the terminal from y = 82.
  - a 144×82 cut-out centred on the top edge leaves 161 px on each side, less than half the
    width: the toolbar goes under it (82–126) and the terminal starts at 126, which is the same
    as `insets.top: 82`.
  - a 37×37 lens on the right edge at y = 200: the toolbar keeps the top, and the terminal area
    is 429 px wide (keeping the full height beats keeping the full width there).
  - 37×37 in a bottom corner: the terminal area stops 37 px higher.
- *With a region and a hinge*: rectangles on the hinge, or inside the region, change nothing
  — the panel still fills the whole region, so the app sizes the region to what is usable (as
  it already does for the region's insets). Rectangles on the terminal side follow the rule
  within that side.

## Sidebar mode

**Sidebar mode** (feature `sidebarMode`). For a layout where the app's own button brings
the windows sidebar out over the terminal for a pick (the closed foldable, buttons in the
side bar). Code: `resources/js/hosted-sidebar.js`.

- *`sidebar: 'floating'`*, with no usable `panelRegion`: the sidebar always floats over the
  terminal (the terminal keeps its size) and always auto-hides (a tap in the terminal, or
  Enter on a window, closes it), whatever the user's saved float|mount and pin|auto settings
  say. Those two switches are not drawn in the sidebar, nor is its "Toggle panel: ⌃⌥W"
  hint. The saved settings are not changed: when the field goes back to `saved` (or the
  app stops sending it) they apply again at once, switches included, with no reload.
- *`sidebar: 'saved'`* (the default): the saved settings apply and the switches and the hint
  are drawn, also when `hostControls` names `sidebar` — a wide layout with the app's buttons
  keeps the user's mounted or pinned sidebar.
- *In the panel region* the field changes nothing: the sidebar fills the region and stays
  open there as before. The ⌃⌥W hint is not drawn in the region.

## Pinned bar placement

**Pinned bar placement** (feature `pinsMode`, still `bridge: 2`). The docked pinned bar has
the windows sidebar's float|mount choice. *Mount* (the default, as before) reserves a strip
of the window, so every terminal and tmux window resizes when the bar is shown or hidden;
*float* draws the bar over the terminals (translucent, above the host's insets and
`--ttg-panel-pad-bottom`), which keep their size. The user's choice is the setting
`preview.placement` (`float`, `mount`; `shared`; stored as `pip.barOverlay`). It is also the
bar's float|mount button, its ⋯ menu item and a choice in the tools list's *Pinned bar
position* (`tools.pinnedBar` options `float` / `mount`). Code: `resources/js/hosted-pins.js`.

- *`pins: 'floating'`*: the bar always floats, whatever is saved; the saved value is not
  changed and applies again when the field goes back to `saved`. `preview.placement` then
  has `applies: false` ("Always floats on this screen") and the page draws no switch. An app
  such as the iPhone app sends it to toggle the pins without resizing tmux.
- *`pins: 'saved'`* (the default): the saved setting applies. Only the docked bar has a
  placement: corner boxes already float, and the panel region's grid and the full-screen grid
  are unaffected.
