# Does a new interactive bash in tmux report? Runs a private tmux server (never the
# user's), waits for the prompt's red, runs a one-second command, and watches
# @ttg_working go 1 then 0. Exit 0 = working; otherwise says what it saw.
command -v tmux >/dev/null 2>&1 || { echo "tmux is not installed" >&2; exit 1; }
S="tmuxtogo-verify-$$"
T="tmux -L $S -f /dev/null"
unset TTG_STOPLIGHT_SUPPRESS   # a caller that suppressed its own shell must not blind this test
trap '$T kill-server >/dev/null 2>&1' EXIT
$T new-session -d -s v -x 100 -y 30 "bash -i" || { echo "could not start a private tmux server" >&2; exit 1; }

light() { $T show -w -t v: -v @ttg_working 2>/dev/null; }
wait_for() { # value tries
  i=0
  while [ "$i" -lt "$2" ]; do
    [ "$(light)" = "$1" ] && return 0
    sleep 0.1; i=$((i + 1))
  done
  return 1
}

wait_for 0 60 || { echo "a new bash in tmux never reported @ttg_working (saw '$(light)'): the hooks did not load" >&2; exit 1; }
$T send-keys -t v: 'sleep 1' Enter
wait_for 1 40 || { echo "running a command did not turn the window green (saw '$(light)')" >&2; exit 1; }
wait_for 0 60 || { echo "the window stayed green after the command ended (saw '$(light)')" >&2; exit 1; }
echo "ok: green while a command ran, red at the prompt"
