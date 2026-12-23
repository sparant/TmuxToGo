package tmux

import (
	"fmt"
	"log"
	"strings"
	"time"
)

// A connection's landing, timed and checked.
//
// tmux 3.4 with window-size latest rewraps a window's whole history whenever a
// client of another width starts showing it, and tmux is single threaded, so
// every later command waits behind the rewrap: on the host a 190k-line window
// took about a second. A connect that attaches on one window and then moves to
// another pays for two rewraps, one of them for a window nobody looks at. So a
// reconnecting or reloading view asks to be attached where it will land
// (InitMessage.Window / LandSession, attach-web.sh), and the commands that move
// a client between windows log what each one cost.

// windowFacts is what a landing log line says about a window: its name
// (session:index), its size and its active pane's history.
const windowFactsFormat = "#{session_name}:#{window_index} #{window_width}x#{window_height} #{history_size}"

type windowFacts struct {
	name, size, history string
}

func (c *Controller) windowFacts(target string) (windowFacts, bool) {
	out, err := c.runTmux("display-message", "-p", "-t", target, windowFactsFormat)
	if err != nil {
		return windowFacts{}, false
	}
	f := strings.Fields(strings.TrimSpace(out))
	if len(f) != 3 {
		return windowFacts{}, false
	}
	return windowFacts{name: f[0], size: f[1], history: f[2]}, true
}

// timedLanding runs one command that moves this pane's client onto the window
// `target` names (before is read before it, after once it ran), and logs one
// line: the window, its size before and after, its history, and how long the
// command took including the rewrap it caused. tmux applies a pane's resize in
// its main loop after the command has returned, so the read that follows waits
// for the rewrap; it is part of the time.
func (c *Controller) timedLanding(what, before, after string, run func() error) error {
	b, _ := c.windowFacts(before)
	start := time.Now()
	err := run()
	if err != nil {
		return err
	}
	a, ok := c.windowFacts(after)
	took := time.Since(start)
	if !ok {
		return nil
	}
	log.Print(landingLine(what, b, a, took))
	return nil
}

// landingLine is the log line: `landing: select-window services:8 took 812 ms
// (80x24 -> 41x38, history 198549)`.
func landingLine(what string, before, after windowFacts, took time.Duration) string {
	from := before.size
	if from == "" || before.name != after.name {
		// The window shown before the command is another one (a switch): its
		// size says nothing about this window's.
		from = "?"
	}
	return fmt.Sprintf("landing: %s %s took %d ms (%s -> %s, history %s)",
		what, after.name, took.Milliseconds(), from, after.size, after.history)
}

// AwaitClient makes the first layout wait until this pane's own tmux client is
// attached (bounded by the session wait). A connection asked to attach somewhere
// other than its session's current window (a landing) needs the first layout to
// say where the client really is: before it attached, session() falls back to
// the base session, which a direct attach to another session never visited, and
// a window selected before the attach is only known to be the client's once it
// attached. Only a pane with a known identity (SetClient) waits.
func (c *Controller) AwaitClient() {
	c.setIdent(func(id *identState) { id.awaitClient = true })
}

// waitForClient polls until the pane's client shows in list-clients, the same
// way StartWith waits for its session.
func (c *Controller) waitForClient() {
	id := c.ident()
	if !id.awaitClient || (id.clientPID <= 0 && id.clientTTY == "") {
		return
	}
	started := time.Now()
	for {
		if rows, err := c.listClients(); err == nil {
			if _, ok := findClient(rows, id.clientPID, id.clientTTY); ok {
				return
			}
		}
		waited := time.Since(started)
		if waited >= sessionWaitMax {
			log.Printf("landing: client pid=%d tty=%s never attached; the first layout reads the fallback session", id.clientPID, id.clientTTY)
			return
		}
		step := sessionPollSlow
		if waited < sessionPollFastFor {
			step = sessionPollFast
		}
		time.Sleep(min(step, sessionWaitMax-waited))
	}
}

// LandNote says, for the connect phase line, whether the attach landed where the
// connection asked: "" when it asked for nothing, else "land direct" or
// "land missed (asked <session>:<window>, at <session>:<window>)". session is
// the session asked for ("" = any), window the window ("" = any).
func LandNote(session, window string, l *Layout) string {
	if session == "" && window == "" {
		return ""
	}
	asked := session + ":" + window
	if l == nil {
		return "land missed (asked " + asked + ", no layout)"
	}
	at := l.SessionBase
	if at == "" {
		at = l.SessionName
	}
	if (session == "" || session == at) && (window == "" || window == l.ActiveWinID) {
		return "land direct"
	}
	return "land missed (asked " + asked + ", at " + at + ":" + l.ActiveWinID + ")"
}

// SessionExists reports whether a session of exactly that name is on the server.
func SessionExists(socket, name string) bool {
	if name == "" {
		return false
	}
	_, err := runTmuxOn(socket, "has-session", "-t", exactSession(name))
	return err == nil
}

// WindowIn reports whether window (an @id) is placed in session (exact name).
// display-message exits 0 for a window that is not there, so the id is compared.
func WindowIn(socket, session, window string) bool {
	if session == "" || window == "" {
		return false
	}
	out, err := runTmuxOn(socket, "display-message", "-p", "-t", exactSession(session)+":"+window, "#{window_id}")
	return err == nil && strings.TrimSpace(out) == window
}
