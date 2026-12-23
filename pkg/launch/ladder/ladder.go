package ladder

import (
	"fmt"
	"strings"
	"time"
)

// RunID names one run of the ladder. Ids increase; 0 is no run.
type RunID uint64

// EventKind is what started a run. Every kind starts a run from rung 1.
type EventKind string

const (
	EventStart        EventKind = "start"         // first connect, process start
	EventForeground   EventKind = "foreground"    // the app came back to the foreground
	EventNetwork      EventKind = "network"       // a network path change
	EventDropped      EventKind = "dropped"       // a rung reported its own loss (SSH EOF, keep-alive loss, channel failure)
	EventSocketClosed EventKind = "socket-closed" // the page reported a terminal socket closed
	EventNavFailed    EventKind = "nav-failed"    // a page navigation failed
	EventRetry        EventKind = "retry"         // the user asked to reconnect
	EventWake         EventKind = "wake"          // the machine woke from sleep
	EventBrowser      EventKind = "browser"       // the desktop browser opened a connection to the launcher's port
	EventBackoff      EventKind = "backoff"       // the back-off wait ended (raised by the ladder itself)
)

// Op is the kind of operation on a rung.
type Op int

const (
	OpCheck Op = iota
	OpRebuild
)

func (o Op) String() string {
	if o == OpRebuild {
		return "rebuild"
	}
	return "check"
}

// Spec describes one rung.
type Spec struct {
	Name            string
	CheckDeadline   time.Duration // a check with no answer by then failed
	RebuildDeadline time.Duration // a rebuild with no answer by then failed
	Cover           string        // the cover text while this rung is rebuilt
}

// Builtin returns rungs 1–3, the launcher's own: listener, SSH, remote tmuxtogo.
func Builtin() []Spec {
	return []Spec{
		{Name: "listener", CheckDeadline: 1 * time.Second, RebuildDeadline: 2 * time.Second, Cover: "Reconnecting…"},
		{Name: "ssh", CheckDeadline: 2 * time.Second, RebuildDeadline: 15 * time.Second, Cover: "Signing in…"},
		{Name: "remote", CheckDeadline: 3 * time.Second, RebuildDeadline: 20 * time.Second, Cover: "Starting TmuxToGo…"},
	}
}

// PageSockets is the desktop launcher's one host rung, rung 4 (tmuxtogo-launch
// with its launcher socket; pkg/launch pages.go): the browser pages registered
// on the launcher socket. Check asks each page to ping its terminal sockets;
// rebuild asks the pages that failed to reopen theirs. The app's page sockets
// are its rung 5 (go/mobile), after its page-document rung; the desktop has no
// document rung, because it cannot load a browser page.
func PageSockets() Spec {
	return Spec{Name: "page-sockets", CheckDeadline: 3 * time.Second, RebuildDeadline: 15 * time.Second, Cover: "Reconnecting the terminal…"}
}

// Backoff is the wait after a failed rebuild: Base, doubled per consecutive
// failed rebuild, capped at Max.
type Backoff struct{ Base, Max time.Duration }

// DefaultBackoff is 1, 2, 4 … 30 s.
var DefaultBackoff = Backoff{Base: time.Second, Max: 30 * time.Second}

// Delay returns the wait after the n-th consecutive failed rebuild (n ≥ 1).
func (b Backoff) Delay(n int) time.Duration {
	d := b.Base
	for i := 1; i < n && d < b.Max; i++ {
		d *= 2
	}
	if d > b.Max {
		d = b.Max
	}
	return d
}

// Config configures a Ladder.
type Config struct {
	Rungs      []Spec        // rung 1 first; at least one
	Backoff    Backoff       // zero: DefaultBackoff
	CoverDelay time.Duration // how long a rebuild runs before the cover shows; zero: 300 ms
	// RunsAfter numbers this ladder's runs after it (the first run is
	// RunsAfter+1): a launcher that hands its session over to a new ladder
	// (the fast start's discovery, pkg/launch fastadopt.go) keeps run ids
	// increasing, so a host's late answer for an old run is never taken for
	// the new ladder's run of the same number.
	RunsAfter RunID

	// breakRule deliberately breaks one rule (tests only: the replays must
	// fail under the rule they guard). See rules.go.
	breakRule Rule
}

// Phase is where the ladder is.
type Phase int

const (
	PhaseIdle Phase = iota
	PhaseChecking
	PhaseRebuilding
	PhaseBackoff
	PhaseRunning
	PhaseStopped
	phaseStuck // only reachable under the restart-guard break rule
)

func (p Phase) String() string {
	return [...]string{"idle", "checking", "rebuilding", "backoff", "running", "stopped", "stuck"}[p]
}

// Cover is what the host's loading cover should show.
type Cover struct {
	Up    bool
	Text  string
	Delay time.Duration // show only after this long (a raise from hidden); zero: at once
}

// State is the ladder's state as hosts see it (drawing the cover and the
// status icon).
type State struct {
	Run      RunID
	Reason   EventKind
	Phase    Phase
	Rung     int // the rung being checked or rebuilt (1-based); 0 none
	Verified int // rungs verified in this run, counted from rung 1
	Rungs    int // how many rungs the ladder has
	Cover    Cover
	Backoff  time.Duration // the wait in progress, in PhaseBackoff
	Failures int           // consecutive failed rebuilds
}

// Inputs.

type Input interface{ isInput() }

// Event starts a run. Rung names the rung an event is about (Dropped(rung),
// socket-closed is the page sockets rung); it never changes where the run
// starts, but an event about the rung the run in flight is rebuilding, or one
// above it still to be rebuilt, is absorbed (that rebuild's own consequence).
type Event struct {
	Kind   EventKind
	Rung   int
	Detail string
}

// CheckResult and RebuildResult report an operation's outcome for a run.
type CheckResult struct {
	Run    RunID
	Rung   int
	OK     bool
	Detail string
	Took   time.Duration
}

type RebuildResult struct {
	Run    RunID
	Rung   int
	OK     bool
	Detail string
	Took   time.Duration
}

// Deadline says the deadline of an operation expired.
type Deadline struct {
	Run  RunID
	Rung int
	Op   Op
}

// BackoffDone says the back-off wait numbered Seq ended.
type BackoffDone struct{ Seq uint64 }

// Stop ends the ladder: the run in flight is cancelled and nothing starts again.
type Stop struct{}

func (Event) isInput()         {}
func (CheckResult) isInput()   {}
func (RebuildResult) isInput() {}
func (Deadline) isInput()      {}
func (BackoffDone) isInput()   {}
func (Stop) isInput()          {}

// Actions.

type Action interface{ isAction() }

// Check asks the host to check a rung for a run, within Deadline (zero: no deadline).
type Check struct {
	Run      RunID
	Rung     int
	Deadline time.Duration
}

// Rebuild asks the host to rebuild a rung for a run, within Deadline.
type Rebuild struct {
	Run      RunID
	Rung     int
	Deadline time.Duration
}

// Cancel ends a run's context: it was superseded, finished or stopped.
type Cancel struct{ Run RunID }

// ScheduleBackoff asks for BackoffDone{Seq} after D.
type ScheduleBackoff struct {
	Seq uint64
	D   time.Duration
}

// CancelBackoff drops the wait numbered Seq.
type CancelBackoff struct{ Seq uint64 }

// SetState reports a new State.
type SetState struct{ State State }

// Log is one `ladder:` line.
type Log struct{ Line string }

func (Check) isAction()           {}
func (Rebuild) isAction()         {}
func (Cancel) isAction()          {}
func (ScheduleBackoff) isAction() {}
func (CancelBackoff) isAction()   {}
func (SetState) isAction()        {}
func (Log) isAction()             {}

// Ladder is the pure state machine. It is not safe for concurrent use; the
// Runner serialises its inputs.
type Ladder struct {
	cfg   Config
	st    State
	op    Op  // the operation pending on st.Rung
	from  int // the first rung rebuilt in this run (0: still checking)
	segs  []string
	bseq  uint64 // the back-off wait in progress (0 none)
	start int    // the rung this run started at (always 1 unless broken)
	live  bool   // the current run's context is open (no Cancel sent yet)

	lastStart int // event-rung break only

	guard map[int]bool // restart-guard break only
}

// New returns a ladder in PhaseIdle with the cover up.
func New(cfg Config) *Ladder {
	if len(cfg.Rungs) == 0 {
		panic("ladder: no rungs")
	}
	if cfg.Backoff == (Backoff{}) {
		cfg.Backoff = DefaultBackoff
	}
	if cfg.CoverDelay == 0 {
		cfg.CoverDelay = 300 * time.Millisecond
	}
	l := &Ladder{cfg: cfg, guard: map[int]bool{}}
	l.st = State{Run: cfg.RunsAfter, Phase: PhaseIdle, Rungs: len(cfg.Rungs), Cover: Cover{Up: true, Text: "Connecting…"}}
	return l
}

// State returns the current state.
func (l *Ladder) State() State { return l.st }

// Step applies one input and returns the actions it causes, in order.
func (l *Ladder) Step(in Input) []Action {
	var out []Action
	switch in := in.(type) {
	case Event:
		out = l.event(in, out)
	case CheckResult:
		out = l.result(in.Run, in.Rung, OpCheck, in.OK, in.Detail, in.Took, out)
	case RebuildResult:
		out = l.result(in.Run, in.Rung, OpRebuild, in.OK, in.Detail, in.Took, out)
	case Deadline:
		if l.pending(in.Run, in.Rung, in.Op) {
			d := l.deadline(in.Rung, in.Op)
			out = l.result(in.Run, in.Rung, in.Op, false, "timeout "+fmtDur(d), d, out)
		}
	case BackoffDone:
		if l.st.Phase == PhaseBackoff && in.Seq == l.bseq {
			l.bseq = 0
			out = l.begin(Event{Kind: EventBackoff}, out)
		}
	case Stop:
		if l.st.Phase == PhaseStopped {
			return nil
		}
		out = l.endRun(out)
		out = l.cancelBackoff(out)
		l.st.Phase, l.st.Rung, l.st.Backoff = PhaseStopped, 0, 0
		out = append(out, SetState{l.st})
	}
	return out
}

func (l *Ladder) inFlight() bool {
	return l.st.Phase == PhaseChecking || l.st.Phase == PhaseRebuilding
}

func (l *Ladder) pending(run RunID, rung int, op Op) bool {
	return l.inFlight() && run == l.st.Run && rung == l.st.Rung && op == l.op
}

func (l *Ladder) deadline(rung int, op Op) time.Duration {
	if l.cfg.breakRule == BreakNoDeadline {
		return 0
	}
	s := l.cfg.Rungs[rung-1]
	if op == OpRebuild {
		return s.RebuildDeadline
	}
	return s.CheckDeadline
}

func (l *Ladder) event(ev Event, out []Action) []Action {
	switch l.st.Phase {
	case PhaseStopped:
		return out
	case PhaseRebuilding:
		// An event about the rung being rebuilt, or one above it still to be
		// rebuilt, is that rebuild's own consequence (the old connection
		// closing). A rung this run already rebuilt is new: its loss is real.
		if ev.Rung > 0 && l.from > 0 && ev.Rung >= l.st.Rung {
			return append(out, Log{fmt.Sprintf("ladder: run %d absorbs %s %d (rebuilding %d)", l.st.Run, ev.Kind, ev.Rung, l.st.Rung)})
		}
	case PhaseBackoff:
		if l.cfg.breakRule == BreakBackoffIgnoresEvents {
			return out
		}
	}
	if l.cfg.breakRule == BreakSocketClosedIgnored && ev.Kind == EventSocketClosed {
		return append(out, Log{fmt.Sprintf("ladder: %s %d not the ladder's (broken)", ev.Kind, ev.Rung)})
	}
	if l.cfg.breakRule == BreakNoCancel && l.inFlight() {
		return append(out, Log{fmt.Sprintf("ladder: run %d spared; %s ignored", l.st.Run, ev.Kind)})
	}
	if ev.Kind == EventDropped {
		l.guard = map[int]bool{}
	}
	return l.begin(ev, out)
}

// begin cancels whatever is in flight and starts a new run from rung 1.
func (l *Ladder) begin(ev Event, out []Action) []Action {
	if l.inFlight() {
		l.flushLog(" → superseded by "+string(ev.Kind), &out)
	}
	out = l.endRun(out)
	out = l.cancelBackoff(out)
	l.st.Run++
	l.st.Reason = ev.Kind
	l.st.Backoff = 0
	l.from = 0
	l.start = 1
	if l.cfg.breakRule == BreakEventRung {
		switch {
		case ev.Rung > 0:
			l.start = ev.Rung
		case ev.Kind == EventBackoff && l.lastStart > 0:
			l.start = l.lastStart
		}
		if l.start > len(l.cfg.Rungs) {
			l.start = len(l.cfg.Rungs)
		}
	}
	l.lastStart = l.start
	l.st.Verified = l.start - 1
	l.segs = l.segs[:0]
	l.live = true
	return l.issue(PhaseChecking, OpCheck, l.start, out)
}

func (l *Ladder) issue(ph Phase, op Op, rung int, out []Action) []Action {
	l.st.Phase, l.op, l.st.Rung = ph, op, rung
	d := l.deadline(rung, op)
	if op == OpCheck {
		out = append(out, SetState{l.st}, Check{Run: l.st.Run, Rung: rung, Deadline: d})
	} else {
		out = append(out, SetState{l.st}, Rebuild{Run: l.st.Run, Rung: rung, Deadline: d})
	}
	return out
}

func (l *Ladder) result(run RunID, rung int, op Op, ok bool, detail string, took time.Duration, out []Action) []Action {
	if !l.inFlight() {
		return out
	}
	if run != l.st.Run || rung != l.st.Rung || op != l.op {
		if l.cfg.breakRule != BreakStaleResults || rung != l.st.Rung {
			return out // a stale answer (older run) or not what is pending
		}
		op = l.op // broken: trusted as the pending operation's answer
	}
	name := l.cfg.Rungs[rung-1].Name
	seg := fmt.Sprintf("%d %s ok %s", rung, name, fmtDur(took))
	if !ok {
		seg = fmt.Sprintf("%d %s FAIL %s", rung, name, strings.TrimSpace(detail))
	}
	l.segs = append(l.segs, seg)
	n := len(l.cfg.Rungs)

	if op == OpCheck {
		if ok {
			l.st.Verified = rung
			if l.cfg.breakRule == BreakCoverEarly && rung >= 3 && l.st.Cover.Up {
				l.st.Cover = Cover{}
			}
			if rung == n {
				return l.running(out)
			}
			return l.issue(PhaseChecking, OpCheck, rung+1, out)
		}
		// First failed check: rebuild this rung and every rung above.
		if l.cfg.breakRule == BreakRestartGuard {
			if l.guard[rung] {
				l.flushLog(" → not rebuilding again", &out)
				out = l.endRun(out)
				l.st.Phase, l.st.Rung = phaseStuck, 0
				return append(out, SetState{l.st})
			}
			l.guard[rung] = true
		}
		l.flushLog(fmt.Sprintf(" → rebuild %d–%d", rung, n), &out)
		l.from = rung
		l.raiseCover(rung)
		return l.issue(PhaseRebuilding, OpRebuild, rung, out)
	}

	// Rebuild.
	if !ok {
		l.st.Failures++
		d := l.cfg.Backoff.Delay(l.st.Failures)
		if l.cfg.breakRule == BreakPageRebuildNoBackoff && rung > 3 {
			d = 0 // broken: the page retries at once, on its own
		}
		l.flushLog(fmt.Sprintf(" → back-off %s", fmtDur(d)), &out)
		out = l.endRun(out)
		l.bseq++
		l.st.Phase, l.st.Rung, l.st.Backoff = PhaseBackoff, 0, d
		l.raiseCover(rung)
		return append(out, SetState{l.st}, ScheduleBackoff{Seq: l.bseq, D: d})
	}
	l.st.Verified = rung
	if l.cfg.breakRule == BreakCoverEarly && rung >= 3 && l.st.Cover.Up {
		l.st.Cover = Cover{}
	}
	if rung == n {
		return l.running(out)
	}
	if l.cfg.breakRule == BreakNoRebuildAbove {
		// Broken: trust the rungs above and go back to checking them.
		l.from = 0
		return l.issue(PhaseChecking, OpCheck, rung+1, out)
	}
	if l.st.Cover.Up {
		l.st.Cover.Text = l.cfg.Rungs[rung].Cover
	}
	return l.issue(PhaseRebuilding, OpRebuild, rung+1, out)
}

// raiseCover puts the cover up for a rebuild of rung; a raise from hidden
// waits CoverDelay so a quick rebuild shows nothing.
func (l *Ladder) raiseCover(rung int) {
	if l.cfg.breakRule == BreakCoverEarly && rung > 3 {
		return
	}
	text := l.cfg.Rungs[rung-1].Cover
	if l.st.Cover.Up {
		l.st.Cover.Text = text
		return
	}
	l.st.Cover = Cover{Up: true, Text: text, Delay: l.cfg.CoverDelay}
}

func (l *Ladder) running(out []Action) []Action {
	l.flushLog(" → running", &out)
	out = l.endRun(out)
	l.st.Phase, l.st.Rung, l.st.Failures = PhaseRunning, 0, 0
	l.st.Verified = len(l.cfg.Rungs)
	l.st.Cover = Cover{}
	l.guardReset()
	return append(out, SetState{l.st})
}

func (l *Ladder) guardReset() {
	// Under the restart-guard break the guard survives a recovery and resets
	// only on a new loss (Dropped), as the per-symptom guard of item 62 did.
	if l.cfg.breakRule != BreakRestartGuard {
		l.guard = map[int]bool{}
	}
}

// endRun cancels the context of the current run, once.
func (l *Ladder) endRun(out []Action) []Action {
	if l.live {
		l.live = false
		out = append(out, Cancel{l.st.Run})
	}
	return out
}

func (l *Ladder) cancelBackoff(out []Action) []Action {
	if l.bseq != 0 && l.st.Phase == PhaseBackoff {
		out = append(out, CancelBackoff{l.bseq})
	}
	l.bseq = 0
	return out
}

// flushLog writes the run's line so far: "ladder: run 41 (foreground) 1
// listener ok 1ms · 2 ssh ok 38ms · 3 remote FAIL timeout 3s → rebuild 3–5".
func (l *Ladder) flushLog(tail string, out *[]Action) {
	verb := ""
	if l.from > 0 && len(l.segs) > 0 {
		verb = "rebuilt "
	}
	line := fmt.Sprintf("ladder: run %d (%s)", l.st.Run, l.st.Reason)
	if len(l.segs) > 0 {
		line += " " + verb + strings.Join(l.segs, " · ")
	}
	line += tail
	l.segs = l.segs[:0]
	*out = append(*out, Log{line})
}

func fmtDur(d time.Duration) string {
	switch {
	case d <= 0:
		return "0ms"
	case d < time.Second:
		return fmt.Sprintf("%dms", d.Milliseconds())
	case d%time.Second == 0:
		return fmt.Sprintf("%ds", int(d/time.Second))
	default:
		return fmt.Sprintf("%.1fs", d.Seconds())
	}
}
