# HANDOFF-106 (2026-12-03, seventh agent): security (token + private/public services) — READ FIRST

## Threat (user decision 2026-12-03)
On the phone the app's gomobile launcher answered /_launcher/ on 127.0.0.1 with only a Host check, and each
service was a bare 127.0.0.1 byte forward. Other apps on the phone (the Duo runs two side by side) and any
website in a browser can send requests to 127.0.0.1 (the Host check passes), so localhost-trusting services
(Jupyter, dashboards) were open to every app on the phone. The desktop launcher already required the page
socket token on /_launcher/, but only when it had a page hub (desktop only).

## Mechanism (6d596f1, not landed)
- **Token on /_launcher/ everywhere**: `supervisor.launchToken` = `launchauth.Key.PageSocketToken()` from the
  target's key (flow.go), set on the phone and the desktop alike; `launcherAllowed` requires it (`?t=` or
  `X-Webtmux-Launch-Token`, `tokenEqual` = constant-time), fails closed without a key. Reused, not new: webtmux
  already serves it in config.js to signed-in pages (behind the SameSite=Strict session cookie) and the page's
  ServicesModel already sends `?t=` on every query, so the app's own web view sends it with no app change; a
  cookie or URL-scheme injection would have needed app work and a second secret. It is per server key, not
  per launch (the per-launch part is the services' secret below).
- **Private services (default)**: each service's 127.0.0.1:<random> listener is an http.Server
  (`servePrivate`/`privateHandler` in services.go) that answers only with cookie `webtmux_svc_<port>`
  (HttpOnly, SameSite=Strict) = HMAC(secret, cookie|addr); the cookie is set by
  `/__webtmux/service-auth?ticket=HMAC(secret, ticket|addr)&to=<path>` (303 to a same-origin path only).
  `secret` is 32 random bytes per ServiceManager (launcher start). `/_launcher/services` returns `open` (that
  address) besides `url`; the page shows a service by `openAddress(s)` (`open || url`: iframe src, browser
  tab, the hosted `openService` url) and never stores it (Recents/Pinned keep `url`). Authorised requests and
  WebSocket upgrades go through httputil.ReverseProxy over `m.proxy` (DialContext = the in-process
  PortDialer: sshx direct-tcpip on the phone, `ssh -W` on the desktop); no other listener. Host is kept (the
  service sees its own origin, as with the byte forward); the launcher's cookies and webtmux's session cookie
  (`supervisor.cookieName`) are stripped. The probe (alive/frameable) dials directly, not via the listener.
- **Public services (user addition 2026-12-03)**: `public: true` in @wt_services (absent = private, so existing
  entries stay private; webtty validServices keeps the flag). A plain byte forward (the old `serve`/`pipe`) on a
  stable port: the remote port when free here, else the first free one within `publicPortSpan` (20) above,
  else any. Info adds `public`, `publicPort`. Sync replaces a listener on a public/private flip (the public
  port closes). Page: the Services form has a Private / Public radio pair with "Only webtmux can open it." /
  "Other apps on this device can reach it at 127.0.0.1:<port>."; the row shows `public 127.0.0.1:<port>`.
- SECURITY.md: Known limits + new section "The launcher's endpoints and remote services (item 106)" + code table.

## Tests
- Go (pkg/launch): TestHTTPFrontLauncherNeedsTheTokenWithoutPageHub (no/empty/wrong/off-by-one/longer token
  refused, header and query accepted, no key refuses all), TestTokenEqual, TestPrivateServiceNeedsItsTicketAndCookie
  (bare address, wrong ticket, other service's ticket, forged cookie all 403 with no channel opened; cookie flags;
  `to` cannot leave the origin; launcher/webtmux cookies stripped, service's own kept, Host kept; one service's
  cookie does not open another; a new launcher's secret differs), TestPrivateServiceWebSocket (upgrade 403 without,
  101 + echo with), TestPublicServiceAndTheFlip (public on its port, next free port when taken, flip closes it,
  back again), TestParseServicesPublicFlag, TestStripServiceCookies; updated front/services tests to send the token.
  webtty: validServices keeps public. node: test/services.test.mjs (flag round trip, openAddress),
  test/host-services.test.mjs (app and browser tab get the open address, the visit keeps the plain one).
  verify-services.js: new entries private, form offers Private/Public with the explanation, Public stored, row
  shows the port, form reads it back, back to Private removes the flag and the row's port.
- Launcher e2e (webtmux-launch/test/e2e.sh `services_security_suite`, in 3.14): wrong token 403, website-style
  detect without token 403, a perl HTTP service on the target, private address without cookie 403, open address
  (ticket -> cookie) answers, port scan of every listening port in the launcher container finds the service
  only on the public port, public answers, flip to private closes the port.
- RUNS: see "Runs (security)" below.

## Left
- The app's gomobile launcher is built from go/third_party/webtmux (exported from b8ad780), so the phone gets the
  token check and private services only after this branch lands on local-main and the app re-exports
  (`scripts/export-webtmux.sh` refuses unlanded commits; hand edits are refused). Until then the app's VM test
  exercises the new page with the old launcher (no `open`: the page falls back to `url`).
- After landing: re-export + re-pin the app, rerun ServicesUITests on the VM (private service opens: the view
  follows the 303 and keeps the cookie in its per-service data store), and check typing in a private service.

## Runs (security)
- s106s-go: `go test ./...` (golang:1.23.12) on 6d596f1: every package ok (pkg/launch 57.7 s).
- s106s-e2e: launcher e2e (WTL_RIG=s106s) on 6d596f1: 113 passed, 0 failed, 4 skipped (was 105/0/4; +8 security checks, all PASS).
- s106s-vp (verify-page: services, host-bridge, state-sync, item-ref-migration, pinned-grid + required desktop-layout):
  node 1999/0, host-bridge 192/192, state-sync 13/13, item-ref-migration ALL PASS, pinned-grid 26/26,
  desktop-layout 235/235; verify-services failed only in the new checks (driver timing). Fixed in 7020635/next
  commit; s106s-vp3 (verify-services + desktop-layout): verify-services 52/52, desktop-layout 235/235, node 1999/0, EXIT=0.
- App VM run s106s-ui1 (pin 926e920, targeted service test): queued behind another lane's lease; see HANDOFF-106-app.md.

---

# HANDOFF-106 (2026-12-03, sixth agent): phase 4 page half done (32d7357) — READ FIRST

## State
- 32d7357 on feat/remote-services-2 (not landed): host bridge feature `services` (resources/js/host-bridge.js,
  service-frames.js, split-manager.js; mirrored to bindata). When an app hosts the page (`mgr.hosted` and the
  bridge set `services.host`), `ServiceFrames.open()` posts `{type:'openService', name, url, frameable}` and
  draws no iframe / opens no tab (the visit is still recorded, so Recents/Exposé/Last used/Pinned work); a window
  picked in the page afterwards posts `{type:'closeService'}` (once per open; `closeHosted()` from the window-pick
  path where the desktop closes its cover). Bridge command `openService {name}` = `pickItem(serviceItem)`
  (false for an unknown name, bad args, no launcher). hello lists feature `services` and command `openService`
  only when the manager has services. State: `services [{name,url,frameable,alive}]` (empty without a
  launcher), `launcher`, `focusedItem` (item ref of the focused view: `tmux:@N`, capture...; hosted, a service is
  never "shown" in the page, the app knows its own region). SECURITY.md lists `openService` / `closeService`.
- Not done: `serviceSnapshot` (app snapshots in tiles) — optional, the tiles show name/address.
- The app side (Swift, Go test, pin 32d7357) is in /workspace/webtmux-ios-106 (feat/services-app-106): see its
  HANDOFF-106-app.md. The app's Go launcher already answered /_launcher/services and /detect through launch.Run
  (startServices); new Go test TestServicesThroughTheAppConnection proves it (forward on 127.0.0.1 only).
- Owed at landing: the app's go/third_party/webtmux export (and its SECURITY.md, read by BridgeMessagesTests)
  can only be refreshed once this branch is on local-main (`scripts/export-webtmux.sh` refuses otherwise).

## Runs
- s106-vp1 (`verify-page.sh` with services, host-bridge, state-sync, item-ref-migration, pinned-grid +
  REQUIRED desktop-layout, VERIFY_NETWORK=none) on 32d7357: EXIT=0. node 1997/0 (7 new in
  test/host-services.test.mjs), go ./... ok, verify-services 45/45, host-bridge 192/192, state-sync 13/13,
  item-ref-migration ALL PASS, pinned-grid 26/26, desktop-layout 235/235.

## Next
- Phase 3.5's full page verify (w16-106-verify-full was never read) before landing; then land page + launcher on
  local-main, re-export into the app, re-pin the app to the landed commit.

---

# HANDOFF-106 (2026-12-02, fifth agent): on local-main b8ad780, Pinned holds services (3.2 done), page green — READ FIRST

## State
- feat/remote-services-2 had ALREADY landed: wave 12 merged it into integ/wave12-page (f20d698), now in local-main.
  So "merge local-main" was a fast-forward f599569 -> b8ad780 (waves 12–15: tile grid 233, sidebar list 251,
  scroll-free grids 252, desktop layout check 254 ...). No conflicts. Phases 1.2, 1.3, 3.1, 3.3, 3.4 were in
  that landing. The Services group is in the desktop-layout `sidebar` surface already (services-group.js) and
  verify-desktop-layout.js fakes the launcher with 2 services.
- Done now (not landed: this branch is local-main + 2 commits):
  - 8489e90 **3.2 Pinned for services**: preview-slots `winsFromState/storedWins/foreignWins(pip, {services})`
    own `service:<name>` entries only while a launcher answers (otherwise carried untouched, as before);
    pip-overlay draws a service tile from `SplitManager._serviceShot` (name, address, answering, how it opens;
    class `svc`, no stoplight, no capture polling, no hover preview), a tap = `pickItem` (iframe cover or browser
    tab), `servicesChanged()` (called from ServiceFrames._changed) re-adopts the stored set when a launcher comes
    or goes and repaints service tiles; `reconcileFeed` keeps/paints service terminals. split-manager: pin keys
    (⌃⌥I, ⌃⌥⇧I) and the toolbar's pin state act on the service shown over the focused pane (`_focusedService`);
    `webtmux-preview-pin` refuses a service without a launcher; `_pruneDeletedPreview` drops a pinned service
    only when the launcher says it is gone (`_itemLive`). services-group: a pin button per service row
    (sidebar's pin icon, `aria-pressed` from `previewIds`). Unit tests in test/preview-slots.test.mjs.
  - b54d59c verify-services.js 32 -> 45 checks (section 7 Pinned, section 8 launcher gone/back with the
    pinned entry carried through a pin edit); verify-desktop-layout seeds a pinned service.
- NOTE for anyone running verify-page.sh: it ends with `git checkout -- screenshots`, which WIPES uncommitted
  driver edits. Commit driver changes before a run.

## Runs (all /workspace/.runs/<name>.{log,exit})
- w16-106-e2e: launcher e2e (WTL_RIG=w16106) on b8ad780: 105 passed, 0 failed, 4 skipped. EXIT=0.
- w16-106-go: `go test ./...` (golang:1.23.12) on b8ad780: all ok. node: 1990/1990 after the change.
- w16-106-verify-svc3 (verify-page-slot, committed b54d59c): node 1990/0, go ok, verify-services 45/45,
  item-ref-migration ALL PASS, pinned-grid 26/26, pins-reorder 40/40, state-sync 13/13, sidebar-list 19/19,
  host-bridge 192/192, pinned-expose-scrub 17/17, desktop-layout (required) 235/235. EXIT=0.
- w16-106-verify-full: full page verify, every driver (launched at the end; hours). Not read yet. Known
  local-main flakes/failures are in the sections below and in WORKLIST; judge failures against a clean
  local-main rerun of the same driver before calling them 106's.

## What a desktop user can try (needs the launcher: `webtmux-launch <host>`, page from this branch)
1. Open the Windows sidebar: a Services group appears under the windows (only through the launcher).
2. + Add service: name `grafana`, port `3000` (path optional) -> Save. Or Detect -> "+ Add" on a listed port.
3. Click the row: a frameable service draws over the focused pane (strip: ↗ open in a browser tab, × close);
   a service that refuses framing opens in a new browser tab. It joins Recents, Exposé, Last used, ⌃⌥L.
4. Pin icon on the row (or ⌃⌥I while it is shown): a tile in the pinned bar; click the tile to show it.
5. ✎ edits, × removes (stops forwarding; the remote service keeps running).

## What phase 4 (app) needs from the page
- Hosted display: `ServiceFrames.open/mode` call `displayMode(s, {hosted:false})` even when hosted. Add a
  page -> app message `{ type: 'openService', name, url, frameable }` (feature `services`, listed in hello's
  features) and use it in `open()` when `mgr.hosted` (no iframe cover, no window.open); the app's scene shows a
  `service(url)` region (WKWebView), Close closes only the view. The page still records the visit
  (`noteItemAccess(serviceItem(name,{url}))`), so Recents/Exposé/Last used/Pinned work unchanged.
- App -> page: the bridge has no pick command today; add `openService { name }` -> `mgr.pickItem({kind:'service', id:'service:'+name, session:'', name})`, and
  optionally `serviceSnapshot { name, png }` so Exposé/Last used/Pinned tiles show the app's snapshot
  (hook: `SplitManager._serviceShot` returns text lines today; tiles are xterms, so a picture needs an <img> path
  in pip-overlay `_paintService`, last-used-panel `_captureShot`, expose-overlay).
- State fields for the app: the hello/state blob has no services yet. Add `state.services = [{name, url,
  frameable, alive}]` (from ServicesModel.services) and `state.launcher = bool`, and `state.focusedItem`
  (`service:<name>` when a service is shown) so the app can label the region. Ids are item refs: windows
  `tmux:@N` (bare `@N` still read), services `service:<name>`; the 'pip' set stores both.
- Launcher side: the app's launcher (gomobile, webtmux-ios go/mobile) must answer `/_launcher/services` and
  `/_launcher/services/detect` on its front (pkg/launch Handler; the sshx attempt is a PortDialer), or expose
  ServiceManager list/detect in the Session API (task 2.3, app half). Without it the page shows no services
  hosted (the group hides, stored entries are kept).
- Edits: the Services group's add/edit/remove/Detect work hosted as-is (server action 'n', TmuxSetServices).
- App-side 1.4: the app's own stores of window ids (Last used steps, Exposé filter, other terminal) must read
  `tmux:@N` and bare `@N`, and keep `service:<name>` entries.

---

# HANDOFF-106 (2026-11-30, fourth agent): merged local-main e24392d, message letter 'n', verify failures sorted — READ FIRST

- Merged local-main e24392d (item 232 phase 1) into feat/remote-services-2 (merge 14f3a2c). 232 took 'l'
  (TmuxAppTraceRequest) and 'm' (TmuxSetSequenceGroups); **TmuxSetServices is now 'n'** on both sides
  (webtty/message_types.go, terminal-unit.js MSG, service-frames.js MSG_SET_SERVICES; write-guard test lists
  'n' as mutating). Input letters checked unique; 231/233 branches use nothing past 'm'. host-bridge.js
  auto-merged (106 never touched it); verify-host-bridge 192/192 on the merge.
- Failures of p106-verify / p106-verify-2, each rerun on a clean e5d846e checkout (/workspace/webtmux-lm-check,
  runs p106-lm-base, p106-lm-base2):
  - 106's (stale drivers, fixed): verify-item-ref-migration (A/B "no strip entry is ... the service": phase 3 keeps
    a service entry in the durable strip, no tab without a launcher; now checks visibleRecents) 1aa02ce;
    verify-reconnect-no-detour "its view is saved on the server" (regex read bare @N, the blob holds tmux:@N) f9bdf27.
  - Fail the same on local-main (not 106): copypeek (16), hold-scrub (8), link-health (2), first-paint (1),
    image-paste (/tmp/wt-img.sock missing), touch-copy ("a refused read opens the paste box"), ux5 (5),
    split-window-close (1, want @9 got @0), reconnect-no-detour "the region sent its landing" (1).
  - Flaky: find-highlights (14/16 once, 16/16 on the branch before and after, and on the base).
- p106-fix-1 (node 1904/0, Go ./... ok, the drivers above + services, host-bridge, recents-strip, state-sync): only
  the base's reconnect-no-detour "landing" check fails. `make verify-assets` ok. e2e p106-e2e-2 105/0/4 skipped.
- Full verify on the merge: run `p106-full-1` (/workspace/.runs/p106-full-1.{log,exit}); expected red only on the
  local-main failures listed above. Read it before landing.

---

# HANDOFF-106 (2026-11-29 evening, feat/remote-services-2 rebased on local-main e5d846e) — READ THIS SECTION FIRST

Worktree /workspace/webtmux-services2. Not landed (do not land before the runs below are read).

## Done this session (third agent)
- Rebased onto local-main e5d846e (107 view-swap fix, 228, 102r1, 225c, 138). One conflict (split-manager
  `_confirmSwap`): 107's swapStep flow kept, its own-section write now `storedView(v)` (item refs). 107's
  `swapShows` compares through `tmuxIdOf` (a live view holds bare ids, a stored section refs); its test
  `view-swap-converge` expects the stored `tmux:@1`. 107 did not touch the verify-view-swap/other-terminal/
  view-profiles drivers, so phase 1's driver changes stand as they were. node 1901/0, Go `./...` all ok
  (offline docker), `make verify-assets` ok.
- Phase 3 (page), commits b5a6a70, f5b5f0a, a5221d8, 9920d8b:
  - view-item.js: KIND.SERVICE ('service:<name>', glyph ◍; persist, recents, mru, expose). serviceItem().
  - services.js: `withToken` (`?t=` + webtmux_launch_token on every /_launcher query), `ServicesModel`
    (refresh/emit, whole-list writes over MSG 'l' = TmuxSetServices, detect; only the latest query lands).
  - service-frames.js (new): ServiceFrames on SplitManager (`mgr.services`): polls every 30 s; pick = iframe
    cover over the focused pane (strip: name, ↗ open in a tab, × close; service keeps running) when frameable,
    else `window.open(url,'_blank','noopener')`; either is a visit (noteItemAccess). A window picked into that
    pane closes the cover (goToWindowIn). Removed/unframeable services close their covers.
  - split-manager: SERVICE kind ops; `_itemOf` (cover = the view's item); `_otherItems` adds configured
    services (Exposé tiles via `_serviceShot`, ⌃⌥L walk); Last used stops (last-used.js isServiceStop/isItemStop,
    last-used-panel draws them like captures, tap = pickItem); `_standingDown()` hides service tabs while no
    launcher answers (entries kept, never pruned until the launcher has said the service is gone).
  - components/services-group.js (new) + sidebar.js: Services group under the Windows list: rows (dot =
    answering, click shows it), ✎ edit, × remove, + Add service form (name/port/path, errors inline), Detect
    (ports not yet configured, "+ Add" prefills). Hidden without a launcher; no editors on a read-only server.
  - screenshots/harness/verify-services.js: fake launcher endpoint (page.route) answering from the real
    @wt_services the page wrote, two stub services (18181 frameable, 18182 XFO DENY). 32/32 on the branch;
    on local-main it fails at once (`manager.services` undefined), log /workspace/.runs/p106-svc-base.log.
- NOT done in phase 3: **Pinned** for service items (task 3.2's Pinned). The pin bar / Pinned grid
  (pip-overlay.js) is built around live window terminals (capture cache, polling, `dropWindows` by the window
  directory); service entries in the 'pip' section are carried (phase 1 foreignWins) but not drawn. Needs a
  non-terminal tile path in pip-overlay `_buildTile/_paint/_syncTiles` and a pin action for the focused service.

## Runs launched at the end (do not edit the worktree until both have finished)
- `p106-verify`: full page verify, every driver in screenshots/harness/verify-*.js (162, incl.
  verify-item-ref-migration and verify-services): /workspace/.runs/p106-verify.{log,exit}. Takes hours.
- `p106-e2e`: launcher e2e (`WTL_RIG=w10106 bash webtmux-launch/test/run.sh`): /workspace/.runs/p106-e2e.{log,exit}.
Read both, fix any failures on this branch, then plan 3.5's landing (page + launcher on local-main).

## Phase 4 (app) needs
- 1.4 app item refs (the app's own stores of window ids, if any, read `tmux:@N` and bare).
- gomobile Session API in webtmux-ios go/mobile: expose the ServiceManager list/detect (the sshx attempt
  already implements launch.PortDialer) so the app gets `[{name,url,frameable,alive}]` without HTTP.
- Host bridge: the page must tell the app when a service item is picked (today `ServiceFrames.open` treats a
  hosted page like the desktop: `displayMode(s, {hosted:false})`); add a bridge command (e.g. `openService
  {name,url}`) and switch `open()` to it when `mgr.hosted`; the scene gets a `service(url)` region content kind
  (WKWebView), Close closes the tab only; snapshots back to the page for Exposé/Last used tiles
  (`_serviceShot` is the hook). Pinned on the phone comes with the pip work above.
- The Services group's editors work hosted as-is (same server action).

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
