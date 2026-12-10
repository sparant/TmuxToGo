package tmux

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Item 279 against a REAL tmux server, with the process table switched off (what
// tmuxtogo sees from its container): a pane runs a program tmux names "docker" (bash
// under that name, as `docker exec -it box claude` looks from the host), which then
// sets Claude Code's title with OSC 2. The ttg-panes subscription must carry the
// title's key so the layout changes with no other refresh (Safety is an hour), the
// app must be claude via pane_title, and no pane may ever enter a mode (item 242:
// nothing here runs a command whose output tmux could show in a pane).
func TestLiveAppFromPaneTitleWithoutProc(t *testing.T) {
	bash, err := exec.LookPath("bash")
	if err != nil {
		t.Skip("bash not installed")
	}
	sleep, err := exec.LookPath("sleep")
	if err != nil {
		t.Skip("sleep not installed")
	}
	r := startLiveRig(t, true, time.Hour)
	r.ctrl.appMu.Lock()
	r.ctrl.appProbe = &AppProbe{probe: fgProbe{procRoot: ""}, now: time.Now, recheck: time.Hour}
	r.ctrl.appMu.Unlock()

	dir := t.TempDir()
	for name, target := range map[string]string{"docker": bash, "htop": sleep} {
		if err := os.Symlink(target, filepath.Join(dir, name)); err != nil {
			t.Fatal(err)
		}
	}
	// ✳ is \342\234\263 in UTF-8. "; :" keeps bash from exec'ing the last command (the
	// foreground would become sleep).
	claude := filepath.Join(dir, "claude.sh")
	script := "#!/bin/sh\nexec " + filepath.Join(dir, "docker") +
		` -c 'printf "\033]2;starting\007"; sleep 1.5; printf "\033]2;\342\234\263 Claude Code\007"; sleep 1; printf "\033]2;\342\227\220 Fix the probe\007"; sleep 300; :'` + "\n"
	if err := os.WriteFile(claude, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}

	target := r.ctrl.GetLayout().ActivePaneID
	app := func(l *Layout) AppInfo {
		if l.ActivePaneApp == nil {
			return AppInfo{}
		}
		return *l.ActivePaneApp
	}

	// The docker CLI with a title that names nothing: docker, by name.
	t0 := time.Now()
	r.ext("send-keys", "-t", target, claude, "Enter")
	r.await(t, "docker by name", t0, func(l *Layout) bool { a := app(l); return a.Key == "docker" && a.Source == "name" })
	refreshes := r.w.SafetyRefreshes.Load()

	// The program sets Claude Code's title: claude via pane_title, through the subscription.
	t0 = time.Now()
	d := r.await(t, "claude via pane_title", t0, func(l *Layout) bool { a := app(l); return a.Key == "claude" && a.Source == "pane_title" })
	t.Logf("the title reached the app key in %v", d)
	if out, _ := r.ext("display-message", "-p", "-t", target, "#{pane_current_command}"); strings.TrimSpace(out) != "docker" {
		t.Fatalf("pane_current_command = %q, want docker (the test's premise)", out)
	}
	// The topic and a busy mark replace the title: still claude.
	time.Sleep(1500 * time.Millisecond)
	if out, _ := r.ext("display-message", "-p", "-t", target, "#{pane_title}"); !strings.Contains(out, "Fix the probe") {
		t.Fatalf("pane_title = %q", out)
	}
	if a := app(r.ctrl.GetLayout()); a.Key != "claude" {
		t.Errorf("after the topic title: %+v", a)
	}

	// The program ends; its title stays behind, but the shell is a shell.
	t0 = time.Now()
	r.ext("send-keys", "-t", target, "C-c")
	r.await(t, "shell after Ctrl-C", t0, func(l *Layout) bool { return app(l).Key == "shell" })

	// A program tmux names directly: htop, by name, whatever the stale title says.
	t0 = time.Now()
	r.ext("send-keys", "-t", target, filepath.Join(dir, "htop")+" 300", "Enter")
	r.await(t, "htop by name", t0, func(l *Layout) bool { a := app(l); return a.Key == "htop" && a.Source == "name" })
	r.ext("send-keys", "-t", target, "C-c")

	if n := r.w.SafetyRefreshes.Load(); n != refreshes {
		t.Logf("%d safety refreshes ran (Safety is an hour; expected none)", n-refreshes)
	}
	out, _ := r.ext("list-panes", "-a", "-F", "#{pane_in_mode}")
	if strings.Contains(out, "1") {
		t.Fatalf("a pane is in a mode after the watcher ran: %q", out)
	}
}
