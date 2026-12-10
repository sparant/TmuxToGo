# Building from source

Build, test, project layout and the tech stack.

## Architecture

```
Browser                              Go Backend
+------------------+                +------------------+
| xterm.js         |<--WebSocket-->| tmuxtogo server   |<--PTY--> tmux
| Lit.js Sidebar   |   (extended)  | tmux controller  |
| Touch Controls   |               |                  |
+------------------+                +------------------+
```

Protocols: [WebSocket](reference/websocket-protocol.md), [launcher socket](reference/launcher-socket.md), [host bridge](reference/host-bridge.md).

## Build from Source

```bash
# Clone the repository
git clone https://github.com/sparant/tmuxtogo.git
cd tmuxtogo

# Build for current platform
make build

# Or cross-compile for all platforms
make cross-compile
```

**No Go toolchain?** `make docker-artifact` builds in a pinned container instead
and writes `builds/tmuxtogo-<os>-<arch>`:

```bash
make docker-artifact                             # -> builds/tmuxtogo-linux-amd64
make docker-artifact DOCKER_PLATFORM=linux/arm64 # -> builds/tmuxtogo-linux-arm64
```

The repo's `Dockerfile` is that build (`--target artifact`); it exports the binary
as a file rather than an image, so there is nothing to tag or clean up. It is also
the supported way to consume TmuxToGo from another repo's image build: build the
artifact, then `COPY` it in — the binary is `CGO_ENABLED=0` static with embedded
assets, so it needs nothing from the builder image at runtime.

### Reproducible builds

From v0.1.1, a released binary can be re-derived from its source by anyone:

```bash
make release-from-commit REF=v0.1.1   # -> builds/tmuxtogo-* + SHA256SUMS
```

Compare the result against the release's published `SHA256SUMS` — they match, on
any machine, in any directory, at any time. The build needs only `git` and
`docker`; the Go toolchain is a pinned container, so there is nothing to install
and nothing to match by hand.

What makes that hold, since none of it is automatic:

- **The build stamp is the commit's own timestamp**, not the clock. `date` in a
  build makes every binary of one commit unique, which is precisely what stops
  anyone from checking a published one.
- **`-trimpath` and `-buildvcs=false`.** Without them a Go binary carries the
  directory it was compiled in (`-s -w` does *not* strip those), so the same
  source built in two places is two different binaries.
- **The compiler is pinned to an exact patch version** (`GO_VERSION` in the
  Makefile, matched by the Dockerfile and the launcher's Makefile — a test fails
  if the three drift apart). A different compiler is a different binary.
- **The source is a `git archive` of the ref**, so nothing uncommitted, untracked
  or left over from a previous build can reach the compiler. A build from a dirty
  tree stamps `-dirty` and cannot be mistaken for a tag.
- **`GOFLAGS`, `GOEXPERIMENT`, `GOAMD64`, `GOARM` and `GO386` are pinned** at
  their current defaults so a caller's environment cannot change the output.

```bash
make verify-repro REF=v0.1.1   # builds it twice, in two directories, and diffs
```

`verify-repro` is the check that matters: building twice in one place proves
almost nothing, because the inputs that leak are the ones that differ *between*
places. Binaries published before v0.1.1 were built without any of this and
cannot be reproduced — for those, the published `SHA256SUMS` is the only record.

## Developing against a local build

Point the launcher at a build directory instead of a release. `make
cross-compile` writes the same filenames a release publishes, so no copy step is
needed:

```bash
make cross-compile
export TMUXTOGO_LAUNCH_SOURCE=$PWD/builds
tmuxtogo-launch testbox            # deploys what you just compiled
```

Or bake it in and skip the export entirely:

```bash
make cross-compile
make launcher-dev && ./builds/tmuxtogo-launch testbox
```

Precedence, highest first: `--tmuxtogo-binary <file>` › `--tmuxtogo-source <dir>` ›
`$TMUXTOGO_LAUNCH_SOURCE` › the `make launcher-dev` default › the GitHub release.
An invalid configured directory is a **hard error**, never a fallback to
downloading. Each run prints the source, its sha and the build's age — check that
line when a fix "doesn't take" (you may have forgotten `make cross-compile`).

A local source's hash is computed from the same bytes, so it guards against a
truncated read but is **not** an authenticity check like a release's
`SHA256SUMS`. That's why a local source must be configured explicitly and is
never auto-detected.

The end-to-end suite (`make -C tmuxtogo-launch e2e`) stands up a throwaway
sshd+tmux container and tests probe, deploy, tunnel, adopt, split-view,
durability and reconnect against it, offline.

## Project Structure

```
tmuxtogo/
├── main.go                 # CLI entry point
├── server/                 # HTTP server & WebSocket handlers
├── webtty/                 # WebTTY protocol implementation
├── pkg/tmux/               # Tmux controller
├── backend/localcommand/   # PTY backend
├── bindata/static/         # Embedded web assets
│   ├── js/
│   │   ├── tmuxtogo.js      # Main frontend
│   │   └── components/     # Lit.js web components
│   └── index.html
└── resources/              # Source assets (for development)
```

## Building

```bash
# Development build (copies fresh assets)
make dev

# Production build
make build

# Cross-compile all platforms
make cross-compile

# The same, in the pinned container — no local Go needed
make docker-cross-compile

# Cross-compile + builds/SHA256SUMS, then print the gh publish command
make release-binaries

# Create release archives (tarballs)
make release

# Check bindata/static still matches resources/ (also run by `make test`)
make verify-assets
```

## Tech Stack

- **Backend**: Go, gorilla/websocket
- **Frontend**: xterm.js 6.0 (`@xterm/xterm@6.0.0`, with `addon-fit@0.11.0`,
  `addon-webgl@0.19.0`, `addon-unicode11@0.9.0`), Lit.js, Tailwind CSS (built ahead of time by `scripts/vendor-libs.sh`; TmuxToGo loads no libraries from the network)
