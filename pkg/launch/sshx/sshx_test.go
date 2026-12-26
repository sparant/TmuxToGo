package sshx

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"

	"tmuxtogo/pkg/launch"
	"tmuxtogo/pkg/launch/sshx/sshtest"
)

// fixture is a server and a Transport for it, the host key pinned.
func fixture(t *testing.T, mod func(*Config)) (*sshtest.Server, *Transport) {
	t.Helper()
	key := sshtest.NewKey(t)
	srv := sshtest.Start(t, key.PublicKey())
	srv.Env = []string{"PATH=/usr/local/bin:/usr/bin:/bin", "HOME=" + srv.Dir}
	host, port, _ := net.SplitHostPort(srv.Addr)
	cfg := Config{Host: host, User: "dev", Signer: key, HostKey: srv.HostKey.PublicKey()}
	cfg.Port, _ = strconv.Atoi(port)
	if mod != nil {
		mod(&cfg)
	}
	tr, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { tr.Shutdown(context.Background()) })
	return srv, tr
}

func ctxT(t *testing.T) context.Context {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	t.Cleanup(cancel)
	return ctx
}

// connect is the ladder connecting: Run never does.
func connect(t *testing.T, tr *Transport) {
	t.Helper()
	if err := tr.Connect(ctxT(t), launch.TestingGrant(t)); err != nil {
		t.Fatalf("Connect: %v", err)
	}
}

// prewarmCtx carries the grant a spare is dialled under.
func prewarmCtx(t *testing.T, ctx context.Context) context.Context {
	return launch.WithGrant(ctx, launch.TestingGrant(t))
}

func TestRunSharesOneClient(t *testing.T) {
	srv, tr := fixture(t, nil)
	ctx := ctxT(t)
	connect(t, tr)
	out, errOut, err := tr.Run(ctx, "echo out; echo err >&2")
	if err != nil || out != "out\n" || errOut != "err\n" {
		t.Fatalf("Run = %q, %q, %v", out, errOut, err)
	}
	if _, _, err := tr.Run(ctx, "exit 3"); err == nil || !strings.Contains(err.Error(), "status 3") {
		t.Fatalf("exit 3: err = %v", err)
	}
	stderr, err := tr.RunWithStdin(ctx, "cat > f.txt", strings.NewReader("hello\n"))
	if err != nil {
		t.Fatalf("RunWithStdin: %v (%s)", err, stderr)
	}
	if b, _ := os.ReadFile(filepath.Join(srv.Dir, "f.txt")); string(b) != "hello\n" {
		t.Fatalf("stdin arrived as %q", b)
	}
	connect(t, tr) // up already: nothing to do
	if n := srv.Accepts(); n != 1 {
		t.Fatalf("%d connections for three commands, want 1 shared", n)
	}
	if tr.Local() || tr.Where() != "the target" || !strings.HasPrefix(tr.Target(), "ssh://dev@127.0.0.1:") {
		t.Fatalf("Local/Where/Target = %v %q %q", tr.Local(), tr.Where(), tr.Target())
	}
}

// lostLog collects AttemptSpec.Lost.
type lostLog struct{ n atomic.Int32 }

func (l *lostLog) lost(string) { l.n.Add(1) }

// A command with no connection up, or one dropped under it, fails and tells the
// attempt's Lost; it never dials (item 286).
func TestRunNeverDialsAndTellsLost(t *testing.T) {
	srv, tr := fixture(t, nil)
	ctx := ctxT(t)
	if _, _, err := tr.Run(ctx, "true"); !errors.Is(err, launch.ErrNoConnection) {
		t.Fatalf("Run before any connection: %v", err)
	}
	var l lostLog
	a, err := tr.Start(ctx, launch.AttemptSpec{Grant: launch.TestingGrant(t), Lost: l.lost, ForwardTo: "127.0.0.1:1"})
	if err != nil {
		t.Fatal(err)
	}
	defer a.Kill()
	waitAccepts(t, srv, 1)
	deadline := time.Now().Add(5 * time.Second)
	for tr.current() == nil && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if _, _, err := tr.Run(ctx, "true"); err != nil || l.n.Load() != 0 {
		t.Fatalf("Run on the attempt's connection: %v (lost told %d times)", err, l.n.Load())
	}
	srv.Drop()
	select {
	case <-waitChan(a):
	case <-time.After(5 * time.Second):
		t.Fatal("the attempt outlived its connection")
	}
	if _, _, err := tr.Run(ctx, "true"); !errors.Is(err, launch.ErrNoConnection) {
		t.Fatalf("Run after the drop: %v", err)
	}
	stdin := strings.NewReader("kept\n")
	if _, err := tr.RunWithStdin(ctx, "cat", stdin); !errors.Is(err, launch.ErrNoConnection) || stdin.Len() != 5 {
		t.Fatalf("RunWithStdin after the drop: %v, %d bytes left", err, stdin.Len())
	}
	if n := l.n.Load(); n != 2 {
		t.Fatalf("Lost told %d times, want 2", n)
	}
	time.Sleep(200 * time.Millisecond)
	if n := srv.Accepts(); n != 1 {
		t.Fatalf("%d connections: a command redialled", n)
	}
	// A one-shot command outside a session connects itself.
	if out, _, err := launch.ConnectOnce(tr, "test").Run(ctx, "echo once"); err != nil || out != "once\n" || srv.Accepts() != 2 {
		t.Fatalf("ConnectOnce: %q, %v, %d connections", out, err, srv.Accepts())
	}
}

// The zero Grant connects nothing.
func TestNoGrantNoConnection(t *testing.T) {
	srv, tr := fixture(t, nil)
	ctx := ctxT(t)
	if err := tr.Connect(ctx, launch.Grant{}); !errors.Is(err, launch.ErrNoGrant) {
		t.Fatalf("Connect: %v", err)
	}
	if _, err := tr.Start(ctx, launch.AttemptSpec{ForwardTo: "127.0.0.1:1"}); !errors.Is(err, launch.ErrNoGrant) {
		t.Fatalf("Start: %v", err)
	}
	tr.Prewarm(ctx)
	time.Sleep(300 * time.Millisecond)
	if n := srv.Accepts(); n != 0 {
		t.Fatalf("%d connections without a grant", n)
	}
}

func TestRunCancelled(t *testing.T) {
	_, tr := fixture(t, nil)
	connect(t, tr)
	ctx, cancel := context.WithCancel(context.Background())
	go func() { time.Sleep(300 * time.Millisecond); cancel() }()
	start := time.Now()
	_, _, err := tr.Run(ctx, "sleep 30")
	if !errors.Is(err, context.Canceled) || time.Since(start) > 5*time.Second {
		t.Fatalf("Run after cancel: %v after %v", err, time.Since(start))
	}
}

func TestHostKeys(t *testing.T) {
	t.Run("pinned mismatch", func(t *testing.T) {
		_, tr := fixture(t, func(c *Config) { c.HostKey = sshtest.NewKey(t).PublicKey() })
		err := tr.Connect(ctxT(t), launch.TestingGrant(t))
		var mm *HostKeyMismatchError
		if !errors.As(err, &mm) || mm.Want == mm.Got || !strings.HasPrefix(mm.Got, "SHA256:") {
			t.Fatalf("err = %v, want a HostKeyMismatchError", err)
		}
	})
	t.Run("unknown, nobody to ask", func(t *testing.T) {
		_, tr := fixture(t, func(c *Config) { c.HostKey = nil })
		if err := tr.Connect(ctxT(t), launch.TestingGrant(t)); !errors.Is(err, ErrHostKeyRejected) {
			t.Fatalf("err = %v, want ErrHostKeyRejected", err)
		}
	})
	t.Run("unknown, refused", func(t *testing.T) {
		_, tr := fixture(t, func(c *Config) {
			c.HostKey = nil
			c.ConfirmHostKey = func(context.Context, ssh.PublicKey) bool { return false }
		})
		if err := tr.Connect(ctxT(t), launch.TestingGrant(t)); !errors.Is(err, ErrHostKeyRejected) {
			t.Fatalf("err = %v, want ErrHostKeyRejected", err)
		}
		if tr.HostKey() != nil {
			t.Fatal("a refused key was pinned")
		}
	})
	t.Run("unknown, trusted on first use", func(t *testing.T) {
		var asked atomic.Int32
		srv, tr := fixture(t, func(c *Config) {
			c.HostKey = nil
			c.ConfirmHostKey = func(_ context.Context, k ssh.PublicKey) bool { asked.Add(1); return true }
		})
		ctx := ctxT(t)
		connect(t, tr)
		if _, _, err := tr.Run(ctx, "true"); err != nil {
			t.Fatal(err)
		}
		srv.Drop()
		time.Sleep(100 * time.Millisecond)
		connect(t, tr)
		if _, _, err := tr.Run(ctx, "true"); err != nil {
			t.Fatal(err)
		}
		if asked.Load() != 1 {
			t.Fatalf("asked %d times, want once", asked.Load())
		}
		if k := tr.HostKey(); k == nil || !bytes.Equal(k.Marshal(), srv.HostKey.PublicKey().Marshal()) {
			t.Fatal("the trusted key was not pinned")
		}
	})
}

// On an expensive path (cellular) keepalives go at the longer period, and the
// wait under way is re-timed at once both ways: the phone's radio is woken
// for a keepalive at most every ExpensiveKeepaliveEvery.
func TestExpensivePathSpacesKeepalives(t *testing.T) {
	srv, tr := fixture(t, func(c *Config) {
		c.KeepaliveEvery = 40 * time.Millisecond
		c.ExpensiveKeepaliveEvery = time.Hour
	})
	ctx := ctxT(t)
	a, err := tr.Start(ctx, launch.AttemptSpec{Grant: launch.TestingGrant(t), ForwardTo: "127.0.0.1:1"})
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	if n := srv.Keepalives(); n < 4 {
		t.Fatalf("%d keepalives in 300ms at 40ms", n)
	}
	tr.SetExpensivePath(true)
	time.Sleep(50 * time.Millisecond) // one already on its way may land
	n0 := srv.Keepalives()
	time.Sleep(400 * time.Millisecond)
	if n := srv.Keepalives() - n0; n != 0 {
		t.Fatalf("%d keepalives in 400ms on an expensive path (period an hour)", n)
	}
	tr.SetExpensivePath(false)
	time.Sleep(300 * time.Millisecond)
	if n := srv.Keepalives() - n0; n < 4 {
		t.Fatalf("%d keepalives in 300ms back on a cheap path", n)
	}
	select {
	case <-waitChan(a):
		t.Fatal("the connection ended")
	default:
	}
}

// A server that stops answering keepalives is dropped after the misses.
func TestKeepaliveDropsDeadConnection(t *testing.T) {
	srv, tr := fixture(t, func(c *Config) { c.KeepaliveEvery = 100 * time.Millisecond })
	ctx := ctxT(t)
	a, err := tr.Start(ctx, launch.AttemptSpec{Grant: launch.TestingGrant(t), ForwardTo: "127.0.0.1:1"})
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(400 * time.Millisecond) // answered keepalives keep it up
	select {
	case <-waitChan(a):
		t.Fatal("attempt ended while keepalives were answered")
	default:
	}
	srv.SetSilent(true)
	select {
	case err := <-waitChan(a):
		if !errors.Is(err, errConnLost) {
			t.Fatalf("Wait = %v, want errConnLost", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("the dead connection was not dropped")
	}
}

func waitChan(a launch.Attempt) <-chan error {
	ch := make(chan error, 1)
	go func() { ch <- a.Wait() }()
	return ch
}

// lineReader reads the remote command's stdout line by line.
type lineReader struct {
	mu    sync.Mutex
	lines []string
	buf   bytes.Buffer
}

func (l *lineReader) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.buf.Write(p)
	for {
		line, err := l.buf.ReadString('\n')
		if err != nil {
			l.buf.WriteString(line)
			return len(p), nil
		}
		l.lines = append(l.lines, strings.TrimSuffix(line, "\n"))
	}
}

func (l *lineReader) waitFor(t *testing.T, want string) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		l.mu.Lock()
		for _, s := range l.lines {
			if s == want {
				l.mu.Unlock()
				return
			}
		}
		l.mu.Unlock()
		time.Sleep(20 * time.Millisecond)
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	t.Fatalf("no line %q; have %q", want, l.lines)
}

// The supervisor's stdin: one line per attempt, open for the supervisor's
// life. Each attempt reads its own line; a killed attempt does not swallow the
// next one's; the remote command sees EOF only when the reader closes.
func TestAttemptStdin(t *testing.T) {
	srv, tr := fixture(t, nil)
	ctx := ctxT(t)
	pr, pw, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer pr.Close()
	var out lineReader
	remote := `IFS= read -r k || exit 1; echo "got:$k"; cat >/dev/null; echo "eof:$k"`

	io.WriteString(pw, "first\n")
	a1, err := tr.Start(ctx, launch.AttemptSpec{Grant: launch.TestingGrant(t), Remote: remote, ForwardTo: "127.0.0.1:1", Stdin: pr, Stdout: &out, Stderr: &out})
	if err != nil {
		t.Fatal(err)
	}
	out.waitFor(t, "got:first")
	a1.Kill()
	a1.Kill()
	if err := a1.Wait(); !errors.Is(err, errKilled) {
		t.Fatalf("killed attempt: Wait = %v", err)
	}

	io.WriteString(pw, "second\n")
	a2, err := tr.Start(ctx, launch.AttemptSpec{Grant: launch.TestingGrant(t), Remote: remote, ForwardTo: "127.0.0.1:1", Stdin: pr, Stdout: &out, Stderr: &out})
	if err != nil {
		t.Fatal(err)
	}
	out.waitFor(t, "got:second")
	time.Sleep(200 * time.Millisecond)
	select {
	case err := <-waitChan(a2):
		t.Fatalf("attempt ended while stdin was open: %v", err)
	default:
	}
	pw.Close() // the supervisor exits
	out.waitFor(t, "eof:second")
	if err := a2.Wait(); err != nil {
		t.Fatalf("attempt after stdin EOF: Wait = %v", err)
	}
	if n := srv.Accepts(); n != 2 {
		t.Fatalf("%d connections, want 2 (the kill closed the first)", n)
	}
}

// echoServer echoes each connection until EOF, then half-closes.
func echoServer(t *testing.T, network, addr string) net.Listener {
	t.Helper()
	l, err := net.Listen(network, addr)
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
			go func() {
				defer c.Close()
				io.Copy(c, c)
				if hc, ok := c.(interface{ CloseWrite() error }); ok {
					hc.CloseWrite()
				}
			}()
		}
	}()
	return l
}

func TestAttemptDial(t *testing.T) {
	sock := filepath.Join(t.TempDir(), "w.sock")
	tcp := echoServer(t, "tcp", "127.0.0.1:0")
	echoServer(t, "unix", sock)
	for _, to := range []string{tcp.Addr().String(), sock} {
		t.Run(to, func(t *testing.T) {
			_, tr := fixture(t, nil)
			ctx := ctxT(t)
			a, err := tr.Start(ctx, launch.AttemptSpec{Grant: launch.TestingGrant(t), ForwardTo: to})
			if err != nil {
				t.Fatal(err)
			}
			for i := 0; i < 3; i++ {
				c, err := a.Dial(ctx)
				if err != nil {
					t.Fatal(err)
				}
				io.WriteString(c, "hello")
				hc, ok := c.(interface{ CloseWrite() error })
				if !ok {
					t.Fatal("the conn has no CloseWrite")
				}
				hc.CloseWrite()
				b, err := io.ReadAll(c)
				c.Close()
				if err != nil || string(b) != "hello" {
					t.Fatalf("echo = %q, %v", b, err)
				}
			}
			a.Kill()
			if _, err := a.Dial(ctx); err == nil {
				t.Fatal("Dial after Kill succeeded")
			}
		})
	}
}

// A service's forward (item 106) is a direct-tcpip channel on the attempt's
// connection, to the remote's loopback only.
func TestAttemptDialRemote(t *testing.T) {
	svc := echoServer(t, "tcp", "127.0.0.1:0")
	_, tr := fixture(t, nil)
	ctx := ctxT(t)
	a, err := tr.Start(ctx, launch.AttemptSpec{Grant: launch.TestingGrant(t), ForwardTo: "127.0.0.1:1"})
	if err != nil {
		t.Fatal(err)
	}
	pd, ok := a.(launch.PortDialer)
	if !ok {
		t.Fatal("the attempt is not a launch.PortDialer")
	}
	c, err := pd.DialRemote(ctx, svc.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	io.WriteString(c, "svc")
	c.(interface{ CloseWrite() error }).CloseWrite()
	if b, err := io.ReadAll(c); err != nil || string(b) != "svc" {
		t.Fatalf("echo = %q, %v", b, err)
	}
	c.Close()
	if _, err := pd.DialRemote(ctx, "10.0.0.1:80"); err == nil {
		t.Fatal("a channel to another machine was opened")
	}
	a.Kill()
	if _, err := pd.DialRemote(ctx, svc.Addr().String()); err == nil {
		t.Fatal("DialRemote after Kill succeeded")
	}
}

// With no remote command, the attempt ends with the connection.
func TestAttemptNoRemoteEndsWithConnection(t *testing.T) {
	srv, tr := fixture(t, nil)
	a, err := tr.Start(ctxT(t), launch.AttemptSpec{Grant: launch.TestingGrant(t), ForwardTo: "127.0.0.1:1"})
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	srv.Drop()
	select {
	case err := <-waitChan(a):
		if !errors.Is(err, errConnLost) {
			t.Fatalf("Wait = %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("attempt outlived its connection")
	}
}

// An attempt that cannot connect still starts, and ends saying why: the
// supervisor treats a Start error as fatal, a Wait error as a reconnect.
func TestAttemptUnreachable(t *testing.T) {
	srv, tr := fixture(t, nil)
	srv.SetRefuse(true)
	a, err := tr.Start(ctxT(t), launch.AttemptSpec{Grant: launch.TestingGrant(t), Remote: "true", ForwardTo: "127.0.0.1:1"})
	if err != nil {
		t.Fatalf("Start = %v, want nil", err)
	}
	if err := a.Wait(); err == nil {
		t.Fatal("Wait = nil for an unreachable server")
	}
}

func TestKillConcurrentAndCtx(t *testing.T) {
	_, tr := fixture(t, nil)
	ctx, cancel := context.WithCancel(context.Background())
	a, _ := tr.Start(ctx, launch.AttemptSpec{Grant: launch.TestingGrant(t), Remote: "sleep 30", ForwardTo: "127.0.0.1:1"})
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); a.Kill() }()
	}
	wg.Wait()
	select {
	case <-waitChan(a):
	case <-time.After(5 * time.Second):
		t.Fatal("Kill did not end the attempt")
	}
	b, _ := tr.Start(ctx, launch.AttemptSpec{Grant: launch.TestingGrant(t), Remote: "sleep 30", ForwardTo: "127.0.0.1:1"})
	time.Sleep(200 * time.Millisecond)
	cancel()
	select {
	case <-waitChan(b):
	case <-time.After(5 * time.Second):
		t.Fatal("cancelling Start's ctx did not end the attempt")
	}
}

// Shutdown leaves nothing running.
func TestShutdownLeavesNoGoroutines(t *testing.T) {
	before := runtime.NumGoroutine()
	srv, tr := fixture(t, nil)
	ctx, cancel := context.WithCancel(context.Background())
	tr.Connect(ctx, launch.TestingGrant(t))
	tr.Run(ctx, "true")
	pr, pw, _ := os.Pipe()
	io.WriteString(pw, "k\n")
	a, _ := tr.Start(ctx, launch.AttemptSpec{Grant: launch.TestingGrant(t), Remote: "read k; cat", ForwardTo: "127.0.0.1:1", Stdin: pr})
	time.Sleep(200 * time.Millisecond)
	cancel()
	a.Wait()
	tr.Shutdown(context.Background())
	pw.Close()
	pr.Close()
	srv.Close()
	deadline := time.Now().Add(5 * time.Second)
	for runtime.NumGoroutine() > before && time.Now().Before(deadline) {
		time.Sleep(50 * time.Millisecond)
	}
	if n := runtime.NumGoroutine(); n > before {
		buf := make([]byte, 1<<16)
		t.Fatalf("%d goroutines, %d before:\n%s", n, before, buf[:runtime.Stack(buf, true)])
	}
}

// Prewarm: a spare connection dialled ahead is what the next dial takes after
// the current connection died — one dial in all, not one after the other.
func TestPrewarmedSpareIsTakenByTheNextDial(t *testing.T) {
	srv, tr := fixture(t, nil)
	ctx := ctxT(t)
	connect(t, tr)
	if _, _, err := tr.Run(ctx, "true"); err != nil {
		t.Fatal(err)
	}
	tr.Prewarm(prewarmCtx(t, ctx))
	tr.Prewarm(prewarmCtx(t, ctx)) // one at a time
	deadline := time.Now().Add(5 * time.Second)
	for srv.Accepts() < 2 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if n := srv.Accepts(); n != 2 {
		t.Fatalf("%d connections after two Prewarms, want the current one and one spare", n)
	}
	// The current connection dies (as a suspended app's does); the next
	// command takes the spare instead of dialling.
	tr.mu.Lock()
	cur := tr.cur
	tr.mu.Unlock()
	cur.close()
	<-cur.done
	connect(t, tr)
	if out, _, err := tr.Run(ctx, "echo spare"); err != nil || out != "spare\n" {
		t.Fatalf("Run after the current connection died: %q, %v", out, err)
	}
	if n := srv.Accepts(); n != 2 {
		t.Fatalf("%d connections: the spare was not used", n)
	}
}

// A connect while a Prewarm is still dialling waits for it
// rather than dialling a second one.
func TestDialWaitsForAPrewarmUnderWay(t *testing.T) {
	srv, tr := fixture(t, nil)
	ctx := ctxT(t)
	tr.Prewarm(prewarmCtx(t, ctx))
	connect(t, tr)
	if out, _, err := tr.Run(ctx, "echo one"); err != nil || out != "one\n" {
		t.Fatalf("Run: %q, %v", out, err)
	}
	if n := srv.Accepts(); n != 1 {
		t.Fatalf("%d connections, want the prewarmed one only", n)
	}
}

// No pinned host key: no Prewarm (a dial could ask the person a question).
func TestPrewarmNeedsAPinnedKey(t *testing.T) {
	srv, tr := fixture(t, func(c *Config) { c.HostKey = nil })
	tr.Prewarm(prewarmCtx(t, ctxT(t)))
	time.Sleep(300 * time.Millisecond)
	if n := srv.Accepts(); n != 0 {
		t.Fatalf("%d connections without a pinned key", n)
	}
}

// A path change closes the connection and the spare, both dialled on the old path; the next
// dial is fresh.
func TestAbandonDiscardsConnectionAndSpare(t *testing.T) {
	srv, tr := fixture(t, nil)
	ctx := ctxT(t)
	connect(t, tr)
	if _, _, err := tr.Run(ctx, "true"); err != nil {
		t.Fatal(err)
	}
	tr.Prewarm(prewarmCtx(t, ctx))
	waitAccepts(t, srv, 2)
	tr.mu.Lock()
	cur, sp := tr.cur, tr.spare
	tr.mu.Unlock()
	if sp == nil {
		t.Fatal("no spare")
	}
	tr.Abandon()
	if !cur.dead() || !sp.dead() {
		t.Fatal("the old connection or the spare is still alive after Abandon")
	}
	connect(t, tr)
	if out, _, err := tr.Run(ctx, "echo fresh"); err != nil || out != "fresh\n" {
		t.Fatalf("Run after Abandon: %q, %v", out, err)
	}
	if n := srv.Accepts(); n != 3 {
		t.Fatalf("%d connections, want 3 (the dead pair, then a fresh dial)", n)
	}
}

// A spare still being dialled when the path changes is dropped when it lands.
func TestAbandonDuringPrewarmDropsTheLandedSpare(t *testing.T) {
	srv, tr := fixture(t, nil)
	ctx := ctxT(t)
	tr.Prewarm(prewarmCtx(t, ctx))
	tr.Abandon() // before the dial can have finished
	waitAccepts(t, srv, 1)
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		tr.mu.Lock()
		busy := tr.prewarm != nil
		tr.mu.Unlock()
		if !busy {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	tr.mu.Lock()
	sp := tr.spare
	tr.mu.Unlock()
	if sp != nil {
		t.Fatal("a spare dialled on the old path was kept")
	}
}

// A spare older than spareKeep by the wall clock (the app slept; its timer did not run) is
// not used, and Prewarm replaces it.
func TestStaleSpareIsNotTaken(t *testing.T) {
	srv, tr := fixture(t, nil)
	ctx := ctxT(t)
	tr.Prewarm(prewarmCtx(t, ctx))
	waitAccepts(t, srv, 1)
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
		tr.mu.Lock()
		ok := tr.spare != nil
		tr.mu.Unlock()
		if ok {
			break
		}
	}
	tr.mu.Lock()
	old := tr.spare
	old.born = time.Now().Add(-2 * spareKeep)
	tr.mu.Unlock()
	connect(t, tr)
	if _, _, err := tr.Run(ctx, "true"); err != nil {
		t.Fatal(err)
	}
	if !old.dead() {
		t.Fatal("the stale spare was not closed")
	}
	if n := srv.Accepts(); n != 2 {
		t.Fatalf("%d connections, want 2 (stale spare, fresh dial)", n)
	}
}

func waitAccepts(t *testing.T, srv *sshtest.Server, n int) {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); srv.Accepts() < n && time.Now().Before(deadline); {
		time.Sleep(10 * time.Millisecond)
	}
	if srv.Accepts() < n {
		t.Fatalf("%d connections, want %d", srv.Accepts(), n)
	}
}

// traceLog collects Config.Trace lines.
type traceLog struct {
	mu    sync.Mutex
	lines []string
}

func (l *traceLog) add(cat, msg string) {
	l.mu.Lock()
	l.lines = append(l.lines, cat+": "+msg)
	l.mu.Unlock()
}

func (l *traceLog) text() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return strings.Join(l.lines, "\n")
}

func TestTraceTellsDialAttemptAndAbandon(t *testing.T) {
	var tl traceLog
	_, tr := fixture(t, func(c *Config) { c.Trace = tl.add })
	ctx := ctxT(t)
	a, err := tr.Start(ctx, launch.AttemptSpec{Grant: launch.TestingGrant(t), Remote: "sleep 30", ForwardTo: "127.0.0.1:1"})
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(500 * time.Millisecond)
	tr.Abandon()
	_ = a.Wait()
	got := tl.text()
	for _, want := range []string{"dial: dialling 127.0.0.1:", "dial: DNS for 127.0.0.1 answered in", "dial: TCP connected in", "IPv4, local 127.0.0.1 on",
		"ssh: handshake", "authenticated", "attempt: #1 started", "attempt: #1 remote command running", "spare: Abandon: connection closed", "attempt: #1 ended"} {
		if !strings.Contains(got, want) {
			t.Errorf("trace lacks %q:\n%s", want, got)
		}
	}
}

func TestTraceDialFailureSaysWhere(t *testing.T) {
	var tl traceLog
	srv, tr := fixture(t, func(c *Config) { c.Trace = tl.add; c.DialTimeout = time.Second })
	srv.SetRefuse(true)
	_ = tr.Connect(ctxT(t), launch.TestingGrant(t))
	if got := tl.text(); !strings.Contains(got, "failed") {
		t.Fatalf("no failure traced:\n%s", got)
	}
}

func TestRunQuietUsesTheConnectionThatIsUpAndNeverDials(t *testing.T) {
	srv, tr := fixture(t, nil)
	ctx := ctxT(t)
	if err := tr.RunQuiet(ctx, "true", strings.NewReader("")); err == nil {
		t.Fatal("RunQuiet dialled by itself")
	}
	if srv.Accepts() != 0 {
		t.Fatalf("%d connections made", srv.Accepts())
	}
	connect(t, tr)
	if _, _, err := tr.Run(ctx, "true"); err != nil {
		t.Fatal(err)
	}
	if err := tr.RunQuiet(ctx, "cat > q.txt", strings.NewReader("quiet\n")); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(srv.Dir, "q.txt")); string(b) != "quiet\n" {
		t.Fatalf("stdin arrived as %q", b)
	}
	if err := tr.RunQuiet(ctx, "echo bad >&2; exit 4", strings.NewReader("")); err == nil || !strings.Contains(err.Error(), "bad") {
		t.Fatalf("exit 4: %v", err)
	}
	if srv.Accepts() != 1 {
		t.Fatalf("%d connections, want the one shared", srv.Accepts())
	}
}

func TestRunQuietTimeoutLeavesTheConnectionAlone(t *testing.T) {
	srv, tr := fixture(t, nil)
	ctx := ctxT(t)
	connect(t, tr)
	if _, _, err := tr.Run(ctx, "true"); err != nil {
		t.Fatal(err)
	}
	short, cancel := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancel()
	if err := tr.RunQuiet(short, "sleep 30", strings.NewReader("")); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("err = %v", err)
	}
	if out, _, err := tr.Run(ctx, "echo still"); err != nil || out != "still\n" {
		t.Fatalf("the connection was disturbed: %q %v", out, err)
	}
	if srv.Accepts() != 1 {
		t.Fatalf("%d connections: the timed-out upload closed the shared one", srv.Accepts())
	}
}
