package launch

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"strconv"
	"testing"
)

// freePort is a port nothing listens on now.
func freePort(t *testing.T) int {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

// held is a port something else listens on until the test ends.
func held(t *testing.T) int {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	return l.Addr().(*net.TCPAddr).Port
}

func portOf(t *testing.T, addr string) int {
	t.Helper()
	_, p, err := net.SplitHostPort(addr)
	n, err2 := strconv.Atoi(p)
	if err != nil || err2 != nil {
		t.Fatalf("address %q", addr)
	}
	return n
}

func okRemote(t *testing.T) *remoteSvc {
	return newRemoteSvc(t, func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("x")) })
}

// Item 298: a private service listens on its remote port number when free.
func TestPrivateServiceTakesItsRemotePortWhenFree(t *testing.T) {
	p := freePort(t)
	svcs := []Service{{Name: "nb", Port: p}}
	m := newMgr(t, okRemote(t), &svcs)
	list, err := m.List(context.Background())
	if err != nil || len(list) != 1 {
		t.Fatalf("%+v %v", list, err)
	}
	i := list[0]
	if i.LocalPort != p || i.RemotePort != p || i.Mismatch {
		t.Fatalf("want same port %d, got %+v", p, i)
	}
}

// When the port is taken here, any free port; mismatch says so.
func TestPrivateServiceFallsBackWhenItsPortIsTaken(t *testing.T) {
	p := held(t)
	svcs := []Service{{Name: "nb", Port: p}}
	m := newMgr(t, okRemote(t), &svcs)
	list, err := m.List(context.Background())
	if err != nil || len(list) != 1 {
		t.Fatalf("%+v %v", list, err)
	}
	i := list[0]
	if i.LocalPort == 0 || i.LocalPort == p || i.RemotePort != p || !i.Mismatch {
		t.Fatalf("want a mismatch for %d, got %+v", p, i)
	}
}

// A public service keeps its stable-port search: the next free port above a
// taken one (a mismatch too).
func TestPublicServicePortSearchUnchanged(t *testing.T) {
	p := held(t)
	svcs := []Service{{Name: "pub", Port: p, Public: true}}
	m := newMgr(t, okRemote(t), &svcs)
	list, _ := m.List(context.Background())
	if len(list) != 1 || list[0].PublicPort == p || list[0].PublicPort == 0 || !list[0].Mismatch ||
		list[0].LocalPort != list[0].PublicPort {
		t.Fatalf("%+v", list)
	}
	q := freePort(t)
	svcs = []Service{{Name: "pub2", Port: q, Public: true}}
	m2 := newMgr(t, okRemote(t), &svcs)
	list, _ = m2.List(context.Background())
	if len(list) != 1 || list[0].PublicPort != q || list[0].Mismatch {
		t.Fatalf("%+v", list)
	}
}

// Relisten keeps the address, mismatch or not.
func TestRelistenKeepsTheServiceAddress(t *testing.T) {
	p := held(t)
	svcs := []Service{{Name: "nb", Port: p}}
	m := newMgr(t, okRemote(t), &svcs)
	m.List(context.Background())
	before := m.Addr("nb")
	m.mu.Lock()
	m.fwd["nb"].l.Close() // the listener dies
	m.mu.Unlock()
	if _, err := m.Relisten(context.Background(), TestingGrant(t)); err != nil {
		t.Fatal(err)
	}
	if got := m.Addr("nb"); got != before {
		t.Fatalf("address moved: %s -> %s", before, got)
	}
}

func TestMapLocation(t *testing.T) {
	p := held(t) // taken here, so the service sits on another port
	svcs := []Service{{Name: "nb", Port: p}}
	m := newMgr(t, okRemote(t), &svcs)
	m.List(context.Background())
	local := portOf(t, m.Addr("nb"))
	for _, c := range []struct{ in, want string }{
		{fmt.Sprintf("http://localhost:%d/a/b?x=1#f", p), fmt.Sprintf("http://127.0.0.1:%d/a/b?x=1#f", local)},
		{fmt.Sprintf("http://LocalHost:%d/", local), ""}, // not a remote port
		{fmt.Sprintf("http://127.0.0.1:%d/", p), fmt.Sprintf("http://127.0.0.1:%d/", local)},
		{fmt.Sprintf("http://localhost:%d/", p+1), ""}, // not a configured service
		{fmt.Sprintf("http://example.com:%d/", p), ""}, // another host
		{fmt.Sprintf("http://localhost/"), ""},         // no port
		{"/relative/path", ""},                         // relative
		{fmt.Sprintf("https://localhost:%d/x", p), fmt.Sprintf("https://127.0.0.1:%d/x", local)},
	} {
		got, ok := m.mapLocation(c.in)
		if c.want == "" && ok || c.want != "" && (!ok || got != c.want) {
			t.Errorf("%q: got %q %v, want %q", c.in, got, ok, c.want)
		}
	}
}

// Through the private front end: a redirect's Location is rewritten, the body
// is not touched, an unmapped one is left.
func TestPrivateFrontRewritesRedirectLocation(t *testing.T) {
	p := held(t)
	r := newRemoteSvc(t, func(w http.ResponseWriter, q *http.Request) {
		switch q.URL.Path {
		case "/to-self":
			w.Header().Set("Location", fmt.Sprintf("http://localhost:%d/next?a=1", p))
			w.WriteHeader(302)
			w.Write([]byte(fmt.Sprintf("see localhost:%d", p)))
		case "/elsewhere":
			w.Header().Set("Location", "http://localhost:1/zz")
			w.WriteHeader(302)
		}
	})
	svcs := []Service{{Name: "nb", Port: p}}
	m := newMgr(t, r, &svcs)
	list, _ := m.List(context.Background())
	local := portOf(t, m.Addr("nb"))
	jar := newJar(t)
	if code, _ := jarGet(t, jar, list[0].Open); code != 302 && code != 200 {
		t.Fatalf("sign in %d", code)
	}
	noFollow := &http.Client{Jar: jar, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	base := "http://" + m.Addr("nb")
	get := func(path string) (string, string) {
		resp, err := noFollow.Get(base + path)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		b := make([]byte, 256)
		n, _ := resp.Body.Read(b)
		return resp.Header.Get("Location"), string(b[:n])
	}
	loc, body := get("/to-self")
	if want := fmt.Sprintf("http://127.0.0.1:%d/next?a=1", local); loc != want {
		t.Errorf("Location %q, want %q", loc, want)
	}
	if want := fmt.Sprintf("see localhost:%d", p); body != want {
		t.Errorf("body changed: %q", body)
	}
	if loc, _ := get("/elsewhere"); loc != "http://localhost:1/zz" {
		t.Errorf("unmapped Location changed: %q", loc)
	}
}

// A redirect naming localhost is followed through the front end with the
// sign-in cookie, which belongs to 127.0.0.1: on another local port, and on the
// same one (the host alone is rewritten).
func TestPrivateFrontRedirectToLocalhostKeepsTheSignIn(t *testing.T) {
	for _, c := range []struct {
		name string
		port func(*testing.T) int
		same bool
	}{{"another port here", held, false}, {"same port here", freePort, true}} {
		t.Run(c.name, func(t *testing.T) {
			p := c.port(t)
			r := newRemoteSvc(t, func(w http.ResponseWriter, q *http.Request) {
				if q.URL.Path == "/go" {
					http.Redirect(w, q, fmt.Sprintf("http://localhost:%d/next", p), http.StatusFound)
					return
				}
				w.Write([]byte("at " + q.URL.Path))
			})
			svcs := []Service{{Name: "nb", Port: p}}
			m := newMgr(t, r, &svcs)
			list, err := m.List(context.Background())
			if err != nil || len(list) != 1 || list[0].Mismatch == c.same {
				t.Fatalf("%+v %v", list, err)
			}
			jar := newJar(t)
			if code, body := jarGet(t, jar, list[0].Open); code != 200 {
				t.Fatalf("sign in: %d %q", code, body)
			}
			if code, body := jarGet(t, jar, "http://"+m.Addr("nb")+"/go"); code != 200 || body != "at /next" {
				t.Fatalf("followed redirect: %d %q", code, body)
			}
		})
	}
}
