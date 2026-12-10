package launch

// The launcher socket, its front routing and the desktop's rung 4 (pages.go,
// front.go; item 225).

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"tmuxtogo/pkg/launch/ladder"
)

const testPageToken = "tok-123"

// TestFrontRouteDecidesFromFirstBytes: only a start that could still be the
// launcher socket's or a marked terminal socket's reads on.
func TestFrontRouteDecidesFromFirstBytes(t *testing.T) {
	h := newPageHub(testPageToken, 8000, "/tmux/x/", nil)
	h.pages["pabc"] = &pageConn{id: "pabc"}
	cases := []struct {
		in   string
		want frontRoute
	}{
		{"GET /tmux/x/__launch?t=1 HTTP/1.1\r\n", routeLaunch},
		{"GET /tmux/x/__launch HTTP/1.1\r\n", routeLaunch},
		{"GET /tmux/x/__launchy HTTP/1.1\r\n", routePipe},
		{"GET /tmux/x/js/a.js HTTP/1.1\r\n", routePipe},
		{"GET /tmux/x/__la", routeMore},
		{"GET /tmux/x/__launch", routeMore},
		{"G", routeMore},
		{"GET /other/__launch HTTP/1.1\r\n", routePipe},
		{"POST /tmux/x/__launch HTTP/1.1\r\n", routePipe},
		{"\x16\x03\x01\x02\x00", routePipe},
		{"GET /tmux/x/ws?lp=pabc HTTP/1.1\r\n", routeQuiet},
		{"GET /tmux/x/ws?arg=1&lp=pabc HTTP/1.1\r\n", routeQuiet},
		{"GET /tmux/x/ws?lp=nope HTTP/1.1\r\n", routePipe},
		{"GET /tmux/x/ws?lp=pabc", routeMore},
		{"GET /tmux/x/ws HTTP/1.1\r\n", routePipe},
	}
	for _, c := range cases {
		if got := h.route([]byte(c.in)); got != c.want {
			t.Errorf("route(%q) = %d, want %d", c.in, got, c.want)
		}
	}
	var none *pageHub
	if got := none.route([]byte("GET /tmux/x/__launch HTTP/1.1\r\n")); got != routePipe {
		t.Errorf("no hub must pipe the launcher path down the tunnel, got %d", got)
	}
}

// recorder is the far side of the tunnel: what each connection carried.
type recorder struct {
	l   net.Listener
	got chan *bytes.Buffer
	mu  sync.Mutex
	cur []*bytes.Buffer
}

func newRecorder(t *testing.T) *recorder {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	r := &recorder{l: l, got: make(chan *bytes.Buffer, 16)}
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			b := &bytes.Buffer{}
			r.mu.Lock()
			r.cur = append(r.cur, b)
			r.mu.Unlock()
			go func() {
				buf := make([]byte, 4096)
				for {
					n, err := c.Read(buf)
					r.mu.Lock()
					b.Write(buf[:n])
					r.mu.Unlock()
					if err != nil {
						break
					}
				}
				c.Close()
				r.got <- b
			}()
		}
	}()
	t.Cleanup(func() { l.Close() })
	return r
}

func (r *recorder) port() int { return r.l.Addr().(*net.TCPAddr).Port }

// seen waits until some connection carried exactly want so far.
func (r *recorder) seen(t *testing.T, want []byte) {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); ; {
		r.mu.Lock()
		for _, b := range r.cur {
			if bytes.Equal(b.Bytes(), want) {
				r.mu.Unlock()
				return
			}
		}
		r.mu.Unlock()
		if time.Now().After(deadline) {
			t.Fatalf("the tunnel never carried %q", want)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// frontRig is the front with a launcher socket, over a recorder tunnel; no
// ladder runs (the rung is driven by hand).
type frontRig struct {
	s   *supervisor
	h   *pageHub
	rec *recorder
	out *syncBuf
}

func startFrontRig(t *testing.T, withHub bool) *frontRig {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := l.Addr().(*net.TCPAddr).Port
	out := &syncBuf{}
	rec := newRecorder(t)
	s := &supervisor{ssh: &testTransport{target: "fake"}, local: port, out: out, kick: make(chan struct{}, 1)}
	s.cur.Store(&liveAttempt{dialTo(rec.port())})
	r := &frontRig{s: s, rec: rec, out: out}
	if withHub {
		r.h = newPageHub(testPageToken, port, "/tmux/x/", out)
		r.h.checkWait, r.h.rebuildWait = 300*time.Millisecond, 300*time.Millisecond
		r.h.bind([]string{"listener", "ssh", "remote", "page-sockets"}, 4, s.kickNow)
		r.h.start()
		s.pages = r.h
	}
	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			go s.frontConn(ctx, c)
		}
	}()
	t.Cleanup(func() {
		cancel()
		l.Close()
		if r.h != nil {
			r.h.close()
		}
	})
	return r
}

func (r *frontRig) addr() string { return fmt.Sprintf("127.0.0.1:%d", r.s.local) }

// kicked reports (and clears) a knock.
func (r *frontRig) kicked() bool {
	select {
	case <-r.s.kick:
		return true
	default:
		return false
	}
}

// send writes parts to the front, one write each, then half-closes.
func (r *frontRig) send(t *testing.T, parts ...string) {
	t.Helper()
	c, err := net.Dial("tcp", r.addr())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { c.Close() })
	for _, p := range parts {
		if _, err := c.Write([]byte(p)); err != nil {
			t.Fatal(err)
		}
	}
	c.(*net.TCPConn).CloseWrite()
}

// Every connection that is not the launcher socket's reaches the tunnel byte
// for byte, however its request line arrives, and knocks.
func TestFrontPipesEveryOtherStreamUnchanged(t *testing.T) {
	long := "GET /tmux/x/ws?" + strings.Repeat("a", 3000) + " HTTP/1.1\r\n\r\n"
	cases := map[string][]string{
		"an asset":                {"GET /tmux/x/js/a.js HTTP/1.1\r\nHost: x\r\n\r\n"},
		"non-HTTP bytes":          {"\x00\x01\x02binary\xff", "more"},
		"a split near-miss":       {"GET /tmux/x/__lau", "nchy HTTP/1.1\r\n\r\n"},
		"a split terminal socket": {"GET /tmux/x/w", "s?lp=unknown HTTP/1.1\r\n\r\n"},
		"a line over 2 KiB":       {long[:10], long[10:]},
	}
	for name, parts := range cases {
		t.Run(name, func(t *testing.T) {
			r := startFrontRig(t, true)
			r.send(t, parts...)
			r.rec.seen(t, []byte(strings.Join(parts, "")))
			if !r.kicked() {
				t.Error("a browser connection must knock")
			}
		})
	}
}

// A request line that stops short (it could still be the launcher socket's)
// is passed on as it came once the front's bound runs out, as before.
func TestFrontPipesALineThatStopsBeforeItsEnd(t *testing.T) {
	r := startFrontRig(t, true)
	r.s.frontLineWait = 50 * time.Millisecond
	c, err := net.Dial("tcp", r.addr())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if _, err := c.Write([]byte("GET /tmux/x/__lau")); err != nil {
		t.Fatal(err)
	}
	r.rec.seen(t, []byte("GET /tmux/x/__lau"))
	if _, err := c.Write([]byte("nch HTTP/1.1\r\n\r\n")); err != nil {
		t.Fatal(err)
	}
	r.rec.seen(t, []byte("GET /tmux/x/__launch HTTP/1.1\r\n\r\n"))
}

// With no launcher socket (the app's launcher: Deps.Ladder set) the launcher
// path is just another request for tmuxtogo.
func TestFrontWithoutHubPipesTheLauncherPath(t *testing.T) {
	r := startFrontRig(t, false)
	req := "GET /tmux/x/__launch?t=" + testPageToken + " HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\n\r\n"
	r.send(t, req)
	r.rec.seen(t, []byte(req))
	if !r.kicked() {
		t.Error("it must knock like any browser connection")
	}
}

func TestPageSocketsOnlyWithoutAFrontEndLadder(t *testing.T) {
	if (Deps{}).pageSocketsOn() {
		t.Error("off unless asked")
	}
	if !(Deps{PageSockets: true}).pageSocketsOn() {
		t.Error("tmuxtogo-launch asks for it")
	}
	if (Deps{PageSockets: true, Ladder: &LadderHost{}}).pageSocketsOn() {
		t.Error("a front-end ladder (the app) never gets the launcher socket")
	}
}

// wsDial is a WebSocket client (the browser's side), on wsconn.go's frames.
func wsDial(addr, path, origin, host string) (*wsConn, *http.Response, error) {
	c, err := net.Dial("tcp", addr)
	if err != nil {
		return nil, nil, err
	}
	var k [16]byte
	_, _ = rand.Read(k[:])
	key := base64.StdEncoding.EncodeToString(k[:])
	req, err := http.NewRequest("GET", "http://"+addr+path, nil)
	if err != nil {
		c.Close()
		return nil, nil, err
	}
	if host != "" {
		req.Host = host
	}
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	req.Header.Set("Upgrade", "websocket")
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Sec-WebSocket-Key", key)
	req.Header.Set("Sec-WebSocket-Version", "13")
	_ = c.SetDeadline(time.Now().Add(5 * time.Second))
	if err := req.Write(c); err != nil {
		c.Close()
		return nil, nil, err
	}
	br := bufio.NewReader(c)
	resp, err := http.ReadResponse(br, req)
	if err != nil {
		c.Close()
		return nil, nil, err
	}
	if resp.StatusCode != http.StatusSwitchingProtocols || resp.Header.Get("Sec-WebSocket-Accept") != wsAcceptKey(key) {
		c.Close()
		return nil, resp, fmt.Errorf("handshake: %s", resp.Status)
	}
	_ = c.SetDeadline(time.Time{})
	return &wsConn{c: c, br: br, mask: true, readLimit: 1 << 20}, resp, nil
}

// dialPage opens the launcher socket as a page would.
func dialPage(r *frontRig, token, origin, host string) (*wsConn, *http.Response, error) {
	return wsDial(r.addr(), "/tmux/x/__launch?t="+token, origin, host)
}

func readMsg(t *testing.T, c *wsConn) map[string]any {
	t.Helper()
	_ = c.c.SetReadDeadline(time.Now().Add(5 * time.Second))
	data, err := c.ReadMessage()
	if err != nil {
		t.Fatalf("reading from the launcher socket: %v", err)
	}
	var m map[string]any
	if err := json.Unmarshal(data, &m); err != nil {
		t.Fatalf("not JSON: %q", data)
	}
	return m
}

func goodOrigin(r *frontRig) string { return "http://" + r.addr() }

func TestLauncherSocketSaysHelloAndKnocks(t *testing.T) {
	r := startFrontRig(t, true)
	c, _, err := dialPage(r, testPageToken, goodOrigin(r), "")
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	m := readMsg(t, c)
	if m["type"] != "hello" || m["launcher"] != "tmuxtogo-launch" || m["ladder"] != float64(1) {
		t.Fatalf("hello: %v", m)
	}
	id, _ := m["page"].(string)
	if id == "" || !r.h.registered(id) {
		t.Fatalf("page %q not registered", id)
	}
	if !r.kicked() {
		t.Error("a page registering knocks like the browser")
	}
	r.rec.mu.Lock()
	n := len(r.rec.cur)
	r.rec.mu.Unlock()
	if n != 0 {
		t.Errorf("the launcher socket reached the tunnel (%d connections)", n)
	}
	// localhost names the same front.
	c2, _, err := dialPage(r, testPageToken, fmt.Sprintf("http://localhost:%d", r.s.local), fmt.Sprintf("localhost:%d", r.s.local))
	if err != nil {
		t.Fatalf("localhost: %v", err)
	}
	c2.Close()
}

func TestLauncherSocketRefusesOtherSitesAndNoSignIn(t *testing.T) {
	r := startFrontRig(t, true)
	cases := map[string][3]string{
		"another origin":   {testPageToken, "http://evil.example", ""},
		"another port":     {testPageToken, "http://127.0.0.1:1", ""},
		"no origin":        {testPageToken, "", ""},
		"a rebinding host": {testPageToken, goodOrigin(r), "evil.example:" + fmt.Sprint(r.s.local)},
		"no token":         {"", goodOrigin(r), ""},
		"a wrong token":    {"tok-124", goodOrigin(r), ""},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			ws, resp, err := dialPage(r, c[0], c[1], c[2])
			if err == nil {
				ws.Close()
				t.Fatal("the upgrade was accepted")
			}
			if resp == nil || resp.StatusCode != http.StatusForbidden {
				t.Fatalf("want 403, got %v %v", resp, err)
			}
			if r.h.count() != 0 {
				t.Fatal("a refused page was registered")
			}
		})
	}
}

// fakePage is a page on the launcher socket: answer decides each check or
// reconnect ("ok", "fail", "silent").
type fakePage struct {
	t      *testing.T
	c      *wsConn
	id     string
	mu     sync.Mutex
	asked  []map[string]any
	closed chan struct{}
	wmu    sync.Mutex
}

func connectPage(t *testing.T, r *frontRig, answer func(kind string, run float64) string) *fakePage {
	t.Helper()
	c, _, err := dialPage(r, testPageToken, goodOrigin(r), "")
	if err != nil {
		t.Fatal(err)
	}
	hello := readMsg(t, c)
	p := &fakePage{t: t, c: c, id: hello["page"].(string), closed: make(chan struct{})}
	r.kicked()
	go func() {
		defer close(p.closed)
		for {
			_ = c.c.SetReadDeadline(time.Time{})
			data, err := c.ReadMessage()
			if err != nil {
				return
			}
			var m map[string]any
			_ = json.Unmarshal(data, &m)
			kind, _ := m["type"].(string)
			if kind != "check" && kind != "reconnect" {
				continue
			}
			p.mu.Lock()
			p.asked = append(p.asked, m)
			p.mu.Unlock()
			run, _ := m["runId"].(float64)
			switch answer(kind, run) {
			case "ok":
				p.post(map[string]any{"type": kind + "Result", "runId": run, "ok": true})
			case "fail":
				p.post(map[string]any{"type": kind + "Result", "runId": run, "ok": false,
					"sockets": []map[string]any{{"unit": 0, "ok": false, "reason": "closed"}}})
			case "stale":
				p.post(map[string]any{"type": kind + "Result", "runId": run - 1, "ok": true})
			}
		}
	}()
	t.Cleanup(func() { c.Close() })
	return p
}

func (p *fakePage) post(m map[string]any) {
	p.wmu.Lock()
	defer p.wmu.Unlock()
	b, _ := json.Marshal(m)
	_ = p.c.WriteText(b, time.Now().Add(5*time.Second))
}

func (p *fakePage) kinds() []string {
	p.mu.Lock()
	defer p.mu.Unlock()
	var out []string
	for _, m := range p.asked {
		out = append(out, fmt.Sprintf("%s %v", m["type"], m["runId"]))
	}
	return out
}

func waitPages(t *testing.T, h *pageHub, n int) {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); h.count() != n; {
		if time.Now().After(deadline) {
			t.Fatalf("want %d pages registered, have %d", n, h.count())
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestPageRungPassesWithNoPages(t *testing.T) {
	r := startFrontRig(t, true)
	rung := pageSocketsRung{r.h}
	if err := rung.Check(context.Background(), 1); err != nil {
		t.Fatalf("check with no pages: %v", err)
	}
	if err := rung.Rebuild(context.Background(), 1); err != nil {
		t.Fatalf("rebuild with no pages: %v", err)
	}
	if s := rung.Spec(); s.Name != "page-sockets" || s.CheckDeadline <= r.h.waitFor(ladder.OpCheck) {
		t.Fatalf("spec %+v", s)
	}
}

// A page that answers not ok fails the check; the rebuild asks only that page
// to reconnect, and passes when it does.
func TestPageRungRebuildsOnlyTheFailedPages(t *testing.T) {
	r := startFrontRig(t, true)
	good := connectPage(t, r, func(string, float64) string { return "ok" })
	bad := connectPage(t, r, func(kind string, _ float64) string {
		if kind == "check" {
			return "fail"
		}
		return "ok"
	})
	rung := pageSocketsRung{r.h}
	err := rung.Check(context.Background(), 7)
	if err == nil || !strings.Contains(err.Error(), "1 of 2 pages not ok: socket 0 closed") {
		t.Fatalf("check: %v", err)
	}
	if err := rung.Rebuild(context.Background(), 7); err != nil {
		t.Fatalf("rebuild: %v", err)
	}
	if got := strings.Join(good.kinds(), ","); got != "check 7" {
		t.Errorf("the good page was asked %q", got)
	}
	if got := strings.Join(bad.kinds(), ","); got != "check 7,reconnect 7" {
		t.Errorf("the failed page was asked %q", got)
	}
	bad.mu.Lock()
	dl, _ := bad.asked[1]["deadlineMs"].(float64)
	bad.mu.Unlock()
	if dl <= 0 || time.Duration(dl)*time.Millisecond >= r.h.waitFor(ladder.OpRebuild) {
		t.Errorf("reconnect deadline %vms must sit inside the rung's wait", dl)
	}
}

// A rebuild in a run that never checked this rung (a lower rung was rebuilt
// under it) reconnects every page; one refusing fails it.
func TestPageRungFailedRebuildFails(t *testing.T) {
	r := startFrontRig(t, true)
	connectPage(t, r, func(string, float64) string { return "ok" })
	connectPage(t, r, func(kind string, _ float64) string { return "fail" })
	err := pageSocketsRung{r.h}.Rebuild(context.Background(), 3)
	if err == nil || !strings.Contains(err.Error(), "1 of 2 pages did not reconnect") {
		t.Fatalf("rebuild: %v", err)
	}
}

// A page that never answers (a frozen tab), or answers only for another run,
// is dropped from the registry and its socket closed; it fails nothing.
func TestPageRungDropsASilentPage(t *testing.T) {
	for _, mode := range []string{"silent", "stale"} {
		t.Run(mode, func(t *testing.T) {
			r := startFrontRig(t, true)
			p := connectPage(t, r, func(string, float64) string { return mode })
			if err := (pageSocketsRung{r.h}).Check(context.Background(), 5); err != nil {
				t.Fatalf("a silent page failed the rung: %v", err)
			}
			if r.h.count() != 0 {
				t.Fatal("the silent page is still registered")
			}
			select {
			case <-p.closed:
			case <-time.After(5 * time.Second):
				t.Fatal("the silent page's launcher socket was not closed")
			}
			if !strings.Contains(r.out.String(), "did not answer") {
				t.Errorf("the drop must be said:\n%s", r.out.String())
			}
		})
	}
}

// A run that ends mid-check is no verdict on any page.
func TestPageRungEndsWithItsRun(t *testing.T) {
	r := startFrontRig(t, true)
	r.h.checkWait = 5 * time.Second
	connectPage(t, r, func(string, float64) string { return "silent" })
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- (pageSocketsRung{r.h}).Check(ctx, 9) }()
	cancel()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("a cancelled check passed")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("the check outlived its run")
	}
	if r.h.count() != 1 {
		t.Fatal("a cancelled check dropped the page")
	}
}

func TestPageEventsReachTheLadder(t *testing.T) {
	r := startFrontRig(t, true)
	p := connectPage(t, r, func(string, float64) string { return "ok" })
	next := func() ladder.Event {
		select {
		case ev := <-r.h.events:
			return ev
		case <-time.After(5 * time.Second):
			t.Fatal("no event")
		}
		return ladder.Event{}
	}
	p.post(map[string]any{"type": "socketClosed", "unit": 0, "primary": true, "mute": true})
	if ev := next(); ev.Kind != ladder.EventSocketClosed || ev.Rung != 4 || !strings.Contains(ev.Detail, "socket 0 mute") {
		t.Fatalf("socketClosed became %+v", ev)
	}
	p.post(map[string]any{"type": "retry"})
	if ev := next(); ev.Kind != ladder.EventRetry || ev.Rung != 0 {
		t.Fatalf("retry became %+v", ev)
	}
}

func TestPagesHearTheLadderState(t *testing.T) {
	r := startFrontRig(t, true)
	c, _, err := dialPage(r, testPageToken, goodOrigin(r), "")
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	readMsg(t, c) // hello
	r.h.state(ladder.State{Run: 3, Reason: ladder.EventSocketClosed, Phase: ladder.PhaseBackoff, Rungs: 4, Verified: 3,
		Backoff: 2 * time.Second, Failures: 2, Cover: ladder.Cover{Up: true, Text: "Reconnecting the terminal…"}})
	m := readMsg(t, c)
	if m["type"] != "state" || m["phase"] != "backoff" || m["backoffMs"] != float64(2000) || m["failures"] != float64(2) ||
		m["run"] != float64(3) || m["reason"] != "socket-closed" || m["rungs"] != float64(4) {
		t.Fatalf("state: %v", m)
	}
	r.h.state(ladder.State{Run: 4, Phase: ladder.PhaseRebuilding, Rung: 4, Rungs: 4})
	if m := readMsg(t, c); m["rungName"] != "page-sockets" {
		t.Fatalf("rung name: %v", m)
	}
	// A page that registers later hears the last state right after hello.
	c2, _, err := dialPage(r, testPageToken, goodOrigin(r), "")
	if err != nil {
		t.Fatal(err)
	}
	defer c2.Close()
	readMsg(t, c2)
	if m := readMsg(t, c2); m["type"] != "state" || m["run"] != float64(4) {
		t.Fatalf("late page's first state: %v", m)
	}
}

// A registered page's terminal sockets (marked ?lp=<id>) do not knock: the
// page reports through its launcher socket. Unmarked or unknown ones do.
func TestMarkedTerminalSocketsDoNotKnock(t *testing.T) {
	r := startFrontRig(t, true)
	p := connectPage(t, r, func(string, float64) string { return "ok" })
	marked := "GET /tmux/x/ws?lp=" + p.id + " HTTP/1.1\r\nHost: x\r\n\r\n"
	r.send(t, marked)
	r.rec.seen(t, []byte(marked))
	if r.kicked() {
		t.Error("a registered page's terminal socket knocked")
	}
	other := "GET /tmux/x/ws?lp=pgone HTTP/1.1\r\nHost: x\r\n\r\n"
	r.send(t, other)
	r.rec.seen(t, []byte(other))
	if !r.kicked() {
		t.Error("an unknown page's terminal socket must knock")
	}
}

func TestBackoffAbsorbsPageSocketClosed(t *testing.T) {
	s := &supervisor{out: io.Discard}
	fail := failingRung{}
	s.runner = ladder.NewRunner(ladder.RunnerConfig{Rungs: []ladder.Rung{fail}})
	defer s.runner.Stop()
	closed := ladder.Event{Kind: ladder.EventSocketClosed, Rung: 4}
	if s.absorbPageEvent(closed) {
		t.Fatal("absorbed while idle")
	}
	s.runner.Event(ladder.Event{Kind: ladder.EventStart})
	for deadline := time.Now().Add(5 * time.Second); s.runner.State().Phase != ladder.PhaseBackoff; {
		if time.Now().After(deadline) {
			t.Fatalf("never backed off: %v", s.runner.State().Phase)
		}
		time.Sleep(5 * time.Millisecond)
	}
	if !s.absorbPageEvent(closed) {
		t.Error("a page socket closing in back-off must not cut it short")
	}
	if s.absorbPageEvent(ladder.Event{Kind: ladder.EventRetry}) {
		t.Error("retry is the person: it cuts the back-off")
	}
	s.host = &LadderHost{}
	if s.absorbPageEvent(closed) {
		t.Error("the app's socket-closed is left alone")
	}
}

type failingRung struct{}

func (failingRung) Spec() ladder.Spec {
	return ladder.Spec{Name: "x", CheckDeadline: time.Second, RebuildDeadline: time.Second}
}
func (failingRung) Check(context.Context, ladder.RunID) error   { return fmt.Errorf("down") }
func (failingRung) Rebuild(context.Context, ladder.RunID) error { return fmt.Errorf("down") }

// The whole desktop: the supervisor over a fake tunnel with the launcher
// socket on. A page registers, the ladder runs four rungs, and a page socket
// that closes on a healthy tunnel is rebuilt as rung 4 without touching the
// tunnel.
func TestDesktopPageSocketClosedRebuildsRung4(t *testing.T) {
	f := &fakeTunnel{}
	front, err := freeLocalPort()
	if err != nil {
		t.Fatal(err)
	}
	out := &syncBuf{}
	s := &supervisor{
		ssh:       &testTransport{target: "fake"},
		local:     front,
		url:       fmt.Sprintf("http://127.0.0.1:%d/tmux/x/", front),
		out:       out,
		noBrowser: true,
		netReady:  make(chan struct{}),
		start:     testExecStart(f.cmd, true),
		pages:     newPageHub(testPageToken, front, "/tmux/x/", out),
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { _ = s.run(ctx); close(done) }()
	t.Cleanup(func() { cancel(); <-done; f.close() })
	waitUntil(t, out, "running", 10*time.Second, func() bool { return strings.Contains(out.String(), "4 page-sockets ok") })

	r := &frontRig{s: s, h: s.pages, out: out}
	var mu sync.Mutex
	closedOnce := false
	p := connectPage(t, r, func(kind string, _ float64) string {
		mu.Lock()
		defer mu.Unlock()
		if kind == "check" && closedOnce {
			return "fail"
		}
		if kind == "reconnect" {
			closedOnce = false
		}
		return "ok"
	})
	waitUntil(t, out, "the registration run", 10*time.Second, func() bool { return strings.Contains(out.String(), "(browser)") })
	waitUntil(t, out, "running again", 10*time.Second, func() bool { return s.runner.State().Phase == ladder.PhaseRunning })
	mu.Lock()
	closedOnce = true
	mu.Unlock()
	p.post(map[string]any{"type": "socketClosed", "unit": 0, "primary": true})
	waitUntil(t, out, "rung 4 rebuilt", 10*time.Second, func() bool {
		return strings.Contains(out.String(), "(socket-closed)") && strings.Contains(out.String(), "rebuilt 4 page-sockets ok")
	})
	if n := f.starts.Load(); n != 1 {
		t.Fatalf("a page socket closing restarted a healthy tunnel: %d starts\n%s", n, out.String())
	}
	if !strings.Contains(out.String(), "the browser's terminal connection closed; reconnecting it") {
		t.Errorf("the console must say what is rebuilt:\n%s", out.String())
	}
}

// The launcher socket's frames: a ping is answered, fragments join, a long
// message (16- and 64-bit lengths) arrives whole, a plain HTTP request to the
// path is refused, and a close ends the read.
func TestLauncherSocketFrames(t *testing.T) {
	r := startFrontRig(t, true)
	c, _, err := dialPage(r, testPageToken, goodOrigin(r), "")
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	readMsg(t, c) // hello
	if err := c.writeFrame(wsPing, []byte("hi"), time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	_ = c.c.SetReadDeadline(time.Now().Add(5 * time.Second))
	if fin, op, p, err := c.readFrame(); err != nil || !fin || op != wsPong || string(p) != "hi" {
		t.Fatalf("pong: %v %d %q %v", fin, op, p, err)
	}
	// A retry sent in two fragments still reaches the ladder.
	c.wmu.Lock()
	c.mask = true
	c.wmu.Unlock()
	frag := func(fin bool, op byte, p string) {
		hdr := byte(op)
		if fin {
			hdr |= 0x80
		}
		var key [4]byte
		b := []byte{hdr, 0x80 | byte(len(p))}
		b = append(b, key[:]...) // a zero key masks nothing
		b = append(b, p...)
		if _, err := c.c.Write(b); err != nil {
			t.Fatal(err)
		}
	}
	frag(false, wsText, `{"type":`)
	frag(true, wsContinuation, `"retry"}`)
	select {
	case ev := <-r.h.events:
		if ev.Kind != ladder.EventRetry {
			t.Fatalf("got %+v", ev)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("a fragmented message was lost")
	}
	// Server side: 16- and 64-bit lengths.
	for _, n := range []int{300, 70000} {
		long := strings.Repeat("x", n)
		r.h.mu.Lock()
		pages := r.h.list()
		r.h.mu.Unlock()
		r.h.post(pages[0], []byte(long))
		_ = c.c.SetReadDeadline(time.Now().Add(5 * time.Second))
		got, err := c.ReadMessage()
		if err != nil || len(got) != n {
			t.Fatalf("a %d-byte message: %d %v", n, len(got), err)
		}
	}
	// Not a WebSocket: 400, and nothing registered.
	req, _ := http.NewRequest("GET", "http://"+r.addr()+"/tmux/x/__launch?t="+testPageToken, nil)
	req.Header.Set("Origin", goodOrigin(r))
	resp, err := http.DefaultClient.Do(req)
	if err == nil {
		resp.Body.Close()
	}
	if err != nil || resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("a plain GET: %v %v", resp, err)
	}
	// A close from the page unregisters it.
	c.Close()
	waitPages(t, r.h, 0)
}
