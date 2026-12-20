# Host bridge: settings, applications and services

Settings, applications and key sequences, service instances, theme, prose text and gestures.

Back to the [overview](host-bridge.md).

## Service instances

**Service instances** (feature `serviceInstances`, still `bridge: 2`). The page's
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
answers `false` for an instance that is not shown. `openService { name }` with `service:<name>` stays as it was. `servicePreview { instance: 'svcinst:<id>', image }` hands the page the app's own snapshot of an instance's view as that instance's preview.
With the flag, the `openService` message the page posts also carries `instance: 'svcinst:<id>'`, the
instance being shown (absent for an older host), and while a service is shown in the app's region
`state.focusedItem` is that `svcinst:<id>` (the page draws no cover then, so the focused terminal is still
the window; an older host keeps `service:<name>` / the window as before). Each `state.services` entry
also carries `remotePort` and `localPort` when the launcher reports them, for the app's port map.

**A new sign-in address for the shown instance (user report 2026-12-19).** `state.services[].url` is the
service's plain forward address; the sign-in address (`/__tmuxtogo/service-auth?ticket=<ticket>&to=<path>`,
its ticket an HMAC under a secret the launcher makes at start) goes to the app only in `openService.url`.
When the app resumes a dropped connection with a new launcher and keeps the page, the new launcher's list
carries a new ticket (and maybe a new local port), and it refuses the old cookie. So when the launcher's
list changes and the instance shown in the app's region now has another sign-in address than the one the
app was last given, the page posts `openService` again for that instance, the same message a pick posts
(`name`, the new `url`, `frameable`, `instance` with the flag) plus `renewed: true`. It is posted once per
change (a poll with the same list posts nothing), only while the region shows an instance (not after
`closeService`), and it is no visit. The app re-signs its region when its `url` changes (the instance's
remembered place as `to`); an app that ignores `renewed` treats it as a pick of the instance already shown.

## View profile

**View profile** (feature `viewProfile`, always present, still `bridge: 2`).
`hello.viewProfile` is `{ platform, name, key }`: which saved view profile the page reads and
writes (see *View profiles*). A hosted page is always on the `iphone` platform, so the app
needs no change to get its own arrangement; `name` is `default` unless the user picked
another (or the host's init sets `viewProfile: { name }`). It is not the layout `profile`
above: that stays `hello.profile`.

## Which app runs in the focused terminal

**Which app runs in the focused terminal** (feature `paneApp`). The server reads the foreground
process of the active pane's tty (`/proc` on Linux, one `ps -t` elsewhere), unwraps `docker run/exec`,
`ssh host cmd`, `sudo`, `sh -c`, `env`/`nice`/`timeout`, `npx`/`uvx`, `python script.py` and the like, and
sends the page only `activePaneApp: { key, label }` (never an argv). The page's state carries it as
`activeApp: { key, label }`; absent when the server is older. Rules, in order (first match wins), then
built-in recognition: **this server's rules** in `~/.config/tmuxtogo/settings.json` (or
`$TMUXTOGO_SETTINGS_FILE`; `$TMUXTOGO_SEQUENCES_FILE` still works; a `sequences.json` beside an absent
`settings.json` is read and migrated at the next write; the same file holds `services`, whose live copy is
`@ttg_services`, and per application the `prose` override, below), key `appRules`: `{"appRules":[{"match":"^ssh .*prod","key":"ssh-prod","label":"prod"}]}`
(`match` is a Go/RE2 regular expression on the argv joined by spaces, tried at every unwrapping level; the
tmux option `@ttg_app_rules` is only the live copy), then **the app's layer**, passed with the command
`setAppRules({ scope: 'app', rules })` (kept per connection, re-sent on reconnect). `setAppRules(rules)` or
`{ scope: 'server', rules }` replaces this server's rules (needs `-w`); a bad expression is refused with the
reason as a tmux error. `activeApp.gen` (feature `appTrace`) is a counter that rises when the command line
changes; it says nothing about the line (not even a hash).

*When the process table cannot see the pane*. TmuxToGo in a container (its own PID namespace,
as `scripts/tmuxtogo-docker` runs it) cannot read the host's processes, and a program started with
`docker exec -it`/`docker run -it` is a docker CLI in the foreground even on the host. So recognition
takes, in order: the command line from `/proc` or `ps` when it is the pane's (its program must be the one
tmux names in `#{pane_current_command}`; a container's own `/proc` or `pts/N` names other processes and is
refused); else `#{pane_current_command}` itself when it is not a wrapper (docker, podman, kubectl, ssh,
mosh, sudo, env, nice, timeout, npx, uvx, node, python, ...: `vim`, `htop`, `claude` are named directly);
else the **pane title** a program set with OSC 0/2, which tmux reads on the host and which passes through
docker and ssh: Claude Code's (a mark and a space, `✳ Claude Code` / `✳ <topic>`, `◐`/`◑` while busy,
or containing `Claude Code`) gives `claude`, Vim's `… - VIM`, Neovim's `… - Nvim`, Gemini CLI's `Gemini - …`;
else the wrapper's own name. The title is the cross-container signal: with a TmuxToGo in a container, a
`docker exec … claude` is recognised only by its title (a program that sets none stays `docker`; a rule
on the command line cannot see past the name there). A person's rule matching the name itself still wins
over the title. The title rules are matched by tmux too (a `#{m:…}` format in the `ttg-panes`
subscription), so a program setting its title refreshes the layout only when the recognised key changes,
never per spinner frame. `activePaneApp.source` (and the state's `activeApp.source`, and the trace's
`source`) says which signal answered: `proc`, `ps`, `name` (tmux's command name) or `pane_title` (the
trace's result then has `via: 'title'`). The server logs `app: <key> via <source> (pane %N)` when either
changes: never the command line or the title.

## Applications and groups

**Applications and groups** (feature `sequenceGroups`). The same file holds `applications`
(`[{ key, name, match: [regex…], groups: [...] }]`) and `seqGroups` (the app's groups, kept as written).
The recognition rules are derived from the applications (one per pattern, the name as the label, in
application order) and `appRules` is rewritten as their mirror on every write, so an older TmuxToGo and
`@ttg_app_rules` keep working; a file with only `appRules` is read as applications (one per key, patterns
in rule order) and written in the new shape at the next write. `setAppRules` writes through to the
applications (their groups kept). The page's state carries `sequenceGroups: { applications, groups }`
(`groups` absent until written), and `setSequenceGroups({ groups, applications })` replaces both (needs
`-w`; 64 KB, 200 groups, 200 applications, 500 patterns in all; a bad pattern is refused with the reason).

## Applications

**Applications**. Settings > Applications on the desktop (the 🖱 menu's *Applications…*) is one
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
are ordered between TmuxToGo processes by lock files beside it. `setSequenceGroups` (a host's sequence
editor) still replaces the whole layer.

*Prose text* (the prose font) has **one switch**: on by default (🖱 menu, ⋯ tools *Aa*, ⌃⌥T, `?prose=0/1`);
off is monospace everywhere, whatever any application says. With it on, the focused pane's application
decides: one with `"prose": "mono"` (or `false`) in the file is always monospace, over the prose-program
exception of the screen gate; absent, it follows the switch. (A pane without recognition goes by tmux's
command name.) There is no per-application "on". Stored choices: an explicit stored `mono` stays off, a
stored `smart` stays on; the old default stored nothing, so nothing stored now reads as on. In a
`setSequenceGroups` write an application's `prose` left out keeps what the file holds, `null` or `"follow"`
removes it; a write without `groups` leaves `seqGroups` as it is (never written stays never written).

## The match trace

**The match trace** (feature `appTrace`). The command `appTrace({ id, mine, server? })` asks the
server for the focused terminal's command line and how recognition read it: one level per line tried (the
full line, then after each wrapper peeled, at most five, each cut to 4 KB), the winning pattern and every
draft pattern's match span (runes) at each level, a draft that does not compile as an error in place, and
the result (`{ key, label, via: 'rule' | 'builtin' | 'default', level, ruleRef }`). `mine` is the host's
applications as its editor holds them (drafts included), `server` (optional) replaces this server's for that
one answer. The answer is posted once as `{ type: 'appTrace', id, trace }` (or `{ type: 'appTrace', id,
error }`) and kept nowhere. **It is the only thing that carries a command line**: the server reads the argv
fresh for it, sends it only to the connection that asked, never in the layout or the state, and never logs
it; a server without `-w` refuses the request (a command line can hold a secret). The page itself never asks.

## This server's key sequences

**This server's key sequences** (feature `serverSequences`). One layer of sequences and groups shared by every
device that connects, kept in the same file under the keys `sequences` and `groups` (other keys, `appRules`
included, are preserved). The page's state carries it as `serverSequences: { sequences, groups }` (the
app's own JSON; absent when none are saved), at hello and whenever it changes, and every connected client
sees an edit on its next layout push. `setServerSequences({ sequences, groups })` replaces the layer (needs
`-w`; at most 64 KB, 500 sequences, 200 groups).

## Prose text

**Prose text** (feature `proseText`, still `bridge: 2`, 302). The profile
field `proseText: true` is the host's one prose switch (anything else is off, and the
page echoes the field): it turns Prose text on, with Markdown marks; off is monospace everywhere. Under
a host nothing but this field turns Smart on (not the stored choice, `?prose=` or the chord), and the
page's own settings for it stay hidden. An application set to Always monospace stays monospace under a
host too. Selected rows and copy mode stay prose. The state field `prose` (`'on'` | `'off'`)
says whether the focused terminal's prose layer is drawing; a state message follows when it changes.
Code: `resources/js/prose-mode.js` (`setHost`), `prose-layer.js`, `applications.js` (`monoOverride`).

## Applications for the host

**Applications for the host** (feature `applicationsSettings`, still `bridge: 2`). With the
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

## Two-finger swipes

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
  (the iPhone app's band): the focused terminal's feed moves one window
  exactly as a vertical swipe does: the same strip of captures, released as a flick that
  settles one window on (`stepFling`), the real window selected when it rests. A press while
  the strip still moves steps on from the window it is heading to. At an end it bounces and
  answers `false`. Not tied to the profile's `twoFingerSwipe` switch. Listed in
  `hello.commands`; the host shows its arrows only then. Code: `TerminalUnit.swipeWindow`,
  `SplitManager.hostWindowSwipe`.

## Settings

**Settings** (feature `settings`, still `bridge: 2`). For an app that draws the page's
options natively (a settings dialogue): it reads every option, changes any of them, and hears
of every change, by any route. Code: `resources/js/settings-registry.js` (the registry) and
`resources/js/settings/<group>.js` (each group's options). The page's own controls change an
option through the same registry, so a press on the page's button and `setSetting` with the
same value are the same write and the same message.

- *Discovery.* `hello.features` has `settings`, and `hello.commands` ends with `setSetting`,
  `runAction`. A page without them has no registry: draw nothing for it.
- *`getSettings()`* on `window.tmuxToGoHost` returns a copy of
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
  labelled "Other…", always offered) and `terminal.fontCustom`
  (`text`, at most 80: names any face; empty goes back to Default) — all `device`, this
  browser only; `terminal.webgl` (toggle, `shared`; read when a terminal starts, so it takes
  effect when the page reloads); then the section *Scrollback* (entries carry `section: 'Scrollback'`; a host draws a heading for
  a run of entries with the same `section`): the action `terminal.scrollbackWindow` (*This window's scrollback…*, `scope: 'tmux'`, `opensForm: true`: it shows the
  window's size, fill, resize and clear form alone, so a host closes its settings to let it show; `on` while shown; its `help`
  says how full the window is), `terminal.historyLimit` (range 0–1,000,000 `lines`: what new windows get, `set-option -g
  history-limit`; `scope: 'tmux'`) and the action `terminal.persistHistory` (also writes that default into the tmux config
  file). Picking `custom` in `terminal.fontFamily` only keeps the face
  in use and shows `terminal.fontCustom` (a sub-control, `parent: 'terminal.fontFamily'`, "Font name"), where a new one is named; picking anything else hides it. An entry may carry `parent` (the id of the entry it is a sub-control of) and a page-side `visibleWhen` (false: left out of the snapshot; get and set still work). With `terminal` in `hostSettings` the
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
  directory a relative save path lands in when TmuxToGo shares none with tmux; empty asks); all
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

## Theme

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
