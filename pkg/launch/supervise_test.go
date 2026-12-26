package launch

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"tmuxtogo/pkg/launch/ladder"
)

// A forward that answered and then stops answering is declared dead after
// exactly `limit` consecutive failures — and a single blip in between resets
// the count rather than adding to it.
func TestWatchHealthDeclaresDeadAfterConsecutiveFailures(t *testing.T) {
	var up atomic.Bool
	up.Store(true)
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if !up.Load() {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	client := &http.Client{Timeout: time.Second}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	done := make(chan bool, 1)
	go func() { done <- watchHealth(ctx, client, srv.URL, 20*time.Millisecond, 3) }()
	time.Sleep(100 * time.Millisecond)
	up.Store(false)
	select {
	case dead := <-done:
		if !dead {
			t.Fatal("watchHealth returned without declaring the forward dead")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("a forward answering 502 was never declared dead")
	}
}

func TestWatchHealthToleratesAnIsolatedFailure(t *testing.T) {
	var n atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// fail every other request: never 3 in a row
		if n.Add(1)%2 == 0 {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 400*time.Millisecond)
	defer cancel()
	if watchHealth(ctx, &http.Client{Timeout: time.Second}, srv.URL, 20*time.Millisecond, 3) {
		t.Fatal("alternating failures must not add up to a dead verdict")
	}
}

// 401 is a live tmuxtogo asking for basic auth, not a failure.
func TestAnswersCountsUnauthorizedAsUp(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
	}))
	defer srv.Close()
	if !answers(context.Background(), &http.Client{Timeout: time.Second}, srv.URL) {
		t.Fatal("401 must count as up")
	}
	srv.Close()
	if answers(context.Background(), &http.Client{Timeout: time.Second}, srv.URL) {
		t.Fatal("a closed port must not count as up")
	}
}

// syncBuf is an io.Writer the supervisor's goroutines can share with a test.
type syncBuf struct {
	mu sync.Mutex
	b  strings.Builder
}

func (w *syncBuf) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.b.Write(p)
}

func (w *syncBuf) String() string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.b.String()
}

// A Wi-Fi join reports its addresses one at a time, each one a network change.
// A tunnel still coming up when the next one lands has not failed — it has not
// answered YET — and must not be killed for it: that restarted the tunnel once
// per address and left the browser flickering red and blue. Once the tunnel HAS
// answered, a network change it cannot survive still bounces it at once.
func TestNetworkChangeSparesATunnelStillComingUp(t *testing.T) {
	var serving atomic.Bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !serving.Load() {
			w.WriteHeader(http.StatusServiceUnavailable)
		}
	}))
	defer srv.Close()

	var starts atomic.Int32
	netCh := make(chan struct{})
	out := &syncBuf{}
	s := &supervisor{
		ssh:       &testTransport{target: "localhost", local: true},
		url:       srv.URL,
		out:       out,
		noBrowser: true,
		netReady:  netCh,
		remoteCmd: func() string { starts.Add(1); return "exec sleep 30" },
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	go func() { _ = s.run(ctx); close(done) }()
	defer func() { cancel(); <-done }()

	waitFor := func(what string, ok func() bool) {
		t.Helper()
		for deadline := time.Now().Add(10 * time.Second); !ok(); {
			if time.Now().After(deadline) {
				t.Fatalf("timed out waiting for %s; console:\n%s", what, out.String())
			}
			time.Sleep(20 * time.Millisecond)
		}
	}
	waitFor("the first attempt", func() bool { return starts.Load() == 1 })

	// Three address changes while the tunnel cannot answer yet.
	for i := 0; i < 3; i++ {
		netCh <- struct{}{}
		time.Sleep(200 * time.Millisecond)
	}
	time.Sleep(300 * time.Millisecond)
	if n := starts.Load(); n != 1 {
		t.Fatalf("network changes during setup restarted the tunnel: %d starts; console:\n%s", n, out.String())
	}

	serving.Store(true)
	waitFor("ready", func() bool { return strings.Contains(out.String(), "ready: ") })

	// Up, and then the network changes under it and it stops answering.
	serving.Store(false)
	netCh <- struct{}{}
	waitFor("the bounce", func() bool { return starts.Load() == 2 })
	if !strings.Contains(out.String(), "network changed and the tunnel stopped answering") {
		t.Errorf("an answered tunnel that stops answering must be bounced and say so:\n%s", out.String())
	}
}

// A network change (or the iPhone app coming back to the foreground, which says
// the same) while an attempt is still not up spares it for a while — the test
// above — but not forever: an attempt dialled as the phone woke can hang in its
// setup until the SSH keepalives give up (~45-60s; the 2026-11-17 phone log had
// 46s and 64s gaps). Still not up nudgeStuck after it began, the network
// change's ladder run starts it over at once, without a backoff. Without a
// nudge, a slow attempt is left alone (until its rebuild's deadline).
func TestNetworkChangeRestartsAnAttemptStuckComingUp(t *testing.T) {
	var serving atomic.Bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !serving.Load() {
			w.WriteHeader(http.StatusServiceUnavailable)
		}
	}))
	defer srv.Close()

	var starts atomic.Int32
	netCh := make(chan struct{})
	out := &syncBuf{}
	s := &supervisor{
		ssh:        &testTransport{target: "localhost", local: true},
		url:        srv.URL,
		out:        out,
		noBrowser:  true,
		netReady:   netCh,
		nudgeStuck: 1500 * time.Millisecond,
		remoteCmd:  func() string { starts.Add(1); return "exec sleep 30" },
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	go func() { _ = s.run(ctx); close(done) }()
	defer func() { cancel(); <-done }()

	waitFor := func(what string, within time.Duration, ok func() bool) {
		t.Helper()
		for deadline := time.Now().Add(within); !ok(); {
			if time.Now().After(deadline) {
				t.Fatalf("timed out waiting for %s; console:\n%s", what, out.String())
			}
			time.Sleep(20 * time.Millisecond)
		}
	}
	waitFor("the first attempt", 10*time.Second, func() bool { return starts.Load() == 1 })

	// No nudge: a slow attempt is not cut short (well past nudgeStuck).
	time.Sleep(2500 * time.Millisecond)
	if n := starts.Load(); n != 1 {
		t.Fatalf("an attempt with no network change was restarted: %d starts; console:\n%s", n, out.String())
	}

	// Nudged when it is already past the bound: started over at once, no backoff.
	nudgedAt := time.Now()
	netCh <- struct{}{}
	waitFor("the restart", 3*time.Second, func() bool { return starts.Load() == 2 })
	if d := time.Since(nudgedAt); d > 1500*time.Millisecond {
		t.Errorf("the stuck attempt was restarted %v after the nudge; want at once", d)
	}
	if !strings.Contains(out.String(), "network changed and the connection was still not up; connecting again now") {
		t.Errorf("the restart must say why:\n%s", out.String())
	}

	// (Before the ladder, an attempt nudged while still young was also started
	// over once it reached the bound, on a timer of its own. Now it is adopted
	// by the run's rebuild and fails at that rebuild's deadline instead:
	// replay desktop-stuck-attempt-fails-at-deadline.)

	// One that comes up within the bound is left alone.
	netCh <- struct{}{}
	serving.Store(true)
	waitFor("ready", 5*time.Second, func() bool { return strings.Contains(out.String(), "ready: ") })
	time.Sleep(2 * time.Second)
	if n := starts.Load(); n != 2 {
		t.Fatalf("an attempt that came up within the bound was restarted: %d starts; console:\n%s", n, out.String())
	}
}

// fgTransport is the test transport that can dial ahead (Prewarmer); the rig's
// front-end says when it came back to the foreground (LadderHost.Events).
type fgTransport struct {
	*testTransport
	prewarms atomic.Int32
}

func (f *fgTransport) Prewarm(ctx context.Context) { f.prewarms.Add(1) }

// resumeRig runs a supervisor against an HTTP server standing in for tmuxtogo.
// The server hangs (never answers) for requests while deadAttempt equals the
// current attempt number: a connection that died while the app was suspended,
// with nothing reported yet. Passive detection is off (an hour between health
// checks), as it effectively is right after a resume.
type resumeRig struct {
	t           *testing.T
	s           *supervisor
	tr          *fgTransport
	events      chan ladder.Event // the front-end's events (LadderHost.Events)
	out         *syncBuf
	starts      atomic.Int32
	deadAttempt atomic.Int32
	failUntil   atomic.Int32 // attempts up to this number exit at once with an error
	slowFail    atomic.Int32 // this attempt exits with an error after 1.5 s
}

func newResumeRig(t *testing.T, configure ...func(*supervisor)) *resumeRig {
	r := &resumeRig{t: t, out: &syncBuf{}}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if d := r.deadAttempt.Load(); d != 0 && d == r.starts.Load() {
			<-req.Context().Done()
			return
		}
	}))
	t.Cleanup(srv.Close)
	r.tr = &fgTransport{testTransport: &testTransport{target: "localhost", local: true}}
	r.events = make(chan ladder.Event, 1)
	r.s = &supervisor{
		ssh:         r.tr,
		url:         srv.URL,
		out:         r.out,
		noBrowser:   true,
		healthEvery: time.Hour,
		wakeStuck:   500 * time.Millisecond,
		host:        &LadderHost{Events: r.events},
		remoteCmd: func() string {
			n := r.starts.Add(1)
			if n <= r.failUntil.Load() {
				return "exit 3"
			}
			if n == r.slowFail.Load() {
				return "sleep 1.5; exit 3"
			}
			return "exec sleep 60"
		},
	}
	for _, f := range configure {
		f(r.s)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { _ = r.s.run(ctx); close(done) }()
	t.Cleanup(func() { cancel(); <-done })
	return r
}

func (r *resumeRig) waitFor(what string, within time.Duration, ok func() bool) time.Duration {
	r.t.Helper()
	t0 := time.Now()
	for !ok() {
		if time.Since(t0) > within {
			r.t.Fatalf("timed out after %v waiting for %s; console:\n%s", within, what, r.out.String())
		}
		time.Sleep(10 * time.Millisecond)
	}
	return time.Since(t0)
}

// foreground is the front-end's foreground event (the app back on screen).
func (r *resumeRig) foreground() { r.events <- ladder.Event{Kind: ladder.EventForeground} }

func (r *resumeRig) readyCount() int {
	return strings.Count(r.out.String(), "ready: ") + strings.Count(r.out.String(), "reconnected: ")
}

// Back in the foreground with a connection that died while suspended and that
// nothing has reported: before, the launcher waited for the health check (three
// failures, 5 s apart, ~15-24 s) or the keepalives (~45-60 s). Now the
// foreground return checks it within quickCheck and reconnects at once: ready
// again in about one check plus one dial. The SSH connection itself answered
// its check (it is tmuxtogo behind it that is gone), so no spare is dialled:
// TestForegroundSpareOnlyForASlowCheck has the case that gets one.
func TestForegroundReturnReconnectsADeadUnreportedConnectionAtOnce(t *testing.T) {
	r := newResumeRig(t)
	r.waitFor("ready", 10*time.Second, func() bool { return r.readyCount() == 1 })
	r.deadAttempt.Store(r.starts.Load()) // died while suspended; nothing said so

	t0 := time.Now()
	r.foreground()
	r.waitFor("ready again", 5*time.Second, func() bool { return r.readyCount() == 2 })
	took := time.Since(t0)
	// The remote rung's check deadline (3 s: a dead connection does not
	// answer; before the ladder a 0.5 s quickCheck here) + a local start and
	// the readiness poll.
	if took > ladder.Builtin()[2].CheckDeadline+1500*time.Millisecond {
		t.Errorf("ready again %v after the foreground return; want about one check plus one start\n%s", took, r.out.String())
	}
	if n := r.tr.prewarms.Load(); n != 0 {
		t.Errorf("%d spares dialled though the SSH connection answered its check", n)
	}
	for _, want := range []string{"back in the foreground; checking the connection", "back in the foreground and the connection did not answer; reconnecting now"} {
		if !strings.Contains(r.out.String(), want) {
			t.Errorf("missing %q:\n%s", want, r.out.String())
		}
	}
	if n := r.starts.Load(); n != 2 {
		t.Errorf("%d starts; want 2", n)
	}

	// A healthy connection at the next return is left alone.
	r.foreground()
	time.Sleep(1200 * time.Millisecond)
	if n := r.starts.Load(); n != 2 {
		t.Errorf("a connection that answers was restarted at a foreground return: %d starts\n%s", n, r.out.String())
	}
}

// A grown backoff (attempts failing while the network was not back) is not
// waited out at a foreground return: the next attempt starts at once.
func TestForegroundReturnCutsAGrownBackoff(t *testing.T) {
	r := newResumeRig(t)
	r.failUntil.Store(4)
	// Attempts 1-4 fail at once: waits of 1, 2 and 4 s, and then 8 s.
	r.waitFor("the fourth failure", 15*time.Second, func() bool { return strings.Contains(r.out.String(), "next in 8s") })
	t0 := time.Now()
	r.foreground()
	r.waitFor("ready", 5*time.Second, func() bool { return r.readyCount() == 1 })
	if took := time.Since(t0); took > 1500*time.Millisecond {
		t.Errorf("ready %v after the foreground return; the 8 s backoff was waited out\n%s", took, r.out.String())
	}
	if !strings.Contains(r.out.String(), "back in the foreground; reconnecting now") {
		t.Errorf("the cut backoff must say so:\n%s", r.out.String())
	}
}

// An attempt still not up at a foreground return, older than wakeStuck, is
// started over by the run's rebuild, once its check fails at the deadline (it
// most likely began on the connection that died), and
// one that then fails by itself is followed at once, not after a grown backoff.
func TestForegroundReturnRestartsAnAttemptNotUp(t *testing.T) {
	r := newResumeRig(t)
	r.deadAttempt.Store(1) // the first attempt never answers
	r.waitFor("the first attempt", 5*time.Second, func() bool { return r.starts.Load() == 1 })
	time.Sleep(800 * time.Millisecond) // older than wakeStuck
	t0 := time.Now()
	r.foreground()
	r.waitFor("the restart", 6*time.Second, func() bool { return r.starts.Load() == 2 })
	// The run's check of the remote rung fails at its deadline (the attempt
	// never answers), then the rebuild starts it over at once: it is older
	// than wakeStuck.
	if took := time.Since(t0); took > ladder.Builtin()[2].CheckDeadline+time.Second {
		t.Errorf("restarted %v after the foreground return; want at the check's deadline", took)
	}
	r.waitFor("ready", 5*time.Second, func() bool { return r.readyCount() == 1 })
}

// A network change during an attempt that then ends by itself: the next
// attempt starts at once (the backoff is not resumed where it had grown).
func TestNetworkChangeDuringAnAttemptResetsTheBackoff(t *testing.T) {
	netCh := make(chan struct{}, 1)
	// Set before run starts (setting it after was a data race).
	r := newResumeRig(t, func(s *supervisor) { s.netReady = netCh })
	r.failUntil.Store(2)   // attempts 1 and 2 fail at once: waits of 1 and 2 s
	r.slowFail.Store(3)    // attempt 3 fails by itself after a second and a half
	r.deadAttempt.Store(3) // and never answers meanwhile
	r.waitFor("the third attempt", 10*time.Second, func() bool { return r.starts.Load() == 3 })
	netCh <- struct{}{}
	r.waitFor("ready", 6*time.Second, func() bool { return r.readyCount() == 1 })
	if strings.Contains(r.out.String(), "next in 4s") {
		t.Errorf("the attempt that ended after a network change was followed by the grown backoff:\n%s", r.out.String())
	}
}

// A run from running that rebuilds only the page's rungs (4-6) reports
// "reconnecting" but never passes rung 3's ready: reaching running again must
// report ready (item 169).
func TestPageOnlyRebuildBackToRunningReportsReady(t *testing.T) {
	var kinds []string
	s := &supervisor{out: &syncBuf{}, url: "http://x", noBrowser: true, healthEvery: time.Hour}
	s.state = func(kind, detail string) { kinds = append(kinds, kind) }
	defer s.stopHealth()
	s.emit(StateReady, s.url) // run N reached running through rung 3
	s.onState(ladder.State{Run: 1, Phase: ladder.PhaseRunning})
	s.onState(ladder.State{Run: 2, Phase: ladder.PhaseChecking})
	s.onState(ladder.State{Run: 2, Phase: ladder.PhaseRebuilding, Rung: 4})
	s.onState(ladder.State{Run: 2, Phase: ladder.PhaseRunning})
	want := []string{StateReady, StateReconnecting, StateReady}
	if fmt.Sprint(kinds) != fmt.Sprint(want) {
		t.Fatalf("states = %v, want %v", kinds, want)
	}
	// Running again with nothing pending reports nothing more.
	s.onState(ladder.State{Run: 2, Phase: ladder.PhaseRunning})
	if len(kinds) != 3 {
		t.Fatalf("duplicate ready: %v", kinds)
	}
}
