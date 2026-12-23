package ladder

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"
)

var five = []string{"listener", "ssh", "remote", "page", "sockets"}

func newFive() *Ladder { return New(Config{Rungs: specsFor(five)}) }

// opsOf names the operations in acts: "check 1", "rebuild 2", "cancel 1",
// "backoff 1s", "unbackoff".
func opsOf(acts []Action) []string {
	var out []string
	for _, a := range acts {
		switch a := a.(type) {
		case Check:
			out = append(out, fmt.Sprintf("check %d", a.Rung))
		case Rebuild:
			out = append(out, fmt.Sprintf("rebuild %d", a.Rung))
		case Cancel:
			out = append(out, fmt.Sprintf("cancel %d", a.Run))
		case ScheduleBackoff:
			out = append(out, "backoff "+fmtDur(a.D))
		case CancelBackoff:
			out = append(out, "unbackoff")
		}
	}
	return out
}

// drive answers every check and rebuild the actions ask for, in order, until
// none is left; fail says which answers are failures. It returns every action.
func drive(l *Ladder, acts []Action, fail func(op Op, rung int) bool) []Action {
	all := append([]Action(nil), acts...)
	for i := 0; i < len(all); i++ {
		var next []Action
		switch a := all[i].(type) {
		case Check:
			next = l.Step(CheckResult{Run: a.Run, Rung: a.Rung, OK: !fail(OpCheck, a.Rung), Detail: "refused", Took: time.Millisecond})
		case Rebuild:
			next = l.Step(RebuildResult{Run: a.Run, Rung: a.Rung, OK: !fail(OpRebuild, a.Rung), Detail: "refused", Took: 10 * time.Millisecond})
		}
		all = append(all, next...)
	}
	return all
}

func none(Op, int) bool { return false }

// running returns a ladder that has verified every rung once.
func running(t *testing.T) *Ladder {
	t.Helper()
	l := newFive()
	drive(l, l.Step(Event{Kind: EventStart}), none)
	if l.State().Phase != PhaseRunning {
		t.Fatalf("not running: %+v", l.State())
	}
	return l
}

func firstCheck(acts []Action) (Check, bool) {
	for _, a := range acts {
		if c, ok := a.(Check); ok {
			return c, true
		}
	}
	return Check{}, false
}

func TestEveryEventStartsAtRungOne(t *testing.T) {
	kinds := []EventKind{EventStart, EventForeground, EventNetwork, EventDropped, EventSocketClosed, EventNavFailed, EventRetry, EventWake}
	for _, k := range kinds {
		for _, rung := range []int{0, 2, 3, 5} {
			// From running.
			l := running(t)
			acts := l.Step(Event{Kind: k, Rung: rung})
			c, ok := firstCheck(acts)
			if !ok || c.Rung != 1 || c.Run != 2 {
				t.Errorf("%s(%d) from running: %v, want check 1 of run 2", k, rung, opsOf(acts))
			}
			// From the middle of a run (checking rung 3).
			l = running(t)
			acts = l.Step(Event{Kind: EventForeground})
			acts = l.Step(CheckResult{Run: 2, Rung: 1, OK: true})
			acts = l.Step(CheckResult{Run: 2, Rung: 2, OK: true})
			if got := opsOf(acts); !reflect.DeepEqual(got, []string{"check 3"}) {
				t.Fatalf("setup: %v", got)
			}
			acts = l.Step(Event{Kind: k, Rung: rung})
			if got := opsOf(acts); !reflect.DeepEqual(got, []string{"cancel 2", "check 1"}) {
				t.Errorf("%s(%d) mid-run: %v, want cancel 2, check 1", k, rung, got)
			}
			// From a back-off.
			l = running(t)
			drive(l, l.Step(Event{Kind: EventNetwork}), func(op Op, r int) bool { return r == 2 })
			if l.State().Phase != PhaseBackoff {
				t.Fatalf("setup: %v", l.State().Phase)
			}
			acts = l.Step(Event{Kind: k, Rung: rung})
			if got := opsOf(acts); !reflect.DeepEqual(got, []string{"unbackoff", "check 1"}) {
				t.Errorf("%s(%d) in back-off: %v, want unbackoff, check 1", k, rung, got)
			}
		}
	}
}

func TestStaleAnswerFromAnOldRunIsDropped(t *testing.T) {
	l := running(t)
	l.Step(Event{Kind: EventForeground}) // run 2, check 1 pending
	l.Step(Event{Kind: EventNetwork})    // run 3, check 1 pending
	for _, in := range []Input{
		CheckResult{Run: 2, Rung: 1, OK: false},
		CheckResult{Run: 2, Rung: 1, OK: true},
		RebuildResult{Run: 2, Rung: 1, OK: true},
		Deadline{Run: 2, Rung: 1, Op: OpCheck},
		CheckResult{Run: 3, Rung: 2, OK: true}, // not what is pending
		RebuildResult{Run: 3, Rung: 1, OK: true},
	} {
		if acts := l.Step(in); len(acts) != 0 {
			t.Errorf("%#v: got %v, want nothing", in, opsOf(acts))
		}
	}
	if s := l.State(); s.Run != 3 || s.Phase != PhaseChecking || s.Rung != 1 {
		t.Errorf("state %+v", s)
	}
	if got := opsOf(l.Step(CheckResult{Run: 3, Rung: 1, OK: true})); !reflect.DeepEqual(got, []string{"check 2"}) {
		t.Errorf("run 3's own answer: %v", got)
	}
}

func TestAMissingAnswerFailsAtTheDeadline(t *testing.T) {
	l := running(t)
	acts := l.Step(Event{Kind: EventForeground})
	c, _ := firstCheck(acts)
	if c.Deadline != time.Second {
		t.Errorf("listener check deadline %s, want 1s", c.Deadline)
	}
	l.Step(CheckResult{Run: 2, Rung: 1, OK: true})
	acts = l.Step(Deadline{Run: 2, Rung: 2, Op: OpCheck}) // the ssh check never answered
	if got := opsOf(acts); !reflect.DeepEqual(got, []string{"rebuild 2"}) {
		t.Fatalf("after the ssh check's deadline: %v, want rebuild 2", got)
	}
	var rb Rebuild
	for _, a := range acts {
		if r, ok := a.(Rebuild); ok {
			rb = r
		}
	}
	if rb.Deadline != 15*time.Second {
		t.Errorf("ssh rebuild deadline %s, want 15s", rb.Deadline)
	}
	// The late answer is dropped.
	if acts := l.Step(CheckResult{Run: 2, Rung: 2, OK: true}); len(acts) != 0 {
		t.Errorf("late answer: %v", opsOf(acts))
	}
	// A rebuild that never answers fails too, and backs off.
	acts = l.Step(Deadline{Run: 2, Rung: 2, Op: OpRebuild})
	if got := opsOf(acts); !reflect.DeepEqual(got, []string{"cancel 2", "backoff 1s"}) {
		t.Errorf("after the ssh rebuild's deadline: %v", got)
	}
}

func TestNothingAboveTheFailedRungIsChecked(t *testing.T) {
	for failed := 1; failed <= 5; failed++ {
		l := running(t)
		all := drive(l, l.Step(Event{Kind: EventForeground}), func(op Op, r int) bool { return op == OpCheck && r == failed })
		var want []string
		for r := 1; r <= failed; r++ {
			want = append(want, fmt.Sprintf("check %d", r))
		}
		for r := failed; r <= 5; r++ {
			want = append(want, fmt.Sprintf("rebuild %d", r))
		}
		want = append(want, "cancel 2")
		if got := opsOf(all); !reflect.DeepEqual(got, want) {
			t.Errorf("check %d fails: %v, want %v", failed, got, want)
		}
		if l.State().Phase != PhaseRunning {
			t.Errorf("check %d fails: ends %s", failed, l.State().Phase)
		}
	}
}

func states(acts []Action) []State {
	var out []State
	for _, a := range acts {
		if s, ok := a.(SetState); ok {
			out = append(out, s.State)
		}
	}
	return out
}

func TestTheCoverStaysUpWhileRungsOneToFourAreUnverified(t *testing.T) {
	l := newFive()
	if !l.State().Cover.Up {
		t.Fatal("a new ladder's cover is down")
	}
	// First connect, with the page rebuilt: up in every state until running.
	all := drive(l, l.Step(Event{Kind: EventStart}), func(op Op, r int) bool { return op == OpCheck && r == 4 })
	for _, s := range states(all) {
		if s.Phase != PhaseRunning && !s.Cover.Up {
			t.Errorf("cover down in %s at rung %d, verified %d", s.Phase, s.Rung, s.Verified)
		}
		if !s.Cover.Up && s.Verified < 4 {
			t.Errorf("cover down with %d verified", s.Verified)
		}
	}
	if l.State().Cover.Up {
		t.Error("cover still up when running")
	}
	// An alive run never raises it.
	for _, s := range states(drive(l, l.Step(Event{Kind: EventForeground}), none)) {
		if s.Cover.Up {
			t.Errorf("alive checks raised the cover: %+v", s)
		}
	}
	// A rebuild raises it after the delay, with the rung's text; it stays up
	// through a failed rebuild's back-off.
	acts := drive(l, l.Step(Event{Kind: EventNetwork}), func(op Op, r int) bool { return r == 2 })
	ss := states(acts)
	var raised *State
	for i := range ss {
		if ss[i].Cover.Up {
			raised = &ss[i]
			break
		}
	}
	if raised == nil || raised.Cover.Delay != 300*time.Millisecond || raised.Cover.Text != "Signing in…" {
		t.Fatalf("raise: %+v", raised)
	}
	if s := l.State(); s.Phase != PhaseBackoff || !s.Cover.Up {
		t.Errorf("back-off: %+v", s)
	}
	// The next run, still in a back-off story, keeps it up while checking.
	acts = l.Step(Event{Kind: EventForeground})
	for _, s := range states(acts) {
		if !s.Cover.Up {
			t.Errorf("cover dropped by an event during back-off: %+v", s)
		}
	}
}

func TestBackoffOnlyAfterAFailedRebuild(t *testing.T) {
	l := running(t)
	// A failed check alone never backs off.
	all := drive(l, l.Step(Event{Kind: EventForeground}), func(op Op, r int) bool { return op == OpCheck && r == 3 })
	for _, o := range opsOf(all) {
		if strings.HasPrefix(o, "backoff") {
			t.Fatalf("a failed check backed off: %v", opsOf(all))
		}
	}
	// Failed rebuilds: 1, 2, 4, 8, 16, 30, 30 s.
	failSSH := func(op Op, r int) bool { return r == 2 }
	acts := l.Step(Event{Kind: EventNetwork})
	var got []string
	var seq uint64
	for i := 0; i < 7; i++ {
		for _, a := range drive(l, acts, failSSH) {
			if b, ok := a.(ScheduleBackoff); ok {
				got = append(got, fmtDur(b.D))
				seq = b.Seq
			}
		}
		if s := l.State(); s.Phase != PhaseBackoff || s.Failures != i+1 {
			t.Fatalf("after failure %d: %+v", i+1, s)
		}
		acts = l.Step(BackoffDone{Seq: seq})
		if c, ok := firstCheck(acts); !ok || c.Rung != 1 {
			t.Fatalf("back-off end did not start a run at rung 1: %v", opsOf(acts))
		}
	}
	if want := []string{"1s", "2s", "4s", "8s", "16s", "30s", "30s"}; !reflect.DeepEqual(got, want) {
		t.Errorf("back-off %v, want %v", got, want)
	}
	// An event cancels the wait; the old wait's end is then ignored.
	drive(l, acts, failSSH)
	old := l.bseq
	acts = l.Step(Event{Kind: EventRetry})
	if got := opsOf(acts); !reflect.DeepEqual(got, []string{"unbackoff", "check 1"}) {
		t.Errorf("event in back-off: %v", got)
	}
	if acts := l.Step(BackoffDone{Seq: old}); len(acts) != 0 {
		t.Errorf("a cancelled wait's end did something: %v", opsOf(acts))
	}
	// Success resets the count.
	drive(l, acts, func(op Op, r int) bool { return op == OpCheck && r == 2 })
	if s := l.State(); s.Phase != PhaseRunning || s.Failures != 0 {
		t.Errorf("after recovery: %+v", s)
	}
	acts = drive(l, l.Step(Event{Kind: EventNetwork}), failSSH)
	for _, a := range acts {
		if b, ok := a.(ScheduleBackoff); ok && b.D != time.Second {
			t.Errorf("back-off after a recovery starts at %s, want 1s", b.D)
		}
	}
}

func logsOf(acts []Action) []string {
	var out []string
	for _, a := range acts {
		if g, ok := a.(Log); ok {
			out = append(out, g.Line)
		}
	}
	return out
}

func TestLogLines(t *testing.T) {
	l := running(t)
	acts := l.Step(Event{Kind: EventForeground})
	acts = append(acts, l.Step(CheckResult{Run: 2, Rung: 1, OK: true, Took: time.Millisecond})...)
	acts = append(acts, l.Step(CheckResult{Run: 2, Rung: 2, OK: true, Took: 38 * time.Millisecond})...)
	acts = append(acts, l.Step(Deadline{Run: 2, Rung: 3, Op: OpCheck})...)
	acts = append(acts, l.Step(RebuildResult{Run: 2, Rung: 3, OK: true, Took: 1200 * time.Millisecond})...)
	acts = append(acts, l.Step(RebuildResult{Run: 2, Rung: 4, OK: true, Took: 300 * time.Millisecond})...)
	acts = append(acts, l.Step(RebuildResult{Run: 2, Rung: 5, OK: true, Took: 20 * time.Millisecond})...)
	want := []string{
		"ladder: run 2 (foreground) 1 listener ok 1ms · 2 ssh ok 38ms · 3 remote FAIL timeout 3s → rebuild 3–5",
		"ladder: run 2 (foreground) rebuilt 3 remote ok 1.2s · 4 page ok 300ms · 5 sockets ok 20ms → running",
	}
	if got := logsOf(acts); !reflect.DeepEqual(got, want) {
		t.Errorf("got\n  %s\nwant\n  %s", strings.Join(got, "\n  "), strings.Join(want, "\n  "))
	}
	// Superseded and backed-off runs say so.
	acts = l.Step(Event{Kind: EventForeground})
	acts = append(acts, l.Step(CheckResult{Run: 3, Rung: 1, OK: true, Took: time.Millisecond})...)
	acts = append(acts, l.Step(Event{Kind: EventNetwork})...)
	acts = append(acts, l.Step(CheckResult{Run: 4, Rung: 1, OK: false, Detail: "refused"})...)
	acts = append(acts, l.Step(RebuildResult{Run: 4, Rung: 1, OK: false, Detail: "address in use"})...)
	want = []string{
		"ladder: run 3 (foreground) 1 listener ok 1ms → superseded by network",
		"ladder: run 4 (network) 1 listener FAIL refused → rebuild 1–5",
		"ladder: run 4 (network) rebuilt 1 listener FAIL address in use → back-off 1s",
	}
	if got := logsOf(acts); !reflect.DeepEqual(got, want) {
		t.Errorf("got\n  %s\nwant\n  %s", strings.Join(got, "\n  "), strings.Join(want, "\n  "))
	}
}

func TestAnEventAboutARungBeingRebuiltIsAbsorbed(t *testing.T) {
	setup := func() *Ladder {
		l := running(t)
		l.Step(Event{Kind: EventDropped, Rung: 2})
		l.Step(CheckResult{Run: 2, Rung: 1, OK: true})
		l.Step(CheckResult{Run: 2, Rung: 2, OK: false})
		l.Step(RebuildResult{Run: 2, Rung: 2, OK: true}) // now rebuilding 3
		return l
	}
	for _, c := range []struct {
		ev     Event
		absorb bool
	}{
		{Event{Kind: EventDropped, Rung: 3}, true},      // the rung being rebuilt
		{Event{Kind: EventSocketClosed, Rung: 5}, true}, // above, still to be rebuilt
		{Event{Kind: EventNavFailed, Rung: 4}, true},    // above, still to be rebuilt
		{Event{Kind: EventDropped, Rung: 2}, false},     // rebuilt in this run: a new loss
		{Event{Kind: EventDropped, Rung: 1}, false},     // below
		{Event{Kind: EventForeground}, false},           // not about a rung
		{Event{Kind: EventNetwork, Rung: 0}, false},
	} {
		l := setup()
		acts := l.Step(c.ev)
		_, restarted := firstCheck(acts)
		if restarted == c.absorb {
			t.Errorf("%+v: %v (absorb %v)", c.ev, opsOf(acts), c.absorb)
		}
	}
}

func TestStop(t *testing.T) {
	l := running(t)
	l.Step(Event{Kind: EventForeground})
	acts := l.Step(Stop{})
	if got := opsOf(acts); !reflect.DeepEqual(got, []string{"cancel 2"}) {
		t.Errorf("stop: %v", got)
	}
	if l.State().Phase != PhaseStopped {
		t.Errorf("phase %s", l.State().Phase)
	}
	for _, in := range []Input{Event{Kind: EventRetry}, CheckResult{Run: 2, Rung: 1, OK: true}, BackoffDone{Seq: 1}, Stop{}} {
		if acts := l.Step(in); len(acts) != 0 {
			t.Errorf("%#v after stop: %v", in, opsOf(acts))
		}
	}
}

func TestBuiltinRungs(t *testing.T) {
	b := Builtin()
	var names []string
	for _, s := range b {
		names = append(names, s.Name)
		if s.CheckDeadline <= 0 || s.RebuildDeadline <= 0 || s.Cover == "" {
			t.Errorf("%s: %+v", s.Name, s)
		}
	}
	if !reflect.DeepEqual(names, []string{"listener", "ssh", "remote"}) {
		t.Errorf("builtin %v", names)
	}
	if b[1].CheckDeadline != 2*time.Second || b[2].CheckDeadline != 3*time.Second {
		t.Errorf("ssh/remote check deadlines %s/%s, want 2s/3s (plan)", b[1].CheckDeadline, b[2].CheckDeadline)
	}
}

// A ladder that takes over a session from another (the fast start's handover
// to discovery) numbers its runs after the old one's, so an answer the host
// still owes the old ladder's run 3 can never pass for the new ladder's run 3.
func TestRunsAfterKeepsRunIdsIncreasing(t *testing.T) {
	l := New(Config{Rungs: specsFor(five), RunsAfter: 7})
	if st := l.State(); st.Run != 7 || st.Phase != PhaseIdle {
		t.Fatalf("before its first event: %+v", st)
	}
	acts := l.Step(Event{Kind: EventStart})
	if c, ok := acts[len(acts)-1].(Check); !ok || c.Run != 8 || c.Rung != 1 {
		t.Fatalf("the first run is 8, from rung 1: %v", acts)
	}
	// The old ladder's run 7 answering late is stale here.
	if got := l.Step(CheckResult{Run: 7, Rung: 1, OK: true}); len(got) != 0 {
		t.Errorf("an answer for run 7 must be dropped, got %v", opsOf(got))
	}
	drive(l, acts, none)
	if st := l.State(); st.Phase != PhaseRunning || st.Run != 8 {
		t.Errorf("run 8 reaches running: %+v", st)
	}
}
