package tmux

import (
	"context"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

// A connection sends the layout its controller read while starting, and starts
// its layout watcher only after that (server/handlers.go, webtty SetAfterInit).
// A change made in between must still reach the client: the watcher's refresh as
// its control client attaches (or its first poll) covers it. Against a real tmux,
// with the change made after the snapshot and before the watcher exists, the
// watcher's FIRST send must already carry it. No sleeps: the test waits on the
// send itself.
func TestWatcherStartedLateStillSendsWhatChangedSinceTheSnapshot(t *testing.T) {
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("tmux not installed")
	}
	for _, events := range []bool{true, false} {
		sock := filepath.Join(t.TempDir(), "ttg-late.sock")
		ext := func(args ...string) {
			t.Helper()
			if _, err := runTmuxOn(sock, args...); err != nil {
				t.Fatalf("tmux %q: %v", args, err)
			}
		}
		ext("new-session", "-d", "-s", "live", "-x", "120", "-y", "40")
		ctrl, err := NewController("live", sock, false, "")
		if err != nil {
			t.Fatal(err)
		}
		if err := ctrl.Start(); err != nil {
			t.Fatal(err)
		}
		if n := len(ctrl.GetLayout().Windows); n != 1 {
			t.Fatalf("snapshot has %d windows, want 1", n)
		}

		// Between the snapshot (sent as the first layout) and the watcher's start.
		ext("new-window", "-d", "-t", "live:", "-n", "made-in-between")
		ext("rename-window", "-t", "live:0", "renamed-in-between")

		sent := make(chan *Layout, 4)
		w := NewLayoutWatcher(ctrl, func() { sent <- ctrl.GetLayout() })
		// No safety refresh to fall back on: the send must be the attach's (or
		// the poll's) own refresh.
		w.Safety = time.Hour
		if !events {
			w.DisableEvents()
		}
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan struct{})
		go func() { w.Run(ctx); close(done) }()
		select {
		case l := <-sent:
			names := map[string]bool{}
			for _, win := range l.Windows {
				names[win.Name] = true
			}
			if !names["made-in-between"] || !names["renamed-in-between"] {
				t.Errorf("events=%v: the watcher's first send lacks the change made before it started: %v", events, names)
			}
		case <-time.After(10 * time.Second):
			t.Fatalf("events=%v: the watcher never sent", events)
		}
		cancel()
		<-done
		_, _ = runTmuxOn(sock, "kill-server")
	}
}
