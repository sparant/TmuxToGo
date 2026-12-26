package launch

// A front-end's part in the ladder (Deps.Ladder; plan-connection-ladder.md
// task 4.1): its rungs go on top of the launcher's three, its events start
// runs, and it hears every state and `ladder:` line. The iPhone app's page
// rungs reach this through go/mobile; here a fake page rung stands in.

import (
	"context"
	"errors"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"tmuxtogo/pkg/launch/ladder"
)

// pageRung is a fake rung 4: its check passes once a rebuild loaded it, and
// either can be made to hang until its context ends.
type pageRung struct {
	loaded    atomic.Bool
	hangCheck atomic.Bool
	checks    atomic.Int32
	rebuilds  atomic.Int32
	mu        sync.Mutex
	ended     []error // why each hung check's context ended
}

func (p *pageRung) Spec() ladder.Spec {
	return ladder.Spec{Name: "page", CheckDeadline: time.Second, RebuildDeadline: 5 * time.Second, Cover: "Loading…"}
}

func (p *pageRung) Check(ctx context.Context, run ladder.RunID) error {
	p.checks.Add(1)
	if p.hangCheck.Load() {
		<-ctx.Done()
		p.mu.Lock()
		p.ended = append(p.ended, context.Cause(ctx))
		p.mu.Unlock()
		return context.Cause(ctx)
	}
	if !p.loaded.Load() {
		return errors.New("no page")
	}
	return nil
}

func (p *pageRung) Rebuild(ctx context.Context, run ladder.RunID) error {
	p.rebuilds.Add(1)
	p.loaded.Store(true)
	return nil
}

type hostRig struct {
	*ladderRig
	page   *pageRung
	events chan ladder.Event
	mu     sync.Mutex
	states []ladder.State
	lines  []string
}

func newHostRig(t *testing.T) *hostRig {
	h := &hostRig{page: &pageRung{}, events: make(chan ladder.Event)}
	host := &LadderHost{
		Rungs:  []ladder.Rung{h.page},
		Events: h.events,
		State: func(st ladder.State) {
			h.mu.Lock()
			h.states = append(h.states, st)
			h.mu.Unlock()
		},
		Log: func(line string) {
			h.mu.Lock()
			h.lines = append(h.lines, line)
			h.mu.Unlock()
		},
	}
	h.ladderRig = newLadderRigWith(t, host)
	h.waitRunning(4)
	return h
}

func (h *hostRig) last() ladder.State {
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.states) == 0 {
		return ladder.State{}
	}
	return h.states[len(h.states)-1]
}

func (h *hostRig) waitRunning(verified int) {
	h.t.Helper()
	waitUntil(h.t, h.out, "running with the page rung", 10*time.Second, func() bool {
		st := h.last()
		return st.Phase == ladder.PhaseRunning && st.Verified == verified && st.Rungs == verified && !st.Cover.Up
	})
}

func (h *hostRig) send(ev ladder.Event) {
	h.t.Helper()
	select {
	case h.events <- ev:
	case <-time.After(5 * time.Second):
		h.t.Fatal("the supervisor does not take the front-end's events")
	}
}

// The first run rebuilds 2–4: the page rung is rebuilt with the launcher's,
// the host hears the states up to running and every line.
func TestHostRungsGoOnTop(t *testing.T) {
	h := newHostRig(t)
	if n := h.page.rebuilds.Load(); n != 1 {
		t.Errorf("page rebuilt %d times, want 1", n)
	}
	h.mu.Lock()
	lines := strings.Join(h.lines, "\n")
	h.mu.Unlock()
	if !strings.Contains(lines, "→ rebuild 2–4") || !strings.Contains(lines, "4 page ok") {
		t.Errorf("the host's lines do not show the page rung rebuilt:\n%s", lines)
	}
	if !strings.Contains(h.out.String(), "· 4 page ok") {
		t.Errorf("the console lacks the ladder line:\n%s", h.out.String())
	}
}

// Each front-end event starts a run from rung 1 with its own reason; the
// alive page is only checked.
func TestHostEventsStartRuns(t *testing.T) {
	h := newHostRig(t)
	for i, ev := range []ladder.Event{
		{Kind: ladder.EventForeground},
		{Kind: ladder.EventRetry},
		{Kind: ladder.EventSocketClosed, Rung: 5},
		{Kind: ladder.EventNavFailed, Rung: 4},
		{Kind: ladder.EventNetwork},
	} {
		h.send(ev)
		want := "(" + string(ev.Kind) + ") 1 listener ok"
		h.waitLog(want, 5*time.Second)
		h.waitRunning(4)
		if n := h.page.checks.Load(); int(n) < i+1 {
			t.Errorf("after %s the page was checked %d times", ev.Kind, n)
		}
	}
	if n := h.page.rebuilds.Load(); n != 1 {
		t.Errorf("alive checks rebuilt the page: %d rebuilds", n)
	}
	if n := h.f.attempts(); n != 1 {
		t.Errorf("alive checks started an attempt: %d attempts", n)
	}
}

// A foreground event dials a spare connection only when its check of the SSH
// connection is slow: one that answers gets none (the phone, 2026-12-25: 36
// spares dialled on foreground events, 28 closed unused).
func TestForegroundSpareOnlyForASlowCheck(t *testing.T) {
	h := newHostRig(t)
	for i := 0; i < 3; i++ {
		h.send(ladder.Event{Kind: ladder.EventForeground})
		h.waitLog("(foreground) 1 listener ok", 5*time.Second)
		h.waitRunning(4)
	}
	time.Sleep(300 * time.Millisecond) // past spareAfter
	if n := h.prewarms.Load(); n != 0 {
		t.Fatalf("%d spares dialled for checks that answered", n)
	}
	h.hang.Store(true) // the ssh check's forward hangs until its deadline
	h.send(ladder.Event{Kind: ladder.EventForeground})
	waitUntil(t, h.out, "a spare for the slow check", 5*time.Second, func() bool { return h.prewarms.Load() == 1 })
	if !strings.Contains(h.out.String(), "dialling a spare") {
		t.Errorf("the console does not say why a spare was dialled:\n%s", h.out.String())
	}
	h.hang.Store(false)
	h.waitRunning(4)
}

// A page check that never answers fails at its deadline and the page is
// rebuilt; a newer event ends a hung check's context as superseded, not as
// a deadline.
func TestHostRungDeadlineAndSupersede(t *testing.T) {
	h := newHostRig(t)
	h.page.hangCheck.Store(true)
	h.send(ladder.Event{Kind: ladder.EventForeground})
	h.waitLog("4 page FAIL", 5*time.Second)
	h.page.hangCheck.Store(false)
	h.waitRunning(4)
	if n := h.page.rebuilds.Load(); n != 2 {
		t.Errorf("a page check that hung: %d rebuilds, want 2", n)
	}
	h.page.hangCheck.Store(true)
	h.send(ladder.Event{Kind: ladder.EventForeground})
	waitUntil(t, h.out, "the second hung check", 5*time.Second, func() bool { return h.page.checks.Load() >= 2 })
	h.page.hangCheck.Store(false)
	h.send(ladder.Event{Kind: ladder.EventNetwork})
	h.waitLog("superseded by network", 5*time.Second)
	h.waitRunning(4)
	h.page.mu.Lock()
	defer h.page.mu.Unlock()
	if len(h.page.ended) != 2 || !errors.Is(h.page.ended[0], ladder.ErrDeadline) || errors.Is(h.page.ended[1], ladder.ErrDeadline) {
		t.Errorf("hung checks ended with %v, want [deadline, superseded]", h.page.ended)
	}
}
