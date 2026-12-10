# Running tmuxtogo

Starting tmuxtogo on the machine that runs tmux, signing in, options and reaching it from other machines.

## Basic Usage

```bash
# Start with tmux (auto-generates credentials)
tmuxtogo -w tmux new-session -A -s main

# Output:
# ========================================
#   Authentication Required (default)
#   Username: admin
#   Password: <random-32-char-password>
# ========================================
```

## Custom Credentials

```bash
tmuxtogo -w -c user:password tmux new-session -A -s main
```

## Disable Authentication (not recommended)

```bash
tmuxtogo -w --no-auth tmux new-session -A -s main
```

## Common Options

| Flag                         | Description                                                |
| ---------------------------- | ---------------------------------------------------------- |
| `-w, --permit-write`         | Allow input to the terminal (required for interactive use) |
| `-p, --port PORT`            | Port to listen on (default: 8080)                          |
| `-a, --address ADDR`         | Address to bind to (default: 127.0.0.1)                    |
| `-c, --credential USER:PASS` | Set custom credentials for HTTP Basic Auth                 |
| `--no-auth`                  | Disable authentication (NOT RECOMMENDED)                   |
| `--ws-origin REGEX`          | Regex for allowed WebSocket origins (default: same origin) |
| `--allowed-hosts NAMES`      | Host headers to accept (default on loopback: loopback only) |
| `--unix-socket PATH`         | Listen on a 0600 Unix socket instead of TCP                |
| `--launcher-auth`            | Sign in with `tmuxtogo-launch` tokens (set by the launcher) |
| `-t, --tls`                  | Enable TLS/SSL                                             |
| `--tls-crt FILE`             | TLS certificate file                                       |
| `--tls-key FILE`             | TLS key file                                               |
| `--allow-insecure-http`      | Serve plain HTTP on a non-loopback address (see below)     |
| `-r, --random-url`           | Add random string to URL path                              |
| `--reconnect`                | Enable automatic reconnection                              |
| `--once`                     | Accept only one client, then exit                          |

Run `tmuxtogo --help` for all available options.

Two defaults guard a browser-reachable terminal whatever the auth mode. A
WebSocket is accepted only from a page tmuxtogo served itself (`--ws-origin`
widens that), so no other website you visit can open your shell. And when
tmuxtogo is bound to loopback (or a Unix socket), it refuses requests whose
`Host` is anything but `127.0.0.1`/`localhost`/`::1`, which defeats DNS
rebinding; behind a reverse proxy on the same box, name the proxy's host with
`--allowed-hosts`.

## Reaching tmuxtogo from other machines

tmuxtogo serves plain HTTP on loopback and nowhere else unless you say so. With
plain HTTP on a network address, anyone who can watch the network sees the
password and every keystroke, and can tamper with tmuxtogo. Ways to reach it
from another machine, most secure first:

1. **SSH: `tmuxtogo-launch`, or `ssh -L`.** Leave tmuxtogo on loopback and let SSH
   carry and encrypt the connection. `tmuxtogo-launch <target>` does all of this
   for you; by hand it is `ssh -L 8080:localhost:8080 <host>`, then
   <http://localhost:8080>. Plain HTTP is fine here: the browser only talks to
   your own loopback, and SSH encrypts everything in between.
2. **HTTPS from tmuxtogo itself.** `--tls --tls-crt cert.pem --tls-key key.pem`
   with a certificate your browsers trust (your own CA, Let's Encrypt, or
   `tailscale cert` on a tailnet). tmuxtogo then opens its WebSocket as `wss://`
   automatically.

   ```bash
   tmuxtogo -a 0.0.0.0 -p 8443 --tls --tls-crt cert.pem --tls-key key.pem -w tmux new -A -s main
   ```

3. **An already-encrypted network: Tailscale, WireGuard, or a TLS proxy.**
   Traffic between tailnet devices is encrypted by Tailscale, so plain HTTP over
   it is not readable by the networks in between. Either keep tmuxtogo on loopback
   and let `tailscale serve --bg 8080` put real HTTPS in front of it (it needs
   HTTPS certificates turned on for the tailnet; add the `*.ts.net` name with
   `--allowed-hosts` so the loopback Host check accepts it), or bind the
   Tailscale address and say you know the network is encrypted:

   ```bash
   tmuxtogo -a 100.x.y.z --allow-insecure-http -w tmux new -A -s main
   ```

   A container whose port is published only on the host's loopback
   (`127.0.0.1:8090:8090`) is the same case: tmuxtogo listens on `0.0.0.0`
   *inside* the container and cannot see that the host publish is loopback-only,
   so pass `--allow-insecure-http` there too.

`--allow-insecure-http` (or `GOTTY_ALLOW_INSECURE_HTTP=true`) only turns off the
refusal. It does not encrypt anything, and tmuxtogo logs a warning at startup
whenever it is in effect.

There is **no config file**: every option is a flag, and every flag has a
`GOTTY_*` environment variable (shown in `--help`).

## Watch-only mode

Start tmuxtogo without `-w` to watch, hover-preview and browse Exposé, with anything that changes tmux or the machine turned off, including switching windows, which others attached to the session would see. Those controls are greyed out and say why.
