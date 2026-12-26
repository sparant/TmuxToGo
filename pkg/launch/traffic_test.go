package launch

import (
	"bytes"
	"context"
	"io"
	"net"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestHumanBytes(t *testing.T) {
	for n, want := range map[int64]string{
		0:             "0 B",
		1023:          "1023 B",
		1024:          "1.0 KB",
		1536:          "1.5 KB",
		5 << 20:       "5.0 MB",
		3 << 30:       "3.0 GB",
		2 << 40:       "2.0 TB",
		(1 << 20) - 1: "1024.0 KB",
	} {
		if got := humanBytes(n); got != want {
			t.Errorf("humanBytes(%d) = %q, want %q", n, got, want)
		}
	}
}

func TestTrafficSetting(t *testing.T) {
	if trafficSetting(0) >= 0 || trafficSetting(-time.Second) >= 0 {
		t.Error("--traffic-every 0 must turn the report off")
	}
	if got := trafficSetting(30 * time.Second); got != 30*time.Second {
		t.Errorf("trafficSetting(30s) = %v", got)
	}
}

// syncBuffer is a bytes.Buffer safe to read while the reporter writes.
type syncBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *syncBuffer) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuffer) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

// fakeClock is a settable clock for traffic.now.
type fakeClock struct{ t time.Time }

func (c *fakeClock) now() time.Time                  { return c.t }
func (c *fakeClock) step(d time.Duration) *fakeClock { c.t = c.t.Add(d); return c }

// A request's wait for its answer is active time; the idle time between
// exchanges is not.
func TestTrafficActiveTime(t *testing.T) {
	c := &fakeClock{t: time.Unix(1000, 0)}
	tr := &traffic{now: c.now}

	tr.add(500, true)   // request
	c.step(time.Second) // the server thinks for 1s
	tr.add(4000, false) // answer, in three reads
	c.step(50 * time.Millisecond)
	tr.add(4000, false)
	c.step(50 * time.Millisecond)
	tr.add(4000, false)
	if s := tr.snap(); s.active != 1100*time.Millisecond || s.requests != 1 {
		t.Fatalf("open period: active %v, %d requests", s.active, s.requests)
	}

	c.step(10 * time.Second) // idle: must not count
	tr.add(100, false)       // a push nobody asked for
	s := tr.snap()
	if want := 1100*time.Millisecond + readQuantum; s.active != want {
		t.Errorf("active %v after an idle gap, want %v", s.active, want)
	}
	if s.requests != 1 || s.down != 12100 || s.up != 500 {
		t.Errorf("got %+v", s)
	}
}

// A request with no answer keeps its period open only for responseWait.
func TestTrafficUnansweredRequest(t *testing.T) {
	c := &fakeClock{t: time.Unix(1000, 0)}
	tr := &traffic{now: c.now}
	tr.add(10, true)
	if q := tr.quiet(c.step(responseWait).t); q != 0 {
		t.Errorf("quiet %v while still awaiting the answer", q)
	}
	if q := tr.quiet(c.step(time.Second).t); q != responseWait+time.Second {
		t.Errorf("quiet %v once the wait ran out", q)
	}
	tr.add(10, false) // a late answer starts a new period, and still counts
	if s := tr.snap(); s.active != readQuantum || s.requests != 1 {
		t.Errorf("got %+v", s)
	}
}

// The first load gets its line once it settles; then a line per busy
// interval; quiet intervals print nothing; the end prints the totals.
func TestReportTraffic(t *testing.T) {
	var out syncBuffer
	tr := &traffic{}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		reportTraffic(ctx, &out, tr, 100*time.Millisecond, 30*time.Millisecond, time.Hour, nil)
	}()

	time.Sleep(150 * time.Millisecond)
	if s := out.String(); s != "" {
		t.Fatalf("nothing moved, yet printed %q", s)
	}
	tr.add(2048, true)
	tr.add(3<<20, false)
	waitFor(t, func() bool { return strings.Contains(out.String(), "first load") })
	time.Sleep(250 * time.Millisecond) // quiet intervals: nothing more
	if n := strings.Count(out.String(), "traffic"); n != 1 {
		t.Fatalf("quiet intervals printed: %q", out.String())
	}
	tr.add(1<<20, false)
	waitFor(t, func() bool { return strings.Contains(out.String(), "last 100ms") })
	cancel()
	<-done

	lines := strings.Split(strings.TrimSpace(strings.ReplaceAll(out.String(), "\r", "")), "\n")
	if len(lines) != 3 {
		t.Fatalf("want first load, one interval and a total, got %q", lines)
	}
	if !strings.HasPrefix(lines[0], "traffic, first load: 1 request, 3.0 MB down, 2.0 KB up; active ") {
		t.Errorf("first load: %q", lines[0])
	}
	if !strings.HasPrefix(lines[1], "traffic, last 100ms: 0 requests, 1.0 MB down, 0 B up; active ") ||
		!strings.Contains(lines[1], "100ms average ") ||
		!strings.Contains(lines[1], "in all 1 request, 4.0 MB down, 2.0 KB up") {
		t.Errorf("interval: %q", lines[1])
	}
	if !strings.HasPrefix(lines[2], "traffic total: 1 request, 4.0 MB down, 2.0 KB up; active ") ||
		!strings.Contains(lines[2], ", average ") {
		t.Errorf("total: %q", lines[2])
	}
}

// The reporter keeps no ticker: once a line is out and nothing moves, it does
// not wake at all (the phone, 2026-12-25: a 250 ms tick for the whole session),
// and the next byte still gets its line.
func TestReportTrafficSleepsWhileNothingMoves(t *testing.T) {
	var out syncBuffer
	tr := &traffic{}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		reportTraffic(ctx, &out, tr, 60*time.Millisecond, 20*time.Millisecond, time.Hour, nil)
	}()
	defer func() { cancel(); <-done }()
	time.Sleep(100 * time.Millisecond)
	if n := tr.wakeups.Load(); n > 1 {
		t.Fatalf("woke %d times before the first byte", n)
	}
	tr.add(100, true)
	tr.add(1000, false)
	waitFor(t, func() bool { return strings.Contains(out.String(), "first load") })
	time.Sleep(50 * time.Millisecond)
	before := tr.wakeups.Load()
	time.Sleep(400 * time.Millisecond) // more than six intervals of quiet
	if n := tr.wakeups.Load() - before; n != 0 {
		t.Fatalf("woke %d times in 400ms with nothing moving", n)
	}
	tr.add(500, false)
	waitFor(t, func() bool { return strings.Contains(out.String(), "last 60ms: 0 requests, 500 B down") })
	if n := tr.wakeups.Load() - before; n > 3 {
		t.Errorf("%d wake-ups for one late byte, want a wake and its line", n)
	}
}

// A page that never goes quiet still gets its first line, loadMax in.
func TestReportTrafficFirstLoadCapped(t *testing.T) {
	var out syncBuffer
	tr := &traffic{}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go reportTraffic(ctx, &out, tr, time.Hour, time.Hour, 80*time.Millisecond, nil)
	stop := time.After(2 * time.Second)
	go func() {
		for {
			select {
			case <-stop:
				return
			case <-ctx.Done():
				return
			case <-time.After(10 * time.Millisecond):
				tr.add(100, true)
				tr.add(100, false)
			}
		}
	}()
	waitFor(t, func() bool { return strings.Contains(out.String(), "traffic, first 0.1s: ") })
}

func TestReportTrafficNothingMovedNoTotal(t *testing.T) {
	var out syncBuffer
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	reportTraffic(ctx, &out, &traffic{}, time.Hour, time.Second, time.Hour, nil)
	if s := out.String(); s != "" {
		t.Errorf("printed %q with no traffic", s)
	}
}

// The front counts each direction of a browser connection.
func TestPipeFrontCounts(t *testing.T) {
	// The "ssh forward": reads a request, answers with a bigger reply.
	fwd, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer fwd.Close()
	go func() {
		c, err := fwd.Accept()
		if err != nil {
			return
		}
		defer c.Close()
		_, _ = io.CopyN(io.Discard, c, 100)
		_, _ = c.Write(bytes.Repeat([]byte("x"), 5000))
	}()

	s := &supervisor{}
	s.cur.Store(&liveAttempt{dialTo(fwd.Addr().(*net.TCPAddr).Port)})
	front, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer front.Close()
	go func() {
		c, err := front.Accept()
		if err == nil {
			s.pipeFront(context.Background(), c)
		}
	}()

	browser, err := net.Dial("tcp", front.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer browser.Close()
	if _, err := browser.Write(bytes.Repeat([]byte("r"), 100)); err != nil {
		t.Fatal(err)
	}
	got, err := io.ReadAll(browser)
	if err != nil || len(got) != 5000 {
		t.Fatalf("read %d bytes, err %v", len(got), err)
	}
	waitFor(t, func() bool { n := s.traffic.snap(); return n.down == 5000 && n.up == 100 && n.requests == 1 })
}

func waitFor(t *testing.T, cond func() bool) {
	t.Helper()
	for deadline := time.Now().Add(2 * time.Second); time.Now().Before(deadline); time.Sleep(5 * time.Millisecond) {
		if cond() {
			return
		}
	}
	t.Fatal("condition not met within 2s")
}
