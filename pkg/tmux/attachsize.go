package tmux

import (
	"fmt"
	"strings"
)

// The size a connection's tmux client attaches at.
//
// A pty starts at 0x0, which a tmux client reads as 80x24. With window-size
// latest the attaching client becomes its windows' latest client, so tmux
// resized every window of the session to 80x24 at once, and back to the page's
// size when the page sent it: two resizes per connect, each one reflowing every
// pane's whole history (history-limit 200000 on the host). tmux is single
// threaded, so the connection's own first-layout commands waited behind the
// reflow: ~800 ms between the socket opening and the first frame on the host
// (9-31 ms in a lab with short histories). It also told tmux, and the programs
// in the panes, a size nobody asked for, before the page's size hold (the
// app's view description, §3.6) let the page say one.
//
// So the pty starts at the size the window it will show already has: attaching
// changes nothing, and the page's own size, once it sends one, is the only
// resize.

// AttachTargets is where a connection's client will look first, in order: the
// session the primary lands on instead of the base (a reconnect's or reload's
// hop, attach-web.sh attaches it directly), a split's start window
// (attach-web.sh selects it before attaching; a reconnecting view's landing
// window too), the connection's own session (a split reconnecting to the
// grouped session it still holds), then the session the split is grouped
// with, or the shared base. So the pty starts at the size of the window the
// view lands on: nothing it passes through is resized.
func AttachTargets(session, base, startWindow, groupSession, landSession string) []string {
	var t []string
	if landSession != "" {
		t = append(t, exactSession(landSession)+":")
	}
	if strings.HasPrefix(startWindow, "@") {
		t = append(t, startWindow)
	}
	if session != "" {
		t = append(t, exactSession(session)+":")
	}
	if groupSession != "" && groupSession != session {
		t = append(t, exactSession(groupSession)+":")
	}
	if base != "" && base != session && base != groupSession {
		t = append(t, exactSession(base)+":")
	}
	return t
}

// AttachSize is the size of the first target's window that tmux knows (one
// display-message each; a target that is not there prints an empty format).
// ok is false when none answered with a usable size: the pty then keeps its
// default.
func AttachSize(socket string, targets []string) (cols, rows int, ok bool) {
	return attachSize(func(args ...string) (string, error) { return runTmuxOn(socket, args...) }, targets)
}

func attachSize(run tmuxRunner, targets []string) (cols, rows int, ok bool) {
	for _, t := range targets {
		out, err := run("display-message", "-p", "-t", t, "#{window_width} #{window_height}")
		if err != nil {
			continue
		}
		if _, err := fmt.Sscanf(strings.TrimSpace(out), "%d %d", &cols, &rows); err == nil && cols > 0 && rows > 0 && cols <= 10000 && rows <= 10000 {
			return cols, rows, true
		}
	}
	return 0, 0, false
}
