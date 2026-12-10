package launch

// Rung 1 covers every local listener the session needs (item 284; user
// 2026-12-04: "include needed port connectivity in our connection ladder"):
// the browser's port and each configured service's listener. These tests take
// listeners away as iOS does to a suspended app (connections refused, Accept
// silent) and check that only the ladder finds and repairs them: the rung's
// check fails on any refused listener, its rebuild listens again on each
// refused one at the same address, and a services sync never does.

import (
	"context"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"tmuxtogo/pkg/launch/ladder"
)

// reclaimable is a real listener that can be taken away as iOS takes a
// suspended app's listening sockets (item 284): after reclaim, a connection to
// its address is refused while Accept never returns (until Close). The front's
// own port showed exactly this on the phone: the listener rung's check was
// refused, and the accept loop had seen nothing.
type reclaimable struct {
	net.Listener
	gone      chan struct{}
	closed    chan struct{}
	goneOnce  sync.Once
	closeOnce sync.Once
}

func newReclaimable(l net.Listener) *reclaimable {
	return &reclaimable{Listener: l, gone: make(chan struct{}), closed: make(chan struct{})}
}

func (r *reclaimable) Accept() (net.Conn, error) {
	c, err := r.Listener.Accept()
	if err != nil {
		select {
		case <-r.gone:
			<-r.closed // taken away: Accept blocks, as on the phone
			return nil, net.ErrClosed
		default:
		}
	}
	return c, err
}

func (r *reclaimable) reclaim() {
	r.goneOnce.Do(func() { close(r.gone) })
	r.Listener.Close()
}

func (r *reclaimable) Close() error {
	r.closeOnce.Do(func() { close(r.closed) })
	return r.Listener.Close()
}

// reclaimListen makes listeners the test can take away, and records the
// addresses asked for.
type reclaimListen struct {
	mu    sync.Mutex
	all   []*reclaimable
	addrs []string
}

func (r *reclaimListen) listen(_ Grant, network, addr string) (net.Listener, error) {
	l, err := net.Listen(network, addr)
	r.mu.Lock()
	defer r.mu.Unlock()
	r.addrs = append(r.addrs, addr)
	if err != nil {
		return nil, err
	}
	w := newReclaimable(l)
	r.all = append(r.all, w)
	return w, nil
}

// frontListen is the supervisor's frontListen over the same.
func (r *reclaimListen) frontListen(g Grant, addr string) (net.Listener, error) {
	return r.listen(g, "tcp", addr)
}

func (r *reclaimListen) calls() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]string(nil), r.addrs...)
}

func (r *reclaimListen) reclaimAll() {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, l := range r.all {
		l.reclaim()
	}
}

// reclaimAt takes away the current listener at addr.
func (r *reclaimListen) reclaimAt(t *testing.T, addr string) {
	t.Helper()
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := len(r.all) - 1; i >= 0; i-- {
		if r.all[i].Addr().String() == addr {
			r.all[i].reclaim()
			return
		}
	}
	t.Fatalf("no listener at %s", addr)
}

func refuses(addr string) bool {
	c, err := net.DialTimeout("tcp", addr, 500*time.Millisecond)
	if err != nil {
		return true
	}
	c.Close()
	return false
}

func drainAsked(r *remoteSvc) {
	for len(r.asked) > 0 {
		<-r.asked
	}
}

// rung1Rig is a supervisor with a front, a ServiceManager and a ladder of
// rung 1 alone: what the launcher runs, without SSH.
type rung1Rig struct {
	t      *testing.T
	s      *supervisor
	m      *ServiceManager
	r      *remoteSvc
	svcs   *[]Service
	fl, sl *reclaimListen // the front's listens, the services'
	front  string         // the browser's address
	out    *syncBuf       // the launcher's output, the ladder's lines too
}

func newRung1Rig(t *testing.T, svcs []Service, h http.HandlerFunc) *rung1Rig {
	t.Helper()
	g := &rung1Rig{t: t, r: newRemoteSvc(t, h), svcs: &svcs, fl: &reclaimListen{}, sl: &reclaimListen{}, out: &syncBuf{}}
	g.m = newMgr(t, g.r, g.svcs)
	g.m.listen = g.sl.listen
	l, err := g.fl.listen(TestingGrant(t), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	g.front = l.Addr().String()
	g.s = &supervisor{ssh: newFakeTarget(t, probeNothingRunning), out: g.out, kick: make(chan struct{}, 1),
		frontListen: g.fl.frontListen, services: g.m}
	g.s.cur.Store(&liveAttempt{dialTo(echoServer(t))})
	g.s.runner = ladder.NewRunner(ladder.RunnerConfig{Rungs: []ladder.Rung{listenerRung{g.s}},
		OnLog: func(line string) { io.WriteString(g.out, line+"\n") }})
	g.m.onEnded = func(name string) {
		g.s.runner.Event(ladder.Event{Kind: ladder.EventDropped, Rung: 1, Detail: "service " + name + ": accept loop ended"})
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { g.s.serveFront(ctx, l); close(done) }()
	t.Cleanup(func() { g.s.runner.Stop(); cancel(); <-done })
	waitFor(t, func() bool { return g.s.declaredListeners()[0].addr != "" })
	return g
}

// run raises an event and waits for the ladder's line that ends its run.
func (g *rung1Rig) run(kind ladder.EventKind, want ...string) string {
	g.t.Helper()
	before := len(g.out.String())
	g.s.runner.Event(ladder.Event{Kind: kind})
	var got string
	waitUntil(g.t, g.out, strings.Join(want, " … "), 10*time.Second, func() bool {
		got = g.out.String()[before:]
		for _, w := range want {
			if !strings.Contains(got, w) {
				return false
			}
		}
		return true
	})
	return got
}

func (g *rung1Rig) list() []ServiceInfo {
	g.t.Helper()
	list, err := g.m.List(context.Background())
	if err != nil {
		g.t.Fatal(err)
	}
	return list
}

// Item 284, the phone's case: after the app was suspended, every listener it
// had was taken away, the services' with the browser's. One ladder run finds
// it (rung 1's check is refused) and its rebuild listens again on each, at the
// same address: the page's port, the private service's (whose open address,
// ticket and the view's cookie therefore stay good) and the public one's. The
// check and the rebuild open no channel to any service.
func TestTheListenerRungRebuildsEveryListenerTakenAwayAtItsAddress(t *testing.T) {
	l, _ := net.Listen("tcp", "127.0.0.1:0")
	pubPort := l.Addr().(*net.TCPAddr).Port
	l.Close()
	g := newRung1Rig(t, []Service{{Name: "Mdbook", Port: 3000, Path: "/book/"}, {Name: "dash", Port: pubPort, Public: true}},
		func(w http.ResponseWriter, q *http.Request) { io.WriteString(w, "content "+q.URL.Path) })
	list := g.list()
	book, dash := list[0], list[1]
	bookAddr, dashAddr := g.m.Addr("Mdbook"), g.m.Addr("dash")
	jar := newJar(t) // the service view's own cookie store
	if code, body := jarGet(t, jar, book.Open); code != 200 || body != "content /book/" {
		t.Fatalf("before: %d %q", code, body)
	}
	if code, body := httpGet(t, dash.URL); code != 200 || !strings.HasPrefix(body, "content") {
		t.Fatalf("public before: %d %q", code, body)
	}
	g.run(ladder.EventForeground, "(foreground) 1 listener ok")

	for round := 0; round < 2; round++ {
		g.fl.reclaimAll()
		g.sl.reclaimAll()
		for _, a := range []string{g.front, bookAddr, dashAddr} {
			if !refuses(a) {
				t.Fatalf("round %d: the test's take-away did not take %s away", round, a)
			}
		}
		drainAsked(g.r)
		got := g.run(ladder.EventForeground, "(foreground) 1 listener FAIL refused", "rebuilt 1 listener ok")
		for _, a := range []string{g.front, bookAddr, dashAddr} {
			if refuses(a) {
				t.Fatalf("round %d: %s still refuses after the rebuild:\n%s", round, a, got)
			}
		}
		if n := len(g.r.asked); n != 0 {
			t.Fatalf("round %d: the rung opened %d channels (its check and rebuild must open none)", round, n)
		}
		if got := g.m.Addr("Mdbook"); got != bookAddr {
			t.Fatalf("round %d: the private service moved %s -> %s (the view's address and cookie die)", round, bookAddr, got)
		}
		if got := g.m.Addr("dash"); got != dashAddr {
			t.Fatalf("round %d: the public service moved %s -> %s", round, dashAddr, got)
		}
		if got := g.s.declaredListeners()[0].addr; got != g.front {
			t.Fatalf("round %d: the browser's port moved %s -> %s", round, g.front, got)
		}
		now := g.list()
		if now[0].Open != book.Open || now[0].URL != book.URL || now[1].URL != dash.URL {
			t.Fatalf("round %d: the listed addresses changed: %+v, before %+v %+v", round, now, book, dash)
		}
		// The service view, still holding its cookie, reloads its address; and
		// the open address signs in again.
		if code, body := jarGet(t, jar, book.URL); code != 200 || body != "content /book/" {
			t.Fatalf("round %d: the view's cookie after the take-away: %d %q", round, code, body)
		}
		if code, body := jarGet(t, newJar(t), book.Open); code != 200 || body != "content /book/" {
			t.Fatalf("round %d: the open address after the take-away: %d %q", round, code, body)
		}
		if code, body := httpGet(t, dash.URL); code != 200 || !strings.HasPrefix(body, "content") {
			t.Fatalf("round %d: public after the take-away: %d %q", round, code, body)
		}
		if err := echoThrough(g.front); err != nil {
			t.Fatalf("round %d: the browser's port after the take-away: %v", round, err)
		}
	}
	if got, want := g.fl.calls(), []string{"127.0.0.1:0", g.front, g.front}; strings.Join(got, " ") != strings.Join(want, " ") {
		t.Errorf("the browser's port was listened on at %v, want %v", got, want)
	}
}

// Rung 1 fails when any declared listener refuses, and names it; the rebuild
// listens again only on that one and leaves the others (the browser's port
// included) as they are.
func TestTheListenerRungFailsOnAnyRefusedListenerAndRebuildsOnlyThat(t *testing.T) {
	g := newRung1Rig(t, []Service{{Name: "Mdbook", Port: 3000}, {Name: "nb", Port: 8888}},
		func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, "ok") })
	g.list()
	if err := g.s.checkListener(context.Background()); err != nil {
		t.Fatalf("every listener up, yet the check failed: %v", err)
	}
	nbAddr := g.m.Addr("nb")
	g.m.mu.Lock()
	book := g.m.fwd["Mdbook"]
	g.m.mu.Unlock()
	g.sl.reclaimAt(t, nbAddr)
	err := g.s.checkListener(context.Background())
	if err == nil || !strings.Contains(err.Error(), "service nb refused") {
		t.Fatalf("the check with nb taken away: %v, want \"service nb refused…\"", err)
	}
	got := g.run(ladder.EventNetwork, "(network) 1 listener FAIL service nb refused", "rebuilt 1 listener ok")
	if !strings.Contains(got, "service nb: listening on "+nbAddr+" again") {
		t.Errorf("no line for nb's listener:\n%s", got)
	}
	if g.m.Addr("nb") != nbAddr || refuses(nbAddr) {
		t.Fatalf("nb not back at %s", nbAddr)
	}
	g.m.mu.Lock()
	kept := g.m.fwd["Mdbook"] == book
	g.m.mu.Unlock()
	if !kept {
		t.Error("the rebuild replaced Mdbook's listener, which accepted")
	}
	if n := len(g.fl.calls()); n != 1 {
		t.Errorf("the rebuild listened on the browser's port, which accepted: %v", g.fl.calls())
	}
}

// A services sync (the page's List, the SSH rung's Recheck) applies the
// configuration only: it never checks or repairs a listener, taken away or
// ended. Only rung 1 does.
func TestServicesSyncNeverRelistens(t *testing.T) {
	g := newRung1Rig(t, []Service{{Name: "Mdbook", Port: 3000}, {Name: "nb", Port: 8888}},
		func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, "ok") })
	g.list()
	bookAddr := g.m.Addr("Mdbook")
	g.m.mu.Lock()
	book, nb := g.m.fwd["Mdbook"], g.m.fwd["nb"]
	g.m.mu.Unlock()
	g.sl.reclaimAt(t, bookAddr)
	nb.cancel() // nb's accept loop ends (ctx: no event)
	nb.l.Close()
	waitFor(t, nb.dead.Load)
	listens := len(g.sl.calls())

	g.list()
	g.m.Recheck(io.Discard)
	g.m.Sync(*g.svcs)
	if n := len(g.sl.calls()); n != listens {
		t.Fatalf("a sync listened %d times: %v", n-listens, g.sl.calls()[listens:])
	}
	g.m.mu.Lock()
	same := g.m.fwd["Mdbook"] == book && g.m.fwd["nb"] == nb
	g.m.mu.Unlock()
	if !same || !refuses(bookAddr) {
		t.Fatal("a sync replaced a listener")
	}
	ls := g.m.Listeners()
	if len(ls) != 2 || ls[0].Name != "Mdbook" || ls[0].Ended || ls[1].Name != "nb" || !ls[1].Ended {
		t.Fatalf("Listeners: %+v", ls)
	}

	// Configuration is still the sync's: a service added gets its listener.
	*g.svcs = append(*g.svcs, Service{Name: "new", Port: 9000})
	g.list()
	if g.m.Addr("new") == "" || refuses(g.m.Addr("new")) {
		t.Fatal("an added service got no listener")
	}
	g.run(ladder.EventForeground, "rebuilt 1 listener ok")
	if refuses(bookAddr) || refuses(g.m.Addr("nb")) {
		t.Fatal("the rung did not bring them back")
	}
}

// When a listener's address is taken meanwhile, the rebuild moves the service
// (a new address, a new ticket) rather than leave it dead; List gives the new
// address.
func TestTheListenerRungMovesAServiceWhoseAddressIsTaken(t *testing.T) {
	g := newRung1Rig(t, []Service{{Name: "nb", Port: 8888}}, func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, "ok") })
	old := g.list()[0]
	addr := g.m.Addr("nb")
	g.m.mu.Lock()
	dying := g.m.fwd["nb"]
	g.m.mu.Unlock()
	dying.cancel()
	dying.l.Close()
	waitFor(t, dying.dead.Load)
	hold, err := net.Listen("tcp", addr)
	if err != nil {
		t.Skipf("could not hold %s: %v", addr, err)
	}
	defer hold.Close()
	got := g.run(ladder.EventForeground, "1 listener FAIL service nb", "rebuilt 1 listener ok")
	if !strings.Contains(got, "service nb: "+addr+" was taken; it moved to") {
		t.Errorf("no line for the move:\n%s", got)
	}
	list := g.list()
	if g.m.Addr("nb") == addr || list[0].Open == old.Open {
		t.Fatalf("stayed on the taken address %s: %+v", addr, list[0])
	}
	if code, body := jarGet(t, newJar(t), list[0].Open); code != 200 || body != "ok" {
		t.Fatalf("after the move: %d %q", code, body)
	}
}

// A service listener whose accept loop ends by itself is an event for the
// ladder (Dropped(listener)), never a repair of its own: the run that follows
// finds it and listens again at its address.
func TestAServiceListenerEndingIsAnEventTheRungRepairs(t *testing.T) {
	g := newRung1Rig(t, []Service{{Name: "Mdbook", Port: 3000}, {Name: "pub", Port: 3001, Public: true}},
		func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, "ok") })
	g.list()
	for _, name := range []string{"Mdbook", "pub"} {
		addr := g.m.Addr(name)
		g.m.mu.Lock()
		f := g.m.fwd[name]
		g.m.mu.Unlock()
		before := len(g.out.String())
		f.l.Close() // ended under the loop, its context still live
		waitUntil(t, g.out, name+" event", 10*time.Second, func() bool {
			s := g.out.String()[before:]
			return strings.Contains(s, "(dropped) 1 listener FAIL service "+name) && strings.Contains(s, "rebuilt 1 listener ok")
		})
		if g.m.Addr(name) != addr || refuses(addr) {
			t.Fatalf("%s not back at %s", name, addr)
		}
	}
}

// A public forward opens its channel on the first byte, so rung 1's bare
// connect opens none; a client whose protocol has the server speak first
// (SSH, SMTP) still gets the greeting, after publicFirstByteWait.
func TestAPublicForwardServesAProtocolWhereTheServerSpeaksFirst(t *testing.T) {
	greet, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer greet.Close()
	go func() {
		for {
			c, err := greet.Accept()
			if err != nil {
				return
			}
			io.WriteString(c, "SSH-2.0-test\r\n")
			c.Close()
		}
	}()
	asked := make(chan string, 8)
	svcs := []Service{{Name: "sshd", Port: 2222, Public: true}}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	m := NewServiceManager(ctx, func(ctx context.Context, hp string) (net.Conn, error) {
		asked <- hp
		var d net.Dialer
		return d.DialContext(ctx, "tcp", greet.Addr().String())
	}, func(context.Context) ([]Service, error) { return svcs, nil }, nil)
	defer m.Close()
	m.Sync(svcs)
	addr := m.Addr("sshd")
	if err := dialErr(context.Background(), addr); err != nil {
		t.Fatal(err)
	}
	time.Sleep(2 * publicFirstByteWait)
	if len(asked) != 0 {
		t.Fatal("a bare connect (rung 1's check) opened a channel")
	}
	c, err := net.DialTimeout("tcp", addr, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	_ = c.SetReadDeadline(time.Now().Add(3 * time.Second))
	b := make([]byte, 64)
	n, _ := io.ReadAtLeast(c, b, 7)
	if !strings.HasPrefix(string(b[:n]), "SSH-2.0") {
		t.Fatalf("the client waiting for the server's greeting got %q", b[:n])
	}
}
