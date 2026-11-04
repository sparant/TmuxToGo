package main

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
	"fmt"
	"io"
	"net"
	"net/url"
	"strconv"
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
func (s *supervisor) serveFront(ctx context.Context, l net.Listener) {
	go func() { <-ctx.Done(); l.Close() }()
	for {
		c, err := l.Accept()
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			time.Sleep(50 * time.Millisecond) // EMFILE and friends: do not spin
			continue
		}
		s.kickNow()
		go s.pipeFront(ctx, c)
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
		if p := s.inner.Load(); p != 0 {
			if u, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", p), time.Second); err == nil {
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
		if tc, ok := dst.(*net.TCPConn); ok {
			_ = tc.CloseWrite()
		} else {
			dst.Close()
		}
	}
	go half(up, c, true)
	go half(c, up, false)
	wg.Wait()
}

// probeURL is where the launcher's own checks go: straight to the ssh forward,
// so they test the tunnel and never count as the browser knocking.
func (s *supervisor) probeURL() string {
	p := s.inner.Load()
	if p == 0 {
		return s.url
	}
	u, err := url.Parse(s.url)
	if err != nil {
		return s.url
	}
	u.Host = net.JoinHostPort(u.Hostname(), strconv.Itoa(int(p)))
	return u.String()
}
