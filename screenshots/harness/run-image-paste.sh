#!/bin/bash
# Image paste end to end: a real browser pastes a clipboard image into a real
# Claude Code running in a real tmux pane, through tmuxtogo. Runs inside the
# playwright image with the repo at /src and the claude binary at
# /usr/local/bin/claude (copied in by the caller: `docker cp`).
#
# Three filesystems, as in the deployment this was written for:
#   /share      tmuxtogo's own view — where the pasted file is written
#               (TMUXTOGO_SAVE_DIR)
#   /hostproj   the tmux host's name for it (TMUXTOGO_PATH_MAP=/hostproj=/share).
#               Deliberately does NOT exist here, so a pane given the host path
#               fails visibly, the way a container would.
#   /workspace  the Claude pane's view (a symlink to /share standing in for a
#               container bind mount); the pane says so with
#               @ttg_path_map=/hostproj=/workspace.
set -u
export DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8
if [ ! -d /pw/node_modules/playwright ]; then
  mkdir -p /pw && (cd /pw && npm init -y >/dev/null 2>&1 \
    && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm i playwright@1.48.0 >/dev/null 2>&1)
fi
command -v tmux >/dev/null || { apt-get update -qq && apt-get install -y -qq tmux curl >/dev/null; }
command -v claude >/dev/null || { echo "no claude binary at /usr/local/bin/claude"; exit 1; }

rm -rf /share /workspace /hostproj; mkdir -p /share; ln -s /share /workspace
export TMUXTOGO_SAVE_DIR=/share TMUXTOGO_HOME=/share TMUXTOGO_IN_CONTAINER=1 TMUXTOGO_PATH_MAP=/hostproj=/share
export TMUXTOGO_SOCKET=/tmp/ttg-img.sock TMUXTOGO_SESSION=img
T="tmux -S $TMUXTOGO_SOCKET"

# Claude Code at its prompt with no network and no account: a dummy API key it
# has been told is approved, onboarding and the folder trust already answered.
# A paste is handled entirely in the prompt, so nothing is ever sent.
mkdir -p /root/.claude
KEY=sk-ant-dummy-key-0123456789abcdefghij
cat > /root/.claude.json <<JSON
{"hasCompletedOnboarding":true,"theme":"dark","customApiKeyResponses":{"approved":["${KEY: -20}"]},"projects":{"/root":{"hasTrustDialogAccepted":true}}}
JSON

$T kill-server 2>/dev/null
$T -f /dev/null new-session -d -s img -n claude -c /root -x 140 -y 36 \
  -e ANTHROPIC_API_KEY=$KEY -e TERM=xterm-256color claude
$T set -g mouse on
$T set -p -t img:claude @ttg_path_map /hostproj=/workspace
for _ in $(seq 1 40); do $T capture-pane -p -t img:claude | grep -q '^❯' && break; sleep 0.5; done
$T capture-pane -p -t img:claude | grep -q '^❯' || { echo "claude never reached its prompt"; $T capture-pane -p -t img:claude; exit 1; }
echo "claude at its prompt"

pkill -f tmuxtogo-test 2>/dev/null
/src/tmuxtogo-test -w -p 8090 -a 0.0.0.0 --allow-insecure-http -c wt:wt \
  tmux -S "$TMUXTOGO_SOCKET" attach -t img > /tmp/tmuxtogo-img.log 2>&1 &
SV=$!
trap 'kill $SV 2>/dev/null; $T kill-server 2>/dev/null' EXIT
for _ in $(seq 1 40); do curl -fsS -u wt:wt -o /dev/null http://localhost:8090/ && break; sleep 0.25; done
curl -fsS -u wt:wt -o /dev/null http://localhost:8090/ || { echo "server never came up"; tail -20 /tmp/tmuxtogo-img.log; exit 1; }
echo "tmuxtogo up on :8090"

mkdir -p /src/screenshots
NODE_PATH=/pw/node_modules node /src/screenshots/harness/verify-image-paste.js
rc=$?
echo "--- tmuxtogo log (paste-image lines)"; grep paste-image /tmp/tmuxtogo-img.log
exit $rc
