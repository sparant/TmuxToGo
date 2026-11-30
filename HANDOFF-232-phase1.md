# Item 232, phase 1 (server and page): handoff

Branch `feat/app-trace-232` from local-main e5d846e, worktree `/workspace/webtmux-w-seqgroups232`.
Plan: `/workspace/webtmux-ios-w-seqgroups232/plan-sequence-groups-232.md`, tasks 1.1–1.6 done, 1.7
launched, 1.8 (landing) not done.

## Commits

- 3996fcc 1.1 `pkg/tmux/apptrace.go`: `Trace(argv, rules) AppTrace` (levels, peeled wrapper, the winning
  pattern, every draft's outcome and span); `AppKey` is `Trace(...).Result.Info()`.
- b593005 1.2 `AppProbe.Argv(pane) (argv, source)` (fresh, never cached); `AppInfo.Gen`; lenient
  `CompileDraft`; 4 KB cut per level.
- b533f45 1.4 (and the controller half of 1.3) `pkg/tmux/applications.go`, `apprules.go`: applications in
  the file, rules derived, `appRules` mirror, in-memory migration, `seqGroups` kept as written, old
  `setAppRules` writes through, `layout.sequenceGroups`; `Controller.AppTrace`, `Controller.SetSequenceGroups`.
- 54635bc 1.3 `webtty`: the messages, the handler, authority, tests.
- be75e31 1.5 page: `host-bridge.js`, `split-manager.js`, `terminal-unit.js`, `write-guard.js`, node
  tests; bindata synced (`make verify-assets` clean).
- 7b3d20b 1.5 README (§ Host bridge: applications and groups, the match trace) and SECURITY.md (the
  storage table and the webtmuxHost message table both gain a row).
- fd3b2e6 1.6 `screenshots/harness/verify-host-bridge.js`: `traceRun`, and `BREAK=trace`.

## What the app side uses

Bridge (hello lists them):

- Features `appTrace`, `sequenceGroups`. Commands `appTrace`, `setSequenceGroups`.
- `command('appTrace', { id, mine: [application], server?: [application] })` → true when sent (false when
  malformed, no focused connected view, or the server is read-only). id: a string of 1–64 characters or a
  finite number. application: `{ key, name?, match: [string], groups?: [...] }`; at most 200 applications
  and 500 patterns per list. `mine` = the editor's Mine applications as they are now (drafts included);
  `server`, when sent, replaces the server's saved applications for this answer only.
- Answer, posted once per id asked: `{ type: 'appTrace', id, trace }` or `{ type: 'appTrace', id, error }`
  (errors: "no active pane", "trace request is too big …", "trace request: …"). An answer for an id not
  asked, or a second one, is dropped by the page. **New page→app message name: `appTrace`** (add it to
  `BridgeMessagesTests`' pinned list and the app's SECURITY.md copy, if any).
- trace: `{ source: 'proc'|'ps'|'name', levels: [{ depth, line, peeled, tried: [{ ruleRef?, app, label?,
  span?: [from, to], draft?, wins? }] }], result: { key, label, via: 'rule'|'builtin'|'default', level,
  ruleRef? }, errors?: [{ ruleRef?, message }], truncated? }`. `ruleRef` = `{ layer: 'server'|'mine', key,
  index }` (index into that application's `match`). `span` in runes of the (cut) line, absent when no match.
  `tried` holds the winner at that level plus every draft (saved non-winning patterns are not listed).
  `via: 'default'` covers a plain program name (`sleep`, `vim`); `builtin` the special recognitions (shell,
  ssh host, docker image, script, claude).
- `command('setSequenceGroups', { groups: [object], applications: [application] })` (a write; 64 KB,
  200 groups). Comes back on every client as state field `sequenceGroups: { applications, groups? }`;
  **`groups` absent = the server has never been written in the new shape** (the app migrates then).
  With only `appRules` in the file, `applications` is already the server's in-memory migration.
- `activeApp` now may carry `gen` (integer): rises when the focused terminal's command line changes.

Server wire (for reference): input `'l'` TmuxAppTraceRequest, `'m'` TmuxSetSequenceGroups (both need
`-w`); output `'M'` TmuxAppTrace. File keys `applications`, `seqGroups` (old `sequences`, `groups` untouched,
`appRules` rewritten as the mirror on every write).

## Deviation from the plan to carry into the app's tests

`nice -n 5 sleep 600` cannot give two levels: `nice` execs `sleep`, so the process's argv is just
`sleep 600` (checked: `/proc/<pid>/cmdline` of `nice -n 5 sleep 30` reads `sleep 30`). The driver uses
**`timeout 600 sleep 600`** (timeout forks and waits): levels `timeout 600 sleep 600` → `sleep 600`
(peeled `timeout`), result `sleep`, draft `^sleep 6` at level 1 with span [0, 7]. The app's UI tests
(`testGroupsShowCommandLineAndMarks`, `testPatternTrace`) and the plan's Done-when should use that command.

Other notes: the A-B-A interleave case (rules A, B, A reorder on migration) is named in
`TestMigrationInterleavedABA`; `RulesInterleave(rules)` reports it (nothing logs it). The design's
`Trace(argv, rules, drafts)` became `Trace(argv, rules)` with drafts marked on the rule (`Rule.Draft`,
`Rule.Ref`, neither serialised), so the caller orders server then mine in one list.

## Tests

- `go test ./...` (golang:1.23.12): all ok. New: `TestAppKeyIsTraceResult` (whole table, with and without
  rules, against the pre-trace implementation kept in the test), `TestTraceLevelsAndSpans`,
  `TestTraceDraftErrorsInPlace`, `TestTraceCutsLongLines`, `TestAppProbeArgvFreshAndGen`,
  `TestApplications*`, `TestMigrationFromAppRules`, `TestMigrationInterleavedABA`,
  `TestOldSetAppRulesWritesThrough`, `TestAppTraceSecretOnlyInReply` (pkg/tmux: real controller, marker absent
  from layout and logs, present in the trace; webtty: only the reply frame carries it, no log line),
  `TestAppTraceReadOnlyRefused`, `TestAppTraceRefusals`, `TestSequenceGroupsMessage`; authority lists updated.
- `node --test test/`: 1875 pass, 0 fail (new: appTrace forwarded / posted once / kept nowhere, bad
  arguments refused, sequenceGroups state and activeApp.gen with no command line in the state).
- `make verify-assets`: clean.

## Runs (launched detached, not waited on)

- **`p232-verify`**: `verify-page-slot.sh /workspace/webtmux-w-seqgroups232 verify-host-bridge.js` (node, go,
  build, driver). Marker `/workspace/.runs/p232-verify.exit`, log `/workspace/.runs/p232-verify.log`.
- **`p232-break`**: after p232-verify ends, runs the driver with `BREAK=trace`; exit 0 means the four
  trace checks that need the command all FAILED without it, as required. Marker
  `/workspace/.runs/p232-break.exit`.
