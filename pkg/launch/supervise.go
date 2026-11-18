package launch

// Supervision, readiness and the browser.
//
// webtmux is disposable — the tmux server holds all the state and outlives it.
// So there is no remote daemon to supervise, no PID file, no orphan to reap.
// One SSH invocation carries both the forward and the remote process; the
// connection dying kills webtmux with it, and the restart re-attaches to tmux
// panes that never moved. Two hard problems ("keep the binary alive", "keep the
// tunnel alive") collapse into ONE supervised subprocess.

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"strings"
	"sync/atomic"
	"time"
)

type supervisor struct {
	ssh       Transport
	local     int
	remote    int
	remoteCmd func() string // nil / returns "" for adopt mode's bare forward
	// forwardTo is the far end of the -L; nil means 127.0.0.1:<remote>.
	forwardTo func() string
	url       string
	out       io.Writer

	// stdinLine is written to the remote command's stdin, one line, before
	// each attempt: how the sign-in key reaches webtmux without being in its
	// command line. Empty for adopt mode.
	stdinLine string
	// signIn, when set, replaces opening url: it opens a one-time login.
	signIn func() error
	// open opens url in the browser when there is no sign-in to do.
	open func(url string) error
	// onNoAnswer is asked, when an attempt's ssh stays up but never answers
	// within the readiness window, whether a changed setup is worth a retry;
	// true bounces the attempt.
	onNoAnswer func() bool

	noBrowser bool
	// onPortCollision lets the caller reallocate a remote port when webtmux
	// could not bind. Returns the new port, or 0 to give up on reallocation.
	onPortCollision func() int
	// urlFor recomputes url after a collision moved the port. Only local mode
	// needs it: there the browser's port is the one that moved.
	urlFor func() string

	// opened is touched by one goroutine per connection attempt, so it is
	// atomic: only the first success may open a browser tab.
	opened atomic.Bool

	// Health check through the forward, after the attempt has answered once.
	// Zero values mean the defaults below; tests shorten them.
	healthEvery time.Duration
	healthFails int
	// nudgeStuck bounds an attempt that has not come up when the network
	// changes (netReady); zero means defaultNudgeStuck. Tests shorten it.
	nudgeStuck time.Duration
	// foreground fires when the host app came back to the foreground after
	// being suspended (the iPhone app: Session.Foreground). run takes it from
	// the transport (ForegroundSource) unless a test set it; nil for none.
	foreground <-chan struct{}
	// quickCheck bounds the check a foreground return or a network change
	// makes of a tunnel that is up; wakeStuck how old an attempt still not up
	// may be at a foreground return before it is started over. Zero means
	// defaultQuickCheck and defaultWakeStuck; tests shorten them.
	quickCheck time.Duration
	wakeStuck  time.Duration

	// netReady fires when the network changed, or the machine woke from sleep,
	// and the SSH server is reachable again. run starts it with netWatch
	// (Env.NetReady) unless a test set it; local mode has no network between
	// it and webtmux, so none, and neither has a front-end without a watcher.
	netReady <-chan struct{}
	netWatch func(ctx context.Context, target string, woke func()) <-chan struct{}
	// state hears the supervisor's progress (Deps.State); nil for none.
	state stateFunc
	// advise words the advice in its errors (Deps.Advise); nil for the
	// command line's.
	advise advisor

	// Over SSH the launcher owns the browser's port and pipes it to the
	// current attempt's forward (see front.go); each browser connection lands
	// on kick. Local mode has neither: cur stays empty and kick nil.
	cur  atomic.Pointer[liveAttempt]
	kick chan struct{}
	// traffic counts what the front carries (see traffic.go), reported every
	// trafficEvery; zero means defaultTrafficEvery, negative never.
	traffic      traffic
	trafficEvery time.Duration
	// trafficLogTo, if set, writes the traffic log (see traffic_log.go), which
	// is at trafficLogWhere; setTrafficLog sets both. Tests replace it.
	trafficLogTo    func(ctx context.Context, content []byte) error
	trafficLogWhere string
	// frontListen listens on the browser's address again after its listener
	// was taken away (front.go relistenFront); nil means net.Listen. Tests
	// replace it.
	frontListen func(addr string) (net.Listener, error)
	// start begins each attempt; nil means s.ssh.Start. Tests replace it.
	start func(ctx context.Context, spec AttemptSpec) (Attempt, error)
}

// liveAttempt is the attempt the front and the health checks go through.
type liveAttempt struct{ Attempt }

// backoff bounds: start at 1s so a transient blip recovers almost instantly,
// cap at 30s, and reset after any connection that survived longer than
// resetAfter — a link that stayed up for a minute is not flapping.
const (
	backoffMin = 1 * time.Second
	backoffMax = 30 * time.Second
	resetAfter = 60 * time.Second

	// A tunnel that answered and then fails this many checks in a row is
	// bounced. ~15s, in step with the ssh keepalive: whichever notices first
	// wins, and this one also catches what keepalives cannot — a connection the
	// server still answers while the forward behind it is wedged.
	defaultHealthEvery = 5 * time.Second
	defaultHealthFails = 3

	// An attempt that has not come up yet when the network changes (or the
	// iPhone app comes back to the foreground and says so) is given until
	// this long after it began, then started over. A connection dialled just
	// as a phone or laptop woke can hang in its setup — a TCP connect or a
	// session open on a route that is gone — until the SSH keepalives give
	// up (~45-60s), and the browser waits all that time. Not at once: a
	// Wi-Fi join reports each address as a change, and a tunnel still
	// connecting on the first one is not stuck (see the attempt loop).
	defaultNudgeStuck = 6 * time.Second

	// A foreground return is a stronger signal than a network change: the
	// person is looking at the app now, and a suspended app's connection is
	// dead more often than not, often without anything having said so yet (a
	// write into a dead TCP connection only fails once it times out; the
	// keepalives need two or three 15 s ticks after the resume). So the tunnel
	// is checked at once with a short deadline, a spare connection is dialled
	// in parallel (Prewarmer) so a failed check costs no extra dial, an attempt
	// still not up after wakeStuck is started over, and the backoff starts
	// from nothing.
	defaultQuickCheck = 2 * time.Second
	defaultWakeStuck  = 2 * time.Second

	// probeHeader marks the launcher's own health checks; webtmux's request
	// log skips requests carrying it (server/middleware.go).
	probeHeader = "X-Webtmux-Probe"
)

// run is the supervisor loop. It returns when ctx is cancelled (Ctrl-C).
func (s *supervisor) run(ctx context.Context) error {
	delay := backoffMin
	attempt := 0

	// The remote wrapper waits for stdin EOF to learn that we are gone (see
	// tieToConnection). Hand ssh the read end of a pipe we hold open and never
	// write to: it stays open exactly as long as this process lives, signal or
	// no signal, and closes even on SIGKILL. Passing the terminal instead would
	// let a stray keystroke reach it, and /dev/null would read EOF immediately
	// and kill webtmux the moment it started.
	//
	// One pipe for the whole supervisor, not one per attempt: os/exec passes an
	// *os.File straight through without closing it, so reusing it costs nothing
	// and avoids leaking a descriptor pair per reconnect.
	var livePipe, livePipeW *os.File
	if s.remoteCmd != nil {
		pr, pw, err := os.Pipe()
		if err != nil {
			return fmt.Errorf("creating the liveness pipe: %v", err)
		}
		livePipe, livePipeW = pr, pw
		defer pr.Close()
		defer pw.Close() // held open until run returns — that IS the liveness signal
	}
	if !s.ssh.Local() {
		l, err := listenFront(s.local)
		if err != nil {
			return err
		}
		defer l.Close()
		// Its own context, ended whenever run returns (an error return too):
		// serveFront listens again on a listener closed under it, so the
		// close on the way out must not look like one taken away.
		frontCtx, stopFront := context.WithCancel(ctx)
		defer stopFront()
		s.kick = make(chan struct{}, 1)
		go s.serveFront(frontCtx, l)
		if every := s.trafficEvery; every >= 0 {
			if every == 0 {
				every = defaultTrafficEvery
			}
			// Waited for on the way out, so the total is printed before exit.
			reportCtx, stopReport := context.WithCancel(ctx)
			var debug *trafficLog
			if s.trafficLogTo != nil {
				s.traffic.keep = true
				debug = newTrafficLog(s.trafficLogTo)
				go debug.run(reportCtx, s.out, s.trafficLogWhere)
				fmt.Fprintf(s.out, "traffic log: each traffic line's requests, one a line, go to %s\n", s.trafficLogWhere)
			}
			reported := make(chan struct{})
			go func() {
				defer close(reported)
				reportTraffic(reportCtx, s.out, &s.traffic, every, firstLoadSettle, firstLoadMax, debug)
			}()
			defer func() { stopReport(); <-reported }()
		}
	}
	if s.start == nil {
		s.start = s.ssh.Start
	}
	if s.foreground == nil {
		if fs, ok := s.ssh.(ForegroundSource); ok {
			s.foreground = fs.Foreground()
		}
	}
	prewarm, _ := s.ssh.(Prewarmer)
	if s.netReady == nil && !s.ssh.Local() && s.netWatch != nil {
		s.netReady = s.netWatch(ctx, s.ssh.Target(), func() {
			fmt.Fprintf(s.out, "\rwoke from sleep; checking the connection%s\n", strings.Repeat(" ", 16))
		})
	}
	for {
		started := time.Now()
		remote := ""
		if s.remoteCmd != nil {
			remote = s.remoteCmd()
		}
		dest := fmt.Sprintf("127.0.0.1:%d", s.remote)
		if s.forwardTo != nil {
			dest = s.forwardTo()
		}
		spec := AttemptSpec{Remote: remote, ForwardTo: dest}
		if livePipe != nil {
			spec.Stdin = livePipe
			if s.stdinLine != "" {
				// One line per attempt. Should an attempt die before its ssh
				// read the line, the next one finds two identical lines; the
				// remote shell reads the first and the stdin watcher swallows
				// the rest.
				if _, err := io.WriteString(livePipeW, s.stdinLine+"\n"); err != nil {
					return fmt.Errorf("writing to the remote command: %v", err)
				}
			}
		}
		// Surface ssh's own stderr rather than swallowing it — its messages are
		// better than anything we would invent — but keep a copy so a port
		// collision can be recognised.
		var errTail tailWriter
		spec.Stderr = io.MultiWriter(s.out, &errTail)
		spec.Stdout = s.out

		att, err := s.start(ctx, spec)
		if err != nil {
			return err
		}
		// The launcher's own checks go straight to the attempt's forward, so
		// they test the tunnel and never count as the browser knocking.
		client := &http.Client{Timeout: 3 * time.Second}
		if s.kick != nil {
			s.cur.Store(&liveAttempt{att})
			client.Transport = &http.Transport{
				DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) { return att.Dial(ctx) },
			}
		}
		// The readiness poll runs against every attempt but opens the browser
		// only on the FIRST success — otherwise every network blip spawns a tab.
		// It then keeps checking for as long as this attempt lives, and kills
		// the ssh if the forward stops answering: after a network switch ssh can
		// sit on a dead connection until its keepalives give up, and a
		// supervisor that only waits on the process waits that long too.
		attemptCtx, endAttempt := context.WithCancel(ctx)
		bounced := make(chan struct{}, 1)
		up := new(atomic.Bool) // this attempt has answered at least once
		go s.watch(attemptCtx, client, attempt > 0, up, func() {
			bounced <- struct{}{}
			att.Kill()
		})

		// While the attempt lives, a network change gets an immediate check
		// rather than waiting for keepalives or the health check to give up
		// (~15s each): after a switch the old TCP connection is usually dead,
		// and a tunnel that still answers — a VPN coming up, a second
		// interface — is left alone.
		//
		// Only once the attempt has answered, though. A Wi-Fi join reports its
		// addresses one at a time over several seconds (IPv4, then each IPv6),
		// and every one is a network change. A tunnel started on the first is
		// still connecting when the next arrives: it cannot answer YET, and
		// killing it for that restarted the tunnel once per address — the
		// browser saw a gear flickering red and blue until the addresses
		// stopped. A tunnel that has not come up is the readiness poll's
		// business, as it is for watch.
		//
		// The browser knocking (s.kick) gets the same immediate check, with the
		// same proviso, one check at a time: a page load opens several
		// connections at once.
		netBounced := make(chan struct{}, 1)
		kickBounced := make(chan struct{}, 1)
		stuckBounced := make(chan struct{}, 1)
		wakeBounced := make(chan struct{}, 1)
		var checking, nudged, woken atomic.Bool
		// A foreground return or a network change during this attempt: if it
		// ends anyway, the next one starts at once and the backoff over.
		var fresh atomic.Bool
		bounce := func(ch chan struct{}) {
			select {
			case ch <- struct{}{}:
			default:
			}
			att.Kill()
		}
		waited := make(chan error, 1)
		go func() { waited <- att.Wait() }()
	attemptLoop:
		for {
			select {
			case err = <-waited:
				break attemptLoop
			case <-s.foreground:
				fresh.Store(true)
				fmt.Fprintf(s.out, "\rback in the foreground; checking the connection%s\n", strings.Repeat(" ", 10))
				if !up.Load() {
					// Not up yet: an attempt older than wakeStuck is started
					// over now (it most likely began on the connection that
					// died while suspended, or before the network was back);
					// a younger one gets until wakeStuck.
					if woken.CompareAndSwap(false, true) {
						go s.boundStuckAfter(attemptCtx, started, s.wakeStuckLimit(), up, func() { bounce(wakeBounced) })
					}
					continue
				}
				if prewarm != nil {
					prewarm.Prewarm(ctx)
				}
				go func() {
					if !answersWithin(attemptCtx, client, s.url, s.quickCheckLimit()) && attemptCtx.Err() == nil {
						bounce(wakeBounced)
					}
				}()
			case <-s.netReady:
				fresh.Store(true)
				if !up.Load() {
					// Not up yet. Left alone for now (a Wi-Fi join's next
					// address is not a failure), but no longer forever: if it
					// is still not up nudgeStuck after it began, it is started
					// over at once rather than left to hang until keepalives
					// give up. Once per attempt.
					if nudged.CompareAndSwap(false, true) {
						go s.boundStuck(attemptCtx, started, up, func() {
							select {
							case stuckBounced <- struct{}{}:
							default:
							}
							att.Kill()
						})
					}
					continue
				}
				go func() {
					if !answersWithin(attemptCtx, client, s.url, s.quickCheckLimit()) && attemptCtx.Err() == nil {
						bounce(netBounced)
					}
				}()
			case <-s.kick:
				if !up.Load() || !checking.CompareAndSwap(false, true) {
					continue
				}
				go func() {
					defer checking.Store(false)
					if !answers(attemptCtx, client, s.url) && attemptCtx.Err() == nil {
						kickBounced <- struct{}{}
						att.Kill()
					}
				}()
			}
		}
		endAttempt()
		s.cur.Store(nil)
		client.CloseIdleConnections()
		if ctx.Err() != nil {
			s.state.emit(StateStopped, "")
			return nil // Ctrl-C: the child is already going away with the context
		}
		// Wall-clock time, not the monotonic clock: a phone asleep with the
		// connection up does not advance the monotonic clock, and a link that
		// stayed up across an hour's sleep has not been flapping.
		alive := time.Now().Round(0).Sub(started.Round(0))

		// A webtmux from before launcher sign-in rejects the flag, and would
		// fail identically on every retry.
		if t := errTail.String(); strings.Contains(t, "flag provided but not defined") && strings.Contains(t, "launcher-auth") {
			return errors.New(withAdvice(fmt.Sprintf("the webtmux on %s predates launcher sign-in (it has no --launcher-auth);\n"+
				"this launcher needs a webtmux from its own release", s.ssh.Where()), " — ", s.advise.say(AdviceOldWebtmux, ""), ""))
		}

		// The transport's own forward port was taken between picking and
		// binding it: start over, nothing to report.
		if fc, ok := att.(forwardCollider); ok && fc.ForwardCollision(errTail.String()) && alive < 10*time.Second {
			continue
		}

		if s.onPortCollision != nil && IsPortCollision(errTail.String()) && alive < 10*time.Second {
			if p := s.onPortCollision(); p > 0 {
				s.state.emit(StateReconnecting, fmt.Sprintf("port %d was taken; retrying on %d", s.remote, p))
				if s.ssh.Local() {
					fmt.Fprintf(s.out, "port %d was taken; retrying on %d\n", s.remote, p)
					s.local = p
					if s.urlFor != nil {
						s.url = s.urlFor()
						fmt.Fprintf(s.out, "url: %s\n", s.url)
					}
				} else {
					fmt.Fprintf(s.out, "remote port %d was taken; retrying on %d\n", s.remote, p)
				}
				s.remote = p
				delay = backoffMin
				continue
			}
		}

		if alive > resetAfter {
			delay = backoffMin
			attempt = 0
		}
		attempt++
		select {
		case <-netBounced:
			// Straight back in: the network that killed this attempt has been
			// replaced by one the server is reachable on.
			fmt.Fprintf(s.out, "\rnetwork changed and the tunnel stopped answering; reconnecting now\n")
			s.state.emit(StateReconnecting, "network changed")
			delay = backoffMin
			continue
		case <-kickBounced:
			fmt.Fprintf(s.out, "\rthe browser reconnected and the tunnel was not answering; reconnecting now\n")
			s.state.emit(StateReconnecting, "the browser is waiting")
			delay = backoffMin
			continue
		case <-stuckBounced:
			fmt.Fprintf(s.out, "\rnetwork changed and the connection was still not up; connecting again now\n")
			s.state.emit(StateReconnecting, "network changed")
			delay = backoffMin
			continue
		case <-wakeBounced:
			fmt.Fprintf(s.out, "\rback in the foreground and the connection did not answer; reconnecting now\n")
			s.state.emit(StateReconnecting, "back in the foreground")
			delay = backoffMin
			continue
		default:
		}
		if fresh.Load() {
			// It ended by itself after a foreground return or a network
			// change: no backoff for this one, and the next starts over.
			if err != nil {
				fmt.Fprintf(s.out, "\rconnection ended: %v; reconnecting now\n", err)
			}
			s.state.emit(StateReconnecting, "reconnecting now")
			delay = backoffMin
			continue
		}
		select {
		case <-bounced:
			if s.ssh.Local() {
				fmt.Fprintf(s.out, "\rwebtmux stopped answering; restarting\n")
			} else {
				fmt.Fprintf(s.out, "\rtunnel stopped answering; reconnecting\n")
			}
			s.state.emit(StateEnded, "stopped answering")
		default:
			if err != nil && attempt == 1 {
				fmt.Fprintf(s.out, "\rconnection ended: %v\n", err)
				s.state.emit(StateEnded, err.Error())
			}
		}
		// A single updating line, not a scrolling log: the user's browser is
		// already showing a frozen terminal, and the launcher's job is to say
		// whether it is working on it.
		fmt.Fprintf(s.out, "\rreconnecting… attempt %d, next in %ds        ", attempt, int(delay.Seconds()))
		s.state.emit(StateReconnecting, fmt.Sprintf("attempt %d, next in %ds", attempt, int(delay.Seconds())))
		wait, deadline := time.NewTimer(delay), time.Now().Add(delay)
		knocked := false
		browserWaits := func() {
			fmt.Fprintf(s.out, "\rthe browser is waiting; reconnecting now%s\n", strings.Repeat(" ", 17))
			s.state.emit(StateReconnecting, "the browser is waiting")
		}
	backoff:
		for {
			select {
			case <-ctx.Done():
				wait.Stop()
				fmt.Fprintln(s.out)
				s.state.emit(StateStopped, "")
				return nil
			case <-wait.C:
				if knocked {
					browserWaits()
				}
				break backoff
			case <-s.foreground:
				// Back in the foreground: try now, and start the backoff over.
				wait.Stop()
				fmt.Fprintf(s.out, "\rback in the foreground; reconnecting now%s\n", strings.Repeat(" ", 18))
				s.state.emit(StateReconnecting, "back in the foreground")
				delay = backoffMin / 2 // doubled below, back to backoffMin
				break backoff
			case <-s.netReady:
				// A new network the server is reachable on: try it now, and start
				// the backoff over — this is a fresh network, not a flapping one.
				wait.Stop()
				fmt.Fprintf(s.out, "\rnetwork changed; reconnecting now%s\n", strings.Repeat(" ", 24))
				s.state.emit(StateReconnecting, "network changed")
				delay = backoffMin / 2 // doubled below, back to backoffMin
				break backoff
			case <-s.kick:
				// The browser is trying to connect: someone is looking at the
				// page, so try now — no sooner than kickGap after the last
				// attempt began. The backoff itself keeps growing: the server
				// may well still be unreachable.
				if soonest := started.Add(kickGap); time.Now().Before(soonest) {
					if soonest.Before(deadline) {
						wait.Reset(time.Until(soonest))
						deadline = soonest
						knocked = true
					}
					continue
				}
				wait.Stop()
				browserWaits()
				break backoff
			}
		}
		fmt.Fprintf(s.out, "\r%s\r", strings.Repeat(" ", 48))
		if delay < backoffMax {
			delay *= 2
			if delay > backoffMax {
				delay = backoffMax
			}
		}
	}
}

// boundStuck calls stuck if the attempt that began at started is still not up
// nudgeStuck after it began (at once if that is already past), unless ctx ends
// first.
func (s *supervisor) boundStuck(ctx context.Context, started time.Time, up *atomic.Bool, stuck func()) {
	limit := s.nudgeStuck
	if limit == 0 {
		limit = defaultNudgeStuck
	}
	s.boundStuckAfter(ctx, started, limit, up, stuck)
}

func (s *supervisor) quickCheckLimit() time.Duration {
	if s.quickCheck > 0 {
		return s.quickCheck
	}
	return defaultQuickCheck
}

func (s *supervisor) wakeStuckLimit() time.Duration {
	if s.wakeStuck > 0 {
		return s.wakeStuck
	}
	return defaultWakeStuck
}

// boundStuckAfter is boundStuck with its own limit.
func (s *supervisor) boundStuckAfter(ctx context.Context, started time.Time, limit time.Duration, up *atomic.Bool, stuck func()) {
	if wait := time.Until(started.Add(limit)); wait > 0 {
		t := time.NewTimer(wait)
		defer t.Stop()
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
	if !up.Load() && ctx.Err() == nil {
		stuck()
	}
}

// watch polls the forwarded port until webtmux answers — opening the browser
// on the first success ever — and then keeps polling for the life of this
// attempt, calling dead once the forward has failed healthFails checks in a
// row. Failures before the first answer never count: a slow start is the
// readiness timeout's business, not a reason to kill a connection mid-setup.
func (s *supervisor) watch(ctx context.Context, client *http.Client, reconnect bool, up *atomic.Bool, dead func()) {
	probe := s.url
	if !s.awaitAnswer(ctx, client, probe) {
		if ctx.Err() == nil && s.onNoAnswer != nil && s.onNoAnswer() {
			dead()
			return
		}
		if ctx.Err() == nil && !s.opened.Load() {
			fmt.Fprintf(s.out, "warning: %s did not answer within 30s\n", s.url)
		}
		return
	}
	up.Store(true)
	if s.opened.CompareAndSwap(false, true) {
		fmt.Fprintf(s.out, "ready: %s\n", s.url)
		s.state.emit(StateReady, s.url)
		switch {
		case s.signIn != nil:
			if err := s.signIn(); err != nil {
				fmt.Fprintf(s.out, "(%v)\n", err)
			}
		case !s.noBrowser && s.open != nil:
			if err := s.open(s.url); err != nil {
				fmt.Fprintf(s.out, "(could not open a browser: %v)\n", err)
			}
		}
	} else {
		if reconnect {
			fmt.Fprintf(s.out, "\rreconnected: %s        \n", s.url)
		}
		s.state.emit(StateReady, s.url)
	}
	every, limit := s.healthEvery, s.healthFails
	if every == 0 {
		every = defaultHealthEvery
	}
	if limit == 0 {
		limit = defaultHealthFails
	}
	if watchHealth(ctx, client, probe, every, limit) {
		dead()
	}
}

// awaitAnswer polls until url answers or 30s pass.
func (s *supervisor) awaitAnswer(ctx context.Context, client *http.Client, url string) bool {
	deadline := time.Now().Add(30 * time.Second)
	for time.Now().Before(deadline) {
		select {
		case <-ctx.Done():
			return false
		case <-time.After(150 * time.Millisecond):
		}
		if answers(ctx, client, url) {
			return true
		}
	}
	return false
}

// watchHealth returns true once url has failed limit consecutive checks, or
// false when ctx ends first.
func watchHealth(ctx context.Context, client *http.Client, url string, every time.Duration, limit int) bool {
	fails := 0
	for {
		select {
		case <-ctx.Done():
			return false
		case <-time.After(every):
		}
		if answers(ctx, client, url) {
			fails = 0
			continue
		}
		if ctx.Err() != nil {
			return false // the attempt ended under the request; not a verdict
		}
		if fails++; fails >= limit {
			return true
		}
	}
}

// answers reports whether webtmux is reachable through the forward. 401 counts:
// it is up and asking for a sign-in — the launcher's own webtmux, whose pages
// need the browser's session cookie, or an adopted instance's basic auth.
//
// The request carries probeHeader, which webtmux leaves out of its request log:
// a check every 5s would otherwise be most of that log. Ending ctx abandons
// the check.
func answers(ctx context.Context, client *http.Client, url string) bool {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return false
	}
	req.Header.Set(probeHeader, "health")
	resp, err := client.Do(req)
	if err != nil {
		return false
	}
	resp.Body.Close()
	return resp.StatusCode == http.StatusOK || resp.StatusCode == http.StatusUnauthorized
}

// answersWithin is answers with a deadline of its own, shorter than the
// client's: the quick check of a foreground return or a network change.
func answersWithin(ctx context.Context, client *http.Client, url string, d time.Duration) bool {
	cctx, cancel := context.WithTimeout(ctx, d)
	defer cancel()
	return answers(cctx, client, url)
}

// IsPortCollision recognises webtmux failing to bind the remote port. webtmux
// has no --port 0, so the port is chosen blind and a collision can only be
// detected here.
func IsPortCollision(stderr string) bool {
	s := strings.ToLower(stderr)
	return strings.Contains(s, "address already in use") ||
		(strings.Contains(s, "bind") && strings.Contains(s, "in use"))
}

// tailWriter keeps the last few KB of a stream for post-mortem matching.
type tailWriter struct{ buf []byte }

func (t *tailWriter) Write(p []byte) (int, error) {
	t.buf = append(t.buf, p...)
	if len(t.buf) > 8192 {
		t.buf = t.buf[len(t.buf)-8192:]
	}
	return len(p), nil
}

func (t *tailWriter) String() string { return string(t.buf) }
