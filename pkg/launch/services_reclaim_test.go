package launch

import (
	"context"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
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

// reclaimListen is a ServiceManager.listen that wraps each listener so the
// test can take them away.
type reclaimListen struct {
	mu  sync.Mutex
	all []*reclaimable
}

func (r *reclaimListen) listen(network, addr string) (net.Listener, error) {
	l, err := net.Listen(network, addr)
	if err != nil {
		return nil, err
	}
	w := newReclaimable(l)
	r.mu.Lock()
	r.all = append(r.all, w)
	r.mu.Unlock()
	return w, nil
}

func (r *reclaimListen) reclaimAll() {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, l := range r.all {
		l.reclaim()
	}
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

// Item 284: after the phone app was suspended, its service listeners were
// taken away; the page still listed the service (alive: the probe goes
// straight through the connection) at its old address, and opening it failed.
// A sync (the page's List after the reconnect) must listen again, at the same
// address, so the open address, the ticket and the service view's cookie stay
// good; Heal does the same without reading the option.
func TestServiceListenersTakenAwayComeBackAtTheirAddresses(t *testing.T) {
	r := newRemoteSvc(t, func(w http.ResponseWriter, q *http.Request) { io.WriteString(w, "content "+q.URL.Path) })
	l, _ := net.Listen("tcp", "127.0.0.1:0")
	pubPort := l.Addr().(*net.TCPAddr).Port
	l.Close()
	svcs := []Service{{Name: "Mdbook", Port: 3000, Path: "/book/"}, {Name: "dash", Port: pubPort, Public: true}}
	m := newMgr(t, r, &svcs)
	rl := &reclaimListen{}
	m.listen = rl.listen

	list, err := m.List(context.Background())
	if err != nil || len(list) != 2 {
		t.Fatalf("%+v %v", list, err)
	}
	book, dash := list[0], list[1]
	bookAddr, dashAddr := m.Addr("Mdbook"), m.Addr("dash")
	jar := newJar(t) // the service view's own cookie store
	if code, body := jarGet(t, jar, book.Open); code != 200 || body != "content /book/" {
		t.Fatalf("before: %d %q", code, body)
	}
	if code, body := httpGet(t, dash.URL); code != 200 || !strings.HasPrefix(body, "content") {
		t.Fatalf("public before: %d %q", code, body)
	}

	for round, heal := range []func(){
		func() {
			var err error
			if list, err = m.List(context.Background()); err != nil {
				t.Fatal(err)
			}
		},
		m.Heal,
	} {
		rl.reclaimAll()
		if !refuses(bookAddr) || !refuses(dashAddr) {
			t.Fatalf("round %d: the test's take-away did not take the addresses away", round)
		}
		m.mu.Lock()
		stillAlive := m.fwd["Mdbook"].alive() && m.fwd["dash"].alive()
		m.mu.Unlock()
		if !stillAlive {
			t.Fatalf("round %d: the accept loops noticed; the phone's do not", round)
		}
		drainAsked(r)
		heal()
		if got := m.Addr("Mdbook"); got != bookAddr {
			t.Fatalf("round %d: the private service moved %s -> %s (the view's address and cookie die)", round, bookAddr, got)
		}
		if got := m.Addr("dash"); got != dashAddr {
			t.Fatalf("round %d: the public service moved %s -> %s", round, dashAddr, got)
		}
		// The check opened no channel: a List asks one probe per service, Heal none.
		want := map[int]int{0: 2, 1: 0}[round]
		if n := len(r.asked); n != want {
			t.Fatalf("round %d: %d channels opened, want %d (the listener check must open none)", round, n, want)
		}
		if round == 0 && (list[0].Open != book.Open || list[0].URL != book.URL || list[1].URL != dash.URL) {
			t.Fatalf("round %d: addresses changed: %+v, before %+v %+v", round, list, book, dash)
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
	}
}

// When a dead listener's address is taken meanwhile, the service moves (a new
// address, new ticket) rather than stay dead.
func TestServiceListenerDeadAndItsAddressTakenMoves(t *testing.T) {
	r := newRemoteSvc(t, func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, "ok") })
	svcs := []Service{{Name: "nb", Port: 8888}}
	m := newMgr(t, r, &svcs)
	list, _ := m.List(context.Background())
	old := list[0]
	addr := m.Addr("nb")
	m.mu.Lock()
	dying := m.fwd["nb"]
	dying.l.Close()
	m.mu.Unlock()
	waitFor(t, dying.dead.Load)
	hold, err := net.Listen("tcp", addr)
	if err != nil {
		t.Skipf("could not hold %s: %v", addr, err)
	}
	defer hold.Close()
	list, _ = m.List(context.Background())
	if m.Addr("nb") == addr || list[0].Open == old.Open {
		t.Fatalf("stayed on the taken address %s: %+v", addr, list[0])
	}
	if code, body := jarGet(t, newJar(t), list[0].Open); code != 200 || body != "ok" {
		t.Fatalf("after the move: %d %q", code, body)
	}
}

// The listener rung: when the front's port was taken away and listened on
// again, the services' listeners (taken with it) come back too, before any
// List.
func TestFrontTakenAwayHealsTheServices(t *testing.T) {
	r := newRemoteSvc(t, func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, "svc") })
	svcs := []Service{{Name: "nb", Port: 8888}}
	m := newMgr(t, r, &svcs)
	rl := &reclaimListen{}
	m.listen = rl.listen
	list, _ := m.List(context.Background())
	jar := newJar(t)
	if code, _ := jarGet(t, jar, list[0].Open); code != 200 {
		t.Fatalf("sign-in: %d", code)
	}
	svcAddr := m.Addr("nb")

	inner, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	front := &takenListener{Listener: inner, err: badFD, closeInner: true}
	rl.reclaimAll()
	front.fails.Store(1) // the front's accept fails once: taken away
	s := &supervisor{out: io.Discard, kick: make(chan struct{}, 1), frontListen: (&recordingListen{}).listen, services: m}
	s.cur.Store(&liveAttempt{dialTo(echoServer(t))})
	ctx, cancel := context.WithCancel(context.Background())
	done := serveFrontAsync(s, ctx, front)
	defer func() { cancel(); <-done }()

	waitFor(t, func() bool { return !refuses(svcAddr) })
	if code, body := jarGet(t, jar, list[0].URL); code != 200 || body != "svc" {
		t.Fatalf("the service after the front came back: %d %q", code, body)
	}
}
