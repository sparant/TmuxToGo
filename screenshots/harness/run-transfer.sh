#!/bin/bash
# Boots tmuxtogo with a tmux session and a declared shared directory, then drives
# the transfer UI in a real browser. Runs inside ttg-xfer-verify (playwright
# browsers + node + tmux), with the repo at /src.
set -u
export DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8

# The playwright npm package (the browsers are in the image), as run.sh installs it.
if [ ! -d /pw/node_modules/playwright ]; then
  mkdir -p /pw && (cd /pw && npm init -y >/dev/null 2>&1 \
    && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm i playwright@1.48.0 >/dev/null 2>&1)
fi
command -v tmux >/dev/null || { apt-get update -qq && apt-get install -y -qq tmux curl >/dev/null; }

FAR=/tmp/far
rm -rf "$FAR"; mkdir -p "$FAR/incoming" "$FAR/project/nested"
echo "the build log" > "$FAR/build.log"
echo "alpha" > "$FAR/project/a.txt"
echo "bravo" > "$FAR/project/nested/b.txt"

# TMUXTOGO_SAVE_DIR is the operator declaring which directory is shared; without
# it a containerized tmuxtogo refuses every path, and the dropdown asks for one
# instead of showing the transfer controls (which is correct, but not what this
# driver is here to test).
export TMUXTOGO_SAVE_DIR="$FAR" TMUXTOGO_HOME="$FAR" TMUXTOGO_IN_CONTAINER=1
export TMUXTOGO_SOCKET=/tmp/ttg-ui.sock TMUXTOGO_SESSION=xfer

tmux -S "$TMUXTOGO_SOCKET" kill-server 2>/dev/null
tmux -S "$TMUXTOGO_SOCKET" new-session -d -s xfer -c "$FAR" -x 100 -y 30
sleep 0.5

pkill -f tmuxtogo-test 2>/dev/null
/src/tmuxtogo-test -w -p 8090 -a 0.0.0.0 --allow-insecure-http -c wt:wt \
  tmux -S "$TMUXTOGO_SOCKET" attach -t xfer > /tmp/tmuxtogo-ui.log 2>&1 &
SV=$!
trap 'kill $SV 2>/dev/null; tmux -S "$TMUXTOGO_SOCKET" kill-server 2>/dev/null' EXIT

for _ in $(seq 1 40); do
  curl -fsS -u wt:wt -o /dev/null http://localhost:8090/ && break
  sleep 0.25
done
curl -fsS -u wt:wt -o /dev/null http://localhost:8090/ || {
  echo "server never came up"; tail -20 /tmp/tmuxtogo-ui.log; exit 1; }
echo "tmuxtogo up on :8090"

mkdir -p /src/screenshots
NODE_PATH=/pw/node_modules node /src/screenshots/harness/verify-transfer-ui.js
rc=$?
pkill -f tmuxtogo-test 2>/dev/null
exit $rc
