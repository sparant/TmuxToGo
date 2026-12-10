package launch

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// upstream is tmuxtogo behind the forward: an http.Server that counts its
// connections and records what reached it.
type upstream struct {
	l     net.Listener
	srv   *http.Server
	conns atomic.Int32
	mu    sync.Mutex
	seen  []string // "METHOD target host"
}

func newUpstream(t *testing.T, h http.HandlerFunc) *upstream {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	u := &upstream{l: l}
	u.srv = &http.Server{
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			u.mu.Lock()
			u.seen = append(u.seen, r.Method+" "+r.RequestURI+" "+r.Host)
			u.mu.Unlock()
			h(w, r)
		}),
		ConnState: func(_ net.Conn, st http.ConnState) {
			if st == http.StateNew {
				u.conns.Add(1)
			}
		},
	}
	go func() { _ = u.srv.Serve(l) }()
	t.Cleanup(func() { u.srv.Close() })
	return u
}

func (u *upstream) port() int { return u.l.Addr().(*net.TCPAddr).Port }

func (u *upstream) requests() []string {
	u.mu.Lock()
	defer u.mu.Unlock()
	return append([]string(nil), u.seen...)
}

// startHTTPFront serves s's front on a fresh loopback port; the returned
// counter says how many browser connections have been let go of.
func startHTTPFront(t *testing.T, s *supervisor) (string, *atomic.Int32) {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	var ended atomic.Int32
	var wg sync.WaitGroup
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			wg.Add(1)
			go func() { defer wg.Done(); s.frontConn(ctx, c); ended.Add(1) }()
		}
	}()
	t.Cleanup(func() { l.Close(); cancel(); wg.Wait() })
	return l.Addr().String(), &ended
}

func frontFor(t *testing.T, u *upstream) (*supervisor, string, *atomic.Int32) {
	s := &supervisor{kick: make(chan struct{}, 8), launchToken: testPageToken}
	s.cur.Store(&liveAttempt{dialTo(u.port())})
	mux := http.NewServeMux()
	mux.HandleFunc(servicesPath, func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, []ServiceInfo{{Name: "grafana", URL: "http://127.0.0.1:1/"}})
	})
	s.frontHandler = mux
	addr, ended := startHTTPFront(t, s)
	return s, addr, ended
}

// roundTrip writes raw on c and reads one response from br.
func roundTrip(t *testing.T, c net.Conn, br *bufio.Reader, raw string) (*http.Response, string) {
	t.Helper()
	_ = c.SetDeadline(time.Now().Add(5 * time.Second))
	if _, err := io.WriteString(c, raw); err != nil {
		t.Fatalf("write %q: %v", raw, err)
	}
	resp, err := http.ReadResponse(br, nil)
	if err != nil {
		t.Fatalf("response to %q: %v", strings.SplitN(raw, "\r\n", 2)[0], err)
	}
	b, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("body of %q: %v", strings.SplitN(raw, "\r\n", 2)[0], err)
	}
	return resp, string(b)
}

// One keep-alive connection carries tmuxtogo requests and launcher requests in
// any order: the launcher answers its own, tmuxtogo gets the rest over one
// upstream connection, Host and target untouched, and the connection stays up.
func TestHTTPFrontKeepAliveMixesLauncherAndTmuxToGo(t *testing.T) {
	u := newUpstream(t, func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		fmt.Fprintf(w, "tmuxtogo %s %s %d", r.Method, r.URL.Path, len(b))
	})
	s, addr, _ := frontFor(t, u)
	c, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	br := bufio.NewReader(c)
	host := "Host: " + addr + "\r\nX-TmuxToGo-Launch-Token: " + testPageToken + "\r\n"

	steps := []struct{ raw, want string }{
		{"GET /index.html HTTP/1.1\r\n" + host + "\r\n", "tmuxtogo GET /index.html 0"},
		{"GET /_launcher/services HTTP/1.1\r\n" + host + "\r\n", `"name":"grafana"`},
		{"GET /js/a.js?v=1%2F2 HTTP/1.1\r\n" + host + "\r\n", "tmuxtogo GET /js/a.js 0"},
		{"GET /_launcher/ HTTP/1.1\r\n" + host + "\r\n", `{"launcher":true}`},
		{"POST /api HTTP/1.1\r\n" + host + "Content-Length: 5\r\n\r\nhello", "tmuxtogo POST /api 5"},
		{"GET /_launcher/nothing HTTP/1.1\r\n" + host + "\r\n", "404"},
		{"POST /_launcher/services HTTP/1.1\r\n" + host + "Content-Length: 3\r\n\r\nabc", `"name":"grafana"`},
		{"GET /last HTTP/1.1\r\n" + host + "\r\n", "tmuxtogo GET /last 0"},
	}
	for i, st := range steps {
		resp, body := roundTrip(t, c, br, st.raw)
		got := body
		if st.want == "404" {
			got = fmt.Sprint(resp.StatusCode)
		}
		if !strings.Contains(got, st.want) {
			t.Fatalf("step %d: got %d %q, want %q", i, resp.StatusCode, body, st.want)
		}
		if resp.Close {
			t.Fatalf("step %d: the front closed a keep-alive connection", i)
		}
	}
	if n := u.conns.Load(); n != 1 {
		t.Fatalf("tmuxtogo saw %d connections for one browser connection, want 1", n)
	}
	want := []string{
		"GET /index.html " + addr, "GET /js/a.js?v=1%2F2 " + addr,
		"POST /api " + addr, "GET /last " + addr,
	}
	if got := u.requests(); strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("tmuxtogo saw %q, want %q", got, want)
	}
	// Only tmuxtogo's four exchanges are the browser's traffic.
	waitFor(t, func() bool { return s.traffic.snap().requests == 4 })
}

// The ladder's listener check connects and closes without a byte: it neither
// knocks nor reaches tmuxtogo. A launcher request does not knock either; the
// first request for tmuxtogo does.
func TestHTTPFrontKnocksOnlyForTmuxToGo(t *testing.T) {
	u := newUpstream(t, func(w http.ResponseWriter, r *http.Request) {})
	s, addr, ended := frontFor(t, u)

	c, _ := net.Dial("tcp", addr)
	c.Close()
	waitFor(t, func() bool { return ended.Load() == 1 })

	c, _ = net.Dial("tcp", addr)
	defer c.Close()
	br := bufio.NewReader(c)
	roundTrip(t, c, br, "GET /_launcher/services?t="+testPageToken+" HTTP/1.1\r\nHost: "+addr+"\r\n\r\n")
	if len(s.kick) != 0 || u.conns.Load() != 0 {
		t.Fatalf("knocks %d, tmuxtogo connections %d before any tmuxtogo request", len(s.kick), u.conns.Load())
	}
	roundTrip(t, c, br, "GET / HTTP/1.1\r\nHost: x\r\n\r\n")
	roundTrip(t, c, br, "GET / HTTP/1.1\r\nHost: x\r\n\r\n")
	if len(s.kick) != 1 {
		t.Fatalf("knocks %d after two tmuxtogo requests on one connection, want 1", len(s.kick))
	}
}

// A WebSocket handshake turns the connection into a byte pipe after the 101:
// tmuxtogo can speak first, and the browser's frames reach it unchanged.
func TestHTTPFrontWebSocketUpgradePassesThrough(t *testing.T) {
	gotKey := make(chan string, 1)
	u := newUpstream(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Upgrade") != "websocket" {
			io.WriteString(w, "plain")
			return
		}
		gotKey <- r.Header.Get("Sec-WebSocket-Key") + " " + r.Header.Get("Origin")
		conn, rw, err := w.(http.Hijacker).Hijack()
		if err != nil {
			return
		}
		defer conn.Close()
		rw.WriteString("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: abc\r\n\r\npush;")
		rw.Flush()
		buf := make([]byte, 64)
		for {
			n, err := rw.Read(buf)
			if err != nil {
				return
			}
			conn.Write(bytes.ToUpper(buf[:n]))
		}
	})
	_, addr, ended := frontFor(t, u)
	c, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	br := bufio.NewReader(c)
	if _, body := roundTrip(t, c, br, "GET / HTTP/1.1\r\nHost: x\r\n\r\n"); body != "plain" {
		t.Fatalf("plain request before the upgrade: %q", body)
	}
	if _, body := roundTrip(t, c, br, "GET /_launcher/ HTTP/1.1\r\nHost: x\r\n\r\n"); !strings.Contains(body, "launcher") {
		t.Fatalf("launcher request before the upgrade: %q", body)
	}
	io.WriteString(c, "GET /ws HTTP/1.1\r\nHost: x\r\nOrigin: http://127.0.0.1:8090\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: k123\r\nSec-WebSocket-Version: 13\r\n\r\n")
	resp, err := http.ReadResponse(br, nil)
	if err != nil || resp.StatusCode != http.StatusSwitchingProtocols {
		t.Fatalf("handshake: %v %v", resp, err)
	}
	if k := <-gotKey; k != "k123 http://127.0.0.1:8090" {
		t.Fatalf("tmuxtogo saw key and origin %q", k)
	}
	// tmuxtogo speaks first, before the browser sends a byte.
	push := make([]byte, 5)
	if _, err := io.ReadFull(br, push); err != nil || string(push) != "push;" {
		t.Fatalf("server push after the 101: %q %v", push, err)
	}
	for _, m := range []string{"hello", "/_launcher/ GET x"} {
		io.WriteString(c, m)
		got := make([]byte, len(m))
		if _, err := io.ReadFull(br, got); err != nil || string(got) != strings.ToUpper(m) {
			t.Fatalf("echo of %q: %q %v", m, got, err)
		}
	}
	c.Close()
	waitFor(t, func() bool { return ended.Load() == 1 })
}

// Large bodies stream both ways, with Content-Length and chunked, and the
// connection carries on after them.
func TestHTTPFrontLargeBodies(t *testing.T) {
	const big = 8 << 20
	download := make([]byte, 2*big)
	for i := range download {
		download[i] = byte(i*7 + i>>11)
	}
	downSum := sha256.Sum256(download)
	u := newUpstream(t, func(w http.ResponseWriter, r *http.Request) {
		h := sha256.New()
		n, _ := io.Copy(h, r.Body)
		if r.URL.Path == "/download" {
			// Streamed, no Content-Length: chunked down.
			for off := 0; off < len(download); off += 64 << 10 {
				w.Write(download[off : off+64<<10])
			}
			return
		}
		fmt.Fprintf(w, "%d %s", n, hex.EncodeToString(h.Sum(nil)))
	})
	_, addr, _ := frontFor(t, u)
	c, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	br := bufio.NewReader(c)
	payload := bytes.Repeat([]byte("0123456789abcdef"), big/16)
	sum := sha256.Sum256(payload)
	want := fmt.Sprintf("%d %s", big, hex.EncodeToString(sum[:]))

	// Content-Length upload.
	_ = c.SetDeadline(time.Now().Add(20 * time.Second))
	go func() {
		io.WriteString(c, fmt.Sprintf("POST /upload HTTP/1.1\r\nHost: x\r\nContent-Length: %d\r\n\r\n", big))
		c.Write(payload)
	}()
	resp, err := http.ReadResponse(br, nil)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(resp.Body)
	if string(b) != want {
		t.Fatalf("upload: %q, want %q", b, want)
	}
	// Chunked upload.
	go func() {
		io.WriteString(c, "POST /upload HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n")
		for off := 0; off < len(payload); off += 1 << 20 {
			fmt.Fprintf(c, "%x\r\n", 1<<20)
			c.Write(payload[off : off+1<<20])
			io.WriteString(c, "\r\n")
		}
		io.WriteString(c, "0\r\n\r\n")
	}()
	resp, err = http.ReadResponse(br, nil)
	if err != nil {
		t.Fatal(err)
	}
	b, _ = io.ReadAll(resp.Body)
	if string(b) != want {
		t.Fatalf("chunked upload: %q, want %q", b, want)
	}
	// Download.
	io.WriteString(c, "GET /download HTTP/1.1\r\nHost: x\r\n\r\n")
	resp, err = http.ReadResponse(br, nil)
	if err != nil {
		t.Fatal(err)
	}
	h := sha256.New()
	n, err := io.Copy(h, resp.Body)
	if err != nil || n != 2*big || !bytes.Equal(h.Sum(nil), downSum[:]) {
		t.Fatalf("download: %d bytes, %v, content intact %v", n, err, bytes.Equal(h.Sum(nil), downSum[:]))
	}
	if _, body := roundTrip(t, c, br, "GET /_launcher/ HTTP/1.1\r\nHost: x\r\n\r\n"); !strings.Contains(body, "launcher") {
		t.Fatalf("after the large bodies: %q", body)
	}
}

// A browser that goes away mid-request is let go of: mid-head, mid-body, and
// while tmuxtogo is still working on the answer (tmuxtogo hears the close).
func TestHTTPFrontClientClosesMidRequest(t *testing.T) {
	bodyErr := make(chan error, 1)
	gone := make(chan struct{}, 1)
	u := newUpstream(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/body":
			_, err := io.ReadAll(r.Body)
			bodyErr <- err
		case "/slow":
			select {
			case <-r.Context().Done():
				gone <- struct{}{}
			case <-time.After(10 * time.Second):
			}
		}
	})
	_, addr, ended := frontFor(t, u)

	for i, raw := range []string{
		"GET /half-a-he", // mid-head
		"POST /body HTTP/1.1\r\nHost: x\r\nContent-Length: 1000\r\n\r\nonly-a-bit", // mid-body
		"GET /slow HTTP/1.1\r\nHost: x\r\n\r\n",                                    // awaiting the answer
	} {
		c, err := net.Dial("tcp", addr)
		if err != nil {
			t.Fatal(err)
		}
		io.WriteString(c, raw)
		time.Sleep(100 * time.Millisecond) // let the request get under way
		c.Close()
		waitFor(t, func() bool { return ended.Load() == int32(i+1) })
	}
	select {
	case err := <-bodyErr:
		if err == nil {
			t.Fatal("tmuxtogo read a whole body the browser never sent")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("tmuxtogo's body read never ended")
	}
	select {
	case <-gone:
	case <-time.After(3 * time.Second):
		t.Fatal("tmuxtogo never heard that the browser went away")
	}
}

// oneShotUpstream answers one request per connection, then hangs up without
// saying so (an idle upstream that dies). It counts connections and requests.
func oneShotUpstream(t *testing.T) (port int, accepts, reqs *atomic.Int32) {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	accepts, reqs = new(atomic.Int32), new(atomic.Int32)
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			n := accepts.Add(1)
			go func() {
				defer c.Close()
				req, err := http.ReadRequest(bufio.NewReader(c))
				if err != nil {
					return
				}
				reqs.Add(1)
				body := fmt.Sprintf("conn %d %s", n, req.URL.Path)
				fmt.Fprintf(c, "HTTP/1.1 200 OK\r\nContent-Length: %d\r\n\r\n%s", len(body), body)
			}()
		}
	}()
	return l.Addr().(*net.TCPAddr).Port, accepts, reqs
}

// An upstream connection that hangs up while idle hangs up the browser's
// connection too (a half-close, as the byte pipe did): the browser's own retry
// then opens a fresh connection, and nothing is ever sent twice by the front.
func TestHTTPFrontPassesAnIdleUpstreamsHangUpOn(t *testing.T) {
	port, accepts, reqs := oneShotUpstream(t)
	s := &supervisor{}
	s.cur.Store(&liveAttempt{dialTo(port)})
	addr, ended := startHTTPFront(t, s)
	c, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	br := bufio.NewReader(c)
	if _, b := roundTrip(t, c, br, "GET /one HTTP/1.1\r\nHost: x\r\n\r\n"); b != "conn 1 /one" {
		t.Fatalf("first: %q", b)
	}
	_ = c.SetDeadline(time.Now().Add(5 * time.Second))
	if _, err := br.ReadByte(); !errors.Is(err, io.EOF) {
		t.Fatalf("the browser did not see tmuxtogo's hang-up: %v", err)
	}
	c.Close()
	waitFor(t, func() bool { return ended.Load() == 1 })
	if a, r := accepts.Load(), reqs.Load(); a != 1 || r != 1 {
		t.Fatalf("%d upstream connections, %d requests read, want 1 and 1", a, r)
	}
}

// Every byte tmuxtogo gets is the browser's: header case, order, a missing
// Host, odd spacing and chunk extensions are passed on untouched, and so is
// every byte back.
func TestHTTPFrontPassesTmuxToGoBytesUnchanged(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	got := make(chan []byte, 1)
	answer := "HTTP/1.1 200 OK\r\nx-odd-case:  1\r\nContent-Length: 2\r\n\r\nok"
	reqs := "GET /a HTTP/1.1\r\nhost: 127.0.0.1\r\nX-lower:   spaced \r\n\r\n" +
		"POST /b HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n3;ext=1\r\nabc\r\n0\r\nTrailer-X: y\r\n\r\n"
	go func() {
		c, err := l.Accept()
		if err != nil {
			return
		}
		defer c.Close()
		var all []byte
		buf := make([]byte, 4096)
		for len(all) < len(reqs) {
			n, err := c.Read(buf)
			all = append(all, buf[:n]...)
			if err != nil {
				break
			}
		}
		io.WriteString(c, answer)
		io.WriteString(c, answer)
		got <- all
	}()
	s := &supervisor{kick: make(chan struct{}, 8)}
	s.cur.Store(&liveAttempt{dialTo(l.Addr().(*net.TCPAddr).Port)})
	addr, _ := startHTTPFront(t, s)
	c, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	_ = c.SetDeadline(time.Now().Add(5 * time.Second))
	io.WriteString(c, reqs)
	back := make([]byte, 2*len(answer))
	if _, err := io.ReadFull(c, back); err != nil || string(back) != answer+answer {
		t.Fatalf("back %q %v", back, err)
	}
	if b := <-got; string(b) != reqs {
		t.Fatalf("tmuxtogo got %q, want %q", b, reqs)
	}
}

// The launcher answers only requests that name it on 127.0.0.1 or localhost
// at the front's port (DNS rebinding), and, when it has a page socket token,
// carry it; a refused request is a 403 that never reaches tmuxtogo.
func TestHTTPFrontLauncherChecksHostAndSignIn(t *testing.T) {
	u := newUpstream(t, func(w http.ResponseWriter, r *http.Request) {})
	s, addr, _ := frontFor(t, u)
	s.launchToken = ""
	s.pages = &pageHub{token: testPageToken}
	_, port, _ := net.SplitHostPort(addr)
	cases := []struct {
		raw  string
		want int
	}{
		{"GET /_launcher/services HTTP/1.1\r\nHost: evil.example:" + port + "\r\n\r\n", 403},
		{"GET /_launcher/services HTTP/1.1\r\nHost: 127.0.0.1:1\r\n\r\n", 403},
		{"GET /_launcher/services HTTP/1.1\r\nHost: " + addr + "\r\n\r\n", 403},
		{"GET /_launcher/services?t=wrong HTTP/1.1\r\nHost: " + addr + "\r\n\r\n", 403},
		{"GET /_launcher/services?t=" + testPageToken + " HTTP/1.1\r\nHost: " + addr + "\r\n\r\n", 200},
		{"GET /_launcher/services HTTP/1.1\r\nHost: localhost:" + port + "\r\nX-TmuxToGo-Launch-Token: " + testPageToken + "\r\n\r\n", 200},
	}
	c, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	br := bufio.NewReader(c)
	for i, tc := range cases {
		if resp, body := roundTrip(t, c, br, tc.raw); resp.StatusCode != tc.want {
			t.Fatalf("case %d: %d %q, want %d", i, resp.StatusCode, body, tc.want)
		}
	}
	if n := u.conns.Load(); n != 0 {
		t.Fatalf("tmuxtogo saw %d connections", n)
	}
}

// The phone's launcher has no page hub, and still needs the token (item 106
// security): what another app or a website sends to 127.0.0.1 — right Host,
// no token, a wrong one, one off by a byte, a longer one — is refused; a
// launcher without a token refuses everything (fail closed).
func TestHTTPFrontLauncherNeedsTheTokenWithoutPageHub(t *testing.T) {
	u := newUpstream(t, func(w http.ResponseWriter, r *http.Request) {})
	s, addr, _ := frontFor(t, u)
	if s.pages != nil {
		t.Fatal("this test is about a launcher without a page hub")
	}
	off := testPageToken[:len(testPageToken)-1] + "x"
	for i, tc := range []struct {
		target, header string
		want           int
	}{
		{"/_launcher/services", "", 403},
		{"/_launcher/", "", 403},
		{"/_launcher/services/detect", "", 403},
		{"/_launcher/services?t=", "", 403},
		{"/_launcher/services?t=" + off, "", 403},
		{"/_launcher/services?t=" + testPageToken + "x", "", 403},
		{"/_launcher/services", "X-TmuxToGo-Launch-Token: " + off + "\r\n", 403},
		{"/_launcher/services?t=" + testPageToken, "", 200},
		{"/_launcher/", "X-TmuxToGo-Launch-Token: " + testPageToken + "\r\n", 200},
	} {
		c, err := net.Dial("tcp", addr)
		if err != nil {
			t.Fatal(err)
		}
		resp, body := roundTrip(t, c, bufio.NewReader(c), "GET "+tc.target+" HTTP/1.1\r\nHost: "+addr+"\r\n"+tc.header+"\r\n")
		c.Close()
		if resp.StatusCode != tc.want {
			t.Fatalf("case %d %s: %d %q, want %d", i, tc.target, resp.StatusCode, body, tc.want)
		}
	}
	s.launchToken = ""
	addr2, _ := startHTTPFront(t, s)
	c, _ := net.Dial("tcp", addr2)
	defer c.Close()
	if resp, _ := roundTrip(t, c, bufio.NewReader(c), "GET /_launcher/services?t= HTTP/1.1\r\nHost: "+addr2+"\r\n\r\n"); resp.StatusCode != 403 {
		t.Fatalf("no token configured: %d, want 403", resp.StatusCode)
	}
}

func TestTokenEqual(t *testing.T) {
	for _, tc := range []struct {
		got, want string
		ok        bool
	}{{"a", "a", true}, {"", "", false}, {"a", "", false}, {"", "a", false}, {"ab", "a", false}, {"b", "a", false}} {
		if tokenEqual(tc.got, tc.want) != tc.ok {
			t.Errorf("tokenEqual(%q, %q) != %v", tc.got, tc.want, tc.ok)
		}
	}
}

func TestJudgeHead(t *testing.T) {
	for in, want := range map[string]headVerdict{
		"G":                     verdictMore,
		"GET":                   verdictMore,
		"GET /":                 verdictMore,
		"GET /_launch":          verdictMore,
		"GET /_launcher":        verdictMore,
		"GET /_launcher/":       verdictLauncher,
		"GET /_launcher?x":      verdictLauncher,
		"GET /_launcher ":       verdictLauncher,
		"GET /_launchers":       verdictTmuxToGo,
		"GET /t":                verdictTmuxToGo,
		"GET /tmux/x/__lau":     verdictTmuxToGo,
		"POST /_launcher/x":     verdictLauncher,
		"GETGETGETGETGETGETGET": verdictTmuxToGo,
		"GET\r\n":               verdictTmuxToGo,
	} {
		if got := judgeHead([]byte(in)); got != want {
			t.Errorf("judgeHead(%q) = %d, want %d", in, got, want)
		}
	}
}

// Bytes that are not an HTTP/1 request are piped as they always were.
func TestHTTPFrontPipesNonHTTP(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	go func() {
		c, err := l.Accept()
		if err != nil {
			return
		}
		defer c.Close()
		io.Copy(c, c)
	}()
	s := &supervisor{}
	s.cur.Store(&liveAttempt{dialTo(l.Addr().(*net.TCPAddr).Port)})
	addr, _ := startHTTPFront(t, s)
	c, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	_ = c.SetDeadline(time.Now().Add(3 * time.Second))
	io.WriteString(c, "\x16\x03\x01hello")
	got := make([]byte, 8)
	if _, err := io.ReadFull(c, got); err != nil || string(got) != "\x16\x03\x01hello" {
		t.Fatalf("echo %q %v", got, err)
	}
}

func TestLooksLikeHTTP(t *testing.T) {
	for in, want := range map[string]bool{
		"GET / HTTP/1.1": true, "POST": true, "G": true, "OPTIONS *": true,
		"PRI * HTTP/2.0\r\n": false, "\x16\x03\x01": false, " GET": false, "get /": false, "": false,
	} {
		if got := looksLikeHTTP([]byte(in)); got != want {
			t.Errorf("looksLikeHTTP(%q) = %v", in, got)
		}
	}
}

// An adopted launcher hands its minted token to the page it served, with no
// fragment (the installed Chrome app drops one): only a same-origin fetch of
// the page itself gets it. A website, another service's page on 127.0.0.1, a
// script tag, a foreign Host, a missing header all do not.
func TestHTTPFrontHandoffGivesTheTokenOnlyToThePage(t *testing.T) {
	u := newUpstream(t, func(w http.ResponseWriter, r *http.Request) {})
	s, addr, _ := frontFor(t, u)
	s.handoff = true
	_, port, _ := net.SplitHostPort(addr)
	own := "GET /_launcher/handoff HTTP/1.1\r\nHost: " + addr + "\r\nSec-Fetch-Site: same-origin\r\nSec-Fetch-Dest: empty\r\nX-TmuxToGo-Handoff: 1\r\n"
	cases := []struct {
		name, raw string
		want      int
	}{
		{"the page", own + "\r\n", 200},
		{"the page with its own Origin", own + "Origin: http://" + addr + "\r\n\r\n", 200},
		{"foreign Host (rebinding)", strings.Replace(own, "Host: "+addr, "Host: evil.example:"+port, 1) + "\r\n", 403},
		{"website", strings.Replace(own, "same-origin", "cross-site", 1) + "\r\n", 403},
		{"another port's page", strings.Replace(own, "same-origin", "same-site", 1) + "\r\n", 403},
		{"script tag", strings.Replace(own, "Dest: empty", "Dest: script", 1) + "\r\n", 403},
		{"no Sec-Fetch (plain client)", "GET /_launcher/handoff HTTP/1.1\r\nHost: " + addr + "\r\nX-TmuxToGo-Handoff: 1\r\n\r\n", 403},
		{"no handoff header", strings.Replace(own, "X-TmuxToGo-Handoff: 1\r\n", "", 1) + "\r\n", 403},
		{"foreign Origin", own + "Origin: http://evil.example\r\n\r\n", 403},
	}
	c, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	br := bufio.NewReader(c)
	for _, tc := range cases {
		raw := strings.Replace(tc.raw, `\r\n`, "\r\n", -1)
		resp, body := roundTrip(t, c, br, raw)
		if resp.StatusCode != tc.want {
			t.Fatalf("%s: %d %q, want %d", tc.name, resp.StatusCode, body, tc.want)
		}
		if tc.want == 200 {
			if !strings.Contains(body, testPageToken) {
				t.Fatalf("%s: body %q lacks the token", tc.name, body)
			}
			// The Chrome app path: no fragment, the handed token opens the services.
			r2, b2 := roundTrip(t, c, br, "GET /_launcher/services?t="+testPageToken+" HTTP/1.1\r\nHost: "+addr+"\r\n\r\n")
			if r2.StatusCode != 200 {
				t.Fatalf("services with the handed token: %d %q", r2.StatusCode, b2)
			}
		} else if strings.Contains(body, testPageToken) {
			t.Fatalf("%s: refusal leaked the token", tc.name)
		}
	}
	// Without a minted token (the launch-key route, or the front-end's own) there is no handoff at all.
	s.handoff = false
	if resp, _ := roundTrip(t, c, br, own+"\r\n"); resp.StatusCode != 403 {
		t.Fatalf("handoff off: %d", resp.StatusCode)
	}
}
