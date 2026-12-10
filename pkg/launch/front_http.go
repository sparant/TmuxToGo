package launch

// The front answers the launcher's own requests (item 106).
//
// The page asks the launcher things — is there a launcher, which services does
// it carry (/_launcher/services, /_launcher/services/detect) — on whatever
// connection the browser picks, and browsers keep connections alive: the
// question can be the tenth request of a connection that began as tmuxtogo
// traffic. So a connection the front passes on (route: routePipe) is followed
// request by request, while its bytes still reach tmuxtogo exactly as they came:
//
//   - each request head is judged as it arrives. As soon as its first bytes
//     cannot start `<method> /_launcher`, it is tmuxtogo's: the connection's one
//     upstream connection is dialled (once, knocking, held up to frontHold as
//     before) and the head is passed on byte for byte as it is read, even a
//     line that stops short. Its body follows byte for byte, framed by its own
//     Content-Length or chunks (copied raw, chunk lines included);
//   - a /_launcher/ request is read whole and answered here, on the browser
//     connection, which stays open for the next request; nothing of it
//     reaches tmuxtogo;
//   - a request that asks for an upgrade (the WebSocket handshake), a head
//     this cannot parse, or one over maxRequestHead turns the rest of the
//     connection, browser to tmuxtogo, into the byte pipe it always was;
//   - tmuxtogo's side is a plain byte copy back to the browser, untouched and
//     unparsed, ended as the pipe ended it (a half-close passed on).
//
// Browsers send the next request on a connection only once the previous
// response has arrived (they do not pipeline), so a launcher answer never
// lands inside a tmuxtogo response; the two writers to the browser are
// serialised (wmu) all the same.
//
// What is kept from the byte pipe: every byte tmuxtogo gets or sends is the
// browser's or its own, unchanged (Host, Origin, cookies, header case,
// framing); the launcher acts on a connection only after its first byte (the
// ladder's listener check connects and closes without one); the first request
// for tmuxtogo knocks (kickNow), a /_launcher/ request does not; the traffic
// report counts tmuxtogo's bytes only; a close on either side reaches the other
// as a half-close. A connection whose first bytes are not an HTTP/1 request
// line is piped as before.

import (
	"bufio"
	"bytes"
	"context"
	"crypto/subtle"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"strconv"
	"strings"
	"sync"
)

const (
	// launcherPrefix is the launcher's own path space on the front.
	launcherPrefix = "/_launcher/"
	// launcherTarget is what a launcher request's target starts with.
	launcherTarget = "/_launcher"
	// presencePath answers {"launcher":true}: the page's "is there a launcher".
	presencePath = launcherPrefix
	// maxRequestHead bounds one request head (net/http's default is 1 MiB).
	maxRequestHead = 1 << 20
	// maxLauncherBody is the most of a /_launcher/ request body read and
	// dropped to keep the connection; more, and the connection closes.
	maxLauncherBody = 64 << 10
	// maxMethod bounds a request method token.
	maxMethod = 20
)

// launcherPath says whether p is the launcher's own.
func launcherPath(p string) bool {
	return p == launcherTarget || strings.HasPrefix(p, launcherPrefix)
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
		case b < 'A' || b > 'Z' || i >= maxMethod:
			return false
		}
	}
	return len(head) > 0
}

// headVerdict is whose a request is, judged from its first bytes.
type headVerdict int

const (
	verdictMore     headVerdict = iota // could still be either
	verdictTmuxToGo                     // cannot be the launcher's
	verdictLauncher                    // `<method> /_launcher` then `/`, `?` or a space
)

// judgeHead judges a request head read so far (leading blank lines dropped).
func judgeHead(b []byte) headVerdict {
	sp := bytes.IndexByte(b, ' ')
	if sp < 0 {
		if len(b) > maxMethod || bytes.ContainsAny(b, "\r\n") {
			return verdictTmuxToGo
		}
		return verdictMore
	}
	t := b[sp+1:]
	n := min(len(t), len(launcherTarget))
	if string(t[:n]) != launcherTarget[:n] {
		return verdictTmuxToGo
	}
	if len(t) <= len(launcherTarget) {
		return verdictMore
	}
	switch t[len(launcherTarget)] {
	case '/', '?', ' ':
		return verdictLauncher
	}
	return verdictTmuxToGo
}

// launcherHandler answers /_launcher/...: presence here, the rest by
// frontHandler (services.go), else 404. port is the front port the browser
// reached. The same checks as the launcher socket's (pages.go allowed), minus
// Origin (a same-origin GET carries none): Host must name 127.0.0.1 or
// localhost on that port (DNS rebinding), and the launch key's page socket
// token must come as ?t= or the X-TmuxToGo-Launch-Token header (tmuxtogo serves
// it to its own signed-in page in config.js). The token is required on the
// desktop and on the phone (item 106 security): another app on the phone, or a
// website in a browser, can send requests to 127.0.0.1 and passes the Host
// check, but cannot read the token. A launcher without one refuses every
// request (fail closed).
func (s *supervisor) launcherHandler(port int) http.Handler {
	next := s.frontHandler
	token := s.launchToken
	if token == "" && s.pages != nil {
		token = s.pages.token
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.handoff && r.URL.Path == handoffPath {
			if why := handoffAllowed(r, port); why != "" {
				http.Error(w, "launcher request refused ("+why+")", http.StatusForbidden)
				return
			}
			w.Header().Set("Cache-Control", "no-store")
			writeJSON(w, map[string]string{"token": token})
			return
		}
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

// handoffPath gives a page this front served the adopted launcher's token, so
// it needs no "#wlt=" fragment: the installed Chrome app opens its saved
// address and drops one. Only the page's own same-origin script may read it:
//   - Host names this front's port (DNS rebinding);
//   - Sec-Fetch-Site is same-origin and Sec-Fetch-Dest is empty (a fetch/XHR):
//     a website, or a page of another service on 127.0.0.1 (same-site, other
//     port), sends cross-site/same-site, and a <script src> has dest "script",
//     so neither can read the answer (a browser sets these, a page cannot);
//     a browser without them is refused (fail closed; the fragment still works);
//   - the X-TmuxToGo-Handoff header, which no cross-origin request may add
//     without a preflight this front never grants;
//   - Origin, when sent, is this front's own.
//
// A local process can forge those headers, and so read the token: it could
// already load the page itself, and an adopted tmuxtogo's page needs no more.
const handoffPath = launcherPrefix + "handoff"

func handoffAllowed(r *http.Request, port int) string {
	okHost := false
	for _, a := range []string{fmt.Sprintf("127.0.0.1:%d", port), fmt.Sprintf("localhost:%d", port)} {
		okHost = okHost || strings.EqualFold(r.Host, a)
	}
	switch {
	case !okHost:
		return "host"
	case r.Method != http.MethodGet:
		return "method"
	case r.Header.Get("Sec-Fetch-Site") != "same-origin" || r.Header.Get("Sec-Fetch-Dest") != "empty":
		return "not the page's own request"
	case r.Header.Get("X-TmuxToGo-Handoff") != "1":
		return "no handoff header"
	}
	if o := r.Header.Get("Origin"); o != "" && !strings.EqualFold(o, "http://"+r.Host) {
		return "origin"
	}
	return ""
}

// launcherAllowed says why a /_launcher/ request is refused ("" when it is
// not). The token compare is constant-time; an empty expected token refuses.
func launcherAllowed(r *http.Request, port int, token string) string {
	okHost := false
	for _, a := range []string{fmt.Sprintf("127.0.0.1:%d", port), fmt.Sprintf("localhost:%d", port)} {
		okHost = okHost || strings.EqualFold(r.Host, a)
	}
	if !okHost {
		return "host"
	}
	if token == "" {
		return "no sign-in key"
	}
	got := r.URL.Query().Get("t")
	if got == "" {
		got = r.Header.Get("X-TmuxToGo-Launch-Token")
	}
	if !tokenEqual(got, token) {
		return "sign-in"
	}
	return ""
}

// tokenEqual compares a presented secret with the expected one in constant
// time (for equal lengths; a length difference is not secret). Empty never
// matches.
func tokenEqual(got, want string) bool {
	return want != "" && subtle.ConstantTimeCompare([]byte(got), []byte(want)) == 1
}

// frontPort is the port c reached (the front's), 0 when unknown.
func frontPort(c net.Conn) int {
	if a, ok := c.LocalAddr().(*net.TCPAddr); ok {
		return a.Port
	}
	return 0
}

// frontSession is one browser connection through the front.
type frontSession struct {
	s   *supervisor
	ctx context.Context
	c   net.Conn
	br  *bufio.Reader // the browser's bytes
	h   http.Handler  // the launcher's answers

	wmu sync.Mutex // writes to the browser: launcher answers and tmuxtogo's copy

	upMu    sync.Mutex // guards up against the context's closer
	up      net.Conn
	upW     *bufio.Writer // to tmuxtogo, counted as the browser's
	upDone  chan struct{} // closed once tmuxtogo's side has ended
	counted *trafficConn
}

// step is what follows one request.
type step int

const (
	stepNext  step = iota // read the next request
	stepEnded             // the browser ended its side: pass it on, let tmuxtogo finish
	stepAbort             // close both sides now
)

// serveBrowser serves browser connection c, whose first bytes head were read.
func (s *supervisor) serveBrowser(ctx context.Context, c net.Conn, head []byte) {
	if !looksLikeHTTP(head) {
		s.kickNow()
		s.pipeFront(ctx, &prefixedConn{Conn: c, pre: head})
		return
	}
	f := &frontSession{
		s: s, ctx: ctx, c: c,
		br: bufio.NewReaderSize(&prefixedConn{Conn: c, pre: head}, 32<<10),
		h:  s.launcherHandler(frontPort(c)),
	}
	stop := context.AfterFunc(ctx, func() {
		c.Close()
		f.upMu.Lock()
		if f.up != nil {
			f.up.Close()
		}
		f.upMu.Unlock()
	})
	defer stop()
	st := stepNext
	for st == stepNext {
		st = f.request()
	}
	f.finish(st)
}

// finish ends the connection: after the browser's end, tmuxtogo gets a
// half-close and its answer is let through to its end, as the pipe did.
func (f *frontSession) finish(st step) {
	if f.up == nil {
		f.c.Close()
		return
	}
	if st == stepEnded && f.upW.Flush() == nil {
		halfClose(f.up)
	} else {
		f.c.Close()
		f.up.Close()
	}
	<-f.upDone
	f.c.Close()
	f.up.Close()
}

// dial gets this connection its upstream connection to tmuxtogo (once),
// knocking first: the forward is health-checked, a backoff is cut short.
func (f *frontSession) dial() bool {
	if f.up != nil {
		select {
		case <-f.upDone:
			return false // tmuxtogo hung up; the browser was told by a half-close
		default:
			return true
		}
	}
	f.s.kickNow()
	up := f.s.dialForward(f.ctx)
	if up == nil {
		return false // the tunnel did not come back within frontHold
	}
	f.counted = f.s.traffic.newConn()
	f.upW = bufio.NewWriterSize(trafficWriter{up, &f.s.traffic, f.counted, true}, 32<<10)
	f.upDone = make(chan struct{})
	f.upMu.Lock()
	f.up = up
	f.upMu.Unlock()
	if f.ctx.Err() != nil {
		up.Close()
	}
	go f.copyDown(up)
	return true
}

// copyDown copies tmuxtogo's bytes to the browser until tmuxtogo ends its side,
// which the browser then gets as a half-close.
func (f *frontSession) copyDown(up net.Conn) {
	defer close(f.upDone)
	if _, err := io.Copy(trafficWriter{lockedWriter{f}, &f.s.traffic, f.counted, false}, up); err != nil {
		f.c.Close()
		up.Close()
		return
	}
	f.wmu.Lock()
	halfClose(f.c)
	f.wmu.Unlock()
}

// lockedWriter writes to the browser under wmu.
type lockedWriter struct{ f *frontSession }

func (w lockedWriter) Write(p []byte) (int, error) {
	w.f.wmu.Lock()
	defer w.f.wmu.Unlock()
	return w.f.c.Write(p)
}

// flushIfIdle sends what is buffered for tmuxtogo before a read that would
// wait for the browser, so nothing the browser sent sits in the buffer.
func (f *frontSession) flushIfIdle() error {
	if f.up != nil && f.br.Buffered() == 0 {
		return f.upW.Flush()
	}
	return nil
}

// request reads one request and serves it.
func (f *frontSession) request() step {
	var head []byte
	verdict := verdictMore
	for {
		if verdict == verdictTmuxToGo {
			if f.flushIfIdle() != nil {
				return stepAbort
			}
		}
		b, err := f.br.ReadByte()
		if err != nil {
			if verdict == verdictTmuxToGo || (errors.Is(err, io.EOF) && len(bytes.TrimLeft(head, "\r\n")) == 0) {
				return stepEnded
			}
			return stepAbort // a launcher request cut short
		}
		head = append(head, b)
		if verdict == verdictTmuxToGo {
			if f.upW.WriteByte(b) != nil {
				return stepAbort
			}
		}
		lead := bytes.TrimLeft(head, "\r\n")
		if len(lead) == 0 {
			continue // blank lines between requests
		}
		if verdict == verdictMore {
			if verdict = judgeHead(lead); verdict == verdictTmuxToGo {
				if !f.dial() {
					return stepAbort
				}
				if _, err := f.upW.Write(head); err != nil {
					return stepAbort
				}
			}
		}
		if bytes.HasSuffix(lead, []byte("\r\n\r\n")) || bytes.HasSuffix(lead, []byte("\n\n")) {
			break
		}
		if len(head) > maxRequestHead {
			if verdict == verdictTmuxToGo {
				return f.pipeRest()
			}
			f.answerStatus(http.StatusRequestHeaderFieldsTooLarge)
			return stepAbort
		}
	}
	req, perr := http.ReadRequest(bufio.NewReader(bytes.NewReader(head)))
	if verdict == verdictLauncher && perr == nil && launcherPath(req.URL.Path) {
		return f.answerLauncher(req)
	}
	if verdict != verdictTmuxToGo { // a whole head held back: send it now
		if verdict == verdictLauncher && perr != nil {
			f.answerStatus(http.StatusBadRequest)
			return stepAbort
		}
		if !f.dial() {
			return stepAbort
		}
		if _, err := f.upW.Write(head); err != nil {
			return stepAbort
		}
	}
	switch {
	case perr != nil, isUpgrade(req):
		// Bytes tmuxtogo judges itself, or a protocol change: a pipe from here.
		return f.pipeRest()
	case chunked(req.TransferEncoding):
		if f.copyChunked() != nil {
			return stepAbort
		}
	case req.ContentLength > 0:
		if f.copyN(req.ContentLength) != nil {
			return stepAbort
		}
	}
	if f.upW.Flush() != nil {
		return stepAbort
	}
	return stepNext
}

func isUpgrade(req *http.Request) bool {
	if req.Header.Get("Upgrade") == "" {
		return false
	}
	for _, v := range req.Header.Values("Connection") {
		for _, t := range strings.Split(v, ",") {
			if strings.EqualFold(strings.TrimSpace(t), "upgrade") {
				return true
			}
		}
	}
	return false
}

func chunked(te []string) bool {
	return len(te) > 0 && strings.EqualFold(te[len(te)-1], "chunked")
}

// pipeRest passes the rest of the browser's bytes to tmuxtogo as they come.
func (f *frontSession) pipeRest() step {
	if !f.dial() {
		return stepAbort
	}
	buf := make([]byte, 32<<10)
	for {
		if f.flushIfIdle() != nil {
			return stepAbort
		}
		n, err := f.br.Read(buf)
		if n > 0 {
			if _, werr := f.upW.Write(buf[:n]); werr != nil {
				return stepAbort
			}
		}
		if err != nil {
			if errors.Is(err, io.EOF) {
				return stepEnded
			}
			return stepAbort
		}
	}
}

// copyN passes n body bytes to tmuxtogo as they come.
func (f *frontSession) copyN(n int64) error {
	buf := make([]byte, 32<<10)
	for n > 0 {
		if err := f.flushIfIdle(); err != nil {
			return err
		}
		m := int64(len(buf))
		if m > n {
			m = n
		}
		k, err := f.br.Read(buf[:m])
		if k > 0 {
			if _, werr := f.upW.Write(buf[:k]); werr != nil {
				return werr
			}
			n -= int64(k)
		}
		if err != nil && n > 0 {
			return err
		}
	}
	return nil
}

// line reads one line of chunk framing (with its line end) as it came.
func (f *frontSession) line() ([]byte, error) {
	if err := f.flushIfIdle(); err != nil {
		return nil, err
	}
	l, err := f.br.ReadSlice('\n')
	if err != nil {
		return nil, err
	}
	if _, err := f.upW.Write(l); err != nil {
		return nil, err
	}
	return l, nil
}

// copyChunked passes a chunked body to tmuxtogo byte for byte: each size line,
// its data and line end, the last chunk and the trailers.
func (f *frontSession) copyChunked() error {
	for {
		l, err := f.line()
		if err != nil {
			return err
		}
		sz := strings.TrimSpace(string(l))
		if i := strings.IndexByte(sz, ';'); i >= 0 {
			sz = strings.TrimSpace(sz[:i])
		}
		size, err := strconv.ParseInt(sz, 16, 64)
		if err != nil || size < 0 {
			return fmt.Errorf("bad chunk size %q", sz)
		}
		if size == 0 {
			for { // trailers, up to the blank line
				t, err := f.line()
				if err != nil {
					return err
				}
				if s := string(t); s == "\r\n" || s == "\n" {
					return nil
				}
			}
		}
		if err := f.copyN(size); err != nil {
			return err
		}
		if _, err := f.line(); err != nil { // the chunk's own line end
			return err
		}
	}
}

// answerStatus answers a bodyless status and asks to close.
func (f *frontSession) answerStatus(code int) {
	f.wmu.Lock()
	defer f.wmu.Unlock()
	fmt.Fprintf(f.c, "HTTP/1.1 %d %s\r\nConnection: close\r\nContent-Length: 0\r\n\r\n", code, http.StatusText(code))
}

// answerLauncher serves req with the launcher's handler.
func (f *frontSession) answerLauncher(req *http.Request) step {
	req = req.WithContext(f.ctx)
	if strings.EqualFold(req.Header.Get("Expect"), "100-continue") {
		f.wmu.Lock()
		_, err := io.WriteString(f.c, "HTTP/1.1 100 Continue\r\n\r\n")
		f.wmu.Unlock()
		if err != nil {
			return stepAbort
		}
		req.Header.Del("Expect")
	}
	var body io.Reader = http.NoBody
	switch {
	case chunked(req.TransferEncoding):
		body = httputil.NewChunkedReader(f.br)
	case req.ContentLength > 0:
		body = io.LimitReader(f.br, req.ContentLength)
	}
	// The body is read and dropped (the endpoints only GET), up to a bound, so
	// the next request starts where it should.
	n, err := io.CopyN(io.Discard, body, maxLauncherBody+1)
	clean := n <= maxLauncherBody && (err == nil || errors.Is(err, io.EOF))
	req.Body = http.NoBody
	rec := httptest.NewRecorder()
	f.h.ServeHTTP(rec, req)
	resp := rec.Result()
	b := rec.Body.Bytes()
	resp.Body = io.NopCloser(bytes.NewReader(b))
	resp.ContentLength = int64(len(b))
	resp.Header.Set("Content-Length", strconv.Itoa(len(b)))
	resp.Request = req
	resp.Close = req.Close || !clean
	if resp.Close {
		resp.Header.Set("Connection", "close")
	}
	var out bytes.Buffer
	if err := resp.Write(&out); err != nil {
		return stepAbort
	}
	f.wmu.Lock()
	_, err = f.c.Write(out.Bytes())
	f.wmu.Unlock()
	if err != nil {
		return stepAbort
	}
	if resp.Close {
		return stepEnded
	}
	return stepNext
}

func halfClose(c net.Conn) {
	if hc, ok := c.(interface{ CloseWrite() error }); ok {
		_ = hc.CloseWrite()
	} else {
		c.Close()
	}
}
