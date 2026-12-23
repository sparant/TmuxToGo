package launch

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"tmuxtogo/pkg/launch/ladder"
)

// hostRung is a front-end rung that counts its rebuilds and passes.
type hostRung struct {
	name     string
	rebuilds atomic.Int32
}

func (h *hostRung) Spec() ladder.Spec {
	return ladder.Spec{Name: h.name, CheckDeadline: time.Second, RebuildDeadline: 5 * time.Second, Cover: "Loading…"}
}
func (h *hostRung) Check(context.Context, ladder.RunID) error { return nil }
func (h *hostRung) Rebuild(context.Context, ladder.RunID) error {
	h.rebuilds.Add(1)
	return nil
}

func appRungs() (*hostRung, *hostRung, *LadderHost) {
	page, sockets := &hostRung{name: "page"}, &hostRung{name: "sockets"}
	return page, sockets, &LadderHost{Rungs: []ladder.Rung{page, sockets, &hostRung{name: "view"}}, Events: make(chan ladder.Event)}
}

// An adopted tmuxtogo's rung 3 rebuild overlaps the app's page rebuilds: with
// its own health answer held, the page and its sockets are rebuilt, the
// sockets prove rung 3, and the ladder records that; the held answer is
// dropped when it comes.
func TestAdoptedRemoteRungOverlapsThePageRebuild(t *testing.T) {
	f := newFakeTarget(t, probeOneRunning)
	hold := make(chan struct{})
	f.healthHold = hold
	t.Cleanup(func() {
		select {
		case <-hold:
		default:
			close(hold)
		}
	})
	page, sockets, host := appRungs()
	var lines syncBuf
	host.Log = func(l string) { lines.Write([]byte(l + "\n")) }
	r := startFakeRunWith(t, f, Env{}, func(d *Deps) { d.Ladder = host })
	r.waitFor(t, "running with rung 3's own answer held", func() bool {
		return strings.Contains(lines.String(), "→ running")
	})
	if page.rebuilds.Load() != 1 || sockets.rebuilds.Load() != 1 {
		t.Errorf("page and sockets rebuilt while rung 3 was held: %d, %d", page.rebuilds.Load(), sockets.rebuilds.Load())
	}
	if !strings.Contains(lines.String(), "3 remote ok (proved by 5 sockets)") {
		t.Errorf("the ladder records rung 3 proved by the sockets:\n%s", lines.String())
	}
	// Ready (the app's live phase) comes with running, not with the held answer.
	r.waitFor(t, "ready", func() bool { return r.states.count(StateReady) == 1 && r.ui.shown() == 1 })
	close(hold)
	if err := r.stop(t); err != nil {
		t.Fatalf("Run: %v", err)
	}
}

// A tmuxtogo this launcher starts gets no overlap: the page rebuilds only
// once rung 3 has its own answer.
func TestStartedRemoteRungDoesNotOverlap(t *testing.T) {
	f := newFakeTarget(t, probeNothingRunning)
	hold := make(chan struct{})
	f.healthHold = hold
	src := t.TempDir()
	if err := os.WriteFile(filepath.Join(src, "tmuxtogo-linux-amd64"), []byte("bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	page, _, host := appRungs()
	var mu sync.Mutex
	var seen []ladder.State
	host.State = func(st ladder.State) {
		mu.Lock()
		seen = append(seen, st)
		mu.Unlock()
	}
	r := startFakeRunWith(t, f, Env{}, func(d *Deps) { d.Ladder = host }, "--tmuxtogo-source", src)
	// Overlapped, the ladder goes from rung 2 straight to rebuilding rung 4;
	// in order, it rebuilds rung 3 on its own, and nothing above it can be
	// asked while rung 3's answer is held.
	r.waitFor(t, "rung 3 rebuilt on its own", func() bool {
		mu.Lock()
		defer mu.Unlock()
		for _, st := range seen {
			if st.Phase == ladder.PhaseRebuilding && st.Rung == 3 {
				return true
			}
		}
		return false
	})
	mu.Lock()
	for _, st := range seen {
		if st.Rung >= 4 {
			t.Errorf("rung %d was asked before rung 3 answered", st.Rung)
		}
	}
	mu.Unlock()
	if n := page.rebuilds.Load(); n != 0 {
		t.Fatalf("the page was rebuilt %d times before rung 3 answered", n)
	}
	close(hold)
	r.waitFor(t, "the page rebuilt after rung 3", func() bool { return page.rebuilds.Load() == 1 })
	if err := r.stop(t); err != nil {
		t.Fatalf("Run: %v", err)
	}
}
