package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"text/template"
	"time"

	"github.com/creack/pty"
	"github.com/gorilla/websocket"
)

// attachFactory is localcommand's job in miniature: a tmux client attached
// through a fresh pty, started at the size the server asks for (or, with
// ignoreSize, at the 0x0 every connection used to get).
type attachFactory struct {
	sock, session string
	ignoreSize    bool

	mu    sync.Mutex
	asked []TermSize
}

type ptySlave struct {
	cmd *exec.Cmd
	f   *os.File
}

func (s *ptySlave) Read(p []byte) (int, error)                   { return s.f.Read(p) }
func (s *ptySlave) Write(p []byte) (int, error)                  { return s.f.Write(p) }
func (s *ptySlave) WindowTitleVariables() map[string]interface{} { return nil }
func (s *ptySlave) ResizeTerminal(c, r int) error {
	return pty.Setsize(s.f, &pty.Winsize{Cols: uint16(c), Rows: uint16(r)})
}
func (s *ptySlave) Close() error {
	_ = s.cmd.Process.Kill()
	_ = s.cmd.Wait()
	return s.f.Close()
}

func (f *attachFactory) Name() string                { return "attach" }
func (f *attachFactory) Command() (string, []string) { return "tmux", nil }
func (f *attachFactory) New(_ map[string][]string, _ map[string][]string, size TermSize) (Slave, error) {
	f.mu.Lock()
	f.asked = append(f.asked, size)
	f.mu.Unlock()
	cmd := exec.Command("tmux", "-u", "-S", f.sock, "attach-session", "-t", "="+f.session)
	cmd.Env = append(os.Environ(), "TERM=xterm-256color")
	var ws *pty.Winsize
	if !f.ignoreSize && size.Cols > 0 {
		ws = &pty.Winsize{Cols: uint16(size.Cols), Rows: uint16(size.Rows)}
	}
	p, err := pty.StartWithSize(cmd, ws)
	if err != nil {
		return nil, err
	}
	return &ptySlave{cmd: cmd, f: p}, nil
}

// A connection's tmux client attaches at the size its window already has, so a
// connect resizes nothing before the page says its own size.
//
// It used to attach through a 0x0 pty, which tmux reads as 80x24. Under
// window-size latest that resized every window of the session to 80x24 (and
// back once the page sent its size), and each resize reflows every pane's whole
// history in the one-threaded tmux server: on the host, with history-limit
// 200000, the connection's own first-layout commands waited ~800 ms behind it.
//
// Against a real tmux, through the real handler: the window must keep its
// 120x40 once the connection's client is attached. The control run attaches the
// old way and must see the window change, so the check cannot pass blind. No
// sleeps: it waits for the client to show in list-clients.
func TestConnectAttachesAtTheWindowsOwnSize(t *testing.T) {
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("tmux not installed")
	}
	for _, ignoreSize := range []bool{false, true} {
		sock := filepath.Join(t.TempDir(), "ttg-attach.sock")
		tm := func(args ...string) string {
			t.Helper()
			out, err := exec.Command("tmux", append([]string{"-u", "-S", sock}, args...)...).Output()
			if err != nil {
				t.Fatalf("tmux %q: %v", args, err)
			}
			return strings.TrimSpace(string(out))
		}
		tm("-f", "/dev/null", "new-session", "-d", "-s", "live", "-x", "120", "-y", "40")
		tm("set-option", "-g", "window-size", "latest")
		tm("new-window", "-d", "-t", "live:")

		fac := &attachFactory{sock: sock, session: "live", ignoreSize: ignoreSize}
		s := &Server{
			factory:       fac,
			options:       &Options{Credential: "u:p", PermitWrite: true},
			upgrader:      newUpgrader(func(*http.Request) bool { return true }),
			titleTemplate: template.Must(template.New("title").Parse("t")),
			tmuxSession:   "live",
			tmuxSocket:    sock,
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
		if err := c.WriteMessage(websocket.TextMessage, []byte(`{"AuthToken":"u:p"}`)); err != nil {
			t.Fatal(err)
		}
		// The first frame (the title) comes once the controller has started.
		c.SetReadDeadline(time.Now().Add(10 * time.Second))
		if _, _, err := c.ReadMessage(); err != nil {
			t.Fatalf("ignoreSize=%v: no first frame: %v", ignoreSize, err)
		}

		// Wait for the pty's client (not the watcher's control client) to be attached.
		deadline := time.Now().Add(10 * time.Second)
		for !strings.Contains("\n"+tm("list-clients", "-F", "#{client_control_mode}:#{session_name}")+"\n", "\n0:live\n") {
			if time.Now().After(deadline) {
				t.Fatalf("ignoreSize=%v: the connection's client never attached", ignoreSize)
			}
			time.Sleep(5 * time.Millisecond)
		}
		got := tm("list-windows", "-t", "=live", "-F", "#{window_width}x#{window_height}")

		fac.mu.Lock()
		asked := append([]TermSize(nil), fac.asked...)
		fac.mu.Unlock()
		if len(asked) != 1 || asked[0] != (TermSize{Cols: 120, Rows: 40}) {
			t.Errorf("ignoreSize=%v: the pty was asked for %v, want the window's 120x40", ignoreSize, asked)
		}
		if !ignoreSize && got != "120x40\n120x40" {
			t.Errorf("attaching resized the windows to %q; they must keep 120x40", got)
		}
		if ignoreSize && got == "120x40\n120x40" {
			t.Errorf("control: a 0x0 pty left the windows at %q; the check is blind", got)
		}

		c.Close()
		cancel()
		select {
		case <-done:
		case <-time.After(10 * time.Second):
			t.Errorf("ignoreSize=%v: the connection never ended", ignoreSize)
		}
		srv.Close()
		_, _ = exec.Command("tmux", "-S", sock, "kill-server").Output()
	}
}
