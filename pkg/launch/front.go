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
// webtmux's DNS-rebinding and WebSocket origin checks, and the sign-in cookie,
// see exactly what they saw before. A connection arriving is the signal:
//   - mid-backoff, the wait is cut short and the tunnel reconnects now;
//   - with the tunnel up, the forward is health-checked now, and a dead one is
//     bounced at once rather than after ~15s of failed checks.
// The connection itself is held, not refused, while the tunnel comes back, so
// the page's own retry usually succeeds on its first try.
//
// Local mode keeps its direct bind: webtmux is the listener there, there is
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
)

const (
	// frontHold is how long a browser connection waits for the tunnel to come
	// back before it is let go (the page then retries on its own schedule).
	frontHold = 20 * time.Second
	// kickGap spaces out reconnects the browser's connections trigger: a page
	// mid retry-burst, against a server that refuses at once, must not turn
	// the backoff into a tight loop.
	kickGap = 2 * time.Second
)

// listenFront binds the browser's port.
func listenFront(port int) (net.Listener, error) {
	l, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		return nil, fmt.Errorf("cannot listen on 127.0.0.1:%d for the browser: %v", port, err)
	}
	return l, nil
}

// serveFront accepts browser connections until ctx ends, kicking the
// supervisor on each and piping it to the current ssh forward.
//
// The listener can be taken away under it: iOS reclaims a suspended app's
// listening sockets (the iPhone app runs this launcher in-process), and Accept
// then fails for good — EBADF, EINVAL, "use of closed network connection" —
// while the session is still alive and its ssh comes back on resume. Retrying
// Accept on that listener would leave the page dead forever, so a listener
// that is gone is closed and the same address is listened on again
// (relistenFront). Any other error (EMFILE and friends) is retried as it is.
func (s *supervisor) serveFront(ctx context.Context, l net.Listener) {
	var mu sync.Mutex // guards l between this loop and the closer below
	stop := context.AfterFunc(ctx, func() { mu.Lock(); l.Close(); mu.Unlock() })
	defer stop()
	s.setFront(l)
	addr := l.Addr().String()
	for {
		c, err := l.Accept()
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			if !listenerGone(err) {
				time.Sleep(50 * time.Millisecond) // EMFILE and friends: do not spin
				continue
			}
			nl := s.relistenFront(ctx, addr, l, err)
			if nl == nil {
				return // ctx ended
			}
			mu.Lock()
			l = nl
			mu.Unlock()
			s.setFront(nl)
			if ctx.Err() != nil { // ended between the listen and the swap
				nl.Close()
				return
			}
			continue
		}
		go s.frontConn(ctx, c)
	}
}

// frontConn waits for c's first byte before it kicks the supervisor and pipes
// c: the browser speaks first (HTTP), while the ladder's listener check
// connects, sends nothing and closes — which must not count as the browser
// knocking (that would start another run, whose check knocks again).
func (s *supervisor) frontConn(ctx context.Context, c net.Conn) {
	first := make([]byte, 1)
	n, _ := c.Read(first)
	if n == 0 {
		c.Close()
		return
	}
	s.kickNow()
	s.pipeFront(ctx, &prefixedConn{Conn: c, pre: first[:n]})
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

// relistenFront closes the dead listener and listens on addr again, backing
// off from relistenMin to relistenMax between tries, until it binds or ctx
// ends (then nil). One line goes to the launcher's output.
func (s *supervisor) relistenFront(ctx context.Context, addr string, dead net.Listener, why error) net.Listener {
	dead.Close()
	if s.out != nil {
		fmt.Fprintf(s.out, "\rthe browser's port %s was taken away (%v); listening on it again\n", addr, why)
	}
	listen := s.frontListen
	if listen == nil {
		listen = func(addr string) (net.Listener, error) { return net.Listen("tcp", addr) }
	}
	for wait := relistenMin; ; wait = min(2*wait, relistenMax) {
		if ctx.Err() != nil {
			return nil
		}
		if nl, err := listen(addr); err == nil {
			return nl
		}
		select {
		case <-ctx.Done():
			return nil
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

// pipeFront connects c to the ssh forward, waiting up to frontHold for one
// that accepts, then copies both ways until either side closes.
func (s *supervisor) pipeFront(ctx context.Context, c net.Conn) {
	defer c.Close()
	var up net.Conn
	for deadline := time.Now().Add(frontHold); up == nil; {
		if a := s.cur.Load(); a != nil {
			dctx, cancel := context.WithTimeout(ctx, time.Second)
			u, err := a.Dial(dctx)
			cancel()
			if err == nil {
				up = u
				break
			}
		}
		if time.Now().After(deadline) {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(250 * time.Millisecond):
		}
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
