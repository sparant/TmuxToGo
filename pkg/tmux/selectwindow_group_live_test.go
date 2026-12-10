package tmux

import (
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/creack/pty"
)

// Item 317, against a REAL tmux on a private socket: two phone instances on one
// session (the second a grouped web-* session with destroy-unattached), the
// second closes, and the first must still be able to select a window that exists.

// liveClient attaches a real tmux client (on a pty) to a session and returns its
// pty tty, its pid and a close func.
func liveClient(t *testing.T, socket, session string) (string, int, func()) {
	t.Helper()
	cmd := exec.Command("tmux", "-u", "-S", socket, "attach-session", "-t", "="+session)
	cmd.Env = append(os.Environ(), "TERM=xterm-256color")
	f, err := pty.StartWithSize(cmd, &pty.Winsize{Rows: 30, Cols: 100})
	if err != nil {
		t.Skipf("no pty: %v", err)
	}
	closed := false
	closeFn := func() {
		if closed {
			return
		}
		closed = true
		f.Close()
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
	}
	t.Cleanup(closeFn)
	// The pty's slave side, as tmux names it, is what switch-client -c needs.
	pid := cmd.Process.Pid
	tty := ""
	for i := 0; i < 200 && tty == ""; i++ {
		if out, err := runTmuxOn(socket, "list-clients", "-F", "#{client_pid} #{client_tty}"); err == nil {
			for _, l := range strings.Split(out, "\n") {
				if f := strings.Fields(l); len(f) == 2 && f[0] == strconv.Itoa(pid) {
					tty = f[1]
				}
			}
		}
		if tty == "" {
			time.Sleep(20 * time.Millisecond)
		}
	}
	if tty == "" {
		t.Fatalf("client %d never attached", pid)
	}
	return tty, pid, closeFn
}

// waitClient waits until tmux lists the client with this pid.
func waitClient(t *testing.T, run tmuxRunner, pid int) {
	t.Helper()
	for i := 0; i < 200; i++ {
		if out, err := run("list-clients", "-F", "#{client_pid}"); err == nil && strings.Contains(out, strconv.Itoa(pid)) {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("client %d never attached", pid)
}

func TestLiveSelectWindowSurvivesASecondInstanceClosing(t *testing.T) {
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("tmux not installed")
	}
	socket := filepath.Join(t.TempDir(), "ttg-317.sock")
	run := func(args ...string) (string, error) { return runTmuxOn(socket, args...) }
	if _, err := run("new-session", "-d", "-s", "main", "-x", "100", "-y", "30"); err != nil {
		t.Skipf("could not start a tmux server: %v", err)
	}
	t.Cleanup(func() { _, _ = run("kill-server") })
	for _, n := range []string{"one", "two", "three"} {
		if _, err := run("new-window", "-d", "-t", "=main:", "-n", n); err != nil {
			t.Fatal(err)
		}
	}
	wid, err := run("display-message", "-t", "=main:three", "-p", "#{window_id}")
	if err != nil {
		t.Fatal(err)
	}
	wid = strings.TrimSpace(wid)

	// Primary: its client sits directly on main.
	ttyP, pidP, _ := liveClient(t, socket, "main")
	waitClient(t, run, pidP)
	primary := newControllerWithRunner("main", false, "", run)
	primary.SetClient(ttyP, pidP)
	if err := primary.Start(); err != nil {
		t.Fatalf("primary Start: %v", err)
	}

	// Second instance: a grouped session on main, as attach-web.sh makes it.
	sid, err := run("new-session", "-d", "-t", "=main", "-s", "web-second", "-P", "-F", "#{session_id}")
	if err != nil {
		t.Fatal(err)
	}
	sid = strings.TrimSpace(sid)
	ttyS, pidS, closeS := liveClient(t, socket, "web-second")
	waitClient(t, run, pidS)
	if _, err := run("set-option", "-t", sid, "destroy-unattached", "on"); err != nil {
		t.Fatal(err)
	}
	second := newControllerWithRunner("web-second", false, "main", run)
	second.SetClient(ttyS, pidS)
	if err := second.Start(); err != nil {
		t.Fatalf("second Start: %v", err)
	}
	if err := second.SelectWindow(wid); err != nil {
		t.Fatalf("second SelectWindow: %v", err)
	}
	_ = primary.RefreshLayout()

	// The second instance closes; tmux reaps its session.
	closeS()
	for i := 0; i < 100; i++ {
		if out, _ := run("list-sessions", "-F", "#{session_name}"); !strings.Contains(out, "web-second") {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}

	// The primary navigates to a window that exists in its session.
	if err := primary.SelectWindow(wid); err != nil {
		t.Fatalf("primary SelectWindow(%s) after the second instance closed: %v", wid, err)
	}
	got, _ := run("display-message", "-t", "=main:", "-p", "#{window_id}")
	if strings.TrimSpace(got) != wid {
		t.Errorf("main's current window = %q, want %s", strings.TrimSpace(got), wid)
	}
}
