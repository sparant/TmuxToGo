package launch

// The attach script the launcher ships alongside the binary.
//
// The launcher CANNOT just run `tmux` as tmuxtogo's command. Split-view depends
// on a wrapper: server/handlers.go injects a TmuxToGo-Session header per
// connection, localcommand turns it into HTTP_TMUXTOGO_SESSION in the pty's
// environment, and mode 1 below reads that to join a GROUPED session — sharing
// the base's window list while keeping an independent current window and size.
// With a bare `tmux new-session -A -s main` as the command, every browser
// region would attach the same session and all splits would mirror each other:
// the split-view feature would be silently broken.
//
// Adapted from scripts/tmuxtogo-docker/attach-web.sh, dropping the
// container-specific socket default (a native install wants tmux's own default
// socket) and the legacy TMUXTOGO_GROUPED mode. Modes 1 and 2 are otherwise
// verbatim.

// attachScript is pushed to ~/.cache/tmuxtogo/attach-<sha12>.sh, content
// addressed on its OWN sha rather than the binary's.
//
// Deviation from the plan, deliberate: the plan named it attach-<binary sha>.sh.
// Keying it to its own content is strictly more correct — otherwise editing this
// script without changing the binary would leave the stale copy in place on
// every target that already had one, which is exactly the class of bug
// content-addressing exists to prevent.
const attachScript = `#!/usr/bin/env bash
# attach-web.sh — attach each web connection to its tmux session.
# Deployed by tmuxtogo-launch. Do not edit here; edit the launcher.
#
# tmuxtogo runs this once per websocket connection, with a fresh pty — it is
# tmuxtogo's "command".
#
#   1. Named grouped region (split-view). The server injects
#      HTTP_TMUXTOGO_SESSION=<name> for every non-primary region; we join a
#      GROUPED session of that name (new-session -t <base> -s <name>): it shares
#      the base's window LIST but keeps an independent current window and size,
#      and is reaped on disconnect (destroy-unattached on). A new split names
#      the window it starts on (HTTP_TMUXTOGO_WINDOW), selected as it is created.
#   2. Shared base (default / primary region). No injected name => attach the
#      SHARED base session (new-session -A), so the sidebar's controller drives
#      this client's view and the browser stays in sync with the ssh console.
#
# Note the asymmetry that makes durability work: grouped regions get
# destroy-unattached (disposable); the base session does not (durable).
set -euo pipefail

# Force a UTF-8 locale for this tmux CLIENT. tmux decides per client, at attach
# time, whether the terminal is UTF-8 capable — from LC_ALL/LC_CTYPE/LANG or the
# -u flag. SSH does not forward LANG unless the server sets AcceptEnv, so a
# remote login in the POSIX locale makes tmux flag the client utf8=0 and
# DOWNGRADE every wide / box-drawing glyph it draws to the browser. That is a
# server->client downgrade: no font or renderer change on the client can fix it.
# Belt and braces: export a UTF-8 locale AND pass -u on every attach below.
export LANG="${LANG:-C.UTF-8}"
export LC_ALL="${LC_ALL:-C.UTF-8}"

# Unset TMUXTOGO_SOCKET means tmux's default socket, which is what a native
# install wants (empty -S would be wrong, so build the argument conditionally).
# Expanded as ${SOCKARGS[@]+"${SOCKARGS[@]}"}, never plain "${SOCKARGS[@]}":
# macOS ships bash 3.2, where set -u calls an EMPTY array unbound and the
# script dies on its first tmux call.
SOCKARGS=()
if [ -n "${TMUXTOGO_SOCKET:-}" ]; then SOCKARGS=(-S "$TMUXTOGO_SOCKET"); fi
BASE="${TMUXTOGO_SESSION:-main}"
NAME="${HTTP_TMUXTOGO_SESSION:-}"

ensure_base() {
  tmux ${SOCKARGS[@]+"${SOCKARGS[@]}"} has-session -t "=$BASE" 2>/dev/null \
    || tmux ${SOCKARGS[@]+"${SOCKARGS[@]}"} new-session -d -s "$BASE"
}

# 1. Named grouped region (split-view). A name equal to the base is the
#    primary/shared path, handled below.
if [ -n "$NAME" ] && [ "$NAME" != "$BASE" ]; then
  ensure_base
  # The window a new split starts on (HTTP_TMUXTOGO_WINDOW: a window id, or "new"),
  # through the session it was picked in (HTTP_TMUXTOGO_WINDOW_SESSION, which the
  # group then shares). A window or session that is gone falls back to the
  # group's current window.
  #
  # The session is made detached and put on its window BEFORE the client
  # attaches, so no other window is ever its current one (the browser would count
  # one shown for a moment as a visit). Separate tmux calls, not one command
  # list: tmux resolves a list's targets before running it, so nothing after
  # new-session in the same list can name the session it creates — not even
  # set-option, which then arms destroy-unattached on no session at all and the
  # grouped session outlives its connection. So destroy-unattached is armed by
  # name once the client is attached (armed before, the new session would be
  # reaped at once); set-option takes no "=name" form.
  WIN="${HTTP_TMUXTOGO_WINDOW:-}"
  GROUP="${HTTP_TMUXTOGO_WINDOW_SESSION:-}"
  if [ -z "$GROUP" ] || ! tmux ${SOCKARGS[@]+"${SOCKARGS[@]}"} has-session -t "=$GROUP" 2>/dev/null; then GROUP="$BASE"; fi
  # (display-message exits 0 for a window that is not there: compare the id.)
  case "$WIN" in
    new) ;;
    @*) [ "$(tmux ${SOCKARGS[@]+"${SOCKARGS[@]}"} display-message -p -t "=$GROUP:$WIN" '#{window_id}' 2>/dev/null)" = "$WIN" ] || WIN= ;;
    *) WIN= ;;
  esac
  # A name still held (a page reconnecting before tmux has reaped the session its
  # previous connection left — an independent view's web-v-<id> name is stable) is
  # joined, not refused: under set -e a failed new-session would end the attach.
  tmux ${SOCKARGS[@]+"${SOCKARGS[@]}"} new-session -d -t "$GROUP" -s "$NAME" 2>/dev/null \
    || tmux ${SOCKARGS[@]+"${SOCKARGS[@]}"} has-session -t "=$NAME"
  # Neither may stop the attach: a session left unattached is never reaped.
  if [ "$WIN" = new ]; then tmux ${SOCKARGS[@]+"${SOCKARGS[@]}"} new-window -t "=$NAME:" || true
  elif [ -n "$WIN" ]; then tmux ${SOCKARGS[@]+"${SOCKARGS[@]}"} select-window -t "=$NAME:$WIN" || true; fi
  exec tmux -u ${SOCKARGS[@]+"${SOCKARGS[@]}"} attach-session -t "=$NAME" \; \
    set-option -t "$NAME" destroy-unattached on
fi

# 2. Shared (default): attach-or-create the base session. -A is atomic
#    attach-or-create, so there is no check-then-create race with the launcher's
#    own session creation. Trailing arguments (tmuxtogo-launch <target> -- cmd…)
#    become the command of a session that does not exist yet.
#    A reconnecting or reloading primary names the session it is landing on
#    (HTTP_TMUXTOGO_LAND_SESSION): attach that session directly, when it exists,
#    so the base's window is never resized for a view that would only pass it.
#    Never a window: that session is shared, and the view follows its window.
ensure_base
LAND="${HTTP_TMUXTOGO_LAND_SESSION:-}"
if [ -n "$LAND" ] && [ "$LAND" != "$BASE" ] && tmux ${SOCKARGS[@]+"${SOCKARGS[@]}"} has-session -t "=$LAND" 2>/dev/null; then
  exec tmux -u ${SOCKARGS[@]+"${SOCKARGS[@]}"} attach-session -t "=$LAND"
fi
if [ "$#" -gt 0 ]; then
  exec tmux -u ${SOCKARGS[@]+"${SOCKARGS[@]}"} new-session -A -s "$BASE" "$@"
fi
exec tmux -u ${SOCKARGS[@]+"${SOCKARGS[@]}"} new-session -A -s "$BASE"
`

// AttachScript is the attach script as shipped, for tests elsewhere that attach
// connections the way a launcher install does (server's live landing test).
func AttachScript() string { return attachScript }
