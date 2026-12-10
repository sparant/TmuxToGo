package launch

import (
	"context"
	"errors"
	"io"
	"net"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"tmuxtogo/pkg/launch/ladder"
)

// takenListener is a real listener whose Accept fails `fails` times with err
// before passing through. With closeInner, the first failure also closes the
// real socket, as iOS reclaiming it does: the port is free to bind again.
type takenListener struct {
	net.Listener
	err        error
	fails      atomic.Int32
	closeInner bool
	accepts    atomic.Int32
}

func (l *takenListener) Accept() (net.Conn, error) {
	l.accepts.Add(1)
	if l.fails.Add(-1) >= 0 {
		if l.closeInner {
			l.Listener.Close()
		}
		return nil, l.err
	}
	return l.Listener.Accept()
}

// badFD is what Accept on a reclaimed socket returns.
var badFD = &net.OpError{Op: "accept", Net: "tcp", Err: os.NewSyscallError("accept", syscall.EBADF)}

// echoServer answers each connection by echoing it; its port is the forward.
func echoServer(t *testing.T) int {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			go func() { defer c.Close(); _, _ = io.Copy(c, c) }()
		}
	}()
	return l.Addr().(*net.TCPAddr).Port
}

// recordingListen is a frontListen that notes each address asked for and
// answers with fail (nil: a real listen).
type recordingListen struct {
	mu    sync.Mutex
	addrs []string
	fail  error
}

func (r *recordingListen) listen(_ Grant, addr string) (net.Listener, error) {
	r.mu.Lock()
	r.addrs = append(r.addrs, addr)
	r.mu.Unlock()
	if r.fail != nil {
		return nil, r.fail
	}
	return net.Listen("tcp", addr)
}

func (r *recordingListen) calls() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]string(nil), r.addrs...)
}

func serveFrontAsync(s *supervisor, ctx context.Context, l net.Listener) chan struct{} {
	done := make(chan struct{})
	go func() { s.serveFront(ctx, l); close(done) }()
	return done
}

func echoThrough(addr string) error {
	c, err := net.DialTimeout("tcp", addr, time.Second)
	if err != nil {
		return err
	}
	defer c.Close()
	_ = c.SetDeadline(time.Now().Add(3 * time.Second))
	if _, err := c.Write([]byte("ping")); err != nil {
		return err
	}
	buf := make([]byte, 4)
	if _, err := io.ReadFull(c, buf); err != nil {
		return err
	}
	if string(buf) != "ping" {
		return errors.New("echo came back as " + string(buf))
	}
	return nil
}

// The browser's port taken away with an accept error: serveFront does not
// listen again by itself; the ladder hears of it (Dropped(listener)), rung 1's
// check fails, and its rebuild listens on the same address, which then serves.
func TestFrontTakenAwayIsListenedOnAgainByTheRungOnly(t *testing.T) {
	inner, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := inner.Addr().String()
	l := &takenListener{Listener: inner, err: badFD, closeInner: true}
	l.fails.Store(1)
	rec := &recordingListen{}
	out := &syncBuf{}
	s := &supervisor{ssh: newFakeTarget(t, probeNothingRunning), out: out, kick: make(chan struct{}, 1), frontListen: rec.listen}
	s.cur.Store(&liveAttempt{dialTo(echoServer(t))})
	s.runner = ladder.NewRunner(ladder.RunnerConfig{Rungs: []ladder.Rung{listenerRung{s}},
		OnLog: func(line string) { io.WriteString(out, line+"\n") }})
	ctx, cancel := context.WithCancel(context.Background())
	done := serveFrontAsync(s, ctx, l)

	waitUntil(t, out, "the rung's rebuild", 10*time.Second, func() bool { return strings.Contains(out.String(), "rebuilt 1 listener ok") })
	if !strings.Contains(out.String(), "(dropped) 1 listener FAIL") {
		t.Errorf("the accept loop's end did not start a run:\n%s", out.String())
	}
	if got := rec.calls(); len(got) != 1 || got[0] != addr {
		t.Fatalf("re-listened on %v, want exactly [%s]", got, addr)
	}
	if err := echoThrough(addr); err != nil {
		t.Fatalf("the page's port does not serve after the re-listen: %v", err)
	}
	if err := echoThrough(addr); err != nil {
		t.Fatalf("second connection: %v", err)
	}
	if n := strings.Count(out.String(), "taken away"); n != 1 {
		t.Errorf("want one taken-away line, got %d in %q", n, out.String())
	}
	if !strings.Contains(out.String(), addr) {
		t.Errorf("log line does not name %s: %q", addr, out.String())
	}

	s.runner.Stop()
	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("serveFront did not return after the context ended")
	}
	// The new listener is closed with the context: the port is free again.
	l2, err := net.Listen("tcp", addr)
	if err != nil {
		t.Fatalf("the re-made listener was left open: %v", err)
	}
	l2.Close()
}

// Without the ladder nothing listens again: serveFront waits for the
// listener rung 1 makes.
func TestServeFrontDoesNotListenAgainByItself(t *testing.T) {
	inner, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := inner.Addr().String()
	l := &takenListener{Listener: inner, err: badFD, closeInner: true}
	l.fails.Store(1)
	rec := &recordingListen{}
	s := &supervisor{ssh: newFakeTarget(t, probeNothingRunning), out: io.Discard, kick: make(chan struct{}, 1), frontListen: rec.listen}
	s.cur.Store(&liveAttempt{dialTo(echoServer(t))})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	serveFrontAsync(s, ctx, l)
	waitFor(t, func() bool { return l.accepts.Load() > 0 })
	time.Sleep(500 * time.Millisecond)
	if got := rec.calls(); len(got) != 0 {
		t.Fatalf("serveFront listened again by itself: %v", got)
	}
	if err := s.checkListener(context.Background()); err == nil {
		t.Fatal("rung 1's check passed with the browser's port gone")
	}
	if err := s.relisten(context.Background(), TestingGrant(t)); err != nil {
		t.Fatal(err)
	}
	if err := echoThrough(addr); err != nil {
		t.Fatalf("serveFront did not take the rung's listener: %v", err)
	}
}

// The rebuild's listen backs off from 100 ms and stops at its deadline (the
// ladder's back-off and next run try again), and after the launcher stops.
func TestFrontRelistenBacksOffWithinTheRebuildsDeadline(t *testing.T) {
	inner, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	rec := &recordingListen{fail: syscall.EADDRINUSE} // someone else has the port
	s := &supervisor{ssh: newFakeTarget(t, probeNothingRunning), out: io.Discard, kick: make(chan struct{}, 1), frontListen: rec.listen}
	ctx, cancel := context.WithCancel(context.Background())
	done := serveFrontAsync(s, ctx, inner)
	waitFor(t, func() bool { return s.declaredListeners()[0].addr != "" })

	rctx, rcancel := context.WithTimeout(context.Background(), time.Second)
	defer rcancel()
	err = s.listenFrontAgain(rctx, TestingGrant(t))
	// 100+200+400 ms of waits fit in a second: tries at 0, .1, .3, .7 s. A
	// busy loop would be thousands.
	if n := len(rec.calls()); err == nil || n < 2 || n > 5 {
		t.Errorf("%d listen tries in 1s (err %v), want 2..5 (backoff from 100 ms) and an error", n, err)
	}
	n := len(rec.calls())
	time.Sleep(300 * time.Millisecond)
	if m := len(rec.calls()); m != n {
		t.Errorf("listen tried %d more times after the rebuild returned", m-n)
	}
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("serveFront did not return after the context ended")
	}
	if err := s.listenFrontAgain(context.Background(), TestingGrant(t)); err == nil || len(rec.calls()) != n {
		t.Errorf("listened after the launcher stopped: %v", err)
	}
}

func TestServeFrontBackoffIsCapped(t *testing.T) {
	wait := relistenMin
	for i := 0; i < 10; i++ {
		wait = min(2*wait, relistenMax)
	}
	if relistenMin != 100*time.Millisecond || wait != 2*time.Second {
		t.Errorf("backoff runs %v → %v, want 100ms → 2s", relistenMin, wait)
	}
}

func TestServeFrontTemporaryErrorKeepsTheListener(t *testing.T) {
	inner, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := inner.Addr().String()
	// EMFILE: out of descriptors for a moment. The listener is fine.
	l := &takenListener{Listener: inner, err: &net.OpError{Op: "accept", Net: "tcp", Err: os.NewSyscallError("accept", syscall.EMFILE)}}
	l.fails.Store(3)
	rec := &recordingListen{}
	s := &supervisor{out: io.Discard, kick: make(chan struct{}, 1), frontListen: rec.listen}
	s.cur.Store(&liveAttempt{dialTo(echoServer(t))})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	serveFrontAsync(s, ctx, l)
	if err := echoThrough(addr); err != nil {
		t.Fatalf("does not serve after temporary errors: %v", err)
	}
	if got := rec.calls(); len(got) != 0 {
		t.Errorf("re-listened on a temporary error: %v", got)
	}
}

func TestServeFrontCancelDoesNotRelisten(t *testing.T) {
	inner, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	rec := &recordingListen{}
	s := &supervisor{out: io.Discard, kick: make(chan struct{}, 1), frontListen: rec.listen}
	ctx, cancel := context.WithCancel(context.Background())
	done := serveFrontAsync(s, ctx, inner)
	time.Sleep(50 * time.Millisecond)
	cancel() // closes the listener under Accept: net.ErrClosed, but ours
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("serveFront did not return after the context ended")
	}
	if got := rec.calls(); len(got) != 0 {
		t.Errorf("re-listened after the context ended: %v", got)
	}
}

func TestListenerGone(t *testing.T) {
	for _, c := range []struct {
		err  error
		gone bool
	}{
		{badFD, true},
		{net.ErrClosed, true},
		{&net.OpError{Op: "accept", Err: net.ErrClosed}, true},
		{&net.OpError{Op: "accept", Err: os.NewSyscallError("accept", syscall.EINVAL)}, true},
		{&net.OpError{Op: "accept", Err: os.NewSyscallError("accept", syscall.ENOTSOCK)}, true},
		{&net.OpError{Op: "accept", Err: os.NewSyscallError("accept", syscall.EMFILE)}, false},
		{&net.OpError{Op: "accept", Err: os.NewSyscallError("accept", syscall.ENFILE)}, false},
		{&net.OpError{Op: "accept", Err: os.NewSyscallError("accept", syscall.EINTR)}, false},
		{&net.OpError{Op: "accept", Err: os.NewSyscallError("accept", syscall.EAGAIN)}, false},
		{&net.OpError{Op: "accept", Err: syscall.EBADF}, false}, // no SyscallError: not read, retried
		{errors.New("something else"), false},
	} {
		if got := listenerGone(c.err); got != c.gone {
			t.Errorf("listenerGone(%v) = %v, want %v", c.err, got, c.gone)
		}
	}
}
