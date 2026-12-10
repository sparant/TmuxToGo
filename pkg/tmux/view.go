package tmux

import (
	"fmt"
	"strconv"
	"strings"
)

// The view: what part of its window THIS pane's tmux client shows.
//
// Under `window-size latest` (tmux's default) a window takes the size of the
// client that attached, typed or reported a resize last. A phone watching a
// session that a bigger computer is typing in is therefore smaller than the
// window, and tmux draws only a crop of it — by default the part around the
// cursor. `refresh-client -L/-R/-U/-D <n>` pans one client's crop, `-c` returns
// it to following the cursor, and `#{window_offset_x}`/`#{window_offset_y}` say
// where the crop is (empty when the window fits the client). All three are
// per-CLIENT, so every command here names this pane's own client and nothing
// any other client sees moves. Measured on tmux 3.2a (see the
// plan-tmuxtogo-terminal-pan.md facts, retired; in git at eb9dc9c1); the formats and flags exist since 3.0.

// ClientView is one client's view of its current window, in cells. ClientH is
// the client's whole height, status line(s) included; Status is how many of
// those rows the status line takes, so the window's part of the client is
// ClientH-Status rows. OffX/OffY are 0 when the window fits.
type ClientView struct {
	ClientW  int    `json:"cw"`
	ClientH  int    `json:"ch"`
	Status   int    `json:"sl"`
	WindowW  int    `json:"ww"`
	WindowH  int    `json:"wh"`
	OffX     int    `json:"ox"`
	OffY     int    `json:"oy"`
	WindowID string `json:"win"`
	// Panned: the crop is held where a pan put it rather than following the
	// cursor. tmux has no format for it, so the connection that sent the pan
	// fills it in (webtty/view.go); ClientView itself never sets it.
	Panned bool `json:"pan,omitempty"`
}

// Larger reports whether the window is bigger than the part of the client it
// is drawn in, in either direction — the case a crop (and panning) exists for.
func (v ClientView) Larger() bool {
	return v.WindowW > v.ClientW || v.WindowH > v.ClientH-v.Status
}

// clientViewFormat is clientsFormat's pid and tty, the view's fields, and the
// session — still LAST, for the same reason as there: it is the only
// user-arbitrary field, so a '|' in a session name cannot shift the others.
var clientViewFormat = strings.Join([]string{
	"#{client_pid}", "#{client_tty}",
	"#{client_width}", "#{client_height}", "#{window_width}", "#{window_height}",
	"#{window_offset_x}", "#{window_offset_y}", "#{status}", "#{window_id}",
	"#{client_session}",
}, clientsSep)

const clientViewFields = 11

// statusLines turns the `status` option's value into rows: off is none, on is
// one, and 2..5 are that many.
func statusLines(s string) int {
	switch s = strings.TrimSpace(s); s {
	case "", "off", "0":
		return 0
	case "on":
		return 1
	}
	if n, err := strconv.Atoi(s); err == nil && n > 0 && n <= 5 {
		return n
	}
	return 1
}

// parseClientViewRows parses `list-clients -F clientViewFormat`. Each row is a
// clientRow (so findClient and countTTY work on it) carrying its view.
func parseClientViewRows(out string) []clientRow {
	var rows []clientRow
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		if line == "" {
			continue
		}
		f := strings.SplitN(line, clientsSep, clientViewFields)
		if len(f) < clientViewFields {
			continue
		}
		n := func(s string) int { v, _ := strconv.Atoi(strings.TrimSpace(s)); return v }
		rows = append(rows, clientRow{
			pid: n(f[0]), tty: f[1], session: f[10],
			view: ClientView{
				ClientW: n(f[2]), ClientH: n(f[3]), WindowW: n(f[4]), WindowH: n(f[5]),
				OffX: n(f[6]), OffY: n(f[7]), Status: statusLines(f[8]), WindowID: f[9],
			},
		})
	}
	return rows
}

// listClientViews is listClients with every client's view.
func (c *Controller) listClientViews() ([]clientRow, error) {
	out, err := c.runTmux("list-clients", "-F", clientViewFormat)
	if err != nil {
		return nil, err
	}
	return parseClientViewRows(out), nil
}

// noteView keeps our client's view from a list just read (rows may be nil).
func (c *Controller) noteView(rows []clientRow) {
	id := c.ident()
	r, ok := findClient(rows, id.clientPID, id.clientTTY)
	c.viewMu.Lock()
	c.view, c.viewOK = r.view, ok
	c.viewMu.Unlock()
}

// ClientView is this pane's client's view as of the last layout refresh (or
// pan). ok is false while the client is not found.
func (c *Controller) ClientView() (ClientView, bool) {
	c.viewMu.Lock()
	defer c.viewMu.Unlock()
	return c.view, c.viewOK
}

// RefreshView re-reads the view on its own (one `list-clients`).
func (c *Controller) RefreshView() error {
	rows, err := c.listClientViews()
	if err != nil {
		return err
	}
	c.noteView(rows)
	return nil
}

// MaxPanStep bounds one pan request, per axis. tmux clamps a pan to the window
// anyway; this only keeps a hostile number out of the argv.
const MaxPanStep = 1000

// ourClientTarget is the `-t` for a command that must act on THIS pane's client
// and no other. tmux resolves a client target by tty STRING, so — exactly as for
// switch-client — an unknown tty, or one another client shares (a host console
// in another pid namespace), is refused instead of guessed at.
func (c *Controller) ourClientTarget() (string, error) {
	tty := c.ident().clientTTY
	if tty == "" {
		return "", fmt.Errorf("%w: this view's tmux client is not known yet", ErrRefused)
	}
	rows, err := c.listClients()
	if err != nil {
		return "", err
	}
	if n := countTTY(rows, tty); n != 1 {
		return "", fmt.Errorf("%w: client tty %s matches %d clients, not panning", ErrRefused, tty, n)
	}
	return tty, nil
}

// panArgs builds the argv for one pan of (dx, dy) cells on client tty: right
// and down are positive. One refresh-client per axis, chained with ";" in one
// tmux invocation, since refresh-client takes one direction at a time. Steps
// are clamped to MaxPanStep; a zero axis is left out. nil when both are zero.
func panArgs(tty string, dx, dy int) []string {
	clamp := func(v int) int {
		if v > MaxPanStep {
			return MaxPanStep
		}
		if v < -MaxPanStep {
			return -MaxPanStep
		}
		return v
	}
	dx, dy = clamp(dx), clamp(dy)
	var args []string
	add := func(neg, pos string, v int) {
		if v == 0 {
			return
		}
		flag := pos
		if v < 0 {
			flag, v = neg, -v
		}
		if len(args) > 0 {
			args = append(args, ";")
		}
		args = append(args, "refresh-client", "-t", tty, flag, strconv.Itoa(v))
	}
	add("-L", "-R", dx)
	add("-U", "-D", dy)
	return args
}

// PanClient moves this pane's client's crop of its window by (dx, dy) cells
// (positive = right / down) and re-reads the view.
func (c *Controller) PanClient(dx, dy int) error {
	tty, err := c.ourClientTarget()
	if err != nil {
		return err
	}
	args := panArgs(tty, dx, dy)
	if args == nil {
		return c.RefreshView()
	}
	if _, err := c.runTmux(args...); err != nil {
		return err
	}
	return c.RefreshView()
}

// FollowCursor ends a pan: this pane's client follows the cursor again.
func (c *Controller) FollowCursor() error {
	tty, err := c.ourClientTarget()
	if err != nil {
		return err
	}
	if _, err := c.runTmux("refresh-client", "-t", tty, "-c"); err != nil {
		return err
	}
	return c.RefreshView()
}
