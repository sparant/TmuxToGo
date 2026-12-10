package launch

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"

	"tmuxtogo/pkg/launchauth"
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

// One badly configured entry is left out; the others still come back, and the error names
// what was left out (user, 2026-12-10: "README (grip)" hid every service and the Add button).
func TestParseServicesLeavesOutOnlyTheBadEntry(t *testing.T) {
	l, err := ParseServices(`[{"name":"README (grip)","port":6419},{"name":"grafana","port":3000},` +
		`{"name":"grafana","port":3001},{"name":"nb","port":0},{"name":"ok","port":8888,"path":"x"}]`)
	var refused *RefusedServices
	if !errors.As(err, &refused) || len(refused.Reasons) != 3 {
		t.Fatalf("want 3 refusals, got %v", err)
	}
	for _, want := range []string{`"README (grip)": bad name`, `"grafana": duplicate name`, "nb: bad port 0"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q lacks %q", err, want)
		}
	}
	if len(l) != 2 || l[0].Name != "grafana" || l[0].Port != 3000 || l[1].Name != "ok" || l[1].Path != "/x" {
		t.Fatalf("valid entries: %+v", l)
	}
	// A value that is not a list at all gives no services, still as a refusal (not a failure).
	if l, err := ParseServices("nope"); l != nil || !errors.As(err, &refused) {
		t.Fatalf("not JSON: %+v %v", l, err)
	}
}

// The launcher's /_launcher/services answers 200 with the valid services when one is refused:
// the page shows its Services section (and Add) instead of hiding it as "no launcher".
func TestServicesListSurvivesARefusedEntry(t *testing.T) {
	r := newRemoteSvc(t, func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, "hello") })
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	raw := `[{"name":"bad name","port":1},{"name":"app","port":3000}]`
	m := NewServiceManager(ctx, r.dial,
		func(context.Context) ([]Service, error) { return ParseServices(raw) },
		func(context.Context, string) (string, error) { return ssSample, nil }, 8099)
	t.Cleanup(m.Close)
	var told []string
	m.onRefused = func(msg string) { told = append(told, msg) }
	srv := httptest.NewServer(m.Handler())
	t.Cleanup(srv.Close)
	for i := 0; i < 2; i++ {
		code, body := httpGet(t, srv.URL+servicesPath)
		if code != 200 || !strings.Contains(body, `"name":"app"`) || strings.Contains(body, "bad name") {
			t.Fatalf("ask %d: %d %s", i, code, body)
		}
	}
	if len(told) != 1 || !strings.Contains(told[0], `"bad name": bad name`) {
		t.Fatalf("refusal told %q (want once, naming the entry)", told)
	}
}

// A value that does not parse says where it stopped and what was there (a launcher log and the page's
// state.servicesPoll carry the message), a window of bytes cut at character boundaries.
func TestParseServicesErrorNamesTheValue(t *testing.T) {
	_, err := ParseServices("[\n  {\"name\": \"web\", \"port\": 1,\n  _\n}]")
	if err == nil || !strings.Contains(err.Error(), `_`) || !strings.Contains(err.Error(), "bytes, at ") {
		t.Fatalf("got %v", err)
	}
	long := "[" + strings.Repeat("é", 100) + "]"
	_, err = ParseServices(long)
	if err == nil || !utf8.ValidString(err.Error()) || len(err.Error()) > 250 {
		t.Fatalf("got %q", err)
	}
	if _, err = ParseServices("nope"); err == nil || !strings.Contains(err.Error(), `4 bytes, at 1: "nope"`) {
		t.Fatalf("got %v", err)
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
	if hp := <-r.asked; hp != "127.0.0.1:3000" { // the probe
		t.Fatalf("dialled %q, want the remote's loopback port", hp)
	}
	// Private (the default): the bare address is refused before any channel.
	if code, body := httpGet(t, list[0].URL); code != 403 || body == "hello" {
		t.Fatalf("private without its cookie: %d %q", code, body)
	}
	if len(r.asked) != 0 {
		t.Fatalf("a refused request opened a channel to %q", <-r.asked)
	}
	if code, body := jarGet(t, newJar(t), list[0].Open); code != 200 || body != "hello" {
		t.Fatalf("open address: %d %q", code, body)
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
	s := &supervisor{frontHandler: m.Handler(), launchToken: testPageToken}
	addr, _ := startHTTPFront(t, s)
	for _, tc := range []struct{ path, want string }{
		{servicesPath, `"name":"a"`}, {detectPath, `"port":3000`}, {"/_launcher/", `"launcher":true`},
	} {
		if code, body := httpGet(t, "http://"+addr+tc.path+"?t="+testPageToken); code != 200 || !strings.Contains(body, tc.want) {
			t.Fatalf("%s: %d %q", tc.path, code, body)
		}
		if code, _ := httpGet(t, "http://"+addr+tc.path); code != 403 {
			t.Fatalf("%s without the token: %d, want 403", tc.path, code)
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

func newJar(t *testing.T) http.CookieJar {
	j, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	return j
}

// jarGet follows redirects with a cookie jar, as the service's view does.
func jarGet(t *testing.T, jar http.CookieJar, url string, hdr ...string) (int, string) {
	t.Helper()
	c := &http.Client{Timeout: 3 * time.Second, Jar: jar, Transport: &http.Transport{DisableKeepAlives: true}}
	req, _ := http.NewRequest(http.MethodGet, url, nil)
	for i := 0; i+1 < len(hdr); i += 2 {
		req.Header.Set(hdr[i], hdr[i+1])
	}
	resp, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, string(b)
}

func TestParseServicesPublicFlag(t *testing.T) {
	l, err := ParseServices(`[{"name":"old","port":1},{"name":"pub","port":2,"public":true},{"name":"priv","port":3,"public":false}]`)
	if err != nil || len(l) != 3 {
		t.Fatalf("%+v %v", l, err)
	}
	if l[0].Public || !l[1].Public || l[2].Public {
		t.Fatalf("an entry without the flag is private, public:true is public: %+v", l)
	}
	b, _ := json.Marshal(l)
	if got := string(b); got != `[{"name":"old","port":1},{"name":"pub","port":2,"public":true},{"name":"priv","port":3}]` {
		t.Fatalf("round trip %s", got)
	}
}

// A private service: only the ticket from /_launcher/services signs a view in;
// a missing or wrong ticket, a forged or other service's cookie, are refused
// before a channel opens; the cookie is HttpOnly and SameSite=Strict; `to`
// never leaves the origin; the launcher's cookies never reach the service.
func TestPrivateServiceNeedsItsTicketAndCookie(t *testing.T) {
	seen := make(chan string, 16)
	r := newRemoteSvc(t, func(w http.ResponseWriter, q *http.Request) {
		seen <- q.Header.Get("Cookie") + "|" + q.Host
		io.WriteString(w, "secret page")
	})
	svcs := []Service{{Name: "nb", Port: 8888}, {Name: "other", Port: 9999}}
	m := newMgr(t, r, &svcs)
	m.stripCookies = []string{"tmuxtogo_abc"}
	list, err := m.List(context.Background())
	if err != nil || len(list) != 2 {
		t.Fatalf("%+v %v", list, err)
	}
	drain := func() {
		for len(r.asked) > 0 {
			<-r.asked
		}
		for len(seen) > 0 {
			<-seen
		}
	}
	drain()
	nb, other := list[0], list[1]
	if nb.Public || nb.PublicPort != 0 || !strings.Contains(nb.Open, serviceAuthPath+"?") {
		t.Fatalf("private info %+v", nb)
	}
	base := strings.TrimSuffix(nb.URL, "/")
	u, _ := url.Parse(nb.Open)
	ticket := u.Query().Get("ticket")
	for _, bad := range []string{
		base + "/", base + "/api/kernels", base + serviceAuthPath, base + serviceAuthPath + "?ticket=",
		base + serviceAuthPath + "?ticket=" + flipLast(ticket),
		strings.Replace(other.Open, strings.TrimPrefix(strings.TrimSuffix(other.URL, "/"), "http://"), strings.TrimPrefix(base, "http://"), 1),
	} {
		if code, body := jarGet(t, newJar(t), bad); code != 403 || strings.Contains(body, "secret") {
			t.Fatalf("%s: %d %q", bad, code, body)
		}
	}
	forged := []string{"Cookie", cookieNameFor(strings.TrimPrefix(base, "http://")) + "=forged"}
	if code, _ := jarGet(t, newJar(t), base+"/", forged...); code != 403 {
		t.Fatalf("forged cookie: %d", code)
	}
	if len(r.asked) != 0 {
		t.Fatal("a refused request opened a channel")
	}

	// The sign-in: cookie flags and the hop to the path.
	c := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := c.Get(nb.Open)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	sc := resp.Header.Get("Set-Cookie")
	if resp.StatusCode != http.StatusSeeOther || resp.Header.Get("Location") != "/" ||
		!strings.Contains(sc, "HttpOnly") || !strings.Contains(sc, "SameSite=Strict") || !strings.Contains(sc, "Path=/") {
		t.Fatalf("sign-in %d %q %q", resp.StatusCode, resp.Header.Get("Location"), sc)
	}
	for _, to := range []string{"//evil.example/", "/\\evil.example", "https://evil.example/", serviceAuthPath} {
		resp, err := c.Get(base + serviceAuthPath + "?ticket=" + ticket + "&to=" + url.QueryEscape(to))
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.Header.Get("Location") != "/" {
			t.Fatalf("to=%q went to %q", to, resp.Header.Get("Location"))
		}
	}

	// Signed in: the service sees neither the launcher's nor tmuxtogo's cookie,
	// keeps its own, and gets its own origin as Host.
	jar := newJar(t)
	if code, body := jarGet(t, jar, nb.Open); code != 200 || body != "secret page" {
		t.Fatalf("signed in: %d %q", code, body)
	}
	drain()
	hu, _ := url.Parse(base)
	jar.SetCookies(hu, []*http.Cookie{{Name: "tmuxtogo_abc", Value: "sess"}, {Name: "_xsrf", Value: "mine"}, {Name: serviceCookiePrefix + "1", Value: "x"}})
	if code, _ := jarGet(t, jar, base+"/tree"); code != 200 {
		t.Fatalf("signed in again: %d", code)
	}
	got := <-seen
	if strings.Contains(got, "tmuxtogo") || !strings.Contains(got, "_xsrf=mine") || !strings.HasSuffix(got, "|"+hu.Host) {
		t.Fatalf("the service saw %q", got)
	}
	// One service's cookie does not open another.
	if code, _ := jarGet(t, jar, strings.TrimSuffix(other.URL, "/")+"/"); code != 403 {
		t.Fatalf("nb's cookie opened other: %d", code)
	}
	// A new launcher (new secret): the old cookie and ticket are worthless.
	m2 := newMgr(t, r, &svcs)
	if m2.mac("cookie", hu.Host) == m.mac("cookie", hu.Host) || m2.mac("ticket", hu.Host) == ticket {
		t.Fatal("tickets and cookies outlive the launcher")
	}
}

// WebSockets (notebooks and dashboards use them) pass a private service's
// front end once signed in, and are refused without the cookie.
func TestPrivateServiceWebSocket(t *testing.T) {
	r := newRemoteSvc(t, func(w http.ResponseWriter, q *http.Request) {
		if q.Header.Get("Upgrade") != "websocket" {
			io.WriteString(w, "page")
			return
		}
		hj, _ := w.(http.Hijacker)
		c, brw, err := hj.Hijack()
		if err != nil {
			return
		}
		defer c.Close()
		io.WriteString(c, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n")
		line, _ := brw.ReadString('\n')
		io.WriteString(c, "echo:"+line)
	})
	svcs := []Service{{Name: "nb", Port: 8888}}
	m := newMgr(t, r, &svcs)
	list, _ := m.List(context.Background())
	jar := newJar(t)
	if code, _ := jarGet(t, jar, list[0].Open); code != 200 {
		t.Fatalf("sign-in %d", code)
	}
	hu, _ := url.Parse(list[0].URL)
	upgrade := func(cookie string) (string, string) {
		c, err := net.Dial("tcp", hu.Host)
		if err != nil {
			t.Fatal(err)
		}
		defer c.Close()
		_ = c.SetDeadline(time.Now().Add(5 * time.Second))
		io.WriteString(c, "GET /api/kernels/1/channels HTTP/1.1\r\nHost: "+hu.Host+"\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"+
			"Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n"+cookie+"\r\n")
		br := bufio.NewReader(c)
		resp, err := http.ReadResponse(br, nil)
		if err != nil {
			t.Fatal(err)
		}
		if resp.StatusCode != 101 {
			return resp.Status, ""
		}
		io.WriteString(c, "ping\n")
		echo, _ := br.ReadString('\n')
		return resp.Status, echo
	}
	if st, _ := upgrade(""); !strings.HasPrefix(st, "403") {
		t.Fatalf("upgrade without the cookie: %s", st)
	}
	var ck string
	for _, c := range jar.Cookies(hu) {
		ck += c.Name + "=" + c.Value
	}
	if st, echo := upgrade("Cookie: " + ck + "\r\n"); !strings.HasPrefix(st, "101") || echo != "echo:ping\n" {
		t.Fatalf("upgrade signed in: %s %q", st, echo)
	}
}

// A public service is a plain forward any app can use, on its remote port when
// free here; flipping it to private closes that port (and back opens one).
func TestPublicServiceAndTheFlip(t *testing.T) {
	r := newRemoteSvc(t, func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, "pub") })
	// A free port to ask for: listen, note it, let it go.
	l, _ := net.Listen("tcp", "127.0.0.1:0")
	want := l.Addr().(*net.TCPAddr).Port
	l.Close()
	svcs := []Service{{Name: "dash", Port: want, Public: true}}
	m := newMgr(t, r, &svcs)
	list, _ := m.List(context.Background())
	d := list[0]
	if !d.Public || d.PublicPort != want || d.URL != fmt.Sprintf("http://127.0.0.1:%d/", want) || d.Open != d.URL {
		t.Fatalf("public info %+v (want port %d)", d, want)
	}
	if code, body := httpGet(t, d.URL); code != 200 || body != "pub" {
		t.Fatalf("public without anything: %d %q", code, body)
	}
	// Taken here: the next free port above it.
	svcs = nil
	m.List(context.Background())
	hold, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", want))
	if err != nil {
		t.Skipf("port %d taken meanwhile: %v", want, err)
	}
	svcs = []Service{{Name: "dash", Port: want, Public: true}}
	list, _ = m.List(context.Background())
	if p := list[0].PublicPort; p <= want || p > want+publicPortSpan {
		t.Fatalf("taken port: got %d", p)
	}
	hold.Close()
	pubAddr := m.Addr("dash")

	// Flip to private: the public port closes, a new private listener answers 403.
	svcs = []Service{{Name: "dash", Port: want}}
	list, _ = m.List(context.Background())
	if list[0].Public || list[0].PublicPort != 0 || m.Addr("dash") == pubAddr {
		t.Fatalf("after the flip %+v", list[0])
	}
	if c, err := net.DialTimeout("tcp", pubAddr, 500*time.Millisecond); err == nil {
		c.Close()
		t.Fatalf("public port %s still open after the flip", pubAddr)
	}
	if code, _ := httpGet(t, list[0].URL); code != 403 {
		t.Fatalf("private after the flip: %d", code)
	}
	// And back: public again.
	svcs = []Service{{Name: "dash", Port: want, Public: true}}
	list, _ = m.List(context.Background())
	if code, body := httpGet(t, list[0].URL); code != 200 || body != "pub" || !list[0].Public {
		t.Fatalf("public again: %d %q %+v", code, body, list[0])
	}
}

func TestStripServiceCookies(t *testing.T) {
	h := http.Header{}
	h.Add("Cookie", "a=1; tmuxtogo_svc_123=x; tmuxtogo_ab=s")
	h.Add("Cookie", "b=2")
	stripServiceCookies(h, []string{"tmuxtogo_ab"})
	if got := h.Values("Cookie"); len(got) != 1 || got[0] != "a=1; b=2" {
		t.Fatalf("%q", got)
	}
	h = http.Header{"Cookie": {"tmuxtogo_svc_1=x"}}
	stripServiceCookies(h, nil)
	if _, ok := h["Cookie"]; ok {
		t.Fatal("empty Cookie header left")
	}
}

// Adopt mode: the launcher does not know the adopted tmuxtogo's key, so it has
// no cookie name to strip (stripCookies empty). Cookies on 127.0.0.1 span
// ports, so the web view still sends that tmuxtogo's session cookie to a
// private service's front end; it must never reach the service, while the
// service's own cookies (tmuxtogo_-like names included) pass.
func TestAdoptedPrivateServiceNeverSeesTmuxToGoSessionCookie(t *testing.T) {
	seen := make(chan string, 16)
	r := newRemoteSvc(t, func(w http.ResponseWriter, q *http.Request) {
		seen <- q.Header.Get("Cookie")
		io.WriteString(w, "ok")
	})
	svcs := []Service{{Name: "nb", Port: 8888}}
	m := newMgr(t, r, &svcs) // as adopt() builds it: no stripCookies
	if len(m.stripCookies) != 0 {
		t.Fatalf("adopt-mode manager has strip names %q", m.stripCookies)
	}
	list, err := m.List(context.Background())
	if err != nil || len(list) != 1 {
		t.Fatalf("%+v %v", list, err)
	}
	jar := newJar(t)
	if code, _ := jarGet(t, jar, list[0].Open); code != 200 {
		t.Fatalf("sign-in: %d", code)
	}
	for len(seen) > 0 {
		<-seen
	}
	k, err := launchauth.NewKey() // the user's own host tmuxtogo: a key the launcher never saw
	if err != nil {
		t.Fatal(err)
	}
	sess, _ := k.MintSession(time.Now())
	hu, _ := url.Parse(list[0].URL)
	jar.SetCookies(hu, []*http.Cookie{
		{Name: k.CookieName(), Value: sess},
		{Name: "_xsrf", Value: "mine"},
		{Name: "tmuxtogo_theme", Value: "dark"},
		{Name: "tmuxtogo_0123456789abcdef", Value: "svc"},
	})
	if code, _ := jarGet(t, jar, strings.TrimSuffix(list[0].URL, "/")+"/tree"); code != 200 {
		t.Fatalf("signed in: %d", code)
	}
	got := <-seen
	if strings.Contains(got, k.CookieName()) || strings.Contains(got, sess) || strings.Contains(got, serviceCookiePrefix) {
		t.Fatalf("the service saw tmuxtogo's or the launcher's cookie: %q", got)
	}
	for _, want := range []string{"_xsrf=mine", "tmuxtogo_theme=dark", "tmuxtogo_0123456789abcdef=svc"} {
		if !strings.Contains(got, want) {
			t.Fatalf("the service lost its own cookie %q: %q", want, got)
		}
	}
}

func flipLast(s string) string {
	if strings.HasSuffix(s, "A") {
		return s[:len(s)-1] + "B"
	}
	return s[:len(s)-1] + "A"
}

// The private front end records each service's frame address (item 289):
// a document navigation answered with HTML, path and query only; read over
// the token-checked location path.
func TestPrivateServiceRecordsFrameLocation(t *testing.T) {
	r := newRemoteSvc(t, func(w http.ResponseWriter, q *http.Request) {
		switch {
		case strings.HasSuffix(q.URL.Path, ".json"):
			w.Header().Set("Content-Type", "application/json")
		case strings.HasSuffix(q.URL.Path, ".missing"):
			w.Header().Set("Content-Type", "text/html")
			w.WriteHeader(404)
		default:
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
		}
		io.WriteString(w, "x")
	})
	svcs := []Service{{Name: "nb", Port: 8888}}
	m := newMgr(t, r, &svcs)
	s := &supervisor{frontHandler: m.Handler(), launchToken: testPageToken}
	front, _ := startHTTPFront(t, s)
	list, err := m.List(context.Background())
	if err != nil || len(list) != 1 {
		t.Fatalf("%+v %v", list, err)
	}
	jar := newJar(t)
	base := strings.TrimSuffix(list[0].URL, "/")
	if code, _ := jarGet(t, jar, list[0].Open, "Sec-Fetch-Dest", "iframe", "Sec-Fetch-Mode", "navigate"); code != 200 {
		t.Fatalf("sign in: %d", code)
	}
	loc := func() string {
		t.Helper()
		code, body := httpGet(t, "http://"+front+locationPath+"?name=nb&t="+testPageToken)
		if code != 200 {
			t.Fatalf("location: %d %q", code, body)
		}
		var v struct{ Name, Path string }
		if err := json.Unmarshal([]byte(body), &v); err != nil || v.Name != "nb" {
			t.Fatalf("location body %q %v", body, err)
		}
		return v.Path
	}
	if got := loc(); got != "/" {
		t.Fatalf("after sign-in: %q", got)
	}
	nav := []string{"Sec-Fetch-Dest", "iframe", "Sec-Fetch-Mode", "navigate"}
	jarGet(t, jar, base+"/book/a.html?x=1", nav...)
	if got := loc(); got != "/book/a.html?x=1" {
		t.Fatalf("navigation not recorded: %q", got)
	}
	// Ignored: subresources, scripts, non-HTML, errors, no fetch metadata.
	jarGet(t, jar, base+"/img.png", "Sec-Fetch-Dest", "image", "Sec-Fetch-Mode", "no-cors")
	jarGet(t, jar, base+"/app.js", "Sec-Fetch-Dest", "script", "Sec-Fetch-Mode", "no-cors")
	jarGet(t, jar, base+"/api", "Sec-Fetch-Dest", "empty", "Sec-Fetch-Mode", "cors")
	jarGet(t, jar, base+"/data.json", nav...)
	jarGet(t, jar, base+"/gone.missing", nav...)
	jarGet(t, jar, base+"/plain")
	if got := loc(); got != "/book/a.html?x=1" {
		t.Fatalf("something else moved the address: %q", got)
	}
	// Nothing of the cookie or ticket is in it.
	if strings.Contains(loc(), "ticket") || strings.Contains(loc(), serviceCookiePrefix) {
		t.Fatal("secret in location")
	}
	// Token required; unknown service is 404.
	if code, _ := httpGet(t, "http://"+front+locationPath+"?name=nb"); code != 403 {
		t.Fatalf("without the token: %d", code)
	}
	if code, _ := httpGet(t, "http://"+front+locationPath+"?name=zz&t="+testPageToken); code != 404 {
		t.Fatalf("unknown service: %d", code)
	}
	// A removed service forgets its address.
	svcs = nil
	m.Sync(nil)
	if code, _ := httpGet(t, "http://"+front+locationPath+"?name=nb&t="+testPageToken); code != 404 {
		t.Fatalf("removed service: %d", code)
	}
}
