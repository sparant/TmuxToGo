package ladder

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"os"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

// The replay world: what each rung really is, on a fake clock. A replay
// script kills rungs, scripts faults and raises events; both harnesses (the
// pure machine, and the Runner with fake rungs) answer the ladder's checks
// and rebuilds from it.
//
//   - A check answers ok when its rung and every rung below are alive, or when
//     the rung is dead but "stale" (it still reports live: item 88's sockets on
//     a replaced tunnel). A dead "hang" rung never answers (a page that is not
//     there does not answer hello). The answer is taken when the check starts.
//   - A rebuild, when it completes, fails if a lower rung is dead, a failure is
//     scripted, or the rung is in an outage; otherwise the rung is alive. A
//     rebuild during which a rung at or below it was killed completes "ok" but
//     leaves the rung dead (it came up on the old path).
//   - A cancelled operation has no effect, unless it was scripted to ignore
//     cancellation, in which case it answers late with its old run id.

// Default latencies and specs by rung name.
var (
	checkLat   = map[string]time.Duration{"listener": time.Millisecond, "ssh": 40 * time.Millisecond, "remote": 60 * time.Millisecond, "page": 5 * time.Millisecond, "sockets": 30 * time.Millisecond, "view": 5 * time.Millisecond, "page-sockets": 30 * time.Millisecond}
	rebuildLat = map[string]time.Duration{"listener": 10 * time.Millisecond, "ssh": 400 * time.Millisecond, "remote": 300 * time.Millisecond, "page": 500 * time.Millisecond, "sockets": 100 * time.Millisecond, "view": 20 * time.Millisecond, "page-sockets": 100 * time.Millisecond}
)

// hostSpecs are the app's page rungs as the tests model them.
var hostSpecs = map[string]Spec{
	"page":    {Name: "page", CheckDeadline: time.Second, RebuildDeadline: 10 * time.Second, Cover: "Loading…"},
	"sockets": {Name: "sockets", CheckDeadline: 3 * time.Second, RebuildDeadline: 5 * time.Second, Cover: "Reconnecting the terminal…"},
	"view":    {Name: "view", CheckDeadline: time.Second, RebuildDeadline: 2 * time.Second, Cover: "Loading…"},
	// The desktop's rung 4 (item 225): the pages on the launcher socket.
	"page-sockets": PageSockets(),
}

// pageSilentMargin is how long before the rung's own deadline the desktop
// page-sockets rung stops waiting for a silent page and drops it (pkg/launch
// pages.go: pageWaitMargin).
const pageSilentMargin = 500 * time.Millisecond

func specsFor(names []string) []Spec {
	b := map[string]Spec{}
	for _, s := range Builtin() {
		b[s.Name] = s
	}
	for k, v := range hostSpecs {
		b[k] = v
	}
	out := make([]Spec, len(names))
	for i, n := range names {
		s, ok := b[n]
		if !ok {
			panic("unknown rung " + n)
		}
		out[i] = s
	}
	return out
}

type slowSpec struct {
	lat    time.Duration
	ignore bool
}

type wkey struct {
	op   Op
	rung int
}

type wop struct {
	run           RunID
	rung          int
	op            Op
	ctx           context.Context // nil in the pure harness
	ignoresCancel bool
	checkOK       bool
	epoch         int
	done          bool
	cancelled     bool
	deliver       func(ok bool, detail string)
}

type world struct {
	mu       sync.Mutex
	clk      *fakeClock
	names    []string
	alive    []bool // index 1..n
	stale    []bool
	hang     []bool
	gone     []bool // a desktop page that froze: registered, never answers (page-sockets)
	tries    []int  // rebuilds started per rung
	failNext []int
	outage   []time.Duration
	epoch    []int
	slow     map[wkey]slowSpec
	hangNext map[wkey]int
	blocked  []*wop
	rebuilt  []int

	// Live feeds (task 4.7, item 137): one key per window. The feed rung's
	// rebuild (view when the replay has it, else sockets) re-applies every
	// feed; each key has at most one refresh in flight (Flight), a newer
	// run's refresh supersedes an older one's, and a refresh counts only
	// if its sockets lived through it. Losing the feed rung (or one below)
	// loses every subscription.
	feeds    []string
	feedRung int
	feedLat  time.Duration
	flight   Flight[string]
	inflight map[string]*capture
	captures map[string]int // refreshes in flight per key
	subs     map[string]int // subscriptions per key
	brk      Rule
	feedViol []string
}

// capture is one feed refresh in flight.
type capture struct {
	run       RunID
	key       string
	epoch     int
	cancelled bool
}

// defaultFeedLat is how long a feed refresh takes unless `slow feed` says.
const defaultFeedLat = 200 * time.Millisecond

// setFeeds declares the replay's feeds, all subscribed at the start.
func (w *world) setFeeds(keys []string, rule Rule) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.feeds, w.brk, w.feedLat = keys, rule, defaultFeedLat
	w.inflight, w.captures, w.subs = map[string]*capture{}, map[string]int{}, map[string]int{}
	for i, n := range w.names {
		if n == "sockets" && w.feedRung == 0 {
			w.feedRung = i + 1
		}
		if n == "view" {
			w.feedRung = i + 1
		}
	}
	for _, k := range keys {
		w.subs[k] = 1
	}
}

// refreshFeeds re-applies every feed for run (w.mu held).
func (w *world) refreshFeeds(run RunID) {
	for _, k := range w.feeds {
		if w.brk != BreakNoFeedFlight {
			sup, ok := w.flight.Begin(k, run)
			if !ok {
				continue // an older run: the key is a newer run's
			}
			if old := w.inflight[k]; old != nil && sup != 0 {
				old.cancelled = true // superseded: its answer is dropped
				w.captures[k]--
			}
		}
		c := &capture{run: run, key: k, epoch: w.epochBelow(w.feedRung)}
		w.inflight[k] = c
		w.captures[k]++
		if w.captures[k] > 1 {
			w.feedViol = append(w.feedViol, fmt.Sprintf("%s: %d refreshes of feed %s in flight (run %d)", fmtAt(w.clk), w.captures[k], k, run))
		}
		w.clk.AfterFunc(w.feedLat, func() { w.finishCapture(c) })
	}
}

func (w *world) finishCapture(c *capture) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if c.cancelled {
		return
	}
	w.captures[c.key]--
	if w.inflight[c.key] == c {
		delete(w.inflight, c.key)
	}
	counts := w.brk == BreakNoFeedFlight || w.flight.Finish(c.key, c.run)
	if !counts || w.epochBelow(w.feedRung) != c.epoch {
		return // superseded, or its sockets died under it
	}
	if w.brk == BreakNoFeedFlight {
		w.subs[c.key]++
	} else {
		w.subs[c.key] = 1 // a refresh replaces the subscription
	}
}

// feedViolations checks every feed has exactly one subscription at the end.
func (w *world) feedViolations() []string {
	w.mu.Lock()
	defer w.mu.Unlock()
	out := append([]string(nil), w.feedViol...)
	for _, k := range w.feeds {
		switch n := w.subs[k]; {
		case n == 0:
			out = append(out, fmt.Sprintf("end: feed %s stopped (no subscription)", k))
		case n > 1:
			out = append(out, fmt.Sprintf("end: feed %s doubled (%d subscriptions)", k, n))
		}
	}
	return out
}

func newWorld(clk *fakeClock, names []string) *world {
	n := len(names)
	w := &world{clk: clk, names: names, alive: make([]bool, n+1), stale: make([]bool, n+1), hang: make([]bool, n+1),
		gone: make([]bool, n+1), tries: make([]int, n+1), failNext: make([]int, n+1), outage: make([]time.Duration, n+1), epoch: make([]int, n+1),
		slow: map[wkey]slowSpec{}, hangNext: map[wkey]int{}}
	for i := 1; i <= n; i++ {
		w.alive[i] = true
	}
	return w
}

// spec returns rung r's deadline for op.
func (w *world) spec(r int, op Op) time.Duration {
	s := specsFor([]string{w.names[r-1]})[0]
	if op == OpRebuild {
		return s.RebuildDeadline
	}
	return s.CheckDeadline
}

func (w *world) lowerAlive(r int) bool {
	for i := 1; i < r; i++ {
		if !w.alive[i] {
			return false
		}
	}
	return true
}

func (w *world) epochBelow(r int) int {
	s := 0
	for i := 1; i <= r; i++ {
		s += w.epoch[i]
	}
	return s
}

// allAlive reports whether rungs 1..k are really alive.
func (w *world) allAlive(k int) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.lowerAlive(k + 1)
}

func (w *world) start(run RunID, rung int, op Op, ctx context.Context, deliver func(bool, string)) *wop {
	w.mu.Lock()
	o := &wop{run: run, rung: rung, op: op, ctx: ctx, deliver: deliver}
	name := w.names[rung-1]
	lat := checkLat[name]
	if op == OpRebuild {
		lat = rebuildLat[name]
	}
	k := wkey{op, rung}
	if s, ok := w.slow[k]; ok {
		lat, o.ignoresCancel = s.lat, s.ignore
		delete(w.slow, k)
	}
	hangs := false
	if w.hangNext[k] > 0 {
		w.hangNext[k]--
		hangs = true
	}
	if op == OpRebuild {
		w.tries[rung]++
	}
	if op == OpCheck {
		o.checkOK = (w.alive[rung] && w.lowerAlive(rung)) || (w.stale[rung] && !w.alive[rung])
		if !w.alive[rung] && !w.stale[rung] && w.hang[rung] {
			hangs = true
		}
	}
	if w.gone[rung] {
		// The desktop page-sockets rung with a frozen tab registered: it waits
		// for the page until just before its own deadline, then drops it from
		// the registry and answers for the pages left (none: ok). Broken, the
		// silent page fails the rung: the operation never answers.
		if w.brk == BreakSilentPageFailsRung {
			hangs = true
		} else {
			lat = w.spec(rung, op) - pageSilentMargin
			if op == OpCheck {
				o.checkOK = w.lowerAlive(rung)
			}
		}
	}
	o.epoch = w.epochBelow(rung)
	// Arm the completion before the op is visible as waiting, so the
	// harness never advances the clock past an op still being started.
	if !hangs {
		w.clk.AfterFunc(lat, func() { w.complete(o) })
	}
	w.blocked = append(w.blocked, o)
	w.mu.Unlock()
	return o
}

func (w *world) remove(o *wop) {
	for i, x := range w.blocked {
		if x == o {
			w.blocked = append(w.blocked[:i], w.blocked[i+1:]...)
			return
		}
	}
}

func (w *world) complete(o *wop) {
	w.mu.Lock()
	if o.done || o.cancelled || (o.ctx != nil && o.ctx.Err() != nil && !o.ignoresCancel) {
		w.mu.Unlock()
		return
	}
	o.done = true
	w.remove(o)
	ok, detail := o.checkOK, ""
	if o.op == OpCheck {
		if w.gone[o.rung] && ok {
			w.gone[o.rung], w.alive[o.rung] = false, true // dropped: no pages left
		}
		if !ok {
			detail = "refused"
		}
	} else {
		r := o.rung
		switch {
		case w.failNext[r] > 0:
			w.failNext[r]--
			ok, detail = false, "scripted failure"
		case w.clk.Since() < w.outage[r]:
			ok, detail = false, "unreachable"
		case !w.lowerAlive(r):
			ok, detail = false, "refused (a lower rung is dead)"
		default:
			ok = true
			w.gone[r] = false // a silent page was dropped from the registry
			if w.epochBelow(r) == o.epoch {
				w.alive[r], w.stale[r] = true, false
				w.rebuilt = append(w.rebuilt, r)
				if r == w.feedRung && len(w.feeds) > 0 {
					w.refreshFeeds(o.run)
				}
			} // else doomed: came up on the old path, stays dead
		}
	}
	w.mu.Unlock()
	o.deliver(ok, detail)
}

// cancelRun cancels a run's operations (pure harness) and returns those that
// honour cancellation; their callers answer "cancelled" at once.
func (w *world) cancelRun(run RunID) []*wop {
	w.mu.Lock()
	defer w.mu.Unlock()
	var out []*wop
	for _, o := range append([]*wop(nil), w.blocked...) {
		if o.run == run && !o.ignoresCancel {
			o.cancelled = true
			w.remove(o)
			out = append(out, o)
		}
	}
	return out
}

// waiting counts operations that only fake time can move on.
func (w *world) waiting() int {
	w.mu.Lock()
	defer w.mu.Unlock()
	n := 0
	for _, o := range w.blocked {
		if o.ignoresCancel || o.ctx == nil || o.ctx.Err() == nil {
			n++
		}
	}
	return n
}

// fakeRung is a Rung answered by the world (runner harness).
type fakeRung struct {
	w    *world
	i    int
	spec Spec
}

func (f fakeRung) Spec() Spec { return f.spec }
func (f fakeRung) Check(ctx context.Context, run RunID) error {
	return f.w.wait(ctx, run, f.i, OpCheck)
}
func (f fakeRung) Rebuild(ctx context.Context, run RunID) error {
	return f.w.wait(ctx, run, f.i, OpRebuild)
}

type wres struct {
	ok     bool
	detail string
}

func (w *world) wait(ctx context.Context, run RunID, rung int, op Op) error {
	ch := make(chan wres, 1)
	o := w.start(run, rung, op, ctx, func(ok bool, d string) { ch <- wres{ok, d} })
	var r wres
	if o.ignoresCancel {
		r = <-ch
	} else {
		select {
		case r = <-ch:
		case <-ctx.Done():
			w.mu.Lock()
			o.cancelled = true
			w.remove(o)
			w.mu.Unlock()
			return ctx.Err()
		}
	}
	if !r.ok {
		return errors.New(r.detail)
	}
	return nil
}

// ---- replay scripts ----

type step struct {
	at   time.Duration
	args []string
	line int
}

type script struct {
	file, name, source, why string
	brk                     Rule
	rungs                   []string
	feeds                   []string
	steps                   []step
	end                     time.Duration
}

func parseScript(path string) (*script, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	sc := &script{file: path}
	s := bufio.NewScanner(f)
	ln := 0
	for s.Scan() {
		ln++
		line := s.Text()
		if i := strings.Index(line, "#"); i >= 0 {
			line = line[:i]
		}
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		if k, v, ok := strings.Cut(line, ":"); ok && !strings.Contains(k, " ") {
			v = strings.TrimSpace(v)
			switch k {
			case "name":
				sc.name = v
			case "source":
				sc.source = v
			case "why":
				sc.why = v
			case "break":
				sc.brk = Rule(v)
			case "rungs":
				sc.rungs = strings.Fields(v)
			case "feeds":
				sc.feeds = strings.Fields(v)
			default:
				return nil, fmt.Errorf("%s:%d: unknown header %q", path, ln, k)
			}
			continue
		}
		fs := strings.Fields(line)
		switch fs[0] {
		case "at":
			if len(fs) < 3 {
				return nil, fmt.Errorf("%s:%d: at <time> <command>", path, ln)
			}
			d, err := time.ParseDuration(fs[1])
			if err != nil {
				return nil, fmt.Errorf("%s:%d: %v", path, ln, err)
			}
			sc.steps = append(sc.steps, step{at: d, args: fs[2:], line: ln})
		case "end":
			d, err := time.ParseDuration(fs[1])
			if err != nil {
				return nil, fmt.Errorf("%s:%d: %v", path, ln, err)
			}
			sc.end = d
		default:
			return nil, fmt.Errorf("%s:%d: unknown line %q", path, ln, line)
		}
	}
	if sc.name == "" || len(sc.rungs) == 0 || sc.end == 0 || sc.brk == "" || sc.source == "" {
		return nil, fmt.Errorf("%s: needs name, source, break, rungs and end", path)
	}
	known := false
	for _, r := range Rules {
		known = known || r == sc.brk
	}
	if !known {
		return nil, fmt.Errorf("%s: unknown break rule %q", path, sc.brk)
	}
	return sc, s.Err()
}

// harness is what a replay drives: the pure machine or the Runner.
type harness interface {
	event(Event)
	state() State
	quiesce()
}

// observer checks the invariants on every state the ladder reports:
// entering Running needs every rung really alive; hiding the cover needs
// rungs 1–4 (or all, if fewer) really alive.
type observer struct {
	w          *world
	clk        *fakeClock
	prev       State
	violations []string
	logs       []string
}

func (o *observer) onState(st State) {
	n := len(o.w.names)
	if st.Phase == PhaseRunning && o.prev.Phase != PhaseRunning && !o.w.allAlive(n) {
		o.violations = append(o.violations, fmt.Sprintf("%s: run %d entered running with a dead rung %s", fmtAt(o.clk), st.Run, o.w.dump()))
	}
	k := 4
	if n < k {
		k = n
	}
	if o.prev.Cover.Up && !st.Cover.Up && !o.w.allAlive(k) {
		o.violations = append(o.violations, fmt.Sprintf("%s: run %d hid the cover over a dead rung %s", fmtAt(o.clk), st.Run, o.w.dump()))
	}
	o.prev = st
}

func (o *observer) onLog(s string) { o.logs = append(o.logs, fmtAt(o.clk)+" "+s) }

func fmtAt(c *fakeClock) string { return "t=" + c.Since().String() }

func (w *world) dump() string {
	w.mu.Lock()
	defer w.mu.Unlock()
	var b strings.Builder
	for i, n := range w.names {
		st := "alive"
		if !w.alive[i+1] {
			st = "dead"
		}
		fmt.Fprintf(&b, " %d %s %s", i+1, n, st)
	}
	return "[" + strings.TrimSpace(b.String()) + "]"
}

// pureHarness drives the Ladder directly; every effect goes through the fake clock.
type pureHarness struct {
	m   *Ladder
	clk *fakeClock
	w   *world
	obs *observer
}

func (h *pureHarness) event(ev Event) { h.feed(ev) }
func (h *pureHarness) state() State   { return h.m.State() }
func (h *pureHarness) quiesce()       {}

func (h *pureHarness) feed(in Input) {
	for _, a := range h.m.Step(in) {
		h.do(a)
	}
}

func (h *pureHarness) do(a Action) {
	switch a := a.(type) {
	case Check:
		h.op(a.Run, a.Rung, OpCheck, a.Deadline)
	case Rebuild:
		h.op(a.Run, a.Rung, OpRebuild, a.Deadline)
	case Cancel:
		for _, o := range h.w.cancelRun(a.Run) {
			o := o
			h.clk.AfterFunc(0, func() { h.result(o.run, o.rung, o.op, false, "cancelled", 0) })
		}
	case ScheduleBackoff:
		seq := a.Seq
		h.clk.AfterFunc(a.D, func() { h.feed(BackoffDone{seq}) })
	case SetState:
		h.obs.onState(a.State)
	case Log:
		h.obs.onLog(a.Line)
	}
}

func (h *pureHarness) op(run RunID, rung int, op Op, deadline time.Duration) {
	start := h.clk.Since()
	h.w.start(run, rung, op, nil, func(ok bool, d string) { h.result(run, rung, op, ok, d, h.clk.Since()-start) })
	if deadline > 0 {
		h.clk.AfterFunc(deadline, func() { h.feed(Deadline{run, rung, op}) })
	}
}

func (h *pureHarness) result(run RunID, rung int, op Op, ok bool, d string, took time.Duration) {
	if op == OpCheck {
		h.feed(CheckResult{Run: run, Rung: rung, OK: ok, Detail: d, Took: took})
	} else {
		h.feed(RebuildResult{Run: run, Rung: rung, OK: ok, Detail: d, Took: took})
	}
}

// runnerHarness drives the Runner with fake rungs on the fake clock.
type runnerHarness struct {
	r *Runner
	w *world
}

func (h *runnerHarness) event(ev Event) { h.r.Event(ev); h.quiesce() }
func (h *runnerHarness) state() State   { return h.r.State() }

// quiesce returns once every goroutine the Runner started is finished or
// waiting on fake time.
func (h *runnerHarness) quiesce() {
	for i := 0; ; i++ {
		r := h.r
		r.mu.Lock()
		idle := !r.draining && len(r.queue) == 0 && !r.delivering && len(r.outbox) == 0
		lw := 0
		for w := range r.waiters {
			if w.stuck() {
				lw++
			}
		}
		s, f := r.spawned, r.finished
		r.mu.Unlock()
		if idle && s == f+h.w.waiting()+lw {
			return
		}
		if i > 50_000_000 {
			panic("runner harness never went quiet")
		}
		runtime.Gosched()
	}
}

func parseRungs(args []string, n int) ([]int, []string, error) {
	var rs []int
	var flags []string
	for _, a := range args {
		if a == "all" {
			for i := 1; i <= n; i++ {
				rs = append(rs, i)
			}
			continue
		}
		if v, err := strconv.Atoi(a); err == nil {
			if v < 1 || v > n {
				return nil, nil, fmt.Errorf("rung %d out of range", v)
			}
			rs = append(rs, v)
			continue
		}
		flags = append(flags, a)
	}
	return rs, flags, nil
}

func parseOp(s string) (Op, error) {
	switch s {
	case "check":
		return OpCheck, nil
	case "rebuild":
		return OpRebuild, nil
	}
	return 0, fmt.Errorf("unknown op %q", s)
}

// apply runs one script command at its time.
func (sc *script) apply(st step, h harness, w *world, obs *observer) error {
	a := st.args
	n := len(sc.rungs)
	bad := func(err error) error { return fmt.Errorf("%s:%d: %v", sc.file, st.line, err) }
	switch a[0] {
	case "event":
		ev := Event{Kind: EventKind(a[1])}
		if len(a) > 2 {
			v, err := strconv.Atoi(a[2])
			if err != nil {
				return bad(err)
			}
			ev.Rung = v
		}
		h.event(ev)
	case "kill", "up":
		rs, flags, err := parseRungs(a[1:], n)
		if err != nil {
			return bad(err)
		}
		w.mu.Lock()
		for _, r := range rs {
			if a[0] == "up" {
				w.alive[r], w.stale[r], w.hang[r] = true, false, false
				continue
			}
			w.alive[r] = false
			w.epoch[r]++
			if r <= w.feedRung {
				for k := range w.subs {
					w.subs[k] = 0 // the sockets went, and the feeds with them
				}
			}
			for _, f := range flags {
				switch f {
				case "stale":
					w.stale[r] = true
				case "hang":
					w.hang[r] = true
				case "gone":
					w.gone[r] = true
				default:
					w.mu.Unlock()
					return bad(fmt.Errorf("unknown flag %q", f))
				}
			}
		}
		w.mu.Unlock()
	case "slow": // slow <op> <rung> <latency> [ignores-cancel] | slow feed <latency>
		if a[1] == "feed" {
			d, err := time.ParseDuration(a[2])
			if err != nil {
				return bad(err)
			}
			w.mu.Lock()
			w.feedLat = d
			w.mu.Unlock()
			break
		}
		op, err := parseOp(a[1])
		if err != nil {
			return bad(err)
		}
		r, _ := strconv.Atoi(a[2])
		d, err := time.ParseDuration(a[3])
		if err != nil {
			return bad(err)
		}
		w.mu.Lock()
		w.slow[wkey{op, r}] = slowSpec{lat: d, ignore: len(a) > 4 && a[4] == "ignores-cancel"}
		w.mu.Unlock()
	case "hang": // hang <op> <rung>: the next such operation never answers
		op, err := parseOp(a[1])
		if err != nil {
			return bad(err)
		}
		r, _ := strconv.Atoi(a[2])
		w.mu.Lock()
		w.hangNext[wkey{op, r}]++
		w.mu.Unlock()
	case "fail": // fail rebuild <rung> [xN]
		r, _ := strconv.Atoi(a[2])
		times := 1
		if len(a) > 3 {
			times, _ = strconv.Atoi(strings.TrimPrefix(a[3], "x"))
		}
		w.mu.Lock()
		w.failNext[r] += times
		w.mu.Unlock()
	case "outage": // outage <rung> until <time>
		r, _ := strconv.Atoi(a[1])
		d, err := time.ParseDuration(a[3])
		if err != nil {
			return bad(err)
		}
		w.mu.Lock()
		w.outage[r] = d
		w.mu.Unlock()
	case "expect": // expect running | expect rebuilds <rung> at-most <n>
		if a[1] == "rebuilds" {
			if len(a) != 5 || a[3] != "at-most" {
				return bad(fmt.Errorf("expect rebuilds <rung> at-most <n>"))
			}
			r, err1 := strconv.Atoi(a[2])
			max, err2 := strconv.Atoi(a[4])
			if err1 != nil || err2 != nil || r < 1 || r > n {
				return bad(fmt.Errorf("expect rebuilds <rung> at-most <n>"))
			}
			w.mu.Lock()
			got := w.tries[r]
			w.mu.Unlock()
			if got > max {
				obs.violations = append(obs.violations, fmt.Sprintf("t=%s: rung %d rebuilt %d times, at most %d expected (a tight loop, no back-off)", st.at, r, got, max))
			}
			break
		}
		if a[1] != "running" {
			return bad(fmt.Errorf("unknown expectation %q", a[1]))
		}
		if s := h.state(); s.Phase != PhaseRunning || !w.allAlive(n) {
			obs.violations = append(obs.violations, fmt.Sprintf("t=%s: expected running with every rung alive, got %s (rung %d) %s", st.at, s.Phase, s.Rung, w.dump()))
		}
	default:
		return bad(fmt.Errorf("unknown command %q", a[0]))
	}
	return nil
}

// runReplay plays a script against the pure machine (runner false) or the
// Runner, with rule broken (or none), and returns what went wrong.
func runReplay(sc *script, useRunner bool, rule Rule) (violations []string, logs []string, err error) {
	clk := newFakeClock()
	w := newWorld(clk, sc.rungs)
	w.setFeeds(sc.feeds, rule)
	obs := &observer{w: w, clk: clk}
	specs := specsFor(sc.rungs)
	var h harness
	if useRunner {
		rungs := make([]Rung, len(specs))
		for i, s := range specs {
			rungs[i] = fakeRung{w: w, i: i + 1, spec: s}
		}
		r := NewRunner(RunnerConfig{Rungs: rungs, Clock: clk, OnState: obs.onState, OnLog: obs.onLog, breakRule: rule})
		rh := &runnerHarness{r: r, w: w}
		clk.settle = rh.quiesce
		h = rh
	} else {
		h = &pureHarness{m: New(Config{Rungs: specs, breakRule: rule}), clk: clk, w: w, obs: obs}
	}
	var stepErr error
	for _, st := range sc.steps {
		st := st
		clk.AdvanceTo(epoch.Add(st.at)) // fire everything due before this step
		if e := sc.apply(st, h, w, obs); e != nil && stepErr == nil {
			stepErr = e
		}
		h.quiesce()
	}
	clk.AdvanceTo(epoch.Add(sc.end))
	if stepErr != nil {
		return nil, obs.logs, stepErr
	}
	s := h.state()
	n := len(sc.rungs)
	if s.Phase != PhaseRunning {
		obs.violations = append(obs.violations, fmt.Sprintf("end t=%s: ladder %s at rung %d, not running %s", sc.end, s.Phase, s.Rung, w.dump()))
	} else if !w.allAlive(n) {
		obs.violations = append(obs.violations, fmt.Sprintf("end t=%s: running over a dead rung %s", sc.end, w.dump()))
	}
	if s.Cover.Up {
		obs.violations = append(obs.violations, fmt.Sprintf("end t=%s: cover still up (%q)", sc.end, s.Cover.Text))
	}
	if s.Verified != n {
		obs.violations = append(obs.violations, fmt.Sprintf("end t=%s: verified %d of %d rungs", sc.end, s.Verified, n))
	}
	obs.violations = append(obs.violations, w.feedViolations()...)
	return obs.violations, obs.logs, nil
}
