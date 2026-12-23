# Launcher socket and services

The launcher socket, service frame addresses and service ports.

## Service frame address

A private service's front end (`pkg/launch/services.go`) records, per service, the address its frame
last navigated to: a `GET` with `Sec-Fetch-Dest` `iframe` or `document` (and mode `navigate`) that was
answered 2xx with `text/html`. Only the path and query are kept (no cookie, header or ticket), in
memory, until the service is removed or moves to another port. Subresources, scripts, fetches,
non-HTML and error answers are ignored. A frame nested inside the service's own page looks the same
to the front and is recorded too; public services (a raw forward) and in-page changes (a `#fragment`
jump, `pushState`) are not seen by the front.

The page learns those in-page changes from the small script the front adds to a private service's HTML
screens (`pkg/launch/fixlinks.js`). Even with Fix links off the script runs in location-only mode: it
tells the page the screen's own address, including its `#fragment`, on load, `hashchange`, `popstate`,
`pushState` and `replaceState`, so the service tab's bar follows a clicked in-page anchor. In that mode it
changes, blocks and follows no link and reads and sends no page content. A service whose
Content-Security-Policy refuses the script keeps the recorded address without a `#fragment`.

`GET /_launcher/services/location?name=<service>&t=<token>` answers `{"name":"nb","path":"/book/a.html?x=1"}`
(`path` is `""` before any navigation, always `""` for a public service), `404` for an unknown
service, and `403` without the token like every `/_launcher/` path. The page asks it when the frame
loads (no polling) to show the address in the service tab's bar, keep the bar's back/forward list, and
open the current address.

## Service ports

A private service listens here on the port number it has on the remote machine when that port is
free, else on any free port (a public service keeps its search for a stable port). The re-listen of
the connection ladder keeps a service's address. Each entry of `GET /_launcher/services` carries
`localPort`, `remotePort` (the configured port) and `mismatch` (`true` when they differ; absent
otherwise), so the Services list can say "Port differs: links to <remotePort> won't open" on the row.

The private service's front end rewrites a redirect's `Location` header whose host is `localhost` or
`127.0.0.1` and whose port is a configured service's remote port to that service's local port (path
and query kept; only when that service exists; response bodies are never touched).

## Launcher socket

Through `tmuxtogo-launch` (over SSH), the browser page can join the launcher's connection ladder as
its rung 4, `page-sockets` (`pkg/launch/pages.go`, `front.go`). Then the page's terminal
sockets recover on the ladder's one back-off, and the page can show what the ladder is doing. The
page talks to the launcher over one WebSocket, the **launcher socket**. It ends at the launcher, not
at TmuxToGo, so it keeps working while the tunnel is down. This section is the contract the page
builds on. Version 1: `hello.ladder` is `1`.

**Who serves it.** Only `tmuxtogo-launch` (`launch.Deps.PageSockets`), and only in its SSH mode with
its own TmuxToGo. Local mode has no front, and adopt mode has no launch key. The iPhone app's
launcher never serves it: `PageSockets` is off whenever `Deps.Ladder` is set, because the app's own
page rungs 4–6 own its pages. With no launcher socket, a request for `__launch` goes to TmuxToGo like
any other request. TmuxToGo answers unknown paths with the index page (200, not 101), so the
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
- TmuxToGo serves the token in the page's config as `tmuxtogo_launch_token`, under `--launcher-auth`;
  the value is `''` otherwise. The config is inline in the index (no fetch before the page's code
  runs) and also served as `config.js` for a custom index.
- Both sit behind the session cookie, which is `SameSite=Strict`. A cross-site `<script>` include
  or frame therefore gets the 401 instead of the token, so only a signed-in page can read it.
- The launcher holds the same key, so it checks the token itself.
- It isn't a cookie or a login token, because each of those is signed under a different purpose.

An old remote TmuxToGo serves no token. A page without one doesn't open the launcher socket, and
recovers on its own.

**Messages.** Each message is one WebSocket text message holding one JSON object, with its kind in
`type`. Fields not listed here may appear later; ignore them.

Down (launcher → page):

| `type` | Fields | When |
|---|---|---|
| `hello` | `launcher: "tmuxtogo-launch"`, `ladder: 1`, `page: "<page id>"` | first message, at once on upgrade |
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
  `<prefix>ws?…&lp=<page id>`, using `hello.page`. The front routes such a connection to TmuxToGo
  unchanged but doesn't knock, because the page reports through its launcher socket. Terminal sockets
  without the marker, or with an unregistered id, knock as before. TmuxToGo ignores the extra query
  argument.
- The launcher socket closing (the launcher quit or restarted) means owner `page`.
