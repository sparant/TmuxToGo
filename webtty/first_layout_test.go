package webtty

import (
	"context"
	"testing"

	"tmuxtogo/pkg/tmux"
)

// blockSlave never produces output: the pty half of a connection that is idle.
type blockSlave struct{ done chan struct{} }

func (s blockSlave) Read(p []byte) (int, error)                   { <-s.done; return 0, context.Canceled }
func (s blockSlave) Write(p []byte) (int, error)                  { return len(p), nil }
func (s blockSlave) WindowTitleVariables() map[string]interface{} { return nil }
func (s blockSlave) ResizeTerminal(columns, rows int) error       { return nil }

// The first layout goes out as the controller read it while starting: no
// second refresh on the way (it was the connect's longest step), and the
// connection's after-init hook (the server's layout watcher) runs only once that
// layout is written.
func TestFirstLayoutIsTheStartedOneAndPrecedesTheWatcher(t *testing.T) {
	m := &recordMaster{}
	slave := blockSlave{done: make(chan struct{})}
	defer close(slave.done)
	wt, err := New(m, slave)
	if err != nil {
		t.Fatal(err)
	}
	c := &failCtrl{layout: &tmux.Layout{SessionName: "dev", ActiveWinID: "@1"}}
	wt.SetTmuxController(c)
	hook := make(chan int, 1)
	wt.SetAfterInit(func() {
		n := 0
		for _, f := range m.sent() {
			if f[0] == TmuxLayoutUpdate {
				n++
			}
		}
		hook <- n
	})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go wt.Run(ctx)
	if n := <-hook; n != 1 {
		t.Fatalf("the after-init hook ran with %d layout frames written, want 1", n)
	}
	if c.refreshed != 0 {
		t.Errorf("the first layout refreshed %d times; the started controller's layout must go as it is", c.refreshed)
	}
}

// A controller that has no layout yet (it never started) is still asked once.
func TestFirstLayoutRefreshesWhenNothingIsCached(t *testing.T) {
	wt, err := New(&recordMaster{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	c := &failCtrl{}
	wt.SetTmuxController(c)
	if err := wt.sendInitializeMessage(); err != nil {
		t.Fatal(err)
	}
	if c.refreshed != 1 {
		t.Errorf("refreshed %d times, want 1", c.refreshed)
	}
}
