#!/usr/bin/env bash
# Stand up the launcher's throwaway test rig and run the end-to-end suite.
#
#   tmuxtogo-launch/test/run.sh            # build everything and run the suite
#   tmuxtogo-launch/test/run.sh --shell    # drop into the client container instead
#   tmuxtogo-launch/test/run.sh --keep     # leave the containers running afterwards
#
# Two containers on a private network: a "Mac" (Go toolchain + ssh + curl) that
# runs tmuxtogo-launch, and a target that has only sshd and tmux — no Go, no
# curl, no tmuxtogo. That asymmetry is the point: it proves the target needs
# nothing but ssh and tmux.
set -euo pipefail

REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
HERE="$REPO/tmuxtogo-launch/test"
# TTGL_RIG prefixes the network and container names, so two checkouts can run
# the suite at once: with the same names, each run's cleanup removes the other's
# containers mid-run.
RIG="${TTGL_RIG:-ttgl}"
NET=$RIG-net
TARGET_C=$RIG-target
CLIENT_C=$RIG-client
# A second target whose sshd refuses Unix-socket forwarding, for the launcher's
# fallback to loopback TCP.
NOSOCK_C=$RIG-target-nosock
KEEP=0
MODE=run

for arg in "$@"; do
  case "$arg" in
    --shell) MODE=shell ;;
    --keep)  KEEP=1 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

cleanup() {
  [ "$KEEP" = 1 ] && return
  docker rm -f "$TARGET_C" "$NOSOCK_C" "$CLIENT_C" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
trap cleanup EXIT

# The rig directory lives inside the repo on purpose: the docker daemon this
# runs against may not be able to bind-mount paths outside the workspace (a
# rootless daemon in a container can only share what it can see), and /tmp is
# one of those. Gitignored.
WORK="$REPO/.launcher-rig"
rm -rf "$WORK"; mkdir -p "$WORK"
echo "== generating a throwaway ssh key"
ssh-keygen -t ed25519 -N '' -f "$WORK/id_ed25519" -q
cp "$WORK/id_ed25519.pub" "$HERE/authorized_keys"

echo "== building the target image (sshd + tmux only)"
docker build -q -f "$HERE/Dockerfile.target" -t ttgl-target:test "$HERE" >/dev/null
rm -f "$HERE/authorized_keys"

echo "== building the client image (go + ssh + curl)"
docker build -q -t ttgl-client:test - >/dev/null <<'DOCKERFILE'
FROM golang:1.23
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssh-client curl iproute2 procps \
 && rm -rf /var/lib/apt/lists/*
DOCKERFILE

docker network create "$NET" >/dev/null 2>&1 || true
docker rm -f "$TARGET_C" "$NOSOCK_C" "$CLIENT_C" >/dev/null 2>&1 || true

echo "== starting the targets"
docker run -d --name "$TARGET_C" --network "$NET" ttgl-target:test >/dev/null
docker run -d --name "$NOSOCK_C" --network "$NET" ttgl-target:test \
  sh -c 'echo "AllowStreamLocalForwarding no" >> /etc/ssh/sshd_config && exec /usr/sbin/sshd -D -e' >/dev/null
for c in "$TARGET_C" "$NOSOCK_C"; do
  for _ in $(seq 40); do
    docker exec "$c" sh -c 'pgrep -x sshd >/dev/null' 2>/dev/null && break
    sleep 0.25
  done
done

echo "== cross-compiling tmuxtogo into builds/ and building the launcher"
# cross-compile depends on clean, which wipes builds/ — so the launcher must be
# built after it, not before.
# safe.directory: the checkout is owned by a different uid than the build
# container's root, and `go build` stamps VCS info by default — without this it
# fails with "error obtaining VCS status" after a successful compile.
docker run --rm -v "$REPO":/src -v ttgl-gomod:/go/pkg/mod -w /src ttgl-client:test \
  sh -c 'git config --global --add safe.directory /src
         make cross-compile && make -C tmuxtogo-launch dev' >/dev/null

# NET_ADMIN lets 3.16c take the client's network down and up again.
RUNARGS=(--rm --name "$CLIENT_C" --network "$NET" --cap-add NET_ADMIN -e E2E_ONLY="${E2E_ONLY:-}"
         -v "$REPO":/src -v "$WORK":/keys -v ttgl-gomod:/go/pkg/mod
         -e TARGET=dev@"$TARGET_C" -e NOSOCK_TARGET=dev@"$NOSOCK_C" -e SSH_KEY=/keys/id_ed25519 -e REPO=/src
         -e TMUXTOGO_LAUNCH_SOURCE=/src/builds
         # 3.16b is opt-in because it is ~30 minutes of waiting.
         -e TTGL_LONG -e TTGL_IDLE_SECONDS
         -w /src ttgl-client:test)

# The launcher shells out to ssh and inherits ~/.ssh/config; in the rig there is
# none, so point it at the throwaway key and skip host-key prompts.
SSHCONF='Host *
  IdentityFile /keys/id_ed25519
  StrictHostKeyChecking no
  UserKnownHostsFile /dev/null
  LogLevel ERROR
'

if [ "$MODE" = shell ]; then
  exec docker run -it "${RUNARGS[@]}" bash -c "mkdir -p ~/.ssh && printf '%s' '$SSHCONF' > ~/.ssh/config && exec bash"
fi

echo "== running the suite"
docker run "${RUNARGS[@]}" bash -c "mkdir -p ~/.ssh && printf '%s' '$SSHCONF' > ~/.ssh/config && bash /src/tmuxtogo-launch/test/e2e.sh"
