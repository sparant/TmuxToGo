package tmux

import (
	"errors"
	"sync/atomic"
	"testing"
	"time"
)

// A split region's session is created by its pty's attach script a moment after
// the controller starts. Start waits for it in 10 ms steps, not 100 ms ones: a
// session there on the third look costs ~20 ms, not 200.
func TestStartFindsALateSessionWithinAFewMilliseconds(t *testing.T) {
	f := oneSessionServer()
	var looks atomic.Int64
	run := func(args ...string) (string, error) {
		if args[0] == "has-session" && looks.Add(1) < 3 {
			return "", errors.New("can't find session")
		}
		return f.run(args...)
	}
	c := newControllerWithRunner("services", false, "", run)
	began := time.Now()
	_ = c.Start() // only the wait matters here
	took := time.Since(began)
	if looks.Load() != 3 {
		t.Fatalf("has-session asked %d times, want 3", looks.Load())
	}
	if f.count("new-session") != 0 {
		t.Errorf("a session that appeared was created again")
	}
	// Two fast steps (2 x 10 ms) plus the refresh; the old wait was 2 x 100 ms.
	if took >= 150*time.Millisecond {
		t.Errorf("Start took %v to find a session that appeared on the third look", took)
	}
}

// A session that never appears is waited for at most sessionWaitMax, with few
// looks: fast ones only at first, then slow ones.
func TestStartWaitForASessionIsBounded(t *testing.T) {
	defer func(a, b, c, d time.Duration) {
		sessionPollFast, sessionPollFastFor, sessionPollSlow, sessionWaitMax = a, b, c, d
	}(sessionPollFast, sessionPollFastFor, sessionPollSlow, sessionWaitMax)
	sessionPollFast, sessionPollFastFor, sessionPollSlow, sessionWaitMax =
		10*time.Millisecond, 50*time.Millisecond, 100*time.Millisecond, 300*time.Millisecond

	f := &fakeServer{fail: map[string]error{"has-session": errors.New("can't find session: services")}}
	c := newControllerWithRunner("services", false, "", f.run)
	began := time.Now()
	_ = c.Start()
	took := time.Since(began)
	if took < 300*time.Millisecond || took > 600*time.Millisecond {
		t.Errorf("gave up after %v, want the 300 ms bound", took)
	}
	// ~6 fast looks in the first 50 ms, then one per 100 ms: about 9, never 30.
	if n := f.count("has-session"); n < 5 || n > 12 {
		t.Errorf("has-session asked %d times", n)
	}
	if f.count("new-session") != 1 {
		t.Errorf("the session that never appeared was not created: %v", f.calls)
	}
}
