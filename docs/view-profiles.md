# View profiles and saved state

How webtmux remembers what you had open, per device kind, and keeps it across reloads, reconnects and restarts.

## State persistence

![Persistence replayed: with a split open, a full browser reload re-assembles every view, the recents strip, and prefs from state stored in the tmux server](../screenshots/state-persistence.gif)

- Shared UI state lives in the tmux server itself (global options `@wt_state_<key>`, one per view profile, see *View profiles*), surviving reloads, reconnects, and webtmux restarts, and shared by every browser: sidebar prefs, renderer choice, Exposé/pinned/toolbar prefs, split view arrangement and windows, the recents strip, access recency, and the first view's window; the session order and the chosen save directory are shared by all profiles (`@wt_common_state`).
- Per-tab state (focused view, split sizes) stays in the browser tab so two browsers don't fight over focus. A reload returns every view to the exact session+window it was on.

## View profiles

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
  unset, so webtmux starts from a copy of another profile's state (or, failing that, the old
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

### Saving at the same time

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

**Long values.** One tmux command holds at most 16 KiB, so a longer user option is built
in pieces in a scratch option (`set-option -a`) and copied to its name in one step
(`set-option -F`), and a longer paste buffer goes in on stdin (`load-buffer -`)
(`pkg/tmux/largevalue.go`). This covers the state blobs and their compare-and-swap,
`@wt_services` (still one line), the marks, the application rules, a session's new-window menu and
shared clips. Every tmux invocation runs with `-u`, so a POSIX locale prints stored text as it is,
and tmux 3.4's added `\` before `$` is removed from JSON values (`pkg/tmuxtext`).
