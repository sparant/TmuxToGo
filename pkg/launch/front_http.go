package launch

// The front speaks HTTP (item 106).
//
// The page asks the launcher things — is there a launcher, which services does
// it carry (/_launcher/services, /_launcher/services/detect) — on whatever
// connection the browser picks, and browsers keep connections alive: the
// question can be the tenth request of a connection that began as webtmux
// traffic. A byte pipe could only answer a connection's first request. So each
// browser connection is read request by request:
//
//   - a request for /_launcher/... is answered here, on that connection, which
//     stays open for the next request;
//   - any other request goes to webtmux over this browser connection's own
//     upstream connection (dialled on its first such request, held up to
//     frontHold while the tunnel comes back, as before), and its response
//     comes back the same way;
//   - a response 101 Switching Protocols (the WebSocket handshake) turns the
//     connection into the byte pipe it always was, both ways, until either
//     side closes.
//
// Why a loop over net/http's parsers and not httputil.ReverseProxy:
// ReverseProxy needs an http.Server in front and an http.Transport behind. The
// Transport pools upstream connections across browser connections and dials
// on its own schedule; the launcher relies on one upstream connection per
// browser connection (the traffic report's per-connection parsers and ids, the
// hold while the tunnel comes back, the knock that health-checks the forward,
// a browser's close reaching webtmux as a close). The Server rewrites what it
// relays (its own Date, re-chunking, 400s and timeouts of its own) and answers
// the WebSocket handshake through Hijack. Restoring the one-to-one mapping
// would take a Transport per connection, more machinery than this loop. The
// parsing and framing are still the standard library's: http.ReadRequest,
// Request.Write, http.ReadResponse, Response.Write. Nothing here splits HTTP
// by hand.
//
// What is kept from the byte pipe: Host, Origin, cookies and the request
// target reach webtmux as the browser sent them (the target byte for byte);
// the launcher acts on a connection only after its first byte (the ladder's
// listener check connects and closes without one); the first request for
// webtmux knocks (kickNow), a /_launcher/ request does not; the traffic report
// counts webtmux's requests and responses only; a browser's half-close reaches
// webtmux as a half-close. A connection whose first bytes are not an HTTP/1
// request line is piped as before.
//
// What the parsers normalise: header names are canonicalised (Sec-Websocket-Key),
// framing headers are rewritten by Response.Write/Request.Write (a POST's
// empty answer may gain Content-Length: 0), and an Expect: 100-continue is
// answered here (no browser sends one; curl does).

import (
	"bufio"
	"crypto/subtle"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync"
)

const (
	// launcherPrefix is the launcher's own path space on the front.
	launcherPrefix = "/_launcher/"
	// presencePath answers {"launcher":true}: the page's "is there a launcher".
	presencePath = launcherPrefix
	// maxRequestHead bounds one request head (net/http's default is 1 MiB).
	maxRequestHead = 1 << 20
	// maxLauncherBody is the most of a /_launcher/ request body read and
	// dropped to keep the connection; more, and the connection closes.
	maxLauncherBody = 64 << 10
)

// launcherPath says whether p is the launcher's own.
func launcherPath(p string) bool {
	return p == "/_launcher" || strings.HasPrefix(p, launcherPrefix)
}

// looksLikeHTTP says whether head (the first bytes read) can start an HTTP/1
// request line: a method token of capitals, then a space. A short head is
// judged on what it has. An HTTP/2 preface is not HTTP/1.
func looksLikeHTTP(head []byte) bool {
	if bytes.HasPrefix(head, []byte("PRI * HTTP/2")) {
		return false
	}
	for i, b := range head {
		switch {
		case b == ' ':
			return i > 0
		case b < 'A' || b > 'Z' || i >= 20:
			return false
		}
	}
	return len(head) > 0
}

// launcherHandler answers /_launcher/...: presence here, the rest by
// frontHandler (services.go), else 404. port is the front port the browser
// reached. The same checks as the launcher socket's (pages.go allowed), minus
// Origin (a same-origin GET carries none): Host must name 127.0.0.1 or
// localhost on that port (DNS rebinding), and when the launcher has a page
// socket token, it must come as ?t= or the X-Webtmux-Launch-Token header
// (webtmux serves it to its own page in config.js).
func (s *supervisor) launcherHandler(port int) http.Handler {
	next := s.frontHandler
	token := ""
	if s.pages != nil {
		token = s.pages.token
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if why := launcherAllowed(r, port, token); why != "" {
			http.Error(w, "launcher request refused ("+why+")", http.StatusForbidden)
			return
		}
		if r.URL.Path == presencePath || r.URL.Path == "/_launcher" {
			writeJSON(w, map[string]bool{"launcher": true})
			return
		}
		if next == nil {
			http.NotFound(w, r)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// launcherAllowed says why a /_launcher/ request is refused ("" when it is not).
func launcherAllowed(r *http.Request, port int, token string) string {
	okHost := false
	for _, a := range []string{fmt.Sprintf("127.0.0.1:%d", port), fmt.Sprintf("localhost:%d", port)} {
		okHost = okHost || strings.EqualFold(r.Host, a)
	}
	if !okHost {
		return "host"
	}
	if token != "" {
		got := r.URL.Query().Get("t")
		if got == "" {
			got = r.Header.Get("X-Webtmux-Launch-Token")
		}
		if subtle.ConstantTimeCompare([]byte(got), []byte(token)) != 1 {
			return "sign-in"
		}
	}
	return ""
}

// headLimit is an io.Reader under the browser's bufio.Reader that bounds a
// request head and nothing else (net/http's server does the same).
type headLimit struct {
	r      io.Reader
	n      int64
	capped bool
}

func (l *headLimit) Read(p []byte) (int, error) {
	if !l.capped {
		return l.r.Read(p)
	}
	if l.n <= 0 {
		return 0, errHeadTooBig
	}
	if int64(len(p)) > l.n {
		p = p[:l.n]
	}
	n, err := l.r.Read(p)
	l.n -= int64(n)
	return n, err
}

var errHeadTooBig = errors.New("request head too big")

// frontSession is one browser connection through the HTTP front.
type frontSession struct {
	s   *supervisor
	ctx context.Context
	c   net.Conn
	lim *headLimit
	br  *bufio.Reader // the browser's bytes
	raw *bufio.Writer // to the browser, not counted (the launcher's answers)
	cw  *bufio.Writer // to the browser, counted as webtmux's
	h   http.Handler

	counted *trafficConn
	up      net.Conn
	upBr    *bufio.Reader
	upW     *bufio.Writer // to webtmux, counted as the browser's
	upRead  countingReader
	served  int // responses read on up
}

// countingReader counts what it reads.
type countingReader struct {
	r io.Reader
	n int64
}

func (c *countingReader) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	c.n += int64(n)
	return n, err
}

// serveBrowser serves browser connection c, whose first bytes head were read.
func (s *supervisor) serveBrowser(ctx context.Context, c net.Conn, head []byte) {
	if !looksLikeHTTP(head) {
		s.kickNow()
		s.pipeFront(ctx, &prefixedConn{Conn: c, pre: head})
		return
	}
	defer c.Close()
	lim := &headLimit{r: &prefixedConn{Conn: c, pre: head}}
	f := &frontSession{
		s: s, ctx: ctx, c: c, lim: lim,
		br:  bufio.NewReaderSize(lim, 32<<10),
		raw: bufio.NewWriterSize(c, 32<<10),
		h:   s.launcherHandler(frontPort(c)),
	}
	f.counted = s.traffic.newConn()
	f.cw = bufio.NewWriterSize(trafficWriter{c, &s.traffic, f.counted, false}, 32<<10)
	defer f.dropUp()
	stop := context.AfterFunc(ctx, func() { c.Close() })
	defer stop()
	for {
		lim.capped, lim.n = true, maxRequestHead
		req, err := http.ReadRequest(f.br)
		lim.capped = false
		if err != nil {
			if !errors.Is(err, io.EOF) && !isNetErr(err) {
				// Bytes it cannot follow on a live connection: say so and close.
				code := http.StatusBadRequest
				if errors.Is(err, errHeadTooBig) {
					code = http.StatusRequestHeaderFieldsTooLarge
				}
				fmt.Fprintf(f.raw, "HTTP/1.1 %d %s\r\nConnection: close\r\nContent-Length: 0\r\n\r\n", code, http.StatusText(code))
				_ = f.raw.Flush()
			}
			return
		}
		req = req.WithContext(ctx)
		var keep bool
		if launcherPath(req.URL.Path) {
			keep = f.answerLauncher(req)
		} else {
			keep = f.proxy(req)
		}
		if !keep {
			return
		}
	}
}

// frontPort is the port c reached (the front's), 0 when unknown.
func frontPort(c net.Conn) int {
	if a, ok := c.LocalAddr().(*net.TCPAddr); ok {
		return a.Port
	}
	return 0
}

func isNetErr(err error) bool {
	var ne net.Error
	return errors.As(err, &ne) || errors.Is(err, net.ErrClosed) || errors.Is(err, io.ErrUnexpectedEOF)
}

// continue100 answers an Expect: 100-continue itself and drops the header, so
// neither side waits for the other.
func (f *frontSession) continue100(req *http.Request, w *bufio.Writer) {
	if !strings.EqualFold(req.Header.Get("Expect"), "100-continue") {
		return
	}
	req.Header.Del("Expect")
	if req.Body != http.NoBody {
		_, _ = io.WriteString(w, "HTTP/1.1 100 Continue\r\n\r\n")
		_ = w.Flush()
	}
}

// answerLauncher serves req with the launcher's handler and reports whether
// the connection stays open.
func (f *frontSession) answerLauncher(req *http.Request) bool {
	f.continue100(req, f.raw)
	rec := httptest.NewRecorder()
	f.h.ServeHTTP(rec, req)
	// Read what is left of the body so the next request starts where it should.
	n, _ := io.CopyN(io.Discard, req.Body, maxLauncherBody+1)
	clean := n <= maxLauncherBody && req.Body.Close() == nil
	resp := rec.Result()
	body := rec.Body.Bytes()
	resp.Body = io.NopCloser(bytes.NewReader(body))
	resp.ContentLength = int64(len(body))
	resp.Header.Set("Content-Length", strconv.Itoa(len(body)))
	resp.Request = req
	resp.Close = req.Close || !clean
	if resp.Close {
		resp.Header.Set("Connection", "close")
	}
	if err := resp.Write(f.raw); err != nil {
		return false
	}
	return f.raw.Flush() == nil && !resp.Close
}

// dial gets this connection an upstream connection to webtmux, knocking first
// (the forward is health-checked, a backoff is cut short).
func (f *frontSession) dial() bool {
	f.s.kickNow()
	up := f.s.dialForward(f.ctx)
	if up == nil {
		return false
	}
	f.up = up
	f.upRead = countingReader{r: up}
	f.upBr = bufio.NewReaderSize(&f.upRead, 32<<10)
	f.upW = bufio.NewWriterSize(trafficWriter{up, &f.s.traffic, f.counted, true}, 32<<10)
	f.served = 0
	return true
}

func (f *frontSession) dropUp() {
	if f.up != nil {
		f.up.Close()
		f.up = nil
	}
}

// flushingBody flushes w whenever reading on would wait for the network, so
// a streamed body reaches the other side as it comes, without a write per
// header line or chunk.
type flushingBody struct {
	io.ReadCloser
	src *bufio.Reader
	w   *bufio.Writer
}

// noReadFrom is a bufio.Writer without ReadFrom: Request.Write and
// Response.Write copy a body with io.Copy, and bufio.Writer.ReadFrom reads
// into its own buffer, which a flushingBody flushing that same writer from
// inside the Read would corrupt. It keeps WriteByte, so Request.Write adds no
// buffer of its own.
type noReadFrom struct{ w *bufio.Writer }

func (n noReadFrom) Write(p []byte) (int, error)       { return n.w.Write(p) }
func (n noReadFrom) WriteByte(c byte) error            { return n.w.WriteByte(c) }
func (n noReadFrom) WriteString(s string) (int, error) { return n.w.WriteString(s) }

func (b flushingBody) Read(p []byte) (int, error) {
	if b.src.Buffered() == 0 {
		if err := b.w.Flush(); err != nil {
			return 0, err
		}
	}
	return b.ReadCloser.Read(p)
}

// proxy sends req to webtmux and its response back; it reports whether the
// browser connection stays open.
func (f *frontSession) proxy(req *http.Request) bool {
	if f.up == nil && !f.dial() {
		return false // the tunnel did not come back within frontHold
	}
	f.continue100(req, f.cw)
	// The request target exactly as the browser wrote it.
	if !strings.HasPrefix(req.RequestURI, "//") && req.RequestURI != "*" {
		req.URL = &url.URL{Opaque: req.RequestURI}
	}
	if _, ok := req.Header["User-Agent"]; !ok {
		req.Header["User-Agent"] = []string{""} // Request.Write would add Go's
	}
	// Sent again on a fresh upstream only if it has no body and its method is
	// idempotent: a bodyless POST, PUT or DELETE could act twice.
	replayable := req.Body == http.NoBody &&
		(req.Method == http.MethodGet || req.Method == http.MethodHead || req.Method == http.MethodOptions)
	if req.Body != http.NoBody {
		req.Body = flushingBody{ReadCloser: req.Body, src: f.br, w: f.upW}
	}

	var resp *http.Response
	var watch chan error
	for try := 0; ; try++ {
		reused := f.served > 0
		before := f.upRead.n
		if err := req.Write(noReadFrom{f.upW}); err != nil {
			return false
		}
		if err := f.upW.Flush(); err != nil {
			if try == 0 && reused && replayable {
				f.dropUp()
				if f.dial() {
					continue
				}
			}
			return false
		}
		if watch == nil {
			watch = f.watchBrowser()
		}
		var err error
		resp, err = f.readFinal(req)
		if err == nil {
			break
		}
		// An upstream connection that died while idle (a tunnel bounce, an
		// idle timeout) took a request it never answered: send it again on a
		// fresh one, as net/http's Transport does — only GET, HEAD or OPTIONS
		// with no body, only once, only if nothing came back.
		if try == 0 && reused && replayable && f.upRead.n == before {
			f.dropUp()
			if f.dial() {
				continue
			}
		}
		return false
	}
	f.served++

	if resp.StatusCode == http.StatusSwitchingProtocols {
		if err := resp.Write(f.cw); err != nil || f.cw.Flush() != nil {
			return false
		}
		f.pipeUpgraded(watch)
		return false
	}
	resp.Body = flushingBody{ReadCloser: resp.Body, src: f.upBr, w: f.cw}
	err := resp.Write(noReadFrom{f.cw})
	if err == nil {
		err = f.cw.Flush()
	}
	resp.Body.Close()
	if err != nil {
		return false
	}
	if resp.Close {
		f.dropUp()
	}
	// The next request is read only once the watcher has let go of the
	// browser's reader; it returns when the browser sends again or closes.
	if <-watch != nil {
		return false
	}
	return !resp.Close && !req.Close
}

// readFinal reads webtmux's answer to req, passing interim 1xx answers (not
// 101) on to the browser.
func (f *frontSession) readFinal(req *http.Request) (*http.Response, error) {
	for {
		resp, err := http.ReadResponse(f.upBr, req)
		if err != nil {
			return nil, err
		}
		if resp.StatusCode >= 200 || resp.StatusCode == http.StatusSwitchingProtocols {
			return resp, nil
		}
		if err := resp.Write(f.cw); err != nil {
			return nil, err
		}
		if err := f.cw.Flush(); err != nil {
			return nil, err
		}
	}
}

// watchBrowser waits, while webtmux answers, for the browser to send again or
// close. A close is passed on to webtmux as a half-close at once, as the byte
// pipe did, so a request whose browser went away ends there too. Its result
// arrives once; until then the browser's reader is the watcher's.
func (f *frontSession) watchBrowser() chan error {
	ch := make(chan error, 1)
	up := f.up
	go func() {
		_, err := f.br.Peek(1)
		if err != nil {
			if hc, ok := up.(interface{ CloseWrite() error }); ok {
				_ = hc.CloseWrite()
			}
		}
		ch <- err
	}()
	return ch
}

// pipeUpgraded copies both ways after a 101, starting with what each side's
// reader already holds, counted as before.
func (f *frontSession) pipeUpgraded(watch chan error) {
	c, up := f.c, f.up
	var wg sync.WaitGroup
	wg.Add(2)
	go func() { // the browser to webtmux, once the watcher lets go
		defer wg.Done()
		if <-watch != nil {
			return // the watcher passed the close on already
		}
		if _, err := io.Copy(trafficWriter{up, &f.s.traffic, f.counted, true}, f.br); err != nil {
			c.Close()
			up.Close()
			return
		}
		halfClose(up)
	}()
	go func() { // webtmux to the browser
		defer wg.Done()
		if _, err := io.Copy(trafficWriter{c, &f.s.traffic, f.counted, false}, f.upBr); err != nil {
			c.Close()
			up.Close()
			return
		}
		halfClose(c)
	}()
	wg.Wait()
}

func halfClose(c net.Conn) {
	if hc, ok := c.(interface{ CloseWrite() error }); ok {
		_ = hc.CloseWrite()
	} else {
		c.Close()
	}
}
