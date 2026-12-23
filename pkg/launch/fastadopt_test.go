package launch

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"tmuxtogo/pkg/launch/ladder"
)

// probeRunning is a box running one tmuxtogo the user started (no password),
// with the build its file reports.
func probeRunning(pid, port int, version string) string {
	return probeNothingRunning + fmt.Sprintf("TTGL_PID=%d\nTTGL_CMDLINE=%d /usr/local/bin/tmuxtogo -w -a 127.0.0.1 -p %d --no-auth tmux\n"+
		"TTGL_ENVIRON=%d TMUXTOGO_SESSION=main\nTTGL_EXEVER=%d tmuxtogo version %s\n", pid, pid, port, pid, pid, version)
}

// ladderLines are the `ladder:` lines of a console.
func ladderLines(out string) []string {
	var l []string
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimLeft(line, "\r")
		if strings.HasPrefix(line, "ladder: run") {
			l = append(l, line)
		}
	}
	return l
}

func hasLine(lines []string, parts ...string) bool {
	for _, l := range lines {
		ok := true
		for _, p := range parts {
			if !strings.Contains(l, p) {
				ok = false
				break
			}
		}
		if ok {
			return true
		}
	}
	return false
}

// firstStart adopts what f runs through the ordinary path, which remembers it,
// and returns the Env the next start shares.
func firstStart(t *testing.T, f *fakeTarget) Env {
	t.Helper()
	r := startFakeRun(t, f, Env{})
	r.waitFor(t, "the first start's instance", func() bool { return r.ui.shown() == 1 })
	if err := r.stop(t); err != nil {
		t.Fatalf("first start: %v", err)
	}
	if strings.Contains(r.ui.out.String(), "fast start") {
		t.Fatalf("nothing was remembered before the first start:\n%s", r.ui.out.String())
	}
	if a := savedConfig(t, r.env).Adopted; a == nil || a.PID != 4242 || a.Port != 8099 || a.Build.Version != "v0.3.0" {
		t.Fatalf("the adopted server is remembered: %+v", a)
	}
	return r.env
}

// The fast start: the remembered server is adopted with the probe held, and
// the probe that comes afterwards confirms it. The tunnel and the instance
// never waited for discovery.
func TestFastStartAdoptsTheRememberedServerBeforeTheProbe(t *testing.T) {
	env := firstStart(t, newFakeTarget(t, probeRunning(4242, 8099, "v0.3.0")))

	f := newFakeTarget(t, probeRunning(4242, 8099, "v0.3.0"))
	hold := make(chan struct{})
	f.probeHold = hold
	r := startFakeRun(t, f, env)
	r.waitFor(t, "the instance opened with the probe held", func() bool { return r.ui.shown() == 1 })
	if spec := f.spec(0); spec.Remote != "" || spec.ForwardTo != "127.0.0.1:8099" {
		t.Errorf("the fast start forwards to the remembered port only: %+v", spec)
	}
	f.mu.Lock()
	probes := f.probes
	f.mu.Unlock()
	if probes != 0 {
		t.Fatalf("the probe was held, yet %d answered", probes)
	}
	close(hold)
	r.waitFor(t, "discovery's confirmation", func() bool {
		return strings.Contains(r.ui.out.String(), "the remembered tmuxtogo is the one running (pid 4242)")
	})
	if err := r.stop(t); err != nil {
		t.Fatalf("Run: %v", err)
	}
	out := r.ui.out.String()
	lines := ladderLines(out)
	if strings.Contains(out, "full discovery") || len(r.ui.opened) != 1 || f.attempts() != 1 {
		t.Errorf("a confirmed fast start hands nothing over (opened %d, attempts %d):\n%s", len(r.ui.opened), f.attempts(), out)
	}
	if !hasLine(lines, "run 1 (start)", "rebuilt 2 ssh ok", "3 remote ok", "→ running") {
		t.Errorf("rungs 2 and 3 are rebuilt and verified in run 1: %q", lines)
	}
	if a := savedConfig(t, r.env).Adopted; a == nil || a.PID != 4242 {
		t.Errorf("a confirmed record stays: %+v", a)
	}
}

// A remembered server that is no longer the one running, found after the
// ladder verified the tunnel to its port: discovery refutes it, rung 3 fails
// (Dropped(3), then its check), and its rebuild hands over to full discovery,
// a new ladder whose runs continue the old one's. Discovery's probe is
// reused, and the record now names the server that runs.
func TestFastStartRecoversFromAStaleRecord(t *testing.T) {
	cases := []struct {
		name, probe, why string
		pid, port        int
	}{
		{"server restarted", probeRunning(4300, 8099, "v0.3.0"), "pid 4300, not 4242", 4300, 8099},
		{"another port", probeRunning(4242, 8100, "v0.3.0"), "port 8100, not 8099", 4242, 8100},
		{"build changed", probeRunning(4242, 8099, "v0.3.1"), "build v0.3.1, not v0.3.0", 4242, 8099},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			env := firstStart(t, newFakeTarget(t, probeRunning(4242, 8099, "v0.3.0")))
			f := newFakeTarget(t, c.probe)
			hold := make(chan struct{})
			f.probeHold = hold
			r := startFakeRun(t, f, env)
			r.waitFor(t, "the remembered server opened", func() bool { return r.ui.shown() == 1 })
			close(hold)
			r.waitFor(t, "the server discovery found opened", func() bool { return r.ui.shown() == 2 })
			if err := r.stop(t); err != nil {
				t.Fatalf("Run: %v", err)
			}
			out := r.ui.out.String()
			lines := ladderLines(out)
			t.Logf("console:\n%s", out)
			if !hasLine(lines, "run 1 (start)", "3 remote ok", "→ running") {
				t.Errorf("run 1 verified the tunnel to the remembered port: %q", lines)
			}
			if !hasLine(lines, "run 2 (dropped)", "1 listener ok", "2 ssh ok", "3 remote FAIL the remembered tmuxtogo: the tmuxtogo running is another: "+c.why, "→ rebuild 3–3") {
				t.Errorf("run 2 fails rung 3 on discovery's evidence: %q", lines)
			}
			if !hasLine(lines, "run 3 (start)", "→ running") {
				t.Errorf("full discovery's ladder runs 3 on, to running: %q", lines)
			}
			if hasLine(lines, "run 1 (start)", "run 3") || strings.Count(out, "fast start:") != 1 || !strings.Contains(out, "full discovery: the tmuxtogo running is another") {
				t.Errorf("console:\n%s", out)
			}
			if !strings.Contains(out, fmt.Sprintf("adopting tmuxtogo pid %d on port %d", c.pid, c.port)) {
				t.Errorf("full discovery adopts what runs:\n%s", out)
			}
			if got := f.spec(f.attempts() - 1).ForwardTo; got != fmt.Sprintf("127.0.0.1:%d", c.port) {
				t.Errorf("the last attempt forwards to %s", got)
			}
			f.mu.Lock()
			probes := f.probes
			f.mu.Unlock()
			if probes != 1 {
				t.Errorf("full discovery reuses the verification's probe; probes: %d", probes)
			}
			if a := savedConfig(t, r.env).Adopted; a == nil || a.PID != c.pid || a.Port != c.port {
				t.Errorf("the record names the server that runs: %+v", a)
			}
		})
	}
}

// The remembered server is gone and nothing runs, its port closed: rung 2's
// forward is refused, so rung 2's rebuild waits for discovery (which runs on
// the connection that is up) rather than its deadline, and hands over; full
// discovery then starts (and installs) the launcher's own tmuxtogo. The record
// goes, on that evidence. (The app's go/mobile test does this over real SSH.)
func TestFastStartFallsBackWhenTheServersPortIsClosed(t *testing.T) {
	env := firstStart(t, newFakeTarget(t, probeRunning(4242, 8099, "v0.3.0")))
	src := t.TempDir()
	if err := os.WriteFile(filepath.Join(src, "tmuxtogo-linux-amd64"), []byte("a tmuxtogo for linux-amd64"), 0o755); err != nil {
		t.Fatal(err)
	}
	f := newFakeTarget(t, probeNothingRunning)
	f.refuseForward.Store(true)
	r := startFakeRun(t, f, env, "--tmuxtogo-source", src)
	r.waitFor(t, "the sign-in to the launcher's own tmuxtogo", func() bool { return r.ui.shown() == 1 })
	if err := r.stop(t); err != nil {
		t.Fatalf("Run: %v", err)
	}
	out := r.ui.out.String()
	lines := ladderLines(out)
	if !strings.Contains(out, "full discovery: no tmuxtogo is running there any more") || hasLine(lines, "run 1 ", "2 ssh ok") {
		t.Errorf("rung 2 never verified the refused forward; it handed over:\n%s", out)
	}
	if hasLine(lines, "timeout") || hasLine(lines, "back-off") {
		t.Errorf("no deadline or back-off on the way: %q", lines)
	}
	if !hasLine(lines, "run 2 (start)", "→ running") || len(r.ui.signIns) != 1 {
		t.Errorf("full discovery's ladder runs: %q", lines)
	}
	if a := savedConfig(t, r.env).Adopted; a != nil {
		t.Errorf("the record goes: %+v", a)
	}
}

// The remembered server is gone and nothing runs: rung 3's rebuild gets no
// answer, waits for discovery rather than its deadline, and hands over; full
// discovery then starts (and installs) the launcher's own tmuxtogo. The record
// goes, on that evidence.
func TestFastStartFallsBackToLaunchingWhenTheServerIsGone(t *testing.T) {
	env := firstStart(t, newFakeTarget(t, probeRunning(4242, 8099, "v0.3.0")))
	src := t.TempDir()
	if err := os.WriteFile(filepath.Join(src, "tmuxtogo-linux-amd64"), []byte("a tmuxtogo for linux-amd64"), 0o755); err != nil {
		t.Fatal(err)
	}
	f := newFakeTarget(t, probeNothingRunning)
	f.down.Store(true) // nothing answers at the remembered port
	r := startFakeRun(t, f, env, "--tmuxtogo-source", src)
	r.waitFor(t, "the hand-over", func() bool {
		return strings.Contains(r.ui.out.String(), "full discovery: no tmuxtogo is running there any more")
	})
	f.down.Store(false) // the launcher's own tmuxtogo answers
	r.waitFor(t, "the sign-in to the launcher's own tmuxtogo", func() bool { return r.ui.shown() == 1 })
	if err := r.stop(t); err != nil {
		t.Fatalf("Run: %v", err)
	}
	out := r.ui.out.String()
	lines := ladderLines(out)
	if hasLine(lines, "run 1 ", "3 remote ok") || len(r.ui.opened) != 0 || len(r.ui.signIns) != 1 {
		t.Errorf("the gone server was never verified, nor opened: %q", lines)
	}
	if !hasLine(lines, "run 2 (start)", "→ running") {
		t.Errorf("full discovery's ladder is run 2 on: %q", lines)
	}
	last := f.spec(f.attempts() - 1)
	if last.Remote == "" || len(f.pushed) == 0 {
		t.Errorf("full discovery installs and starts the launcher's own: %+v, pushed %v", last, keys(f.pushed))
	}
	if a := savedConfig(t, r.env).Adopted; a != nil {
		t.Errorf("the record goes once discovery found nothing: %+v", a)
	}
}

// --fresh never takes the fast start (it adopts nothing).
func TestFastStartIsNotTakenWithFresh(t *testing.T) {
	env := firstStart(t, newFakeTarget(t, probeRunning(4242, 8099, "v0.3.0")))
	src := t.TempDir()
	if err := os.WriteFile(filepath.Join(src, "tmuxtogo-linux-amd64"), []byte("bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	f := newFakeTarget(t, probeRunning(4242, 8099, "v0.3.0"))
	r := startFakeRun(t, f, env, "--fresh", "--tmuxtogo-source", src)
	r.waitFor(t, "the sign-in", func() bool { return r.ui.shown() == 1 })
	if err := r.stop(t); err != nil {
		t.Fatalf("Run: %v", err)
	}
	if strings.Contains(r.ui.out.String(), "fast start") {
		t.Errorf("--fresh took the fast start:\n%s", r.ui.out.String())
	}
}

// With a front-end's ladder (the app's page rungs), the hand-over is invisible
// to it as a stop: it hears no stopped state, its run ids only increase, and
// its page rung is rebuilt again by full discovery's ladder.
func TestFastStartHandOverKeepsTheHostsLadderGoing(t *testing.T) {
	env := firstStart(t, newFakeTarget(t, probeRunning(4242, 8099, "v0.3.0")))
	f := newFakeTarget(t, probeRunning(4300, 8099, "v0.3.0"))
	hold := make(chan struct{})
	f.probeHold = hold
	page := &pageRung{}
	var mu sync.Mutex
	var seen []ladder.State
	host := &LadderHost{Rungs: []ladder.Rung{page}, Events: make(chan ladder.Event), State: func(st ladder.State) {
		mu.Lock()
		seen = append(seen, st)
		mu.Unlock()
	}}
	r := startFakeRunWith(t, f, env, func(d *Deps) { d.Ladder = host })
	running := func(min ladder.RunID) func() bool {
		return func() bool {
			mu.Lock()
			defer mu.Unlock()
			n := len(seen)
			return n > 0 && seen[n-1].Phase == ladder.PhaseRunning && seen[n-1].Run >= min
		}
	}
	r.waitFor(t, "the fast start running", running(1))
	close(hold)
	r.waitFor(t, "full discovery's ladder running", running(3))
	mu.Lock()
	defer mu.Unlock()
	var last ladder.RunID
	for _, st := range seen {
		if st.Phase == ladder.PhaseStopped || st.Phase == ladder.PhaseBackoff {
			t.Errorf("the front-end heard %v during the hand-over", st.Phase)
		}
		if st.Run < last {
			t.Errorf("run ids went back: %d after %d", st.Run, last)
		}
		last = st.Run
	}
	if page.rebuilds.Load() != 2 {
		t.Errorf("the page rung is rebuilt by each ladder's first run: %d", page.rebuilds.Load())
	}
}

// A probe that fails is no evidence about the server: the fast start hands
// over to full discovery, which probes again, and the record stays.
func TestFastStartKeepsTheRecordWhenTheProbeFails(t *testing.T) {
	env := firstStart(t, newFakeTarget(t, probeRunning(4242, 8099, "v0.3.0")))
	f := newFakeTarget(t, probeRunning(4242, 8099, "v0.3.0"))
	f.probeFails = 1
	r := startFakeRun(t, f, env)
	r.waitFor(t, "the hand-over and full discovery's adopt", func() bool {
		return strings.Contains(r.ui.out.String(), "full discovery: the probe failed") && strings.Count(r.ui.out.String(), "run: nothing started") == 2
	})
	if err := r.stop(t); err != nil {
		t.Fatalf("Run: %v", err)
	}
	f.mu.Lock()
	probes := f.probes
	f.mu.Unlock()
	if probes != 2 {
		t.Errorf("full discovery probes again: %d probes", probes)
	}
	if a := savedConfig(t, r.env).Adopted; a == nil || a.PID != 4242 {
		t.Errorf("the record stays: %+v", a)
	}
}
