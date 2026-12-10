package launch_test

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"tmuxtogo/pkg/launch"
	"tmuxtogo/pkg/launch/ladder"
	"tmuxtogo/pkg/launch/sshx"
	"tmuxtogo/pkg/launch/sshx/sshtest"
)

type lines struct {
	mu sync.Mutex
	b  strings.Builder
}

func (l *lines) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *lines) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}

func eventually(t *testing.T, what string, out *lines, ok func() bool) {
	t.Helper()
	for deadline := time.Now().Add(15 * time.Second); !ok(); time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("no %s; the launcher said:\n%s", what, out.String())
		}
	}
}

// Item 286, over a real SSH connection: when it drops, a command fails without
// dialling and the ladder alone rebuilds it; a command finding no connection
// while the ladder believes it runs is a ladder event.
func TestADroppedConnectionIsRebuiltByTheLadderOnly(t *testing.T) {
	web := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer web.Close()
	_, port, _ := net.SplitHostPort(web.Listener.Addr().String())
	remote, _ := strconv.Atoi(port)

	key := sshtest.NewKey(t)
	srv := sshtest.Start(t, key.PublicKey())
	srv.Env = []string{"PATH=/usr/local/bin:/usr/bin:/bin", "HOME=" + srv.Dir}
	host, sshPort, _ := net.SplitHostPort(srv.Addr)
	n, _ := strconv.Atoi(sshPort)
	tr, err := sshx.New(sshx.Config{Host: host, Port: n, User: "dev", Signer: key, HostKey: srv.HostKey.PublicKey()})
	if err != nil {
		t.Fatal(err)
	}
	defer tr.Shutdown(context.Background())

	free, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	local := free.Addr().(*net.TCPAddr).Port
	free.Close()

	out := &lines{}
	var mu sync.Mutex
	var state ladder.State
	phase := func() ladder.Phase { mu.Lock(); defer mu.Unlock(); return state.Phase }
	h := &launch.LadderHost{State: func(s ladder.State) { mu.Lock(); state = s; mu.Unlock() }}
	ctx, cancel := context.WithCancel(context.Background())
	run, command := launch.SuperviseAdopted(ctx, tr, local, remote, "http://127.0.0.1:"+strconv.Itoa(local)+"/", out, h)
	done := make(chan error, 1)
	go func() { done <- run() }()
	defer func() { cancel(); <-done }()

	eventually(t, "running ladder", out, func() bool { return phase() == ladder.PhaseRunning })
	if got, err := command(ctx, "echo up"); err != nil || got != "up\n" {
		t.Fatalf("a command on the ladder's connection: %q, %v", got, err)
	}

	// The server refuses new connections, then drops this one.
	srv.SetRefuse(true)
	srv.Drop()
	eventually(t, "failed rung 2", out, func() bool { return strings.Contains(out.String(), "2 ssh FAIL") && phase() == ladder.PhaseBackoff })
	// A command meanwhile fails without dialling (a dial would fail with the
	// handshake's own error).
	if _, err := command(ctx, "true"); !errors.Is(err, launch.ErrNoConnection) {
		t.Fatalf("a command with the connection down: %v", err)
	}
	srv.SetRefuse(false)
	eventually(t, "rebuilt connection", out, func() bool {
		got, err := command(ctx, "echo again")
		return err == nil && got == "again\n" && phase() == ladder.PhaseRunning
	})

	// The connection closed with nothing else to notice it first: the next
	// command, or the attempt's own end, starts a run from rung 1 and the
	// ladder rebuilds it.
	tr.Abandon()
	_, _ = command(ctx, "true")
	eventually(t, "second rebuild", out, func() bool {
		got, err := command(ctx, "echo third")
		return err == nil && got == "third\n" && phase() == ladder.PhaseRunning
	})
}
