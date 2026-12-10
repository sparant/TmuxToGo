# View profiles — design (reference for `plan-tmuxtogo-view-profiles*.md`)

Line numbers are from `local-main` `3af513c` (2026-11-18). Find the code by the quoted text if
they have moved.

## 1. Names

| Thing | Value |
|---|---|
| Profile key | `<platform>-<name>`, e.g. `iphone-default` |
| Platform | `iphone` when hosted (see § 3), else `desktop` |
| Name | `^[a-z0-9][a-z0-9-]{0,23}$`, default `default` |
| Server key check | `^[a-z0-9]{1,16}-[a-z0-9][a-z0-9-]{0,23}$` |
| Profile option | `@ttg_state_<key>` (tmux global option, `-g`, like `@ttg_state`) |
| Common option | `@ttg_common_state` (tmux global option) |
| Seed | `@ttg_state` (read only from now on) |
| URL parameter | `viewProfile=<name>` (a name, not a key) |
| localStorage | `tmuxtogo-view-profile` (the picked name), `tmuxtogo-view-profile-seed` (the key a newly picked name copies from) |
| Init message fields | `Profile` (key), `ProfileSeed` (key or empty) |
| Layout fields | `state` (as today), `stateFrom` (the option the blob was read from, only when it is not the connection's own), `common` |
| New client→server message | `TmuxSetCommonState`, the next free letter after `TmuxBufferAction = 'e'` in `webtty/message_types.go` (expected `'f'`; check both the Go constants and `MSG` in `terminal-unit.js`) |
| Bridge | `hello.viewProfile = { platform, name, key }`, feature `viewProfile` |

## 2. Which state goes where

Profile blob (`stateStore`, option `@ttg_state_<key>`) — no call site changes for these:

| Section | Fields | Written at |
|---|---|---|
| `sidebar` | `tree`, `overlay`, `pinned`, `treeCollapsed`, placement | `components/sidebar.js`, `settings/sidebar.js` |
| `renderer` | `scrollMode`, `mouseMode`, `webgl` | `terminal-unit.js`, `components/toolbar.js`, `settings/terminal.js` |
| `expose` | `sort`, `searchBuffers`, `statusFilter`, `grid` | `settings/expose.js` |
| `pip` | `wins` (the pins), `hidden`, `corner`, `previewEdge`, `barOverlay`, `barSize` | `components/pip-overlay.js`, `settings/preview.js` |
| `toolbar` | `recentMax`, `showSession`/`trimName` label prefs, `showBuild` | `settings/toolbar.js`, `split-manager.js` |
| `split`, `split@<id>` | the split layout and each app window's own layout | `split-state.js`, `split-manager.js`, `view-identity.js` |
| `recentTabs` | `windows` (the recents bar) | `recents-strip.js` |
| `recent` | access recency (last-used order), `gone` | `capture-cache.js` |
| `look` (new, subplan 03) | `tmuxtogo-font-size`, theme, weight, spacing, family, bottom bar, `migrated` | `look-storage.js` |
| `marks` | legacy, read once for migration (`split-manager.js:2151`) | leave as is |

Common blob (`commonStore`, option `@ttg_common_state`) — call sites move in subplan 02:

| Section | Fields | Today |
|---|---|---|
| `save` | `dir` | `toolbar.saveDir` in the profile blob: `split-manager.js:4183-4189`, `settings/toolbar.js` `readSaveDir` and the `toolbar.saveDir` entry |
| `sessionOrder` (top-level array) | — | `components/sidebar.js:2976` (`stateStore.patch({ sessionOrder })`) and `:3522` (`stateStore.get('sessionOrder', [])`) |
| `profiles` | `keys: { '<key>': <ms last seen> }` | new |
| `migrated` | `1` once the two values above were copied in | new |

Not in either blob, unchanged: ClientStore (`client-store.js`, per tab), `@tmuxtogo-marks`, tmux
paste buffers (clips and captures), `@ttg_newcmds`, tmux settings, `@ttg_working`, alert
acknowledgement (`AlertsPersistence(clientStore, 'alerts')`).

## 3. Resolving the key on the page (`resources/js/view-profile.js`, pure, node-tested)

```js
export const VIEW_PROFILE_PARAM = 'viewProfile';
export const NAME_KEY = 'tmuxtogo-view-profile';
export const SEED_KEY = 'tmuxtogo-view-profile-seed';
export const NAME_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;
export const KEY_RE = /^[a-z0-9]{1,16}-[a-z0-9][a-z0-9-]{0,23}$/;
export function parseName(raw)            // a valid name or null
export function cleanName(raw)            // lower-case, runs of other characters → '-', trimmed of '-', cut to 24; null if empty
export function hostedWindow(win)         // same answer as host-bridge.js findHandler(win) !== null
export function pageViewProfile({ search, hosted, storage, init })
  // → { platform, name, key, seed, fromUrl }
  // name: URL parameter if valid (fromUrl true; not stored) → init?.viewProfile?.name if valid
  //       → storage NAME_KEY if valid → 'default'
  // seed: storage SEED_KEY if it matches KEY_RE and differs from key, else ''
export function stateOptionFor(key)       // '@ttg_state_' + key
export const viewProfile = pageViewProfile({ search: globalThis.location?.search,
  hosted: hostedWindow(globalThis), storage: safeLocalStorage(), init: globalThis.__tmuxToGoHostInit });
```

`hostedWindow` repeats `findHandler` (`host-bridge.js:335`) instead of importing it:
`host-bridge.js` imports the settings registry, which imports `state-store.js`, which must import
this module. A node test feeds both functions the same fake windows and requires the same answer.
Under node there is no `location` and no handler, so the key is `desktop-default`.

## 4. Server

- `server/init_message.go`: add `Profile string` and `ProfileSeed string` (`omitempty`).
- `server/handlers.go`, beside `sanitizeSessionName`: `sanitizeProfileKey(s string) string`
  returns `s` if it matches the key check, else `""`. After `tmux.NewController(...)` succeeds
  and before `ctrl.Start()`: `ctrl.SetStateProfile(sanitizeProfileKey(init.Profile), sanitizeProfileKey(init.ProfileSeed))`.
- `pkg/tmux/controller.go`: fields `stateOption` (default `"@ttg_state"`) and `seedOption`
  (default `""`); `SetStateProfile(key, seed string)` sets `stateOption = "@ttg_state_" + key`
  when key is non-empty and `seedOption = "@ttg_state_" + seed` when seed is non-empty and
  differs from key; `StateOption() string`.
- `RefreshLayout` (the block that starts "Shared UI visual-state blob", `controller.go:722-739`):
  build one command list, values separated by the existing `layoutSplit` marker:
  own option; the seed option (only if set); `@ttg_state` (only if the own option is not
  `@ttg_state`); `@ttg_common_state` (subplan 02); `MarksOption` last, with `-s` as today. Take the
  first of own → seed → `@ttg_state` that is non-empty valid JSON as `layout.State`; if it is not
  the own option set `layout.StateFrom` to the option name it came from, else leave it empty.
  With no profile the list is exactly today's two reads.
- `pkg/tmux/types.go`: `StateFrom string \`json:"stateFrom,omitempty"\``; (02) `Common json.RawMessage \`json:"common,omitempty"\``.
- `webtty/tmux.go` `case TmuxSetState`: write `wt.tmuxCtrl.StateOption()` instead of the literal.
  Size cap, JSON check and log-and-drop stay.
- (02) `TmuxSetCommonState`: same checks with a 16 KB cap, writes `@ttg_common_state`;
  `webtty/authority.go` lists it as `authWrite` beside `TmuxSetState`.

The split regions' connections send the same `Profile`. Only the primary unit loads and sends
state (`split-manager.js:557` and `:2820`), which does not change.

## 5. Page stores

`StateStore` constructor takes options, all optional, defaults giving today's behaviour:

```js
new StateStore({ cacheKey = 'tmuxtogo-state', profileKey = '', legacy = true } = {})
```

- Offline cache key: `<cacheKey>[:<serverId>][@<profileKey>]`. When `profileKey` is set and its
  cache is empty, boot from the cache without the `@<profileKey>` suffix (the pre-profile cache:
  the same content the server will seed) and write it under the new key.
- `legacy: false` skips `_migrateLegacy()` (the common store has no old keys).
- `load(incoming, serverId, { from } = {})`: after the normal load, when `from` is a non-empty
  string and the store is not read-only, mark the store dirty and schedule a write once, so the
  seeded content is written to the connection's own option ("claim"). Guard with a flag so one
  page claims at most once per boot.
- Singletons: `export const stateStore = new StateStore({ profileKey: viewProfile.key })`;
  (02) `export const commonStore = new StateStore({ cacheKey: 'tmuxtogo-common', legacy: false })`.
- `terminal-unit.js:1957` init object gains `Profile: viewProfile.key, ProfileSeed: viewProfile.seed`.
- `split-manager.js:2820`: `stateStore.load(layout.state, layout.serverStart, { from: layout.stateFrom })`;
  (02) `commonStore.load(layout.common, layout.serverStart)` on the same line's condition, a
  second `setSender` at `:557` using `MSG.TmuxSetCommonState`, and `commonStore.setReadOnly(ro)`
  beside `:359`.

## 6. Seeding and migration

- First use of a key: its option is unset, the server answers with the seed (`ProfileSeed`'s
  option if given and set, else `@ttg_state`) and says so in `stateFrom`; the page adopts it and
  claims. A read-only server never writes, so that page keeps reading the seed.
- Common blob: on its first load, if `commonStore.state.migrated !== 1` and the profile store
  has loaded, copy `sessionOrder` and `toolbar.saveDir` from the profile blob when present, set
  `migrated: 1`. The profile's old copies are left in place and no longer read.
- Look (03): until `look.migrated === 1` reads come from the browser's real `localStorage`; on
  the profile store's first load the six values present in `localStorage` and absent in `look`
  are copied in and `migrated: 1` is set.

## 7. Verification commands

- Unit: `node --test test/` in the worktree (record the count before the first edit).
- Go: `docker run --rm -v "$PWD":/src -w /src -e HOME=/tmp golang:1.23.12 go test ./...`.
- Assets: `make sync-assets && make verify-assets` (the Go binary embeds `bindata/`; a commit
  must have them in sync).
- Drivers: build `tmuxtogo-test` and run one driver per container as `screenshots/harness/README.md`
  says (`-e DRIVER=verify-<name>.js … bash /src/screenshots/harness/run.sh`); PASS/FAIL lines,
  non-zero exit on a failure. Sync `bindata/` before building or the binary serves the old page.
- A driver that reads or clears the state over the tmux socket must name the option through
  `screenshots/harness/state-option.js` (subplan 01), never the literal `@ttg_state`.
