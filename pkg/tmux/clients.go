package tmux

import (
	"fmt"
	"strconv"
	"strings"
)

// clientRow is one parsed line of `list-clients -F clientsFormat`.
type clientRow struct {
	pid     int
	tty     string
	session string
	// view is filled only by parseClientViewRows (view.go).
	view ClientView
}

const clientsSep = "|"
const clientsFields = 3

// clientsFormat: the session name is the only user-arbitrary field, so it goes
// LAST and each line is parsed with SplitN (a '|' in a session name cannot
// shift the machine fields before it).
var clientsFormat = strings.Join([]string{
	"#{client_pid}", "#{client_tty}", "#{client_session}",
}, clientsSep)

func parseClientRows(out string) []clientRow {
	var rows []clientRow
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		if line == "" {
			continue
		}
		f := strings.SplitN(line, clientsSep, clientsFields)
		if len(f) < clientsFields {
			continue
		}
		pid, _ := strconv.Atoi(f[0])
		rows = append(rows, clientRow{pid: pid, tty: f[1], session: f[2]})
	}
	return rows
}

// findClient picks OUR pane's client row. The pid is authoritative when known:
// attach-web.sh execs into the tmux client so the pid we spawned IS
// #{client_pid}, and pids are unique among this server's own panes. A tty
// string alone is ambiguous across pid namespaces — a host-side console can
// share "/dev/pts/N" with one of our container ptys — so tty is only the
// fallback when the pid is unknown.
func findClient(rows []clientRow, pid int, tty string) (clientRow, bool) {
	if pid > 0 {
		for _, r := range rows {
			if r.pid == pid && (tty == "" || r.tty == tty) {
				return r, true
			}
		}
		for _, r := range rows { // pid alone (tty may read differently across namespaces)
			if r.pid == pid {
				return r, true
			}
		}
		return clientRow{}, false // our client isn't attached (yet) — don't guess by tty
	}
	for _, r := range rows {
		if r.tty == tty && tty != "" {
			return r, true
		}
	}
	return clientRow{}, false
}

// countTTY returns how many clients share the given tty string — >1 means a
// `-c tty` command is ambiguous and could act on the wrong client.
func countTTY(rows []clientRow, tty string) int {
	if tty == "" {
		return 0
	}
	n := 0
	for _, r := range rows {
		if r.tty == tty {
			n++
		}
	}
	return n
}

// ClientSize is the size tmux holds for OUR client (the pane's pty): the size
// the pty last told it. Comparing it with the size the server last gave the pty
// says whether tmux has taken a resize in yet — tmux hears of one only when
// its client process gets SIGWINCH and passes it on, some time after the pty
// was resized. The scrollback reader waits on it (webtty/reader.go).
func (c *Controller) ClientSize() (width, height int, err error) {
	out, err := c.runTmux("list-clients", "-F", "#{client_pid}|#{client_width}|#{client_height}|#{client_tty}")
	if err != nil {
		return 0, 0, err
	}
	var rows []clientRow
	sizes := map[clientRow][2]int{}
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		f := strings.SplitN(line, clientsSep, 4)
		if len(f) < 4 {
			continue
		}
		pid, _ := strconv.Atoi(f[0])
		w, _ := strconv.Atoi(f[1])
		h, _ := strconv.Atoi(f[2])
		r := clientRow{pid: pid, tty: f[3]}
		rows = append(rows, r)
		sizes[r] = [2]int{w, h}
	}
	id := c.ident()
	r, ok := findClient(rows, id.clientPID, id.clientTTY)
	if !ok {
		return 0, 0, fmt.Errorf("our tmux client is not attached")
	}
	return sizes[r][0], sizes[r][1], nil
}
