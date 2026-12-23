package ladder

import (
	"context"
	"errors"
	"sync"
	"time"
)

// Clock is the Runner's time: deadlines and back-off are its timers. Tests
// pass a fake one.
type Clock interface {
	Now() time.Time
	AfterFunc(d time.Duration, f func()) Timer
}

// Timer is a pending AfterFunc.
type Timer interface{ Stop() bool }

// RealClock is the wall clock.
type RealClock struct{}

func (RealClock) Now() time.Time                            { return time.Now() }
func (RealClock) AfterFunc(d time.Duration, f func()) Timer { return time.AfterFunc(d, f) }

// Rung is one rung's check and rebuild. Rungs 1–3 are the launcher's own; a
// host passes further rungs (the app's page rungs through gomobile). Check and
// Rebuild should return when ctx ends (the run was superseded or stopped); an
// answer that comes later anyway is dropped by run id, and the run fails the
// operation at its deadline whether or not it returns.
type Rung interface {
	Spec() Spec
	Check(ctx context.Context, run RunID) error
	Rebuild(ctx context.Context, run RunID) error
}

// RunnerConfig configures a Runner.
type RunnerConfig struct {
	Rungs      []Rung
	Backoff    Backoff       // zero: DefaultBackoff
	CoverDelay time.Duration // zero: 300 ms
	Clock      Clock         // nil: RealClock
	OnState    func(State)   // optional; called in order, never concurrently
	OnLog      func(string)  // optional; the `ladder:` lines
	RunsAfter  RunID         // the first run is RunsAfter+1 (Config.RunsAfter)

	breakRule Rule // tests only
}

type opKey struct {
	run  RunID
	rung int
	op   Op
}

type runCtx struct {
	ctx    context.Context
	cancel context.CancelFunc
}

// Runner runs a Ladder's actions: the effect layer. Feed it events with
// Event; it never recovers on its own otherwise.
type Runner struct {
	cfg   RunnerConfig
	clock Clock

	mu       sync.Mutex
	m        *Ladder
	queue    []Input
	draining bool
	runs     map[RunID]runCtx
	timers   map[opKey]Timer
	ops      map[opKey]context.CancelCauseFunc // each operation's own context
	backoff  Timer
	slots    map[int]chan struct{} // single flight: one operation per rung
	waiters  map[*waiter]bool      // operations waiting for their rung's previous one

	outbox     []func()
	delivering bool

	// accounting for tests' quiescence
	spawned, finished int
}

// NewRunner returns a Runner in PhaseIdle; nothing runs until the first Event.
func NewRunner(cfg RunnerConfig) *Runner {
	specs := make([]Spec, len(cfg.Rungs))
	for i, r := range cfg.Rungs {
		specs[i] = r.Spec()
	}
	clock := cfg.Clock
	if clock == nil {
		clock = RealClock{}
	}
	return &Runner{
		cfg:     cfg,
		clock:   clock,
		m:       New(Config{Rungs: specs, Backoff: cfg.Backoff, CoverDelay: cfg.CoverDelay, RunsAfter: cfg.RunsAfter, breakRule: cfg.breakRule}),
		runs:    map[RunID]runCtx{},
		timers:  map[opKey]Timer{},
		ops:     map[opKey]context.CancelCauseFunc{},
		slots:   map[int]chan struct{}{},
		waiters: map[*waiter]bool{},
	}
}

// Event starts a run from rung 1 (cancelling the run in flight).
func (r *Runner) Event(ev Event) { r.feed(ev) }

// Stop cancels the run in flight and ends the ladder.
func (r *Runner) Stop() { r.feed(Stop{}) }

// State returns the ladder's current state.
func (r *Runner) State() State {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.m.State()
}

func (r *Runner) feed(in Input) {
	r.mu.Lock()
	r.queue = append(r.queue, in)
	if r.draining {
		r.mu.Unlock()
		return
	}
	r.draining = true
	for len(r.queue) > 0 {
		in := r.queue[0]
		r.queue = r.queue[1:]
		switch v := in.(type) {
		case CheckResult:
			r.stopTimer(opKey{v.Run, v.Rung, OpCheck})
		case RebuildResult:
			r.stopTimer(opKey{v.Run, v.Rung, OpRebuild})
		case Deadline:
			// A missing answer is a failure: abandon the operation, so it
			// frees its rung for the next one.
			k := opKey{v.Run, v.Rung, v.Op}
			delete(r.timers, k)
			if cancel, ok := r.ops[k]; ok {
				cancel(ErrDeadline)
			}
		}
		for _, a := range r.m.Step(in) {
			r.do(a)
		}
	}
	r.draining = false
	r.mu.Unlock()
	r.deliver()
}

func (r *Runner) stopTimer(k opKey) {
	if t, ok := r.timers[k]; ok {
		t.Stop()
		delete(r.timers, k)
	}
}

// do runs one action; r.mu is held.
func (r *Runner) do(a Action) {
	switch a := a.(type) {
	case Check:
		r.spawn(a.Run, a.Rung, OpCheck, a.Deadline)
	case Rebuild:
		r.spawn(a.Run, a.Rung, OpRebuild, a.Deadline)
	case Cancel:
		if rc, ok := r.runs[a.Run]; ok {
			rc.cancel()
			delete(r.runs, a.Run)
		}
		for k := range r.timers {
			if k.run == a.Run {
				r.stopTimer(k)
			}
		}
	case ScheduleBackoff:
		seq := a.Seq
		r.backoff = r.clock.AfterFunc(a.D, func() { r.feed(BackoffDone{seq}) })
	case CancelBackoff:
		if r.backoff != nil {
			r.backoff.Stop()
			r.backoff = nil
		}
	case SetState:
		if f := r.cfg.OnState; f != nil {
			st := a.State
			r.outbox = append(r.outbox, func() { f(st) })
		}
	case Log:
		if f := r.cfg.OnLog; f != nil {
			line := a.Line
			r.outbox = append(r.outbox, func() { f(line) })
		}
	}
}

func (r *Runner) ctxFor(run RunID) context.Context {
	rc, ok := r.runs[run]
	if !ok {
		ctx, cancel := context.WithCancel(context.Background())
		rc = runCtx{ctx, cancel}
		r.runs[run] = rc
	}
	return rc.ctx
}

var errCancelled = errors.New("cancelled")

// ErrDeadline is the cause of an operation's context ended by its deadline
// (as opposed to its run being superseded or stopped): see DeadlineExpired.
var ErrDeadline = errors.New("deadline expired")

// DeadlineExpired reports whether ctx, an operation's context, ended because
// the operation's deadline expired. A rung uses it to tell "no answer in
// time" (worth recording) from "superseded by a newer run" (not a verdict).
func DeadlineExpired(ctx context.Context) bool {
	return errors.Is(context.Cause(ctx), ErrDeadline)
}

// waiter is an operation waiting for the previous operation on its rung
// (ctx nil: it has answered and only holds the slot until that one returns).
type waiter struct {
	ctx  context.Context
	prev chan struct{}
}

// stuck reports whether the waiter can only move on when something else
// happens (tests' quiescence).
func (w *waiter) stuck() bool {
	if w.ctx != nil && w.ctx.Err() != nil {
		return false
	}
	select {
	case <-w.prev:
		return false
	default:
		return true
	}
}

// spawn starts one operation on its own goroutine; r.mu is held. A rung has
// at most one operation in flight: a newer one waits for the older (already
// cancelled) one to return, or for its own run to end.
func (r *Runner) spawn(run RunID, rung int, op Op, deadline time.Duration) {
	ctx, cancel := context.WithCancelCause(r.ctxFor(run))
	k := opKey{run, rung, op}
	r.ops[k] = cancel
	if deadline > 0 {
		r.timers[k] = r.clock.AfterFunc(deadline, func() { r.feed(Deadline{run, rung, op}) })
	}
	prev := r.slots[rung]
	mine := make(chan struct{})
	r.slots[rung] = mine
	r.spawned++
	impl := r.cfg.Rungs[rung-1]
	go func() {
		var err error
		if prev != nil {
			w := &waiter{ctx: ctx, prev: prev}
			r.mu.Lock()
			r.waiters[w] = true
			r.mu.Unlock()
			select {
			case <-prev:
			case <-ctx.Done():
				err = errCancelled
			}
			r.mu.Lock()
			delete(r.waiters, w)
			r.mu.Unlock()
		}
		start := r.clock.Now()
		if err == nil {
			if op == OpCheck {
				err = impl.Check(ctx, run)
			} else {
				err = impl.Rebuild(ctx, run)
			}
		}
		took := r.clock.Now().Sub(start)
		detail := ""
		if err != nil {
			detail = err.Error()
		}
		if op == OpCheck {
			r.feed(CheckResult{Run: run, Rung: rung, OK: err == nil, Detail: detail, Took: took})
		} else {
			r.feed(RebuildResult{Run: run, Rung: rung, OK: err == nil, Detail: detail, Took: took})
		}
		if prev != nil {
			// Gave up waiting: the rung is still busy with the older
			// operation, so hand the slot on only once that one returns.
			select {
			case <-prev:
			default:
				w := &waiter{prev: prev}
				r.mu.Lock()
				r.waiters[w] = true
				r.mu.Unlock()
				<-prev
				r.mu.Lock()
				delete(r.waiters, w)
				r.mu.Unlock()
			}
		}
		r.mu.Lock()
		if r.slots[rung] == mine {
			delete(r.slots, rung)
		}
		delete(r.ops, k)
		r.mu.Unlock()
		cancel(nil)
		close(mine)
		r.mu.Lock()
		r.finished++ // last: tests count this goroutine busy until here
		r.mu.Unlock()
	}()
}

// deliver calls the queued listeners in order, one caller at a time.
func (r *Runner) deliver() {
	r.mu.Lock()
	if r.delivering {
		r.mu.Unlock()
		return
	}
	r.delivering = true
	for len(r.outbox) > 0 {
		f := r.outbox[0]
		r.outbox = r.outbox[1:]
		r.mu.Unlock()
		f()
		r.mu.Lock()
	}
	r.delivering = false
	r.mu.Unlock()
}
