# HANDOFF-106 (2026-11-29, feat/remote-services-2 on local-main c3ce969) — READ THIS SECTION FIRST

Worktree /workspace/webtmux-services2. The old branch feat/remote-services (worktree /workspace/webtmux-services) is
superseded; everything below the line is its history (2026-11-23).

Done on this branch (Go all green, offline docker `go test ./...`; pkg/launch `-race -count=3` green):
- Cherry-picked 1.1, 2.1, 2.2, server action, page model (services.js/item-ref.js/items.js), 2.4.
- Front reconciled with lane B (225b): `frontConn` keeps lane B's routing (routeLaunch -> launcher socket,
  routeQuiet -> pipe without a knock); routePipe -> `serveBrowser` (front_http.go, REWRITTEN): heads judged as they
  arrive (`judgeHead`), webtmux's bytes passed on byte for byte (no re-serialisation; bodies by their own framing,
  chunk lines raw), webtmux's side a plain copy back, its hang-up passed on as a half-close (the replay logic is gone:
  the browser retries, as with the pipe). Lane B's tests untouched and green.
- /_launcher/ now checks Host (127.0.0.1|localhost:<front port>) and, when the launcher has a page socket token,
  `?t=` or `X-Webtmux-Launch-Token` (the page has `webtmux_launch_token` from config.js). e2e 3.14 updated.
- TmuxSetServices moved to 'l' ('i' = TmuxSetAppRules on local-main). The page's sender must use 'l'.
- Service forwards: liveness no longer dials its own listener; port fixed per forward (race fix).
- 2.3 launcher side: sshx attempt implements launch.PortDialer (direct-tcpip, loopback only) + test.
  The gomobile Session API (go/mobile in webtmux-ios) is NOT done — phase 4.
- 5.1: `ServiceManager.Recheck` runs on every reconnect (supervisor.ready): re-sync + "service: X not answering".

NOT done / next steps:
1. Phase 1.2/1.3 (page stores keyed by item ref, verify-item-ref-migration.js): a subagent started it; see
   HANDOFF-106-phase1.md if it exists (WIP), else start from scratch with the brief in plan Phase 1.
2. Phase 3 page UI: services.js must send the token (`?t=` + webtmux_launch_token) and use message 'l';
   Services group in the Windows sidebar (add/edit/remove/Detect), service kind in Recents/Pinned/Exposé/Last Used,
   desktop iframe region when frameable else Open; verify-services.js (must fail without the change); sync-assets.
3. Runs to redo after the restart: launcher e2e `run-detached.sh w10-106-e2e -- env WTL_RIG=w10106 bash
   webtmux-launch/test/run.sh` (was at 3.17 with no FAIL when the restart came); page verify (w10-106-verify) was
   never launched — launch it after phase 1/3 with the drivers + verify-host-bridge/split-view/view-items.
4. Phase 4 (app service regions, gomobile API, 1.4 app item refs), phase 6.

---

# HANDOFF — item 106, remote services (launcher + page model, 2026-11-23)

Plan: `/workspace/webtmux-ios/plan-remote-services.md` (app master). Worktree `/workspace/webtmux-services`,
branch `feat/remote-services`, based on `feat/connection-ladder` (rebased onto 42511f1 on 2026-11-23), NOT local-main. No app worktree yet
(nothing built so far needs one).

## Done (all Go tests green: `./pkg/launch/... ./webtty/ ./pkg/tmux/ ./webtmux-launch/`; node 1624/0)

Tasks 1.1, 2.1, 2.2, 2.4 (the HTTP-aware front, below).

- `pkg/launch/services.go` (new file, additive): `Service`/`ParseServices` (option `@wt_services`, JSON
  `[{name,port,path}]`), `ReadServices` (`tmux show-options -gqv`), `ServiceManager` (one listener per service on
  `127.0.0.1:0`, never a wildcard; Sync opens/replaces/closes; a dead listener is re-listened on the next List),
  `PortDialer` (optional Attempt capability: `DialRemote(ctx, "127.0.0.1:<port>")`, one direct-tcpip channel per
  connection), `Frameable` (XFO / CSP frame-ancestors), `ParseListening` (`ss -ltn` and `netstat -ltn`),
  `Handler` (`/_launcher/services`, `/_launcher/services/detect`), `supervisor.startServices` (frontIntercept: replaced by 2.4).
- Touches to existing launcher code (kept to a few lines so rebases stay small): `front.go` frontConn reads up to
  512 bytes and hands them to `serveBrowser` (2.4); `supervise.go` has three new fields and one
  `defer s.startServices(frontCtx)()` line in `run`; `flow.go` sets `tmuxPath` on the main supervisor.
- `webtmux-launch/services_ssh.go`: `serviceAttempt` wraps the attempt `sshRunner.Start` returns (adds
  `DialRemote` = `ssh -W 127.0.0.1:<port> target`, riding the setup ControlMaster; ForwardCollision delegated).
  Local-mode runner is not wrapped.
- Server: `TmuxSetServices = 'i'` (webtty, write-authority, validated and canonicalised, 16K/64 entries) writes the
  global option `@wt_services`. The launcher list echoes `port` and `path` so the page can edit.
- Page (DOM-free): `resources/js/item-ref.js` (`kind:id`, legacy `@12`, migrateList/migrateKeys), `items.js`
  (kind registry: tmux, service), `services.js` (queryServices, detectPorts, serviceItems, displayMode,
  editPayload, add/edit/remove, liveServiceRefs). Tests: `test/item-ref.test.mjs`, `test/services.test.mjs`.
  Mirrored to `bindata/static/js`.

## HTTP-aware front (task 2.4, user decision 2026-11-23)

- `pkg/launch/front_http.go` (new): after the first byte (frontConn, unchanged rule) each connection is served
  request by request with `http.ReadRequest` / `Request.Write` / `http.ReadResponse` / `Response.Write`.
  `/_launcher/*` is answered by the launcher on ANY request of a kept-alive connection (presence `/_launcher/` →
  `{"launcher":true}`, then `frontHandler` = services/detect, else 404); everything else goes to webtmux over one
  upstream connection per browser connection (`dialForward`: the old frontHold loop); a 101 turns the connection
  into the old byte pipe both ways. First bytes that are not an HTTP/1 request line are piped as before.
- Kept: 127.0.0.1 only (listenFront untouched); the listener check (accept, no byte) does nothing; the first
  request for webtmux knocks (kickNow; also on a redial), a launcher request does not; the traffic report counts
  webtmux's exchanges only (bytes counted on the serialised streams); request target byte for byte, Host/Origin/
  cookies untouched; a browser close while webtmux answers reaches webtmux as a half-close (watchBrowser).
- New behaviour: a GET, HEAD or OPTIONS with no body on a reused upstream connection that died idle is sent once
  more on a fresh one if nothing came back (as net/http's Transport does); any other request (a bodyless POST,
  PUT, DELETE included: it could act twice) closes the browser connection with no answer
  (TestHTTPFrontDoesNotReplayAPost).
  Expect: 100-continue answered by the front. Header names canonicalised, framing re-written by net/http.
- Why not httputil.ReverseProxy: needs http.Server + http.Transport; the Transport pools upstream connections
  across browser connections (breaks the per-connection traffic parsers, hold and knock) and the Server rewrites
  responses and handles the upgrade via Hijack. Written in the file's header comment and the plan's Design.
- Pitfall found by the large-body test: never let a body reader flush the bufio.Writer that is copying it
  (bufio.Writer.ReadFrom reads into its own buffer); writes go through `noReadFrom`.
- `frontIntercept` is gone; `front.go` changes: frontConn calls `serveBrowser`; pipeFront's dial loop is
  `dialForward` (pipeFront kept for non-HTTP and the traffic tests).
- Tests: `front_http_test.go` (keep-alive mix of webtmux and launcher requests on one connection with one upstream
  connection; knocks; WebSocket upgrade with server push first; 8 MiB Content-Length and chunked uploads and a
  16 MiB chunked download, hashed; client closing mid-head, mid-body and while awaiting; replay on a dead idle
  upstream; non-HTTP pipe). `-race -count=5` green. e2e `webtmux-launch/test/e2e.sh` 3.14 has a one-connection
  curl check (webtmux, `/_launcher/`, `/_launcher/services`, webtmux).
- e2e (`WTL_RIG=svc106 webtmux-launch/test/run.sh`): 103 passed, 1 failed, 4 skipped. The failure, 3.16 "no reconnect
  attempt after the connection died", is 98's: the test waits for `reconnecting`, the ladder prints `connection ended`
  then `reconnected:`; it fails identically on feat/connection-ladder 42511f1 (baseline run lad106-e2e, finished: 102 passed, 1 failed
  (that same 3.16 check), 4 skipped; this branch has the one extra 3.14 check). Its "serving again
  after 30 s" figure is the 30 s wait, not the reconnect.

## Known limits / decisions to confirm

- (Resolved by task 2.4: the front answers `/_launcher/` on any request; no page retries.)
- `ssh -W` per connection: a service page opening many connections spawns many ssh clients (cheap with the mux,
  slow without it, e.g. Windows' OpenSSH has `noMux`). The app's own Transport (gomobile) should open real
  direct-tcpip channels.
- No `/_launcher` auth: it is on the launcher's 127.0.0.1 front like webtmux itself.
- tmux kind's preview/render in `items.js` is not filled (needs the stores' phase 1.2/1.3).

## Waits for 98 (feat/connection-ladder landing)

- 5.1: check and rebuild the service listeners at the SSH rung (`ServiceManager.Sync` on rung 2 rebuild; the
  forwards have no ssh process of their own, they dial through `s.cur`, so after a rung-2 rebuild they work again
  by themselves; only a liveness line `service: <name> not answering` is missing).
- This branch must be rebased with 98: conflict-prone spots are `supervise.go` (`run`), `flow.go` and `front.go`
  (frontConn's tail and the dialForward split of pipeFront). If 98 changes frontConn or pipeFront, keep its
  change and re-apply: frontConn ends in `s.serveBrowser(ctx, c, first[:n])`; the hold loop lives in dialForward.

## Waits for 102 (view description: scene content kind, panel/tab framing)

- Phase 1.2/1.3 (rekey Recents, Pinned, Last Used, Windows list, Expose, capture cache, view state, split
  regions' current item, one-window-one-view rule, other terminal's memory, swipe feed) rewrites code 102 owns.
- 1.4 and Phase 4 (app: item refs in the app, `service(url)` region kind as a WKWebView, snapshots for Expose, UI
  tests), and 2.3 (gomobile list/Detect API: the app's Go transport must implement `PortDialer`).
- 3.1 UI (Services group in the Windows sidebar), 3.2 (service items in the panels), 3.3 (iframe region / Open),
  3.4 (`verify-services.js`, must fail without the change), 3.5, all of 6.

## Next task

When 102's page phases land: 1.2 (key the lists by item ref), reusing `migrateList`/`migrateKeys`. Meanwhile
`verify-services.js` can be written against `services.js` with a stub launcher endpoint once 3.1's UI exists.

## How to run

Go: the docker command in HANDOFF-98.md with `-v /workspace/webtmux-services:/src`. Node: `node --test test/`.
