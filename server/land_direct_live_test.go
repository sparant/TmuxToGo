package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"text/template"
	"time"

	"github.com/creack/pty"
	"github.com/gorilla/websocket"

	"tmuxtogo/pkg/launch"
)

// scriptFactory attaches each connection the way a launcher install does: the
// shipped attach script (pkg/launch AttachScript) in a fresh pty, with the
// connection's headers as HTTP_* environment (localcommand's channel), at the
// size the server asks for. Its slave knows its pid and tty, as localcommand's
// does, so the controller follows the client exactly.
type scriptFactory struct {
	sock, base, script string

	mu    sync.Mutex
	asked []TermSize
}

type scriptSlave struct {
	cmd    *exec.Cmd
	master *os.File
	tty    string
}

func (s *scriptSlave) Read(p []byte) (int, error)                   { return s.master.Read(p) }
func (s *scriptSlave) Write(p []byte) (int, error)                  { return s.master.Write(p) }
func (s *scriptSlave) WindowTitleVariables() map[string]interface{} { return nil }
func (s *scriptSlave) TtyName() string                              { return s.tty }
func (s *scriptSlave) Pid() int                                     { return s.cmd.Process.Pid }
func (s *scriptSlave) ResizeTerminal(c, r int) error {
	return pty.Setsize(s.master, &pty.Winsize{Cols: uint16(c), Rows: uint16(r)})
}
func (s *scriptSlave) Close() error {
	_ = s.cmd.Process.Kill()
	_ = s.cmd.Wait()
	return s.master.Close()
}

func (f *scriptFactory) Name() string                { return "script" }
func (f *scriptFactory) Command() (string, []string) { return "bash", []string{f.script} }
func (f *scriptFactory) New(_ map[string][]string, headers map[string][]string, size TermSize) (Slave, error) {
	f.mu.Lock()
	f.asked = append(f.asked, size)
	f.mu.Unlock()
	cmd := exec.Command("bash", f.script)
	cmd.Env = append(os.Environ(), "TERM=xterm-256color", "TMUXTOGO_SOCKET="+f.sock, "TMUXTOGO_SESSION="+f.base)
	for k, v := range headers {
		cmd.Env = append(cmd.Env, "HTTP_"+strings.ReplaceAll(strings.ToUpper(k), "-", "_")+"="+strings.Join(v, ","))
	}
	master, tty, err := pty.Open()
	if err != nil {
		return nil, err
	}
	if size.Cols > 0 {
		_ = pty.Setsize(master, &pty.Winsize{Cols: uint16(size.Cols), Rows: uint16(size.Rows)})
	}
	cmd.Stdin, cmd.Stdout, cmd.Stderr = tty, tty, tty
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true, Setctty: true}
	if err := cmd.Start(); err != nil {
		master.Close()
		tty.Close()
		return nil, err
	}
	name := tty.Name()
	tty.Close()
	return &scriptSlave{cmd: cmd, master: master, tty: name}, nil
}

// landLab is a tmux server shaped like the host's: window-size latest, a long
// history limit, and windows at different widths.
//
//	main  (the shared base) shows A: 80x24, a few lines of history, with an ssh
//	      console attached to it (a client of its own, 80x24).
//	wide  shows B: 150x40, `lines` lines of history, no client.
//
// Every window resize is recorded in @resized ("@id=WxH,"), by tmux's own
// window-resized hook.
//
// B is not linked into main. tmux 3.4 sizes a window whose latest client has
// gone (the reconnecting view's old client) by the smallest client of any
// session that holds it, until the new client counts as its latest: B linked
// into the console's session would go to the console's 80x24 and back as the
// view attaches, by either route (aggressive-resize avoids it). That is tmux's,
// not the landing's, so the lab keeps it out of the count.
type landLab struct {
	t       *testing.T
	sock    string
	a, b    string
	console *exec.Cmd
	// consolePty is the console's pty master.
	consolePty *os.File
	// initial is each window's size before anything connected.
	initial map[string]string
}

func newLandLab(t *testing.T, lines int) *landLab { return newLandLabOf(t, lines, 0, 0) }

// newLandLabOf is the lab with A holding aLines of history too, every history
// line `width` characters long (0: seq's short lines): long lines are what
// makes a rewrap expensive, as on the host.
func newLandLabOf(t *testing.T, lines, aLines, width int) *landLab {
	t.Helper()
	// A short path: a unix socket's name is capped near 100 bytes, which a
	// subtest's TempDir passes.
	dir, derr := os.MkdirTemp("", "ttgl")
	if derr != nil {
		t.Fatal(derr)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	l := &landLab{t: t, sock: filepath.Join(dir, "s")}
	fill := func(n int) string {
		if width > 0 {
			return fmt.Sprintf("yes %s | head -n %d; exec cat", strings.Repeat("x", width), n)
		}
		return fmt.Sprintf("seq 1 %d; exec cat", n)
	}
	// The options go in before the first pane (a pane's history limit is the one
	// in force when it is made). The status line is off, as tmuxtogo sets it
	// (ApplyStatusDefault): turned off by the connection instead, it would resize
	// every shown window by a row.
	mainArgs := []string{"-f", "/dev/null", "start-server", ";",
		"set-option", "-g", "history-limit", strconv.Itoa(max(lines, aLines)*(1+width/80) + 1000), ";",
		"set-option", "-g", "window-size", "latest", ";",
		"set-option", "-g", "status", "off", ";",
		"new-session", "-d", "-s", "main", "-x", "80", "-y", "24"}
	if aLines > 0 {
		mainArgs = append(mainArgs, fill(aLines))
	}
	l.tm(mainArgs...)
	l.a = l.tm("display-message", "-p", "-t", "=main:", "#{window_id}")
	l.tm("new-session", "-d", "-s", "wide", "-x", "150", "-y", "40", fill(lines))
	l.b = l.tm("display-message", "-p", "-t", "=wide:", "#{window_id}")
	// The history is there before anything connects (a state, not a time).
	l.waitFor("B's history", func() bool {
		n, _ := strconv.Atoi(l.tm("display-message", "-p", "-t", l.b, "#{history_size}"))
		m, _ := strconv.Atoi(l.tm("display-message", "-p", "-t", l.a, "#{history_size}"))
		return n >= lines-100 && m >= aLines-100
	})
	// The ssh console, on the shared base's window A.
	l.console = exec.Command("tmux", "-u", "-S", l.sock, "attach-session", "-t", "=main")
	l.console.Env = append(os.Environ(), "TERM=xterm-256color")
	// The pty's master is held for the lab's life: closed (or collected), the
	// console's client would detach.
	master, err := pty.StartWithSize(l.console, &pty.Winsize{Cols: 80, Rows: 24})
	if err != nil {
		t.Fatal(err)
	}
	l.consolePty = master
	l.waitFor("the console", func() bool { return l.clients() == 1 })
	l.initial = map[string]string{l.a: l.size(l.a), l.b: l.size(l.b)}
	l.tm("set-hook", "-g", "window-resized", `set -gaF @resized "#{window_id}=#{window_width}x#{window_height},"`)
	t.Cleanup(func() {
		_ = l.console.Process.Kill()
		_ = l.console.Wait()
		_ = l.consolePty.Close()
		_, _ = exec.Command("tmux", "-S", l.sock, "kill-server").Output()
	})
	return l
}

func (l *landLab) tm(args ...string) string {
	l.t.Helper()
	out, err := exec.Command("tmux", append([]string{"-u", "-S", l.sock}, args...)...).Output()
	if err != nil {
		l.t.Fatalf("tmux %q: %v", args, err)
	}
	return strings.TrimSpace(string(out))
}

func (l *landLab) waitFor(what string, ok func() bool) {
	l.t.Helper()
	deadline := time.Now().Add(5 * time.Minute)
	for !ok() {
		if time.Now().After(deadline) {
			l.t.Fatalf("%s never came", what)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// clients counts the clients that are not control clients (the console, the
// connection's).
func (l *landLab) clients() int {
	n := 0
	for _, line := range strings.Split(l.tm("list-clients", "-F", "#{client_control_mode}"), "\n") {
		if line == "0" {
			n++
		}
	}
	return n
}

func (l *landLab) size(w string) string {
	return l.tm("display-message", "-p", "-t", w, "#{window_width}x#{window_height}")
}

// resized lists the sizes window w was resized to. A hook run that leaves the
// cell size as it was (tmux also announces a pixel-size change) rewraps
// nothing and is not counted.
func (l *landLab) resized(w string) []string {
	out, _ := exec.Command("tmux", "-S", l.sock, "show-options", "-gv", "@resized").Output()
	prev := l.initial[w]
	var got []string
	for _, e := range strings.Split(strings.TrimSpace(string(out)), ",") {
		if id, size, ok := strings.Cut(e, "="); ok && id == w && size != prev {
			got = append(got, size)
			prev = size
		}
	}
	return got
}

// labConn is one connection to a real Server on the lab, read like the page
// reads it.
type labConn struct {
	t      *testing.T
	c      *websocket.Conn
	fac    *scriptFactory
	opened time.Time
	stop   func()
}

func (l *landLab) connect(init string) *labConn {
	t := l.t
	t.Helper()
	script := filepath.Join(t.TempDir(), "attach.sh")
	if err := os.WriteFile(script, []byte(launch.AttachScript()), 0o755); err != nil {
		t.Fatal(err)
	}
	fac := &scriptFactory{sock: l.sock, base: "main", script: script}
	s := &Server{
		factory:       fac,
		options:       &Options{Credential: "u:p", PermitWrite: true},
		upgrader:      newUpgrader(func(*http.Request) bool { return true }),
		titleTemplate: template.Must(template.New("title").Parse("t")),
		tmuxSession:   "main",
		tmuxSocket:    l.sock,
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := s.upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		_ = s.processWSConn(ctx, conn, nil)
		close(done)
	}))
	c, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(srv.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	lc := &labConn{t: t, c: c, fac: fac, opened: time.Now()}
	lc.stop = func() {
		c.Close()
		cancel()
		select {
		case <-done:
		case <-time.After(10 * time.Second):
			t.Errorf("the connection never ended")
		}
		srv.Close()
	}
	if err := c.WriteMessage(websocket.TextMessage, []byte(init)); err != nil {
		t.Fatal(err)
	}
	return lc
}

type labLayout struct {
	SessionBase  string `json:"sessionBase"`
	ActiveWindow string `json:"activeWindowId"`
}

// layout reads to the next layout.
func (lc *labConn) layout() labLayout {
	lc.t.Helper()
	lc.c.SetReadDeadline(time.Now().Add(30 * time.Second))
	for {
		_, msg, err := lc.c.ReadMessage()
		if err != nil {
			lc.t.Fatalf("no layout: %v", err)
		}
		if len(msg) > 0 && msg[0] == '7' {
			var l labLayout
			if err := json.Unmarshal(msg[1:], &l); err != nil {
				lc.t.Fatal(err)
			}
			return l
		}
	}
}

func (lc *labConn) send(typ byte, payload string) {
	lc.t.Helper()
	if err := lc.c.WriteMessage(websocket.TextMessage, append([]byte{typ}, payload...)); err != nil {
		lc.t.Fatal(err)
	}
}

func (lc *labConn) resize(cols, rows int) {
	lc.send('3', fmt.Sprintf(`{"columns":%d,"rows":%d}`, cols, rows))
}

// A reconnecting view is attached straight on the window it lands on.
//
// tmux 3.4 with window-size latest rewraps a window's whole history whenever a
// client of another width starts showing it, and every later command waits:
// on the host a 190k-line window took a second. A reconnect used to attach on
// the session's current window (A), resize it to the page's size 100 ms after
// the socket opened (a window hidden behind the cover, about to be left), then
// select or hop to the window it was on (B), resizing that again. Now the page
// names its landing in the init message (Window / LandSession), the attach
// script puts the client there before it attaches, at B's own size, and the
// page sends its size once the first layout shows it is not moving.
//
// Against a real tmux 3.4, through the real handler and the shipped attach
// script: the first layout already shows B (so the page sends no landing
// command), A is never resized and keeps its 80x24, B is resized exactly once,
// to the page's size, and the ssh console on the shared base keeps window A.
// The controls ask for nothing, for a window that has gone and for a session
// that has gone: the first layout shows A, the ordinary landing's case, so the
// check is not blind.
func TestReconnectAttachesStraightOnItsLanding(t *testing.T) {
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("tmux not installed")
	}
	for _, tc := range []struct {
		name, init  string
		direct      bool
		wantSession string
	}{
		{"split view lands on its window", `{"AuthToken":"u:p","Session":"web-v-lab","Window":"%B","WindowSession":"wide"}`, true, "wide"},
		{"primary hops straight to its session", `{"AuthToken":"u:p","LandSession":"wide"}`, true, "wide"},
		{"primary reload: its saved window still in the session", `{"AuthToken":"u:p","LandSession":"wide","LandWindow":"%B"}`, true, "wide"},
		{"primary reload: its saved window gone from the session", `{"AuthToken":"u:p","LandSession":"wide","LandWindow":"@9999"}`, false, "main"},
		{"control: a split asking for nothing", `{"AuthToken":"u:p","Session":"web-v-lab"}`, false, "main"},
		{"control: the primary asking for nothing", `{"AuthToken":"u:p"}`, false, "main"},
		{"a window that has gone", `{"AuthToken":"u:p","Session":"web-v-lab","Window":"@9999","WindowSession":"main"}`, false, "main"},
		{"a session that has gone", `{"AuthToken":"u:p","LandSession":"gone"}`, false, "main"},
		{"the primary never selects a window", `{"AuthToken":"u:p","Window":"%B","WindowSession":"wide"}`, false, "main"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			l := newLandLab(t, 5000)
			lc := l.connect(strings.ReplaceAll(tc.init, "%B", l.b))
			defer lc.stop()
			first := lc.layout()
			want := l.a
			if tc.direct {
				want = l.b
			}
			if first.ActiveWindow != want || first.SessionBase != tc.wantSession {
				t.Fatalf("the first layout shows %s in %q, want %s in %q (A=%s B=%s)",
					first.ActiveWindow, first.SessionBase, want, tc.wantSession, l.a, l.b)
			}
			lc.fac.mu.Lock()
			asked := append([]TermSize(nil), lc.fac.asked...)
			lc.fac.mu.Unlock()
			wantSize := TermSize{Cols: 80, Rows: 24}
			if tc.direct {
				wantSize = TermSize{Cols: 150, Rows: 40}
			}
			if len(asked) != 1 || asked[0] != wantSize {
				t.Errorf("the pty was asked for %v, want the landing window's own %v", asked, wantSize)
			}
			if !tc.direct {
				return
			}
			// Not moving: the page sends its size now.
			lc.resize(100, 30)
			l.waitFor("B at the page's size", func() bool { return len(l.resized(l.b)) > 0 })
			if got := l.resized(l.b); len(got) != 1 || got[0] != "100x30" {
				t.Errorf("B was resized %v, want once, to 100x30", got)
			}
			if got := l.resized(l.a); len(got) != 0 || l.size(l.a) != "80x24" {
				t.Errorf("A was resized %v (now %s); a window the view never shows must keep 80x24", got, l.size(l.a))
			}
			// The console rule: the shared base's window is the console's, untouched.
			if cur := l.tm("display-message", "-p", "-t", "=main:", "#{window_id}"); cur != l.a {
				t.Errorf("the shared base session now shows %s; the console's window A=%s must stay", cur, l.a)
			}
		})
	}
}

// The lab timing (TTG_LAND_LAB=<history lines>, e.g. 190000, in both windows;
// TTG_LAND_LAB_WIDTH=<characters per line>, e.g. 200): a reconnect the
// old way (attach on A, the size 100 ms after open, then the landing command)
// against the direct attach, each from a fresh lab. Logs the time from the
// socket opening to the layout that shows B and to B being at the page's size,
// and the windows resized.
func TestLandingLab(t *testing.T) {
	n, _ := strconv.Atoi(os.Getenv("TTG_LAND_LAB"))
	width, _ := strconv.Atoi(os.Getenv("TTG_LAND_LAB_WIDTH"))
	if n <= 0 {
		t.Skip("TTG_LAND_LAB=<history lines> runs the lab")
	}
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("tmux not installed")
	}
	for _, route := range []struct {
		name, init string
		old        bool
		land       func(lc *labConn, b string)
	}{
		{"split, old", `{"AuthToken":"u:p","Session":"web-v-lab"}`, true, func(lc *labConn, b string) { lc.send('E', "wide"); lc.send('6', b) }},
		{"split, direct", `{"AuthToken":"u:p","Session":"web-v-lab","Window":"%B","WindowSession":"wide"}`, false, nil},
		{"primary, old", `{"AuthToken":"u:p"}`, true, func(lc *labConn, b string) { lc.send('E', "wide") }},
		{"primary, direct", `{"AuthToken":"u:p","LandSession":"wide"}`, false, nil},
	} {
		l := newLandLabOf(t, n, n, width)
		lc := l.connect(strings.ReplaceAll(route.init, "%B", l.b))
		first := lc.layout()
		firstAt := time.Since(lc.opened)
		if route.old {
			// The old page: its size 100 ms after the open, whatever the layout says.
			if d := 100*time.Millisecond - time.Since(lc.opened); d > 0 {
				time.Sleep(d)
			}
			lc.resize(100, 30)
			route.land(lc, l.b)
		}
		held := time.Now()
		cur := first
		for cur.ActiveWindow != l.b {
			cur = lc.layout()
		}
		landed := time.Since(held)
		if !route.old {
			landed = 0
		}
		lc.resize(100, 30)
		l.waitFor("B at the page's size", func() bool {
			r := l.resized(l.b)
			return len(r) > 0 && r[len(r)-1] == "100x30"
		})
		sized := time.Since(lc.opened)
		nA, nB := len(l.resized(l.a)), len(l.resized(l.b))
		t.Logf("%-16s first layout %4d ms (shows %s), held->landed %4d ms, B at page size %4d ms after open; resizes: A %d, B %d",
			route.name, firstAt.Milliseconds(), map[bool]string{true: "B", false: "A"}[first.ActiveWindow == l.b],
			landed.Milliseconds(), sized.Milliseconds(), nA, nB)
		lc.stop()
		_ = l.console.Process.Kill()
		_, _ = exec.Command("tmux", "-S", l.sock, "kill-server").Output()
	}
}
