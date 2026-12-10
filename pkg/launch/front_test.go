package launch

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// fakeTunnel stands in for `ssh -L`: each attempt serves HTTP on the forward
// port the supervisor picked, answering or hanging as told, and is "alive" as
// long as a sleep process the supervisor can kill.
type fakeTunnel struct {
	starts atomic.Int32
	failN  int32       // the first failN attempts exit at once, as an unreachable server does
	hang   atomic.Bool // accept but never answer: a dead connection ssh still holds
	mu     sync.Mutex
	hosts  []string // Host headers seen, through the front port
	srvs   []*http.Server
}

func (f *fakeTunnel) cmd(ctx context.Context, port int, _, _ string) *exec.Cmd {
	n := f.starts.Add(1)
	if n <= f.failN {
		return exec.CommandContext(ctx, "sh", "-c", "exit 255")
	}
	srv := &http.Server{Addr: fmt.Sprintf("127.0.0.1:%d", port), Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if f.hang.Load() {
			<-r.Context().Done()
			return
		}
		if r.Header.Get(probeHeader) == "" {
			f.mu.Lock()
			f.hosts = append(f.hosts, r.Host)
			f.mu.Unlock()
		}
		w.WriteHeader(http.StatusOK)
	})}
	f.mu.Lock()
	f.srvs = append(f.srvs, srv)
	f.mu.Unlock()
	go func() { _ = srv.ListenAndServe() }()
	return exec.CommandContext(ctx, "sleep", "30")
}

func (f *fakeTunnel) close() {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, s := range f.srvs {
		s.Close()
	}
}

func startFrontSupervisor(t *testing.T, f *fakeTunnel) (*supervisor, *syncBuf) {
	t.Helper()
	front, err := freeLocalPort()
	if err != nil {
		t.Fatal(err)
	}
	out := &syncBuf{}
	s := &supervisor{
		ssh:       &testTransport{target: "fake"},
		local:     front,
		url:       fmt.Sprintf("http://127.0.0.1:%d/", front),
		out:       out,
		noBrowser: true,
		netReady:  make(chan struct{}), // never: these tests are about the browser
		start:     testExecStart(f.cmd, true),
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { _ = s.run(ctx); close(done) }()
	t.Cleanup(func() { cancel(); <-done; f.close() })
	return s, out
}

func waitUntil(t *testing.T, out *syncBuf, what string, within time.Duration, ok func() bool) {
	t.Helper()
	for deadline := time.Now().Add(within); !ok(); {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s; console:\n%s", what, out.String())
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// browserGet is the page: a request on the browser's port, with a timeout
// like the page's own.
func browserGet(s *supervisor, timeout time.Duration) (int, error) {
	resp, err := (&http.Client{Timeout: timeout}).Get(s.url)
	if err != nil {
		return 0, err
	}
	resp.Body.Close()
	return resp.StatusCode, nil
}

// The launcher's port carries the browser's traffic untouched — Host still
// names the browser's port, which tmuxtogo's Host and Origin checks rely on —
// and a healthy tunnel is never restarted for being used.
func TestFrontPortPassesTrafficThroughUnchanged(t *testing.T) {
	f := &fakeTunnel{}
	s, out := startFrontSupervisor(t, f)
	waitUntil(t, out, "ready", 10*time.Second, func() bool { return strings.Contains(out.String(), "ready: ") })
	for i := 0; i < 5; i++ {
		if code, err := browserGet(s, 3*time.Second); err != nil || code != http.StatusOK {
			t.Fatalf("request %d through the front port: %d %v", i, code, err)
		}
	}
	time.Sleep(300 * time.Millisecond)
	if n := f.starts.Load(); n != 1 {
		t.Fatalf("browser traffic restarted a healthy tunnel: %d starts\n%s", n, out.String())
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	want := fmt.Sprintf("127.0.0.1:%d", s.local)
	for _, h := range f.hosts {
		if h != want {
			t.Fatalf("Host reached tmuxtogo as %q, want the browser's %q", h, want)
		}
	}
	if len(f.hosts) == 0 {
		t.Fatal("no browser request reached the far side")
	}
}

// A tunnel that answered and then went dead (ssh still holding a connection
// the network took away) is found out the moment the browser knocks, not
// after the ~15s of failed health checks it otherwise takes.
func TestBrowserKnockBouncesADeadTunnelAtOnce(t *testing.T) {
	f := &fakeTunnel{}
	s, out := startFrontSupervisor(t, f)
	waitUntil(t, out, "ready", 10*time.Second, func() bool { return strings.Contains(out.String(), "ready: ") })

	f.hang.Store(true)
	go func() { _, _ = browserGet(s, 10*time.Second) }()
	waitUntil(t, out, "the bounce", 5*time.Second, func() bool { return f.starts.Load() >= 2 })
	if !strings.Contains(out.String(), "the browser reconnected and the tunnel was not answering") {
		t.Errorf("the bounce must say the browser found it:\n%s", out.String())
	}

	// The next attempt answers, and the page's next try gets through.
	f.hang.Store(false)
	if code, err := browserGet(s, 10*time.Second); err != nil || code != http.StatusOK {
		t.Fatalf("after the bounce: %d %v\n%s", code, err, out.String())
	}
}

// Mid-backoff, a browser connection cuts the wait short — and is held, not
// refused, until the tunnel is back, so that same request succeeds.
func TestBrowserKnockCutsTheBackoff(t *testing.T) {
	f := &fakeTunnel{failN: 3}
	s, out := startFrontSupervisor(t, f)
	waitUntil(t, out, "a 4s backoff", 10*time.Second, func() bool { return strings.Contains(out.String(), "next in 4s") })

	knocked := time.Now()
	code, err := browserGet(s, 15*time.Second)
	took := time.Since(knocked)
	if err != nil || code != http.StatusOK {
		t.Fatalf("the held request: %d %v\n%s", code, err, out.String())
	}
	if took > 3500*time.Millisecond {
		t.Fatalf("the knock did not cut a 4s backoff: answered after %v\n%s", took, out.String())
	}
	if !strings.Contains(out.String(), "the browser is waiting; reconnecting now") {
		t.Errorf("the cut backoff must say why:\n%s", out.String())
	}
}

// The browser's port is reachable from this machine only.
func TestFrontListensOnLoopbackOnly(t *testing.T) {
	l, err := listenFront(TestingGrant(t), 0)
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	if ip := l.Addr().(*net.TCPAddr).IP; !ip.IsLoopback() {
		t.Fatalf("front port bound to %v, want loopback", ip)
	}
}

// dialTo is an attempt whose forward is a port that is already listening.
type dialTo int

func (p dialTo) Dial(ctx context.Context) (net.Conn, error) {
	var d net.Dialer
	return d.DialContext(ctx, "tcp", fmt.Sprintf("127.0.0.1:%d", int(p)))
}
func (dialTo) Wait() error { select {} }
func (dialTo) Kill()       {}
