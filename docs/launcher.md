# webtmux-launch

The launcher opens webtmux on any machine you can reach over SSH: it installs webtmux on the target, tunnels it to you and reconnects when the link drops.

## `webtmux-launch` flags

`webtmux-launch [flags] [<target>]` — the target is anything `ssh` accepts, or
nothing for this machine; see
[Naming the target](#naming-the-target) for ports, IPv6 and
`~/.ssh/config` aliases.

| Flag                               | Effect                                                                      |
| ---------------------------------- | --------------------------------------------------------------------------- |
| `--session <name>`                 | which tmux session to attach (default: the box's only session, else `main`) |
| `--no-browser`                     | print where the one-time login page is instead of opening it                |
| `--default-browser`                | open the system default browser (default: Google Chrome when installed)     |
| `--login`                          | sign a(nother) browser in to the running launcher's webtmux, then exit      |
| `--auth`                           | accepted and ignored: every launch signs in over SSH                        |
| `--fresh` / `--adopt-only`         | ignore a running instance / refuse to start one                             |
| `--webtmux-version vX.Y.Z\|latest` | which release to install                                                    |
| `--verbose`                        | echo the ssh command lines and say which binary source won                  |
| `--ssh`                            | go over SSH even when the target is this machine                            |
| `--no-update-check`                | do not ask GitHub whether a newer release exists                            |
| `--traffic-every <dur>`            | over SSH, print the browser's traffic every `<dur>` it moved; `0` is off    |
| `--traffic-log`                    | with each traffic line, rewrite a log on the target of that line's requests |

## Naming the target

The target is handed to `ssh` exactly as you type it, so anything `ssh` accepts
as a destination works:

| You have | Run |
|---|---|
| a host on port 22 | `./webtmux-launch linuxbox` or `./webtmux-launch you@203.0.113.10` |
| SSH on another port | `./webtmux-launch ssh://you@203.0.113.10:38242` |
| an IPv6 address | `./webtmux-launch ssh://you@[2001:db8::5]:38242` |
| a `~/.ssh/config` entry | `./webtmux-launch mybox` |
| this machine | `./webtmux-launch` (or `localhost`, or one of its own addresses) |
| tmux in WSL, from Windows | `webtmux-launch wsl`, or `wsl:Ubuntu-24.04` for a named distro |

`user@host:port` does **not** work — `ssh` reads that as a host literally named
`host:port`. A port goes either in an `ssh://` URL, as above, or in
`~/.ssh/config`, which is also where a jump host, a key file or anything else you
would pass to `ssh` as a flag belongs:

```
Host mybox
    HostName 203.0.113.10
    Port 38242
    User you
    # ProxyJump bastion.example.com
```

A short alias also names the launcher's saved settings for that machine
(`~/.config/webtmux-launch/mybox.json`), so `ssh mybox` and
`webtmux-launch mybox` stay the same thing.

**This machine** skips SSH entirely: webtmux runs on `127.0.0.1` directly (no
tunnel) and stops when the launcher exits; tmux and its sessions keep running.
All its spellings share one saved URL. Another user (`other@localhost`) or
another port (`ssh://localhost:2222`, typically a container's sshd) still goes
over SSH, and `--ssh` forces SSH for any target.

**WSL** needs no SSH either: commands go through `wsl.exe`, the Linux webtmux
runs in the distro, and WSL forwards its `127.0.0.1` port to Windows, so the
Windows browser opens it directly (if you set `localhostForwarding=false` in
`.wslconfig`, turn it back on). The Linux launcher run inside WSL works too —
that is ordinary "this machine" mode, and the URL opens in the Windows browser.
webtmux itself can't run natively on Windows: it needs tmux and a Unix terminal.

## What it does

**What it connects to**, in order:

1. **One webtmux already running on the target** — it adopts it: tunnel only,
   nothing deployed or started, and quitting the launcher leaves it running.
2. **Several running** — it asks which (port, session, uptime). Without a
   terminal it refuses rather than guessing, and names `--remote-port`.
3. **None running** — it starts its own, attached to the existing tmux session
   (asking if there are several, or use `--session`), or creates one. This
   instance dies with the SSH connection, but the tmux session survives, so a
   dropped link costs one SSH handshake and your panes are where you left them.

The URL is `http://127.0.0.1:<port>/tmux/<session>@<host>/` — a stable
port, and a path that says what webtmux carries — and the sign-in key is kept per target, so an open browser tab
reconnects by itself, across reconnects and launcher restarts.

**Which build is running.** When it adopts a webtmux that is not the build it
would have installed, the launcher still connects and prints a note naming both:

```text
note: this launcher wanted webtmux v0.5.0, but build c4a9ae0, built 2026-10-21 is running on linuxbox
      connecting to it as is — it runs inside a container, so it changes when that container's image does
      (--fresh starts the launcher's own build alongside it instead)
```

A build is named by its release tag where it has one, and otherwise by its
commit, which is also what the UI's build chip shows. The running build always
gets a date. That is its build date if it has one (`webtmux --version` prints it
from v0.4.0 on). An older binary falls back to its release date, or failing that
the date on its file. When the running build matches, the launcher prints no note.

**Updates.** A launcher downloaded from a release checks GitHub for a newer
release. It asks at most every 12 hours, caches the answer, and waits no more
than 3 seconds. If there is a newer release, it says so and recommends
downloading it:

```text
update available: webtmux v0.6.0 (released 2026-12-15) — this launcher is v0.5.0
  recommended: download webtmux-launch-darwin-arm64 from https://github.com/sparant/webtmux/releases/latest
```

`--no-update-check` or `WEBTMUX_LAUNCH_NO_UPDATE_CHECK=1` turns it off. Dev builds
of the launcher never check.

**The Chrome app.** On macOS, if you installed webtmux's page as a Chrome app (Chrome's *Install page as app…*), the launcher opens that app instead of a new tab, bringing an open one forward, while the sign-in from its last login still holds; otherwise the login runs in a tab as usual. With Chrome and no app installed, it prints where to find *Install page as app…*.

**Changing networks.** A dropped link is retried with backoff (1s doubling to
30s). The launcher also listens for the OS's network-change notifications. When
the laptop joins a network on which the SSH server is reachable, it reconnects
at once instead of finishing the backoff. If the link looks alive across a
change, it is checked straight away, not after the ~15s keepalives take to give
up. Waking from sleep counts as a change even when the laptop wakes on the same
network. The browser tab does the same on its `online` event, on regaining
focus and on becoming visible: it retries immediately, then in a short burst,
instead of every 10s.

**The browser's port is the launcher's.** Over SSH, the launcher listens on the
browser's port itself and passes each connection through to the SSH forward
unchanged, so it hears webtmux's retries. Mid-backoff, a page trying to
connect cuts the wait short. With the tunnel up, webtmux connecting gets the
tunnel checked at once, and one that stopped answering is reconnected within a
few seconds. Local mode needs none of this: webtmux listens on the browser's
port directly. webtmux run without the launcher is unaffected.

**What the browser's port carries.** Because every byte between the browser and
webtmux passes through that port, the launcher counts it. Once webtmux's first
load settles, and then each minute that had traffic, the console gets a line:

```
traffic, first load: 14 requests, 1.9 MB down, 6.2 KB up; active 2.4 MB/s (0.8s busy)
traffic, last minute: 212 requests, 310.4 KB down, 18.0 KB up; active 96.1 KB/s (3.4s busy), minute average 5.5 KB/s; in all 226 requests, 2.2 MB down, 24.2 KB up
```

A live page may never go a whole second quiet (link-health pings, tmux redrawing
a clock), so the first line comes at most 5 seconds after webtmux connects,
reading `traffic, first 5.0s:`. A quiet minute prints nothing, and the totals are
printed once more on exit.

- **active** is the link's speed while it is in use: bytes over the time something
  was moving. A busy period starts with the first byte, includes the wait for the
  answer to anything the browser sent, and ends at the last byte. Idle time
  between exchanges is left out, so a mostly idle minute does not drag it down.
- **minute average** is bytes over the whole minute, idle time included.
- **requests** are exchanges on one connection: the browser sends something and
  webtmux answers. A page fetch is one, and so is each keystroke whose echo
  comes back. Output a program prints on its own is not.

The count is webtmux's own traffic. The launcher's health checks are not in
it, and neither is what SSH adds on the wire (encryption, keepalives).
`--traffic-every` changes the interval, and `0` turns it off. Local mode has no
such port, so it has no count.

`--traffic-log` breaks each line down. Every time a traffic line is printed, the
launcher rewrites `~/.cache/webtmux/logs/traffic-<port>.log` on the target with
one line per exchange or push that the traffic line counted. Each line gives
what it was for (`http:page`, `http:static`, `ws:input`, `ws:capture-request`,
`push:output`, `push:layout`, …), when it started, and then the same fields as
the console: requests, bytes each way, and active rate. The records are taken at
the same instant as the console line, so their requests and bytes add up to that
line exactly. An exchange still running at that instant is split there, and the
rest is marked `continued` in the next log. The file is overwritten each time,
never appended to.

```
# 11-03 21:42:03.456 traffic, last minute: 100 requests, 3.3 MB down, 6.5 KB up; …
# 104 lines: 100 requests, 3.3 MB down (3460311 B), 6.5 KB up (6656 B)
ws:input                     11-03 21:41:05.200 conn 2: 1 request, 180 B down, 24 B up; active 4.9 KB/s (0.0s busy); answered in 31ms by output
ws:capture-request           11-03 21:41:10.231 conn 2: 1 request, 59.6 KB down, 310 B up; active 399.2 KB/s (0.1s busy); answered in 140ms by capture-data
push:layout                  11-03 21:41:19.371 conn 2: 0 requests, 2.1 KB down, 0 B up; active 205.1 KB/s (0.0s busy)
```

**Which webtmux gets installed.** The launcher carries no webtmux binary, so a
webtmux fix reaches existing launchers without updating them. It looks, in order:

1. **A webtmux already on the target**, if its `--version` matches what the
   launcher expects. An unconfirmable version (a `dev` build, or `latest`) is
   never reused.
2. **A directory you configured** — `--webtmux-source <dir>` or
   `$WEBTMUX_LAUNCH_SOURCE`. A missing asset there is an **error**, never a
   silent fallback to downloading.
3. **A binary next to the launcher**, so an unzipped folder of release assets
   works with no flags.
4. **The GitHub release.** A target with `curl`/`wget` downloads it directly and
   verifies the sha256 itself; one without internet is fed it over the SSH
   connection, so **a target never strictly needs internet.**

The version is **pinned** at build time — each launcher installs the release it
shipped in (`v0.5.0` for this one; `webtmux-launch --version` says) — so a launcher never
upgrades your remote mid-session; `--webtmux-version` overrides. Binaries are
cached by hash under `~/.cache/webtmux/webtmux-<sha>`, so repeat launches transfer
nothing and versions coexist.

**Security model: SSH is the way in.** Nothing about the URL is secret — it can
sit in browser history, bookmarks or a synced profile. What lets a browser in is
a session cookie, and the only way to get one starts with an SSH login:

1. The launcher keeps a 256-bit key per target in
   `~/.config/webtmux-launch/<target>.json` (0600). It sends it to webtmux as the
   first line of the SSH session's stdin; webtmux reads it from its environment
   (readable only by your uid) and drops it. It is never in a command line, so
   never in `ps`, and never in a log.
2. On a remote target webtmux listens on a **Unix socket** (0600, in a 0700
   directory) and the tunnel forwards to it, so the target's other users cannot
   connect at all. If the target's sshd refuses socket forwarding
   (`AllowStreamLocalForwarding no`), the launcher falls back to
   `127.0.0.1:<port>` there, says so, and remembers it for that target.
3. The launcher opens the browser on a small **login page file** (0600, in a
   0700 directory) that POSTs a **one-time token** to webtmux: an HMAC under the
   key, valid for 60 seconds and redeemable once. Only the file's path is on a
   command line. webtmux exchanges the token for an **HttpOnly,
   SameSite=Strict session cookie** that lasts 30 days.
4. Every page, asset, transfer and WebSocket needs that cookie. On top of it, a
   WebSocket must come from webtmux's own origin (no other site can drive your
   terminal), and a loopback-bound webtmux refuses any Host but
   `127.0.0.1`/`localhost` (no DNS rebinding).

Another browser, or a lost cookie: `webtmux-launch --login <target>` mints a
fresh login from the saved key — no SSH needed. To revoke every session for a
target, delete its `auth_key` from the config file; the next launch makes a new
one.

What this does not defend against: someone who can already act as your user
on this machine (they can read the key file — the same trust as `~/.ssh`), or
root on either machine. One residual, low-risk gap: browsers scope cookies to a
host, not a port, so the cookie is also sent to *other* services on
`127.0.0.1` if your browser is made to visit one from a 127.0.0.1 page — a
concern only if another local user runs a listener on this machine.
