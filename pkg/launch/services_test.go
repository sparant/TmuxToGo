package launch

import (
	"bytes"
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestParseServices(t *testing.T) {
	l, err := ParseServices(`[{"name":"grafana","port":3000,"path":"d/x"},{"name":"nb","port":8888}]`)
	if err != nil || len(l) != 2 || l[0].Path != "/d/x" || l[1].Path != "" {
		t.Fatalf("got %+v %v", l, err)
	}
	if l, err := ParseServices("  "); err != nil || l != nil {
		t.Fatalf("empty: %+v %v", l, err)
	}
	for _, bad := range []string{`nope`, `[{"name":"a b","port":1}]`, `[{"name":"a","port":0}]`,
		`[{"name":"a","port":70000}]`, `[{"name":"a","port":1},{"name":"a","port":2}]`,
		`[{"name":"a","port":1,"path":"/x y"}]`} {
		if _, err := ParseServices(bad); err == nil {
			t.Errorf("%s: want an error", bad)
		}
	}
}

func TestFrameable(t *testing.T) {
	h := func(kv ...string) http.Header {
		x := http.Header{}
		for i := 0; i < len(kv); i += 2 {
			x.Add(kv[i], kv[i+1])
		}
		return x
	}
	cases := []struct {
		name string
		h    http.Header
		want bool
	}{
		{"neither", h(), true},
		{"xfo deny", h("X-Frame-Options", "DENY"), false},
		{"xfo sameorigin", h("X-Frame-Options", "sameorigin"), false},
		{"csp none", h("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'"), false},
		{"csp self", h("Content-Security-Policy", "frame-ancestors 'self'"), false},
		{"csp star", h("Content-Security-Policy", "frame-ancestors *"), true},
		{"csp other directives", h("Content-Security-Policy", "default-src 'self'"), true},
	}
	for _, c := range cases {
		if got := Frameable(c.h); got != c.want {
			t.Errorf("%s: got %v", c.name, got)
		}
	}
}

const ssSample = `State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process
LISTEN 0      128          0.0.0.0:22        0.0.0.0:*
LISTEN 0      4096       127.0.0.1:3000      0.0.0.0:*
LISTEN 0      4096       127.0.0.1:8099      0.0.0.0:*
LISTEN 0      511                *:8888            *:*
LISTEN 0      128             [::1]:5432         [::]:*
LISTEN 0      128      192.168.1.5:9000      0.0.0.0:*
LISTEN 0      128             [::]:3000         [::]:*
`

const netstatSample = `Active Internet connections (only servers)
Proto Recv-Q Send-Q Local Address           Foreign Address         State
tcp        0      0 0.0.0.0:22              0.0.0.0:*               LISTEN
tcp        0      0 127.0.0.1:3000          0.0.0.0:*               LISTEN
tcp6       0      0 :::8888                 :::*                    LISTEN
`

func ports(d []DetectedPort) []int {
	var o []int
	for _, p := range d {
		o = append(o, p.Port)
	}
	return o
}

func TestParseListening(t *testing.T) {
	got := ports(ParseListening(ssSample, 8099))
	want := []int{3000, 5432, 8888}
	if len(got) != len(want) {
		t.Fatalf("ss: got %v want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("ss: got %v want %v", got, want)
		}
	}
	if g := ports(ParseListening(netstatSample)); len(g) != 2 || g[0] != 3000 || g[1] != 8888 {
		t.Fatalf("netstat: got %v", g)
	}
	if len(ParseListening("")) != 0 {
		t.Fatal("empty input")
	}
}

// remoteSvc stands in for a service on the remote: the dialer reaches it
// directly and records what it was asked for.
type remoteSvc struct {
	srv   *httptest.Server
	asked chan string
	fail  atomic.Bool
}

func newRemoteSvc(t *testing.T, h http.HandlerFunc) *remoteSvc {
	r := &remoteSvc{srv: httptest.NewServer(h), asked: make(chan string, 16)}
	t.Cleanup(r.srv.Close)
	return r
}

func (r *remoteSvc) dial(ctx context.Context, hp string) (net.Conn, error) {
	r.asked <- hp
	if r.fail.Load() {
		return nil, io.ErrClosedPipe
	}
	var d net.Dialer
	return d.DialContext(ctx, "tcp", r.srv.Listener.Addr().String())
}

func newMgr(t *testing.T, r *remoteSvc, svcs *[]Service) *ServiceManager {
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	m := NewServiceManager(ctx, r.dial,
		func(context.Context) ([]Service, error) { return *svcs, nil },
		func(context.Context, string) (string, error) { return ssSample, nil }, 8099)
	t.Cleanup(m.Close)
	return m
}

func httpGet(t *testing.T, url string) (int, string) {
	c := &http.Client{Timeout: 3 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}}
	resp, err := c.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, string(b)
}

func TestServicesForwardOpenReopenClose(t *testing.T) {
	r := newRemoteSvc(t, func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, "hello") })
	svcs := []Service{{Name: "app", Port: 3000, Path: "/x"}}
	m := newMgr(t, r, &svcs)

	list, err := m.List(context.Background())
	if err != nil || len(list) != 1 || !list[0].Alive || !list[0].Frameable {
		t.Fatalf("list %+v %v", list, err)
	}
	addr := m.Addr("app")
	host, _, _ := net.SplitHostPort(addr)
	if host != "127.0.0.1" {
		t.Fatalf("bound to %q: must be 127.0.0.1 only", host)
	}
	if list[0].Port != 3000 || list[0].Path != "/x" {
		t.Fatalf("config not echoed: %+v", list[0])
	}
	if list[0].URL != "http://"+addr+"/x" {
		t.Fatalf("url %q", list[0].URL)
	}
	if code, body := httpGet(t, list[0].URL); code != 200 || body != "hello" {
		t.Fatalf("%d %q", code, body)
	}
	if hp := <-r.asked; hp != "127.0.0.1:3000" {
		t.Fatalf("dialled %q, want the remote's loopback port", hp)
	}

	// The listener dies under us: the next List listens again.
	m.mu.Lock()
	dying := m.fwd["app"]
	dying.l.Close()
	m.mu.Unlock()
	waitFor(t, dying.dead.Load) // its accept loop has ended
	list, _ = m.List(context.Background())
	if !list[0].Alive {
		t.Fatalf("not reopened: %+v", list)
	}

	// Channels failing: not alive, listener stays.
	r.fail.Store(true)
	list, _ = m.List(context.Background())
	if list[0].Alive || list[0].URL == "" {
		t.Fatalf("failing channel: %+v", list)
	}
	r.fail.Store(false)

	// Removed: the listener closes.
	old := m.Addr("app")
	svcs = nil
	m.List(context.Background())
	if m.Addr("app") != "" {
		t.Fatal("still listed")
	}
	if c, err := net.DialTimeout("tcp", old, 500*time.Millisecond); err == nil {
		c.Close()
		t.Fatal("listener not closed")
	}
}

func TestServicesFrameabilityHeaders(t *testing.T) {
	r := newRemoteSvc(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-Frame-Options", "DENY")
	})
	svcs := []Service{{Name: "a", Port: 1}}
	m := newMgr(t, r, &svcs)
	list, _ := m.List(context.Background())
	if !list[0].Alive || list[0].Frameable {
		t.Fatalf("%+v", list)
	}
}

func TestServicesEndpointsThroughFront(t *testing.T) {
	r := newRemoteSvc(t, func(w http.ResponseWriter, _ *http.Request) {})
	svcs := []Service{{Name: "a", Port: 1}}
	m := newMgr(t, r, &svcs)
	s := &supervisor{frontHandler: m.Handler()}
	addr, _ := startHTTPFront(t, s)
	for _, tc := range []struct{ path, want string }{
		{servicesPath, `"name":"a"`}, {detectPath, `"port":3000`}, {"/_launcher/", `"launcher":true`},
	} {
		if code, body := httpGet(t, "http://"+addr+tc.path); code != 200 || !strings.Contains(body, tc.want) {
			t.Fatalf("%s: %d %q", tc.path, code, body)
		}
	}
}

// After a reconnect (the SSH rung, task 5.1) the forwards are re-synced and a
// service that does not answer through the new connection gets one line.
func TestServicesRecheckAfterReconnect(t *testing.T) {
	r := newRemoteSvc(t, func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, "hi") })
	svcs := []Service{{Name: "app", Port: 3000}, {Name: "down", Port: 3001}}
	m := newMgr(t, r, &svcs)
	var out bytes.Buffer
	r.fail.Store(false)
	m.Recheck(&out)
	if m.Addr("app") == "" || m.Addr("down") == "" {
		t.Fatal("recheck did not open the listeners")
	}
	if out.Len() != 0 {
		t.Fatalf("lines while every service answers: %q", out.String())
	}
	r.fail.Store(true)
	m.Recheck(&out)
	if got := out.String(); !strings.Contains(got, "service: app (port 3000) not answering") ||
		!strings.Contains(got, "service: down (port 3001) not answering") {
		t.Fatalf("lines %q", got)
	}
}
