package tmux

import (
	"os/exec"
	"path/filepath"
	"testing"
)

// PanePathMap against a real tmux: pane beats window beats session beats global
// (a #{@opt} format would let the session win — the reason for show-options).
func TestPanePathMapLevels(t *testing.T) {
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("tmux not installed")
	}
	sock := filepath.Join(t.TempDir(), "s")
	tm := func(args ...string) string {
		out, err := exec.Command("tmux", append([]string{"-S", sock}, args...)...).CombinedOutput()
		if err != nil {
			t.Fatalf("tmux %v: %v %s", args, err, out)
		}
		return string(out)
	}
	tm("-f", "/dev/null", "new-session", "-d", "-s", "t", "-x", "80", "-y", "20")
	defer exec.Command("tmux", "-S", sock, "kill-server").Run()
	win := tm("display-message", "-p", "-t", "t", "#{window_id}")
	win = win[:len(win)-1]
	s := NewCaptureStore(sock)
	check := func(want string) {
		t.Helper()
		got, err := s.PanePathMap(win)
		if err != nil || got != want {
			t.Fatalf("PanePathMap = %q, %v; want %q", got, err, want)
		}
	}
	check("")
	tm("set-option", "-g", "@ttg_path_map", "g=1")
	check("g=1")
	tm("set-option", "-t", "t", "@ttg_path_map", "s=1")
	check("s=1")
	tm("set-option", "-w", "-t", win, "@ttg_path_map", "w=1")
	check("w=1")
	tm("set-option", "-p", "-t", win, "@ttg_path_map", "p=1")
	check("p=1")
}
