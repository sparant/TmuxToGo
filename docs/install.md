# Install

Requirements and every way to install tmuxtogo and the launcher.

## Installing ssh and tmux

`tmuxtogo-launch` needs an **ssh client where you run it** (not for this machine
or WSL), and **tmux where tmuxtogo runs**. It checks both and prints the right
command when one is missing; for reference:

| Where | ssh client | tmux |
|---|---|---|
| macOS | built in (`/usr/bin/ssh`) | `brew install tmux` — no Homebrew? install it from [brew.sh](https://brew.sh) first (or MacPorts: `sudo port install tmux`) |
| Debian/Ubuntu (incl. in WSL) | `sudo apt install openssh-client` | `sudo apt install tmux` |
| Fedora/RHEL | `sudo dnf install openssh-clients` | `sudo dnf install tmux` |
| Arch | `sudo pacman -S openssh` | `sudo pacman -S tmux` |
| Alpine | `sudo apk add openssh-client` | `sudo apk add tmux` |
| Windows 10 1809+ / 11, native | built in; if missing: Settings → System → Optional features → **OpenSSH Client**, or admin PowerShell `Add-WindowsCapability -Online -Name OpenSSH.Client~~~~0.0.1.0` | not available — use WSL or another machine |
| Windows → WSL | not needed | admin PowerShell `wsl --install`, reboot, open Ubuntu once to create your user, then `sudo apt install tmux` |

Windows' built-in OpenSSH has no connection multiplexing, so with a password
(rather than a key or agent) you are asked once per setup step instead of once.
`ssh-keygen` + adding your key to the target's `~/.ssh/authorized_keys` avoids it.

## Manual Installation

For when you want tmuxtogo on a machine permanently rather than launched on
demand. If you just want to reach a remote tmux from your laptop, [`tmuxtogo-launch`](launcher.md) is the shorter path.

### Prebuilt Binaries

Binaries are published as [release assets](https://github.com/sparant/tmuxtogo/releases).
They are not committed to the repository — `builds/` is untracked, so cloning gets
you source, not a binary. The repo is public, so downloading needs no token and no
`gh`:

```bash
curl -fsSL -o tmuxtogo \
  https://github.com/sparant/tmuxtogo/releases/latest/download/tmuxtogo-linux-amd64
chmod +x tmuxtogo
./tmuxtogo -w tmux new-session -A -s main
```

One asset per platform, named `tmuxtogo-<os>-<arch>`:

| Platform              | Asset                   |
| --------------------- | ----------------------- |
| Linux (x64)           | `tmuxtogo-linux-amd64`   |
| Linux (ARM64)         | `tmuxtogo-linux-arm64`   |
| Linux (ARM)           | `tmuxtogo-linux-arm`     |
| macOS (Intel)         | `tmuxtogo-darwin-amd64`  |
| macOS (Apple Silicon) | `tmuxtogo-darwin-arm64`  |
| FreeBSD (x64)         | `tmuxtogo-freebsd-amd64` |

`latest/download/` always redirects to the newest release — the same redirect
`tmuxtogo-launch --tmuxtogo-version latest` follows. To pin a specific version, swap it
for `download/<tag>/` (e.g. `download/v0.2.0/`).

Each release also carries a `SHA256SUMS` asset covering every binary in it. It is
a few hundred bytes, so verifying costs nothing:

```bash
curl -fsSL -O https://github.com/sparant/tmuxtogo/releases/latest/download/SHA256SUMS
sha256sum --check --ignore-missing SHA256SUMS      # want: tmuxtogo-linux-amd64: OK
```

(`--ignore-missing` because `SHA256SUMS` lists every platform and you downloaded
one. The name must match the asset name for the check to find it — download to
`tmuxtogo-linux-amd64`, not `tmuxtogo`, if you want to verify before renaming.)

### Installing on a fresh machine

Start to finish on a box that has never seen tmuxtogo. Only the first step needs
root, and only if tmux isn't there already.

```bash
# 1. tmux is the one prerequisite — tmuxtogo drives it, it does not replace it.
tmux -V || sudo apt-get install -y tmux        # or: brew install tmux

# 2. Fetch the asset for this machine, verify it, install it on PATH.
mkdir -p ~/.local/bin && cd "$(mktemp -d)"
BASE=https://github.com/sparant/tmuxtogo/releases/latest/download
curl -fsSL -O $BASE/tmuxtogo-linux-amd64        # match your os-arch from the table
curl -fsSL -O $BASE/SHA256SUMS
sha256sum --check --ignore-missing SHA256SUMS
install -m 755 tmuxtogo-linux-amd64 ~/.local/bin/tmuxtogo

# 3. PATH, if ~/.local/bin isn't on it yet.
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *)
  echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc; export PATH="$HOME/.local/bin:$PATH";;
esac

# 4. Confirm what you installed — a real release prints its version tag, not dev.
tmuxtogo --version

# 5. First run, bound to loopback.
tmuxtogo -a 127.0.0.1 -w tmux new-session -A -s main
```

**Loopback is the default, and the only plain-HTTP address tmuxtogo accepts.**
Authentication here is HTTP basic auth, which is fine over an SSH tunnel or on
loopback but not something to expose to a LAN unencrypted. `-a 127.0.0.1` plus
`ssh -L 8080:localhost:8080 host` is the safe remote setup (and is exactly what
`tmuxtogo-launch` automates). Any other address needs `--tls` or an explicit
`--allow-insecure-http`; see
[Reaching tmuxtogo from other machines](running.md#reaching-tmuxtogo-from-other-machines).

Two platform notes:

- **The tmux protocol-version pinning in the Docker deploy does not apply to a
  native binary.** That pinning exists only because the container attaches to the
  *host's* tmux across a bind-mounted socket, and the two tmux builds must agree.
  A native tmuxtogo talks to its own local tmux, so there is nothing to pin.
- **macOS:** the `darwin/arm64` binaries are ad-hoc signed by Go's linker even
  though they are cross-compiled from Linux, so they run on Apple Silicon as-is.
  A `curl`-downloaded binary does carry the quarantine xattr; if Gatekeeper
  objects, `xattr -d com.apple.quarantine tmuxtogo` clears it. Downloading with
  `gh release download` avoids the xattr altogether.

**Or skip this section.** To reach a machine's tmux from your laptop,
[`tmuxtogo-launch`](launcher.md) installs tmuxtogo on
the target over SSH, needing nothing there but `ssh` and `tmux`.
