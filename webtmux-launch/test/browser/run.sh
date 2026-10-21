#!/bin/sh
# Real-browser check of the launcher sign-in, which curl cannot stand in for:
# that Chromium, Firefox and WebKit submit the launcher's file:// login page to
# 127.0.0.1, keep the HttpOnly SameSite=Strict cookie through the same-site
# hop to the terminal, and open the WebSocket with it.
#
#   make cross-compile && make -C webtmux-launch dev   # fills builds/
#   webtmux-launch/test/browser/run.sh
#
# Runs in the Playwright image (browsers preinstalled; the Python package of
# the same version is pip-installed on the way in).
set -e
if [ "${1:-}" != --inside ]; then
  REPO=$(cd "$(dirname "$0")/../../.." && pwd)
  exec docker run --rm -v "$REPO":/src mcr.microsoft.com/playwright/python:v1.47.0-jammy \
    sh /src/webtmux-launch/test/browser/run.sh --inside
fi
pip install -q playwright==1.47.0 >/dev/null 2>&1
# Start webtmux the way the launcher does in local mode (key in the
# environment, loopback, /tmux/<session>@<host>/ as the path), and save the launcher
# config --login reads.
export HOME=/tmp/h; mkdir -p $HOME/.config/webtmux-launch
KEY=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
NAME=$(hostname | cut -d. -f1 | tr 'A-Z' 'a-z')
URLPATH=/tmux/main@$NAME/
printf '{"local_port": 8800, "remote_port": 8800, "auth_key": "%s", "url_path": "%s"}\n' "$KEY" "$URLPATH" > $HOME/.config/webtmux-launch/_local.json
WEBTMUX_LAUNCH_KEY=$KEY /src/builds/webtmux-linux-amd64 -w --launcher-auth -a 127.0.0.1 -p 8800 \
  --url-path "$URLPATH" --reconnect sh >/tmp/wt.log 2>&1 &
sleep 1
python3 /src/webtmux-launch/test/browser/check.py /src/builds/webtmux-launch-linux-amd64 "http://127.0.0.1:8800$URLPATH"
