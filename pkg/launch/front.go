package launch

// The browser's port belongs to the launcher.
//
// Over SSH the launcher used to hand the browser's port straight to `ssh -L`.
// That left it deaf to the one party that knows first when the link is gone:
// the page. Coming back to a laptop, the page notices its socket died and
// retries at once (focus, visibilitychange, online — split-manager.js), but
// those retries landed on ssh — a closed port mid-backoff, or a dead
// connection ssh still accepted — and the launcher sat out its backoff or its
// health check regardless.
//
// So the launcher listens on the browser's port itself and passes each
// connection, byte for byte, to the ssh forward on a private port of its own.
// Nothing is rewritten: Host and Origin still name the browser's port, so
// tmuxtogo's DNS-rebinding and WebSocket origin checks, and the sign-in cookie,
// see exactly what they saw before. A connection arriving is the signal:
//   - mid-backoff, the wait is cut short and the tunnel reconnects now;
//   - with the tunnel up, the forward is health-checked now, and a dead one is
//     bounced at once rather than after ~15s of failed checks.
// The connection itself is held, not refused, while the tunnel comes back, so
// the page's own retry usually succeeds on its first try.
//
// One connection is not passed on (item 225): the launcher socket, a WebSocket
// to `<url prefix>__launch` that a page opens to the launcher itself (see
// pages.go). A WebSocket handshake is never sent on a pooled keep-alive
// connection, so its request line is always the first bytes of a fresh TCP
// connection, and the front routes on those bytes without parsing HTTP
// streams. A connection is decided by its first read unless what it has sent
// so far could still be `GET <prefix>__launch` or `GET <prefix>ws?`; only such
// a connection reads on, up to the end of its request target, at most
// frontLineMax bytes and frontLineWait. Every byte read is passed on unchanged
// when the connection is not the launcher socket's. A terminal socket marked
// `ws?lp=<page id>` by a page registered on the launcher socket goes down the
// tunnel without knocking: that page reports through its launcher socket. With
// no launcher socket (the app's launcher, adopt mode) nothing is routed here
// and every connection is piped and knocks, as before.
//
// Local mode keeps its direct bind: tmuxtogo is the listener there, there is
// no tunnel to go stale, and nothing to put in between.

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"sync"
	"time"

	"tmuxtogo/pkg/launch/ladder"
)

const (
	// frontHold is how long a browser connection waits for the tunnel to come
	// back before it is let go (the page then retries on its own schedule).
	frontHold = 20 * time.Second
	// kickGap spaces out reconnects the browser's connections trigger: a page
	// mid retry-burst, against a server that refuses at once, must not turn
	// the backoff into a tight loop.
	kickGap = 2 * time.Second
	// frontLineMax bounds how much of a request the front reads to route it.
	frontLineMax = 2048
	// frontLineWait bounds the wait for the rest of a request line that so far
	// could be the launcher socket's (or a marked terminal socket's); no other
	// connection waits at all.
	defaultFrontLineWait = 2 * time.Second
)

// listenFront binds the browser's port.
func listenFront(g Grant, port int) (net.Listener, error) {
	l, err := g.listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		return nil, fmt.Errorf("cannot listen on 127.0.0.1:%d for the browser: %v", port, err)
	}
	return l, nil
}

// serveFront accepts browser connections until ctx ends, kicking the
// supervisor on each and piping it to the current ssh forward.
//
// The listener can be taken away under it: iOS reclaims a suspended app's
// listening sockets (the iPhone app runs this launcher in-process). Accept
// then either fails for good (EBADF, EINVAL, "use of closed network
// connection") or, as the phone shows (item 284), never returns while
// connections are refused. Neither is repaired here: the browser's port is
// part of rung 1's declared connectivity (rungs.go), whose check connects to
// it and whose rebuild listens on the same address again (listenFrontAgain).
// A listener whose Accept failed for good is marked ended and the ladder hears
// of it (Dropped(listener)); serveFront then waits for the listener the rung
// makes. Any other error (EMFILE and friends) is retried as it is.
func (s *supervisor) serveFront(ctx context.Context, l net.Listener) {
	s.frontMu.Lock()
	s.frontCtx = ctx
	s.frontMu.Unlock()
	first := l
	stop := context.AfterFunc(ctx, func() {
		s.frontMu.Lock()
		defer s.frontMu.Unlock()
		if s.frontL != nil {
			s.frontL.Close()
		}
		first.Close()
	})
	defer stop()
	s.setFront(l)
	for {
		c, err := l.Accept()
		if err == nil {
			go s.frontConn(ctx, c)
			continue
		}
		if ctx.Err() != nil {
			return
		}
		if !listenerGone(err) {
			time.Sleep(50 * time.Millisecond) // EMFILE and friends: do not spin
			continue
		}
		if l = s.frontEnded(ctx, l, err); l == nil {
			return // ctx ended
		}
	}
}

// frontEnded handles the front's accept loop ending on listener l: when l is
// still the current listener (not one the rung closed to replace), it is
// marked ended and the ladder hears of it. It returns the listener the rung
// puts in its place, or nil once ctx ends.
func (s *supervisor) frontEnded(ctx context.Context, l net.Listener, why error) net.Listener {
	s.frontMu.Lock()
	mine := s.frontL == l
	if mine {
		s.frontDead = true
	}
	s.frontMu.Unlock()
	if mine {
		if s.out != nil {
			fmt.Fprintf(s.out, "\rthe browser's port %s was taken away (%v); the listener rung listens on it again\n", l.Addr(), why)
		}
		if s.runner != nil {
			s.runner.Event(ladder.Event{Kind: ladder.EventDropped, Rung: 1, Detail: "the browser's port was taken away"})
		}
	}
	for {
		s.frontMu.Lock()
		nl, gen := s.frontL, s.frontGen
		s.frontMu.Unlock()
		if nl != nil && nl != l {
			return nl
		}
		select {
		case <-ctx.Done():
			return nil
		case <-gen:
		}
	}
}

// frontConn waits for c's first bytes before it kicks the supervisor and pipes
// c: the browser speaks first (HTTP), while the ladder's listener check
// connects, sends nothing and closes — which must not count as the browser
// knocking (that would start another run, whose check knocks again). The first
// read has no deadline, as before; see route for the few that read on.
func (s *supervisor) frontConn(ctx context.Context, c net.Conn) {
	buf := make([]byte, frontLineMax)
	n, _ := c.Read(buf)
	if n == 0 {
		c.Close()
		return
	}
	r := s.pages.route(buf[:n])
	if r == routeMore {
		wait := s.frontLineWait
		if wait <= 0 {
			wait = defaultFrontLineWait
		}
		_ = c.SetReadDeadline(time.Now().Add(wait))
		for r == routeMore && n < len(buf) {
			m, err := c.Read(buf[n:])
			n += m
			if m > 0 {
				r = s.pages.route(buf[:n])
			}
			if err != nil {
				break
			}
		}
		_ = c.SetReadDeadline(time.Time{})
		if r == routeMore {
			r = routePipe // too long, too slow or ended: passed on as it came, as before
		}
	}
	pc := &prefixedConn{Conn: c, pre: buf[:n]}
	switch r {
	case routeLaunch:
		s.pages.serve(pc)
		return
	case routePipe:
		// Request by request (front_http.go, item 106): /_launcher/ answered
		// here on any request, the rest to tmuxtogo; the first request for
		// tmuxtogo knocks.
		s.serveBrowser(ctx, c, buf[:n])
		return
	}
	s.pipeFront(ctx, pc) // routeQuiet: a registered page's terminal socket, no knock
}

// prefixedConn is a connection whose first bytes were already read.
type prefixedConn struct {
	net.Conn
	pre []byte
}

func (p *prefixedConn) Read(b []byte) (int, error) {
	if len(p.pre) > 0 {
		n := copy(b, p.pre)
		p.pre = p.pre[n:]
		return n, nil
	}
	return p.Conn.Read(b)
}

// CloseWrite passes a half-close on (pipeFront ends a direction with it).
func (p *prefixedConn) CloseWrite() error {
	if hc, ok := p.Conn.(interface{ CloseWrite() error }); ok {
		return hc.CloseWrite()
	}
	return p.Conn.Close()
}

// relisten backoff: quick enough that the page's own retry on resume finds the
// port, bounded so a port someone else took is not hammered.
const (
	relistenMin = 100 * time.Millisecond
	relistenMax = 2 * time.Second
)

// listenerGone says whether an Accept error means the listener itself is dead
// (closed or invalidated: EBADF, EINVAL, ENOTSOCK…), not that one accept
// failed. An errno that says "try again" (EMFILE, ENFILE, EINTR, EAGAIN) is
// not, nor is any error this cannot read. The errno is judged by its own
// Temporary method: this package may not import syscall (selfcontained_test.go).
func listenerGone(err error) bool {
	if errors.Is(err, net.ErrClosed) {
		return true
	}
	var se *os.SyscallError
	var errno interface{ Temporary() bool }
	if errors.As(err, &se) && errors.As(se.Err, &errno) {
		return !errno.Temporary()
	}
	return false
}

// listenFrontAgain is rung 1's rebuild of the browser's port: the current
// listener (taken away, ended, or none left by a failed rebuild) is closed and
// the same address listened on again, backing off from relistenMin to
// relistenMax between tries, until it binds or ctx (the rebuild's deadline)
// ends; then the ladder's back-off and its next run try again. One line goes
// to the launcher's output. serveFront picks the new listener up.
func (s *supervisor) listenFrontAgain(ctx context.Context, g Grant) error {
	s.frontMu.Lock()
	old, addr, fctx := s.frontL, s.frontAt, s.frontCtx
	s.frontL = nil // being replaced: its accept loop's end is no news
	s.frontMu.Unlock()
	if addr == "" || fctx == nil {
		return errors.New("no listener")
	}
	if old != nil {
		old.Close()
	}
	if s.out != nil {
		fmt.Fprintf(s.out, "\rthe browser's port %s: listening on it again\n", addr)
	}
	listen := s.frontListen
	if listen == nil {
		listen = func(g Grant, addr string) (net.Listener, error) { return g.listen("tcp", addr) }
	}
	for wait := relistenMin; ; wait = min(2*wait, relistenMax) {
		if fctx.Err() != nil {
			return errors.New("the launcher is stopping")
		}
		nl, err := listen(g, addr)
		if err == nil {
			s.frontMu.Lock()
			defer s.frontMu.Unlock()
			if fctx.Err() != nil { // ended between the listen and the swap
				nl.Close()
				return errors.New("the launcher is stopping")
			}
			s.setFrontLocked(nl)
			return nil
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("cannot listen on %s: %v", addr, shortErr(err))
		case <-fctx.Done():
		case <-time.After(wait):
		}
	}
}

func (s *supervisor) kickNow() {
	select {
	case s.kick <- struct{}{}:
	default:
	}
}

// dialForward connects to the ssh forward, waiting up to frontHold for one
// that accepts; nil if none did (or ctx ended).
func (s *supervisor) dialForward(ctx context.Context) net.Conn {
	for deadline := time.Now().Add(frontHold); ; {
		if a := s.cur.Load(); a != nil {
			dctx, cancel := context.WithTimeout(ctx, time.Second)
			u, err := a.Dial(dctx)
			cancel()
			if err == nil {
				return u
			}
		}
		if time.Now().After(deadline) {
			return nil
		}
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(250 * time.Millisecond):
		}
	}
}

// pipeFront connects c to the ssh forward (dialForward), then copies both
// ways until either side closes. Used for a connection that is not HTTP/1.
func (s *supervisor) pipeFront(ctx context.Context, c net.Conn) {
	defer c.Close()
	up := s.dialForward(ctx)
	if up == nil {
		return
	}
	defer up.Close()
	counted := s.traffic.newConn()
	var wg sync.WaitGroup
	wg.Add(2)
	half := func(dst, src net.Conn, upward bool) {
		defer wg.Done()
		if _, err := io.Copy(trafficWriter{dst, &s.traffic, counted, upward}, src); err != nil {
			// A reset, not an end: nothing more will cross either way.
			c.Close()
			up.Close()
			return
		}
		// Pass the end on as a half-close, so a request body's end reaches
		// the far side while its response is still coming back.
		if hc, ok := dst.(interface{ CloseWrite() error }); ok {
			_ = hc.CloseWrite()
		} else {
			dst.Close()
		}
	}
	go half(up, c, true)
	go half(c, up, false)
	wg.Wait()
}
