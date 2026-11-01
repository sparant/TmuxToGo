package webtty

import (
	"testing"
	"time"
)

// sizeCtrl is a controller whose tmux client takes `lag` polls to report the
// size the pty was given — a resize tmux has not heard about yet.
type sizeCtrl struct {
	failCtrl
	w, h  int
	lag   int
	polls int
}

func (c *sizeCtrl) ClientSize() (int, int, error) {
	c.polls++
	if c.polls <= c.lag {
		return 200, 50, nil
	}
	return c.w, c.h, nil
}

// The snapshot waits for tmux to have the pty's size — exactly until it does,
// however many polls that takes, and no longer.
func TestAwaitClientSizeWaitsForTmuxToCatchUp(t *testing.T) {
	ctrl := &sizeCtrl{w: 92, h: 40, lag: 5}
	wt := &WebTTY{tmuxCtrl: ctrl, ptyCols: 92, ptyRows: 40}
	wt.awaitClientSize(nil)
	if ctrl.polls != 6 {
		t.Fatalf("polled %d times, want 6 (5 stale answers, then the size)", ctrl.polls)
	}

	// Already in step: one look.
	ctrl = &sizeCtrl{w: 92, h: 40}
	wt = &WebTTY{tmuxCtrl: ctrl, ptyCols: 92, ptyRows: 40}
	wt.awaitClientSize(nil)
	if ctrl.polls != 1 {
		t.Fatalf("polled %d times, want 1", ctrl.polls)
	}

	// Never resized by this connection: nothing to wait for.
	ctrl = &sizeCtrl{w: 92, h: 40, lag: 1 << 30}
	wt = &WebTTY{tmuxCtrl: ctrl}
	wt.awaitClientSize(nil)
	if ctrl.polls != 0 {
		t.Fatalf("polled %d times, want 0", ctrl.polls)
	}
}

// A client that never reports the size stops holding the read up at the bound.
func TestAwaitClientSizeGivesUp(t *testing.T) {
	if testing.Short() {
		t.Skip("waits out readerResizeWait")
	}
	ctrl := &sizeCtrl{w: 92, h: 40, lag: 1 << 30}
	wt := &WebTTY{tmuxCtrl: ctrl, ptyCols: 92, ptyRows: 40}
	start := time.Now()
	wt.awaitClientSize(nil)
	if d := time.Since(start); d < readerResizeWait || d > readerResizeWait+time.Second {
		t.Fatalf("gave up after %v, want about %v", d, readerResizeWait)
	}
}
