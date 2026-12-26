package launch

// The whole ladder over a fake transport: rungs 1–3 on the supervisor, each
// check alive and dead, a deadline that expires, and a rebuild from each rung
// (plan-connection-ladder.md task 2.5). The replays in ladder/testdata check
// the rules on a model; these check the desktop's rungs really do what the
// model says.

import (
	"context"
	"errors"
	"fmt"
	"net"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// hangAttempt is an attempt whose forward can be made to hang (a connection
// the network took away while ssh still holds it): Dial blocks until its
// context ends.
type hangAttempt struct {
	Attempt
	hang *atomic.Bool
}

func (h hangAttempt) Dial(ctx context.Context) (net.Conn, error) {
	for h.hang.Load() {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(20 * time.Millisecond):
		}
	}
	return h.Attempt.Dial(ctx)
}

type ladderRig struct {
	t        *testing.T
	f        *fakeTarget
	s        *supervisor
	out      *syncBuf
	net      chan struct{}
	hang     atomic.Bool
	listens  atomic.Int32
	listenOK atomic.Bool
	prewarms atomic.Int32 // spares asked for (Prewarmer)
}

// prewarmTarget is the fake target as a Prewarmer that only counts.
type prewarmTarget struct {
	*fakeTarget
	n *atomic.Int32
}

func (p prewarmTarget) Prewarm(context.Context) { p.n.Add(1) }

// listen is the front's relisten: it fails until listenOK.
func (r *ladderRig) listen(_ Grant, addr string) (net.Listener, error) {
	r.listens.Add(1)
	if !r.listenOK.Load() {
		return nil, errors.New("address in use")
	}
	return net.Listen("tcp", addr)
}

func newLadderRig(t *testing.T) *ladderRig { return newLadderRigWith(t, nil) }

// newLadderRigWith is newLadderRig with a front-end's part in the ladder.
func newLadderRigWith(t *testing.T, host *LadderHost) *ladderRig {
	r := &ladderRig{t: t, f: newFakeTarget(t, probeNothingRunning), out: &syncBuf{}, net: make(chan struct{})}
	r.listenOK.Store(true)
	front := freePortForTest(t)
	r.s = &supervisor{
		ssh:          prewarmTarget{r.f, &r.prewarms},
		spareAfter:   150 * time.Millisecond,
		local:        front,
		url:          fmt.Sprintf("http://127.0.0.1:%d/", front),
		out:          r.out,
		noBrowser:    true,
		netReady:     r.net,
		healthEvery:  time.Hour, // these tests raise their own events
		trafficEvery: -1,
		frontListen:  r.listen,
		host:         host,
		start: func(ctx context.Context, spec AttemptSpec) (Attempt, error) {
			a, err := r.f.Start(ctx, spec)
			if err != nil {
				return nil, err
			}
			return hangAttempt{a, &r.hang}, nil
		},
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { _ = r.s.run(ctx); close(done) }()
	t.Cleanup(func() { cancel(); <-done })
	r.waitLog("ready: ", 10*time.Second)
	return r
}

func (r *ladderRig) waitLog(s string, within time.Duration) {
	r.t.Helper()
	waitUntil(r.t, r.out, fmt.Sprintf("%q", s), within, func() bool { return strings.Contains(r.out.String(), s) })
}

func (r *ladderRig) network() {
	r.t.Helper()
	select {
	case r.net <- struct{}{}:
	case <-time.After(5 * time.Second):
		r.t.Fatal("the supervisor does not take network changes")
	}
}

// Every check alive: an event costs a run of three checks and no attempt.
func TestLadderAliveChecksRebuildNothing(t *testing.T) {
	r := newLadderRig(t)
	r.network()
	r.waitLog("ladder: run 2 (network) 1 listener ok", 5*time.Second)
	r.waitLog("3 remote ok", 5*time.Second)
	if n := r.f.attempts(); n != 1 {
		t.Errorf("alive checks started an attempt: %d attempts\n%s", n, r.out.String())
	}
}

// Rung 3 dead (tmuxtogo answers 502): rebuilt alone, by a new attempt.
func TestLadderRebuildsFromTheRemoteRung(t *testing.T) {
	r := newLadderRig(t)
	r.f.down.Store(true)
	r.network()
	r.waitLog("3 remote FAIL answered 502 → rebuild 3–3", 5*time.Second)
	waitUntil(t, r.out, "a new attempt", 5*time.Second, func() bool { return r.f.attempts() == 2 })
	r.f.down.Store(false)
	r.waitLog("reconnected: ", 5*time.Second)
	r.waitLog("rebuilt 3 remote ok", 5*time.Second)
}

// Rung 2 dead (the attempt ended by itself): Dropped(ssh) starts the run,
// whose check finds rung 2 dead and rebuilds 2 and 3.
func TestLadderRebuildsFromTheSSHRung(t *testing.T) {
	r := newLadderRig(t)
	cur := r.s.current()
	cur.att.(hangAttempt).Attempt.(*fakeAttempt).end(errors.New("connection reset"))
	r.waitLog("ladder: run 2 (dropped) 1 listener ok", 5*time.Second)
	r.waitLog("2 ssh FAIL ended", 5*time.Second)
	r.waitLog("→ rebuild 2–3", 5*time.Second)
	r.waitLog("reconnected: ", 5*time.Second)
	if n := r.f.attempts(); n != 2 {
		t.Errorf("%d attempts, want 2\n%s", n, r.out.String())
	}
}

// A check that never answers fails at its deadline: the forward hangs, so
// rung 2's check fails after 2 s and 2 and 3 are rebuilt.
func TestLadderCheckFailsAtItsDeadline(t *testing.T) {
	r := newLadderRig(t)
	r.hang.Store(true)
	t0 := time.Now()
	r.network()
	r.waitLog("2 ssh FAIL timeout 2s → rebuild 2–3", 5*time.Second)
	if took := time.Since(t0); took < 2*time.Second {
		t.Errorf("the check failed after %v, before its deadline", took)
	}
	r.hang.Store(false)
	r.waitLog("reconnected: ", 10*time.Second)
}

// Rung 1 dead (the browser's port was taken away and cannot be listened on
// yet): the accept loop's end is an event (Dropped(listener)); the run rebuilds
// 1, then 2 and 3 above it, without checking them; a failed rebuild of 1 backs
// off and the next run listens.
func TestLadderRebuildsFromTheListenerRung(t *testing.T) {
	r := newLadderRig(t)
	r.listenOK.Store(false)
	r.s.frontMu.Lock()
	l := r.s.frontL
	r.s.frontMu.Unlock()
	l.Close() // the accept loop ends: the ladder hears of it
	r.waitLog("(dropped) 1 listener FAIL refused", 5*time.Second)
	r.waitLog("→ rebuild 1–3", 5*time.Second)
	waitUntil(t, r.out, "a failed relisten", 5*time.Second, func() bool { return r.listens.Load() > 0 })
	r.listenOK.Store(true)
	r.waitLog("reconnected: ", 10*time.Second)
	r.waitLog("rebuilt 1 listener ok", 5*time.Second)
	if n := r.f.attempts(); n != 2 {
		t.Errorf("a rebuild from rung 1 rebuilds the rungs above: %d attempts, want 2\n%s", n, r.out.String())
	}
	// The listener check's own connection is not a browser knocking.
	time.Sleep(300 * time.Millisecond)
	if strings.Contains(r.out.String(), "(browser)") {
		t.Errorf("a listener check knocked:\n%s", r.out.String())
	}
}
