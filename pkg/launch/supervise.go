package launch

// Supervision, readiness and the browser.
//
// tmuxtogo is disposable — the tmux server holds all the state and outlives it.
// So there is no remote daemon to supervise, no PID file, no orphan to reap.
// One SSH invocation carries both the forward and the remote process; the
// connection dying kills tmuxtogo with it, and the restart re-attaches to tmux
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
	"sync"
	"sync/atomic"
	"time"

	"tmuxtogo/pkg/launch/ladder"
)

type supervisor struct {
	ssh       Transport
	local     int
	remote    int
	remoteCmd func() string // nil / returns "" for adopt mode's bare forward
	// ensureInstalled runs before rung 3's rebuild starts tmuxtogo: it checks that the deployed
	// binary is still on the target (one test -x) and, when it is gone, deploys it again and
	// recreates the base session (user, 2026-12-10: the review server, recreated, left the phone
	// retrying a missing binary every 30 s). nil: nothing to install (adopt mode).
	ensureInstalled func() error
	// forwardTo is the far end of the -L; nil means 127.0.0.1:<remote>.
	forwardTo func() string
	url       string
	out       io.Writer

	// stdinLine is written to the remote command's stdin, one line, before
	// each attempt: how the sign-in key reaches tmuxtogo without being in its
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
	// onPortCollision lets the caller reallocate a remote port when tmuxtogo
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
	// wakeStuck is how old an attempt still not up may be at a foreground
	// return (or a wake) and still be waited for rather than started over.
	// Zero means defaultWakeStuck; tests shorten it.
	wakeStuck time.Duration

	// netReady fires when the network changed, or the machine woke from sleep,
	// and the SSH server is reachable again. run starts it with netWatch
	// (Env.NetReady) unless a test set it; local mode has no network between
	// it and tmuxtogo, so none, and neither has a front-end without a watcher.
	netReady <-chan struct{}
	netWatch func(ctx context.Context, target string, woke func()) <-chan struct{}
	// state hears the supervisor's progress (Deps.State); nil for none.
	state stateFunc
	// lastState is the kind of the last state reported through emit.
	lastState atomic.Value
	// host is the front-end's part in the ladder (Deps.Ladder): rungs above
	// 3, events, and listeners for the ladder's states and lines; nil none.
	host *LadderHost
	// advise words the advice in its errors (Deps.Advise); nil for the
	// command line's.
	advise advisor

	// Over SSH the launcher owns the browser's port and pipes it to the
	// current attempt's forward (see front.go); each browser connection lands
	// on kick. Local mode has neither: cur stays empty and kick nil.
	cur atomic.Pointer[liveAttempt]
	// frontHandler, when set, answers /_launcher/ requests on the front
	// (services.go).
	frontHandler http.Handler
	services     *ServiceManager
	// launchToken is the launch key's page socket token (launchauth
	// Key.PageSocketToken), required on every /_launcher/ request on the
	// desktop and on the phone alike; "" refuses every one (front_http.go).
	launchToken string
	// openFragment is added to the address opened in the browser (never
	// printed or logged): an adopted launcher's minted token as "#wlt=<token>".
	openFragment string
	// handoff: launchToken was minted here (adopted tmuxtogo, no launch key),
	// so /_launcher/handoff gives it to the page this front served (see
	// handoffAllowed). Off, the page has the token another way.
	handoff bool
	// cookieName is tmuxtogo's session cookie name, never passed to a private
	// service (cookies on 127.0.0.1 are shared across ports).
	cookieName string
	// tmuxPath is the remote tmux for the services option read ("" = tmux).
	tmuxPath string
	kick     chan struct{}
	// spareAfter is how long a foreground event's check of the SSH connection
	// may take before a spare is dialled (spareIfSlow); zero means
	// defaultSpareAfter. Tests shorten it.
	spareAfter time.Duration
	// traffic counts what the front carries (see traffic.go), reported every
	// trafficEvery; zero means defaultTrafficEvery, negative never.
	traffic      traffic
	trafficEvery time.Duration
	// trafficLogTo, if set, writes the traffic log (see traffic_log.go), which
	// is at trafficLogWhere; setTrafficLog sets both. Tests replace it.
	trafficLogTo    func(ctx context.Context, content []byte) error
	trafficLogWhere string
	// pages is the launcher socket's registry and the desktop's rung 4
	// (pages.go); nil without one (Deps.PageSockets unset, a front-end ladder,
	// local or adopt mode). frontLineWait bounds the front's wait for the rest
	// of a request line it routes on (front.go); zero means the default.
	pages         *pageHub
	frontLineWait time.Duration
	// frontListen listens on the browser's address again in rung 1's rebuild
	// (front.go listenFrontAgain); nil means net.Listen. Tests replace it.
	frontListen func(g Grant, addr string) (net.Listener, error)
	// start begins each attempt; nil means s.ssh.Start. Tests replace it.
	start func(ctx context.Context, spec AttemptSpec) (Attempt, error)

	// verify is the fast start's discovery verdict on the remembered server
	// (fastadopt.go): rung 3 fails once it refutes it, and its rebuild then
	// hands the session to full discovery. nil: no fast start.
	verify *adoptVerify
	// handover: rung 3 handed the session over (the ladder's stop is no
	// news to the front-end, whose next states come from the new ladder).
	handover atomic.Bool
	// runsAfter numbers this ladder's runs after the one that handed over.
	runsAfter uint64

	// Set by run: its context, the ladder, and the fatal error a rung hands
	// it (an attempt that can never work).
	ctx    context.Context
	runner *ladder.Runner
	fatal  chan error
	// The liveness pipe (see run); nil in adopt mode.
	livePipe, livePipeW *os.File

	mu       sync.Mutex
	curRec   *attemptRec // the current attempt (rungs.go)
	fatalErr error

	// The front's current listener (nil while rung 1's rebuild replaces it),
	// a channel closed when it is replaced (serveFront waits on it), its
	// fixed address, whether its accept loop ended, and serveFront's context.
	frontMu   sync.Mutex
	frontL    net.Listener
	frontGen  chan struct{}
	frontAt   string
	frontDead bool
	frontCtx  context.Context

	// onState's own (the ladder calls it one state at a time).
	seenRun, saidRun ladder.RunID
	lastPhase        ladder.Phase
	fromRunning      bool       // the current run began with the ladder running
	healthMu         sync.Mutex // run's exit stops the health check too
	healthStop       context.CancelFunc
	runStart         atomic.Value // time.Time the last run began
}

// liveAttempt is the attempt the front and the health checks go through.
type liveAttempt struct{ Attempt }

// The back-off (1, 2, 4 … 30 s after a failed rebuild, reset once the ladder
// reaches running) and the check and rebuild deadlines are the ladder's
// (ladder.DefaultBackoff, ladder.Builtin).
const (
	// The health check while the ladder is running: a tunnel that fails this
	// many checks in a row is reported lost (Dropped). ~15s, in step with the
	// ssh keepalive: whichever notices first wins, and this one also catches
	// what keepalives cannot — a connection the server still answers while
	// the forward behind it is wedged.
	defaultHealthEvery = 5 * time.Second
	defaultHealthFails = 3

	// How old an attempt still not up may be, when a network change starts a
	// run, and still be waited for (adopted) rather than started over. A
	// connection dialled just as a phone or laptop woke can hang in its setup
	// — a TCP connect or a session open on a route that is gone — until the
	// SSH keepalives give up (~45-60s). Not at once, though: a Wi-Fi join
	// reports each address as a change, and a tunnel still connecting on the
	// first one is not stuck.
	defaultNudgeStuck = 6 * time.Second

	// The same after a foreground return or a wake: a stronger signal (the
	// person is looking now, and a suspended app's connection is dead more
	// often than not), so an attempt not up after this is started over.
	defaultWakeStuck = 2 * time.Second

	// probeHeader marks the launcher's own health checks; tmuxtogo's request
	// log skips requests carrying it (server/middleware.go).
	probeHeader = "X-TmuxToGo-Probe"
)

// run supervises the connection until ctx is cancelled (Ctrl-C). The
// connection ladder (pkg/launch/ladder) owns recovery: every event — the
// start, a network change or wake, a foreground return, the browser knocking,
// the attempt ending, the health check failing — starts a run from rung 1,
// and the first failed check rebuilds that rung and every rung above it
// (rungs.go). run itself only turns signals into events.
func (s *supervisor) run(ctx context.Context) error {
	s.ctx = ctx
	s.fatal = make(chan error, 1)

	// The remote wrapper waits for stdin EOF to learn that we are gone (see
	// tieToConnection). Hand ssh the read end of a pipe we hold open and never
	// write to: it stays open exactly as long as this process lives, signal or
	// no signal, and closes even on SIGKILL. Passing the terminal instead would
	// let a stray keystroke reach it, and /dev/null would read EOF immediately
	// and kill tmuxtogo the moment it started.
	//
	// One pipe for the whole supervisor, not one per attempt: os/exec passes an
	// *os.File straight through without closing it, so reusing it costs nothing
	// and avoids leaking a descriptor pair per reconnect.
	if s.remoteCmd != nil {
		pr, pw, err := os.Pipe()
		if err != nil {
			return fmt.Errorf("creating the liveness pipe: %v", err)
		}
		s.livePipe, s.livePipeW = pr, pw
		defer pr.Close()
		defer pw.Close() // held open until run returns — that IS the liveness signal
	}
	if !s.ssh.Local() {
		l, err := listenFront(newGrant("rung 1 setup: the browser's port at start"), s.local)
		if err != nil {
			return err
		}
		defer l.Close()
		s.setFront(l)
		// Its own context, ended whenever run returns (an error return too):
		// the close on the way out must not look like a listener taken away.
		frontCtx, stopFront := context.WithCancel(ctx)
		defer stopFront()
		s.kick = make(chan struct{}, 1)
		if s.pages != nil && s.host == nil {
			s.pages.start()
			defer s.pages.close()
		}
		defer s.startServices(frontCtx)()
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
	prewarm, _ := s.ssh.(Prewarmer)
	var woke atomic.Bool // the next netReady follows a wake from sleep
	if s.netReady == nil && !s.ssh.Local() && s.netWatch != nil {
		s.netReady = s.netWatch(ctx, s.ssh.Target(), func() {
			woke.Store(true)
			fmt.Fprintf(s.out, "\rwoke from sleep; checking the connection%s\n", strings.Repeat(" ", 16))
		})
	}

	remote := remoteRung{s: s}
	rungs := []ladder.Rung{listenerRung{s}, sshRung{s}, remote}
	var hostEvents <-chan ladder.Event
	onState, onLog := s.onState, func(line string) { fmt.Fprintf(s.out, "\r%s\n", line) }
	if h := s.host; h != nil {
		rungs = append(rungs, h.Rungs...)
		// An adopted tmuxtogo is up already, so its rung 3 rebuild overlaps the
		// front-end's page rebuilds: the page sockets reach it through the same
		// listener and tunnel, so their success proves rung 3 as its own answer
		// does, whichever comes first (the ladder records which). Not for a
		// tmuxtogo this launcher starts: the page would only fail until it is up.
		if s.remoteCmd == nil {
			for i, r := range h.Rungs {
				if r.Spec().Name == "sockets" {
					remote.provedBy = 4 + i
					rungs[2] = remote
				}
			}
		}
		hostEvents = h.Events
		if h.State != nil {
			onState = func(st ladder.State) {
				s.onState(st)
				if st.Phase == ladder.PhaseStopped && s.handover.Load() {
					return
				}
				h.State(st)
			}
		}
		if h.Log != nil {
			onLog = func(line string) { fmt.Fprintf(s.out, "\r%s\n", line); h.Log(line) }
		}
	}
	if p := s.pages; p != nil && s.host == nil && !s.ssh.Local() {
		// The desktop's rung 4: the pages on the launcher socket (pages.go).
		// Only with no front-end ladder: the app brings its own page rungs.
		rungs = append(rungs, pageSocketsRung{p})
		names := make([]string, len(rungs))
		for i, r := range rungs {
			names[i] = r.Spec().Name
		}
		p.bind(names, len(rungs), s.kickNow)
		hostEvents = p.events
		onState = func(st ladder.State) { s.onState(st); p.state(st) }
	}
	s.runner = ladder.NewRunner(ladder.RunnerConfig{Rungs: rungs, OnState: onState, OnLog: onLog, RunsAfter: ladder.RunID(s.runsAfter)})
	if v := s.verify; v != nil {
		// A refutation that comes later is a loss of rung 3: a run from rung 1.
		v.watch(func() {
			if e := v.verdict(); e != nil {
				s.runner.Event(ladder.Event{Kind: ladder.EventDropped, Rung: 3, Detail: "discovery: " + e.why})
			}
		})
	}
	defer s.stopHealth()
	var spare *time.Timer // spareIfSlow's wait, if one is under way
	defer func() {
		if spare != nil {
			spare.Stop()
		}
	}()
	s.runner.Event(ladder.Event{Kind: ladder.EventStart})
	knockPending := false
	for {
		select {
		case <-ctx.Done():
			s.runner.Stop()
			s.retire(nil) // going away with the context anyway; its end is no news
			s.emit(StateStopped, "")
			return nil // Ctrl-C
		case err := <-s.fatal:
			s.runner.Stop()
			s.retire(nil)
			var re *rediscoverError
			if errors.As(err, &re) {
				re.runsAfter = uint64(s.runner.State().Run)
			}
			return err
		case ev := <-hostEvents:
			if s.absorbPageEvent(ev) {
				continue
			}
			// The front-end's own event (the app: a scene foreground, a network
			// path change, Retry, a failed navigation, a page socket closed).
			if ev.Kind == ladder.EventForeground {
				if s.runner.State().Phase != ladder.PhaseBackoff {
					fmt.Fprintf(s.out, "\rback in the foreground; checking the connection%s\n", strings.Repeat(" ", 10))
				}
			}
			s.hostEvent(ev)
			if ev.Kind == ladder.EventForeground && prewarm != nil {
				spare = s.spareIfSlow(ctx, prewarm, spare)
			}
		case <-s.netReady:
			if woke.Swap(false) {
				s.event(ladder.EventWake)
			} else {
				s.event(ladder.EventNetwork)
			}
		case <-s.kick:
			// The browser opened a connection: someone is looking at the page.
			// With the tunnel up, check it now (one run at a time: a page load
			// opens several connections at once); mid-back-off, try now — no
			// sooner than kickGap after the last run began, so a page mid
			// retry-burst against a server that refuses at once does not turn
			// the back-off into a tight loop. A run in flight already brings
			// the tunnel back; the connection is held meanwhile (pipeFront).
			switch s.runner.State().Phase {
			case ladder.PhaseRunning:
				knockPending = false
				s.runner.Event(ladder.Event{Kind: ladder.EventBrowser})
			case ladder.PhaseBackoff:
				if wait := time.Until(s.lastRunStart().Add(kickGap)); wait > 0 {
					if !knockPending {
						knockPending = true
						time.AfterFunc(wait, s.kickNow)
					}
					continue
				}
				knockPending = false
				s.event(ladder.EventBrowser)
			}
		}
	}
}

// defaultSpareAfter is how long a foreground check of the SSH connection may
// take before a spare connection is dialled. A live connection answers the
// check (one forward opened and closed) in a round trip, well under a second
// even on cellular; one that has not answered by then is likely gone, and the
// spare's dial then overlaps the rest of the check (its deadline is 2 s).
const defaultSpareAfter = time.Second

// spareIfSlow dials a spare connection (Prewarmer) for the run a foreground
// event started, only if that run has not verified the SSH connection
// (rung 2) by spareAfter. It used to dial one on every foreground event, and
// 78% of them were closed unused (the phone, 2026-12-25: 36 spare dials, 28
// unused): a connection that answers needs none. It returns the wait's timer;
// prev, a wait for an earlier event, is stopped (a newer run supersedes it).
func (s *supervisor) spareIfSlow(ctx context.Context, p Prewarmer, prev *time.Timer) *time.Timer {
	if prev != nil {
		prev.Stop()
	}
	run := s.runner.State().Run
	after := s.spareAfter
	if after <= 0 {
		after = defaultSpareAfter
	}
	return time.AfterFunc(after, func() {
		st := s.runner.State()
		if ctx.Err() != nil || st.Run != run || st.Phase != ladder.PhaseChecking || st.Verified >= 2 {
			return // answered, rebuilding (which dials itself), or superseded
		}
		fmt.Fprintf(s.out, "\rthe connection has not answered in %s; dialling a spare%s\n", after, strings.Repeat(" ", 10))
		p.Prewarm(WithGrant(ctx, newGrant("rung 2: a spare for the next rebuild, its foreground check slow")))
	})
}

// absorbPageEvent drops a desktop page's socket-closed while the ladder backs
// off: back-off follows a failed rebuild of a rung at or below the page
// sockets, so the run at its end rebuilds them anyway, and a page whose reopen
// failed closing its socket late must not cut the ladder's one back-off short
// (desktop-page-reopen-fails). The app's events are left alone.
func (s *supervisor) absorbPageEvent(ev ladder.Event) bool {
	if s.host != nil || ev.Kind != ladder.EventSocketClosed || s.runner.State().Phase != ladder.PhaseBackoff {
		return false
	}
	fmt.Fprintf(s.out, "\rladder: back-off absorbs %s %d (%s)\n", ev.Kind, ev.Rung, ev.Detail)
	return true
}

// noConnection hears that a command found no connection up
// (AttemptSpec.Lost). While the ladder is running that is news: a run from
// rung 1. Otherwise the ladder is already on it, and a command asked meanwhile
// (a services poll) must not cut its back-off short.
func (s *supervisor) noConnection(detail string) {
	if s.runner == nil || s.runner.State().Phase != ladder.PhaseRunning {
		return
	}
	s.runner.Event(ladder.Event{Kind: ladder.EventDropped, Rung: 2, Detail: detail})
}

// event starts a ladder run for kind; one that cuts a back-off short says so.
func (s *supervisor) event(kind ladder.EventKind) {
	if s.runner.State().Phase == ladder.PhaseBackoff {
		why := map[ladder.EventKind]string{
			ladder.EventForeground: "back in the foreground",
			ladder.EventNetwork:    "network changed",
			ladder.EventWake:       "woke from sleep",
			ladder.EventBrowser:    "the browser is waiting",
			ladder.EventRetry:      "asked to reconnect",
		}[kind]
		if why != "" {
			fmt.Fprintf(s.out, "\r%s; reconnecting now%s\n", why, strings.Repeat(" ", 16))
			s.emit(StateReconnecting, why)
		}
	}
	s.runner.Event(ladder.Event{Kind: kind})
}

// hostEvent starts a run for a front-end event; one that cuts a back-off
// short says so, as event does. A rung-tagged event (the page's socket
// closed: rung 5; a failed navigation: rung 4) keeps its rung, so a run
// rebuilding that rung absorbs it.
func (s *supervisor) hostEvent(ev ladder.Event) {
	if ev.Rung == 0 {
		s.event(ev.Kind)
		return
	}
	s.runner.Event(ev)
}

func (s *supervisor) lastRunStart() time.Time {
	if t, ok := s.runStart.Load().(time.Time); ok {
		return t
	}
	return time.Time{}
}

// onState follows the ladder (its states arrive in order, one at a time): it
// runs the health check while the ladder is running, and words what a run
// does for the console and the front-end's state.
func (s *supervisor) onState(st ladder.State) {
	if st.Phase == ladder.PhaseRunning && s.verify.refutation() != nil && !s.handover.Load() {
		// The fast start's refutation came while its Dropped(3) was absorbed
		// (rung 3 was being rebuilt and answered): it is still a loss of rung 3.
		go s.runner.Event(ladder.Event{Kind: ladder.EventDropped, Rung: 3, Detail: "discovery: " + s.verify.refutation().why})
	}
	if st.Phase == ladder.PhaseRunning {
		s.startHealth()
	} else {
		s.stopHealth()
	}
	if st.Run != s.seenRun && st.Phase == ladder.PhaseChecking {
		s.seenRun = st.Run
		s.runStart.Store(time.Now())
		s.fromRunning = s.lastPhase == ladder.PhaseRunning
	}
	switch st.Phase {
	case ladder.PhaseRebuilding:
		if s.saidRun != st.Run {
			s.saidRun = st.Run
			s.sayRebuild(st)
		}
	case ladder.PhaseBackoff:
		// A single updating line, not a scrolling log: the user's browser is
		// already showing a frozen terminal, and the launcher's job is to say
		// whether it is working on it.
		secs := int(st.Backoff.Round(time.Second) / time.Second)
		fmt.Fprintf(s.out, "\rreconnecting… attempt %d, next in %ds        ", st.Failures, secs)
		s.emit(StateReconnecting, fmt.Sprintf("attempt %d, next in %ds", st.Failures, secs))
	}
	if st.Phase == ladder.PhaseRunning {
		// Rung 3 proved by the page sockets (an overlapped rebuild) before its
		// own answer: the attempt is up, and ready is said now, not when that
		// answer comes.
		if a := s.current(); a != nil && !a.up.Load() && a.alive() {
			s.ready(a)
			s.lastPhase = st.Phase
			return
		}
		// A run that rebuilt only the page's rungs (4-6) never passes rung 3's
		// ready; whatever it reported before (reconnecting, ended), the
		// connection is up now.
		if k, _ := s.lastState.Load().(string); k == StateReconnecting || k == StateEnded {
			s.emit(StateReady, s.url)
		}
	}
	s.lastPhase = st.Phase
}

// emit reports a state to the front-end and remembers its kind.
func (s *supervisor) emit(kind, detail string) {
	s.lastState.Store(kind)
	s.state.emit(kind, detail)
}

// sayRebuild words the first rebuild of a run: a connection that was up and
// failed its check after an event.
func (s *supervisor) sayRebuild(st ladder.State) {
	if !s.fromRunning {
		s.emit(StateReconnecting, "connecting")
		return
	}
	var line, why string
	switch st.Reason {
	case ladder.EventNetwork:
		line, why = "network changed and the tunnel stopped answering; reconnecting now", "network changed"
	case ladder.EventBrowser:
		line, why = "the browser reconnected and the tunnel was not answering; reconnecting now", "the browser is waiting"
	case ladder.EventForeground:
		line, why = "back in the foreground and the connection did not answer; reconnecting now", "back in the foreground"
	case ladder.EventWake:
		line, why = "woke from sleep and the connection did not answer; reconnecting now", "woke from sleep"
	case ladder.EventSocketClosed:
		if st.Rung > 3 {
			line, why = "the browser's terminal connection closed; reconnecting it", "the terminal connection closed"
		} else {
			line, why = "the browser's terminal connection closed and the tunnel was not answering; reconnecting now", "the terminal connection closed"
		}
	default:
		why = "reconnecting now"
	}
	if line != "" {
		fmt.Fprintf(s.out, "\r%s\n", line)
	}
	s.emit(StateReconnecting, why)
}

// startHealth checks the tunnel every healthEvery while the ladder is
// running. healthFails failures in a row (~15 s, in step with the ssh
// keepalive; it also catches what keepalives cannot — a connection the server
// still answers while the forward behind it is wedged) are a loss the ladder
// hears of (Dropped(remote)). This is an event source, not a recovery: the
// ladder decides what to rebuild.
func (s *supervisor) startHealth() {
	s.healthMu.Lock()
	defer s.healthMu.Unlock()
	if s.healthStop != nil {
		return
	}
	a := s.current()
	if a == nil {
		return
	}
	ctx, stop := context.WithCancel(s.ctx)
	s.healthStop = stop
	every, limit := s.healthEvery, s.healthFails
	if every == 0 {
		every = defaultHealthEvery
	}
	if limit == 0 {
		limit = defaultHealthFails
	}
	go func() {
		if !watchHealth(ctx, a.client, s.url, every, limit) || s.current() != a {
			return
		}
		if s.ssh.Local() {
			fmt.Fprintf(s.out, "\rtmuxtogo stopped answering; restarting\n")
		} else {
			fmt.Fprintf(s.out, "\rtunnel stopped answering; reconnecting\n")
		}
		s.emit(StateEnded, "stopped answering")
		s.runner.Event(ladder.Event{Kind: ladder.EventDropped, Rung: 3, Detail: "stopped answering"})
	}()
}

func (s *supervisor) stopHealth() {
	s.healthMu.Lock()
	defer s.healthMu.Unlock()
	if s.healthStop != nil {
		s.healthStop()
		s.healthStop = nil
	}
}

func (s *supervisor) nudgeStuckLimit() time.Duration {
	if s.nudgeStuck > 0 {
		return s.nudgeStuck
	}
	return defaultNudgeStuck
}

func (s *supervisor) wakeStuckLimit() time.Duration {
	if s.wakeStuck > 0 {
		return s.wakeStuck
	}
	return defaultWakeStuck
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

// answers reports whether tmuxtogo is reachable through the forward. 401 counts:
// it is up and asking for a sign-in — the launcher's own tmuxtogo, whose pages
// need the browser's session cookie, or an adopted instance's basic auth.
//
// The request carries probeHeader, which tmuxtogo leaves out of its request log:
// a check every 5s would otherwise be most of that log. Ending ctx abandons
// the check.
func answers(ctx context.Context, client *http.Client, url string) bool {
	return answerErr(ctx, client, url) == nil
}

// answerErr is answers with the reason it did not answer.
func answerErr(ctx context.Context, client *http.Client, url string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set(probeHeader, "health")
	resp, err := client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return context.Cause(ctx)
		}
		return errors.New(shortErr(err))
	}
	resp.Body.Close()
	if resp.StatusCode == http.StatusOK || resp.StatusCode == http.StatusUnauthorized {
		return nil
	}
	return fmt.Errorf("answered %d", resp.StatusCode)
}

// IsPortCollision recognises tmuxtogo failing to bind the remote port. tmuxtogo
// has no --port 0, so the port is chosen blind and a collision can only be
// detected here.
func IsPortCollision(stderr string) bool {
	s := strings.ToLower(stderr)
	return strings.Contains(s, "address already in use") ||
		(strings.Contains(s, "bind") && strings.Contains(s, "in use"))
}
