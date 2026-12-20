# Security

This file is for people reviewing TmuxToGo and the TmuxToGo iPhone app before
trusting them with an SSH login. The iPhone app is a thin wrapper: everything
that touches SSH, keys or the host lives in this repository, where it can be
read and tested, and the app carries a pinned, unmodified copy of it.

Report a vulnerability privately to the maintainer (GitHub: open a private
security advisory on this repository) rather than in a public issue.

## Where the code is

| What | Path in this repository |
| --- | --- |
| Permission to listen or dial (the connection ladder's grant) | `pkg/launch/grant.go` |
| SSH transport for the iPhone app (golang.org/x/crypto/ssh): host-key pinning and trust on first use, keepalives, sessions, port and Unix-socket forwarding | `pkg/launch/sshx/sshx.go` |
| Client key generation (ed25519 from `crypto/rand`) and key parsing | `pkg/launch/sshx/keys.go` |
| In-process SSH server the transport is tested against | `pkg/launch/sshx/sshtest/` |
| The launcher: probe, install of TmuxToGo on the host, start or adopt, tunnel, supervision, reconnect ladder | `pkg/launch/` |
| One-time browser login and session cookie | `pkg/launchauth/` |
| The launcher's own endpoints (`/_launcher/`) and their token check | `pkg/launch/front_http.go` |
| Remote services: private (token-checked front end) and public forwards | `pkg/launch/services.go` |
| Connection diagnostics log, with the redaction applied to every line | `pkg/launch/connlog/` |
| Shell integrations (bash, Claude Code hooks) installed on request, and the JSON the app gets back | `pkg/integrations/`, `integrations/` |
| The desktop launcher, over the system `ssh` binary instead | `tmuxtogo-launch/`, `pkg/launch/transport.go` |

The app's own Go code (in the app repository, `go/mobile`) is gomobile glue:
it turns the calls above into functions Swift can call and passes events back.
It holds no SSH, key or install logic of its own.

## Threat model

What is protected:

- The SSH client key. It is made on the phone and never leaves it. Only its
  public half is shown, for the person to add to the host's `authorized_keys`.
- The host's identity. The first connect to a server shows the host key's
  SHA-256 fingerprint and connects only if the person accepts it; the key is
  then pinned for that server. A later connect whose host key differs from the
  pin fails (`sshx.HostKeyMismatchError`) and is never re-pinned silently. The
  pin is forgotten only when the person forgets it or edits the server's host
  or port.
- When connections are made. Only the connection ladder (and the setup before
  it, or a one-shot command with no session) can listen or dial: those take a
  grant that only `pkg/launch` can make (`pkg/launch/grant.go`, checked by
  `connectivity_lint_test.go`). A command that finds no connection fails and
  tells the ladder; it never dials. This covers the in-process SSH transport;
  the desktop launcher runs the system `ssh`, which connects as it sees fit.
- The web sign-in password (for a TmuxToGo that uses HTTP basic or digest
  auth) and the launcher's per-server login key (see below).
- The terminal. Its content and what the person types are never written to
  any log.

What TmuxToGo trusts:

- The host the person connects to, once its key is accepted. The person's
  account there runs TmuxToGo and tmux; anything on that host with the same
  account can already reach the terminal, so the app does not try to defend
  against it.
- The network is not trusted. Everything goes inside the SSH connection; on
  the phone the page is served from a listener on `127.0.0.1` only.

Known limits:

- Another app on the same phone can connect to the `127.0.0.1` port while a
  connection is up. What it reaches is TmuxToGo's own sign-in: without the
  one-time login token or the session cookie (both held only by the app's web
  view) it gets no terminal. The same holds for the launcher's endpoints and
  for private services (below).
- A service the person marks **Public** is reachable by every app on the
  phone, and by any website open in a browser there, for as long as the
  connection is up. That is the person's choice for that service.
- Trust on first use: a first connect over a network an attacker controls is
  only as safe as the person's check of the fingerprint.
- A compromised host controls the page the app shows. The page-to-app bridge
  below is built so that such a page still cannot reach the phone's secrets or
  steer the SSH connection anywhere.

## The launcher's endpoints and remote services (item 106)

127.0.0.1 is not private to one app. On a phone every other app (the iPhone
Duo shows two side by side) can open connections to it, and so can any
website in a browser: a page can send requests to `http://127.0.0.1:<port>/`,
and a Host check does not stop that (the Host is right). Services on the
remote machine often trust localhost (Jupyter, dashboards), so a bare
forward would hand them to every app on the phone.

- **The launcher's endpoints** (`/_launcher/`, `/_launcher/services`,
  `/_launcher/services/detect`) need the launch key's page socket token on
  every request, on the phone and on the desktop alike: `?t=<token>` or the
  `X-TmuxToGo-Launch-Token` header, compared in constant time; without it, or
  with a wrong one, the answer is 403 and nothing else happens. A launcher
  with no key refuses every request. The token is
  `launchauth.Key.PageSocketToken()`; TmuxToGo serves it in `config.js` to
  signed-in pages only (behind the `SameSite=Strict` session cookie), so only
  the app's own web view (or the desktop browser the person signed in) has it.
  It is fixed per server key, not per launch: it lasts as long as that
  server's sign-in key.
- **An adopted TmuxToGo** (one already running, which the launcher connects to
  without starting it) was not started with the launcher's key, so it serves
  no token the launcher knows. The desktop launcher's endpoints then refuse
  every request. The iPhone app's launcher instead takes a token from the
  app (`Deps.AdoptToken`): 32 random bytes made at each Start, kept in the
  app's memory and handed to its own web view directly, as a document-start
  script that sets `tmuxtogo_launch_token` only on the launcher's own
  `127.0.0.1:<port>` origin in the main frame. It never goes through TmuxToGo
  or tmux: a tmux option is shared by every client of that tmux server (two
  phones adopting one server would overwrite each other's), outlives the
  launch, and is readable by every process in every pane. Other apps and
  websites never see it, and it dies with the Start.
- **Private services** (the default; an entry in `@ttg_services` without
  `"public": true`). The service's own `127.0.0.1` port (one per service, so
  it runs at `/` on its own origin) is an HTTP front end, not a byte forward.
  It answers only requests that carry the service's cookie
  (`tmuxtogo_svc_<port>`, HttpOnly, `SameSite=Strict`, compared in constant
  time); anything else gets 403 before any SSH channel opens. The cookie is
  set by one address, `/__tmuxtogo/service-auth?ticket=<ticket>&to=<path>`,
  which `/_launcher/services` hands the signed-in page (as `open`); the page
  passes it to the app's service view (or a browser tab), which then goes on
  to the path on the same origin only. Ticket and cookie are HMAC-SHA256
  values under a secret made at each launcher start, so they die with the
  launcher; the page never stores them (Recents and Pinned keep the plain
  address). Authorised requests, WebSocket upgrades included, are proxied to
  `127.0.0.1:<port>` on the remote over the session's SSH connection by an
  in-process dial: no other listener exists. The launcher's cookies and
  every TmuxToGo session cookie are removed before a request reaches the
  service, in every mode. Cookies on `127.0.0.1` are shared across ports, so
  the web view sends TmuxToGo's session cookie to a service's front end too;
  in adopt mode the launcher does not know the adopted TmuxToGo's key (a
  person's host TmuxToGo with its own sign-in), so it cannot compute that
  cookie's name. It drops cookies by shape instead: TmuxToGo names its session
  cookie `tmuxtogo_` and 12 lowercase hex digits under any key
  (`launchauth.IsCookieName`, tested against `Key.CookieName`), and the
  launcher's own are `tmuxtogo_svc_<port>`. A TmuxToGo under HTTP basic auth
  hands a browser that answered the challenge a cookie of the same shape
  (random per start, HttpOnly, `SameSite=Strict`), so the page's files need no
  challenge each; it is dropped the same way. Every other cookie, the
  service's own, passes unchanged.
  The connection log's redaction drops the ticket (a 40+ character token).
  A listener iOS takes away while the app is suspended (connections refused,
  Accept silent) is found by the connection ladder's rung 1, whose check
  connects to every local listener (the page's port and each service's)
  and closes without sending anything, and whose rebuild listens again at the
  same address, so the same ticket and cookie stay valid; only when that
  address is taken does the service move to a new one, whose ticket and
  cookie differ (item 284). Nothing else re-makes a listener
  (`pkg/launch/listeners_lint_test.go`). A public forward opens its SSH
  channel on a connection's first byte, or after 250 ms of silence for a
  protocol where the server speaks first, so the rung's check opens none.
- **Service script** (Fix links, item 298, and the preview picture, item 354b).
  A private service's front end adds one tag to every HTML screen of the
  service, whether or not Fix links is on (a public service's plain forward
  adds nothing). The snapshot half and the location half of the script always
  run; the link half runs only with Fix links (`"fixLinks": true`, per service; off by default,
  offered only when the service's port here differs from its port on the
  remote), which the script's config says as `links`. The tag is
  `<script src="/__tmuxtogo/fix-links.js">`, added to the service's HTML screens
  (document requests, not a script's own fetches); the front serves that script
  (`pkg/launch/fixlinks.js`) from the service's own origin, behind the same
  cookie. To add it, the front asks the service for those screens
  uncompressed and unconditionally (it decompresses gzip or deflate if sent
  anyway; another encoding passes untouched), and marks a changed copy
  `no-store`. The service's Content-Security-Policy is never changed: when a
  header or a head `<meta>` policy would refuse the script, nothing is added.
  The script runs with the service page's own rights, so it could read what
  that page can. It does read the page's content for one purpose (item 354b):
  a small picture of the page's current state for TmuxToGo's tiles (a jpeg of
  at most 60 KB, drawn from a copy of the page's DOM with its computed styles,
  its already-loaded same-origin images and same-origin background images read
  from the cache). It draws one only when the frame's parent TmuxToGo page asks
  (the message must come from `window.parent` at one of TmuxToGo's two origins)
  or when the page is hidden, at most once every 2 seconds, and posts it to
  TmuxToGo's origins only (a reply goes to the asker's origin alone). It makes
  no network request except those same-origin cache reads, and sends no input
  values (password and file fields are blanked). The page accepts the picture
  only from the frame it made, at the service's origin, and only as a small
  image. Canvas, WebGL and video content, cross-origin images and web fonts may
  not appear; a service whose policy refuses `data:` images (for example
  `default-src 'self'`) gets the script but no picture. It
  rewrites, with Fix links on only, a clicked link naming a configured service's remote port to the
  local one and opens links to other hosts in a new tab (`noopener`). **Location only
  (Fix links off, the default):** the script reports the screen's own address (path, query and
  `#fragment`, from `location`) to the TmuxToGo page that frames it on load, `hashchange`, `popstate`,
  `pushState` and `replaceState`, so the service's address bar shows the `#fragment` after an in-page
  jump. In that mode it does not rewrite, block, follow or open any link (it registers no click
  handler), reads no page content for this and sends nothing but that address; the config it
  receives says `links:false` and lists no other service's port. The `pushState`/`replaceState`
  wrappers call the originals unchanged and then report. Its configuration is
  the configured services' port numbers and TmuxToGo's own two origins: no
  launch token, ticket or cookie. So a service with Fix links on learns the
  other services' port numbers (with it off the list is empty). The script posts only to TmuxToGo's origins;
  the page accepts a location from that frame's window, from the
  service's origin, for a private service with Fix links on or off, and only with a plain
  path; a request to open another service only with Fix links on. One message
  asks TmuxToGo to show another configured service at a path (a link between
  services, which needs that service's sign-in, kept by TmuxToGo): the page
  acts on it only for the shown frame and, where the browser reports it, only
  during a user's click. A service could use it to make a signed-in `GET` on
  another of your services, which its page can already do on `127.0.0.1` once
  that service has been opened.
- **Frame navigations** are counted per private service (a number, in the
  location answer), so the page can say "This link left the service" when a
  frame loaded something the launcher never saw. HTML screens loaded in the
  frame are marked `no-store`, with or without Fix links, so going back asks
  again.
- **Public services** (`"public": true`, chosen per service in the Services
  form: "Other apps on this device can reach it at 127.0.0.1:<port>"): a
  plain forward on a stable `127.0.0.1` port (the remote port when it is free
  here, else the next free one within 20 above it), shown in the service's
  row so the person can use it from another app. Turning a service back to
  Private closes that port.

## What the app stores, and where

| Item | Where | Protection |
| --- | --- | --- |
| SSH client private key (OpenSSH PEM, ed25519) | Keychain, generic password, service `com.sparant.tmuxtogo`, account `ssh-client-key` | `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`: readable after the first unlock since boot, never synced to iCloud, never restored to another device |
| Web sign-in user name and password, one per server | Keychain, same service, account `web-basic-auth.<server id>` | same |
| Saved servers: name, host, port, user, local port, pinned host key | UserDefaults (`targets.v1`) | app sandbox; no secret (a host key is public) |
| Launcher state per server, including the login key that signs TmuxToGo's one-time login tokens and session cookies (`auth_key`) | a 0600 file under the app's Application Support directory (`pkg/launch/config.go`) | app sandbox with iOS's default data protection; not in the Keychain |
| Downloaded TmuxToGo releases and their pinned checksums | the app's Caches directory | app sandbox; checked by sha256 before every install |
| The focused terminal's command line and its match trace (item 232) | in memory only: the sequence editor's view state while it is open, from the `appTrace` answer | never saved, never in the connection log or the scene log; asked for only by the open editor, answered only to a connection that may write (`-w`), never logged by TmuxToGo |
| Connection diagnostics log | in memory (newest 2000 events, 30 minutes); written to the host, in `~/.local/state/tmuxtogo/client-logs/`, after a connect when the person has it on | `connlog.Clean` strips login lines, tokens and PEM blocks from every line; callers never pass typed text, keys, passwords or terminal content |

The private key and the password are read from the Keychain only to start a
connection (the key) or to answer an HTTP auth challenge from the page's own
`127.0.0.1` origin (the password). Neither is logged, sent to the page or put
on any command line.

## The page-to-app bridge

The app shows the TmuxToGo page in a web view. The page can post messages to
the app on two script-message channels, and to nothing else: `tmuxToGoHost`
(the host bridge, documented in README.md § Host bridge) and `ttgios` (a socket
and viewport watcher the app itself injects). Every message is a JSON
dictionary; the app reads only the fields named below and ignores any other
type.

None of these messages reaches the Keychain, the SSH key, the host key pin,
the saved servers or the Go session's configuration, and none carries a host,
command or credential to the SSH side. The only effect any of them has on the
connection is the one listed for `socketClosed`, `helloResult`, `checkResult`,
`reconnectResult` and the `ttgios` socket events: they feed the reconnect
ladder, which can make the app check or rebuild the existing connection to the
same server with the same pinned key — the same thing a network change does.

The app's unit test `BridgeMessagesTests` pins these two lists against the app's
source and against this file: adding a message type to the app without adding
it here fails the test.

Accepted on `tmuxToGoHost`:

<!-- bridge-messages:tmuxToGoHost -->
| Message | What the app does with it |
| --- | --- |
| `hello` | Records the page's bridge version, commands, features and state; sends the page its layout profile |
| `settings` | Adopts the page's settings registry, to draw the app's own Settings screens |
| `openSettings` | Opens the app's Settings at a group |
| `find` | Opens the app's find field |
| `peek` | Shows a short note for a known tag |
| `swipe` | A two-finger swipe direction, handled like the app's own swipe |
| `swipeStep` | A vertical two-finger swipe: step the focused terminal in the current swipe order (feature swipeOrder) |
| `raiseKeyboard` | Raises the keyboard |
| `cursorTap` | A tap at a point on the terminal's cursor |
| `exposeFilter` | Opens the app's Exposé filter field |
| `notice` | Shows the page's one-line note as a card over the terminal for a few seconds (feature hostNotice) |
| `paste` | Text the person pasted in the page, into the app's compose field (not sent anywhere else) |
| `state` | The page's state (panel, input target, link, ...), for the app's view |
| `profile` | The page's echo of the layout profile it applied |
| `focusView` | Brings another view's window forward |
| `intent` | A tap that would change a panel, for the app to decide |
| `theme` | The page's colours |
| `ready` | The terminal is drawn: the loading cover goes |
| `loading` | The page's loading screen is up, with its background colour |
| `helloResult` | Answer to the reconnect ladder's hello check |
| `checkResult` | Answer to the reconnect ladder's socket check |
| `reconnectResult` | Answer to the reconnect ladder's socket rebuild |
| `socketClosed` | A terminal socket closed: a reconnect-ladder event |
| `pasteImageResult` | The answer to the app's own `pasteImage` command: the pasted file's path as text (put in the compose draft when asked) or why it failed, shown to the person (feature pasteImage) |
| `appTrace` | The answer to the editor's own `appTrace` command: the focused terminal's command line and match trace, shown in the open sequence editor and dropped when it closes (feature appTrace) |
| `openService` | Shows a remote service the person picked (its name and its forward's `http://127.0.0.1:<port>/` address from the launcher) in the app's own service region, and again (`renewed`) when the shown instance's sign-in address changes (a new launcher's ticket or port); the app loads only a loopback address there (feature services) |
| `closeService` | A window picked in the page: the app's service region closes (the service keeps running; feature services) |
<!-- /bridge-messages -->

Accepted on `ttgios` (field `ev`):

<!-- bridge-messages:ttgios -->
| Event | What the app does with it |
| --- | --- |
| `viewport` | The page's viewport size after a resize, for layout |
| `open` | A terminal socket opened: counted for the reconnect ladder |
| `close` | A terminal socket closed: a reconnect-ladder event unless the page closed it itself |
<!-- /bridge-messages -->

A service the app shows in its own region (item 106) is another web view, with
one channel of its own: `ttgServiceCopy`, posted by a script the app injects into
the service's page (it wraps `navigator.clipboard.writeText` and `write` and
listens for the `copy` event, then calls the original). Its messages are
`{ text, source }`; the service's own scripts can post them too, so the text is
treated as the service's copy and nothing more: the app puts it on the iOS
pasteboard (as the service's own clipboard write would) and hands it to the page
as the `adoptCopy` command, which adds it to the Clipboard ring. It reaches
nothing else, and is cut at 1 MB.

<!-- bridge-messages:ttgServiceCopy -->
| Source | What the app does with it |
| --- | --- |
| `writeText` | The service called `navigator.clipboard.writeText`: the text to the pasteboard and the Clipboard ring |
| `write` | The service called `navigator.clipboard.write` with a `text/plain` item: the same |
| `copy` | A `copy` event in the service (⌘C, `execCommand('copy')`): its text, else the selection: the same |
<!-- /bridge-messages -->

In the other direction the app calls the page's `window.tmuxToGoHost`
functions (profile, view, commands, settings, reading the copy buffers or the
visible text for the compose field); those carry layout and terminal-input
data only.

## Installing TmuxToGo on the host over SSH

When the host has no TmuxToGo, the launcher installs one over the same SSH
connection (`pkg/launch/deploy.go`, `source.go`, `bundle.go`):

- The binary for the host's platform comes from the app's bundle (developer
  builds carry TmuxToGo built from the pinned commit, with a manifest of sha256
  sums) or, otherwise, from the pinned TmuxToGo GitHub release, checked against
  the release's `SHA256SUMS`. A release whose files no longer match the sums
  the launcher saw the first time is refused as republished.
- The install path on the host is named after the binary's sha256
  (`~/.cache/tmuxtogo/tmuxtogo-<sha256[:12]>`); the host checks the sum again
  after the transfer and deletes a file that does not match.
- TmuxToGo is started under the person's own account. The per-server login key
  goes to it on the SSH session's stdin, never on a command line; TmuxToGo
  listens on a Unix socket in a 0700 directory (or `127.0.0.1` where the SSH
  server refuses socket forwarding) and only the session cookie bought with a
  one-time login token opens it.
- Installing tmux, when the person asks, runs the host's package manager; a
  sudo password, when one is needed, goes to `sudo -S` on stdin and nowhere
  else (`pkg/launch/install.go`).

## Each app release names its TmuxToGo commit

The app repository's `TMUXTOGO_PIN` file names the TmuxToGo commit every build
uses. `scripts/export-tmuxtogo.sh` copies that commit's `pkg/launch`,
`pkg/launchauth`, `pkg/integrations`, `integrations/`, `go.mod`, `LICENSE` and
this file into the app's `go/third_party/tmuxtogo`, records the commit in
`EXPORTED_FROM`, and refuses to overwrite a copy that was edited by hand
(`--check` verifies the copy against a fresh export). The bundled TmuxToGo
binaries and the page are built from the same commit, and a test keeps the
commit the app reports in its connection log equal to `TMUXTOGO_PIN`. To review
a release, check out the TmuxToGo commit its `TMUXTOGO_PIN` names.
