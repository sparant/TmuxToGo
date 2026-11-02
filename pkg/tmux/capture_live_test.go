package tmux

import (
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// The unchanged-window skip against a REAL tmux, whose window_activity and
// screen the fake only imitates. A shell prints at uneven sub-second moments,
// with pauses long enough for the skip to engage; polls run throughout. Around
// each poll the pane is read directly, before and after: when those two agree,
// nothing printed during the poll, so the poll must have served exactly that.
//
// Skipped, not failed, where tmux is absent — same rule as the other live tests.
func TestLiveSkipNeverServesAStaleScreen(t *testing.T) {
	run, _ := liveTmux(t)
	var forks atomic.Int64
	counted := func(args ...string) (string, error) {
		if args[0] == "capture-pane" {
			forks.Add(1)
		}
		return run(args...)
	}
	s := newCaptureStoreWithRunner(counted, time.Now)

	out, err := run("list-windows", "-t", "=live", "-F", "#{window_id} #{pane_id}")
	if err != nil {
		t.Fatal(err)
	}
	f := strings.Fields(out)
	win, pane := f[0], f[1]
	direct := func() string {
		out, err := run("capture-pane", "-e", "-p", "-t", pane)
		if err != nil {
			t.Fatal(err)
		}
		return strings.ReplaceAll(strings.TrimRight(out, "\n"), "\n", "\r\n")
	}

	// Uneven gaps, some under a second and some over, so prints land at every
	// point of a second and the window spends stretches clean.
	writer := `for d in 0.13 0.47 0.81 1.6 0.05 0.92 0.33 1.4 0.61 0.07 0.29 1.2 0.88 0.4 0.02 1.7 0.55 0.71; do sleep $d; echo "tick $d $(date +%N)"; done; echo done-writing`
	if _, err := run("send-keys", "-t", pane, writer, "Enter"); err != nil {
		t.Fatal(err)
	}

	polls, checked := 0, 0
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		before := direct()
		es, err := s.CaptureWindows([]string{win}, true)
		after := direct()
		if err != nil || len(es) != 1 {
			t.Fatalf("CaptureWindows: %v (%d entries)", err, len(es))
		}
		polls++
		if before == after {
			checked++
			if got := string(es[0].ANSI); got != before {
				t.Fatalf("poll %d served a stale screen:\n--- served\n%s\n--- pane\n%s", polls, got, before)
			}
		}
		if strings.Count(after, "done-writing") >= 2 { // the command line and its output
			break
		}
		time.Sleep(time.Duration(20+polls*37%140) * time.Millisecond)
	}
	if checked < polls/2 {
		t.Fatalf("only %d of %d polls could be checked", checked, polls)
	}
	if forks.Load() >= int64(polls) {
		t.Errorf("the skip never engaged: %d captures for %d polls", forks.Load(), polls)
	}
	t.Logf("%d polls, %d checked, %d captures", polls, checked, forks.Load())
}
