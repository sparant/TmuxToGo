package main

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

// A quiet interval prints nothing; a busy one prints what moved in it and in
// all; the end prints the total.
func TestReportTraffic(t *testing.T) {
	var out syncBuffer
	var tr traffic
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); reportTraffic(ctx, &out, &tr, 20*time.Millisecond) }()

	time.Sleep(70 * time.Millisecond)
	if s := out.String(); s != "" {
		t.Fatalf("quiet intervals printed %q", s)
	}
	tr.down.Add(3 << 20)
	tr.up.Add(2048)
	waitFor(t, func() bool { return strings.Contains(out.String(), "traffic:") })
	time.Sleep(70 * time.Millisecond) // more quiet ticks: still one line
	tr.down.Add(1 << 20)
	waitFor(t, func() bool { return strings.Count(out.String(), "traffic:") == 2 })
	cancel()
	<-done

	lines := strings.Split(strings.TrimSpace(strings.ReplaceAll(out.String(), "\r", "")), "\n")
	if len(lines) != 3 {
		t.Fatalf("want 2 reports and a total, got %q", lines)
	}
	if !strings.Contains(lines[0], "3.0 MB down, 2.0 KB up in the last 20ms") || !strings.Contains(lines[0], "3.0 MB down, 2.0 KB up in all") {
		t.Errorf("first report: %q", lines[0])
	}
	if !strings.Contains(lines[1], "1.0 MB down, 0 B up in the last") || !strings.Contains(lines[1], "4.0 MB down, 2.0 KB up in all") {
		t.Errorf("second report: %q", lines[1])
	}
	if !strings.HasPrefix(lines[2], "traffic total: 4.0 MB down, 2.0 KB up") {
		t.Errorf("total: %q", lines[2])
	}
}

func TestReportTrafficNothingMovedNoTotal(t *testing.T) {
	var out syncBuffer
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	reportTraffic(ctx, &out, &traffic{}, time.Hour)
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
	s.inner.Store(int32(fwd.Addr().(*net.TCPAddr).Port))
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
	waitFor(t, func() bool { return s.traffic.down.Load() == 5000 && s.traffic.up.Load() == 100 })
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
