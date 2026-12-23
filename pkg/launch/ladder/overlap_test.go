package ladder

import (
	"strings"
	"testing"
	"time"
)

// The app's six rungs with rung 3 (remote) proved by rung 5 (sockets): an
// adopted tmuxtogo's rung 3 rebuild overlaps the page's rebuilds.
func overlapLadder() *Ladder {
	specs := specsFor([]string{"listener", "ssh", "remote", "page", "sockets", "view"})
	specs[2].ProvedBy = 5
	return New(Config{Rungs: specs})
}

// toRebuild3 starts a run whose rung 2 check fails, rebuilds 2, and returns
// the actions of rung 2's rebuild result: the overlapped rebuilds of 3 and 4.
func toRebuild3(t *testing.T, l *Ladder) []Action {
	t.Helper()
	l.Step(Event{Kind: EventStart})
	l.Step(CheckResult{Run: 1, Rung: 1, OK: true})
	l.Step(CheckResult{Run: 1, Rung: 2, OK: false, Detail: "no connection"})
	acts := l.Step(RebuildResult{Run: 1, Rung: 2, OK: true})
	if got := strings.Join(opsOf(acts), ","); got != "rebuild 3,rebuild 4" {
		t.Fatalf("rung 2 rebuilt asks for 3 and, overlapped, 4 at once: %s", got)
	}
	return acts
}

func lastLog(acts []Action) string {
	line := ""
	for _, a := range acts {
		if lg, ok := a.(Log); ok {
			line = lg.Line
		}
	}
	return line
}

// Rung 3's own answer comes first (the usual case): it is verified by its own
// check, and the run goes on to running with every rung verified.
func TestOverlapRungVerifiedByItsOwnRebuild(t *testing.T) {
	l := overlapLadder()
	toRebuild3(t, l)
	if st := l.State(); st.Rung != 4 || st.Verified != 2 || st.Phase != PhaseRebuilding {
		t.Fatalf("rung 4 rebuilds while 3 is unverified: %+v", st)
	}
	l.Step(RebuildResult{Run: 1, Rung: 3, OK: true, Took: 280 * time.Millisecond})
	if st := l.State(); st.Verified != 3 || st.Rung != 4 {
		t.Fatalf("3 verified by its own answer, 4 still rebuilding: %+v", st)
	}
	var acts []Action
	acts = append(acts, l.Step(RebuildResult{Run: 1, Rung: 4, OK: true})...)
	acts = append(acts, l.Step(RebuildResult{Run: 1, Rung: 5, OK: true})...)
	acts = append(acts, l.Step(RebuildResult{Run: 1, Rung: 6, OK: true})...)
	if st := l.State(); st.Phase != PhaseRunning || st.Verified != 6 {
		t.Fatalf("running: %+v", st)
	}
	if line := lastLog(acts); !strings.Contains(line, "3 remote ok 280ms · 4 page ok") {
		t.Errorf("the log records rung 3's own verdict: %q", line)
	}
}

// The sockets come up before rung 3's own answer: rung 3 is verified by
// them, recorded so, and its late answer is dropped.
func TestOverlapRungProvedByTheSocketsRung(t *testing.T) {
	l := overlapLadder()
	toRebuild3(t, l)
	l.Step(RebuildResult{Run: 1, Rung: 4, OK: true})
	if st := l.State(); st.Verified != 2 || st.Rung != 5 {
		t.Fatalf("the page alone proves nothing: %+v", st)
	}
	l.Step(RebuildResult{Run: 1, Rung: 5, OK: true})
	if st := l.State(); st.Verified != 5 || st.Rung != 6 {
		t.Fatalf("the sockets prove 3, and 4 and 5 are verified: %+v", st)
	}
	if got := l.Step(RebuildResult{Run: 1, Rung: 3, OK: true}); len(got) != 0 {
		t.Errorf("rung 3's late answer is no longer pending: %v", got)
	}
	acts := l.Step(RebuildResult{Run: 1, Rung: 6, OK: true})
	if l.State().Phase != PhaseRunning {
		t.Fatalf("running: %+v", l.State())
	}
	if line := lastLog(acts); !strings.Contains(line, "4 page ok") || !strings.Contains(line, "5 sockets ok") || !strings.Contains(line, "3 remote ok (proved by 5 sockets)") {
		t.Errorf("the log records rung 3 proved by 5: %q", line)
	}
}

// Rung 3 fails while the page is rebuilt: the run fails at rung 3 (back-off,
// the run's context cancelled with the page's rebuild in it), and the next
// run rebuilds from wherever its checks fail, as always.
func TestOverlapRungFailureFailsTheRunThere(t *testing.T) {
	l := overlapLadder()
	toRebuild3(t, l)
	acts := l.Step(RebuildResult{Run: 1, Rung: 3, OK: false, Detail: "answered 502"})
	if st := l.State(); st.Phase != PhaseBackoff || st.Verified != 2 {
		t.Fatalf("back-off with 2 verified: %+v", st)
	}
	if got := strings.Join(opsOf(acts), ","); got != "cancel 1,backoff 1s" {
		t.Errorf("the run (and the page's rebuild in it) is cancelled: %s", got)
	}
	if line := lastLog(acts); !strings.Contains(line, "3 remote FAIL answered 502 → back-off 1s") {
		t.Errorf("log: %q", line)
	}
	if got := l.Step(RebuildResult{Run: 1, Rung: 4, OK: true}); len(got) != 0 {
		t.Errorf("the page's answer for the failed run is dropped: %v", got)
	}
}

// A failure above the overlapped rung waits for its verdict: rung 3 failing
// then fails the run at 3; rung 3 verified fails it at the rung above.
func TestOverlapFailureAboveWaitsForTheVerdict(t *testing.T) {
	for _, c := range []struct {
		name   string
		ok3    bool
		wantAt string
	}{
		{"rung 3 fails too", false, "3 remote FAIL refused → back-off"},
		{"rung 3 verified", true, "3 remote ok 0ms → back-off"},
	} {
		t.Run(c.name, func(t *testing.T) {
			l := overlapLadder()
			toRebuild3(t, l)
			if got := l.Step(RebuildResult{Run: 1, Rung: 4, OK: false, Detail: "navigation failed"}); len(got) != 0 {
				t.Fatalf("a failure above 3 waits: %v", opsOf(got))
			}
			if st := l.State(); st.Phase != PhaseRebuilding || st.Verified != 2 {
				t.Fatalf("still rebuilding, 2 verified: %+v", st)
			}
			acts := l.Step(RebuildResult{Run: 1, Rung: 3, OK: c.ok3, Detail: "refused"})
			if st := l.State(); st.Phase != PhaseBackoff {
				t.Fatalf("back-off: %+v", st)
			}
			line := lastLog(acts)
			if !strings.Contains(line, "4 page FAIL navigation failed · "+c.wantAt) {
				t.Errorf("log: %q", line)
			}
			if c.ok3 && l.State().Verified != 3 {
				t.Errorf("rung 3 verified before the failure above it: %+v", l.State())
			}
		})
	}
}

// Rung 3's rebuild that never answers fails at its own deadline, as any
// rebuild does: no proof came, so the run fails at 3.
func TestOverlapRungDeadline(t *testing.T) {
	l := overlapLadder()
	toRebuild3(t, l)
	l.Step(RebuildResult{Run: 1, Rung: 4, OK: true})
	acts := l.Step(Deadline{Run: 1, Rung: 3, Op: OpRebuild})
	if st := l.State(); st.Phase != PhaseBackoff || st.Verified != 2 {
		t.Fatalf("back-off at 3: %+v", st)
	}
	if line := lastLog(acts); !strings.Contains(line, "3 remote FAIL timeout 20s") {
		t.Errorf("log: %q", line)
	}
}

// A failed check of the overlapped rung overlaps its rebuild too, and a
// proving rung that is the ladder's last proves it on the way to running. A
// ProvedBy beyond the ladder means no overlap.
func TestOverlapRunningWaitsForTheVerdict(t *testing.T) {
	specs := specsFor([]string{"listener", "ssh", "remote", "page"})
	specs[2].ProvedBy = 4
	l := New(Config{Rungs: specs})
	l.Step(Event{Kind: EventStart})
	l.Step(CheckResult{Run: 1, Rung: 1, OK: true})
	l.Step(CheckResult{Run: 1, Rung: 2, OK: true})
	acts := l.Step(CheckResult{Run: 1, Rung: 3, OK: false, Detail: "timeout 3s"})
	if got := strings.Join(opsOf(acts), ","); got != "rebuild 3,rebuild 4" {
		t.Fatalf("a failed check of 3 overlaps 3 and 4 too: %s", got)
	}
	l.Step(RebuildResult{Run: 1, Rung: 4, OK: true})
	if st := l.State(); st.Phase != PhaseRunning || st.Verified != 4 {
		t.Fatalf("4 proves 3: running: %+v", st)
	}

	// Without the proof (ProvedBy beyond the ladder), no overlap at all.
	specs[2].ProvedBy = 9
	l = New(Config{Rungs: specs})
	l.Step(Event{Kind: EventStart})
	l.Step(CheckResult{Run: 1, Rung: 1, OK: true})
	l.Step(CheckResult{Run: 1, Rung: 2, OK: true})
	acts = l.Step(CheckResult{Run: 1, Rung: 3, OK: false})
	if got := strings.Join(opsOf(acts), ","); got != "rebuild 3" {
		t.Fatalf("no overlap when the proving rung is not on the ladder: %s", got)
	}
}
