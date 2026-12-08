# webtmux

A web-based terminal with tmux-specific features. Access your tmux sessions from any browser with a visual pane layout, touch-friendly controls, and automatic scroll-to-copy-mode. Most importantly, see at a glance which of your windows are working and which are idle. Get notified when a window is ready for more work!

- **[Every feature explains itself](#help-overlay--discover-everything).** Hold `Ctrl+Option` for a second and a help overlay points at every part of the screen — what it does and its keys — opening up into more detail wherever you move the mouse. No manual to read, no shortcuts to memorise.
- Multiple ways ([Exposé](#windows-mosaic), [Pinned windows: bar and corner PiP](#pinned-windows-and-picture-in-picture), [Sidebar](#windows-view-in-sidebar), [Recents Tabs](#toolbar-and-recent-tabs)) to [quickly monitor](#hover-previews) and access your tmux windows.
- [Get notified with visuals](#stoplights-and-work-alerts) when your tmux windows are done working, are prompting for input or are idle waiting for more work.
  - Perfect for working with AI coding agents - know exactly when they are done/need input
  - **setup required for feature to work**
- **Your tmux muscle memory carries straight over.** Shortcuts use the same key as tmux, with `Ctrl+Option` in place of the `Ctrl+B` prefix — `Ctrl+Option+W` ⇄ `Ctrl+B, w`. [Full list](#keyboard-navigation--discoverability).
- [Read, search and mark a window's whole scrollback](#captures-find-and-marks) - a read-only capture beside the live pane, find over tmux's history with pinned highlights, and marks that stay with their lines.
- [Copy several things and paste them one at a time](#copy-buffers) - a list of copy buffers at the bottom of the sidebar, one of which is the clipboard, that only grows when you are actually gathering.
- [A program's "press c to copy" reaches YOUR clipboard](#a-programs-press-c-to-copy-reaches-your-clipboard) - the login URL a CLI offers on the tmux machine lands on the clipboard of the machine you are sitting at, which stock tmux silently drops.
- Take advantage of modern UI - Use Drag and Drop, [Previews on hover](#hover-previews) etc to manage your tmux state.
- [Quickly access your most recent windows](#toolbar-and-recent-tabs). [Monitor any window](#pinned-windows-and-picture-in-picture), keeping it always in your view.

## Quick Start

Two ways in: reach tmux on another machine from your laptop with `webtmux-launch`,
or run webtmux on the machine whose tmux you want.

### tmux on another machine — `webtmux-launch`

Download the launcher for your laptop from the
[latest release](https://github.com/sparant/webtmux/releases/latest)
([Apple Silicon](https://github.com/sparant/webtmux/releases/latest/download/webtmux-launch-darwin-arm64),
[Intel Mac](https://github.com/sparant/webtmux/releases/latest/download/webtmux-launch-darwin-amd64),
[Linux x64](https://github.com/sparant/webtmux/releases/latest/download/webtmux-launch-linux-amd64),
[Windows x64](https://github.com/sparant/webtmux/releases/latest/download/webtmux-launch-windows-amd64.exe),
[Windows on Arm](https://github.com/sparant/webtmux/releases/latest/download/webtmux-launch-windows-arm64.exe)),
then point it at any box you can already SSH to:

```bash
curl -fsSL -o webtmux-launch \
  https://github.com/sparant/webtmux/releases/latest/download/webtmux-launch-darwin-arm64
chmod +x webtmux-launch
./webtmux-launch linuxbox        # or you@203.0.113.10, ssh://you@host:38242, an ~/.ssh/config alias
```

It installs webtmux on the target if needed, starts it, tunnels it back to your
laptop, opens your browser, and reconnects when the link drops. **The target
needs nothing but `ssh` and `tmux`** — if `ssh <target>` works,
`webtmux-launch <target>` works. Missing one? See
[Installing ssh and tmux](#installing-ssh-and-tmux). More:
[naming the target](#naming-the-target), [flags](#webtmux-launch-flags),
[how it works](#how-webtmux-launch-works).

### tmux on this machine

**With the launcher.** Run it with no target (or `localhost`, or one of this
machine's own addresses): `./webtmux-launch`. It installs and starts webtmux
here, opens your browser, and keeps it running until you quit. On Windows,
`webtmux-launch wsl` does the same for tmux in WSL.

**With `webtmux` directly.** You don't need the launcher at all: put webtmux on
the machine whose tmux you want and run it there. The trade-off: connecting to
it is up to you — no tunnel, reconnects or SSH-based sign-in — so reaching it from
another machine means your own access (for example
`ssh -L 8080:localhost:8080 <host>`, then <http://localhost:8080> on your laptop).

```bash
curl -fsSL -o webtmux \
  https://github.com/sparant/webtmux/releases/latest/download/webtmux-linux-amd64
chmod +x webtmux
./webtmux -a 127.0.0.1 -w tmux new-session -A -s main
```

`-a 127.0.0.1` keeps webtmux reachable only from this machine (`127.0.0.1` means
"this machine" on every computer — it is not your network IP). It is also the
default. webtmux refuses to serve plain HTTP on any other address, because the
login and every keystroke would cross the network unencrypted; see
[Reaching webtmux from other machines](#reaching-webtmux-from-other-machines).

Then open <http://localhost:8080> on that machine (or through your tunnel). Other platforms, checksum verification and a
full install walkthrough are under [Manual Installation](#manual-installation).

## Unique Features

### Help Overlay — Discover Everything

Hold `Ctrl+Option` (`Ctrl+Alt` off a Mac) for a second, with no other key, and webtmux dims the terminal and points at every part of its UI with an arrow, a short note and the keys that drive it.

![The help overlay in action: the terminal dimmed, the recents strip outlined, and arrows from notes to each part of a tab — the options menu, stoplight, time in state, the tab itself and its hover ×, each with its keys](screenshots/help-overlay.jpg)

- **Nothing is hidden.** Every control is either explained up front or belongs to an outlined section. Move the mouse toward a section (the recents strip, the toolbar's tools, the sidebar, the pinned bar, Exposé's header) and it opens into a note per control, while everything else steps back out of the way. A dense group, like the toolbar buttons or the sidebar's rows, becomes a numbered legend instead of a tangle of arrows.
- **Point at anything for the full story.** The control under the mouse is outlined boldly, and its note grows that control's own tooltip text.
- **It never gets in the way.** Keys and clicks keep working while it is up, and the notes follow what is on screen: press `Ctrl+Option+F` with it showing and it switches to explaining Exposé. Let go of the keys and it is gone.
- **It introduces itself.** Every new browser tab shows it once on connecting, until you tap `Ctrl+Option`, press Enter or Esc, or click *Got it*. `Ctrl+Option+?` brings it back the same way without holding. On a phone-width screen (under 660px) it does not show unasked; on a touch-only device it says *Tap anywhere to dismiss*, a tap anywhere does, and an Enter or Esc that closes it still reaches the terminal.

### Windows View in Sidebar

A UI replacement for tmux Prefix+W: create, delete, reorder and move windows and sessions, and link windows into other sessions, without remembering tmux commands.

![Sidebar browse replayed: Ctrl+Alt+W opens the panel, hovering rows previews windows live in the real terminal, Esc puts everything back, click commits](screenshots/sidebar.gif)

- Toggle with Ctrl+Alt+W from anywhere. Hover to bring it up, or pin it open.
- **One row of toggles** at the top, each naming both choices and lighting the current one: **session | all**, **float | mount** (over the terminal, or beside it with the terminal narrowed), and **pin | auto** (stays open, or closes when you go back to the terminal).
- **Two views.** **session** shows session tabs, with the current session's windows below; **all** shows every session with its windows, like tmux's `prefix + w` tree, for when you've forgotten which session a window is in. Arrow keys cross sessions, ←/→ fold one away, and the choice is remembered.

<img src="screenshots/sidebar-tree.jpg" alt="The sidebar's all-windows view: every session with its windows beneath it, each row carrying its stoplight and how long it has been that way, and each session's own &quot;+&quot; new-window buttons" width="21%">

- Arrow keys or hovering preview a window live in the real terminal; Enter or click commits, Esc puts everything back.
- The frame (solid cyan) always marks whatever holds the keyboard: the terminal, or the sidebar while you arrow through it (a text field keeps its caret instead). Clicking a row, a recents tab or a service moves the keys, and the frame, to what it shows; Enter after arrowing does the same.
- Type-ahead search; drag to reorder; drag a window onto a session tab to link it there.
- Hover × kills a window, or unlinks it if it lives in other sessions too. A slow kill shows a "killing…" progress bar.
- Double-click renames windows and sessions inline. Pasting a path keeps just the file name (`docs/plan-portable-deps.md` → `plan-portable-deps`).
- "+" creates a session or window. A session can offer **several kinds of new window**, one captioned "+" per kind — e.g. `+ shell`, `+ secure` and `+ claude` for a host prompt, a container shell and a new agent. With no menu configured there is a single "+".

  - The command is typed into a normal shell, so Ctrl-C leaves you at the prompt, up-arrow reruns it, and the window outlives it.
  - Double-click a "+" to edit its command, hover for the full command, × removes it, `+…` adds one.
  - The menu lives on the tmux session (`@wt_newcmds`, JSON): shared by every browser, survives reloads and restarts, and scriptable.
  - A session made with "+" inherits its parent's menu and its name with an index (`editors` → `editors (1)`).

<img src="screenshots/sidebar-newcmds.jpg" alt="A session with three kinds of new window — + shell, + secure and + claude — the hovered one showing its × and the +… row for adding another" width="21%">

- Session and window order persists.
- **side | bottom**, at the foot of the sidebar, swaps it for a bar along the bottom of the page: window tabs plus touch-sized tmux keys (^B, split, new window), on a row of its own rather than over the terminal. Its **Side** button comes back. The choice is kept per browser.
- **Below the windows** the sidebar lists every capture and every mark, grouped by window and whatever session you are looking at; in the all-windows view each window's go beneath its row instead. The [clipboard](#copy-buffers) is always the last section. See [Captures, find and marks](#captures-find-and-marks).

### Toolbar and Recent Tabs

Manage your fleet of windows and keep your attention on the windows that matter. The most recent ones you accessed are immediately available in recent tabs - for preview or bringing into focus.

![The toolbar: five most-recently-used window tabs with stoplight dots, and the flashing attention arrow counting unseen windows](screenshots/toolbar-recents.jpg)

A tab flashes amber when its window has stopped working, and an arrow flashes when a window that is not currently visible needs attention. Viewing the window stops its flash.

![The strip in motion: a tab flashes amber when its window prompts, the attention arrow flashes for a red window with no tab, and viewing the window stops its flash](screenshots/toolbar-alerts.gif)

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
- Folded, the toolbar is just the status gear, the recents tabs, ⋯, and at the right edge, from the edge in: ☰ the **sidebar** and the **NORMAL/COPY** pill — the focused pane's mode, flipped with a click (`Ctrl+Option+[`), with a count once the [clipboard](#copy-buffers) holds more than one buffer.
- **⋯ More tools**, just left of NORMAL/COPY, folds the rest away, and the page always starts with them folded, so on a laptop the recents strip has the room. One click shows them and another folds them — the button stays where it is, so it toggles under a still pointer. The tools open to its left:
  - ⌨ the **keyboard shortcuts** list (`Ctrl+Option+K`) and **Recent ▾**, the strip's options, at the left end;
  - the **find** field (`Ctrl+Option+S`, which also puts the tools out), there whenever the focused pane is in copy mode or a capture is focused — see [Captures, find and marks](#captures-find-and-marks);
  - ⊞ split (or `Ctrl+Option+V` for the [split chooser](#split-views-not-tmux-panes)), Exposé, the ≣ **Capture and View**, ⤓ **Save Buffer**, ⇄ **Transfer Files**, ⛁ scrollback size, ◳ pin the focused window, 👁 **show / hide pinned windows** (`Ctrl+Option+H`, while any are pinned);
  - the 🖱 **mouse** menu: `click+drag:` (who gets a mouse press, the program or a text selection), `copymode on scroll:` (who gets the wheel), and the terminal's [theme, text size and font](#theme-text-size-and-font).
- A hidden build-id chip (Ctrl+Alt+B, copies the build id when revealed).

### Windows Mosaic

A Mac-style Exposé of every window, 9 (or 4) at a time. Filter by name, scroll for more, and sort by recency to find what you were working on. A **Show** filter narrows it to one status — working / needs you / idle — a triage board when a dozen agents are running.

![Exposé replayed: Ctrl+Alt+F opens the mosaic at 3×3, the header's Grid toggle switches to 2×2 and back, typing filters by name, Enter switches the focused view](screenshots/expose.gif)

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

### Pinned Windows and Picture-in-Picture

Keep an eye on specific windows while you work in others, and jump to them quickly.

![Pinned windows replayed: Ctrl+Alt+I docks a window in the edge bar; Ctrl+Alt+Shift+I floats another as a corner PiP box and a third in a second corner; Ctrl+Alt+H hides and restores the lot](screenshots/preview-pip.gif)

- Hover a window in the sidebar for a **pin** left of its ×: it pins that window to the docked bar, or unpins it. A pinned window keeps its pin lit.
- Ctrl+Alt+I pins/unpins the focused window in the **docked bar**; Ctrl+Alt+Shift+I puts it in a free **corner PiP box** (or back to the bar). Ctrl+Alt+H hides/shows all pinned windows, keeping every window where it was.
- You choose the surface per window:
  - The **docked bar** sits along a screen edge, reserving space rather than covering the terminal, and holds any number.
  - **Corner PiP boxes** float, one window per corner, up to four — over a bar still holding others.
- Hovering a tile (bar or corner) offers the free corners, a way back to the bar, and close. Its label names the window like a recents tab (`session — window N: name`, led by its stoplight dot).
- **Drag tiles to arrange the bar.** It keeps your order and never reshuffles; dropping a corner box onto the bar docks it at that spot. The order is shared state, so it survives reloads and every browser sees it.
- **Where Pinned owns an area** — the full-screen grid on a phone-sized host screen and a host's panel region (the half of a foldable) — the pinned windows are **pages of fixed tiles**, not a grid stretched to however many are pinned. The grid follows the area, with Exposé's adaptive rule: 2×2 on a phone-sized screen, 2×3 in a half that is taller than wide, 3×2 in a wider half, 3×3 in anything bigger. More pins go on further pages: swipe sideways, tap a page dot, or drag along the dots, as in the Last used panel. Fewer pins leave empty cells. A rotation keeps the page with the pin you were looking at. The bar and the corner boxes are unchanged.
- Dock the bar to any edge with its buttons. On a touch screen the bar draws no buttons and
  gives its whole length to the tiles: while the docked bar is on screen beside the terminal,
  the tools carry **Pinned bar position** — *Move to top / bottom / left / right* (the current
  edge ticked) and *Reset bar size* (while it is not the default) — in the page's tools tray
  (▤ ▾), or in the iPhone app's tools menu; *Hide pinned windows* is the tools' existing
  entry. Only where no tools list can be reached does the bar keep a **⋯** with the same
  choices. The same choice is the *Pinned bar position* setting. Docked left or right the bar takes its width
  from the side's own bar size (200 px until you change it, at most 3/4 of the window): on a
  382 px phone that leaves the terminal 182 px. **Drag its inner edge to resize** — tiles grow with it, so you can read a window without opening it; double-click resets. Top/bottom and left/right sizes are remembered separately.

![Pinned bar resize replayed: dragging the docked bar's inner edge up makes its tiles bigger, dragging it back shrinks them, and a double-click resets the size](screenshots/preview-bar-resize.gif)

- A pinned window leaves the [recent tabs](#toolbar-and-recent-tabs) while it's here, and returns to its old slot when it is unpinned or the pinned windows are hidden.

### Hover Previews

- Pointing at any window — recents tab, sidebar row, pinned tile, a box in the ⌃⌥L switcher — previews it full-size in the focused view, instantly. Captures, marks and copy buffers preview the same way.

![Hover preview replayed: pointing at a recents tab paints that window full-size in the real terminal, marked as temporary; moving away restores the original view](screenshots/hover-preview.gif)

- It's temporary: move away or press Escape to go back; click or Enter commits.
- **On a touch screen, the windows list selects on a tap and previews on a hold.** A tap on a window row or session tab switches to it at once (in the full-screen list, and closes the list); a touch-and-hold on it is the hover — the row is outlined, its preview shows (a window in the focused view) with its hint ("preview — tap to switch, tap anywhere else to dismiss"), its pin and × and a grip appear — and from there a tap on it switches, a hold on another item moves there, a tap anywhere else (or Esc) goes back and does nothing else. The "+" entries and the clipboard, marks and captures keep the older idiom: a tap outlines the item and shows its preview and hint, a second tap switches, copies or opens it. Scrolling the list arms nothing. An armed item shows its hover controls at touch size — a window row its pin and ×, a session tab, buffer, mark or capture its × — and its "⋯" for the rest (Rename…); they act with the item staying armed.
- **On a touch screen, drag by the grip (six dots).** A held window row, session tab or recents tab and every pinned tile shows a grip; put a finger on it and drag — exactly what a mouse drag does there: rows reorder, or link into another session dropped on its tab; sessions reorder; recents tabs reorder, or go into a view dropped on it; pinned tiles reorder in the bar, come back from a corner into it, and reorder in the full-screen Pinned grid and the split's Pinned panel too — hold a dragged tile at the grid's left or right edge and the page turns, so a pin can move to another page. Hold it near the edge of the list, strip or bar and it scrolls that way. Escape or a second finger cancels. Everywhere else a finger still scrolls the list and pans the strip, and never starts a drag.
- **On a touch screen, an item's hover controls are behind its "⋯"** (a window or session in the windows list, a clipboard buffer, a mark or capture, a pinned tile, a split view's head, and one "⋯" at the end of the recents strip). It opens a menu headed by the item's name with a close button, then one row per action — Pin/Unpin, Rename, Kill window… — destructive ones last in red. It always fits on screen: a popup beside the "⋯" where there is room, a sheet along the bottom on a narrow screen, a grid of buttons when the screen is short (landscape, the keyboard up), and it stays clear of the app's camera cut-out; when even that is too small its rows scroll under the fixed header. A tap outside it or Escape closes it.
- **On a touch screen, scrub the pinned tiles:** put a finger down on a tile and slide it across the others — the focused view previews whichever window is under your finger. Lifting the finger ends the preview and the view goes back to what it showed; to switch, tap the tile — a quick tap anywhere on it (its name strip too) just switches. If a preview is ever left showing, a tap anywhere off the tiles puts it away and does nothing else (it does not reach the terminal, focus it or switch to the previewed window); a tap on another tile switches to that one, and Escape also ends it.
- The previewed view wears a throbbing cyan frame, and every other control for the same window — its tab, its sidebar row, its pinned tile — glows on the same beat. A window another view already shows is not previewed over the focused view: that view throbs instead, and picking the window moves the focus there.
- Previews wait for a fresh capture at the right pane geometry, so you never see a stale or mis-sized screen.

### Stoplights and Work Alerts

![Stoplights replayed: windows report green, one drops to amber and its tab flashes, another drops to red with no tab so the attention arrow flashes — until the window is actually viewed](screenshots/stoplights.gif)

- Webtmux renders a stoplight dot everywhere the window appears (recents tabs, sidebar rows, pinned tiles, Exposé tiles): green = working, green ring = working in the background but free to take input, amber = prompting you, red = waiting for work, unfilled = not reporting.
- Windows self-report status via the tmux option `@wt_working`.
- **How long it's been that way.** Each dot carries a time — `42m` by a red dot means 42 minutes waiting — so you can see which idle agent has waited longest.
  - By default it's the time since the window last printed. A hook that also sets `@wt_working_since` (Unix seconds of the last change) makes it the time in the current state.
  - With both available, click the badge to switch; hover to see which is shown.

![The recents strip with a duration beside each stoplight: htop amber for 3m, build green for 7m, editor green for 1h35m, server in background-green for 18m, tests red for 42m](screenshots/stoplight-duration.jpg)

- When a window drops out of green while you're looking elsewhere, everything showing it flashes in the new color until you actually view it.
  - Alerts cover every window on the server, not just visible tabs.
- A bash prompt-hook installer ships in the repo so ordinary shells paint their own light automatically (see below), or you can hook into your agent framework (like Claude).

### Split Views (Not tmux Panes)

![Split view replayed: the Ctrl+Alt+V chooser splits left | right, Ctrl+Alt+" splits top / bottom, the chooser adds a full-width view; hovering a recents tab whose window another view shows throbs that view's frame; a divider drags to resize; each view's ✕ closes it](screenshots/split-view.gif)

**tmux panes subdivide a window, so they travel with it. Split views divide the browser, and each view is independent.** Every view shows any window from any session, and changing one never moves the others. Panes still work as usual: a window with panes shows them all inside whichever view displays it.

- **The frame means "the keys go here".** The cyan frame is drawn on the view (a lone one too) while the keyboard focus is inside it, dashed while the focused sidebar row or tab is previewing it, and not at all while the keys are in the sidebar, a field or a menu (in a split the focused view keeps the frame dimmed then). One rule, `resources/js/focus-ring.js`; checked by `test/focus-ring.test.mjs`, `test/focus-ring-guard.test.mjs` and the required driver `verify-terminal-focus-ring.js`.

| | tmux pane (`Prefix %` / `Prefix "`) | webtmux split view (`Ctrl+Alt+%` / `Ctrl+Alt+"`) |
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
- A view can show a [capture](#captures-find-and-marks) instead of a live window.

![Three views: left | right, with the right one split top / bottom, the pointer near the top of the bottom-right view showing its move and close controls](screenshots/split-views.jpg)

### Capture & preview infrastructure

<img src="screenshots/capture-infra.jpg" alt="Live capture buffers at work: Exposé tiles painted from the shared per-window capture cache" width="65%">

- The server keeps one deduplicated capture buffer per tmux window, shared across all connections, with freshness coalescing so overlapping UI polls never storm tmux.
- Clients mirror it in a capture cache powering Exposé tiles, pinned tiles, hover previews, and optimistic paint — switching windows paints the cached screen instantly while the live feed catches up. Captures of closed windows are pruned.
- An idle page costs next to nothing on the wire: a window that printed nothing is served from the cache and not re-sent, and when only windows' activity clocks moved, only those clocks are sent, not the whole layout.

### State persistence

![Persistence replayed: with a split open, a full browser reload re-assembles every view, the recents strip, and prefs from state stored in the tmux server](screenshots/state-persistence.gif)

- Shared UI state lives in the tmux server itself (global options `@wt_state_<key>`, one per view profile, see *View profiles*), surviving reloads, reconnects, and webtmux restarts, and shared by every browser: sidebar prefs, renderer choice, Exposé/pinned/toolbar prefs, split view arrangement and windows, the recents strip, access recency, and the first view's window; the session order and the chosen save directory are shared by all profiles (`@wt_common_state`).
- Per-tab state (focused view, split sizes) stays in the browser tab so two browsers don't fight over focus. A reload returns every view to the exact session+window it was on.

### View profiles

A **view profile** is the UI state of one kind of device under one name, so a phone and a desktop
stop fighting over one set of pins and one recents bar.

- **What a profile holds:** the same things the shared state held: sidebar, renderer, Exposé,
  pinned/preview and toolbar prefs, the split layout, the recents bar and the access recency,
  and the look: text size, theme, glyph weight, letter spacing, font and the side | bottom
  bar choice. Not in it: per-tab state, scrollback marks, copy buffers, tmux settings and
  alert acknowledgement.
- **The look follows the profile:** a look change on one device applies on every other page of
  the same profile within a moment, without a reload (a text size change resizes their tmux
  windows too). The first time a browser loads after the upgrade, the look it kept in its own
  storage is copied into the profile unless the profile already has one. Two screens of one
  platform that need different sizes (a laptop and a big monitor) use two names, for example
  `?viewProfile=big`.
- **Two platforms:** a page inside the native host (the iPhone app) is `iphone`; every plain browser,
  a phone's Safari included, is `desktop`. The key is `<platform>-<name>`, so `iphone-default` and
  `desktop-default` out of the box. Devices on the same key stay in sync as before; devices on
  different keys do not.
- **Names:** add `?viewProfile=work` to the URL to use `desktop-work` for that page only (the
  parameter is not remembered). A name is lower-case letters, digits and hyphens, up to 24, and
  starts with a letter or digit.
- **In tmux:** each profile is the global option `@wt_state_<key>` (for example
  `tmux show-options -gqv @wt_state_iphone-default`). The first time a key is used its option is
  unset, so the page starts from a copy of another profile's state (or, failing that, the old
  `@wt_state`) and writes it to its own option once. `@wt_state` itself is no longer written.
- **Pick or create one:** the toolbar's mouse-and-text menu has a *view profile* block: the key in use,
  a list of the names this kind of device has used (`default` first) and a field with an *Add*
  button for a new name (free text is cleaned to a valid name; one that leaves nothing shows
  "letters, digits and - only"). Picking remembers the name in this browser and reloads the
  page onto it; other pages of the same browser follow by themselves. A new profile starts as
  a copy of the one you picked it from. A page opened with `?viewProfile=` keeps that name and
  the picker is switched off there. There is no rename or copy.
- **Delete a profile:** `tmux set-option -gu @wt_state_<key>`. The next page on that key starts again from
  a copy.
- **Shared by every profile:** a small common blob, the global option `@wt_common_state`, holds
  what describes the machine and the work rather than the device: the save directory, the order
  of sessions in the sidebar, and `profiles.keys`, the list of profile keys that have connected
  (key and the time last seen, refreshed once a day). The first page to load copies the session
  order and the save directory out of its profile blob, once (`migrated: 1`); the profile's old
  copies stay but are no longer read. A profile removed with `tmux set-option -gu` stays in
  `profiles.keys` until its entry is removed by hand.
- **Older builds:** a webtmux of an older build on the same tmux server keeps using `@wt_state`. Nothing is
  corrupted; that page just does not see profile changes.

#### Saving at the same time

Each of these blobs has a sequence number, its `rev`, and the server owns it. A page's write
names the rev it was built on; it is stored only if that is still the stored rev, as the next
one, and the server answers. A refused page merges its own changes onto the stored blob and
sends again until they are in, by three rules (`resources/js/section-merge.js`):

1. Keys merge one by one, nested ones too. A removal by either side wins over a change of the
   same thing.
2. Lists of items (recents, last used, pins, session order, folded sessions) merge item by
   item: both sides' additions and removals hold; the order is the side's that reordered.
3. Anything else both sides changed (a setting, a view's split arrangement) takes the later
   write, whole.

The compare and the set are one `if-shell -F` in tmux (`pkg/tmux/stateswap.go`), so this
holds with several webtmux processes on one tmux server.

- **An older page** (no rev named in its writes) is stored only when its own rev is past the
  stored one, otherwise dropped; it then adopts the stored blob and merges as it used to.
- **An older server** (no `stateSeq` in its layout) gets the writes it always got.
- **An older webtmux process beside a newer one** on the same tmux server still writes
  without the compare-and-swap, so it can replace a write made in the same instant.
- A blob over about 16 KB does not fit tmux's command limit and is refused (as before); the
  page keeps the change and tries again later.

**Long values (item 310).** One tmux command holds at most 16 KiB, so a longer user option is built
in pieces in a scratch option (`set-option -a`) and copied to its name in one step
(`set-option -F`), and a longer paste buffer goes in on stdin (`load-buffer -`)
(`pkg/tmux/largevalue.go`). This covers the state blobs and their compare-and-swap,
`@wt_services` (still one line), the marks, the application rules, a session's new-window menu and
shared clips. Every tmux invocation runs with `-u`, so a POSIX locale prints stored text as it is,
and tmux 3.4's added `\` before `$` is removed from JSON values (`pkg/tmuxtext`).

### Copy Buffers

Copy several things, then paste them one at a time — instead of each copy silently destroying the last.

![Copy buffers replayed: two selections copied without a paste in between become two buffers, the sidebar floats itself in on each copy, then picking a row decides which one Ctrl+V types into the pane](screenshots/copy-buffers.gif)

**The focused buffer is the clipboard.** Focusing a row writes it to the system clipboard, so Cmd/Ctrl+V keeps working everywhere, including other apps.

**The list only grows when you're gathering.** Copy again *before* pasting and the text gets its own buffer, on top; copy *after* pasting and it replaces the one you used — so ordinary copy-paste never grows the list. The focused row shows which will happen next.

**A copy shows where it landed.** The buffers are the sidebar's **Clipboard**, always its last section. With the sidebar shut, copying floats it in for a couple of seconds with the row lit, without resizing the terminal or taking the keyboard; any keystroke, click or scroll dismisses it. Point at it to hold it open, or click in to keep it. A sidebar you opened yourself is never auto-closed. Setting a mark or reading a pane's scrollback does the same for the marks and captures, which the sidebar lists by window: below the windows, or in the all-windows tree beneath each window's row.

- Ctrl+Alt+Shift+= (tmux's `Prefix+=`) opens the sidebar with the keyboard in the clipboard, and closes it from there; ↑/↓ walk the rows. Ctrl+Alt+G does the same for the marks.
- The toolbar's NORMAL/COPY pill flips the focused pane's copy mode (as Ctrl+Alt+[ does), and shows a count once you hold more than one buffer.
- Rows show enough text to identify them, with line and character counts for longer ones. Point at a row and the whole buffer is drawn over the focused pane, framed as a preview.
- "+" adds an empty buffer, hover × removes one, and **Clear** keeps the focused buffer, so it never changes what Cmd/Ctrl+V pastes.
- Every copy feeds it: Cmd/Ctrl+C over a selection, tmux's own copy (copy-mode drag or `y`), and [programs that offer to copy](#a-programs-press-c-to-copy-reaches-your-clipboard). Text copied in another app is adopted on paste.
- An amber dot means the browser refused the clipboard write (browsers may, for copies you didn't click to start). Nothing is lost; clicking the row hands it over.
- **Shared through tmux.** The buffers are tmux's own paste buffers, so every browser on the tmux server sees the same list, newest first — and so does tmux (`prefix ]`, `choose-buffer`, `paste-buffer`). A copy in one browser shows up in the others; tmux's yanks show up as one row each. Which row is focused, whether you've pasted it and whether your machine's clipboard took it stay per browser, so another browser's copy never changes what Cmd/Ctrl+V pastes for you. × and **Clear** delete the tmux buffers, for everyone. tmux keeps its newest 50 (its `buffer-limit`), so old clips age out.
- A clip over 100 KB, a read-only server (no `-w`) or an older webtmux server keeps buffers in the browser tab only. Either way they survive a reload.

### A program's "press c to copy" reaches *your* clipboard

A program on the tmux machine — a CLI printing a login URL or a token — can offer to copy via an OSC 52 escape. webtmux puts it on the clipboard of the machine running your **browser**, the one you can paste from.

**tmux silently drops these by default.** Its `set-clipboard external` default forwards tmux's own copies but ignores programs', so the program says "copied!" and nothing happens. webtmux sets `set-clipboard on` when it attaches, remembering the old value.

- It's a **default, not a policy**: switch it in the toolbar's link menu (the spinner) and webtmux stops applying it, so reloads and new views won't undo your choice. Switching it off restores tmux's previous value, and the row says whether that's `external` (tmux's own yanks still pass) or `off` (nothing passes).
- Large copies (a URL runs to hundreds of bytes, a scrollback to megabytes) that arrive split across frames are rejoined, not lost.
- These copies land in the [copy buffers](#copy-buffers) too, so the next copy doesn't destroy the URL.
- It's one-way: OSC 52 *queries* ("what's on the clipboard?") are never answered. With this on, any pane can *replace* your clipboard — but never quietly: each copy floats the sidebar in at its clipboard, with the previous contents still a row below.

### Copy, scroll & clipboard

![Copy mode replayed: scrolling up enters copy mode, drag selects in the scrollback, Ctrl+C copies and stays in copy mode, then ordinary typing drops straight back to the prompt](screenshots/copy-scroll.gif)

- Smart copy-mode typing: in a scrolled-up pane, copy-mode motions work but ordinary typing returns to the prompt — no swallowed keystrokes.
- Cmd/Ctrl+C copies and stays in copy mode (each copy is kept, see [copy buffers](#copy-buffers)); Cmd/Ctrl+V leaves copy mode first so the paste lands at the prompt. Dragging to the pane edge auto-scrolls; the highlight clears after copying.
- Clipboard copy works over plain-HTTP LAN access, and large pastes don't drop the connection.
- Scroll modes include an "auto+" default and adaptive wheel modes; Ctrl+Alt+[ toggles copy mode, Ctrl+Alt+Shift+= goes to the [copy buffers](#copy-buffers) in the sidebar.
- **Click-and-drag selects text even over programs holding the mouse** (Claude Code, vim, htop). The 🖱 mouse-capture menu (one of the toolbar's ⋯ tools) sets who gets a press (`click+drag:`), in the same four steps as the wheel: `app` (the program) / `buf` (the buffer) / `auto` (the program, if it asked for the mouse) / `auto+` (default: clicks to the program, drags select). Shift-drag (⌥-drag on a Mac) always forces a selection.
- Starting a selection enters copy mode for you; in `auto+`, clicking away leaves it again.
- **Shift-click moves the far end of the selection you have**, so an overshoot is one click to fix. Shift-drag keeps moving that end, and works over mouse-grabbing programs too. With nothing selected, shift-drag forces a new selection.

### Captures, find and marks

tmux keeps a window's history; the browser only ever has its screen. These read the whole history and work with it, without putting the live pane into copy mode.

![A capture: a read-only view of a pane's whole history in the pane's place, the find bar matching in it with pinned highlights, and the sidebar listing the window's capture and marks beneath its row](screenshots/scrollback-reader.jpg)

- **Capture and View** (`Ctrl+Option+R`, or ≣ among the toolbar's ⋯ tools): a read-only capture of the focused pane's whole history, shown in the pane's place at the same size. Split (`Ctrl+Option+Enter`) to read there while you keep typing in the live pane.
  - It is a snapshot: new output shows as a count in its header. Click the count to read again at the end, or ↻ to read again where you are; **↶ undo** puts back the copy a re-read replaced.
  - ↑ ↓ PgUp PgDn Home End move. `Ctrl+Option+D`, or the view's ✕, closes it; the capture is kept in the sidebar, beneath its window, to show again or delete.
  - A capture is what a view shows, as a window is: it has a recents tab, a stop in the ⌃⌥L switcher and a tile in Exposé.
- **Find** (`Ctrl+Option+S`): searches the focused pane's whole buffer, not just the screen. ⏎ / ↑ for older matches, ⇧⏎ / ↓ for newer; the pane scrolls there and tmux highlights the match. **Aa** matches case, **.\*** takes a regex, **▾** lists every match, and **✎** pins a find in its own colour — up to six at once, in every view, in normal mode too. The field is one of the toolbar's ⋯ tools (⌃⌥S puts them out); with them out, it is always there in a capture.
- **Marks** (`Ctrl+Option+M`): mark the line the cursor is on, or in a capture the line you click (`m`; `[` / `]` step between them). A mark stays with its window until its line leaves the buffer, and a mark set on a live pane belongs to the capture taken then, so it is found however the pane has changed since.
  - The sidebar lists every mark by window (`Ctrl+Option+G` puts the keyboard there): ↑ ↓ preview one in the focused view, ⏎ keeps it, ⌫ forgets it.
  - Setting a mark, or reading a pane, floats the sidebar in for a moment with the new row lit, without taking the keyboard.

### Theme, text size and font

- `Ctrl+Option+=` and `Ctrl+Option+−` make the text bigger and smaller in every view (the 🖱 menu, among the ⋯ tools, has the same, and a reset). Bigger text means fewer columns, so tmux resizes its windows to match. The size belongs to this browser: a laptop and a big monitor on one tmux server keep their own.
- **Appearance** (🖱 menu, Settings): **Follow OS** (the default, live through `prefers-color-scheme`), **Always dark** or **Always light**. Themes come in two groups, each with its own default that you can change: **Dark theme** — **Soft** (the default: warm off-white on dark grey, muted colours), **WebTmux** (the former Classic: light grey on black, the standard colours), **Classic** (a green-screen terminal: phosphor green #33ff66 on black, ANSI colours pulled toward green) and **PowerShell** (light text #eeedf0 on navy #012456, like the classic Windows console; the console's colours that would vanish on navy are lifted to stay readable) — and **Light theme** — **Light** (dark text on neutral off-white, like the Claude app’s light mode), **Cream** (the default: barely tinted), **Linen** (sand panels, brown-black text, still reads as white) and **Parchment** (sepia). The theme in use is the chosen group's theme. A theme saved by an earlier version carries over: a saved Classic becomes the dark theme WebTmux, any other dark theme becomes the dark theme, a light theme becomes the light theme, and the appearance stays Follow OS. Programs that use the terminal's 16 colours follow the theme. Programs that paint their own fixed 24-bit colours do not; on the light themes such text is darkened until it is readable, but a fixed background a program paints stays as it is.
- The page around the terminals follows the theme too: the toolbar, sidebar, menus, popups and overview are warm charcoal with an amber highlight on **Soft**, light grey with dark text on **Light**, cream to tan with brown text on **Cream**, **Linen** and **Parchment**, the original navy on **WebTmux**, black and green to match on **Classic**, and navy a step lighter than the terminal with a gold highlight on **PowerShell**. Red, green and amber status colours keep their meaning in every theme.
- A native host can send its own light or dark in the host profile (`appearance: 'dark' | 'light'`, resolved by the host and re-sent live); while it is set it picks the group, over the page's own Appearance. Without it (`null`, the field omitted) the page decides. Echoed in `hello.profile` and the `profile` message like the other fields.
- **Text weight** (Regular or Light) and **letter spacing** (0–2 px in half steps) are in the same menu. More spacing means wider cells and fewer columns.
- The default font is **Monaspace Argon**, built into webtmux, so every device, an iPhone included, draws the same letters. It has Latin characters only. Box drawing, blocks, symbols and spinners come per character from the fallback fonts behind it (DejaVu Sans Mono, Menlo and others), as before. Licence: `resources/fonts/MONASPACE-LICENSE.txt` (SIL Open Font License).
- Theme, weight, spacing, size and font all belong to this browser.
- On a touch screen a **pinch** changes the text size too, in 2 px steps, and only for a big movement: the fingers have to move 25% and at least 60 px further apart (or closer) for each step.
- **A window bigger than the phone.** tmux sizes a window to the client that typed or resized last, so a session a bigger computer is typing in shows on the phone as a crop. A chip in the terminal's corner says so (`41×42 of 180×49`), faint markers line the sides that have more, and **two fingers drag the crop around**. Typing on the phone makes the window the phone's size again (and puts the view back on the cursor). Tap the chip for **Fit to phone** (the window takes the phone's size until the other computer types or resizes) or **Show all** (this view's text shrinks until the whole window fits; tap again for the normal size). Panning works on a read-only server; Fit to phone needs `-w`.
- The 🖱 menu's **font** list offers the default, the system's terminal font, and every monospaced face installed on this machine from a list of about twenty (Nerd Fonts included), or any face you name. Each is checked in the browser first, and its row says which of the glyphs terminals use (box drawing, blocks, braille spinners, powerline) it draws at one cell wide.

### Save pane buffer to a file

![Save replayed: the ⤓ dropdown explains where a save lands up front, and Save confirms the exact path the file was written to](screenshots/save-file.gif)

- ⤓ (one of the toolbar's ⋯ tools) saves the focused pane's buffer — the **entire scrollback** (the default) or just the visible screen: download to the browser, or write a file on the machine webtmux runs on — container-aware, with the save location explained up front and configurable via `WEBTMUX_SAVE_DIR` / `WEBTMUX_PATH_MAP` / `WEBTMUX_HOME` / `WEBTMUX_IN_CONTAINER` (details in the save section below).

### Upload and download files

The file you want is usually on the tmux machine — a build artifact, a log, a tarball. The same ⤓ menu moves files and folders both ways between it and your browser's machine, with no second terminal or `scp`.

<img src="screenshots/file-transfer.jpg" alt="The ⤓ button (ringed) and its menu: save the pane's buffer, then Transfer files — Upload from this browser to the machine tmux runs on (choose files or a whole folder), and Download a file or folder from that machine to this browser" width="39%">

- **↑ Upload:** pick files, or a whole folder, and the folder on the tmux machine to put them in. A folder arrives as a folder.
- **↓ Download:** type a file or folder path on the tmux machine. A folder downloads as a `.zip`.
- Every label names both machines in the direction the bytes go ("from this browser to the machine tmux runs on"), so you can't confuse an upload with a download and overwrite the good copy.
- It works over the connection you already have open, so a session reached through ssh tunnels and jump hosts needs no extra setup. Paths go through the same rules and allowed directories as saving a buffer, and transfers need the server started with `-w`.

### Scrollback settings

<img src="screenshots/scrollback-menu.jpg" alt="The ⛁ button (ringed) and its menu: how many lines this window's buffer holds and has used, Resize this window, a New windows default with &quot;Also save it for future tmux servers&quot;, and Clear this window's scrollback" width="23%">

- Settings > Terminal > Scrollback (in the toolbar, the ⋯ tools' "Mouse capture & text" menu, under *Scrollback:*) opens a form that shows how many lines the focused window's panes can hold and are holding, with a gauge that turns amber once tmux starts dropping the oldest lines.
- **New windows** sets `history-limit` for windows created from now on (`set-option -g`), leaving existing ones alone. That lasts only as long as the tmux server, so **Also save it for future tmux servers** writes it into the config tmux actually loaded (`~/.config/tmux/tmux.conf` or `~/.tmux.conf`) and names the file. The write happens on the tmux machine, so it works when webtmux runs in a container.
- **Resize this window** changes an existing window's buffer, which tmux has no command for. webtmux rebuilds the panes in place — same window, name, index and layout — **keeping the scrollback**, colours included. A running program can't be carried over: if tmux launched the window with a command (`#{pane_start_command}`), the new pane offers to restart it (ticked by default, naming the command); a program you typed at a prompt is killed, and the confirmation says so. To keep one, move it to a new pane with `reptyr` first.
- **Clear** empties every pane's history in the window, leaving the screen and running programs alone.
- Sizes are readable on a read-only server (no `-w`); changing them needs `-w`.

### Connection health & tmux settings

<img src="screenshots/connection-spinner.gif" alt="The spinner replayed: blue and ticking while webtmux drives tmux, amber once tmux has been asked something and not answered, red and pulsing when the link is lost, and back to blue by itself when tmux answers again" width="41%">

- The toolbar spinner (far left) is a **link light** in three colours: **green** while connected (it ticks each time webtmux drives tmux), **orange** while a request is waiting on tmux (steady) or a connection is being opened again (pulsing), and **red** when the link is gone and nothing is retrying it. A wedged socket shows within about two seconds. With *reduce motion* set the orange does not pulse. The light themes draw the same three hues darker, so they read on a light bar.
- When the link is not green, the menu has **Reconnect now**: every terminal's connection is opened again at once instead of on the next retry (also the way out of a wedged, silent socket short of a reload).

<img src="screenshots/link-menu.jpg" alt="Clicking the spinner (ringed) opens the link menu: the connection's state in longhand, then the tmux settings — tmux status line, copy from a program to this browser, and run a command when a window is renamed — each saying who else it affects" width="22%">

- **Click it** for the details in longhand, plus the settings that belong to **tmux** itself. These are the only toolbar controls that change the tmux server for every attached client, so each row says who else it affects.
- **tmux status line.** webtmux hides tmux's green status bar when it attaches (`set -g status off`): the toolbar and sidebar show the same things clickably, and in a split the bar costs a row per view. Turn it back on from the menu; that sticks for the life of the tmux server, and a multi-row status line (`status 2`..`5`) returns at its height. tmux has no per-client status option, so this affects every client on the server, plain terminals included. Changing it needs `-w`.
- **Run a command when a window is renamed** (`set-hook -g after-rename-window`, normally only discoverable via `show-hooks`). The row shows whether anything is hooked, the command verbatim, and a switch. It fires for renames from webtmux, `⌃b ,` or a script alike.
  - webtmux never writes the command — it can't see or validate scripts on the tmux machine. The switch is save-and-restore: off stashes the hook in `@wt_rename_hook_saved`, on restores it, and with no hook the row says so.
  - Below it, under the heading *when renamed, these windows also run a command*, are **the windows that opted in** (carrying `@wt_rename_handler`, which a well-built handler checks), each with its own save-and-restore switch (✓ = renaming it runs the command beside it); amber means its last push didn't land. These have nothing to do with the connection: there is one link to tmux for the whole page.
  - The local stack uses it to rename the **Claude Code session** along with its window, so a tab called `claude-cli-4` isn't a session called `4` in remote.

### Keyboard navigation & discoverability

![The shortcuts overlay (Ctrl+Alt+K): every global chord with modifier labels matching your OS](screenshots/keyboard-shortcuts.jpg)

- A shortcuts overlay (Ctrl+Alt+K) lists every hotkey with modifier labels matching your OS (⌃⌥ on Mac).
- **Hold Ctrl+Alt (⌃⌥) for a moment with no other key** and a help overlay dims the terminal and points at every part of the screen with a note and its keys. Each area starts as one outline; move the pointer toward it and it opens into a note per control (a recents tab's stoplight, age, ×, drag…). It follows whatever is on screen — Exposé, the sidebar, the preview bar, split views — keys and clicks keep working while it is up, and letting go hides it. Ctrl+Alt+? brings it up without holding (tap Ctrl+Alt to dismiss), and each new tab's first connection shows it that way unasked (in a native host such as the iPhone app, only the first connection to each server; not on a phone-width screen, under 660px, where the sidebar also starts closed; a touch-only device gets a tap-anywhere-to-dismiss card).
- Global Ctrl+Alt chords use the same key tmux uses after its `Ctrl+b` prefix, wherever tmux has one:

  | Keys (after Ctrl+Alt) | Does | tmux |
  |---|---|---|
  | `0`–`9` | go to window N of this session | `0`–`9` |
  | `C` | new window (also ⌘⌥C on Mac) | `c` |
  | `,` | rename the window | `,` |
  | `&` | kill the window (asks first) | `&` |
  | `W` | sidebar: windows & sessions | `w` |
  | `F` | Exposé: find a window | `f` |
  | `P` / `N` | previous / next recents tab | `p` / `n` |
  | `⇧P` / `⇧N` | previous / next window in index order | `p` / `n` |
  | `L` | last window; tap again while holding for the alt-tab switcher bar (⏎ switch, Esc back) | `l` |
  | `V` | the split chooser: how to split the view | — |
  | `%` (or `⏎`) / `"` | split the focused view left \| right / top / bottom | `%` / `"` |
  | `O` / `;` | next view / the view you were in before | `o` / `;` |
  | `X` | close the focused view | `x` |
  | `[` | copy mode | `[` |
  | `]` | paste the focused copy buffer | `]` |
  | `⇧=` | the sidebar's clipboard (copy buffers) | `=` |
  | `S` | find in the scrollback | — |
  | `R` | Capture and View of the focused view | — |
  | `M` / `G` | mark a line / the sidebar's marks | — |
  | `=` / `−` | bigger / smaller text | — |
  | `?` (Shift optional) | the help overlay, up without holding | `?` |
  | `K` | this shortcuts list | — |
  | `I` / `⇧I` / `H` | pinned: pin to the bar / float in a corner / hide | — |
  | `D` | drop the window from recents; in a capture, close it | — |
  | `B` | show / hide the build-id chip | — |
- Consistent custom tooltips everywhere; confirmations appear as a small popup next to the control you clicked, and only an explicit "Yes" acts.

### Terminal rendering & session plumbing

![Glyph fidelity: box drawing, block elements, braille and powerline glyphs rendering cleanly across three tmux panes](screenshots/terminal-rendering.jpg)

- Glyph fidelity: tmux clients attach UTF-8-clean and the DOM renderer is the default (WebGL opt-in), so box-drawing and pane borders render correctly; pure black terminal background.
- Honors a custom tmux socket and env-based detection (`WEBTMUX_SOCKET`, `WEBTMUX_SESSION`).
- Per-connection tmux controller threading: each split view follows its own tmux client by tty+pid, fixing wrong-client switches (including cross-container pty name collisions, backed by a pts-number reservation, `WEBTMUX_PTS_FLOOR`).

### Build, server & reliability

- **Watch-only mode.** Start webtmux without `-w` to watch, hover-preview and browse Exposé, with anything that changes tmux or the machine turned off — including switching windows, which others attached to the session would see. Those controls are greyed out and say why.

Discover which build you are running.
![The hidden build-id chip (Ctrl+Alt+B) revealing the commit the running binary was built from](screenshots/build-reliability.jpg)

## Setting up the Busy/Working Stoplights

The stoplight contract is one tmux option, set on the window by whatever runs inside it:

```sh
tmux set -w -t "$TMUX_PANE" @wt_working 1     # green      — working
tmux set -w -t "$TMUX_PANE" @wt_working 3     # green ring — waiting on background work it started
tmux set -w -t "$TMUX_PANE" @wt_working 2     # amber      — prompting: blocked until you answer
tmux set -w -t "$TMUX_PANE" @wt_working 0     # red        — waiting for work to do
tmux set -w -t "$TMUX_PANE" -u @wt_working    # unset      — unfilled dot, "not reporting"
```

**Why two greens.** An agent that starts a build or test run and goes quiet hasn't finished — it will carry on by itself. Red would wrongly say "give this window work", and false reds are how real ones get missed. But it isn't plain green either: it's sitting at a prompt, so you can interrupt it for free. `3` keeps the green hue ("doesn't need me") with an open centre ("free to talk to"). A drop out of *either* green raises the attention flash.

**Always name the pane.** Without `-t`, `tmux set -w @wt_working …` targets the window you're *looking at*, not the one the script runs in. It looks right while you watch, then breaks when it matters: switch away from a long command and its red lands on the window you switched to. `$TMUX_PANE`, exported into every pane, always resolves to that pane's own window.

That is the whole API: any script, agent hook, or build wrapper can write it, and every surface showing that window (recents tab, sidebar row, pinned tile, Exposé tile) updates within ~500 ms. A drop out of green flashes everywhere the window appears until you view it — viewing it once is enough, even for a window linked into several sessions.

### Or let the launcher do it

Instead of editing `~/.bashrc` and `~/.claude/settings.json` by hand, the integrations in [`integrations/`](integrations/README.md) do both, on this machine or any machine the launcher reaches: they detect what is missing, out of date or edited by you, show the change as a diff, and apply or remove it. They are plain `sh` scripts, so you can [write your own](integrations/README.md). Run them with `webtmux-launch integrations status|apply|update|remove` (see the launcher's help for what your build supports) or from the iPhone app's Settings. The hooks they install are the ones described below.

### Bash shells

Source the bundled prompt hooks from `~/.bashrc`:

```sh
[ -f /path/to/webtmux/install_stoplight_hooks_bash.sh ] && \
  source /path/to/webtmux/install_stoplight_hooks_bash.sh
```

(That file sources `integrations/bash/files/hooks.sh`, the same code the launcher installs.)

The hooks only activate inside tmux and are idempotent. They paint green when a command starts (bash `DEBUG` trap), red when the prompt returns (`PROMPT_COMMAND`), and leave the window red when the shell exits so it is never stranded green. `exit`/`logout` never paint green, and tab-completion doesn't trigger them. Every write is addressed to `$TMUX_PANE`, so a command that finishes while you are looking at another window reddens (and flashes) the window it actually ran in.

`wt_stoplight_status` prints what the hooks installed in the current shell — the pane they address and the delegate list they resolved.

#### Launchers that own the light: `WT_STOPLIGHT_DELEGATES`

An agent or TUI that reports its own state runs as one long foreground command, which would otherwise hold the window green for the whole session and hide the agent's own writes. Name such launchers and the shell steps aside:

```sh
export WT_STOPLIGHT_DELEGATES='claude:pi:*mylauncher.sh*'
```

Colon-separated glob patterns, **empty by default** (which launchers exist depends on your machine). Each pattern is matched against every command two ways:

- against the **whole command string**, so `*mylauncher.sh*` still matches when env-var prefixes or a `docker exec …` bury the real target in the middle;
- against the **basename of the first word**, so a bare `claude` matches `claude --resume` and `/opt/bin/claude`, but not `echo claude`.

Patterns cannot contain `:`. The variable is read live, so exporting a new value takes effect on the next command.

To configure your own machines without imposing the list on everyone, put the `export` in `scripts/stoplight-delegates.env.sh` beside the installer; it's sourced only when `WT_STOPLIGHT_DELEGATES` is unset, so the environment wins. A window stuck green for a whole agent session means delegation isn't matching — `wt_stoplight_status` shows the list and where it came from.

### Claude Code Integration

Add this `hooks` block to `~/.claude/settings.json`. Hooks run in the window's own pane and inherit `$TMUX_PANE`; keep the `-t "$TMUX_PANE"`, or the write follows whichever window you're looking at:

```json
{
  "hooks": {
    "UserPromptSubmit": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "jq -r '.prompt // \"\"' | grep -q '^/' || tmux set -w -t \"$TMUX_PANE\" @wt_working 1"
          }
        ]
      }
    ],
    "PreToolUse": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "tmux set -w -t \"$TMUX_PANE\" @wt_working 1"
          }
        ]
      }
    ],
    "PostToolUse": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "tmux set -w -t \"$TMUX_PANE\" @wt_working 1"
          }
        ]
      }
    ],
    "Notification": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "jq -r '.message // \"\"' | grep -qi 'waiting for your input' || tmux set -w -t \"$TMUX_PANE\" @wt_working 2"
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "tmux set -w -t \"$TMUX_PANE\" @wt_working 0"
          }
        ]
      }
    ],
    "SessionStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "tmux set -w -t \"$TMUX_PANE\" @wt_working 0"
          }
        ]
      }
    ],
    "SessionEnd": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "tmux set -w -t \"$TMUX_PANE\" @wt_working 0"
          }
        ]
      }
    ]
  }
}
```

Two entries are guarded:

- **UserPromptSubmit skips `/`-prefixed prompts.** Local slash commands (`/model`, `/cost`, …) run no model turn, so no `Stop` follows and green would stick while the agent sits idle. Slash-invoked _skills_ do run turns and re-green via `PreToolUse`. (This hook's stdout is injected into the model's context, so it must print nothing — none of the commands above do.)
- **Notification ignores the idle reminder.** Claude Code fires `Notification` for real decisions (permission prompts, questions — amber) and for a ~60s "waiting for your input" reminder after a turn ends, which would otherwise turn every idle window amber. Any other message goes amber on purpose: a missed block is worse than a spurious one.

`SessionStart`/`SessionEnd`/`Stop` paint red ("waiting for work"), so a crash or exit never strands a window green. Also `export WT_STOPLIGHT_DELEGATES=claude` ([see above](#launchers-that-own-the-light-wt_stoplight_delegates)), or the shell holds the window green for the whole `claude` run. If the agent runs in a container that can't reach `tmux`, keep the hooks but replace `tmux set` with a script that relays the value (and a window id, e.g. a `WT_WINDOW` env var set at launch) to a host-side listener that runs `tmux set`.

### Hooking up Tools that own their window's light

For agents and long-running TUIs that report their own status, two escape hatches keep the shell hooks from fighting them:

- `WT_STOPLIGHT_SUPPRESS=1` in the environment disables the shell hooks entirely.
- `WT_STOPLIGHT_DELEGATES` lists launcher commands whose whole lifetime owns the light; the shell skips painting green for them so the tool's own writes shine through. Empty by default — [add your launcher's pattern](#launchers-that-own-the-light-wt_stoplight_delegates).

An agent lifecycle integration is then just three writes: `1` when work starts, `2` from a "needs your input" hook, `0` when it goes idle or exits.

## Installing ssh and tmux

`webtmux-launch` needs an **ssh client where you run it** (not for this machine
or WSL), and **tmux where webtmux runs**. It checks both and prints the right
command when one is missing; for reference:

| Where | ssh client | tmux |
|---|---|---|
| macOS | built in (`/usr/bin/ssh`) | `brew install tmux` — no Homebrew? install it from [brew.sh](https://brew.sh) first (or MacPorts: `sudo port install tmux`) |
| Debian/Ubuntu (incl. in WSL) | `sudo apt install openssh-client` | `sudo apt install tmux` |
| Fedora/RHEL | `sudo dnf install openssh-clients` | `sudo dnf install tmux` |
| Arch | `sudo pacman -S openssh` | `sudo pacman -S tmux` |
| Alpine | `sudo apk add openssh-client` | `sudo apk add tmux` |
| Windows 10 1809+ / 11, native | built in; if missing: Settings → System → Optional features → **OpenSSH Client**, or admin PowerShell `Add-WindowsCapability -Online -Name OpenSSH.Client~~~~0.0.1.0` | not available — use WSL or another machine |
| Windows → WSL | not needed | admin PowerShell `wsl --install`, reboot, open Ubuntu once to create your user, then `sudo apt install tmux` |

Windows' built-in OpenSSH has no connection multiplexing, so with a password
(rather than a key or agent) you are asked once per setup step instead of once.
`ssh-keygen` + adding your key to the target's `~/.ssh/authorized_keys` avoids it.

## Manual Installation

For when you want webtmux on a machine permanently rather than launched on
demand. If you just want to reach a remote tmux from your laptop, [`webtmux-launch`](#tmux-on-another-machine--webtmux-launch) is the shorter path.

### Prebuilt Binaries

Binaries are published as [release assets](https://github.com/sparant/webtmux/releases).
They are not committed to the repository — `builds/` is untracked, so cloning gets
you source, not a binary. The repo is public, so downloading needs no token and no
`gh`:

```bash
curl -fsSL -o webtmux \
  https://github.com/sparant/webtmux/releases/latest/download/webtmux-linux-amd64
chmod +x webtmux
./webtmux -w tmux new-session -A -s main
```

One asset per platform, named `webtmux-<os>-<arch>`:

| Platform              | Asset                   |
| --------------------- | ----------------------- |
| Linux (x64)           | `webtmux-linux-amd64`   |
| Linux (ARM64)         | `webtmux-linux-arm64`   |
| Linux (ARM)           | `webtmux-linux-arm`     |
| macOS (Intel)         | `webtmux-darwin-amd64`  |
| macOS (Apple Silicon) | `webtmux-darwin-arm64`  |
| FreeBSD (x64)         | `webtmux-freebsd-amd64` |

`latest/download/` always redirects to the newest release — the same redirect
`webtmux-launch --webtmux-version latest` follows. To pin a specific version, swap it
for `download/<tag>/` (e.g. `download/v0.2.0/`).

Each release also carries a `SHA256SUMS` asset covering every binary in it. It is
a few hundred bytes, so verifying costs nothing:

```bash
curl -fsSL -O https://github.com/sparant/webtmux/releases/latest/download/SHA256SUMS
sha256sum --check --ignore-missing SHA256SUMS      # want: webtmux-linux-amd64: OK
```

(`--ignore-missing` because `SHA256SUMS` lists every platform and you downloaded
one. The name must match the asset name for the check to find it — download to
`webtmux-linux-amd64`, not `webtmux`, if you want to verify before renaming.)

### Installing on a fresh machine

Start to finish on a box that has never seen webtmux. Only the first step needs
root, and only if tmux isn't there already.

```bash
# 1. tmux is the one prerequisite — webtmux drives it, it does not replace it.
tmux -V || sudo apt-get install -y tmux        # or: brew install tmux

# 2. Fetch the asset for this machine, verify it, install it on PATH.
mkdir -p ~/.local/bin && cd "$(mktemp -d)"
BASE=https://github.com/sparant/webtmux/releases/latest/download
curl -fsSL -O $BASE/webtmux-linux-amd64        # match your os-arch from the table
curl -fsSL -O $BASE/SHA256SUMS
sha256sum --check --ignore-missing SHA256SUMS
install -m 755 webtmux-linux-amd64 ~/.local/bin/webtmux

# 3. PATH, if ~/.local/bin isn't on it yet.
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *)
  echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc; export PATH="$HOME/.local/bin:$PATH";;
esac

# 4. Confirm what you installed — a real release prints its version tag, not dev.
webtmux --version

# 5. First run, bound to loopback.
webtmux -a 127.0.0.1 -w tmux new-session -A -s main
```

**Loopback is the default, and the only plain-HTTP address webtmux accepts.**
Authentication here is HTTP basic auth, which is fine over an SSH tunnel or on
loopback but not something to expose to a LAN unencrypted. `-a 127.0.0.1` plus
`ssh -L 8080:localhost:8080 host` is the safe remote setup (and is exactly what
`webtmux-launch` automates). Any other address needs `--tls` or an explicit
`--allow-insecure-http`; see
[Reaching webtmux from other machines](#reaching-webtmux-from-other-machines).

Two platform notes:

- **The tmux protocol-version pinning in the Docker deploy does not apply to a
  native binary.** That pinning exists only because the container attaches to the
  *host's* tmux across a bind-mounted socket, and the two tmux builds must agree.
  A native webtmux talks to its own local tmux, so there is nothing to pin.
- **macOS:** the `darwin/arm64` binaries are ad-hoc signed by Go's linker even
  though they are cross-compiled from Linux, so they run on Apple Silicon as-is.
  A `curl`-downloaded binary does carry the quarantine xattr; if Gatekeeper
  objects, `xattr -d com.apple.quarantine webtmux` clears it. Downloading with
  `gh release download` avoids the xattr altogether.

**Or skip this section.** To reach a machine's tmux from your laptop,
[`webtmux-launch`](#tmux-on-another-machine--webtmux-launch) installs webtmux on
the target over SSH, needing nothing there but `ssh` and `tmux`.

### Build from Source

```bash
# Clone the repository
git clone https://github.com/sparant/webtmux.git
cd webtmux

# Build for current platform
make build

# Or cross-compile for all platforms
make cross-compile
```

**No Go toolchain?** `make docker-artifact` builds in a pinned container instead
and writes `builds/webtmux-<os>-<arch>`:

```bash
make docker-artifact                             # -> builds/webtmux-linux-amd64
make docker-artifact DOCKER_PLATFORM=linux/arm64 # -> builds/webtmux-linux-arm64
```

The repo's `Dockerfile` is that build (`--target artifact`); it exports the binary
as a file rather than an image, so there is nothing to tag or clean up. It is also
the supported way to consume webtmux from another repo's image build: build the
artifact, then `COPY` it in — the binary is `CGO_ENABLED=0` static with embedded
assets, so it needs nothing from the builder image at runtime.

#### Reproducible builds

From v0.1.1, a released binary can be re-derived from its source by anyone:

```bash
make release-from-commit REF=v0.1.1   # -> builds/webtmux-* + SHA256SUMS
```

Compare the result against the release's published `SHA256SUMS` — they match, on
any machine, in any directory, at any time. The build needs only `git` and
`docker`; the Go toolchain is a pinned container, so there is nothing to install
and nothing to match by hand.

What makes that hold, since none of it is automatic:

- **The build stamp is the commit's own timestamp**, not the clock. `date` in a
  build makes every binary of one commit unique, which is precisely what stops
  anyone from checking a published one.
- **`-trimpath` and `-buildvcs=false`.** Without them a Go binary carries the
  directory it was compiled in (`-s -w` does *not* strip those), so the same
  source built in two places is two different binaries.
- **The compiler is pinned to an exact patch version** (`GO_VERSION` in the
  Makefile, matched by the Dockerfile and the launcher's Makefile — a test fails
  if the three drift apart). A different compiler is a different binary.
- **The source is a `git archive` of the ref**, so nothing uncommitted, untracked
  or left over from a previous build can reach the compiler. A build from a dirty
  tree stamps `-dirty` and cannot be mistaken for a tag.
- **`GOFLAGS`, `GOEXPERIMENT`, `GOAMD64`, `GOARM` and `GO386` are pinned** at
  their current defaults so a caller's environment cannot change the output.

```bash
make verify-repro REF=v0.1.1   # builds it twice, in two directories, and diffs
```

`verify-repro` is the check that matters: building twice in one place proves
almost nothing, because the inputs that leak are the ones that differ *between*
places. Binaries published before v0.1.1 were built without any of this and
cannot be reproduced — for those, the published `SHA256SUMS` is the only record.

## Usage

### Basic Usage

```bash
# Start with tmux (auto-generates credentials)
webtmux -w tmux new-session -A -s main

# Output:
# ========================================
#   Authentication Required (default)
#   Username: admin
#   Password: <random-32-char-password>
# ========================================
```

### Custom Credentials

```bash
webtmux -w -c user:password tmux new-session -A -s main
```

### Disable Authentication (not recommended)

```bash
webtmux -w --no-auth tmux new-session -A -s main
```

### Common Options

| Flag                         | Description                                                |
| ---------------------------- | ---------------------------------------------------------- |
| `-w, --permit-write`         | Allow input to the terminal (required for interactive use) |
| `-p, --port PORT`            | Port to listen on (default: 8080)                          |
| `-a, --address ADDR`         | Address to bind to (default: 127.0.0.1)                    |
| `-c, --credential USER:PASS` | Set custom credentials for HTTP Basic Auth                 |
| `--no-auth`                  | Disable authentication (NOT RECOMMENDED)                   |
| `--ws-origin REGEX`          | Regex for allowed WebSocket origins (default: same origin) |
| `--allowed-hosts NAMES`      | Host headers to accept (default on loopback: loopback only) |
| `--unix-socket PATH`         | Listen on a 0600 Unix socket instead of TCP                |
| `--launcher-auth`            | Sign in with `webtmux-launch` tokens (set by the launcher) |
| `-t, --tls`                  | Enable TLS/SSL                                             |
| `--tls-crt FILE`             | TLS certificate file                                       |
| `--tls-key FILE`             | TLS key file                                               |
| `--allow-insecure-http`      | Serve plain HTTP on a non-loopback address (see below)     |
| `-r, --random-url`           | Add random string to URL path                              |
| `--reconnect`                | Enable automatic reconnection                              |
| `--once`                     | Accept only one client, then exit                          |

Run `webtmux --help` for all available options.

Two defaults guard a browser-reachable terminal whatever the auth mode. A
WebSocket is accepted only from a page webtmux served itself (`--ws-origin`
widens that), so no other website you visit can open your shell. And when
webtmux is bound to loopback (or a Unix socket), it refuses requests whose
`Host` is anything but `127.0.0.1`/`localhost`/`::1`, which defeats DNS
rebinding; behind a reverse proxy on the same box, name the proxy's host with
`--allowed-hosts`.

### Reaching webtmux from other machines

webtmux serves plain HTTP on loopback and nowhere else unless you say so. With
plain HTTP on a network address, anyone who can watch the network sees the
password and every keystroke, and can tamper with the page. Ways to reach it
from another machine, most secure first:

1. **SSH: `webtmux-launch`, or `ssh -L`.** Leave webtmux on loopback and let SSH
   carry and encrypt the connection. `webtmux-launch <target>` does all of this
   for you; by hand it is `ssh -L 8080:localhost:8080 <host>`, then
   <http://localhost:8080>. Plain HTTP is fine here: the browser only talks to
   your own loopback, and SSH encrypts everything in between.
2. **HTTPS from webtmux itself.** `--tls --tls-crt cert.pem --tls-key key.pem`
   with a certificate your browsers trust (your own CA, Let's Encrypt, or
   `tailscale cert` on a tailnet). The page then opens its WebSocket as `wss://`
   automatically.

   ```bash
   webtmux -a 0.0.0.0 -p 8443 --tls --tls-crt cert.pem --tls-key key.pem -w tmux new -A -s main
   ```

3. **An already-encrypted network: Tailscale, WireGuard, or a TLS proxy.**
   Traffic between tailnet devices is encrypted by Tailscale, so plain HTTP over
   it is not readable by the networks in between. Either keep webtmux on loopback
   and let `tailscale serve --bg 8080` put real HTTPS in front of it (it needs
   HTTPS certificates turned on for the tailnet; add the `*.ts.net` name with
   `--allowed-hosts` so the loopback Host check accepts it), or bind the
   Tailscale address and say you know the network is encrypted:

   ```bash
   webtmux -a 100.x.y.z --allow-insecure-http -w tmux new -A -s main
   ```

   A container whose port is published only on the host's loopback
   (`127.0.0.1:8090:8090`) is the same case: webtmux listens on `0.0.0.0`
   *inside* the container and cannot see that the host publish is loopback-only,
   so pass `--allow-insecure-http` there too.

`--allow-insecure-http` (or `GOTTY_ALLOW_INSECURE_HTTP=true`) only turns off the
refusal. It does not encrypt anything, and webtmux logs a warning at startup
whenever it is in effect.

There is **no config file**: every option is a flag, and every flag has a
`GOTTY_*` environment variable (shown in `--help`).

### Saving a pane buffer to a file (and running in a container)

The toolbar's ⤓ button (behind ⋯) downloads the focused pane's buffer to your browser, or
writes it to a file **on the machine webtmux runs on** — which may not share a
filesystem with tmux.

| Scope                                  | What you get                                                                                                   |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Entire scrollback buffer** (default) | Everything tmux still holds for the pane (`capture-pane -S -`), bounded by its `history-limit`                  |
| **Visible screen only**                | Just the rows on screen — the same snapshot Exposé thumbnails use                                              |

The scope resets to the whole buffer each time the menu opens, so you never get
24 rows when you wanted the log. Downloads report how many lines and bytes came
out. Saving works on a read-only server (no `-w`).

**In a container.** If webtmux runs in a container that mounts only the tmux
socket, tmux reports pane directories as _host_ paths the container can't see.
webtmux detects this: the dropdown says up front where a save would land (naming
both directories), and a failed save says which machine lacks the directory.

With no shared directory known, webtmux won't save into the container's own
filesystem (the file would die with the container). The dropdown **asks** for a
directory as webtmux sees it (e.g. `/data`), checks it's writable, and remembers
it in the shared tmux UI state for every client. If it later disappears, it asks
again. Downloading to the browser needs no directory.

Saves and file transfers only ever land inside a directory that is on offer: the
pane's own directory, one you named in the dropdown, `WEBTMUX_SAVE_DIR`, the `~` in
force, and (outside a container) webtmux's own home and working directory. The
filesystem root `/` counts only when you name it — set `WEBTMUX_SAVE_DIR=/` or pick
`/` in the dropdown. A pane sitting at `/`, or webtmux started from `/` (a systemd
service's default), does not put the whole machine on offer; a plain file name then
saves in webtmux's home instead.

To answer up front, mount a directory into the container and name it in
`WEBTMUX_SAVE_DIR` (rather than mounting a whole home directory, which is far more
than saving a text file needs):

| Variable               | Effect                                                                                                                                                                                                                                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `WEBTMUX_PATH_MAP`     | `host=server[,host2=server2]` prefix rewrites, applied to the pane's directory and to absolute paths you type — e.g. `/home/you/Projects=/data`                                                                                                                                                                     |
| `WEBTMUX_SAVE_DIR`     | Declares a **shared** directory and enables server-side saving in a container; relative saves land here when the pane's own directory isn't visible. Created if missing. Outside a container this defaults to `$HOME`, then the process's working directory. A directory the user names in the dropdown takes precedence |
| `WEBTMUX_HOME`         | What `~` expands to. Unset inside a container, `~` is refused rather than expanded to the image's own home                                                                                                                                                                                                               |
| `WEBTMUX_IN_CONTAINER` | `1`/`0` to force container detection on or off when the automatic probes (`/.dockerenv`, `/run/.containerenv`, pid 1's cgroup) get it wrong. It decides whether an unset save directory is refused (container) or falls back to `$HOME` (no container) |

#### Setting up saving: the four cases

1. **No container.** webtmux and tmux share a filesystem, so there is nothing to set.
   A plain file name saves in the pane's own directory.
2. **A container with a shared folder.** Mount one directory into the container, name it
   in `WEBTMUX_SAVE_DIR`, and map the host path tmux reports onto it with
   `WEBTMUX_PATH_MAP`, so a plain file name still lands in the pane's directory. For
   example, to share `/home/you/projects` as `/data`:

   ```yaml
   services:
     webtmux:
       volumes:
         - /home/you/projects:/data
       environment:
         - WEBTMUX_SAVE_DIR=/data
         - WEBTMUX_PATH_MAP=/home/you/projects=/data
   ```

   A pane in `/home/you/projects/app` then saves into `/data/app`. A pane outside the
   mapped folder saves into `WEBTMUX_SAVE_DIR`. `WEBTMUX_SAVE_DIR` is required even
   with the mount: webtmux cannot tell a bind mount from the container's own
   filesystem, so the variable is how you say the directory is shared. Leave
   `WEBTMUX_HOME` unset unless the home directory is also mounted; `~` is then refused
   rather than expanded to the container's own home.
3. **A container with nothing shared.** Saving to a file is refused with a message,
   because a file written inside the container could vanish with it. The save dropdown
   asks for a directory you have mounted (see above); until you name one, **downloading
   to the browser still works**, since it needs no directory on the server.
4. **Checking what the server decided.** Open the save dropdown (⤓, behind ⋯): the line
   above the file name is built from the server's answer. "Relative paths save in
   `/data/app` (webtmux reaches `/home/you/projects/app` there)" means the mapping is
   working. A warning line means the pane's directory is not visible to webtmux, or
   that nothing is shared (case 3). There is no HTTP endpoint for it: the answer is a
   `SaveEnv` sent over the page's websocket (fields `paneDir`, `baseDir`,
   `paneVisible`, `mapped`, `container`, `home`, `writable`, `blocked`, `chosen`,
   `chosenError`; see `webtty/savepath.go`). The server logs a line only for a
   successful save (`saved pane %<id> buffer -> <path> (<n> bytes)`), not for what it
   decided beforehand.

### Knowing which window needs you

Windows report their state through one tmux option, `@wt_working`, and webtmux
shows it as a stoplight dot on every tab, sidebar row, pinned tile and Exposé
tile — see [Setting up the Busy/Working Stoplights](#setting-up-the-busyworking-stoplights).

The dot shows the state; the **flash** shows it _changed_. When a window drops
out of green while you're looking elsewhere, everything showing it flashes in
the new colour until you look at it. There's no expiry — a signal that gives up
after thirty seconds is the one you miss when you step away.

When a window needs you and has no tab, pinned tile or view, the recents strip
ends in a flashing **attention arrow** (→) with a count. Clicking it opens the
window list on the most recent one, previewed in the focused view; Enter or click
switches, Escape puts everything back. So "nothing is blinking" means "nothing
needs you".

## `webtmux-launch` flags

`webtmux-launch [flags] [<target>]` — the target is anything `ssh` accepts, or
nothing for this machine; see
[Naming the target](#naming-the-target) for ports, IPv6 and
`~/.ssh/config` aliases.

| Flag                               | Effect                                                                      |
| ---------------------------------- | --------------------------------------------------------------------------- |
| `--session <name>`                 | which tmux session to attach (default: the box's only session, else `main`) |
| `--no-browser`                     | print where the one-time login page is instead of opening it                |
| `--default-browser`                | open the system default browser (default: Google Chrome when installed)     |
| `--login`                          | sign a(nother) browser in to the running launcher's webtmux, then exit      |
| `--auth`                           | accepted and ignored: every launch signs in over SSH                        |
| `--fresh` / `--adopt-only`         | ignore a running instance / refuse to start one                             |
| `--webtmux-version vX.Y.Z\|latest` | which release to install                                                    |
| `--verbose`                        | echo the ssh command lines and say which binary source won                  |
| `--ssh`                            | go over SSH even when the target is this machine                            |
| `--no-update-check`                | do not ask GitHub whether a newer release exists                            |
| `--traffic-every <dur>`            | over SSH, print the browser's traffic every `<dur>` it moved; `0` is off    |
| `--traffic-log`                    | with each traffic line, rewrite a log on the target of that line's requests |

## How webtmux-launch works

### Naming the target

The target is handed to `ssh` exactly as you type it, so anything `ssh` accepts
as a destination works:

| You have | Run |
|---|---|
| a host on port 22 | `./webtmux-launch linuxbox` or `./webtmux-launch you@203.0.113.10` |
| SSH on another port | `./webtmux-launch ssh://you@203.0.113.10:38242` |
| an IPv6 address | `./webtmux-launch ssh://you@[2001:db8::5]:38242` |
| a `~/.ssh/config` entry | `./webtmux-launch mybox` |
| this machine | `./webtmux-launch` (or `localhost`, or one of its own addresses) |
| tmux in WSL, from Windows | `webtmux-launch wsl`, or `wsl:Ubuntu-24.04` for a named distro |

`user@host:port` does **not** work — `ssh` reads that as a host literally named
`host:port`. A port goes either in an `ssh://` URL, as above, or in
`~/.ssh/config`, which is also where a jump host, a key file or anything else you
would pass to `ssh` as a flag belongs:

```
Host mybox
    HostName 203.0.113.10
    Port 38242
    User you
    # ProxyJump bastion.example.com
```

A short alias also names the launcher's saved settings for that machine
(`~/.config/webtmux-launch/mybox.json`), so `ssh mybox` and
`webtmux-launch mybox` stay the same thing.

**This machine** skips SSH entirely: webtmux runs on `127.0.0.1` directly (no
tunnel) and stops when the launcher exits; tmux and its sessions keep running.
All its spellings share one saved URL. Another user (`other@localhost`) or
another port (`ssh://localhost:2222`, typically a container's sshd) still goes
over SSH, and `--ssh` forces SSH for any target.

**WSL** needs no SSH either: commands go through `wsl.exe`, the Linux webtmux
runs in the distro, and WSL forwards its `127.0.0.1` port to Windows, so the
Windows browser opens it directly (if you set `localhostForwarding=false` in
`.wslconfig`, turn it back on). The Linux launcher run inside WSL works too —
that is ordinary "this machine" mode, and the URL opens in the Windows browser.
webtmux itself can't run natively on Windows: it needs tmux and a Unix terminal.

### What it does

**What it connects to**, in order:

1. **One webtmux already running on the target** — it adopts it: tunnel only,
   nothing deployed or started, and quitting the launcher leaves it running.
2. **Several running** — it asks which (port, session, uptime). Without a
   terminal it refuses rather than guessing, and names `--remote-port`.
3. **None running** — it starts its own, attached to the existing tmux session
   (asking if there are several, or use `--session`), or creates one. This
   instance dies with the SSH connection, but the tmux session survives, so a
   dropped link costs one SSH handshake and your panes are where you left them.

The URL is `http://127.0.0.1:<port>/tmux/<session>@<host>/` — a stable
port, and a path that says what the page carries — and the sign-in key is kept per target, so an open browser tab
reconnects by itself, across reconnects and launcher restarts.

**Which build is running.** When it adopts a webtmux that is not the build it
would have installed, the launcher still connects and prints a note naming both:

```text
note: this launcher wanted webtmux v0.5.0, but build c4a9ae0, built 2026-10-21 is running on linuxbox
      connecting to it as is — it runs inside a container, so it changes when that container's image does
      (--fresh starts the launcher's own build alongside it instead)
```

A build is named by its release tag where it has one, and otherwise by its
commit, which is also what the UI's build chip shows. The running build always
gets a date. That is its build date if it has one (`webtmux --version` prints it
from v0.4.0 on). An older binary falls back to its release date, or failing that
the date on its file. When the running build matches, the launcher prints no note.

**Updates.** A launcher downloaded from a release checks GitHub for a newer
release. It asks at most every 12 hours, caches the answer, and waits no more
than 3 seconds. If there is a newer release, it says so and recommends
downloading it:

```text
update available: webtmux v0.6.0 (released 2026-12-15) — this launcher is v0.5.0
  recommended: download webtmux-launch-darwin-arm64 from https://github.com/sparant/webtmux/releases/latest
```

`--no-update-check` or `WEBTMUX_LAUNCH_NO_UPDATE_CHECK=1` turns it off. Dev builds
of the launcher never check.

**The Chrome app.** On macOS, if you installed webtmux's page as a Chrome app (Chrome's *Install page as app…*), the launcher opens that app instead of a new tab, bringing an open one forward, while the sign-in from its last login still holds; otherwise the login runs in a tab as usual. With Chrome and no app installed, it prints where to find *Install page as app…*.

**Changing networks.** A dropped link is retried with backoff (1s doubling to
30s). The launcher also listens for the OS's network-change notifications. When
the laptop joins a network on which the SSH server is reachable, it reconnects
at once instead of finishing the backoff. If the link looks alive across a
change, it is checked straight away, not after the ~15s keepalives take to give
up. Waking from sleep counts as a change even when the laptop wakes on the same
network. The browser tab does the same on its `online` event, on regaining
focus and on becoming visible: it retries immediately, then in a short burst,
instead of every 10s.

**The browser's port is the launcher's.** Over SSH, the launcher listens on the
browser's port itself and passes each connection through to the SSH forward
unchanged, so it hears the page's retries. Mid-backoff, a page trying to
connect cuts the wait short. With the tunnel up, the page connecting gets the
tunnel checked at once, and one that stopped answering is reconnected within a
few seconds. Local mode needs none of this: webtmux listens on the browser's
port directly. webtmux run without the launcher is unaffected.

**What the browser's port carries.** Because every byte between the browser and
webtmux passes through that port, the launcher counts it. Once the page's first
load settles, and then each minute that had traffic, the console gets a line:

```
traffic, first load: 14 requests, 1.9 MB down, 6.2 KB up; active 2.4 MB/s (0.8s busy)
traffic, last minute: 212 requests, 310.4 KB down, 18.0 KB up; active 96.1 KB/s (3.4s busy), minute average 5.5 KB/s; in all 226 requests, 2.2 MB down, 24.2 KB up
```

A live page may never go a whole second quiet (link-health pings, tmux redrawing
a clock), so the first line comes at most 5 seconds after the page connects,
reading `traffic, first 5.0s:`. A quiet minute prints nothing, and the totals are
printed once more on exit.

- **active** is the link's speed while it is in use: bytes over the time something
  was moving. A busy period starts with the first byte, includes the wait for the
  answer to anything the browser sent, and ends at the last byte. Idle time
  between exchanges is left out, so a mostly idle minute does not drag it down.
- **minute average** is bytes over the whole minute, idle time included.
- **requests** are exchanges on one connection: the browser sends something and
  webtmux answers. A page fetch is one, and so is each keystroke whose echo
  comes back. Output a program prints on its own is not.

The count is the page's own traffic. The launcher's health checks are not in
it, and neither is what SSH adds on the wire (encryption, keepalives).
`--traffic-every` changes the interval, and `0` turns it off. Local mode has no
such port, so it has no count.

`--traffic-log` breaks each line down. Every time a traffic line is printed, the
launcher rewrites `~/.cache/webtmux/logs/traffic-<port>.log` on the target with
one line per exchange or push that the traffic line counted. Each line gives
what it was for (`http:page`, `http:static`, `ws:input`, `ws:capture-request`,
`push:output`, `push:layout`, …), when it started, and then the same fields as
the console: requests, bytes each way, and active rate. The records are taken at
the same instant as the console line, so their requests and bytes add up to that
line exactly. An exchange still running at that instant is split there, and the
rest is marked `continued` in the next log. The file is overwritten each time,
never appended to.

```
# 11-03 21:42:03.456 traffic, last minute: 100 requests, 3.3 MB down, 6.5 KB up; …
# 104 lines: 100 requests, 3.3 MB down (3460311 B), 6.5 KB up (6656 B)
ws:input                     11-03 21:41:05.200 conn 2: 1 request, 180 B down, 24 B up; active 4.9 KB/s (0.0s busy); answered in 31ms by output
ws:capture-request           11-03 21:41:10.231 conn 2: 1 request, 59.6 KB down, 310 B up; active 399.2 KB/s (0.1s busy); answered in 140ms by capture-data
push:layout                  11-03 21:41:19.371 conn 2: 0 requests, 2.1 KB down, 0 B up; active 205.1 KB/s (0.0s busy)
```

**Which webtmux gets installed.** The launcher carries no webtmux binary, so a
webtmux fix reaches existing launchers without updating them. It looks, in order:

1. **A webtmux already on the target**, if its `--version` matches what the
   launcher expects. An unconfirmable version (a `dev` build, or `latest`) is
   never reused.
2. **A directory you configured** — `--webtmux-source <dir>` or
   `$WEBTMUX_LAUNCH_SOURCE`. A missing asset there is an **error**, never a
   silent fallback to downloading.
3. **A binary next to the launcher**, so an unzipped folder of release assets
   works with no flags.
4. **The GitHub release.** A target with `curl`/`wget` downloads it directly and
   verifies the sha256 itself; one without internet is fed it over the SSH
   connection, so **a target never strictly needs internet.**

The version is **pinned** at build time — each launcher installs the release it
shipped in (`v0.5.0` for this one; `webtmux-launch --version` says) — so a launcher never
upgrades your remote mid-session; `--webtmux-version` overrides. Binaries are
cached by hash under `~/.cache/webtmux/webtmux-<sha>`, so repeat launches transfer
nothing and versions coexist.

**Security model: SSH is the way in.** Nothing about the URL is secret — it can
sit in browser history, bookmarks or a synced profile. What lets a browser in is
a session cookie, and the only way to get one starts with an SSH login:

1. The launcher keeps a 256-bit key per target in
   `~/.config/webtmux-launch/<target>.json` (0600). It sends it to webtmux as the
   first line of the SSH session's stdin; webtmux reads it from its environment
   (readable only by your uid) and drops it. It is never in a command line, so
   never in `ps`, and never in a log.
2. On a remote target webtmux listens on a **Unix socket** (0600, in a 0700
   directory) and the tunnel forwards to it, so the target's other users cannot
   connect at all. If the target's sshd refuses socket forwarding
   (`AllowStreamLocalForwarding no`), the launcher falls back to
   `127.0.0.1:<port>` there, says so, and remembers it for that target.
3. The launcher opens the browser on a small **login page file** (0600, in a
   0700 directory) that POSTs a **one-time token** to webtmux: an HMAC under the
   key, valid for 60 seconds and redeemable once. Only the file's path is on a
   command line. webtmux exchanges the token for an **HttpOnly,
   SameSite=Strict session cookie** that lasts 30 days.
4. Every page, asset, transfer and WebSocket needs that cookie. On top of it, a
   WebSocket must come from webtmux's own origin (no other site can drive your
   terminal), and a loopback-bound webtmux refuses any Host but
   `127.0.0.1`/`localhost` (no DNS rebinding).

Another browser, or a lost cookie: `webtmux-launch --login <target>` mints a
fresh login from the saved key — no SSH needed. To revoke every session for a
target, delete its `auth_key` from the config file; the next launch makes a new
one.

What this does not defend against: someone who can already act as your user
on this machine (they can read the key file — the same trust as `~/.ssh`), or
root on either machine. One residual, low-risk gap: browsers scope cookies to a
host, not a port, so the cookie is also sent to *other* services on
`127.0.0.1` if your browser is made to visit one from a 127.0.0.1 page — a
concern only if another local user runs a listener on this machine.

### Developing against a local build

Point the launcher at a build directory instead of a release. `make
cross-compile` writes the same filenames a release publishes, so no copy step is
needed:

```bash
make cross-compile
export WEBTMUX_LAUNCH_SOURCE=$PWD/builds
webtmux-launch testbox            # deploys what you just compiled
```

Or bake it in and skip the export entirely:

```bash
make cross-compile
make launcher-dev && ./builds/webtmux-launch testbox
```

Precedence, highest first: `--webtmux-binary <file>` › `--webtmux-source <dir>` ›
`$WEBTMUX_LAUNCH_SOURCE` › the `make launcher-dev` default › the GitHub release.
An invalid configured directory is a **hard error**, never a fallback to
downloading. Each run prints the source, its sha and the build's age — check that
line when a fix "doesn't take" (you may have forgotten `make cross-compile`).

A local source's hash is computed from the same bytes, so it guards against a
truncated read but is **not** an authenticity check like a release's
`SHA256SUMS`. That's why a local source must be configured explicitly and is
never auto-detected.

The end-to-end suite (`make -C webtmux-launch e2e`) stands up a throwaway
sshd+tmux container and tests probe, deploy, tunnel, adopt, split-view,
durability and reconnect against it, offline.

## Architecture

```
Browser                              Go Backend
+------------------+                +------------------+
| xterm.js         |<--WebSocket-->| webtty core      |<--PTY--> tmux
| Lit.js Sidebar   |   (extended)  | tmux controller  |
| Touch Controls   |               |                  |
+------------------+                +------------------+
```

### Extended WebSocket Protocol

WebTmux extends the gotty protocol with tmux-specific message types:

**Client -> Server:**

- `5` / `6` TmuxSelectPane / TmuxSelectWindow — switch pane or window by id
- `7` TmuxSplitPane — split the current pane (h/v)
- `9` TmuxCopyMode — enter/exit copy mode; `B` / `C` scroll up / down in it
- `D` / `I` TmuxNewWindow / TmuxNewSession
- `E` TmuxSwitchSession; `H` TmuxMoveWindow (reorder)
- `F` / `J` TmuxRenameWindow / TmuxRenameSession
- `K` / `L` TmuxKillWindow / TmuxKillSession
- `M` / `N` TmuxLinkWindow / TmuxUnlinkWindow
- `G` TmuxCaptureRequest — a window's screen, for previews and Exposé
- `O` TmuxSavePaneFile; `R` TmuxSaveInfoRequest — save a buffer, and where a save would land
- `P` TmuxSetState — the view profile's UI state (`casBase`: the rev it was built on, see *Saving at the same time*); `Q` TmuxRefresh
- `S` TmuxScrollbackRequest — a window's entire pane buffer, for a download
- `T` / `U` TmuxHistoryInfoRequest / TmuxHistoryAction — scrollback size; set the default, resize, clear
- `V` / `W` TmuxSettingsRequest / TmuxSettingsAction — the tmux settings the link menu shows
- `X` TmuxSetSessionCmds — a session's new-window menu (`@wt_newcmds`)
- `Y` / `Z` TmuxFindRequest / TmuxFindReveal — read a buffer to search it; scroll to and highlight a match
- `a` TmuxReaderRequest — read a buffer for a scrollback reader (or a mark)
- `o` TmuxEditApplications — single changes of this server's applications (*Saving applications*)

**Server -> Client:**

- `N` TmuxStateResult — a state write accepted (new rev) or refused (the stored blob)
- `7` TmuxLayoutUpdate — the full layout JSON; `J` TmuxActivityUpdate — only the activity clocks that moved
- `9` TmuxModeUpdate — copy mode state
- `A` TmuxCaptureData — a window's screen; `B` TmuxError
- `C` / `D` TmuxSaveResult / TmuxSaveInfo
- `E` TmuxScrollbackData — a window's entire pane buffer, base64
- `F` TmuxHistoryInfo — scrollback sizes/usage + the outcome of an action
- `G` TmuxSettings — the tmux settings
- `H` TmuxFindData / `I` TmuxReaderData — a buffer read for find / for a reader

### Launcher: service frame address (item 289)

A private service's front end (`pkg/launch/services.go`) records, per service, the address its frame
last navigated to: a `GET` with `Sec-Fetch-Dest` `iframe` or `document` (and mode `navigate`) that was
answered 2xx with `text/html`. Only the path and query are kept (no cookie, header or ticket), in
memory, until the service is removed or moves to another port. Subresources, scripts, fetches,
non-HTML and error answers are ignored. A frame nested inside the service's own page looks the same
to the front and is recorded too; public services (a raw forward) and in-page `pushState` changes
are not seen.

`GET /_launcher/services/location?name=<service>&t=<token>` answers `{"name":"nb","path":"/book/a.html?x=1"}`
(`path` is `""` before any navigation, always `""` for a public service), `404` for an unknown
service, and `403` without the token like every `/_launcher/` path. The page asks it when the frame
loads (no polling) to show the address in the service tab's bar, keep the bar's back/forward list, and
open the current address.

### Launcher: service ports (item 298)

A private service listens here on the port number it has on the remote machine when that port is
free, else on any free port (a public service keeps its search for a stable port). The re-listen of
the connection ladder keeps a service's address. Each entry of `GET /_launcher/services` carries
`localPort`, `remotePort` (the configured port) and `mismatch` (`true` when they differ; absent
otherwise), so the Services list can say "Port differs: links to <remotePort> won't open" on the row.

The private service's front end rewrites a redirect's `Location` header whose host is `localhost` or
`127.0.0.1` and whose port is a configured service's remote port to that service's local port (path
and query kept; only when that service exists; response bodies are never touched).

### Launcher socket

Through `webtmux-launch` (over SSH), the browser page can join the launcher's connection ladder as
its rung 4, `page-sockets` (item 225; `pkg/launch/pages.go`, `front.go`). Then the page's terminal
sockets recover on the ladder's one back-off, and the page can show what the ladder is doing. The
page talks to the launcher over one WebSocket, the **launcher socket**. It ends at the launcher, not
at webtmux, so it keeps working while the tunnel is down. This section is the contract the page
builds on. Version 1: `hello.ladder` is `1`.

**Who serves it.** Only `webtmux-launch` (`launch.Deps.PageSockets`), and only in its SSH mode with
its own webtmux. Local mode has no front, and adopt mode has no launch key. The iPhone app's
launcher never serves it: `PageSockets` is off whenever `Deps.Ladder` is set, because the app's own
page rungs 4–6 own its pages. With no launcher socket, a request for `__launch` goes to webtmux like
any other request. webtmux answers unknown paths with the index page (200, not 101), so the
WebSocket fails, and that failure tells the page there is no launcher.

**URL.** `ws://<page host>/<url prefix>__launch?t=<token>`. The page builds it the way it builds its
`ws` URL: same host, same prefix. The front routes it by the first bytes of the connection: the
request line `GET <prefix>__launch` followed by `?` or a space. Browsers never send a WebSocket
handshake on a pooled keep-alive connection, so the request line is always the first bytes the front
sees on that TCP connection.

**Sign-in.** Three checks, in this order, and any failure gets a 403 before the upgrade:

- `Host` must be `127.0.0.1:<port>` or `localhost:<port>`, where `<port>` is the browser's port.
- `Origin` must be `http://` followed by one of those two.
- `t` must equal the launch key's page socket token.

The token is `launchauth.Key.PageSocketToken()`: HMAC-SHA256 under the key derived for the purpose
`page-socket`, over `v1`, written as base64url with no padding (43 characters).

- The token is fixed for each target key, so it lives exactly as long as the sign-in key and its
  session.
- webtmux serves the token in `config.js` as `webtmux_launch_token`, under `--launcher-auth`; the
  value is `''` otherwise.
- `config.js` sits behind the session cookie, which is `SameSite=Strict`. A cross-site `<script>`
  include therefore gets the 401 instead of the token, so only a signed-in page can read it.
- The launcher holds the same key, so it checks the token itself.
- It isn't a cookie or a login token, because each of those is signed under a different purpose.

An old remote webtmux serves no token. A page without one doesn't open the launcher socket, and
recovers on its own.

**Messages.** Each message is one WebSocket text message holding one JSON object, with its kind in
`type`. Fields not listed here may appear later; ignore them.

Down (launcher → page):

| `type` | Fields | When |
|---|---|---|
| `hello` | `launcher: "webtmux-launch"`, `ladder: 1`, `page: "<page id>"` | first message, at once on upgrade |
| `state` | `run`, `reason` (the ladder event kind), `phase` (`idle` `checking` `rebuilding` `backoff` `running` `stopped`), `rung` (0 none), `rungName` (`listener` `ssh` `remote` `page-sockets`), `verified`, `rungs` (4), `backoffMs`, `failures`, `cover: {up, text}` | every ladder state; the last one right after `hello` |
| `check` | `runId`, `deadlineMs` | rung 4's check: ping each terminal socket, answer within `deadlineMs` |
| `reconnect` | `runId`, `deadlineMs` | rung 4's rebuild: reopen each terminal socket now, answer when all are open or within `deadlineMs` |

Up (page → launcher):

| `type` | Fields | Meaning |
|---|---|---|
| `checkResult` | `runId`, `ok`, optional `sockets: [{unit, ok, reason?}]`, optional `detail` | the answer to `check` with that `runId` |
| `reconnectResult` | `runId`, `ok`, optional `sockets`, optional `detail` | the answer to `reconnect` with that `runId` |
| `socketClosed` | `unit`, `primary`, `mute` | a terminal socket closed (or was judged mute) |
| `retry` | — | the person pressed Reconnect now |

These are the shapes `ladder-bridge.js` already posts over the app's bridge, plus `mute`, so the
page reuses it with a second transport. When `ok` is false, the launcher logs the failing `sockets`
(`socket <unit> <reason>`).

**Semantics.**

- The page is the owner `launcher` once a valid `hello` arrives within its probe deadline (1 s).
  The page keeps no recovery timer of its own while it is the owner, and reopens sockets only on
  `reconnect`.
- Answers are matched by `type` and `runId`. A late answer, for a run that moved on, is dropped.
  So is a second answer: the first one counts. The page answers only the newest `check` and the
  newest `reconnect`.
- `deadlineMs` is the page's own bound. The launcher waits at most 500 ms longer for the answer
  (2.5 s for a check, 14.5 s for a reconnect), then answers the rung before the ladder's own
  deadline (3 s and 15 s).
- A page that doesn't answer in time, or whose unsent messages pile up (64), is dropped. The launcher
  unregisters it and closes its launcher socket. It doesn't fail the rung: a frozen background tab
  must not hold the ladder in back-off. When it thaws, its launcher socket has ended, so it becomes
  owner `page` and probes again on its next trigger (a page-mode socket open, or the tab becoming
  visible).
- With no pages registered, rung 4 passes. A rebuild asks only the pages whose check failed in that
  run. If the run never checked rung 4 (it rebuilt a lower rung), the rebuild asks every page. One
  page answering `ok: false` fails the rebuild, and the ladder backs off: 1, 2, 4 … 30 s, with the
  page showing `state`'s `backoffMs` and `failures`.
- `socketClosed` starts a run tagged rung 4. A run rebuilding rung 4 absorbs it (the page's own
  reopen closing old sockets), and so does a back-off: the run at its end rebuilds rung 4 anyway.
  `retry` starts a run at once, cutting a back-off short. A page registering counts as the browser
  knocking: a run while running, and a cut back-off no sooner than 2 s after the last run began.
- **The `lp` marker.** While its owner is `launcher`, the page opens its terminal sockets as
  `<prefix>ws?…&lp=<page id>`, using `hello.page`. The front routes such a connection to webtmux
  unchanged but doesn't knock, because the page reports through its launcher socket. Terminal sockets
  without the marker, or with an unregistered id, knock as before. webtmux ignores the extra query
  argument.
- The launcher socket closing (the launcher quit or restarted) means owner `page`.

### Host bridge

An app that shows the page in a web view (the iPhone app, in a `WKWebView`) can tell the
page what layout to use, drive it with named commands and learn its state. The page owns
all state; the app's buttons send commands and draw the state they are sent. The page
never learns a device name: the profile describes capabilities. Code:
`resources/js/host-bridge.js`.

**Service instances** (feature `serviceInstances`, item 292 step 2, still `bridge: 2`). The page's
service items are instances: ids `svcinst:<id>`, one per open view of a registered service. An app that
has not declared support only knows `service:<name>`, so the bridge translates, in one place
(`hostItemRef`, `hostServiceName` in `host-bridge.js`): every item ref sent to it (today
`state.focusedItem`) reads `service:<service name>` (null once the instance is closed), and the command
`openService { name }` also takes `service:<name>`, naming that service's first instance (made when there
is none). An app that takes instances sets the profile field `serviceInstances: true` (or `1`; echoed in
the profile only when set); the page lists `serviceInstances` in `hello.features` whenever it has
services. With the flag the app gets `svcinst:<id>` refs unchanged.
With the flag the state also carries `serviceInstances`: the live instances
`[{ id: 'svcinst:<id>', service, name, order }]` in list order (empty while no launcher answers; absent
without the flag), sent again whenever one opens, closes, is renamed or moves. Two commands take an
`id` from that list: `openServiceInstance { id }` opens and shows that instance (its frame, address and
history are kept while anything else is shown) and `closeServiceInstance { id }` closes it for good (the
service stays registered). A third, `stepAsideServiceInstance { id }`, is the page's own bar × for the app's
×: it hides the shown instance and moves the pane on as closing a Recents tab does, while the instance, its
frame, history, Last used and Exposé entries stay (only `closeServiceInstance` removes it). All three answer
`false` for an unknown id, a ref of another kind, or without the flag; `stepAsideServiceInstance` also
answers `false` for an instance that is not shown. `servicePreview { instance: 'svcinst:<id>', image }` (item 354c) hands the page the app's own snapshot of an instance's view as that instance's preview (Pinned, Exposé, Last used tiles): `image` is a jpeg or png data URL of at most 60 KB; it answers `false` for an unknown instance (shown or not), another kind of ref, a bad image, an unchanged picture or without the flag. `openService { name }` with `service:<name>` stays as it was.
With the flag, the `openService` message the page posts also carries `instance: 'svcinst:<id>'`, the
instance being shown (absent for an older host), and while a service is shown in the app's region
`state.focusedItem` is that `svcinst:<id>` (the page draws no cover then, so the focused terminal is still
the window; an older host keeps `service:<name>` / the window as before). Each `state.services` entry
also carries `remotePort` and `localPort` when the launcher reports them (item 298), for the app's port map.

**View profile** (feature `viewProfile`, always present, still `bridge: 2`).
`hello.viewProfile` is `{ platform, name, key }`: which saved view profile the page reads and
writes (see *View profiles*). A hosted page is always on the `iphone` platform, so the app
needs no change to get its own arrangement; `name` is `default` unless the user picked
another (or the host's init sets `viewProfile: { name }`). It is not the layout `profile`
above: that stays `hello.profile`.

**Which app runs in the focused terminal** (feature `paneApp`). The server reads the foreground
process of the active pane's tty (`/proc` on Linux, one `ps -t` elsewhere), unwraps `docker run/exec`,
`ssh host cmd`, `sudo`, `sh -c`, `env`/`nice`/`timeout`, `npx`/`uvx`, `python script.py` and the like, and
sends the page only `activePaneApp: { key, label }` (never an argv). The page's state carries it as
`activeApp: { key, label }`; absent when the server is older. Rules, in order (first match wins), then
built-in recognition: **this server's rules** in `~/.config/webtmux/settings.json` (or
`$WEBTMUX_SETTINGS_FILE`; `$WEBTMUX_SEQUENCES_FILE` still works; a `sequences.json` beside an absent
`settings.json` is read and migrated at the next write; the same file holds `services`, whose live copy is
`@wt_services`, and per application the `prose` override, below), key `appRules`: `{"appRules":[{"match":"^ssh .*prod","key":"ssh-prod","label":"prod"}]}`
(`match` is a Go/RE2 regular expression on the argv joined by spaces, tried at every unwrapping level; the
tmux option `@wt_app_rules` is only the live copy), then **the app's layer**, passed with the command
`setAppRules({ scope: 'app', rules })` (kept per connection, re-sent on reconnect). `setAppRules(rules)` or
`{ scope: 'server', rules }` replaces this server's rules (needs `-w`); a bad expression is refused with the
reason as a tmux error. `activeApp.gen` (feature `appTrace`) is a counter that rises when the command line
changes; it says nothing about the line (not even a hash).

*When the process table cannot see the pane* (item 279). webtmux in a container (its own PID namespace,
as `scripts/webtmux-docker` runs it) cannot read the host's processes, and a program started with
`docker exec -it`/`docker run -it` is a docker CLI in the foreground even on the host. So recognition
takes, in order: the command line from `/proc` or `ps` when it is the pane's (its program must be the one
tmux names in `#{pane_current_command}`; a container's own `/proc` or `pts/N` names other processes and is
refused); else `#{pane_current_command}` itself when it is not a wrapper (docker, podman, kubectl, ssh,
mosh, sudo, env, nice, timeout, npx, uvx, node, python, ...: `vim`, `htop`, `claude` are named directly);
else the **pane title** a program set with OSC 0/2, which tmux reads on the host and which passes through
docker and ssh: Claude Code's (a mark and a space, `✳ Claude Code` / `✳ <topic>`, `◐`/`◑` while busy,
or containing `Claude Code`) gives `claude`, Vim's `… - VIM`, Neovim's `… - Nvim`, Gemini CLI's `Gemini - …`;
else the wrapper's own name. The title is the cross-container signal: with a webtmux in a container, a
`docker exec … claude` is recognised only by its title (a program that sets none stays `docker`; a rule
on the command line cannot see past the name there). A person's rule matching the name itself still wins
over the title. The title rules are matched by tmux too (a `#{m:…}` format in the `wt-panes`
subscription), so a program setting its title refreshes the layout only when the recognised key changes,
never per spinner frame. `activePaneApp.source` (and the state's `activeApp.source`, and the trace's
`source`) says which signal answered: `proc`, `ps`, `name` (tmux's command name) or `pane_title` (the
trace's result then has `via: 'title'`). The server logs `app: <key> via <source> (pane %N)` when either
changes: never the command line or the title.

**Applications and groups** (feature `sequenceGroups`, item 232). The same file holds `applications`
(`[{ key, name, match: [regex…], groups: [...] }]`) and `seqGroups` (the app's groups, kept as written).
The recognition rules are derived from the applications (one per pattern, the name as the label, in
application order) and `appRules` is rewritten as their mirror on every write, so an older webtmux and
`@wt_app_rules` keep working; a file with only `appRules` is read as applications (one per key, patterns
in rule order) and written in the new shape at the next write. `setAppRules` writes through to the
applications (their groups kept). The page's state carries `sequenceGroups: { applications, groups }`
(`groups` absent until written), and `setSequenceGroups({ groups, applications })` replaces both (needs
`-w`; 64 KB, 200 groups, 200 applications, 500 patterns in all; a bad pattern is refused with the reason).

**Applications** (item 302). Settings > Applications on the desktop (the 🖱 menu's *Applications…*) is one
place to manage them: the built-in recognised applications (Claude, Codex, Gemini, Vim, Neovim, Shell, SSH:
marked, not deletable) and your own (add, rename, delete), the running one marked. For each: how it is
recognised (patterns, one per line, with a test against the current command line; needs `-w`), its sequence
groups (on/off and order, over this machine's `seqGroups`), suggestions in Compose, and **Always
monospace**. All of it is this server's layer above. A built-in given a setting is stored as an entry with
its key and no patterns.

*Saving applications.* Each change is sent as that change, never as the layer (`TmuxEditApplications`,
`o`, needs `-w`: `{"edits":[{"op","key",…}]}`, `pkg/tmux/appedit.go`) and applied to what the file holds
then, so two quick changes, or two devices, never replace each other. The ops: `add` (`name`), `delete`,
`name` (`""` removes it), `match`, `group` (`id`, `on`), `order` (`ids`), `move` (`id`, `by` ±1),
`suggestions` (`on`), `prose` (`"mono"` | `"follow"`). A change of an application without an entry makes
one only with `create: true` (a built-in or the running one), so a delete wins. Writes of the settings file
are ordered between webtmux processes by lock files beside it. `setSequenceGroups` (a host's sequence
editor) still replaces the whole layer.

*Prose text* (the prose font) has **one switch**: on by default (🖱 menu, ⋯ tools *Aa*, ⌃⌥T, `?prose=0/1`);
off is monospace everywhere, whatever any application says. With it on, the focused pane's application
decides: one with `"prose": "mono"` (or `false`) in the file is always monospace, over the prose-program
exception of the screen gate; absent, it follows the switch. (A pane without recognition goes by tmux's
command name.) There is no per-application "on". Stored choices: an explicit stored `mono` stays off, a
stored `smart` stays on; the old default stored nothing, so nothing stored now reads as on. In a
`setSequenceGroups` write an application's `prose` left out keeps what the file holds, `null` or `"follow"`
removes it; a write without `groups` leaves `seqGroups` as it is (never written stays never written).

**The match trace** (feature `appTrace`, item 232). The command `appTrace({ id, mine, server? })` asks the
server for the focused terminal's command line and how recognition read it: one level per line tried (the
full line, then after each wrapper peeled, at most five, each cut to 4 KB), the winning pattern and every
draft pattern's match span (runes) at each level, a draft that does not compile as an error in place, and
the result (`{ key, label, via: 'rule' | 'builtin' | 'default', level, ruleRef }`). `mine` is the host's
applications as its editor holds them (drafts included), `server` (optional) replaces this server's for that
one answer. The answer is posted once as `{ type: 'appTrace', id, trace }` (or `{ type: 'appTrace', id,
error }`) and kept nowhere. **It is the only thing that carries a command line**: the server reads the argv
fresh for it, sends it only to the connection that asked, never in the layout or the state, and never logs
it; a server without `-w` refuses the request (a command line can hold a secret). The page itself never asks.

**This server's key sequences** (feature `serverSequences`). One layer of sequences and groups shared by every
device that connects, kept in the same file under the keys `sequences` and `groups` (other keys, `appRules`
included, are preserved). The page's state carries it as `serverSequences: { sequences, groups }` (the
app's own JSON; absent when none are saved), at hello and whenever it changes, and every connected client
sees an edit on its next layout push. `setServerSequences({ sequences, groups })` replaces the layer (needs
`-w`; at most 64 KB, 500 sequences, 200 groups).

**Hosted, the page's edges take the terminal's colour.** With the host's handler the
page marks itself (`html[data-wt-hosted]`) and its background — what shows in the
host's insets, beside a blocked rectangle or over a home indicator — is the terminal's
background colour, not the toolbar's blue.

**Inert without the host.** The bridge starts only when
`window.webkit.messageHandlers.webtmuxHost` exists and has a `postMessage` function, which
only a native host can register. Otherwise nothing is installed, no global is defined and
the page is exactly as before: no URL, storage key or server option turns it on.

**Version 1**, and **version 2**, which adds input (the `key`, `text` and `paste` commands,
the `hostInput` profile field and the `inputTarget` state field; see *Input*) and changes
nothing version 1 defined. This page says `bridge: 2`.

- **App → page, before load:** a user script at document start sets
  `window.__webtmuxHostInit = { v: 1, profile: {…} }`. Optional: without it the profile is
  the default one.
- **Page → app:** `window.webkit.messageHandlers.webtmuxHost.postMessage(msg)`, three shapes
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
    `landing-hold.js`, so the first window drawn is the expected one): `{ "type": "ready", "t": 2310 }` (`t` is ms
    since the navigation started). This is the positive signal that terminal content is on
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
    (the `lastUsedStep` command; see *Last used as a quick flip*), `panelFull` (the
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
  `window.webtmuxHost`:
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

**State fields.** `copyMode` (the focused pane is in tmux copy mode), `bufferCount` (copy
buffers holding something), `sidebarOpen`, `toolsOpen` (the ⋯ tools are out), `previewCount`
(pinned windows), `previewHidden` (the pinned windows are hidden), `link` (`live`, `slow` or `lost`: the status
gear's connection state), `panel` (what the panel region shows: `null` with no region in
the profile, `none` for a region showing nothing, else `sidebar`, `preview` or `expose`),
`reconnecting` (feature `reconnect`: a terminal's socket is being opened or retried — the
page is working on it; `link` says `lost` for a closed socket meanwhile, as it always did, so
a host draws reconnecting when this is `true` and red only for `lost` with this `false`),
`landing` (feature `landing`; item 319): `true` from the moment a socket closes or a reconnect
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

**Profile fields.**

| Field | Values | Default | Effect |
|---|---|---|---|
| `toolbar` | `full`, `recents` | `full` | `recents`: the toolbar row is the recents strip; the tools always open in the tray under it |
| `hostControls` | any of `status`, `tools`, `mode`, `sidebar`, `expose`, `pinned` | `[]` | hides those page controls (status gear, ⋯, NORMAL/COPY, sidebar toggle; with feature `viewControls`, the tools tray's Exposé button and its show/hide Pinned toggle, the tools whose `hostControl` names them — the chords and the `tools.expose` / `tools.togglePreview` settings actions stay); one not named stays |
| `insets` | `{ top, right, bottom, left }` in CSS px | all `0` | the page's chrome keeps inside them (`--wt-host-inset-*`) |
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
**Reconnect now**. It is shown alone like a tool's form (*Forms alone* below): wholly on
screen, hung from the toolbar row's right end where the screen is wide and a sheet along
the bottom where it is narrow, a header with ×; closing it any way closes the status
(`statusOpen` false). The tmux server's settings are not in it: they are the settings
registry's `tmux` group (the host's Settings); the rename hook's per-window opt-ins are only
in the desktop menu. With ⋯ hidden or `toolbar: 'recents'`, the tools hang in the tray under
the toolbar.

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

**Driven mode and the connection ladder** (feature `ladder`; `ladder-bridge.js`, `link-driven.js`).
A host that runs the connection ladder (`pkg/launch/ladder`) puts `driven: true` in
`__webtmuxHostInit`. The page then recovers nothing itself: a closed socket stays closed and
is reported as `{ type: 'socketClosed', unit, primary }`, its own retry timer, network and wake
bursts and revive are off, and the `reconnect` command answers `false`. The announce says
`driven: true` and lists `ladder`. The host asks with `window.webtmuxHost.hello(runId)`,
`check(runId, deadlineMs)` and `reconnect(runId, deadlineMs)`; each returns `true` and the page
posts its answer tagged with the same run id (a newer run of the same kind supersedes the older,
which never answers): `helloResult { webtmux, bridge, docId, driven, sockets }`, `checkResult
{ ok, sockets: [{ unit, primary, ok, rttMs | reason }] }` (each open socket pings and must be
answered within the deadline; one not open fails at once as `closed` or `connecting`) and
`reconnectResult { ok, sockets }` (every socket reopened now; ok when all are open). Keys typed
while a socket is down are kept (256 at most) and sent once it opens, each once and never
replayed. Without `driven` (a hosted page that is not driven, and the desktop page) nothing
changes: the page keeps its own reconnect.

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
  background fills it and the panel's content keeps above it (`--wt-panel-pad-bottom`), so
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
  shared state in tmux (`@wt_state`, which every other browser reads) or to this tab's
  storage. When the region goes, each panel is exactly as it was when the region came.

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

**Prose text** (feature `proseText`, still `bridge: 2`; items 278, 302). The profile
field `proseText: true` is the host's one prose switch (anything else is off, and the
page echoes the field): it turns Prose text on, with Markdown marks; off is monospace everywhere. Under
a host nothing but this field turns Smart on (not the stored choice, `?prose=` or the chord), and the
page's own settings for it stay hidden. An application set to Always monospace stays monospace under a
host too. Selected rows and copy mode stay prose (item 301). The state field `prose` (`'on'` | `'off'`)
says whether the focused terminal's prose layer is drawing; a state message follows when it changes.
Code: `resources/js/prose-mode.js` (`setHost`), `prose-layer.js`, `applications.js` (`monoOverride`).

**Applications for the host** (feature `applicationsSettings`, still `bridge: 2`; item 302). With the
profile field `applicationsSettings: true` the state carries `applications`, the list the desktop shows,
in its order (built-ins, then the file's own, then the running one if it is neither):
`[{ key, name, builtin, inFile, match: [string], groups: [id], suggestions, prose: 'follow' | 'mono',
running }]`. It describes **this server's** layer (an app's own layer is not in it). The command
`setApplicationProse({ key, prose: 'follow' | 'mono' })` sets one application's override (a write; true
when sent; the change comes back in the state); a built-in or running application without an entry gets
one. `editApplications({ edits })` sends single changes (add, rename, delete, patterns, groups,
suggestions; *Saving applications*, above). Without the field there is no `applications` and both commands
are refused. `setSequenceGroups` still replaces the layer (`prose` in it: `'mono'`/`false` sets,
`null`/`'follow'` removes, left out keeps).

**Two-finger swipes** (feature `twoFingerSwipe`, still `bridge: 2`). Turned on by the profile
field `twoFingerSwipe: true` (the host's Settings switch; anything else is off, and the page
echoes the field). One finger is untouched: a vertical drag scrolls, a tap clicks, a hold
selects. Two fingers that travel together make a swipe: the direction locks 2:1 within the
first 12 px (a diagonal is nothing), and it acts after 60 px or a flick; one step is a third of
the terminal's height (vertical) or width (horizontal). A pinch stays a pinch, and a window
bigger than the screen still pans (its crop), so the swipe does not take those. Code:
`resources/js/two-finger-swipe.js` (pure), `TerminalUnit._swipeFeedMove`, `SplitManager.requestSwipe`.

- *Vertical* is the page's own feed of the current session's windows, in tmux's next/previous
  order (up is next): each window passed shows its capture over the held terminal, the real
  window is selected once the fingers have lifted and the strip rests (a cancelled gesture
  selects nothing), and at the first or last window the terminal is pulled a little and
  springs back, selecting nothing.
- *Horizontal* is reported, because the host owns the options around the terminal and the
  pose they sit in: `{ type: 'swipe', dir: 'left' | 'right', where: 'terminal' | 'panel' }`
  (`dir` is the way the fingers moved; one message per swipe, one step). `where` is the
  terminal the swipe began on, or the panel (the profile's `panelRegion`, or a full-screen
  panel being open).
- *`command('windowStep', { dir: 'next' | 'prev' })`* is the host's answer for the terminal
  half of a split: the focused terminal steps its window as the feed does (at an end it bounces
  and answers `false`). `true` when it moved.
- *`command('windowSwipe', { dir: 'next' | 'prev' })`* is for the host's own arrow buttons
  (the iPhone app's band, worklist item 144): the focused terminal's feed moves one window
  exactly as a vertical swipe does: the same strip of captures, released as a flick that
  settles one window on (`stepFling`), the real window selected when it rests. A press while
  the strip still moves steps on from the window it is heading to. At an end it bounces and
  answers `false`. Not tied to the profile's `twoFingerSwipe` switch. Listed in
  `hello.commands`; the host shows its arrows only then. Code: `TerminalUnit.swipeWindow`,
  `SplitManager.hostWindowSwipe`.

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
- The simplest host use (the iPhone app since 2026-11-17): every tap of its button is a
  flip, `{ back: 1, seq }` followed at once by `{ commit: true, seq }`, so two quick taps
  flip and flip back; the previews are the *Last used* overlay opened with `setLastUsed`
  (it stays open until a pick, Escape, the scrim or `setLastUsed(false)`). The steps
  (`back: n`, `'next'`) stay for hosts that use them.
- `lastUsedOpen` follows the picker as it follows the overlay.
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
- *Leaving the field* (hosted, `html[data-wt-hosted]`): Enter in Exposé's filter picks the
  cursor's (or the first) tile as before and leaves the field — also with no tile to pick;
  Escape clears a filter and leaves the field in one press (then, empty, it hands the keys
  back as before). In the windows sidebar Enter accepts the window as before and hands the
  keyboard back to the terminal; Escape with a type-ahead filter clears it and hands the
  keyboard back. So `inputTarget` goes to `terminal` and the host restores its layout.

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
  the page sets `--wt-host-inset-*` to the terminal area's distances from the edges while a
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

**Input** (version 2). For an app that supplies its own keyboard: a key row, a terminal
keyboard, a hardware keyboard, or the system keyboard through a native input view. The app
sends logical keys and text; the page's terminal encodes them for the modes the program in
the pane has set, so the app never sends escape bytes. Code: `resources/js/host-input.js`.
An app knows a page takes input when `hello.commands` has `key`, `text` and `paste`.

- *`command('key', { key, ctrl, alt, shift, meta, repeat })`.* `key` is a DOM key name
  (`KeyboardEvent.key`): `Escape`, `Tab`, `Enter`, `Backspace`, `Delete`, `Insert`, `Home`,
  `End`, `PageUp`, `PageDown`, `ArrowUp`, `ArrowDown`, `ArrowLeft`, `ArrowRight`, `F1`–`F12`,
  or one character (`c`, `%`, `" "` for Space, `é`). The flags are `true` or absent. A
  character and Shift agree as on a keyboard: `{ key: 'b', shift: true }` is `B`, and `%` is
  sent with Shift (a US layout's keys). The key is delivered as the browser delivers a real
  key to the focused view's terminal — a keydown, a keypress for a character typed without
  Ctrl, Alt or Meta, a keyup, then the release of each modifier — so the page's own chords
  (the ⌃⌥ family, matched by physical key), copy-mode and reader keys, and xterm's encoding
  all apply as for a key typed on a keyboard. `true` when a view took it (whether or not a
  program reacts); `false` for an unknown name, F13 and up, a lone modifier, a control
  character, a character outside the Basic Multilingual Plane (send those as `text`), no
  view, or before the page is up. Where xterm encodes nothing although terminals send
  something, a live terminal gets those bytes instead: Ctrl-^ (`0x1e`), Ctrl-/ (`0x1f`),
  Ctrl-? (`0x7f`), Ctrl-2 (`0x00`), and Alt with a character as Esc then the character (xterm
  drops it where the browser reports a Mac, as an iPad does). Not distinguishable, as from a
  keyboard in this page (xterm.js 6.0 has no extended key reporting): Shift-Enter and
  Ctrl-Enter are Enter, Ctrl-Tab is Tab; Shift-Page Up/Down scroll nothing and send nothing.
  Alt-←/→ is Ctrl-←/→ on Linux and Windows clients and Esc b / Esc f on Apple ones
  (`arrow-keys.js`).
- *`command('text', string)`* types the string into the focused terminal through xterm's
  input, as typing (dictation, the system keyboard): in copy mode the arbiter decides, as for
  keys; a read-only server refuses it. Never wrapped as a paste. `true` when typed; `false`
  for a non-string or empty one, with a reader focused (it takes no input), or read-only.
- *`command('paste', string)`* pastes into the focused pane by the page's paste rules (out of
  copy mode first, refused read-only, the clipboard list told) and through xterm's paste:
  wrapped in `ESC [200~` … `ESC [201~` when the program asked for bracketed paste, line ends
  sent as CR. `true` when pasted.
- *`hostInput: true`* (profile): the app supplies the keyboard. The page's phone-keyboard
  follower (`keyboard-follow.js`) stops panning the page, the bottom bar
  (`components/mobile-controls.js`) stays hidden even when this browser picked it, and the
  terminals do not take keyboard focus by themselves: the page's own focus calls (on load, on
  reconnect, after a sidebar pick, when the find bar or a rename closes) take the keyboard
  off the field or panel that had it instead, and xterm's input carries `inputmode="none"`,
  so a tap that focuses it raises no web view keyboard. Keys still go to the focused view:
  `key`, `text` and `paste` need no DOM focus, and the focused view's cursor is drawn as
  focused (the block, blinking as configured) while `inputTarget` is `terminal`, xterm's
  unfocused outline while a field has the keyboard. Without the field, or with `false`, all of
  this is as before; `setProfile` switches it both ways with no reload. Since `setProfile`
  replaces the whole profile, send `hostInput: true` in every profile while the app owns
  input.
- *`inputTarget`* (state): `field` while the keyboard is in a text field of the page (an
  input that takes text, a textarea, contenteditable: the find field, a rename, a dialog's
  box) or in the windows sidebar or its clipboard and marks, which run their own keyboard
  browse and type-ahead filter; `terminal` while a terminal or reader view is the focused
  view (under `hostInput` its input need not have DOM focus); `none` before there is one. A
  button that kept focus after a tap is not a field. Sent as a state message when focus
  moves, at most one per frame like every field. On `field` the app yields and lets the web
  view take the system keyboard; on `terminal` it takes input back. A desktop-wide page
  opens with the sidebar, which has the keyboard: `field` until it closes.
- *`keyPanel`* (state, item 295): `sidebar` or `lastUsed` while the focus is in that keyboard
  panel and not in a text field of it, else `null`. Sent as a state message when focus moves.
  The app uses it to decide where its ring goes. Present only on a page that has the
  `viewKeys` feature.
- *`view.keys`* (feature `viewKeys`, item 295): `terminal`, `sidebar`, `lastUsed` or `none`,
  where the keys go, as the app decides it. Under `hostInput` the page has no focus of its own to
  read, so it draws the same ring (`resources/js/focus-ring.js`) on the focused view or the
  named panel and on nothing else. A view without `keys` draws no ring.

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

**Pinned bar placement** (feature `pinsMode`, still `bridge: 2`). The docked pinned bar has
the windows sidebar's float|mount choice. *Mount* (the default, as before) reserves a strip
of the window, so every terminal and tmux window resizes when the bar is shown or hidden;
*float* draws the bar over the terminals (translucent, above the host's insets and
`--wt-panel-pad-bottom`), which keep their size. The user's choice is the setting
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

**Settings** (feature `settings`, still `bridge: 2`). For an app that draws the page's
options natively (a settings dialogue): it reads every option, changes any of them, and hears
of every change, by any route. Code: `resources/js/settings-registry.js` (the registry) and
`resources/js/settings/<group>.js` (each group's options). The page's own controls change an
option through the same registry, so a press on the page's button and `setSetting` with the
same value are the same write and the same message.

- *Discovery.* `hello.features` has `settings`, and `hello.commands` ends with `setSetting`,
  `runAction`. A page without them has no registry: draw nothing for it.
- *`getSettings()`* on `window.webtmuxHost` returns a copy of
  `{ rev, current, groups: [{ id, label }], entries: [...] }`, values read at that moment
  (`null` before the page is up). `rev` goes up by one each time the content changes.
  `current` is the group of the element in front: `expose` while Exposé is open, `sidebar`
  while the windows sidebar is open, `preview` while the pinned windows are the panel region's
  panel or while the pinned bar (or the full-screen pinned grid) is on screen, else
  `terminal`; open the dialogue on it.
- *The `settings` message*, `{ "type": "settings", "settings": { …the same object… } }`, right
  after `hello`, then whenever the object changes by any route (the page's own controls,
  another browser on the same tmux server, tmux, a command): at most one per animation frame
  with the state message's scheduler, never one equal to the last one sent, never before
  `hello`.
- *`command('setSetting', { id, value })`* changes one option: `true` when the value is
  allowed and written (also when it equals the current one); `false` for an unknown id, an
  action, a value not allowed for the entry, an entry with `applies: false`, a write the page
  refuses (a `shared` or `tmux` option on a read-only server), or before the page is up. The
  message with the new value follows on the next frame.
- *`command('runAction', id)`* (the id as the second argument, or `{ id }`) runs an action as
  the page's own button would (one that asks first asks in the page): `true` when it ran,
  `false` for an unknown id, an entry that is not an action, or one with `applies: false`. An
  action with `options` (as a choice has) also takes `command('runAction', { id, value })`
  with one of their values; without a value it lets the user choose in the page; any other
  value answers `false`.
- *`hostSettings`* (profile): the groups the app draws itself. The page stops drawing those
  groups' settings, except entries with `inView: true`, which it keeps in the element. Unknown
  ids are dropped; the applied profile keeps the known ones once each, in `groups` order. Left
  out (or `[]`, the default), every control is drawn as before. Since `setProfile` replaces
  the whole profile, send it in every profile while the app draws the settings.
- *An entry*: `id` (`<group>.<name>`, stable), `group`, `label`, `help` (optional, one
  sentence), `kind`, `value` (`null` for an action), `scope` (`shared`: every browser on this
  tmux server; `device`: this browser only; `tmux`: a tmux option), `applies` (with `reason`
  when `false`: the option has no effect now), `inView`, and by kind:

  | `kind` | `value` | Fields |
  |---|---|---|
  | `toggle` | `true` / `false` | — |
  | `choice` | one of `options[].value` (a string, a number or a boolean; compared exactly) | `options: [{ value, label }]`, in display order |
  | `range` | a number in `[min, max]`, on `step` from `min` | `min`, `max`, `step`, `unit` (each optional) |
  | `text` | a string of at most `maxLength` | `placeholder`, `maxLength` (optional) |
  | `action` | `null` | `options: [{ value, label }]` when it takes a value (run with `runAction`) |

  Optional on any entry: `symbol`, a system symbol name (Apple's SF Symbols) a native host may
  draw beside the label (ignore a name your system does not have; it can change with the state).
  Optional on an action that shows and hides something: `on`, `true` while it is shown (a
  native menu marks the item; running the action again hides it). Optional on an action:
  `hostControl`, the `hostControls` name of a host button that stands for it (`expose`,
  `pinned`: a host showing that button may leave the entry out of its menu), and
  `hostHandles`, the name of a host capability under which the host does it natively
  (`hostFind` for `tools.find`).
- *Handled by the host* (feature `hostHandles`): when the profile has an entry's
  `hostHandles` capability — its own flag (`hostFind: true`, see *Find*) or the name in the
  profile's `hostHandles` array (unknown names dropped) — running that action, from the host
  (`runAction`) or from the page's own controls and chords (⌃⌥S for find), opens nothing in
  the page: `tools.find` calls `splitManager.requestFind()`, which asks the host
  (`{ "type": "find" }`), and only if that answers false opens the page's field; an entry
  without its own way posts `{ "type": "hostTool", "id", "handle" }` (with `value` when one
  was given). Neither the find field nor the tray opens by any route while the host finds.
  Optional on an option: `on`, `true` for the current choice (a native menu ticks it).

  An entry can come and go: one that only makes sense while something is on screen
  (`tools.pinnedBar`) is left out of the object while it is not, and `setSetting` /
  `runAction` answer `false` for it then. Draw what each message lists.

  Ignore an entry of a kind you do not know and fields you do not know. `options`, `min` and
  `max` can change from one message to the next (a limit that follows the window's size, a
  list probed in this browser): draw from the latest.
- *Exposé* (group `expose`): `expose.statusFilter` (Show: `all`, `working`, `background`,
  `attention`, `idle`), `expose.searchBuffers` (Search: `false` names, `true` names
  and output), `expose.grid` (`2` or `3`, the N of N×N; `3` is labelled "3×3 (adaptive)" and
  lays out 2×2 in a phone-sized box and 3×2 or 2×3 in half the window, see *Windows Mosaic*), `expose.sort` (`session`, `recent`);
  all `shared`; none is `inView` (Show was, until the compact header). Exposé draws a compact
  header — one row: the filter field, the count and an options button (`id`/`part`
  `expose-options`, named "Exposé options") — in a panel region, in a box under 600 px high or
  700 px wide, on a coarse primary pointer, and with `expose` in `hostSettings`; Show, Search,
  Grid and Sort are not drawn in it, nor the key hints. Without `expose` in `hostSettings` the
  button opens an in-page sheet with the four options (the same controls, through the same
  registry). With it, the button posts `{ "type": "openSettings", "group": "expose" }` and
  opens nothing in the page: open your settings on the Exposé group, Show included. The filter
  is a text field: a tap on it puts the keyboard
  there (`inputTarget: field`), so the app hands over the system keyboard, as for the find
  field. Typed text the app sends with `command('text', …)` still goes to the terminal, as
  *Input* says; `command('key', …)` reaches the filter once Exposé has been tapped, as a real
  key would.
- *Sidebar* (group `sidebar`): `sidebar.tree` (what the panel lists: `session`, `all`),
  `sidebar.overlay` (`float`, `mount`), `sidebar.pinned` (`pin`, `auto`), all `shared`;
  `sidebar.bottomBar` (where this browser keeps the window list: `side`, `bottom`; `device`);
  the action `sidebar.newSession` (the + at the end of the session list). `sidebar.overlay`
  and `sidebar.pinned` have `applies: false` in the panel region ("The sidebar fills the panel
  beside the terminals") and under `sidebar: 'floating'` ("Always floats on this screen",
  "Always hides after a pick on this screen"); the page does not draw those two switches then.
  With `sidebar` in `hostSettings` none of the four switches is drawn, nor, on touch, the
  ⌃⌥W hint; the session tabs, window rows, filter, marks and buffers stay.
- *Pinned* (group `preview`): `preview.edge` ("Pinned bar position", where the bar docks:
  `top`, `bottom`, `left`, `right`; the value the bar's dock buttons and its touch ⋯ write), `preview.placement` ("Pinned bar placement": `float`, `mount`; see *Pinned bar placement*), `preview.hidden` (toggle; the windows are kept), `preview.barSize` (a range in px:
  the bar's height docked top or bottom, its width left or right; `min` 80, `max` three
  quarters of the window along that axis, so both change with the edge and the window),
  `preview.corner` (where the next window floated out of the bar goes: `tl`, `tr`, `bl`, `br`);
  all `shared`. `preview.edge` and `preview.barSize` have `applies: false` while the pinned windows
  are the panel region's panel ("Shown as a grid in the panel"). With `preview` in `hostSettings`
  the bar's dock and hide buttons are not drawn; the resize grip, each tile's own buttons
  (to a corner, back to the bar, unpin) and, on a touch screen, the bar's ⋯ (move, reset the
  size, hide) stay.
- *Terminal* (group `terminal`): `terminal.mouseMode` and `terminal.scrollMode` (who gets a
  click+drag and the wheel: `app`, `buffer`, `adaptive-mode`, `adaptive-probe`; `shared`);
  `terminal.theme` (`soft`, `light`, `classic`), `terminal.fontSize` (8–32 px),
  `terminal.fontWeight` (`regular`, `light`), `terminal.letterSpacing` (0–2 px, step 0.5),
  `terminal.fontFamily` (`''` Default, `system`, then each monospaced face installed in this
  browser — the list grows while the page probes, so its `options` change — and `custom`,
  labelled "Other…", always offered) and its sub-control `terminal.fontCustom` ("Font name"; `text`, at most 80: names any face;
  entry field `parent: 'terminal.fontFamily'`, listed in the snapshot only while Other is the Font choice, drawn indented right under it) — all `device`, this
  browser only; `terminal.webgl` (toggle, `shared`; read when a terminal starts, so it takes
  effect when the page reloads); then the section *Scrollback* (entries carry `section: 'Scrollback'`; a host draws a heading for
  a run of entries with the same `section`): the action `terminal.scrollbackWindow` (*This window's scrollback…*, `scope: 'tmux'`, `opensForm: true`: it shows the
  window's size, fill, resize and clear form alone, so a host closes its settings to let it show; `on` while shown; its `help`
  says how full the window is), `terminal.historyLimit` (range 0–1,000,000 `lines`: what new windows get, `set-option -g
  history-limit`; `scope: 'tmux'`) and the action `terminal.persistHistory` (also writes that default into the tmux config
  file). Picking `custom` in `terminal.fontFamily` keeps the face
  in use and shows `terminal.fontCustom`, where a new one is named; picking anything else hides it. An entry may
  carry `parent` (the id of the entry it is a sub-control of) and a page-side `visibleWhen` (false: left out of the snapshot; get and set still work). With `terminal` in `hostSettings` the
  toolbar's "Mouse capture & text" tool, which holds only these, is not drawn.
- *tmux* (group `tmux`, scope `tmux`: one answer for the whole tmux server): `tmux.statusLine`,
  `tmux.clipboard` (a program's copy reaches this browser: `set-clipboard`),
  `tmux.renameForward` (the `after-rename-window` hook; `applies: false` until a rename
  command exists), the history default is under *Terminal* (`terminal.historyLimit`). The page does not store these; it asks tmux. So `setSetting`
  answers `true` when the command was **sent**, and the new value arrives in a later `settings`
  message, when tmux replies; a change tmux refuses leaves the old value. Until tmux has
  answered, and while a change is awaiting its reply, the entries have `value: null` (before
  the first answer) and `applies: false` ("Waiting for tmux"); on a read-only server
  `applies: false` ("Read-only server"). tmux tells nobody when an option changes, so while
  the settings are read by a host the page asks tmux again every 5 seconds: a change made
  from a terminal arrives within about that. With `tmux` in `hostSettings` the status menu
  keeps its connection details and the per-window rename rows but not the three tmux rows,
  and the scrollback form has no "New windows" rows; a host that draws the status button
  gets the connection-only status menu (above). Each of the three toggles' `help` says it
  changes the tmux server for every attached client. The per-window opt-ins are not entries
  (the registry has no list of toggles).
- *Toolbar* (group `toolbar`): `toolbar.recentMax` (how many recent tabs the strip keeps, 1–20),
  `toolbar.recentShowSession` and `toolbar.recentTrimName` (the tabs' and pinned tiles' labels),
  `toolbar.showBuild` (the build chip, until now only ⌃⌥B), `toolbar.saveDir` (`text`: the
  directory a relative save path lands in when webtmux shares none with tmux; empty asks); all
  `shared`. With `toolbar` in `hostSettings` the recents menu shows only *Clear the strip…*.
- *View profile* (group `profile`): `profile.name` (`choice`: the profile names this platform has
  used, `default` first, the current one always listed; setting another name stores it and
  restarts the page on it) and `profile.create` (`text`, up to 24 characters, always reads
  empty; a name is cleaned, one that leaves nothing is refused; the new profile copies the
  one in use); both `device`, and `applies: false` ("Set in the page address") when the page
  was opened with `?viewProfile=`. With `profile` in `hostSettings` the page's own block is not drawn.
- *Tools* (group `tools`, actions only, for a native tools menu): `tools.shortcuts`,
  `tools.find` (the find field; `hostHandles: 'hostFind'`), `tools.split` (`options`: `row`,
  `col`, and once the page is split `rowSpan`, `colSpan`; without a value it opens the
  page's chooser), `tools.expose` (`hostControl: 'expose'`), `tools.reader`, `tools.saveBuffer`
  (Save Buffer…), `tools.transfer` (Transfer Files…) (each opens its form;
  the old `tools.save` still runs through `runAction` and means Save Buffer), `tools.togglePreview` (`hostControl:
  'pinned'`; `applies: false` with no pinned windows; the label follows the state, Show /
  Hide). (The strip's own ✕ and ⋯ menu clear it, asking first; it is not a tool.) Every
  tool has a `symbol` (`keyboard`, `magnifyingglass`, `rectangle.split.2x1`,
  `square.grid.2x2`, `text.alignleft`, `square.and.arrow.down`, `arrow.left.arrow.right`, `clock.arrow.circlepath`,
  `eye.slash` / `eye`, `xmark.circle`); `tools.find`, `tools.expose`, `tools.saveBuffer`, `tools.transfer` have `on` (the field, Exposé, the form shown). `tools.pinnedBar` ("Pinned
  bar position") is listed only while the docked pinned bar is on screen beside the terminal
  (not the full-screen grid, not a panel region, not only corner boxes, not hidden or empty):
  `options` `top`, `bottom`, `left`, `right` (labels *Move to …*, the current edge with `on:
  true`) and, while the bar's size is not the default, `reset` (*Reset bar size*); the same
  writes as `preview.edge` and the bar size's reset; `symbol`
  `rectangle.{top,bottom,left,right}third.inset.filled` after the edge. In the tray it is
  drawn on a touch screen only (a mouse has the bar's own dock buttons). Pinning the focused window
  is not a tool (the windows sidebar's rows and the item menus pin; the chord ⌃⌥I stays).

  *One source.* The tools are defined once (`resources/js/settings/tools.js`, `TOOLS`), and
  both surfaces are built from that list: the toolbar's ⋯ tray draws the ids of
  `SURFACES.tray` in that order (with `TRAY_ONLY` items that are not tools — the recents
  strip's options, the find marks chip, mouse & text — each saying where a host finds it
  instead), and this group lists `SURFACES.host`. A surface may order and filter only
  through those declared tables (`EXCLUDED` names a tool a surface leaves out and why;
  empty today); `test/tools-surfaces.test.mjs` fails when a tool is on one surface and not
  the other without a named exclusion, or when the tray draws anything not declared. Adding,
  changing or removing a tool there changes both.

  *Forms alone.* With `tools` in `hostSettings` the page's tray never comes out: the ⋯
  button is not drawn, `command('toggleTools')` answers `false`, and nothing the page does
  puts it out. A tool that needs a form (find, the split chooser without a value, save &
  transfer, the clear question when no page control asked) shows that
  form alone, as its own surface laid out like an item menu (a sheet along the bottom on a
  narrow screen, always wholly inside the visible area, the keyboard and the host's insets
  and blocked rectangles excluded), with its title, a × (44 pt), a tap outside and Escape to
  close; running the tool again closes it, and its `on` follows it. Its text fields take the
  keyboard when tapped (`inputTarget: field`), not by themselves, and let go of it when the
  form closes. The status menu (`openStatus`) is shown the same way there. On a touch screen
  without a host the tray's dropdown forms open as the same surface. A desktop pointer keeps
  the tray and its dropdowns as before.

**Theme** (feature `theme`, still `bridge: 2`). So that a host can paint its own chrome
(the bars and insets around the web view, its buttons, its status bar) to match the page,
`hello` carries the applied terminal theme as `theme`, and a `theme` message follows
whenever the applied theme changes — from the page's own menu, from
`setSetting('terminal.theme', …)`, or from another tab of the same browser (the storage
event; the hosted page applies the other tab's pick at once). At most one per animation
frame, never one equal to the last sent, never before `hello` (which carries the first):
```json
{ "type": "theme", "theme": {
    "name": "linen", "label": "Linen", "dark": false,
    "background": "#f5efe3", "foreground": "#352c22",
    "chrome": { "bar": "#e5dccb", "barEdge": "#cdbfa6", "tab": "#eee6d6", "tabText": "#4a3f32",
                "accent": "#c8603f", "accentText": "#261f17", "highlight": "#b8692e",
                "copyMode": "#eec08b" } } }
```
`background`/`foreground` are the terminal's (the same as `loading`); `dark` is true when
white text has more contrast on `background` than black (WCAG luminance). `chrome` is what
the page's toolbar and recents strip draw with, taken from the same map the page applies
(`term-theme.js` `CHROME`, via `themeEcho`): `bar` the toolbar's background, `barEdge` its
bottom edge, `tab`/`tabText` a recents tab, `accent`/`accentText` the active tab,
`highlight` the hover/selection colour, `copyMode` the toolbar's copy-mode colour. Hex
`#rrggbb` throughout. A page without `theme` in `features` sends none of it: keep the
`loading` colours (or a dark default). Without a host nothing is sent and a browser tab
does not follow another tab's theme until it reloads, as before.

**Compose** (feature `compose`, still `bridge: 2`). For a host with its own compose bar: a
native text field above the keyboard where the person drafts a command, then sends it whole.
Code: `resources/js/host-bridge.js`, the entry points in `split-manager.js` (`pasteDraft`,
`hostClips`, `hostClip`, `hostViewText`, `_pasteToHost`).

- *Discovery.* `hello.features` has `compose` and `hello.commands` ends with `pasteDraft`. A
  page without them has none of what follows: send a draft with `paste` (which also tells
  the clipboard list), offer no clips or view text, and do not send `pasteToHost`.
- *`command('pasteDraft', string)`* pastes the draft into the focused pane as `paste` does
  (out of copy mode first, refused read-only, through xterm's paste: wrapped in
  `ESC [200~` … `ESC [201~` when the program asked for bracketed paste, line ends sent as
  CR) but the clipboard list is not told: a draft is not a clipboard, and the list is
  shared through tmux with every browser. `true` when pasted; `false` for a non-string or
  empty one, no pane, read-only, or before the page is up. Enter is not added: send
  `command('key', { key: 'Enter' })` after it to run the line.
- *`getClips()`* on `window.webtmuxHost` returns the clipboard list (the copy buffers,
  newest first, entries that hold text only) as
  `[{ "id": "7", "preview": "make test", "lines": 1, "chars": 9, "focused": true }]`:
  `preview` is the first 200 characters, `id` a string. *`getClip(id)`* returns that entry's
  whole text, or `null` for an id the list no longer has. Both are read at the moment of the
  call (another browser's copy changes the list: read again rather than keep it).
- *`getViewText()`* returns the focused view's text, `{ "kind": "reader", "text": "…" }`:
  for a scrollback reader (`kind: "reader"`) its whole capture, for a live terminal
  (`kind: "terminal"`) what the browser holds of it, which is the screen. Rows joined with
  `\n`, trailing spaces trimmed, empty rows at the end dropped. `null` with no view.
  For a pane's whole history, open a reader first (`runAction('tools.reader')`).
- *`pasteToHost: true`* (profile): the page's paste actions — the touch bubble's Paste and Copy and Paste, the
  bottom bar's, a clipboard entry's Paste in the sidebar, Ctrl/Cmd+V — do not paste; the page
  posts `{ "type": "paste", "text": "…" }` instead, so the host can show the text in its
  bar first. `text` is the entry's text for a clipboard entry, and `null` for the system
  clipboard, which the host reads itself (the page does not read it then). Only `true`
  turns it on; left out, or `false`, the page pastes as before. Never before `hello`. Since
  `setProfile` replaces the whole profile, send it in every profile while the host wants it.

**Pictures from the host** (feature `pasteImage`, still `bridge: 2`). For a host that reads a
picture itself (its clipboard, its photo picker) and wants it pasted as a pasted image is
pasted in the browser. Code: `resources/js/host-bridge.js`, `SplitManager.hostPasteImage`,
`image-paste.js`.

- *Discovery.* `hello.features` has `pasteImage`, `hello.commands` ends with `pasteImage`.
- *`command('pasteImage', { id, type, data, draft })`*: `type` is `image/png`, `image/jpeg`,
  `image/gif` or `image/webp`, `data` the file in base64, `id` a string of at most 64. The
  picture is uploaded to the machine tmux runs on (`POST paste/image`, 32 MB at most) and its
  path pasted, bracketed, into the pane focused when asked. With `draft: true` nothing is
  typed. `true` when taken; `false` for a bad argument or before the page is up.
- *The answer*, once per command taken: `{ "type": "pasteImageResult", "id", "ok": true,
  "text": "/…/paste-….png " }` (`text` is what was, or with `draft` is to be, pasted) or
  `{ …, "ok": false, "error": "<reason>" }`. The page shows no notice of its own.

**Find driven by the host** (feature `hostFind`, still `bridge: 2`). For a host that draws
the find field itself (the iPhone app's compose bar in find mode) and drives the page's find
in scrollback: the same search, highlight and reveal as the page's own find field, with no
toolbar row, tray or find field of the page drawn. Code: `resources/js/host-bridge.js`, the
entry points in `split-manager.js` (`hostFindOpen`, `hostFindSet`, `hostFindStep`,
`hostFindClose`, `hostFindState`, `requestFind`), the matching in `scrollback-find.js`.

- *Discovery.* `hello.features` has `hostFind`; `hello.commands` ends with `findOpen`,
  `findSet`, `findNext`, `findPrev`, `findClose`; the state has a `find` field.
- *`command('findOpen')`* starts a host-driven find over the focused view (a live pane, or a
  scrollback reader when one is focused): the page's own find field closes if it was open and
  stays closed. `true` when started (also when already open).
- *`command('findSet', { query, caseSensitive, regex })`* sets the search: `query` a string
  (`''` clears the matches and their highlight), the options only `true` to turn them on.
  What is searched depends on the focused view (`state.find.scope`, worklist item 164): a
  live pane's *screen* (its visible rows, read again for every query; the current match is
  marked where it is, nothing scrolls and the pane does not enter copy mode), or a reader's
  whole captured buffer (*scrollback*; the reader scrolls to the newest match at or above the
  last one shown, debounced 150 ms). Every match is counted and highlighted. Matches are
  shown inside the terminal area the profile leaves (above the host's keyboard and bar: the
  host's `insets`). `false` before `findOpen`, or for an argument without a string `query`.
- *`command('findNext')`* goes to the next older match (up; the page's own ⏎) and
  *`command('findPrev')`* to the next newer one (⇧⏎); both wrap at the ends. `false` with no
  match or before `findOpen`.
- *`command('findClose')`* ends it: the query and its highlight are cleared. `false` when no
  host-driven find is open.
- *Find keeps the terminal's size* (feature `findKeepsSize`, listed with `hostFind` when the page
  has a panel host; code `resources/js/find-keep.js`, `panel-host.js`). While the host's find is
  open the host sends the profile with `findKeepsSize: true`: the terminals keep the layout they
  had before the flag (as with `panelOverlay`), so nothing re-fits and tmux gets no new size,
  while the `insets` keep saying what the host covers (its keyboard and bar). The terminals are
  shown bigger than the part left uncovered and are panned under it: each new current match is
  brought into the uncovered part, and a one-finger drag over the terminals pans them (no input
  to the program, no selection, no scroll while the flag is on). The profile without the flag
  re-fits to its insets and resets the pan in that one step. `state.findKeep` is
  `{ on, panX, panY, inView, cols, rows, resizes }`: the pan, whether the current match was shown
  (`null` before one), the focused terminal's size and how many times it was resized. For the
  iPhone app's order (enter cover first, leave vacate first) see webtmux-ios item 245.
- *The Capture pill* (floating over the focused pane only while a host-driven find searches its
  screen; never for copy mode alone, item 323) captures the window's whole buffer into a capture view,
  focuses it, and asks the host for its find (the `find` message; it reads "Find in capture"
  while a find is open): the find then searches the
  capture (`scope` turns to `scrollback`), keeping a query already typed.
- *`peek` message.* Where the host draws the sidebar's button the sidebar does not slide out by
  itself when something lands in it (a capture taken, a mark added); the page posts
  `{ "type": "peek", "tag": "buffer captured" | "marked" }` instead, and the host says so briefly.
- *The page's own find field* follows the same rule: on a live pane it searches the screen ("Find
  on screen"), in a capture the whole capture; while the field is up the pill reads "Find in
  capture".
- *Focus.* While a host-driven find is open nothing of the page keeps the DOM focus
  (`findOpen` blurs it): the host's field has the keyboard, and the page never bids for it.
- *`state.find`*: `{ "open": true, "scope": "screen", "query": "make", "caseSensitive": false, "regex": false,
  "count": 9, "index": 2, "truncated": false, "reading": false, "error": "" }`. `scope` is
  what a find searches now, also while closed: `screen` (a live pane) or `scrollback` (a
  focused capture); the host's field says which ("Find on screen", "Find in capture"). `index` is
  0-based (`-1`: no current match; show "3 of 9" as `index + 1` of `count`, "9+" when
  `truncated`); `reading` while the buffer is being read; `error` is text to show for a
  regex that does not compile, or a buffer that could not be read. Sent with the state, at
  most one per frame, whenever any of it changes.
- *`hostFind: true`* (profile): the page's own ways to find (⌃⌥S; the tools' Find, see
  below) open nothing in the page and post `{ "type": "find" }` instead, so the host opens
  its own find field. Only `true` turns it on; never before `hello`. Since `setProfile`
  replaces the whole profile, send it in every profile while the host draws find. (The
  page's tools registry routes `tools.find` through `SplitManager.requestFind()` to do the
  same; until it does, a host should run its own find rather than `runAction('tools.find')`.)

**Exposé filter typed by the host** (feature `hostExposeFilter`, still `bridge: 2`). For a host
that types Exposé's "filter windows" text in its own field (the iPhone app's compose bar), so the
web view's keyboard problem (WebKit raises no keyboard for a script focus) does not arise.
Exposé then draws no filter field: its header is the count, the phrase typed so far (or "Filter
windows") and the options button, which leaves the room to the tiles. Tiles filter live with
the same matching as the field. Code: `resources/js/host-bridge.js`, `components/expose-overlay.js`
(`hostFilterOpen`, `hostFilterSet`, `hostFilterMove`, `hostFilterAccept`, `hostFilterClose`,
`hostFilterState`). The compact padding for the keyboard (visualViewport) works as usual.

- *Discovery.* `hello.features` has `hostExposeFilter`; `hello.commands` has
  `exposeFilterOpen`, `exposeFilterSet`, `exposeFilterMove`, `exposeFilterAccept`,
  `exposeFilterClose`; the state has an `exposeFilter` field.
- *`hostExposeFilter: true`* (profile): Exposé has no filter field; a tap on its header's phrase
  posts `{ "type": "exposeFilter" }` so the host puts its field up. Only `true` turns it on;
  never before `hello`. Without it (or on a host without the feature) Exposé is unchanged.
  Send it in every profile while the host types the filter.
- *`command('exposeFilterOpen', { query })`* opens Exposé (full screen or in the panel region)
  and starts filtering on `query` (a string, default `''`: the filter starts empty, unlike the
  page's own field, which keeps its phrase). `true` (also when already open).
- *`command('exposeFilterSet', { query })`* sets the phrase live (`''` shows every window; a
  space starts a new word, as typing does). `false` while Exposé is closed or without a string
  `query`. The first tile is highlighted.
- *`command('exposeFilterMove', { delta })`* moves the highlight by `delta` tiles (+1 next, -1
  previous, clamped); `{ row: 1 | -1 }` moves a grid row. `false` with no tile.
- *`command('exposeFilterAccept')`* switches to the highlighted tile (the first when none is
  highlighted): the compose bar's return key. Exposé closes as for a tap. `false` with no tile.
- *`command('exposeFilterClose')`* clears the phrase and closes Exposé. `false` when closed.
- *`state.exposeFilter`*: `{ "open": true, "query": "dev", "count": 2, "index": 0, "window":
  "@3" }`. `open` is Exposé being up (same as `exposeOpen`); `query` the phrase as the page holds
  it (lower case); `count` the windows the filter shows (the status filter counts too);
  `index` the highlighted tile (`-1` none) and `window` its tmux window id (`""` none).
  Sent with the state, at most one per frame, whenever any of it changes.

#### Which window a view shows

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

#### Views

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
  goes), and its layout is the store section `split@<id>` of the shared `@wt_state`, never
  mirrored from or into the shared layout. Recents, Pinned windows, sidebar and toolbar
  settings, the theme, clips, marks and the session order stay shared with every other
  view.
- **Only in a native host.** `?view=` is honoured only when the host's message handler is
  present (`window.webkit.messageHandlers.webtmuxHost`); in a plain browser it is ignored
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

#### The other terminal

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
`window.webtmuxHost.view(v)` with `{ rev, panels, recents, pinnedBar, profile, feeds }`: `panels`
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
that tap is the focus move only: no `raiseKeyboard`, no `cursorTap`, no click for the program (worklist
item 217; a tap on the terminal that has the focus raises the keyboard as before). While both show
the focused one wears the focus frame, also with the other one in a book split's panel region
(item 216). The view's `pinnedBar.docked` decides docked or floating outright (profile `pins: 'viewDocked' |
'viewFloating'`, the saved Float/Mount value is left alone); the bar's Float/Mount control (its
button, its menu, the tools, Settings) stays and posts `{ type: 'intent', intent: 'dockPinnedBar',
docked, rev }`, and the next view carries the answer. With the other terminal, the state carries
`pinsSaved: 'float' | 'mount'` (the person's saved Float/Mount for the docked bar), so a host that keeps
the dock as its own choice can take it once as the first value.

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

## Development

### Project Structure

```
webtmux/
├── main.go                 # CLI entry point
├── server/                 # HTTP server & WebSocket handlers
├── webtty/                 # WebTTY protocol implementation
├── pkg/tmux/               # Tmux controller
├── backend/localcommand/   # PTY backend
├── bindata/static/         # Embedded web assets
│   ├── js/
│   │   ├── webtmux.js      # Main frontend
│   │   └── components/     # Lit.js web components
│   └── index.html
└── resources/              # Source assets (for development)
```

### Building

```bash
# Development build (copies fresh assets)
make dev

# Production build
make build

# Cross-compile all platforms
make cross-compile

# The same, in the pinned container — no local Go needed
make docker-cross-compile

# Cross-compile + builds/SHA256SUMS, then print the gh publish command
make release-binaries

# Create release archives (tarballs)
make release

# Check bindata/static still matches resources/ (also run by `make test`)
make verify-assets
```

#### Cutting a release

Tag first, then build **the tag** — not the checkout:

```bash
git tag -a v0.1.1 -m "webtmux v0.1.1"
make release-from-commit REF=v0.1.1
./builds/webtmux-linux-amd64 --version    # must say v0.1.1 exactly
```

`release-from-commit` compiles a `git archive` of the ref in the pinned
container, writes all six binaries plus `SHA256SUMS`, and checks them. Because
the source and every stamp come from the ref, the output is byte-identical to
what anyone else building that tag gets — see *Reproducible builds* above. It
needs no local Go, and it does not care what is checked out or how far past the
tag `HEAD` has moved.

`make release-binaries` is the older local-toolchain path and still works; it
requires the pinned Go version (`make check-toolchain` explains the mismatch) and
prints the `gh release create` command rather than running it, so the assets can
be reviewed first. That command passes `--repo $(RELEASE_REPO)` because `gh`
cannot infer the target from a remote in every checkout — override
`RELEASE_REPO` if you publish to a different fork.

Two rules the launcher depends on:

- **Upload `SHA256SUMS` as its own asset.** The launcher fetches it before deciding
  whether to download a 12 MB binary; without it that cheap path is gone.
- **Never rename the `webtmux-<os>-<arch>` assets.** Their names are the interface
  the launcher builds download URLs from. Adding a platform is safe; renaming or
  removing one breaks every launcher already distributed.

Launcher binaries release on their own cadence — include `webtmux-launch-*` assets
only when the launcher itself changed, and build them *after* `release-binaries`
(`cross-compile` cleans `builds/`).

### Tech Stack

- **Backend**: Go, gorilla/websocket
- **Frontend**: xterm.js 6.0 (`@xterm/xterm@6.0.0`, with `addon-fit@0.11.0`,
  `addon-webgl@0.19.0`, `addon-unicode11@0.9.0`), Lit.js, Tailwind CSS (CDN)

#### xterm.js 6.0 (from 5.5)

What the move changed, so that nothing else did:

- **Scrolling.** xterm 6 replaced its browser-scrolled viewport with its own scroll area
  (VS Code's), which takes the wheel but no touches. The reader, the one terminal with
  history of its own, scrolls under a one-finger drag itself now (`reader-view.js`
  `_bindTouchScroll`), one row per cell height, as xterm 5 did. Live terminals were never
  scrolled by xterm (scrollback 0: tmux has the history; `touch-scroll.js`).
- **Wheel to a program without the mouse.** xterm 6 sends one arrow per wheel event;
  xterm 5 sent one per row travelled. The page sends them itself, counted the xterm 5
  way (`wheel-arrows.js`), so a wheel notch or a swipe moves less, man or shell history as far
  as before. Mouse reports (tmux `mouse on`, vim, Claude Code) are still xterm's. Its
  trackpad damping (deltas under 50px count 0.3) applies to those reports now.
- **Viewport.** `.xterm-viewport` is an empty layer under the screen that xterm 6 leaves black;
  the page paints it the theme's colour (`--term-bg`), which is what shows in the padding.
  Its native scrollbar is still hidden. The reader's scrollbar is xterm's own now
  (`.xterm-scrollable-element > .scrollbar`), styled in `index.html`. It stays shown while
  there is history to scroll.
- **Options.** `overviewRulerWidth` became `overviewRuler: { width }` (the reader's mark
  ticks). Its width now also sets the scrollbar's. The private `viewport.syncScrollArea()`
  call the reader made after a load is gone: xterm 6 sizes its scroll range as the lines
  are written.
- **Gone, unused here:** the canvas renderer, `windowsMode`, `fastScrollModifier` (Alt is
  the fast-scroll key), the Alt+arrow → Ctrl+arrow substitution (`arrow-keys.js` already
  sends the arrows itself).
- **Selection.** A change in row count (not only a reflow) now clears xterm's selection.
  This includes the reader's when its region changes height.
- **Tool forms.** Their scrim answers taps itself now (`tool-form.js`). Chrome moves a tap onto the
  nearest element that answers one, and the xterm 5 terminal behind the scrim used to be that
  element. Without it, a tap on the scrim right beside a form was moved onto the form, and
  the form stayed open.
- **Built in now:** synchronized output (DEC mode 2026) is always honoured. It is driven by
  the program, with a 1 s safety flush.
- **Embedded Assets**: Go 1.16+ embed directive

## Credits

WebTmux is a fork of [gotty](https://github.com/yudai/gotty) by Iwasaki Yudai.

## License

MIT License - See [LICENSE](LICENSE) file for details.
