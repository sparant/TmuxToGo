package launch

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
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

// 401 is a live webtmux asking for basic auth, not a failure.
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
// 46s and 64s gaps). Still not up nudgeStuck after it began, it is started over
// at once, without a backoff. Without a nudge, a slow attempt is left alone.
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

	// Nudged early in a fresh attempt: spared until the bound, then started over.
	time.Sleep(200 * time.Millisecond)
	netCh <- struct{}{}
	time.Sleep(500 * time.Millisecond)
	if n := starts.Load(); n != 2 {
		t.Fatalf("a young attempt was cut before the bound: %d starts; console:\n%s", n, out.String())
	}
	waitFor("the bounded restart", 3*time.Second, func() bool { return starts.Load() == 3 })

	// One that comes up within the bound is left alone.
	netCh <- struct{}{}
	serving.Store(true)
	waitFor("ready", 5*time.Second, func() bool { return strings.Contains(out.String(), "ready: ") })
	time.Sleep(2 * time.Second)
	if n := starts.Load(); n != 3 {
		t.Fatalf("an attempt that came up within the bound was restarted: %d starts; console:\n%s", n, out.String())
	}
}
