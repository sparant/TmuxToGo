#!/usr/bin/env bash
# End-to-end suite for tmuxtogo-launch. Runs on the "Mac" side (a container with
# a Go toolchain, ssh and curl) against a throwaway sshd+tmux target.
#
# Driven by test/launcher/run.sh, which builds both containers. Run it directly
# only if you have already exported TARGET and SSH_KEY.
#
# Everything here runs against a LOCAL binary source — no GitHub account, no
# fork, no tag, no published release. If a test cannot run in local mode, the
# Source abstraction has leaked and that is the bug.
set -uo pipefail

TARGET="${TARGET:-dev@wtl-target}"
SSH_KEY="${SSH_KEY:-/keys/id_ed25519}"
REPO="${REPO:-/src}"
BUILDS="$REPO/builds"
LAUNCH="$BUILDS/tmuxtogo-launch"
export GOFLAGS="${GOFLAGS:-}"

# The checkout is owned by a different uid than this container's root, and
# `go build` stamps VCS info by default — without this exception the rebuild and
# `make launcher` steps below fail with "error obtaining VCS status" AFTER a
# successful compile, which reads as a launcher bug rather than a git one.
git config --global --add safe.directory "$REPO" 2>/dev/null || true

pass=0; fail=0; skipped=0
ok()   { printf '  \033[32mPASS\033[0m %s\n' "$1"; pass=$((pass+1)); }
no()   { printf '  \033[31mFAIL\033[0m %s\n' "$1"; fail=$((fail+1)); }
skip() { printf '  \033[33mSKIP\033[0m %s\n' "$1"; skipped=$((skipped+1)); }
step() { printf '\n\033[1m== %s\033[0m\n' "$1"; }

# ssh options mirroring what the launcher itself uses, so helper commands do not
# fight the launcher's mux master.
SSHOPTS=(-i "$SSH_KEY" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null
         -o LogLevel=ERROR -o ControlMaster=no -o ControlPath=none)
rsh() { ssh "${SSHOPTS[@]}" "$TARGET" "$@"; }

# A deployed tmuxtogo is named tmuxtogo-<sha>, so an exact-match pgrep would find
# nothing and every "is it running?" assertion would pass vacuously.
ttg_pids() { rsh "pgrep '^tmuxtogo' 2>/dev/null" | tr '\n' ' '; }
ttg_count() { ttg_pids | wc -w; }
ttg_running() { [ "$(ttg_count)" -gt 0 ]; }

# hand_start <port> <path> [extra flags] — run the cached tmuxtogo ($BIN, with
# $ATT) by hand, so it is not one this launcher started (no launcher key).
hand_start() { # <port> <path> [extra flags]
  local port="$1" pathv="$2"; shift 2
  rsh "setsid env TMUXTOGO_SESSION=main $BIN -w -a 127.0.0.1 -p $port --url-path $pathv $* $ATT \
       </dev/null >/tmp/tmuxtogo-$port.log 2>&1 & disown; sleep 1" >/dev/null 2>&1
  for _ in $(seq 20); do
    rsh "pgrep -f -- '-p $port' >/dev/null" && return 0
    sleep 0.5
  done
  return 1
}

# launch <logfile> <extra args…> — start the launcher in the background.
# Every launcher line starts with a local timestamp (stamp.go); anchor on it.
STAMP='^[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2} '

launch_bg() {
  local log="$1"; shift
  "$LAUNCH" --no-browser --verbose "$@" "$TARGET" >"$log" 2>&1 &
  echo $!
}

# wait_for <file> <regex> <seconds>
wait_for() {
  local f="$1" re="$2" n="${3:-30}"
  for _ in $(seq $((n*4))); do
    grep -qE "$re" "$f" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

U=""; U2=""; U4=""; UA=""; SHA1=""; SHA2=""
url_from() { grep -oE 'http://127\.0\.0\.1:[0-9]+/[^ ]+' "$1" | head -1; }

kill_launcher() { kill "$1" 2>/dev/null; wait "$1" 2>/dev/null; }

# The launcher's own tmuxtogo answers 401 until a browser signs in. With
# --no-browser it prints the one-time login page it wrote; signin <log> <jar>
# redeems it the way the page's auto-submitting form does in a browser, keeping
# the session cookie in a curl jar. Prints the HTTP status.
login_page() { local p; p=$(grep -oE 'file://[^ ]+\.html' "$1" | tail -1); echo "${p#file://}"; }
signin() {
  local page action tok
  page=$(login_page "$1")
  [ -f "$page" ] || { echo "no-login-page"; return 1; }
  action=$(sed -nE 's/.*action="([^"]+)".*/\1/p' "$page")
  tok=$(sed -nE 's/.*name="token" value="([^"]+)".*/\1/p' "$page")
  curl -s -o /dev/null -w '%{http_code}' -c "$2" -H 'Origin: null' --data-urlencode "token=$tok" "$action"
}
# jar_cookie <jar> → name=value for a Cookie header. curl writes HttpOnly
# cookies with a "#HttpOnly_" prefix, so they are not comments.
jar_cookie() { awk 'NF>=7 && ($1 !~ /^#/ || $1 ~ /^#HttpOnly_/) {print $6"="$7; exit}' "$1"; }
# wait_signin <log> [seconds] — ready, and the login page printed.
wait_signin() { wait_for "$1" 'login: open file://' "${2:-60}"; }

reset_target() {
  rsh "tmux kill-server 2>/dev/null; pkill '^tmuxtogo' 2>/dev/null; rm -rf ~/.cache/tmuxtogo; true" >/dev/null 2>&1
  sleep 1
  pkill -f 'ssh .*cm-tmuxtogo' >/dev/null 2>&1
  rm -rf ~/.config/tmuxtogo-launch
}

integrations_suite() {
# ---------------------------------------------------------------------------
step "stoplight integrations: status, apply, and the launch prompt"
# ---------------------------------------------------------------------------
# The target has tmux, jq and a stub `claude` (Dockerfile.target), so bash and
# claude both apply. Nothing is set up on it yet.
reset_target
rsh 'rm -rf ~/.local/state/tmuxtogo ~/.local/share/tmuxtogo ~/.bashrc ~/.claude; true' >/dev/null 2>&1
out=$("$LAUNCH" integrations status --host "$TARGET" </dev/null 2>&1)
if echo "$out" | grep -E '^bash +missing' >/dev/null && echo "$out" | grep -E '^claude +missing' >/dev/null; then
  ok "integrations status: bash and claude are missing"
else
  no "status before apply: $out"
fi
out=$("$LAUNCH" integrations apply --dry-run --host "$TARGET" </dev/null 2>&1)
echo "$out" | grep -q 'dry run: nothing changed' && ok "apply --dry-run shows the changes and makes none" || no "dry run: $out"
rsh 'test ! -e ~/.local/share/tmuxtogo/integrations' && ok "dry run left the machine alone" || no "dry run installed something"
out=$("$LAUNCH" integrations apply --yes --host "$TARGET" </dev/null 2>&1)
if echo "$out" | grep -q 'bash: applied' && echo "$out" | grep -q 'claude: applied'; then
  ok "apply --yes sets up bash and claude"
else
  no "apply --yes: $out"
fi
out=$("$LAUNCH" integrations status --host "$TARGET" </dev/null 2>&1)
if echo "$out" | grep -E '^bash +current +[0-9.]+ +[0-9.]+ +yes' >/dev/null && echo "$out" | grep -E '^claude +current +[0-9.]+ +[0-9.]+ +yes' >/dev/null; then
  ok "status after apply: both current and verified"
else
  no "status after apply: $out"
fi
out=$("$LAUNCH" integrations remove --yes --host "$TARGET" </dev/null 2>&1)
echo "$out" | grep -q 'bash: removed' && ok "remove --yes takes them out" || no "remove: $out"

# The launch prompt needs a terminal: a pty from script(1), answers on its stdin.
# Not a terminal (every launch above): no prompt at all.
reset_target
out=$(timeout 60 "$LAUNCH" --no-browser "$TARGET" </dev/null 2>&1 & p=$!; sleep 20; kill $p 2>/dev/null; wait $p 2>/dev/null)
echo "$out" | grep -q 'Stoplights:' && no "prompted without a terminal" || ok "no prompt when stdin is not a terminal"
pty_launch() { # <answer> <logfile>
  ( printf '%s\n' "$1"; sleep 25 ) | timeout 40 script -qefc "$LAUNCH --no-browser --fresh $TARGET" /dev/null >"$2" 2>&1
}
rsh 'rm -rf ~/.local/state/tmuxtogo ~/.local/share/tmuxtogo; true' >/dev/null 2>&1
reset_target
pty_launch n /tmp/prompt1.log
grep -q 'toplights: bash is missing, claude is missing. \[a\]pply  \[s\]kip  \[n\]ever on this machine' /tmp/prompt1.log \
  && ok "a launch on a terminal prompts once" || no "no prompt on a terminal: $(head -c 600 /tmp/prompt1.log)"
rsh 'grep -q bash ~/.local/state/tmuxtogo/integrations.json' && ok "n is recorded on the machine (Decline)" || no "n was not recorded"
reset_target
pty_launch s /tmp/prompt2.log
grep -q 'toplights:' /tmp/prompt2.log && no "asked again after never" || ok "after n, a second launch does not prompt"
# --integrations=off never prompts, even undeclined.
rsh 'rm -rf ~/.local/state/tmuxtogo; true' >/dev/null 2>&1
reset_target
pty_launch s /tmp/prompt3.log
grep -q 'toplights:' /tmp/prompt3.log && ok "prompts again once the decline is gone" || no "no prompt after clearing state"
rsh 'rm -rf ~/.local/state/tmuxtogo; true' >/dev/null 2>&1
reset_target
( printf 's\n'; sleep 25 ) | timeout 40 script -qefc "$LAUNCH --no-browser --fresh --integrations=off $TARGET" /dev/null >/tmp/prompt4.log 2>&1
grep -q 'toplights:' /tmp/prompt4.log && no "--integrations=off still prompted" || ok "--integrations=off never prompts"
reset_target

}

# E2E_ONLY=integrations runs just that section (~2 min) against a fresh rig.
if [ "${E2E_ONLY:-}" = integrations ]; then
  integrations_suite
  printf '\n\033[1m%d passed, %d failed, %d skipped\033[0m\n' "$pass" "$fail" "$skipped"
  [ "$fail" = 0 ]; exit
fi

# ---------------------------------------------------------------------------
step "3.13 target reachable"
# ---------------------------------------------------------------------------
if rsh 'echo up; tmux -V' >/tmp/probe.txt 2>&1 && grep -q up /tmp/probe.txt; then
  ok "sshd + tmux answer on $TARGET ($(grep tmux /tmp/probe.txt))"
else
  no "cannot reach $TARGET"; cat /tmp/probe.txt; exit 1
fi
reset_target

# Item 106 security: the launcher's endpoints need the token; a private service
# (the default) is reachable only through its token-checked front end, never on
# an open forward port; a public one is a plain forward on its port; flipping
# public to private closes that port. Needs B, TOK and /tmp/jar1 (section 3.14).
svc_field() { # <json list> <name> <field>: one field of one entry (Go's compact JSON)
  printf '%s' "$1" | sed 's/\\u0026/\&/g; s/},{/}\n{/g' | grep "\"name\":\"$2\"" \
    | grep -oE "\"$3\":(\"[^\"]*\"|[0-9a-z]+)" | head -1 | sed -E "s/^\"$3\"://; s/^\"//; s/\"$//"
}
listening_ports() { # every TCP port listening in this container (launcher side)
  awk 'NR>1 && $4=="0A" {split($2,a,":"); print a[2]}' /proc/net/tcp /proc/net/tcp6 2>/dev/null \
    | sort -u | while read -r h; do printf '%d\n' "0x$h"; done
}
services_security_suite() {
  local SV code body open pubport priv_url p leaked=""
  code=$(curl -s -o /dev/null -w '%{http_code}' "$B/_launcher/services?t=x$TOK")
  [ "$code" = 403 ] && ok "/_launcher/services with a wrong token → 403" || no "wrong token → $code (want 403)"
  code=$(curl -s -o /dev/null -w '%{http_code}' -H 'Origin: https://evil.example' "$B/_launcher/services/detect")
  [ "$code" = 403 ] && ok "a website's request to /_launcher/services/detect (no token) → 403" || no "detect without the token → $code"
  rsh 'cat > /tmp/svc106.pl' <<'PL'
use IO::Socket::INET;
my $s = IO::Socket::INET->new(LocalAddr => '127.0.0.1', LocalPort => 18765, Listen => 16, ReuseAddr => 1) or die "listen: $!";
while (my $c = $s->accept) {
  my $ck = "";
  while (defined(my $l = <$c>)) { last if $l =~ /^\r?\n$/; $ck = $1 if $l =~ /^Cookie:\s*(.*?)\r?$/i }
  my $b = "e2e service answering\ncookies seen: [$ck]\n";
  print $c "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: " . length($b) . "\r\nConnection: close\r\n\r\n$b";
  close $c;
}
PL
  rsh 'nohup perl /tmp/svc106.pl >/tmp/svc106.log 2>&1 </dev/null &'
  rsh "tmux set-option -g @ttg_services '[{\"name\":\"priv\",\"port\":18765},{\"name\":\"pub\",\"port\":18765,\"public\":true}]'"
  sleep 1
  SV=$(curl -s "$B/_launcher/services?t=$TOK")
  priv_url=$(svc_field "$SV" priv url); open=$(svc_field "$SV" priv open); pubport=$(svc_field "$SV" pub publicPort)
  if [ -n "$priv_url" ] && [ "$(svc_field "$SV" priv alive)" = true ] && [ -z "$(svc_field "$SV" priv public)" ] \
    && [ "$(svc_field "$SV" pub public)" = true ] && [ -n "$pubport" ]; then
    ok "services listed: priv (private, answering) and pub (public on 127.0.0.1:$pubport)"
  else
    no "services list: $SV"
  fi
  body=$(curl -s -w ' %{http_code}' "$priv_url")
  case "$body" in *answering*) no "private service answered without its cookie: $body" ;;
    *403) ok "private service's address without its cookie → 403" ;; *) no "private service without its cookie: $body (want 403)" ;; esac
  body=$(curl -s -c /tmp/svcjar -b /tmp/svcjar -L "$open")
  case "$body" in *"e2e service answering"*) ok "private service through its open address (ticket → cookie) answers" ;;
    *) no "private service through its open address: $body" ;; esac
  # Cookies on 127.0.0.1 span ports, so a browser sends tmuxtogo's session
  # cookie to the service's front end too. Neither this launcher's tmuxtogo's
  # (from /tmp/jar1) nor another tmuxtogo's (an adopted one's: a key this
  # launcher never saw, so only its shape names it) reaches the service; the
  # service's own cookies, tmuxtogo_-like names included, do.
  local wck svck
  wck=$(jar_cookie /tmp/jar1); svck=$(jar_cookie /tmp/svcjar)
  body=$(curl -s -H "Cookie: $svck; $wck; tmuxtogo_0a1b2c3d4e5f=adopted; own=1; tmuxtogo_theme=dark" "$priv_url")
  case "$wck/$svck" in tmuxtogo_[0-9a-f]*=*/tmuxtogo_svc_*=*) ;; *) no "no session or service cookie to send (jar1: $wck, svcjar: $svck)"; body= ;; esac
  case "$body" in
    *"cookies seen: [own=1; tmuxtogo_theme=dark]"*) ok "private service sees only its own cookies (no tmuxtogo session cookie, ours or an adopted one's)" ;;
    *) no "private service's cookies: $body (want only own=1; tmuxtogo_theme=dark)" ;; esac
  # No open forward: every port listening here, asked with nothing, never gives
  # the service's content, except the public one's.
  for p in $(listening_ports); do
    [ "$p" = "$pubport" ] && continue
    case "$(curl -s -m 3 "http://127.0.0.1:$p/" 2>/dev/null)" in *"e2e service answering"*) leaked="$leaked $p" ;; esac
  done
  [ -z "$leaked" ] && ok "port scan: no listening port but the public one gives the service without a token ($(listening_ports | tr '\n' ' '))" \
    || no "the service is reachable without a token on port(s)$leaked"
  case "$(curl -s -m 3 "http://127.0.0.1:$pubport/")" in *"e2e service answering"*) ok "public service answers any app on 127.0.0.1:$pubport" ;;
    *) no "public service not answering on $pubport" ;; esac
  rsh "tmux set-option -g @ttg_services '[{\"name\":\"priv\",\"port\":18765},{\"name\":\"pub\",\"port\":18765}]'"
  SV=$(curl -s "$B/_launcher/services?t=$TOK")
  code=$(curl -s -m 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$pubport/")
  if [ -z "$(svc_field "$SV" pub public)" ] && [ "$code" = 000 ]; then
    ok "pub flipped to private: port $pubport closed"
  else
    no "after the flip: code $code on $pubport, list $SV"
  fi
  rsh 'tmux set-option -gu @ttg_services' || true  # the perl service ends with the rig
}

if [ "${E2E_ONLY:-}" != fixes ]; then  # skipped by E2E_ONLY=fixes
# ---------------------------------------------------------------------------
step "3.14 end-to-end: probe → deploy → tunnel → readiness"
# ---------------------------------------------------------------------------
pid=$(launch_bg /tmp/run1.log)
if wait_signin /tmp/run1.log 60; then
  U=$(url_from /tmp/run1.log)
  code=$(curl -s -o /dev/null -w '%{http_code}' "$U")
  [ "$code" = 401 ] && ok "curl $U without a sign-in → 401" || no "unauthenticated curl $U → $code (want 401)"
  code=$(signin /tmp/run1.log /tmp/jar1)
  [ "$code" = 200 ] && ok "the one-time login page signs in" || no "sign-in → $code"
  code=$(curl -s -o /tmp/body1.html -b /tmp/jar1 -w '%{http_code}' "$U")
  [ "$code" = 200 ] && ok "curl $U with the session cookie → 200" || no "curl $U with the session → $code"
  # Item 106: the HTTP front answers /_launcher/ on any request of a kept-alive
  # connection, between tmuxtogo requests (curl reuses one connection here).
  # The launcher's endpoints take the page socket token tmuxtogo serves its page.
  B=$(echo "$U" | grep -oE '^http://127\.0\.0\.1:[0-9]+')
  TOK=$(curl -s -b /tmp/jar1 "${U%/}/config.js" | sed -n "s/.*tmuxtogo_launch_token = '\([^']*\)'.*/\1/p")
  code=$(curl -s -o /dev/null -w '%{http_code}' "$B/_launcher/services")
  [ "$code" = 403 ] && ok "/_launcher/services without the token → 403" || no "/_launcher/services without the token → $code (want 403)"
  rm -f /tmp/l106a.json /tmp/l106b.json
  got=$(curl -s -b /tmp/jar1 -o /dev/null -o /tmp/l106a.json -o /tmp/l106b.json -o /dev/null \
    -w '%{http_code}:%{num_connects} ' "$U" "$B/_launcher/?t=$TOK" "$B/_launcher/services?t=$TOK" "$U")
  if [ "$got" = "200:1 200:0 200:0 200:0 " ] && grep -q '"launcher":true' /tmp/l106a.json \
    && grep -q '^\[' /tmp/l106b.json; then
    ok "one connection: tmuxtogo, /_launcher/, /_launcher/services, tmuxtogo ($got)"
  else
    no "launcher endpoints on a kept-alive connection: $got $(cat /tmp/l106a.json /tmp/l106b.json 2>&1)"
  fi
  grep -q 'source: local ' /tmp/run1.log && ok "source line names the local build" || no "no source line"
  grep -q 'deployed: .*/\.cache/tmuxtogo/tmuxtogo-' /tmp/run1.log \
    && ok "content-addressed install path" || no "install path not content-addressed"
  grep -q 'creating session "main"' /tmp/run1.log && ok "reports creating the session" || no "session report missing"
  services_security_suite
else
  no "launcher never became ready"; cat /tmp/run1.log
fi
SHA_PATH=$(rsh 'ls ~/.cache/tmuxtogo/tmuxtogo-* 2>/dev/null | head -1')
kill_launcher "$pid"

# ---------------------------------------------------------------------------
step "3.14b launch-mode teardown leaves no orphan"
# ---------------------------------------------------------------------------
sleep 1
if ttg_running; then
  no "tmuxtogo outlived the ssh connection in launch mode"
else
  ok "tmuxtogo died with the connection (disposable, as designed)"
fi
if rsh 'tmux has-session -t =main 2>/dev/null'; then
  ok "the tmux session survived (it belongs to the tmux server, not to us)"
else
  no "the tmux session died with tmuxtogo"
fi

# ---------------------------------------------------------------------------
step "3.15 idempotence: second run copies nothing"
# ---------------------------------------------------------------------------
pid=$(launch_bg /tmp/run2.log)
if wait_signin /tmp/run2.log 60; then
  # The key is stable per target, so the session from run 1 is still valid.
  code=$(curl -s -o /dev/null -b /tmp/jar1 -w '%{http_code}' "$(url_from /tmp/run2.log)")
  [ "$code" = 200 ] && ok "the session cookie outlives a launcher restart" || no "old session refused after a restart: $code"
  if grep -q 'already present:' /tmp/run2.log && ! grep -qE "$STAMP"'deployed:' /tmp/run2.log; then
    ok "second run skipped the copy (content-addressed hit)"
  else
    no "second run re-copied the binary"; grep -E 'deployed|already present' /tmp/run2.log
  fi
  grep -q 'attaching to existing session "main"' /tmp/run2.log \
    && ok "reports attaching to the existing session" || no "attach/create reporting wrong"
else
  no "second run never became ready"; cat /tmp/run2.log
fi

# ---------------------------------------------------------------------------
step "3.15c split-view: two regions, two grouped sessions"
# ---------------------------------------------------------------------------
U=$(url_from /tmp/run2.log)
WS="ws://${U#http://}"; WS="${WS%/}/ws"
CK=$(jar_cookie /tmp/jar1)
( cd "$REPO" && go build -o /tmp/wsclient ./tmuxtogo-launch/test/wsclient ) || no "wsclient did not build"
# Refusals first: no session, and a cross-site page holding a valid session.
/tmp/wsclient -url "$WS" -dwell 1s >/dev/null 2>/tmp/ws0.err
grep -q 'HTTP 401' /tmp/ws0.err && ok "WebSocket without a session → 401" || no "WebSocket without a session: $(cat /tmp/ws0.err)"
/tmp/wsclient -url "$WS" -cookie "$CK" -origin https://evil.example -dwell 1s >/dev/null 2>/tmp/ws0.err
grep -q 'HTTP 403' /tmp/ws0.err && ok "cross-origin WebSocket → 403 even with a session" || no "cross-origin WebSocket: $(cat /tmp/ws0.err)"
/tmp/wsclient -url "$WS" -cookie "$CK" -origin "http://${U#http://}" -dwell 1s >/dev/null 2>/tmp/ws0.err \
  && ok "same-origin WebSocket with a session connects" || no "same-origin WebSocket: $(cat /tmp/ws0.err)"
/tmp/wsclient -url "$WS" -cookie "$CK" -session web-alpha -dwell 6s >/tmp/ws1.out 2>/tmp/ws1.err &
w1=$!
/tmp/wsclient -url "$WS" -cookie "$CK" -session web-beta  -dwell 6s >/tmp/ws2.out 2>/tmp/ws2.err &
w2=$!
sleep 4
SESS=$(rsh "tmux list-sessions -F '#{session_name}' 2>/dev/null" | sort | tr '\n' ' ')
if [[ "$SESS" == *web-alpha* && "$SESS" == *web-beta* ]]; then
  ok "grouped regions got their own sessions: $SESS"
else
  no "regions did not separate (sessions: $SESS) — split-view would mirror"
fi
# 3.15d: the attach script's `tmux -u` + locale exports must survive into the
# remote attach, or tmux downgrades every wide glyph it sends to the browser.
UTF8=$(rsh "tmux list-clients -F '#{client_utf8}' 2>/dev/null" | sort -u | tr '\n' ' ')
if [[ "$UTF8" == *1* && "$UTF8" != *0* ]]; then
  ok "every attached client is utf8=1 despite the target's POSIX locale"
else
  no "a client is flagged utf8=0 (glyphs would be mangled in the browser): $UTF8"
fi
wait $w1 $w2 2>/dev/null
sleep 1
LEFT=$(rsh "tmux list-sessions -F '#{session_name}' 2>/dev/null" | tr '\n' ' ')
[[ "$LEFT" != *web-alpha* ]] && ok "grouped regions are reaped on disconnect (destroy-unattached)" \
                             || no "grouped session leaked: $LEFT"

# ---------------------------------------------------------------------------
step "3.15b durability"
# ---------------------------------------------------------------------------
rsh "tmux send-keys -t main 'echo DURABILITY-MARKER' Enter" >/dev/null 2>&1
sleep 1
rsh "pkill '^tmuxtogo'" >/dev/null 2>&1     # 1. kill tmuxtogo on the remote
sleep 1
rsh 'tmux has-session -t =main 2>/dev/null' && ok "session survives tmuxtogo dying" || no "session died with tmuxtogo"
kill -INT "$pid" 2>/dev/null; wait "$pid" 2>/dev/null   # 2. kill the launcher (SIGINT)
sleep 1
rsh 'tmux has-session -t =main 2>/dev/null' && ok "session survives launcher SIGINT" || no "session died with the launcher"

pid=$(launch_bg /tmp/run3.log)
wait_for /tmp/run3.log 'ready: http' 60
kill -KILL "$pid" 2>/dev/null; wait "$pid" 2>/dev/null   # SIGKILL
sleep 2
rsh 'tmux has-session -t =main 2>/dev/null' && ok "session survives launcher SIGKILL" || no "session died on SIGKILL"
if rsh "tmux capture-pane -p -t main" | grep -q DURABILITY-MARKER; then
  ok "pane contents intact across all of it"
else
  no "pane output was lost"
fi
# 4. re-run and confirm it attaches rather than creating
pid=$(launch_bg /tmp/run4.log)
if wait_for /tmp/run4.log 'ready: http' 60; then
  grep -q 'attaching to existing session' /tmp/run4.log \
    && ok "re-run attaches to the same session" || no "re-run did not attach"
  U4=$(url_from /tmp/run4.log); U2=$(url_from /tmp/run2.log)
  [ "$U4" = "$U2" ] && ok "URL is stable across launcher restarts" || no "URL changed: $U2 → $U4"
fi

# ---------------------------------------------------------------------------
step "3.16 / 3.16a resilience and reconnect cost"
# ---------------------------------------------------------------------------
before=$(grep -o '+ ssh ' /tmp/run4.log | wc -l)
rsh 'pkill -f "sshd: dev@" || pkill -x tmuxtogo' >/dev/null 2>&1
t0=$(date +%s%N)
# The ladder (item 98) reconnects at once on a dropped ssh: the console shows a
# "ladder: run N (dropped)" line and "reconnected:", and "reconnecting…" only
# appears if the rebuild fails and the ladder backs off.
if wait_for /tmp/run4.log 'reconnecting|\(dropped\)' 30; then
  ok "supervisor noticed the drop and reconnected"
else
  no "no reconnect attempt after the connection died"
  tail -n 25 /tmp/run4.log | sed 's/^/    | /'
fi
if wait_for /tmp/run4.log 'ready: http' 60 || curl -s -o /dev/null -w '' "$U4"; then
  for _ in $(seq 60); do
    code=$(curl -s -o /dev/null -b /tmp/jar1 -w '%{http_code}' "$U4"); [ "$code" = 200 ] && break; sleep 0.5
  done
  t1=$(date +%s%N)
  if [ "$code" = 200 ]; then
    ok "reconnected and serving again after $(( (t1-t0)/1000000 ))ms"
  else
    no "never served again after the drop"
  fi
fi
after=$(grep -o '+ ssh ' /tmp/run4.log | wc -l)
# One ssh invocation per reconnect: no re-probe, no re-deploy, no session
# re-create. More than a couple means setup leaked into the restart loop.
delta=$((after-before))
if [ "$delta" -le 3 ]; then
  ok "reconnect cost $delta ssh invocation(s) — setup stayed out of the warm path"
else
  no "reconnect re-ran setup: $delta ssh invocations"
  grep -o '+ ssh .*' /tmp/run4.log | tail -5
fi
if rsh "tmux capture-pane -p -t main" | grep -q DURABILITY-MARKER; then
  ok "tmux panes survived the reconnect"
else
  no "panes lost across the reconnect"
fi
kill_launcher "$pid"

# ---------------------------------------------------------------------------
step "3.16c network change: reconnect at once, not on the backoff timer"
# ---------------------------------------------------------------------------
# The laptop case: the link dies, the backoff grows while there is no network,
# and when a network comes back the launcher must go straight back in rather
# than finish a 16s sleep.
if ip link set eth0 down 2>/dev/null && ip link set eth0 up 2>/dev/null; then
  sleep 2
  pid=$(launch_bg /tmp/run5.log)
  if wait_signin /tmp/run5.log 60; then
    U5=$(url_from /tmp/run5.log)
    signin /tmp/run5.log /tmp/jar5 >/dev/null
    ip link set eth0 down
    if wait_for /tmp/run5.log 'next in (8|16|30)s' 120; then
      backoff=$(grep -oE 'next in [0-9]+s' /tmp/run5.log | tail -1)
      ip link set eth0 up
      t0=$(date +%s%N); code=""
      # Wait for the network watcher before polling: a request on the browser's
      # port would itself cut the backoff (3.16d), and this check is about the
      # network signal alone.
      wait_for /tmp/run5.log 'network changed; reconnecting now' 6
      for _ in $(seq 120); do
        code=$(curl -s -m 2 -o /dev/null -b /tmp/jar5 -w '%{http_code}' "$U5"); [ "$code" = 200 ] && break; sleep 0.25
      done
      ms=$(( ($(date +%s%N)-t0)/1000000 ))
      if [ "$code" = 200 ] && [ "$ms" -lt 6000 ]; then
        ok "serving ${ms}ms after the network came back (backoff stood at '$backoff')"
      else
        no "took ${ms}ms (http $code) after the network came back; backoff stood at '$backoff'"
      fi
      grep -q 'network changed; reconnecting now' /tmp/run5.log \
        && ok "the console says the network change triggered it" \
        || no "no 'network changed' line — the reconnect came from the timer"
    else
      ip link set eth0 up
      no "backoff never grew while the network was down"
    fi
  else
    no "launcher never became ready"
  fi
  kill_launcher "$pid"
else
  skip "3.16c needs NET_ADMIN (run.sh passes --cap-add NET_ADMIN)"
fi

# ---------------------------------------------------------------------------
step "3.16d browser knock: a stalled tunnel is found when the page connects"
# ---------------------------------------------------------------------------
# The case no network signal covers: the tunnel's ssh is still there, holding a
# connection that carries nothing (a laptop back from a lock screen, a NAT that
# dropped the mapping). Freezing the tunnel's ssh reproduces it exactly: its
# listening socket still accepts, nothing answers. The health check alone takes
# ~15s to give up; the page connecting must get it bounced within a few.
pid=$(launch_bg /tmp/run6.log)
if wait_signin /tmp/run6.log 60; then
  U6=$(url_from /tmp/run6.log)
  signin /tmp/run6.log /tmp/jar6 >/dev/null
  tp=$(pgrep -n -f 'ExitOnForwardFailure=yes')
  if [ -n "$tp" ] && kill -STOP "$tp"; then
    t0=$(date +%s%N); code=""
    for _ in $(seq 40); do
      code=$(curl -s -m 3 -o /dev/null -b /tmp/jar6 -w '%{http_code}' "$U6"); [ "$code" = 200 ] && break; sleep 0.25
    done
    ms=$(( ($(date +%s%N)-t0)/1000000 ))
    if [ "$code" = 200 ] && [ "$ms" -lt 10000 ]; then
      ok "serving ${ms}ms after the page knocked on a stalled tunnel"
    else
      no "took ${ms}ms (http $code) to recover a stalled tunnel the page was knocking on"
    fi
    grep -q 'the browser reconnected and the tunnel was not answering' /tmp/run6.log \
      && ok "the console says the browser found it" \
      || no "no 'the browser reconnected' line — the health check found it, not the knock"
    kill -CONT "$tp" 2>/dev/null
  else
    no "could not find the tunnel's ssh to stall it"
  fi
else
  no "launcher never became ready"
fi
kill_launcher "$pid"

fi
# ---------------------------------------------------------------------------
step "3.17 ETXTBSY non-regression"
# ---------------------------------------------------------------------------
reset_target
pid=$(launch_bg /tmp/run5.log)
wait_for /tmp/run5.log 'ready: http' 60
kill_launcher "$pid"
# A tmuxtogo this launcher started is replaced or kept by build date (own.go), so
# a dev build is never replaced and the second deploy would not happen. Run the
# first build by hand instead: running, but not the launcher's own.
BIN=$(rsh 'ls -t ~/.cache/tmuxtogo/tmuxtogo-* | head -1')
ATT=$(rsh 'ls -t ~/.cache/tmuxtogo/attach-*.sh | head -1')
hand_start 8117 /etxtbsy/ --no-auth
# A second build with a different sha, still a valid binary: appending to a Go
# binary leaves it runnable (the extra bytes are past the image), which is
# exactly the "different build" case the content-addressed path must handle.
cp "$BUILDS/tmuxtogo-linux-amd64" /tmp/tmuxtogo-variant
printf '\n// variant\n' >> /tmp/tmuxtogo-variant
# --fresh is essential here: without it the launcher would (correctly) adopt the
# instance already running and deploy nothing, and the test would pass vacuously.
timeout 30 "$LAUNCH" --no-browser --verbose --fresh --tmuxtogo-binary /tmp/tmuxtogo-variant "$TARGET" >/tmp/etxtbsy.log 2>&1
if grep -qi 'ETXTBSY\|text file busy' /tmp/etxtbsy.log; then
  no "ETXTBSY while a tmuxtogo was running"
else
  ok "deploying a different build alongside a running one is fine (new sha, new path)"
fi
rsh "pkill '^tmuxtogo'; true" >/dev/null 2>&1
COUNT=$(rsh 'ls ~/.cache/tmuxtogo/tmuxtogo-* 2>/dev/null | wc -l')
[ "$COUNT" -ge 2 ] && ok "multiple builds coexist in the cache ($COUNT)" || { no "only $COUNT build in the cache — the second deploy did not happen"; rsh 'ls -la ~/.cache/tmuxtogo' ; grep -v '^  ' /tmp/etxtbsy.log | tail -25; }

# ---------------------------------------------------------------------------
step "3.14a / 3.14b / 3.14c adopt mode"
# ---------------------------------------------------------------------------
reset_target
# Deploy once so there is a binary to run by hand, then start it ourselves.
pid=$(launch_bg /tmp/run6.log); wait_for /tmp/run6.log 'ready: http' 60; kill_launcher "$pid"
BIN=$(rsh 'ls -t ~/.cache/tmuxtogo/tmuxtogo-* | head -1')
ATT=$(rsh 'ls -t ~/.cache/tmuxtogo/attach-*.sh | head -1')
if [ "${E2E_ONLY:-}" != fixes ]; then  # skipped by E2E_ONLY=fixes
hand_start 8123 /handrolled/ --no-auth --reconnect
ADOPT_PID=$(ttg_pids | awk '{print $1}')
if [ -n "$ADOPT_PID" ]; then ok "hand-started tmuxtogo is running (pid $ADOPT_PID)"; else no "could not hand-start tmuxtogo"; fi

pid=$(launch_bg /tmp/adopt1.log)
if wait_for /tmp/adopt1.log 'ready: http' 45; then
  grep -q 'adopting tmuxtogo pid' /tmp/adopt1.log && ok "adopts rather than starting a second instance" || no "did not adopt"
  grep -q 'port 8123' /tmp/adopt1.log && ok "reports the adopted port" || no "port not reported"
  # The hand-started binary IS the one the launcher deployed: nothing to say.
  grep -q 'this launcher wanted' /tmp/adopt1.log && no "flagged its own build as different: $(grep -A1 'this launcher wanted' /tmp/adopt1.log)" \
                                                 || ok "says nothing about a running build that matches"
  grep -qE "$STAMP"'deployed:' /tmp/adopt1.log && no "adopt mode deployed a binary" || ok "adopt mode deployed nothing"
  grep -qE 'creating session|attaching to existing' /tmp/adopt1.log && no "adopt mode touched sessions" || ok "adopt mode created no session"
  # The adopted instance's port is used for the run, never saved as the
  # launcher's own — or the next launch would start its tmuxtogo on 8123.
  SAVED=$(sed -n 's/.*"remote_port": *\([0-9]*\).*/\1/p' ~/.config/tmuxtogo-launch/*.json 2>/dev/null | head -1)
  [ "$SAVED" != 8123 ] && ok "adopt mode did not save the adopted port as its own (saved: ${SAVED:-none})" \
                       || no "adopt mode saved the adopted port 8123 as the launcher's own remote port"
  N=$(ttg_count)
  [ "$N" = 1 ] && ok "still exactly one tmuxtogo running" || no "$N tmuxtogo processes running"
  UA=$(url_from /tmp/adopt1.log)
  code=$(curl -s -o /dev/null -w '%{http_code}' "$UA")
  [ "$code" = 200 ] && ok "reached the adopted UI through the tunnel ($UA)" || no "adopted UI → $code"
  # Adopt mode has no launch key; the desktop launcher mints a per-launch token and
  # hands it to the browser in the URL fragment (item 287), so a request without
  # that token (this one, and the printed url, which has no fragment) is refused.
  UB=$(printf '%s' "$UA" | sed -E 's#^(http://[^/]+).*#\1#')
  code=$(curl -s -o /dev/null -w '%{http_code}' "$UB/_launcher/services?t=anything")
  [ "$code" = 403 ] && ok "the desktop's adopted launcher refuses /_launcher/services (a request without its per-launch token) → 403" \
                    || no "desktop adopt /_launcher/services → $code (want 403)"
else
  no "adopt mode never became ready"; cat /tmp/adopt1.log
fi
# The one that would hurt: teardown must not kill the user's own process.
kill -INT "$pid" 2>/dev/null; wait "$pid" 2>/dev/null; sleep 1
ttg_running && ok "adopted tmuxtogo survived launcher SIGINT" || no "SIGINT killed the adopted process"
pid=$(launch_bg /tmp/adopt2.log); wait_for /tmp/adopt2.log 'ready: http' 45
kill -KILL "$pid" 2>/dev/null; wait "$pid" 2>/dev/null; sleep 1
ttg_running && ok "adopted tmuxtogo survived launcher SIGKILL" || no "SIGKILL killed the adopted process"
# A launcher that wanted some other build still connects, and names both — the
# running one with a date the probe read from the running file itself.
pid=$(launch_bg /tmp/adopt3.log --adopt-only --tmuxtogo-binary /bin/sh)
if wait_for /tmp/adopt3.log 'ready: http' 45; then
  line=$(grep 'this launcher wanted the tmuxtogo at /bin/sh' /tmp/adopt3.log)
  echo "$line" | grep -qE 'but .*, (built|file dated) [0-9]{4}-[0-9]{2}-[0-9]{2} is running on' \
    && ok "a different running build is named, with its date, and connected to anyway" \
    || no "mismatch note missing or undated: ${line:-$(grep -A1 'adopting' /tmp/adopt3.log)}"
else
  no "adopting a different build never became ready"; cat /tmp/adopt3.log
fi
kill_launcher "$pid"

# 3.14c edge cases
out=$(timeout 25 "$LAUNCH" --no-browser --fresh --adopt-only "$TARGET" 2>&1); echo "$out" | grep -q contradict \
  && ok "--fresh and --adopt-only are refused together" || no "contradictory flags accepted"
hand_start 8124 /second/ --no-auth
out=$(timeout 25 "$LAUNCH" --no-browser "$TARGET" 2>&1)
if echo "$out" | grep -q 'instances are running' && echo "$out" | grep -q 'remote-port'; then
  ok "two instances → lists them and demands --remote-port"
else
  no "ambiguous instance list not handled: $out"
fi
pid=$(launch_bg /tmp/adopt3.log --remote-port 8124)
if wait_for /tmp/adopt3.log 'ready: http' 45; then
  grep -q 'port 8124' /tmp/adopt3.log && ok "--remote-port selects the instance" || no "--remote-port ignored"
fi
kill_launcher "$pid"
# --fresh ignores both and starts its own on a different port
pid=$(launch_bg /tmp/fresh.log --fresh)
if wait_for /tmp/fresh.log 'ready: http' 60; then
  grep -q 'adopting' /tmp/fresh.log && no "--fresh still adopted" || ok "--fresh started its own instance"
  N=$(ttg_count); [ "$N" -ge 3 ] && ok "a third tmuxtogo is running ($N total)" || no "expected 3 instances, saw $N"
fi
kill_launcher "$pid"
# Unrecoverable credentials: an instance started WITHOUT --no-auth generates its
# password in-process, so the launcher must say so rather than open a 401.
rsh "pkill '^tmuxtogo'; sleep 1" >/dev/null 2>&1
hand_start 8125 /authed/
out=$(timeout 40 "$LAUNCH" --no-browser "$TARGET" 2>&1 | head -20)
echo "$out" | grep -q 'password this launcher cannot read' && ok "says the password is unrecoverable" || no "credential limits not reported: $out"
rsh "pkill '^tmuxtogo'; true" >/dev/null 2>&1

fi
if [ "${E2E_ONLY:-}" != fixes ]; then  # skipped by E2E_ONLY=fixes
# ---------------------------------------------------------------------------
step "3.15a attach vs create with an explicit --session"
# ---------------------------------------------------------------------------
reset_target
rsh 'tmux new-session -d -s handmade' >/dev/null 2>&1
pid=$(launch_bg /tmp/named.log --session handmade)
if wait_for /tmp/named.log 'ready: http' 60; then
  grep -q 'attaching to existing session "handmade"' /tmp/named.log \
    && ok "--session attaches to the named session" || no "--session ignored"
  N=$(rsh "tmux list-sessions | wc -l"); [ "$N" = 1 ] && ok "no second session created" || no "$N sessions exist"
fi
kill_launcher "$pid"

fi
# ---------------------------------------------------------------------------
step "sign-in: no secret in argv, logs or the network; SSH is the way in"
# ---------------------------------------------------------------------------
reset_target
pid=$(launch_bg /tmp/auth.log --auth)
if wait_signin /tmp/auth.log 60; then
  grep -q 'auth is no longer needed' /tmp/auth.log && ok "--auth is accepted and explained" || no "--auth not explained"
  US=$(url_from /tmp/auth.log)
  case "$US" in */tmux/main@"${TARGET#*@}"/) ok "URL path names the session and host: $US" ;; *) no "unexpected URL path: $US" ;; esac
  KEY=$(sed -nE 's/.*"auth_key": *"([0-9a-f]+)".*/\1/p' ~/.config/tmuxtogo-launch/*.json | head -1)
  [ ${#KEY} = 64 ] && ok "a 256-bit key is saved for the target" || no "no key in the config"
  # Every process on the target, every user — the key must be in none of them.
  if rsh "ps -eo args" | grep -q "$KEY"; then
    no "the key is visible in a remote process's argv"
  else
    ok "the key is in no process's argv on the target (it arrives on stdin)"
  fi
  LOG=$(rsh 'ls ~/.cache/tmuxtogo/logs/tmuxtogo-*.log | head -1')
  rsh "grep -q '$KEY' $LOG" && no "the key is in tmuxtogo's log" || ok "the key is not in tmuxtogo's log"
  [ "$(rsh "stat -c %a $LOG")" = 600 ] && ok "tmuxtogo's log is 0600" || no "log mode $(rsh "stat -c %a $LOG")"
  SOCK=$(rsh 'ls ~/.cache/tmuxtogo/run/*.sock 2>/dev/null | head -1')
  if [ -n "$SOCK" ]; then
    [ "$(rsh "stat -c %a $SOCK")" = 600 ] && ok "tmuxtogo listens on a 0600 Unix socket" || no "socket mode $(rsh "stat -c %a $SOCK")"
    [ "$(rsh 'stat -c %a ~/.cache/tmuxtogo/run')" = 700 ] && ok "socket directory is 0700" || no "socket dir not private"
    RP=$(sed -nE 's/.*"remote_port": *([0-9]+).*/\1/p' ~/.config/tmuxtogo-launch/*.json | head -1)
    HEXP=$(printf ':%04X ' "$RP")
    rsh "cat /proc/net/tcp /proc/net/tcp6 2>/dev/null" | awk '$4=="0A"{print $2}' | grep -q "$HEXP" \
      && no "tmuxtogo still listens on TCP port $RP on the target" || ok "no TCP listener on the target — other local users cannot reach it"
  else
    no "no Unix socket on the target: $(grep -E "$STAMP"'tunnel|falling back' /tmp/auth.log)"
  fi
  code=$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: evil.example' "$US")
  [ "$code" = 421 ] && ok "a DNS-rebinding Host is refused (421)" || no "foreign Host → $code"
  PAGE=$(login_page /tmp/auth.log)
  code=$(signin /tmp/auth.log /tmp/jar-auth)
  [ "$code" = 200 ] && ok "sign-in" || no "sign-in → $code"
  code=$(signin /tmp/auth.log /tmp/jar-replay)
  [ "$code" = 401 ] && ok "the login token is spent after one use" || no "replayed login → $code"
  [ "$(stat -c %a "$(dirname "$PAGE")")" = 700 ] && [ "$(stat -c %a "$PAGE")" = 600 ] \
    && ok "the login page is 0600 in a 0700 directory" || no "login page permissions $(stat -c %a "$PAGE")"
  "$LAUNCH" --login --no-browser "$TARGET" >/tmp/relogin.log 2>&1
  code=$(signin /tmp/relogin.log /tmp/jar-relogin)
  [ "$code" = 200 ] && ok "--login signs a new browser in without SSH" || no "--login → $code: $(cat /tmp/relogin.log)"
else
  no "sign-in run never became ready"; tail -5 /tmp/auth.log
fi
kill_launcher "$pid"

if [ "${E2E_ONLY:-}" != fixes ]; then  # skipped by E2E_ONLY=fixes
# ---------------------------------------------------------------------------
step "sign-in: a target that refuses Unix-socket forwarding falls back to TCP"
# ---------------------------------------------------------------------------
if [ -n "${NOSOCK_TARGET:-}" ]; then
  ssh "${SSHOPTS[@]}" "$NOSOCK_TARGET" 'tmux kill-server 2>/dev/null; rm -rf ~/.cache/tmuxtogo; true' >/dev/null 2>&1
  "$LAUNCH" --no-browser --verbose "$NOSOCK_TARGET" >/tmp/nosock.log 2>&1 &
  pid=$!
  if wait_signin /tmp/nosock.log 90; then
    grep -q 'falling back to 127.0.0.1:' /tmp/nosock.log && ok "the refusal is reported, with the fallback" || no "fallback not reported"
    UN=$(url_from /tmp/nosock.log)
    code=$(signin /tmp/nosock.log /tmp/jar-nosock)
    [ "$code" = 200 ] && ok "sign-in through the TCP fallback" || no "sign-in → $code"
    code=$(curl -s -o /dev/null -b /tmp/jar-nosock -w '%{http_code}' "$UN")
    [ "$code" = 200 ] && ok "serving through the TCP fallback" || no "fallback URL → $code"
    grep -q '"remote_tcp": true' ~/.config/tmuxtogo-launch/*target-nosock.json \
      && ok "the fallback is remembered for the target" || no "fallback not saved"
  else
    no "never became ready on a target without socket forwarding"; tail -8 /tmp/nosock.log
  fi
  kill_launcher "$pid"
  # Remembered: the next launch goes straight to TCP, no readiness timeout.
  t0=$(date +%s)
  "$LAUNCH" --no-browser "$NOSOCK_TARGET" >/tmp/nosock2.log 2>&1 &
  pid=$!
  if wait_signin /tmp/nosock2.log 25; then
    ok "second launch went straight to TCP ($(( $(date +%s)-t0 ))s)"
  else
    no "second launch was not immediate"; tail -5 /tmp/nosock2.log
  fi
  kill_launcher "$pid"
else
  skip "no NOSOCK_TARGET (run.sh starts one)"
fi

fi
# ---------------------------------------------------------------------------
step "connection priority order"
# ---------------------------------------------------------------------------
reset_target
# Step 3: an existing tmux session is attached to, not stepped over.
rsh 'tmux new-session -d -s onlyone' >/dev/null 2>&1
pid=$(launch_bg /tmp/prio-session.log)
if wait_for /tmp/prio-session.log 'ready: http' 60; then
  grep -q 'attaching to existing session "onlyone"' /tmp/prio-session.log \
    && ok "one existing tmux session is attached to, not bypassed" \
    || no "did not attach to the only session: $(grep -E 'creating|attaching' /tmp/prio-session.log)"
fi
kill_launcher "$pid"

# Step 3, several sessions and no --session. The launcher remembers the session
# it last attached to on this server (cfg.LastSession) and that wins while it
# still exists; the "onlyone" launch above recorded it.
rsh 'tmux new-session -d -s second' >/dev/null 2>&1
out=$(timeout 25 "$LAUNCH" --no-browser "$TARGET" < /dev/null 2>&1)
if echo "$out" | grep -q 'attaching to existing session "onlyone" — the one last used with this server'; then
  ok "several sessions: the remembered last session wins"
else
  no "remembered last session not preferred: $(echo "$out" | grep -E 'attaching|creating|session')"
fi
# With no memory, the choice `tmux attach` makes (unattached first, then most
# recent activity) — no prompt, terminal or not. "second" was created last.
rm -rf ~/.config/tmuxtogo-launch
out=$(timeout 25 "$LAUNCH" --no-browser "$TARGET" < /dev/null 2>&1)
if echo "$out" | grep -q 'attaching to existing session "second" — the most recently used'; then
  ok "several sessions, no memory: picks the most recently used, like tmux attach"
else
  no "several sessions not resolved like tmux attach: $(echo "$out" | grep -E 'attaching|creating|session')"
fi
# An explicit --session overrides it — aimed at the session the pick would NOT
# choose, so the check cannot pass by coincidence.
# No head: --verbose echoes the whole probe script, so the interesting lines are
# a long way down.
out=$(timeout 25 "$LAUNCH" --no-browser --verbose --session onlyone "$TARGET" < /dev/null 2>&1)
echo "$out" | grep -q 'attaching to existing session "onlyone"' \
  && ok "--session overrides the pick" || no "--session ignored: $out"

# Step 1 beats step 3: with a tmuxtogo running, sessions are never consulted.
reset_target
rsh 'tmux new-session -d -s a; tmux new-session -d -s b' >/dev/null 2>&1
# --session here on purpose: this launch only exists to deploy a binary, and
# without it it would hit the very ambiguity this block is about to test.
pid=$(launch_bg /tmp/prio-first.log --session a); wait_for /tmp/prio-first.log 'ready: http' 60; kill_launcher "$pid"
BIN=$(rsh 'ls -t ~/.cache/tmuxtogo/tmuxtogo-* | head -1')
ATT=$(rsh 'ls -t ~/.cache/tmuxtogo/attach-*.sh | head -1')
hand_start 8321 /prio/ --no-auth
out=$(timeout 30 "$LAUNCH" --no-browser "$TARGET" < /dev/null 2>&1 | head -12)
if echo "$out" | grep -q 'adopting tmuxtogo'; then
  ok "a running tmuxtogo wins over the ambiguous session list (step 1 before 3)"
else
  no "priority order wrong: $out"
fi
rsh "pkill '^tmuxtogo'; true" >/dev/null 2>&1

# Step 4: a binary sitting beside the launcher is used with nothing configured.
reset_target
BESIDE=$(mktemp -d)
# Build a launcher with NO ldflags for this: builds/tmuxtogo-launch is the dev
# build, which has main.DefaultSource baked in — and that correctly outranks
# beside-the-launcher, so it would never exercise the rule under test.
( cd "$REPO/tmuxtogo-launch" && go build -o "$BESIDE/tmuxtogo-launch" . ) || no "could not build a plain launcher"
cp "$BUILDS/tmuxtogo-linux-amd64" "$BESIDE/"
out=$( (unset TMUXTOGO_LAUNCH_SOURCE; cd /tmp && timeout 25 "$BESIDE/tmuxtogo-launch" --no-browser --verbose "$TARGET" < /dev/null 2>&1) )
if echo "$out" | grep -q 'beside the launcher'; then
  ok "a binary beside the launcher is found with nothing configured"
else
  no "beside-the-launcher lookup did not fire: $(echo "$out" | head -5)"
fi
rm -rf "$BESIDE"

if [ "${E2E_ONLY:-}" = fixes ]; then
  printf '\n\033[1m%d passed, %d failed, %d skipped\033[0m\n' "$pass" "$fail" "$skipped"
  [ "$fail" = 0 ]; exit
fi
# ---------------------------------------------------------------------------
step "3.15f local-source tests"
# ---------------------------------------------------------------------------
reset_target
# Bad dir must be a hard error, never a silent fall back to fetching. This is
# the important one: a typo that "works" by downloading looks like success while
# testing nothing you intended.
out=$(timeout 25 env TMUXTOGO_LAUNCH_SOURCE=/nope/not/here "$LAUNCH" --no-browser "$TARGET" 2>&1)
if echo "$out" | grep -q '/nope/not/here' && ! echo "$out" | grep -qi 'github.com'; then
  ok "a bad source fails naming the configured value, with no fallback"
else
  no "bad source handling: $out"
fi
# Missing platform names the file and lists what the dir has.
EMPTY=$(mktemp -d); cp "$BUILDS/tmuxtogo-darwin-arm64" "$EMPTY/" 2>/dev/null
out=$(timeout 25 env TMUXTOGO_LAUNCH_SOURCE="$EMPTY" "$LAUNCH" --no-browser "$TARGET" 2>&1)
if echo "$out" | grep -q 'no tmuxtogo-linux-amd64' && echo "$out" | grep -q 'tmuxtogo-darwin-arm64'; then
  ok "missing platform names the asset and lists what is present"
else
  no "missing-platform message: $out"
fi
rsh 'ls ~/.cache/tmuxtogo 2>/dev/null | wc -l' | grep -q '^0$' && ok "nothing was installed on failure" || no "a failed run installed something"
# Wrong-arch --tmuxtogo-binary is refused locally, before any transfer.
out=$(timeout 25 "$LAUNCH" --no-browser --tmuxtogo-binary "$BUILDS/tmuxtogo-linux-arm64" "$TARGET" 2>&1)
if echo "$out" | grep -q 'arm64' && echo "$out" | grep -q 'linux-amd64'; then
  ok "wrong-arch binary refused locally, naming both architectures"
else
  no "wrong-arch check: $out"
fi
# Precedence: --tmuxtogo-binary beats the env.
out=$(timeout 25 env TMUXTOGO_LAUNCH_SOURCE="$BUILDS" "$LAUNCH" --no-browser --verbose \
        --tmuxtogo-binary "$BUILDS/tmuxtogo-linux-arm64" "$TARGET" 2>&1)
echo "$out" | grep -q 'selected by --tmuxtogo-binary' && ok "--tmuxtogo-binary beats \$TMUXTOGO_LAUNCH_SOURCE" \
                                                     || no "precedence wrong: $out"
out=$(timeout 25 env TMUXTOGO_LAUNCH_SOURCE=/nope "$LAUNCH" --no-browser --verbose --tmuxtogo-source "$BUILDS" --version 2>&1)
# (--version short-circuits; precedence itself is unit-tested. Here we only need
# the flag to be accepted alongside the env.)
echo "$out" | grep -q 'tmuxtogo-launch' && ok "--tmuxtogo-source is accepted alongside the env" || no "$out"

# Rebuild → redeploy → no-rebuild → no transfer.
reset_target
pid=$(launch_bg /tmp/src1.log); wait_for /tmp/src1.log 'ready: http' 60
SHA1=$(grep -oE '\.cache/tmuxtogo/tmuxtogo-[0-9a-f]{12}' /tmp/src1.log | head -1 | xargs basename)
kill_launcher "$pid"
( cd "$REPO" && GOOS=linux GOARCH=amd64 go build -ldflags "-X main.Version=rebuild-probe" \
    -o "$BUILDS/tmuxtogo-linux-amd64" . )
pid=$(launch_bg /tmp/src2.log); wait_for /tmp/src2.log 'ready: http' 60
SHA2=$(grep -oE '\.cache/tmuxtogo/tmuxtogo-[0-9a-f]{12}' /tmp/src2.log | head -1 | xargs basename)
kill_launcher "$pid"
if [ -n "$SHA1" ] && [ -n "$SHA2" ] && [ "$SHA1" != "$SHA2" ] && grep -qE "$STAMP"'deployed:' /tmp/src2.log; then
  ok "a rebuild changes the sha and redeploys ($SHA1 → $SHA2)"
else
  no "rebuild did not redeploy ($SHA1 / $SHA2)"
fi
rsh "test -x ~/.cache/tmuxtogo/$SHA1" && ok "the previous build is still installed" || no "the old build vanished"
pid=$(launch_bg /tmp/src3.log); wait_for /tmp/src3.log 'ready: http' 60
grep -q 'already present:' /tmp/src3.log && ok "no rebuild → no transfer" || no "unchanged source still copied"
kill_launcher "$pid"

# Offline: a local source must make no network syscall at all.
if command -v unshare >/dev/null 2>&1 && unshare -rn true 2>/dev/null; then
  reset_target
  if unshare -rn --map-root-user sh -c "ip link set lo up 2>/dev/null; $LAUNCH --version" >/dev/null 2>&1; then
    ok "the launcher runs with no network namespace at all"
  else
    skip "unshare available but the launcher could not run inside it"
  fi
else
  skip "no unshare in this container — offline proof deferred to the no-DNS check"
fi
# Weaker but real: with a bogus proxy forced, a local-source run must still work.
reset_target
pid=$(HTTPS_PROXY=http://127.0.0.1:1 HTTP_PROXY=http://127.0.0.1:1 launch_bg /tmp/offline.log)
if wait_for /tmp/offline.log 'ready: http' 60; then
  ok "local source deploys with all HTTP egress broken"
else
  no "local mode reached for the network"; tail -5 /tmp/offline.log
fi
kill_launcher "$pid"

# make launcher-dev works with no env var at all; make launcher does not.
( cd "$REPO/tmuxtogo-launch" && make dev >/tmp/mk.log 2>&1 ) || { no "make -C tmuxtogo-launch dev failed"; tail -5 /tmp/mk.log; }
reset_target
pid=$( (unset TMUXTOGO_LAUNCH_SOURCE; launch_bg /tmp/devbuild.log) )
if wait_for /tmp/devbuild.log 'ready: http' 60; then
  ok "make -C tmuxtogo-launch dev deploys with nothing exported"
else
  no "launcher-dev build needs an env var"; tail -5 /tmp/devbuild.log
fi
kill_launcher "$pid"
( cd "$REPO/tmuxtogo-launch" && make release >/tmp/mkr.log 2>&1 ) || { no "make -C tmuxtogo-launch release failed"; tail -5 /tmp/mkr.log; }
if [ -x "$BUILDS/tmuxtogo-launch-linux-amd64" ]; then
  # Copy it somewhere EMPTY first: left in builds/ it would find
  # tmuxtogo-linux-amd64 sitting beside it and never reach for the release, which
  # is the beside-the-launcher rule working rather than a failure.
  ALONE=$(mktemp -d); cp "$BUILDS/tmuxtogo-launch-linux-amd64" "$ALONE/"
  out=$(timeout 25 env -u TMUXTOGO_LAUNCH_SOURCE "$ALONE/tmuxtogo-launch-linux-amd64" --no-browser "$TARGET" < /dev/null 2>&1)
  rm -rf "$ALONE"
  # There is no release yet: assert the ATTEMPT, not its success.
  if echo "$out" | grep -qi 'github.com\|release repo'; then
    ok "a release build with nothing configured reaches for the release path"
  else
    no "release build did not attempt a release: $out"
  fi
fi

# ---------------------------------------------------------------------------
step "3.16b idle survival"
# ---------------------------------------------------------------------------
# ServerAliveInterval is preventive as well as detective: keeping traffic flowing
# is what stops the NAT/firewall idle-timeout class of drop, the most common
# cause of perceived SSH flakiness. Mostly waiting, so it is opt-in.
if [ "${TTGL_LONG:-0}" = 1 ]; then
  reset_target
  pid=$(launch_bg /tmp/idle.log)
  if wait_signin /tmp/idle.log 60; then
    UI=$(url_from /tmp/idle.log)
    signin /tmp/idle.log /tmp/jar-idle >/dev/null
    sleep "${TTGL_IDLE_SECONDS:-1800}"
    code=$(curl -s -o /dev/null -b /tmp/jar-idle -w '%{http_code}' "$UI")
    if [ "$code" = 200 ] && ! grep -q reconnecting /tmp/idle.log; then
      ok "connection idled for ${TTGL_IDLE_SECONDS:-1800}s without a single drop"
    else
      no "idle connection dropped (http $code); reconnects: $(grep -c reconnecting /tmp/idle.log)"
    fi
  else
    no "idle test could not start"
  fi
  kill_launcher "$pid"
else
  skip "3.16b idle survival — set TTGL_LONG=1 (takes ~30 minutes of waiting)"
fi

# ---------------------------------------------------------------------------
step "3.15e fetch-path tests"
# ---------------------------------------------------------------------------
# Written now, skipped until there is a release to fetch. Set TTGL_RELEASE_REPO
# to "<owner>/<repo>" (and optionally TTGL_RELEASE_VERSION) once Stage 0 + Stage 2
# have landed, and every check below runs for real. Everything they cover EXCEPT
# the HTTP transport is already exercised by 3.15f through the same code path,
# because the backends differ only in Digest/Open.
if [ -z "${TTGL_RELEASE_REPO:-}" ]; then
  skip "DEFERRED until Stage 0 + a published v0.1.0 — set TTGL_RELEASE_REPO=<owner>/<repo> to run"
  skip "  (the Digest/Open pair itself is covered by TestReleaseDigestAndOpenAgainstStubServer)"
else
  OWNER=${TTGL_RELEASE_REPO%%/*}; NAME=${TTGL_RELEASE_REPO##*/}
  VER=${TTGL_RELEASE_VERSION:-v0.1.0}
  ( cd "$REPO/tmuxtogo-launch" && make release REPO_OWNER="$OWNER" REPO_NAME="$NAME" \
      TMUXTOGO_VERSION="$VER" >/tmp/mkrel.log 2>&1 ) || no "make release failed"
  REL="$BUILDS/tmuxtogo-launch-linux-amd64"
  rel() { timeout 60 env -u TMUXTOGO_LAUNCH_SOURCE "$REL" --no-browser --verbose "$@" "$TARGET" 2>&1; }

  # Cold cache → downloads, verifies the sha, pushes, installs.
  reset_target; rm -rf ~/.cache/tmuxtogo-launch
  out=$(rel)
  echo "$out" | grep -qE "$STAMP"'deployed:' && ok "cold cache: downloaded, verified and installed" \
                                     || no "cold cache: $out"
  # Warm Mac cache, empty target → no download, pushes from cache.
  reset_target
  out=$( (unset HTTPS_PROXY; HTTPS_PROXY=http://127.0.0.1:1 HTTP_PROXY=http://127.0.0.1:1 rel) )
  echo "$out" | grep -qE "$STAMP"'deployed:' && ok "warm cache: installed with HTTP egress broken" \
                                     || no "warm cache did not work offline: $out"
  # --tmuxtogo-version latest resolves via the redirect, with no API call.
  out=$(rel --tmuxtogo-version latest)
  echo "$out" | grep -q 'releases/latest/download' && ok "--tmuxtogo-version latest uses the redirect URL" \
                                                   || no "latest: $out"
  # A bad version fails naming the URL it tried, and installs nothing.
  reset_target
  out=$(rel --tmuxtogo-version v9.9.9)
  if echo "$out" | grep -q 'v9.9.9' && echo "$out" | grep -qi '404\|cannot reach'; then
    ok "a bad version fails naming the URL it tried"
  else
    no "bad version: $out"
  fi
  rsh 'ls ~/.cache/tmuxtogo 2>/dev/null | wc -l' | grep -q '^0$' && ok "nothing installed after a bad version" \
                                                                || no "a failed fetch installed something"
  # A corrupted cached download must fail on THIS machine, pushing nothing.
  reset_target
  CACHED=$(ls ~/.cache/tmuxtogo-launch/"$VER"/tmuxtogo-linux-amd64 2>/dev/null | head -1)
  if [ -n "$CACHED" ]; then
    truncate -s 1024 "$CACHED"
    out=$(rel)
    if echo "$out" | grep -qi 'sha\|changed under us'; then
      ok "a corrupted download is caught locally, before any transfer"
    else
      no "corrupted download not caught: $out"
    fi
    rsh 'ls ~/.cache/tmuxtogo 2>/dev/null | wc -l' | grep -q '^0$' && ok "nothing pushed after a sha mismatch" \
                                                                  || no "a corrupt binary reached the target"
  else
    no "no cached download to corrupt"
  fi
fi
# --tmuxtogo-binary deploys a local file with no network at all. Not deferred —
# listed here only for continuity; it runs in 3.15f above.

integrations_suite

# ---------------------------------------------------------------------------
if [ -d /keys ]; then mkdir -p /keys/logs && cp /tmp/*.log /keys/logs/ 2>/dev/null; fi
printf '\n\033[1m%d passed, %d failed, %d skipped\033[0m\n' "$pass" "$fail" "$skipped"
[ "$fail" = 0 ]
