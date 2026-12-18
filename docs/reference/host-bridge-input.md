# Host bridge: input

Keys, text and paste, compose, pictures, find and the Exposé filter driven by the host.

Back to the [overview](host-bridge.md).

## Input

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
- *`keyPanel`* (state): `sidebar` or `lastUsed` while the focus is in that keyboard
  panel and not in a text field of it, else `null`. Sent as a state message when focus moves.
  The app uses it to decide where its ring goes. Present only on a page that has the
  `viewKeys` feature.
- *`view.keys`* (feature `viewKeys`): `terminal`, `sidebar`, `lastUsed` or `none`,
  where the keys go, as the app decides it. Under `hostInput` the page has no focus of its own to
  read, so it draws the same ring (`resources/js/focus-ring.js`) on the focused view or the
  named panel and on nothing else. A view without `keys` draws no ring.

## Compose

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
- *`getClips()`* on `window.tmuxToGoHost` returns the clipboard list (the copy buffers,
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

## Pictures from the host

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

## Copies the host made

**Copies the host made** (feature `adoptCopy`, still `bridge: 2`). For a host that shows web
content of its own (the iPhone app's service views) and wants a copy made there in the
Clipboard ring. Code: `resources/js/host-bridge.js`, `SplitManager.adoptCopy`,
`CopyBufferStore.adopted` (`copy-buffer-store.js`).

- *Discovery.* `hello.features` has `adoptCopy`, `hello.commands` lists `adoptCopy`.
- *`command('adoptCopy', text)`*: the text joins the ring's write slot as a copy (shared with
  the other clients through tmux, a repeat of the focused entry makes none), with no clipboard
  write by the page (the host's clipboard holds it already), and is announced as a terminal's
  copy is (`copy-notice.js`: "Clipboard copy: …", not again for the same text within 2 s).
  `true` when taken; `false` for a non-string or empty text.

## Find driven by the host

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
  What is searched depends on the focused view (`state.find.scope`): a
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
  iPhone app's order (enter cover first, leave vacate first) see the app.
- *The Capture pill* (floating over the focused pane only while a host-driven find searches its
  screen; never for copy mode alone) captures the window's whole buffer into a capture view,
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

## Exposé filter typed by the host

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
