package launch

import (
	"strings"
	"testing"
	"time"
)

// A command finding no connection up (AttemptSpec.Lost) while the ladder runs
// starts a run from rung 1.
func TestNoConnectionIsALadderEvent(t *testing.T) {
	f := newFakeTarget(t, probeOneRunning)
	r := startFakeRun(t, f, Env{})
	r.waitFor(t, "ready", func() bool { return r.states.count(StateReady) > 0 && f.attempts() > 0 })
	spec := f.spec(0)
	if !spec.Grant.Valid() || spec.Lost == nil {
		t.Fatalf("the attempt got no grant or no Lost: %+v", spec)
	}
	r.waitFor(t, "a run after the lost command", func() bool {
		spec.Lost("ssh: none is up")
		time.Sleep(50 * time.Millisecond)
		return strings.Contains(r.ui.out.String(), "(dropped) 1 listener ok")
	})
	if err := r.stop(t); err != nil {
		t.Fatal(err)
	}
}
