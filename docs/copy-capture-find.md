# Copy, capture, find and marks

Copy buffers, copy mode, reading and searching a window's whole scrollback, and marks.

## Copy Buffers

Copy several things, then paste them one at a time — instead of each copy silently destroying the last.

<table>
<tr>
<td valign="top"><img src="../screenshots/copy-buffers.gif" alt="Copy buffers replayed: two selections copied without a paste in between become two buffers, the sidebar floats itself in on each copy, then picking a row decides which one Ctrl+V types into the pane" width="440"></td>
<td valign="top">
<img src="img/duo-copy-buffers-book.jpg" alt="The copy buffers section of the sidebar, in the right panel of a Duo in book posture; no buffer has been copied yet, so the list is empty" width="260">
</td>
</tr>
</table>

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

## A program's "press c to copy" reaches *your* clipboard

A program on the tmux machine — a CLI printing a login URL or a token — can offer to copy via an OSC 52 escape. webtmux puts it on the clipboard of the machine running your **browser**, the one you can paste from.

**tmux silently drops these by default.** Its `set-clipboard external` default forwards tmux's own copies but ignores programs', so the program says "copied!" and nothing happens. webtmux sets `set-clipboard on` when it attaches, remembering the old value.

- It's a **default, not a policy**: switch it in the toolbar's link menu (the spinner) and webtmux stops applying it, so reloads and new views won't undo your choice. Switching it off restores tmux's previous value, and the row says whether that's `external` (tmux's own yanks still pass) or `off` (nothing passes).
- Large copies (a URL runs to hundreds of bytes, a scrollback to megabytes) that arrive split across frames are rejoined, not lost.
- These copies land in the [copy buffers](#copy-buffers) too, so the next copy doesn't destroy the URL.
- It's one-way: OSC 52 *queries* ("what's on the clipboard?") are never answered. With this on, any pane can *replace* your clipboard — but never quietly: each copy floats the sidebar in at its clipboard, with the previous contents still a row below.

## Copy, scroll & clipboard

<table>
<tr>
<td valign="top"><img src="../screenshots/copy-scroll.gif" alt="Copy mode replayed: scrolling up enters copy mode, drag selects in the scrollback, Ctrl+C copies and stays in copy mode, then ordinary typing drops straight back to the prompt" width="440"></td>
<td valign="top">
<img src="img/duo-copymode-propped.jpg" alt="Copy mode on in the top half of a propped Duo, with the copy-mode position counter and the Live button, and the windows sidebar below" width="180">
</td>
</tr>
</table>

- Smart copy-mode typing: in a scrolled-up pane, copy-mode motions work but ordinary typing returns to the prompt — no swallowed keystrokes.
- Cmd/Ctrl+C copies and stays in copy mode (each copy is kept, see [copy buffers](#copy-buffers)); Cmd/Ctrl+V leaves copy mode first so the paste lands at the prompt. Dragging to the pane edge auto-scrolls; the highlight clears after copying.
- Clipboard copy works over plain-HTTP LAN access, and large pastes don't drop the connection.
- Scroll modes include an "auto+" default and adaptive wheel modes; Ctrl+Alt+[ toggles copy mode, Ctrl+Alt+Shift+= goes to the [copy buffers](#copy-buffers) in the sidebar.
- **Click-and-drag selects text even over programs holding the mouse** (Claude Code, vim, htop). The 🖱 mouse-capture menu (one of the toolbar's ⋯ tools) sets who gets a press (`click+drag:`), in the same four steps as the wheel: `app` (the program) / `buf` (the buffer) / `auto` (the program, if it asked for the mouse) / `auto+` (default: clicks to the program, drags select). Shift-drag (⌥-drag on a Mac) always forces a selection.
- Starting a selection enters copy mode for you; in `auto+`, clicking away leaves it again.
- **Shift-click moves the far end of the selection you have**, so an overshoot is one click to fix. Shift-drag keeps moving that end, and works over mouse-grabbing programs too. With nothing selected, shift-drag forces a new selection.

## Captures, find and marks

tmux keeps a window's history; the browser only ever has its screen. These read the whole history and work with it, without putting the live pane into copy mode.

<table>
<tr>
<td valign="top"><img src="../screenshots/scrollback-reader.jpg" alt="A capture: a read-only view of a pane's whole history in the pane's place, the find bar matching in it with pinned highlights, and the sidebar listing the window's capture and marks beneath its row" width="440"></td>
<td valign="top">
<img src="img/duo-find-closed.jpg" alt="Tools, Find on screen on the closed Duo: the find bar above the keyboard" width="180"> <img src="img/duo-find-propped.jpg" alt="The find bar and keyboard on a propped Duo" width="180">
</td>
</tr>
</table>

- **Capture and View** (`Ctrl+Option+R`, or ≣ among the toolbar's ⋯ tools): a read-only capture of the focused pane's whole history, shown in the pane's place at the same size. Split (`Ctrl+Option+Enter`) to read there while you keep typing in the live pane.
  - It is a snapshot: new output shows as a count in its header. Click the count to read again at the end, or ↻ to read again where you are; **↶ undo** puts back the copy a re-read replaced.
  - ↑ ↓ PgUp PgDn Home End move. `Ctrl+Option+D`, or the view's ✕, closes it; the capture is kept in the sidebar, beneath its window, to show again or delete.
  - A capture is what a view shows, as a window is: it has a recents tab, a stop in the ⌃⌥L switcher and a tile in Exposé.
- **Find** (`Ctrl+Option+S`): searches the focused pane's whole buffer, not just the screen. ⏎ / ↑ for older matches, ⇧⏎ / ↓ for newer; the pane scrolls there and tmux highlights the match. **Aa** matches case, **.\*** takes a regex, **▾** lists every match, and **✎** pins a find in its own colour — up to six at once, in every view, in normal mode too. Open it from **Tools > Find on screen** (⌃⌥S, or the ⋯ tools on the toolbar); in a capture the field is always there.
- **Marks** (`Ctrl+Option+M`): mark the line the cursor is on, or in a capture the line you click (`m`; `[` / `]` step between them). A mark stays with its window until its line leaves the buffer, and a mark set on a live pane belongs to the capture taken then, so it is found however the pane has changed since.
  - The sidebar lists every mark by window (`Ctrl+Option+G` puts the keyboard there): ↑ ↓ preview one in the focused view, ⏎ keeps it, ⌫ forgets it.
  - Setting a mark, or reading a pane, floats the sidebar in for a moment with the new row lit, without taking the keyboard.
