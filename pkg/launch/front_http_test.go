package launch

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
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

// upstream is webtmux behind the forward: an http.Server that counts its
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
	s := &supervisor{kick: make(chan struct{}, 8)}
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

// One keep-alive connection carries webtmux requests and launcher requests in
// any order: the launcher answers its own, webtmux gets the rest over one
// upstream connection, Host and target untouched, and the connection stays up.
func TestHTTPFrontKeepAliveMixesLauncherAndWebtmux(t *testing.T) {
	u := newUpstream(t, func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		fmt.Fprintf(w, "webtmux %s %s %d", r.Method, r.URL.Path, len(b))
	})
	s, addr, _ := frontFor(t, u)
	c, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	br := bufio.NewReader(c)
	host := "Host: 127.0.0.1:8090\r\n"

	steps := []struct{ raw, want string }{
		{"GET /index.html HTTP/1.1\r\n" + host + "\r\n", "webtmux GET /index.html 0"},
		{"GET /_launcher/services HTTP/1.1\r\n" + host + "\r\n", `"name":"grafana"`},
		{"GET /js/a.js?v=1%2F2 HTTP/1.1\r\n" + host + "\r\n", "webtmux GET /js/a.js 0"},
		{"GET /_launcher/ HTTP/1.1\r\n" + host + "\r\n", `{"launcher":true}`},
		{"POST /api HTTP/1.1\r\n" + host + "Content-Length: 5\r\n\r\nhello", "webtmux POST /api 5"},
		{"GET /_launcher/nothing HTTP/1.1\r\n" + host + "\r\n", "404"},
		{"POST /_launcher/services HTTP/1.1\r\n" + host + "Content-Length: 3\r\n\r\nabc", `"name":"grafana"`},
		{"GET /last HTTP/1.1\r\n" + host + "\r\n", "webtmux GET /last 0"},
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
		t.Fatalf("webtmux saw %d connections for one browser connection, want 1", n)
	}
	want := []string{
		"GET /index.html 127.0.0.1:8090", "GET /js/a.js?v=1%2F2 127.0.0.1:8090",
		"POST /api 127.0.0.1:8090", "GET /last 127.0.0.1:8090",
	}
	if got := u.requests(); strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("webtmux saw %q, want %q", got, want)
	}
	// Only webtmux's four exchanges are the browser's traffic.
	waitFor(t, func() bool { return s.traffic.snap().requests == 4 })
}

// The ladder's listener check connects and closes without a byte: it neither
// knocks nor reaches webtmux. A launcher request does not knock either; the
// first request for webtmux does.
func TestHTTPFrontKnocksOnlyForWebtmux(t *testing.T) {
	u := newUpstream(t, func(w http.ResponseWriter, r *http.Request) {})
	s, addr, ended := frontFor(t, u)

	c, _ := net.Dial("tcp", addr)
	c.Close()
	waitFor(t, func() bool { return ended.Load() == 1 })

	c, _ = net.Dial("tcp", addr)
	defer c.Close()
	br := bufio.NewReader(c)
	roundTrip(t, c, br, "GET /_launcher/services HTTP/1.1\r\nHost: x\r\n\r\n")
	if len(s.kick) != 0 || u.conns.Load() != 0 {
		t.Fatalf("knocks %d, webtmux connections %d before any webtmux request", len(s.kick), u.conns.Load())
	}
	roundTrip(t, c, br, "GET / HTTP/1.1\r\nHost: x\r\n\r\n")
	roundTrip(t, c, br, "GET / HTTP/1.1\r\nHost: x\r\n\r\n")
	if len(s.kick) != 1 {
		t.Fatalf("knocks %d after two webtmux requests on one connection, want 1", len(s.kick))
	}
}

// A WebSocket handshake turns the connection into a byte pipe after the 101:
// webtmux can speak first, and the browser's frames reach it unchanged.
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
		t.Fatalf("webtmux saw key and origin %q", k)
	}
	// webtmux speaks first, before the browser sends a byte.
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
// while webtmux is still working on the answer (webtmux hears the close).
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
			t.Fatal("webtmux read a whole body the browser never sent")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("webtmux's body read never ended")
	}
	select {
	case <-gone:
	case <-time.After(3 * time.Second):
		t.Fatal("webtmux never heard that the browser went away")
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

// A bodyless POST on an upstream that died while idle is not sent again (it
// could act twice): the browser connection closes with no answer.
func TestHTTPFrontDoesNotReplayAPost(t *testing.T) {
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
	time.Sleep(100 * time.Millisecond) // the upstream's close lands
	_ = c.SetDeadline(time.Now().Add(5 * time.Second))
	io.WriteString(c, "POST /act HTTP/1.1\r\nHost: x\r\nContent-Length: 0\r\n\r\n")
	if resp, err := http.ReadResponse(br, nil); err == nil {
		t.Fatalf("a POST on a dead upstream got an answer: %d", resp.StatusCode)
	}
	waitFor(t, func() bool { return ended.Load() == 1 })
	if a, r := accepts.Load(), reqs.Load(); a != 1 || r != 1 {
		t.Fatalf("the POST was sent again: %d upstream connections, %d requests read", a, r)
	}
}

// An upstream connection that died while idle is replaced: the next GET (no
// body) is sent again on a fresh one and answered.
func TestHTTPFrontReplaysOnADeadIdleUpstream(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	var accepts atomic.Int32
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			n := accepts.Add(1)
			go func() { // answers one request per connection, then hangs up without saying so
				defer c.Close()
				req, err := http.ReadRequest(bufio.NewReader(c))
				if err != nil {
					return
				}
				body := fmt.Sprintf("conn %d %s", n, req.URL.Path)
				fmt.Fprintf(c, "HTTP/1.1 200 OK\r\nContent-Length: %d\r\n\r\n%s", len(body), body)
			}()
		}
	}()
	s := &supervisor{}
	s.cur.Store(&liveAttempt{dialTo(l.Addr().(*net.TCPAddr).Port)})
	addr, _ := startHTTPFront(t, s)
	c, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	br := bufio.NewReader(c)
	if _, b := roundTrip(t, c, br, "GET /one HTTP/1.1\r\nHost: x\r\n\r\n"); b != "conn 1 /one" {
		t.Fatalf("first: %q", b)
	}
	time.Sleep(100 * time.Millisecond) // the upstream's close lands
	if _, b := roundTrip(t, c, br, "GET /two HTTP/1.1\r\nHost: x\r\n\r\n"); b != "conn 2 /two" {
		t.Fatalf("second: %q", b)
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
