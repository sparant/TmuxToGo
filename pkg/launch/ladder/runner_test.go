package ladder

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"
)

// countingRung records how many operations run on a rung at once.
type countingRung struct {
	Rung
	mu          sync.Mutex
	active, max int
	ctxs        []context.Context
}

func (c *countingRung) enter(ctx context.Context) {
	c.mu.Lock()
	c.active++
	if c.active > c.max {
		c.max = c.active
	}
	c.ctxs = append(c.ctxs, ctx)
	c.mu.Unlock()
}

func (c *countingRung) leave() {
	c.mu.Lock()
	c.active--
	c.mu.Unlock()
}

func (c *countingRung) Check(ctx context.Context, run RunID) error {
	c.enter(ctx)
	defer c.leave()
	return c.Rung.Check(ctx, run)
}

func (c *countingRung) Rebuild(ctx context.Context, run RunID) error {
	c.enter(ctx)
	defer c.leave()
	return c.Rung.Rebuild(ctx, run)
}

type rig struct {
	clk    *fakeClock
	w      *world
	h      *runnerHarness
	r      *Runner
	rungs  []*countingRung
	mu     sync.Mutex
	states []State
	logs   []string
}

func newRig(t *testing.T) *rig {
	t.Helper()
	g := &rig{clk: newFakeClock()}
	g.w = newWorld(g.clk, five)
	var rungs []Rung
	for i, s := range specsFor(five) {
		c := &countingRung{Rung: fakeRung{w: g.w, i: i + 1, spec: s}}
		g.rungs = append(g.rungs, c)
		rungs = append(rungs, c)
	}
	g.r = NewRunner(RunnerConfig{Rungs: rungs, Clock: g.clk,
		OnState: func(s State) { g.mu.Lock(); g.states = append(g.states, s); g.mu.Unlock() },
		OnLog:   func(s string) { g.mu.Lock(); g.logs = append(g.logs, s); g.mu.Unlock() }})
	g.h = &runnerHarness{r: g.r, w: g.w}
	g.clk.settle = g.h.quiesce
	return g
}

func (g *rig) at(d time.Duration) { g.clk.AdvanceTo(epoch.Add(d)) }

func (g *rig) do(f func()) {
	g.w.mu.Lock()
	f()
	g.w.mu.Unlock()
}

func (g *rig) logText() string {
	g.mu.Lock()
	defer g.mu.Unlock()
	return strings.Join(g.logs, "\n")
}

func TestRunnerFirstConnectReachesRunning(t *testing.T) {
	g := newRig(t)
	g.h.event(Event{Kind: EventStart})
	g.at(time.Second)
	s := g.r.State()
	if s.Phase != PhaseRunning || s.Verified != 5 || s.Cover.Up {
		t.Fatalf("state %+v", s)
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	// States arrive in order: verified climbs 0..4 while checking, then running.
	var verified []int
	for _, st := range g.states {
		verified = append(verified, st.Verified)
	}
	for i := 1; i < len(verified); i++ {
		if verified[i] < verified[i-1] {
			t.Errorf("verified went down: %v", verified)
		}
	}
	if len(g.logs) != 1 || !strings.HasSuffix(g.logs[0], "→ running") {
		t.Errorf("logs %q", g.logs)
	}
	if n := g.clk.pending(); n != 0 {
		t.Errorf("%d timers left armed after running (deadlines not stopped)", n)
	}
}

func TestRunnerFailsAHungCheckAtItsDeadline(t *testing.T) {
	g := newRig(t)
	g.h.event(Event{Kind: EventStart})
	g.at(time.Second)
	g.do(func() { g.w.hangNext[wkey{OpCheck, 2}] = 1 })
	g.h.event(Event{Kind: EventForeground}) // t=1s
	g.at(2*time.Second + 999*time.Millisecond)
	if s := g.r.State(); s.Phase != PhaseChecking || s.Rung != 2 {
		t.Fatalf("before the deadline: %+v", s)
	}
	g.at(3*time.Second + 2*time.Millisecond) // the 2 s ssh deadline from t=1.001s
	if s := g.r.State(); s.Phase != PhaseRebuilding || s.Rung != 2 {
		t.Fatalf("after the deadline: %+v", s)
	}
	if !strings.Contains(g.logText(), "2 ssh FAIL timeout 2s → rebuild 2–5") {
		t.Errorf("log:\n%s", g.logText())
	}
	// The abandoned check's context was cancelled.
	c := g.rungs[1]
	c.mu.Lock()
	hung := c.ctxs[len(c.ctxs)-2]
	c.mu.Unlock()
	if hung.Err() == nil {
		t.Error("the hung check's context is still open")
	}
	g.at(10 * time.Second)
	if s := g.r.State(); s.Phase != PhaseRunning {
		t.Errorf("end %+v", s)
	}
}

func TestRunnerEventCancelsTheBackoffTimer(t *testing.T) {
	g := newRig(t)
	g.h.event(Event{Kind: EventStart})
	g.at(time.Second)
	g.do(func() {
		g.w.alive[2] = false
		g.w.epoch[2]++
		g.w.failNext[2] = 5
	})
	g.h.event(Event{Kind: EventDropped, Rung: 2})
	g.at(1500 * time.Millisecond) // rebuild failed at ~1.44 s; waiting 1 s
	if s := g.r.State(); s.Phase != PhaseBackoff || s.Backoff != time.Second {
		t.Fatalf("state %+v", s)
	}
	if n := g.clk.pending(); n != 1 {
		t.Fatalf("%d timers armed in back-off, want just the back-off", n)
	}
	g.h.event(Event{Kind: EventNetwork})
	if s := g.r.State(); s.Phase != PhaseChecking || s.Reason != EventNetwork {
		t.Fatalf("event in back-off: %+v", s)
	}
	g.r.mu.Lock()
	bo := g.r.backoff
	g.r.mu.Unlock()
	if bo != nil {
		t.Error("back-off timer still held")
	}
}

func TestRunnerKeepsOneOperationPerRungInAStorm(t *testing.T) {
	g := newRig(t)
	g.h.event(Event{Kind: EventStart})
	g.at(time.Second)
	// SSH dies; its re-dial is slow and does not stop when cancelled.
	g.do(func() {
		g.w.alive[2] = false
		g.w.epoch[2]++
		g.w.slow[wkey{OpRebuild, 2}] = slowSpec{lat: 3 * time.Second, ignore: true}
	})
	// A storm: foreground, network change, socket close, nav failure, retry within 400 ms.
	kinds := []EventKind{EventForeground, EventNetwork, EventSocketClosed, EventNavFailed, EventRetry}
	for i, k := range kinds {
		g.at(time.Second + time.Duration(i)*100*time.Millisecond)
		g.h.event(Event{Kind: k})
	}
	g.at(30 * time.Second)
	for i, c := range g.rungs {
		if c.max > 1 {
			t.Errorf("rung %d had %d operations at once", i+1, c.max)
		}
	}
	if s := g.r.State(); s.Phase != PhaseRunning || !g.w.allAlive(5) {
		t.Errorf("end %+v %s\n%s", s, g.w.dump(), g.logText())
	}
}

func TestRunnerStopCancelsTheRunInFlight(t *testing.T) {
	g := newRig(t)
	g.h.event(Event{Kind: EventStart})
	g.at(time.Second)
	g.do(func() { g.w.hangNext[wkey{OpCheck, 3}] = 1 })
	g.h.event(Event{Kind: EventForeground})
	g.at(1100 * time.Millisecond)
	g.r.Stop()
	g.h.quiesce()
	if s := g.r.State(); s.Phase != PhaseStopped {
		t.Errorf("phase %s", s.Phase)
	}
	c := g.rungs[2]
	c.mu.Lock()
	ctx := c.ctxs[len(c.ctxs)-1]
	c.mu.Unlock()
	if ctx.Err() == nil {
		t.Error("the check in flight was not cancelled")
	}
	if n := g.clk.pending(); n != 0 {
		t.Errorf("%d timers left after stop", n)
	}
	g.h.event(Event{Kind: EventRetry})
	if s := g.r.State(); s.Phase != PhaseStopped {
		t.Errorf("an event after stop started %s", s.Phase)
	}
}

// blockRung blocks every operation until its context ends, and reports
// whether that context ended by the operation's deadline.
type blockRung struct {
	spec  Spec
	cause chan bool
}

func (b blockRung) Spec() Spec { return b.spec }
func (b blockRung) Check(ctx context.Context, _ RunID) error {
	<-ctx.Done()
	b.cause <- DeadlineExpired(ctx)
	return ctx.Err()
}
func (b blockRung) Rebuild(ctx context.Context, run RunID) error { return b.Check(ctx, run) }

// An operation's context says whether its deadline ended it, or a newer run.
func TestDeadlineExpiredTellsADeadlineFromASupersededRun(t *testing.T) {
	b := blockRung{spec: Spec{Name: "x", CheckDeadline: 20 * time.Millisecond, RebuildDeadline: time.Hour}, cause: make(chan bool, 4)}
	r := NewRunner(RunnerConfig{Rungs: []Rung{b}})
	defer r.Stop()
	r.Event(Event{Kind: EventStart})
	select {
	case byDeadline := <-b.cause:
		if !byDeadline {
			t.Fatal("a check ended at its deadline does not say so")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the check's deadline never ended it")
	}
	// The failed check's rebuild (deadline an hour) is superseded instead.
	time.Sleep(20 * time.Millisecond)
	r.Event(Event{Kind: EventRetry})
	select {
	case byDeadline := <-b.cause:
		if byDeadline {
			t.Fatal("an operation of a superseded run says its deadline expired")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the superseded rebuild was not cancelled")
	}
}
