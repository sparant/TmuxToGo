#!/bin/bash
# The command tmuxtogo spawns per connection — the harness's stand-in for
# scripts/tmuxtogo-docker/attach-web.sh, and it has to attach the way that does:
# the primary region on the shared base session, every added split region on its OWN
# grouped session (named by the server in HTTP_TMUXTOGO_SESSION). Attaching a split to
# the base as well made it a second client of the primary's session, so the two
# mirrored each other whenever both were on it — a split view the product never has.
export LANG=C.UTF-8
SOCK=/tmp/wt.sock
BASE="${TMUXTOGO_SESSION:-dev}"
NAME="${HTTP_TMUXTOGO_SESSION:-}"
if [ -n "$NAME" ] && [ "$NAME" != "$BASE" ]; then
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
  if [ -z "$GROUP" ] || ! tmux -S "$SOCK" has-session -t "=$GROUP" 2>/dev/null; then GROUP="$BASE"; fi
  # (display-message exits 0 for a window that is not there: compare the id.)
  case "$WIN" in
    new) ;;
    @*) [ "$(tmux -S "$SOCK" display-message -p -t "=$GROUP:$WIN" '#{window_id}' 2>/dev/null)" = "$WIN" ] || WIN= ;;
    *) WIN= ;;
  esac
  tmux -S "$SOCK" new-session -d -t "$GROUP" -s "$NAME"
  # Neither may stop the attach: a session left unattached is never reaped.
  if [ "$WIN" = new ]; then tmux -S "$SOCK" new-window -t "=$NAME:" || true
  elif [ -n "$WIN" ]; then tmux -S "$SOCK" select-window -t "=$NAME:$WIN" || true; fi
  exec tmux -u -S "$SOCK" attach-session -t "=$NAME" \; \
    set-option -t "$NAME" destroy-unattached on
fi
# A reconnecting or reloading primary names the session it lands on
# (HTTP_TMUXTOGO_LAND_SESSION): attached directly when it exists, never a window.
LAND="${HTTP_TMUXTOGO_LAND_SESSION:-}"
if [ -n "$LAND" ] && [ "$LAND" != "$BASE" ] && tmux -S "$SOCK" has-session -t "=$LAND" 2>/dev/null; then
  exec tmux -u -S "$SOCK" attach-session -t "=$LAND"
fi
exec tmux -u -S "$SOCK" new-session -A -s "$BASE"
