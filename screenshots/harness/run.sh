#!/bin/bash
# Runs inside mcr.microsoft.com/playwright:v1.48.0-jammy with /workspace/tmuxtogo-shots at /src
set -e

# verify-transfer-ui.js needs a declared shared directory and its own tmux/server
# boot (TMUXTOGO_SAVE_DIR et al.), which this script does not provide, so verify-page.sh's
# uniform `run.sh` + DRIVER call hands it to its dedicated runner.
if [ "${DRIVER:-}" = "verify-transfer-ui.js" ]; then
  exec bash /src/screenshots/harness/run-transfer.sh
fi
export DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8
# verify-host-paste-image.js uploads pictures: the harness container needs a declared directory.
if [ "${DRIVER:-}" = "verify-host-paste-image.js" ]; then export TMUXTOGO_PASTE_DIR=/tmp/ttg-paste; fi
# verify-shared-window.js drops sockets and restarts the server on purpose: a short reconnect.
if [ "${DRIVER:-}" = "verify-landing-state.js" ]; then export TTG_RECONNECT_TIME="${TTG_RECONNECT_TIME:-1}"; fi
if [ "${DRIVER:-}" = "verify-shared-window.js" ]; then export TTG_RECONNECT_TIME="${TTG_RECONNECT_TIME:-1}"; fi

# verify-page.sh runs this in the prebuilt tmuxtogo-verify image (worklist-tools/verify-image.sh in tmuxtogo-ios),
# which already has tmux/htop/pygments and /tmp/pw: these guards then skip every install (no network).
if ! command -v tmux >/dev/null; then
  apt-get update -qq && apt-get install -y -qq tmux htop python3-pygments >/dev/null
fi

if [ ! -d /tmp/pw/node_modules/playwright ]; then
  mkdir -p /tmp/pw && cd /tmp/pw && npm init -y >/dev/null 2>&1
  PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm i playwright@1.48.0 >/dev/null 2>&1
fi

chmod +x /src/screenshots/harness/*.sh /src/tmuxtogo-test

# Start tmux and tmuxtogo from an ordinary working directory, as a user would. A
# `docker exec` lands in /, and the save allowlist includes the server's cwd and
# each pane's directory — so with both at / every path is "allowed" and
# verify-guards' confinement checks cannot fail. (The npm install above used to
# leave us in /tmp/pw by accident, which is why only a FIRST run passed.)
mkdir -p /root/work && cd /root/work

# TTG_PERMIT_WRITE=0 boots the server WITHOUT -w — the read-only mode the
# write-authority guards exist for. Any other value (default) keeps -w, which is
# what every other driver here needs.
WRITE_FLAG="-w"
[ "${TTG_PERMIT_WRITE:-1}" = "0" ] && WRITE_FLAG=""

start_server() {
  export TMUXTOGO_SOCKET=/tmp/wt.sock TMUXTOGO_SESSION=dev
  # shellcheck disable=SC2086 # WRITE_FLAG is deliberately unquoted: empty = absent
  # TTG_RECONNECT_TIME shortens the client's reconnect delay from the 10s default:
  # a driver that drops the socket on purpose would otherwise spend most of its run
  # waiting for the timer (see verify-reconnect-restore.js).
  /src/tmuxtogo-test $WRITE_FLAG -p 8090 -a 0.0.0.0 --allow-insecure-http --reconnect \
    --reconnect-time "${TTG_RECONNECT_TIME:-10}" -c wt:wt /src/screenshots/harness/attach.sh \
    > /tmp/tmuxtogo.log 2>&1 &
  SVPID=$!
}

wait_up() {
  for i in $(seq 1 30); do
    if curl -fsS -u wt:wt -o /dev/null http://localhost:8090/; then return 0; fi
    kill -0 $SVPID 2>/dev/null || return 1
    sleep 0.5
  done
  return 1
}

# One run: a fresh tmux server (boot-tmux.sh kills the last one), a fresh tmuxtogo, the driver.
one_run() {
  bash /src/screenshots/harness/boot-tmux.sh
  pkill -f tmuxtogo-test 2>/dev/null || true
  sleep 1
  start_server
  if ! wait_up; then
    echo "server died on first boot (known gotcha), retrying"; tail -5 /tmp/tmuxtogo.log
    start_server
    wait_up || { echo "server failed twice"; tail -20 /tmp/tmuxtogo.log; exit 1; }
  fi
  echo "tmuxtogo up on :8090"
  mkdir -p /src/screenshots
  local rc=0
  NODE_PATH=/tmp/pw/node_modules node -r /src/screenshots/harness/default-dark.js "/src/screenshots/harness/${DRIVER:-driver.js}" || rc=$?
  pkill -f tmuxtogo-test 2>/dev/null || true
  return $rc
}

# REPEAT=N (item 258): the whole run N times in a row, each from a fresh tmux and server, to
# prove a driver is deterministic (a flaky driver trains people to rerun until green). Every
# repeat runs; the exit is non-zero if any failed, and the last line counts them.
REPEAT="${REPEAT:-1}"
case "$REPEAT" in ''|*[!0-9]*|0) echo "REPEAT must be a positive integer (got '$REPEAT')"; exit 2;; esac
if [ "$REPEAT" = 1 ]; then one_run; exit $?; fi
green=0
for i in $(seq 1 "$REPEAT"); do
  echo "== REPEAT $i/$REPEAT ${DRIVER:-driver.js}"
  if one_run; then green=$((green + 1)); echo "== REPEAT $i/$REPEAT green"; else echo "FAIL  REPEAT $i/$REPEAT ${DRIVER:-driver.js} exited non-zero"; fi
done
echo "REPEAT ${DRIVER:-driver.js}: $green/$REPEAT green"
[ "$green" = "$REPEAT" ]
