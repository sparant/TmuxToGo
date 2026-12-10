# Navigating windows

How to find, switch between and keep an eye on your tmux windows: the help overlay, the sidebar, the recents bar, the Exposé mosaic, hover previews, pinned windows and split views.

## Help Overlay — Discover Everything

Hold `Ctrl+Option` (`Ctrl+Alt` off a Mac) for a second, with no other key, and TmuxToGo dims the terminal and points at every part of its UI with an arrow, a short note and the keys that drive it.

![The help overlay in action: the terminal dimmed, the recents strip outlined, and arrows from notes to each part of a tab — the options menu, stoplight, time in state, the tab itself and its hover ×, each with its keys](../screenshots/help-overlay.jpg)

- **Nothing is hidden.** Every control is either explained up front or belongs to an outlined section. Move the mouse toward a section (the recents strip, the toolbar's tools, the sidebar, the pinned bar, Exposé's header) and it opens into a note per control, while everything else steps back out of the way. A dense group, like the toolbar buttons or the sidebar's rows, becomes a numbered legend instead of a tangle of arrows.
- **Point at anything for the full story.** The control under the mouse is outlined boldly, and its note grows that control's own tooltip text.
- **It never gets in the way.** Keys and clicks keep working while it is up, and the notes follow what is on screen: press `Ctrl+Option+F` with it showing and it switches to explaining Exposé. Let go of the keys and it is gone.
- **It introduces itself.** Every new browser tab shows it once on connecting, until you tap `Ctrl+Option`, press Enter or Esc, or click *Got it*. `Ctrl+Option+?` brings it back the same way without holding. On a phone-width screen (under 660px) it does not show unasked; on a touch-only device it says *Tap anywhere to dismiss*, a tap anywhere does, and an Enter or Esc that closes it still reaches the terminal.

## Windows View in Sidebar

A UI replacement for tmux Prefix+W: create, delete, reorder and move windows and sessions, and link windows into other sessions, without remembering tmux commands.

![Sidebar browse replayed: Ctrl+Alt+W opens the panel, hovering rows previews windows live in the real terminal, Esc puts everything back, click commits](../screenshots/sidebar.gif)

- Toggle with Ctrl+Alt+W from anywhere. Hover to bring it up, or pin it open.
- **One row of toggles** at the top, each naming both choices and lighting the current one: **session | all**, **float | mount** (over the terminal, or beside it with the terminal narrowed), and **pin | auto** (stays open, or closes when you go back to the terminal).
- **Two views.** **session** shows session tabs, with the current session's windows below; **all** shows every session with its windows, like tmux's `prefix + w` tree, for when you've forgotten which session a window is in. Arrow keys cross sessions, ←/→ fold one away, and the choice is remembered.

<table>
<tr>
<td valign="top"><img src="../screenshots/sidebar-tree.jpg" alt="The sidebar's all-windows view: every session with its windows beneath it, each row carrying its stoplight and how long it has been that way, and each session's own &quot;+&quot; new-window buttons" height="260"></td>
<td valign="top">
<img src="img/duo-sidebar-propped.jpg" alt="The windows sidebar in the bottom panel of a propped Duo, with the terminal above it" height="260"> <img src="img/duo-sidebar-book.jpg" alt="The windows sidebar in the right panel of a Duo in book posture" height="260">
</td>
</tr>
</table>

- Arrow keys or hovering preview a window live in the real terminal; Enter or click commits, Esc puts everything back.
- The frame (solid cyan) always marks whatever holds the keyboard: the terminal, or the sidebar while you arrow through it (a text field keeps its caret instead). Clicking a row, a recents tab or a service moves the keys, and the frame, to what it shows; Enter after arrowing does the same.
- Type-ahead search; drag to reorder; drag a window onto a session tab to link it there.
- Hover × kills a window, or unlinks it if it lives in other sessions too. A slow kill shows a "killing…" progress bar.
- Double-click renames windows and sessions inline. Pasting a path keeps just the file name (`docs/notes/plan.md` → `plan`).
- "+" creates a session or window. A session can offer **several kinds of new window**, one captioned "+" per kind — e.g. `+ shell`, `+ secure` and `+ claude` for a host prompt, a container shell and a new agent. With no menu configured there is a single "+".

  - The command is typed into a normal shell, so Ctrl-C leaves you at the prompt, up-arrow reruns it, and the window outlives it.
  - Double-click a "+" to edit its command, hover for the full command, × removes it, `+…` adds one.
  - The menu lives on the tmux session (`@ttg_newcmds`, JSON): shared by every browser, survives reloads and restarts, and scriptable.
  - A session made with "+" inherits its parent's menu and its name with an index (`editors` → `editors (1)`).

<img src="../screenshots/sidebar-newcmds.jpg" alt="A session with three kinds of new window — + shell, + secure and + claude — the hovered one showing its × and the +… row for adding another" width="21%">

- Session and window order persists.
- **side | bottom**, at the foot of the sidebar, swaps it for a bar along the bottom of TmuxToGo: window tabs plus touch-sized tmux keys (^B, split, new window), on a row of its own rather than over the terminal. Its **Side** button comes back. The choice is kept per browser.
- **Below the windows** the sidebar lists every capture and every mark, grouped by window and whatever session you are looking at; in the all-windows view each window's go beneath its row instead. The [clipboard](copy-capture-find.md#copy-buffers) is always the last section. See [Captures, find and marks](copy-capture-find.md#captures-find-and-marks).

## Toolbar and Recent Tabs

Manage your fleet of windows and keep your attention on the windows that matter. The most recent ones you accessed are immediately available in recent tabs - for preview or bringing into focus.

<table>
<tr>
<td valign="top"><img src="../screenshots/toolbar-recents.jpg" alt="The toolbar: five most-recently-used window tabs with stoplight dots, and the flashing attention arrow counting unseen windows" height="260"></td>
<td valign="top">
<img src="img/duo-hero-closed.jpg" alt="The recents strip along the top of the closed Duo outer screen, with the side bar buttons down the right edge" height="260"> <img src="img/duo-hero-flat-landscape.jpg" alt="The recents strip along the top of a Duo opened flat in landscape" height="260">
</td>
</tr>
</table>

A tab flashes amber when its window has stopped working, and an arrow flashes when a window that is not currently visible needs attention. Viewing the window stops its flash.

![The strip in motion: a tab flashes amber when its window prompts, the attention arrow flashes for a red window with no tab, and viewing the window stops its flash](../screenshots/toolbar-alerts.gif)

- Up to 5 (configurable) most-recently-used window tabs.
  - `Ctrl+Option+N`/`P` step through them. `Ctrl+Option+L` flips to the last window; tap `L` again while holding for an alt-tab **switcher bar** of every recent window, capture and mark, centred on the view it previews in (⏎ switches, Esc puts the view back).
  - Captures and marks you visit get tabs too, marked ≣ and ⚑.
  - In split view, `Ctrl+Option+L` counts focusing a view as a visit. A window another view already shows is reached by moving the focus to that view, so the chord flips between two views just as it flips between two windows.
  - Windows beyond the tab count wait in line, and the next one slides in when a slot frees up. With a mouse the strip never scrolls sideways: tabs that don't fit a narrow browser wait in line too. On a touch screen (and in the native app) the strip keeps every tab and pans instead — swipe it sideways for the ones past the edge, which fades on the side with more.
  - A pinned window has no tab while its tile is on screen — the docked bar or its corner box showing, the split's panel half showing Pinned, the full-screen Pinned grid open — since it is one click away there. When the pinned windows are not on screen (hidden, the panel half showing another panel, the grid closed) they keep their tabs like any other window; the tab comes back in its old place.
  - On a touch screen a tap on a tab switches to its window at once; a touch-and-hold (about half a second, finger still) is its hover: the window is previewed in the focused view (labelled "preview — tap to switch, tap anywhere else to dismiss"; under a mouse it reads "click to switch, move away to dismiss") and the tab's hint is shown, and they stay — tap the held tab to switch to it, hold another tab to preview that one instead, or tap anywhere else (or Esc) to go back to the window you were on; that tap does nothing else. The held tab shows its × (takes it out of Recent, nothing else) and a grip to drag it. Swiping the strip previews nothing, and a hold does not raise the system's text-selection or callout. The strip's "⋯" (at its end) clears the whole strip.
  - In the native app, the window on screen when it connects gets a tab straight away.
  - Only the hover-revealed × removes a window for good. To clear the whole strip and its queue, hover **Recent ▾** (one of the ⋯ tools) for a ✕ or use its menu. It asks first and only clears the list; windows keep running and split views keep their windows.
  - From the **Recent ▾** menu you can show the session before the name, or trim a name to what follows its first space ("ssh web-01" → "web-01"). Pinned tiles use the same labels.
  - In split view, a tab opens in the focused view — the one with the cyan frame — just as it does without a split. Drag a tab onto a view to put it there instead. See [Split Views](#split-views-not-tmux-panes).
  - A [pinned](#pinned-windows-and-picture-in-picture) window gives up its tab while it's on screen and gets it back when it is unpinned or the pinned windows are hidden.
  - Recents persist across reloads.
- Attention arrow (→) at the end of the strip counts and flashes for windows that need you but are visible nowhere; clicking it opens the most recent one for preview.
- Folded, the toolbar is just the status gear, the recents tabs, ⋯, and at the right edge, from the edge in: ☰ the **sidebar** and the **NORMAL/COPY** pill — the focused pane's mode, flipped with a click (`Ctrl+Option+[`), with a count once the [clipboard](copy-capture-find.md#copy-buffers) holds more than one buffer.
- **⋯ More tools**, just left of NORMAL/COPY, folds the rest away, and TmuxToGo always starts with them folded, so on a laptop the recents strip has the room. One click shows them and another folds them — the button stays where it is, so it toggles under a still pointer. The tools open to its left:
  - ⌨ the **keyboard shortcuts** list (`Ctrl+Option+K`) and **Recent ▾**, the strip's options, at the left end;
  - the **find** field (`Ctrl+Option+S`, which also puts the tools out), there whenever the focused pane is in copy mode or a capture is focused — see [Captures, find and marks](copy-capture-find.md#captures-find-and-marks);
  - ⊞ split (or `Ctrl+Option+V` for the [split chooser](#split-views-not-tmux-panes)), Exposé, the ≣ **Capture and View**, ⤓ **Save Buffer**, ⇄ **Transfer Files**, ⛁ scrollback size, ◳ pin the focused window, 👁 **show / hide pinned windows** (`Ctrl+Option+H`, while any are pinned);
  - the 🖱 **mouse** menu: `click+drag:` (who gets a mouse press, the program or a text selection), `copymode on scroll:` (who gets the wheel), and the terminal's [theme, text size and font](appearance-and-input.md#theme-text-size-and-font).
- A hidden build-id chip (Ctrl+Alt+B, copies the build id when revealed).

## Windows Mosaic

A Mac-style Exposé of every window, 9 (or 4) at a time. Filter by name, scroll for more, and sort by recency to find what you were working on. A **Show** filter narrows it to one status — working / needs you / idle — a triage board when a dozen agents are running.

<table>
<tr>
<td valign="top"><img src="../screenshots/expose.gif" alt="Exposé replayed: Ctrl+Alt+F opens the mosaic at 3×3, the header's Grid toggle switches to 2×2 and back, typing filters by name, Enter switches the focused view" height="260"></td>
<td valign="top">
<img src="img/duo-expose-propped.jpg" alt="Exposé in the bottom panel of a propped Duo: six window tiles in a 2x3 grid" height="260"> <img src="img/duo-expose-book.jpg" alt="Exposé in the right panel of a Duo in book posture: window tiles beside the terminal" height="260">
</td>
</tr>
</table>

- Ctrl+Alt+F (tmux's `f`, find-window) opens it across every session; press again to close. On a Mac, spread two fingers on the trackpad to open, pinch to close.
- **Grid** in the header picks 3×3 (default) or 2×2, and is remembered. 3×3 is labelled
  **3×3 (adaptive)**: where nine tiles are too small to read it shows fewer. The rule is by
  Exposé's measured box (CSS px), never by device, in this order:
  1. *Phone-sized* → 2×2. A box that is not a half is phone-sized when its shorter side is
     under 500 and its longer side under 1000: the closed phone (382×678, 678×382, 466×678
     with the side bar hidden) and an ordinary phone's browser; tablets and desktop windows
     have a shorter side of 500 or more. A half is phone-sized only when its shorter side is
     under 400 *and* its area under 220 000 px²; the fold's halves (about 440×635 and
     585×421) are larger and keep rule 2.
  2. *A half* — the panel half of a split (a host's `panelRegion`, portrait or landscape):
     Exposé's box is a half when its area is under 60% of the window's. A half taller than it
     is wide gets 2 columns × 3 rows, any other half 3 columns × 2 rows.
  3. Otherwise 3×3.

  2×2 is always 2×2, and the stored value stays `3` (`expose.grid`), so existing settings
  keep working.
- Where room is short — a panel region, a box under 600 px high or 700 px wide, or a touch
  screen — the header is one row: the filter field, the count and an options button (⚙ sliders,
  "Exposé options"). Show, Search, Grid and Sort are in the sheet it opens over the tiles (×, a
  tap outside or Esc closes it), and a dot on the button says one of them is not at its default
  (every window, names only, 3×3, session order). The keys still work; the tiles get the height.
  Over the whole screen that row ends with a **×** that closes Exposé without picking: on a
  phone the tiles fill the screen, so there is no backdrop left to tap (a panel region's Exposé
  stays open and has none). With a host, the header and the tiles start clear of its blocked
  rectangles and insets (a camera housing), as the full-screen Windows and Pinned panels do,
  and below a housing the row starts 8 px lower again so the ×'s 44 px target stays clear too.
- Live thumbnails; click, or arrows + Enter, to switch to a window.
- With that one-row header the tiles are the Pinned and Last used tiles: the picture with one
  line under it for the stoplight, the index and the name (shaped by Recent ▾ "Labels"; a long
  name is cut short, never wrapped). Under a finger they behave like those tiles too: a quick
  tap switches, and holding or sliding a finger over them previews the window under it in the
  terminal — lifting only ends the look.
- Type to filter by name, optionally searching captured window content too.
- Linked windows appear once; sort by session or recency.
- Captures and marks you have visited get tiles too, after the windows.

## Pinned Windows and Picture-in-Picture

Keep an eye on specific windows while you work in others, and jump to them quickly.

<table>
<tr>
<td valign="top"><img src="../screenshots/preview-pip.gif" alt="Pinned windows replayed: Ctrl+Alt+I docks a window in the edge bar; Ctrl+Alt+Shift+I floats another as a corner PiP box and a third in a second corner; Ctrl+Alt+H hides and restores the lot" height="260"></td>
<td valign="top">
<img src="img/duo-pinned-propped.jpg" alt="Pinned windows as tiles in the bottom panel of a propped Duo" height="260"> <img src="img/duo-pinned-book.jpg" alt="Pinned windows as tiles in the right panel of a Duo in book posture" height="260"> <img src="img/duo-pinned-flat-landscape.jpg" alt="The pinned bar along the bottom of a Duo opened flat in landscape" height="260">
</td>
</tr>
</table>

- Hover a window in the sidebar for a **pin** left of its ×: it pins that window to the docked bar, or unpins it. A pinned window keeps its pin lit.
- Ctrl+Alt+I pins/unpins the focused window in the **docked bar**; Ctrl+Alt+Shift+I puts it in a free **corner PiP box** (or back to the bar). Ctrl+Alt+H hides/shows all pinned windows, keeping every window where it was.
- You choose the surface per window:
  - The **docked bar** sits along a screen edge, reserving space rather than covering the terminal, and holds any number.
  - **Corner PiP boxes** float, one window per corner, up to four — over a bar still holding others.
- Hovering a tile (bar or corner) offers the free corners, a way back to the bar, and close. Its label names the window like a recents tab (`session — window N: name`, led by its stoplight dot).
- **Drag tiles to arrange the bar.** It keeps your order and never reshuffles; dropping a corner box onto the bar docks it at that spot. The order is shared state, so it survives reloads and every browser sees it.
- **Where Pinned owns an area** — the full-screen grid on a phone-sized host screen and a host's panel region (the half of a foldable) — the pinned windows are **pages of fixed tiles**, not a grid stretched to however many are pinned. The grid follows the area, with Exposé's adaptive rule: 2×2 on a phone-sized screen, 2×3 in a half that is taller than wide, 3×2 in a wider half, 3×3 in anything bigger. More pins go on further pages: swipe sideways, tap a page dot, or drag along the dots, as in the Last used panel. Fewer pins leave empty cells. A rotation keeps TmuxToGo with the pin you were looking at. The bar and the corner boxes are unchanged.
- Dock the bar to any edge with its buttons. On a touch screen the bar draws no buttons and
  gives its whole length to the tiles: while the docked bar is on screen beside the terminal,
  the tools carry **Pinned bar position** — *Move to top / bottom / left / right* (the current
  edge ticked) and *Reset bar size* (while it is not the default) — in TmuxToGo's tools tray
  (▤ ▾), or in the iPhone app's tools menu; *Hide pinned windows* is the tools' existing
  entry. Only where no tools list can be reached does the bar keep a **⋯** with the same
  choices. The same choice is the *Pinned bar position* setting. Docked left or right the bar takes its width
  from the side's own bar size (200 px until you change it, at most 3/4 of the window): on a
  382 px phone that leaves the terminal 182 px. **Drag its inner edge to resize** — tiles grow with it, so you can read a window without opening it; double-click resets. Top/bottom and left/right sizes are remembered separately.

<table>
<tr>
<td valign="top"><img src="../screenshots/preview-bar-resize.gif" alt="Pinned bar resize replayed: dragging the docked bar's inner edge up makes its tiles bigger, dragging it back shrinks them, and a double-click resets the size" height="260"></td>
<td valign="top">
<img src="img/duo-pinbar-flat-landscape.jpg" alt="The docked pinned bar with its tiles on a Duo opened flat in landscape (the bar docked, not mid-drag)" height="260">
</td>
</tr>
</table>

- **Float or Mount.** The docked bar has the same **float | mount** choice as the sidebar. *Mount* (the default) reserves a strip of the window, so every terminal resizes when the bar shows or hides. *Float* draws the bar translucent over the terminals, which keep their size. Set it from the bar's float | mount button, its ⋯ menu, the tools' *Pinned bar position* or Settings (*Pinned bar placement*). It applies only to the docked bar, so it matters in the open layouts (a desktop browser, an iPad, the open iPhone Duo); corner boxes always float, and the full-screen and panel grids of a phone are unaffected. On the phone's closed layout the app floats the bar for you, so tmux is never resized.
- A pinned window leaves the [recent tabs](#toolbar-and-recent-tabs) while it's here, and returns to its old slot when it is unpinned or the pinned windows are hidden.

## Hover Previews

- Pointing at any window — recents tab, sidebar row, pinned tile, a box in the ⌃⌥L switcher — previews it full-size in the focused view, instantly. Captures, marks and copy buffers preview the same way.

![Hover preview replayed: pointing at a recents tab paints that window full-size in the real terminal, marked as temporary; moving away restores the original view](../screenshots/hover-preview.gif)

- It's temporary: move away or press Escape to go back; click or Enter commits.
- **On a touch screen, the windows list selects on a tap and previews on a hold.** A tap on a window row or session tab switches to it at once (in the full-screen list, and closes the list); a touch-and-hold on it is the hover — the row is outlined, its preview shows (a window in the focused view) with its hint ("preview — tap to switch, tap anywhere else to dismiss"), its pin and × and a grip appear — and from there a tap on it switches, a hold on another item moves there, a tap anywhere else (or Esc) goes back and does nothing else. The "+" entries and the clipboard, marks and captures keep the older idiom: a tap outlines the item and shows its preview and hint, a second tap switches, copies or opens it. Scrolling the list arms nothing. An armed item shows its hover controls at touch size — a window row its pin and ×, a session tab, buffer, mark or capture its × — and its "⋯" for the rest (Rename…); they act with the item staying armed.
- **On a touch screen, drag by the grip (six dots).** A held window row, session tab or recents tab and every pinned tile shows a grip; put a finger on it and drag — exactly what a mouse drag does there: rows reorder, or link into another session dropped on its tab; sessions reorder; recents tabs reorder, or go into a view dropped on it; pinned tiles reorder in the bar, come back from a corner into it, and reorder in the full-screen Pinned grid and the split's Pinned panel too — hold a dragged tile at the grid's left or right edge and TmuxToGo turns, so a pin can move to another page. Hold it near the edge of the list, strip or bar and it scrolls that way. Escape or a second finger cancels. Everywhere else a finger still scrolls the list and pans the strip, and never starts a drag.
- **On a touch screen, an item's hover controls are behind its "⋯"** (a window or session in the windows list, a clipboard buffer, a mark or capture, a pinned tile, a split view's head, and one "⋯" at the end of the recents strip). It opens a menu headed by the item's name with a close button, then one row per action — Pin/Unpin, Rename, Kill window… — destructive ones last in red. It always fits on screen: a popup beside the "⋯" where there is room, a sheet along the bottom on a narrow screen, a grid of buttons when the screen is short (landscape, the keyboard up), and it stays clear of the app's camera cut-out; when even that is too small its rows scroll under the fixed header. A tap outside it or Escape closes it.
- **On a touch screen, scrub the pinned tiles:** put a finger down on a tile and slide it across the others — the focused view previews whichever window is under your finger. Lifting the finger ends the preview and the view goes back to what it showed; to switch, tap the tile — a quick tap anywhere on it (its name strip too) just switches. If a preview is ever left showing, a tap anywhere off the tiles puts it away and does nothing else (it does not reach the terminal, focus it or switch to the previewed window); a tap on another tile switches to that one, and Escape also ends it.
- The previewed view wears a throbbing cyan frame, and every other control for the same window — its tab, its sidebar row, its pinned tile — glows on the same beat. A window another view already shows is not previewed over the focused view: that view throbs instead, and picking the window moves the focus there.
- Previews wait for a fresh capture at the right pane geometry, so you never see a stale or mis-sized screen.

## Split Views (Not tmux Panes)

![Split view replayed: the Ctrl+Alt+V chooser splits left | right, Ctrl+Alt+" splits top / bottom, the chooser adds a full-width view; hovering a recents tab whose window another view shows throbs that view's frame; a divider drags to resize; each view's ✕ closes it](../screenshots/split-view.gif)

**tmux panes subdivide a window, so they travel with it. Split views divide the browser, and each view is independent.** Every view shows any window from any session, and changing one never moves the others. Panes still work as usual: a window with panes shows them all inside whichever view displays it.

- **The frame means "the keys go here".** The cyan frame is drawn on the view (a lone one too) while the keyboard focus is inside it, dashed while the focused sidebar row or tab is previewing it, and not at all while the keys are in the sidebar, a field or a menu (in a split the focused view keeps the frame dimmed then). One rule, `resources/js/focus-ring.js`; checked by `test/focus-ring.test.mjs`, `test/focus-ring-guard.test.mjs` and the required driver `verify-terminal-focus-ring.js`.

| | tmux pane (`Prefix %` / `Prefix "`) | TmuxToGo split view (`Ctrl+Alt+%` / `Ctrl+Alt+"`) |
|---|---|---|
| What it divides | One tmux window | The browser page |
| Switching windows | The panes go with the window | Only the focused view changes |
| What it shows | One shell, inside that window | A whole window, with all of its panes |
| Who sees it | Every client, including your ssh console | This browser |
| Closing it | Kills the program running in it | Closes the view; the window keeps running |
| Under the hood | Part of the window's layout | Its own tmux client, on a grouped session |

The keys mirror tmux's (`%`, `"`, `O`, `;`, `X`), but with Ctrl+Alt they act on views. Your tmux prefix keys still split panes.

- **Split** with `Ctrl+Alt+V`: a chooser in the middle of the screen draws each way to split, the new view lit — Tab, the arrows or a digit pick one, Enter splits, Esc cancels. Directly: left | right (Ctrl+Alt+% or Ctrl+Alt+Enter), top / bottom (Ctrl+Alt+"), or the **⊞ ▾** menu among the toolbar's ⋯ tools. Splits nest. Once split, the chooser and the menu can also add a view at full height on the right or full width along the bottom.
- **The focused view** wears a cyan frame, and every switcher (recents tabs, sidebar, Exposé, Ctrl+Alt+0–9, the keyboard walks) changes the window in it. Ctrl+Alt+O / Ctrl+Alt+; move the focus, and Ctrl+Alt+L counts focusing a view as a visit.
- **One window, one view.** Picking a window another view shows moves the focus to that view, and nothing moves. While you hover it on a recents tab, pinned tile or sidebar row, the view that has it throbs its frame.
- **A header strip** on each view shows the window's name (hover for all of it), stoplight and time-in-state. Point near the top for its controls: **← ↑ ↓ →** move the view (every view keeps its size, and a group running the other way moves together), and **✕** closes it.
- **Pointing at a view** gives it a dashed cyan border, and its window's recents tab and sidebar row glow.
- **Closing a view never kills a window, and closing a window never closes a view.** The view moves on to the most recently used window no other view shows instead, and re-attaches by itself if the window was its session's last.
- **Resize** by dragging a divider; double-click one to share the space either side 50/50. Sizes are remembered per browser; the arrangement is shared like the rest of the UI.
- A new view opens on the most recently used window that isn't on screen. Drag a recents tab onto a view to put its window there.
- A view can show a [capture](copy-capture-find.md#captures-find-and-marks) instead of a live window.

![Three views: left | right, with the right one split top / bottom, the pointer near the top of the bottom-right view showing its move and close controls](../screenshots/split-views.jpg)

## Fast switching

<img src="../screenshots/capture-infra.jpg" alt="Live capture buffers at work: Exposé tiles painted from the shared per-window capture cache" width="65%">

- Switching windows paints the last known screen of the window instantly while the live feed catches up. The same cache paints Exposé tiles, pinned tiles and hover previews.
- An idle TmuxToGo costs next to nothing on the wire: a window that printed nothing is not re-sent, and when only a window's activity clock moved, only the clock is sent.
