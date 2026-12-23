package launch

// The launcher's rungs 1–3 of the connection ladder (pkg/launch/ladder;
// plan-connection-ladder.md in tmuxtogo-ios, item 98): each rung has one check
// with a deadline and one rebuild, and the ladder alone decides when to run
// them. Nothing here retries on its own schedule or watches anything; what
// used to be the supervisor loop's policy (when to check, when to restart,
// how long to back off) is the ladder's.
//
//  1. listener: every local listener the session needs accepts a connection:
//     the browser's port and each configured service's listener (services.go;
//     item 284, user 2026-12-04: "include needed port connectivity in our
//     connection ladder"). Rebuild: listen again, at the same address, on each
//     one that refused or whose accept loop ended (listenFrontAgain,
//     ServiceManager.Relisten); a service moves only when its address is
//     taken. Nothing else repairs a listener: listening takes a Grant
//     (grant.go, connectivity_lint_test.go). Local
//     mode has no front and no services, so the rung is always alive there.
//  2. ssh: the attempt is alive and its forward opens a connection. Rebuild:
//     start a new attempt (or adopt one still coming up), and wait until its
//     forward opens. Local mode: the attempt is the tmuxtogo process.
//  3. remote: tmuxtogo answers an HTTP request through the forward. Rebuild:
//     wait for the attempt's tmuxtogo to answer, starting a new attempt when
//     the current one cannot be the answer (it answered before, or it is too
//     old to still be coming up).
//
// One SSH invocation carries both the forward and tmuxtogo (see supervise.go),
// so rebuilding rung 3 alone may mean restarting the attempt; rebuilding 2
// then 3 in one run adopts the attempt 2 started.

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"tmuxtogo/pkg/launch/ladder"
)

// attemptRec is one attempt as the rungs see it.
type attemptRec struct {
	att     Attempt
	client  *http.Client // the launcher's own checks, straight to the forward
	started time.Time    // wall clock: an attempt that spanned a sleep is old
	run     ladder.RunID // the run whose rebuild started it
	tail    *tailWriter  // the attempt's stderr, for its post-mortem
	done    chan struct{}
	err     error // why it ended; set before done closes
	up      atomic.Bool
	retired atomic.Bool // ended by a rebuild, not by itself

	pmOnce sync.Once // its post-mortem is read once (it may move a port)
	pmErr  error
}

func (a *attemptRec) alive() bool {
	select {
	case <-a.done:
		return false
	default:
		return true
	}
}

// age is wall-clock time since the attempt started.
func (a *attemptRec) age() time.Duration { return time.Now().Round(0).Sub(a.started) }

// errRetryAttempt says an attempt ended for a reason that a new attempt fixes
// at once (a port collision): the rebuild starts another itself.
var errRetryAttempt = errors.New("retry")

// maxAttemptRetries bounds the immediate restarts inside one rebuild.
const maxAttemptRetries = 3

func (s *supervisor) current() *attemptRec {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.curRec
}

// localListener is one entry of rung 1's declaration: a local listener the
// session needs.
type localListener struct {
	name  string // for the log: "" for the browser's port, else "service <name>"
	addr  string // "" when none is listening (a rebuild left none)
	ended bool   // its accept loop ended
}

// declaredListeners is rung 1's declaration: the browser's port, then each
// configured service's listener (the services configuration is what the rung
// reads; it changes with the services list).
func (s *supervisor) declaredListeners() []localListener {
	s.frontMu.Lock()
	front := localListener{ended: s.frontDead}
	if s.frontL != nil {
		front.addr = s.frontL.Addr().String()
	}
	s.frontMu.Unlock()
	out := []localListener{front}
	if m := s.services; m != nil {
		for _, l := range m.Listeners() {
			out = append(out, localListener{name: "service " + l.Name, addr: l.Addr, ended: l.Ended})
		}
	}
	return out
}

// check connects to the listener and closes at once, sending nothing (the
// front and the services' listeners ignore such a connection: see frontConn
// and ServiceManager.pipe).
func (l localListener) check(ctx context.Context) error {
	prefix := ""
	if l.name != "" {
		prefix = l.name + " "
	}
	if l.addr == "" {
		return fmt.Errorf("%snot listening", prefix)
	}
	if err := dialErr(ctx, l.addr); err != nil {
		return fmt.Errorf("%srefused: %v", prefix, shortErr(err))
	}
	if l.ended {
		return fmt.Errorf("%saccept loop ended", prefix)
	}
	return nil
}

// checkListener is rung 1's check: every declared listener accepts a
// connection (the first that does not fails the rung).
func (s *supervisor) checkListener(ctx context.Context) error {
	if s.ssh.Local() {
		return nil
	}
	for _, l := range s.declaredListeners() {
		if err := l.check(ctx); err != nil {
			return err
		}
	}
	return nil
}

// relisten is rung 1's rebuild: each declared listener that refuses or whose
// accept loop ended is listened on again at its own address (the browser's
// port always there; a service elsewhere only when its address is taken).
// Those that accept are left alone.
func (s *supervisor) relisten(ctx context.Context, g Grant) error {
	if s.ssh.Local() {
		return nil
	}
	var errs []error
	if front := s.declaredListeners()[0]; front.check(ctx) != nil {
		if err := s.listenFrontAgain(ctx, g); err != nil {
			errs = append(errs, err)
		}
	}
	if m := s.services; m != nil {
		notes, err := m.Relisten(ctx, g)
		for _, n := range notes {
			fmt.Fprintf(s.out, "\r%s\n", n)
		}
		if err != nil {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

// setFront records the front's current listener; whoever waits for a new one
// (serveFront, after its accept loop ended) hears of it.
func (s *supervisor) setFront(l net.Listener) {
	s.frontMu.Lock()
	defer s.frontMu.Unlock()
	s.setFrontLocked(l)
}

func (s *supervisor) setFrontLocked(l net.Listener) {
	if s.frontGen != nil {
		close(s.frontGen)
	}
	s.frontL, s.frontGen, s.frontDead = l, make(chan struct{}), false
	if s.frontAt == "" {
		s.frontAt = l.Addr().String()
	}
}

// checkSSH is rung 2's check: the attempt is alive and, over SSH, its forward
// opens a connection (with an in-process SSH client, a channel open: one
// round trip).
func (s *supervisor) checkSSH(ctx context.Context) error {
	a := s.current()
	if a == nil {
		return errors.New("no connection")
	}
	if !a.alive() {
		return fmt.Errorf("ended: %v", a.err)
	}
	if s.ssh.Local() {
		return nil
	}
	c, err := a.att.Dial(ctx)
	if err != nil {
		return fmt.Errorf("forward: %v", shortErr(err))
	}
	c.Close()
	return nil
}

// checkRemote is rung 3's check: tmuxtogo answers through the forward.
func (s *supervisor) checkRemote(ctx context.Context) error {
	a := s.current()
	if a == nil {
		return errors.New("no connection")
	}
	if e := s.verify.refutation(); e != nil {
		return fmt.Errorf("the remembered tmuxtogo: %s", e.why)
	}
	if err := answerErr(ctx, a.client, s.url); err != nil {
		return err
	}
	if !a.up.Load() && ctx.Err() == nil {
		s.ready(a) // an attempt still coming up answered this run's check
	}
	return nil
}

// rebuildSSH is rung 2's rebuild: a new attempt, or the current one if it is
// still coming up and young enough to adopt; over SSH it is done once the
// forward opens.
func (s *supervisor) rebuildSSH(ctx context.Context, g Grant, run ladder.RunID) error {
	if e := s.verify.refutation(); e != nil {
		return s.handOver(ctx, e) // full discovery picks the forward's far end
	}
	for try := 0; ; try++ {
		a, err := s.ended()
		if err != nil {
			return err
		}
		if !s.adoptable(a, run, 2) {
			if a, err = s.startAttempt(ctx, g, run); err != nil {
				return err
			}
		}
		if s.ssh.Local() {
			s.verify.connected()
			return nil
		}
		err = s.awaitForward(ctx, a)
		if !errors.Is(err, errRetryAttempt) || try >= maxAttemptRetries {
			return err
		}
	}
}

// rebuildRemote is rung 3's rebuild: wait for the attempt's tmuxtogo to answer.
// The attempt this run's rung 2 started, or one still coming up and young
// enough, is waited for; any other is replaced first.
func (s *supervisor) rebuildRemote(ctx context.Context, g Grant, run ladder.RunID) error {
	// The fast start's remembered server, refuted by discovery: this rebuild
	// is full discovery, which Run makes as a new ladder (fastadopt.go).
	if e := s.verify.refutation(); e != nil {
		return s.handOver(ctx, e)
	}
	for try := 0; ; try++ {
		a, err := s.ended()
		if err != nil {
			return err
		}
		if !s.adoptable(a, run, 3) {
			if a, err = s.startAttempt(ctx, g, run); err != nil {
				return err
			}
		}
		err = s.awaitAnswer(ctx, a)
		if !errors.Is(err, errRetryAttempt) || try >= maxAttemptRetries {
			return err
		}
	}
}

// ended returns the current attempt, after reading the post-mortem of one
// that ended by itself before it answered (a port collision moves the port
// before the next attempt starts; a fatal end is returned).
func (s *supervisor) ended() (*attemptRec, error) {
	a := s.current()
	if a == nil {
		return nil, nil
	}
	select {
	case <-a.done:
	default:
		return a, nil
	}
	if err := s.postMortem(a); err != nil && s.isFatal(err) {
		return nil, err
	}
	return a, nil
}

// adoptable reports whether a rebuild of rung for run may wait for attempt a
// rather than start a new one: a is alive, has never answered, and is this
// run's own or still young. How young depends on what started the run, as
// the supervisor loop decided before the ladder: after a foreground return
// (or a wake, or the user) an attempt not up after wakeStuck most likely
// began on the connection that died; after a network change one not up after
// nudgeStuck is hanging in its setup; otherwise it gets the rebuild's whole
// deadline. A Wi-Fi join's addresses, each a network change, therefore do
// not restart a tunnel still connecting on the first.
func (s *supervisor) adoptable(a *attemptRec, run ladder.RunID, rung int) bool {
	if a == nil || !a.alive() || a.up.Load() {
		return false
	}
	if a.run == run {
		return true
	}
	limit := ladder.Builtin()[rung-1].RebuildDeadline
	if st := s.runner.State(); st.Run == run {
		switch st.Reason {
		case ladder.EventForeground, ladder.EventWake, ladder.EventRetry:
			limit = s.wakeStuckLimit()
		case ladder.EventNetwork:
			limit = s.nudgeStuckLimit()
		}
		if a.age() >= limit {
			s.sayRestart(st.Reason)
		}
	}
	return a.age() < limit
}

// sayRestart says why an attempt still coming up is started over.
func (s *supervisor) sayRestart(reason ladder.EventKind) {
	switch reason {
	case ladder.EventNetwork:
		fmt.Fprintf(s.out, "\rnetwork changed and the connection was still not up; connecting again now\n")
		s.emit(StateReconnecting, "network changed")
	case ladder.EventForeground:
		fmt.Fprintf(s.out, "\rback in the foreground and the connection did not answer; reconnecting now\n")
		s.emit(StateReconnecting, "back in the foreground")
	case ladder.EventWake:
		fmt.Fprintf(s.out, "\rwoke from sleep and the connection was still not up; connecting again now\n")
		s.emit(StateReconnecting, "woke from sleep")
	}
}

// startAttempt retires the current attempt and starts a new one for run.
func (s *supervisor) startAttempt(ctx context.Context, g Grant, run ladder.RunID) (*attemptRec, error) {
	if err := ctx.Err(); err != nil {
		return nil, context.Cause(ctx) // superseded: the newer run decides
	}
	s.retire(nil)
	remote := ""
	if s.remoteCmd != nil {
		// Rung 3's rebuild starts tmuxtogo, so it first makes sure tmuxtogo is installed: a
		// target whose disk was reset or whose cache was cleared since the last start has
		// neither the binary nor the session (DESIGN-ladder.md, rung 3).
		if s.ensureInstalled != nil {
			if err := s.ensureInstalled(); err != nil {
				fmt.Fprintf(s.out, "\rinstalling tmuxtogo on %s failed: %v\n", s.ssh.Where(), err)
				return nil, err
			}
		}
		remote = s.remoteCmd()
	}
	dest := fmt.Sprintf("127.0.0.1:%d", s.remote)
	if s.forwardTo != nil {
		dest = s.forwardTo()
	}
	spec := AttemptSpec{Grant: g, Lost: s.noConnection, Remote: remote, ForwardTo: dest}
	if s.livePipe != nil {
		spec.Stdin = s.livePipe
		if s.stdinLine != "" {
			// One line per attempt. Should an attempt die before its ssh read
			// the line, the next one finds two identical lines; the remote
			// shell reads the first and the stdin watcher swallows the rest.
			if _, err := io.WriteString(s.livePipeW, s.stdinLine+"\n"); err != nil {
				err = fmt.Errorf("writing to the remote command: %v", err)
				s.fail(err)
				return nil, err
			}
		}
	}
	// Surface ssh's own stderr rather than swallowing it — its messages are
	// better than anything we would invent — but keep a copy so a port
	// collision can be recognised.
	tail := &tailWriter{}
	spec.Stderr = io.MultiWriter(s.out, tail)
	spec.Stdout = s.out

	// The attempt lives as long as the supervisor, not as long as this
	// rebuild: a superseded run leaves it for the next run to check.
	att, err := s.start(s.ctx, spec)
	if err != nil {
		if s.ctx.Err() == nil {
			s.fail(err)
		}
		return nil, err
	}
	// The launcher's own checks go straight to the attempt's forward, so
	// they test the tunnel and never count as the browser knocking.
	client := &http.Client{Timeout: 3 * time.Second}
	if s.kick != nil {
		client.Transport = &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) { return att.Dial(ctx) },
		}
	}
	a := &attemptRec{att: att, client: client, started: time.Now().Round(0), run: run, tail: tail, done: make(chan struct{})}
	s.mu.Lock()
	s.curRec = a
	if s.kick != nil {
		s.cur.Store(&liveAttempt{att})
	}
	s.mu.Unlock()
	go s.watchEnd(a)
	return a, nil
}

// retire ends the current attempt on purpose (its end is no news); with only
// set, just when that is the current one.
func (s *supervisor) retire(only *attemptRec) {
	s.mu.Lock()
	a := s.curRec
	if a == nil || (only != nil && a != only) {
		s.mu.Unlock()
		return
	}
	s.curRec = nil
	s.cur.Store(nil)
	s.mu.Unlock()
	a.retired.Store(true)
	a.att.Kill()
	a.client.CloseIdleConnections()
}

// watchEnd waits for the attempt to end. An attempt that had answered and
// ended by itself is a loss the ladder hears of (Dropped(ssh)); one still
// coming up is the business of the rebuild waiting for it, and one retired
// is no news.
func (s *supervisor) watchEnd(a *attemptRec) {
	a.err = a.att.Wait()
	close(a.done)
	if a.retired.Load() || s.current() != a || !a.up.Load() || s.ctx.Err() != nil {
		return
	}
	err := s.postMortem(a)
	if errors.Is(err, errRetryAttempt) {
		err = errors.New("ended")
	}
	if s.ssh.Local() {
		fmt.Fprintf(s.out, "\rtmuxtogo ended: %v\n", a.err)
	} else {
		fmt.Fprintf(s.out, "\rconnection ended: %v\n", a.err)
	}
	s.emit(StateEnded, fmt.Sprint(a.err))
	s.runner.Event(ladder.Event{Kind: ladder.EventDropped, Rung: 2, Detail: err.Error()})
}

// postMortem reads why an attempt ended: errRetryAttempt when a new attempt
// fixes it at once, the fatal error when no attempt can (it is also handed to
// run), or the attempt's own error.
func (s *supervisor) postMortem(a *attemptRec) error {
	a.pmOnce.Do(func() { a.pmErr = s.readPostMortem(a) })
	return a.pmErr
}

func (s *supervisor) readPostMortem(a *attemptRec) error {
	alive := time.Now().Round(0).Sub(a.started)
	tail := a.tail.String()
	// A tmuxtogo from before launcher sign-in rejects the flag, and would fail
	// identically on every retry.
	if strings.Contains(tail, "flag provided but not defined") && strings.Contains(tail, "launcher-auth") {
		err := errors.New(withAdvice(fmt.Sprintf("the tmuxtogo on %s predates launcher sign-in (it has no --launcher-auth);\n"+
			"this launcher needs a tmuxtogo from its own release", s.ssh.Where()), " — ", s.advise.say(AdviceOldTmuxToGo, ""), ""))
		s.fail(err)
		return err
	}
	// The transport's own forward port was taken between picking and
	// binding it: start over, nothing to report.
	if fc, ok := a.att.(forwardCollider); ok && fc.ForwardCollision(tail) && alive < 10*time.Second {
		return errRetryAttempt
	}
	if s.onPortCollision != nil && IsPortCollision(tail) && alive < 10*time.Second {
		if p := s.onPortCollision(); p > 0 {
			s.emit(StateReconnecting, fmt.Sprintf("port %d was taken; retrying on %d", s.remote, p))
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
			return errRetryAttempt
		}
	}
	if a.err == nil {
		return errors.New("connection ended")
	}
	return fmt.Errorf("connection ended: %v", a.err)
}

// awaitForward waits until a's forward opens a connection, a ends, or ctx
// ends.
func (s *supervisor) awaitForward(ctx context.Context, a *attemptRec) error {
	for {
		if !a.alive() {
			return s.postMortem(a)
		}
		c, err := a.att.Dial(ctx)
		// The fast start's discovery runs on this connection: a forward that
		// opened, or was refused by the far end, has one up.
		s.verify.connected()
		if err == nil {
			c.Close()
			return nil
		}
		select {
		case <-ctx.Done():
			return context.Cause(ctx)
		case <-a.done:
		case <-s.verify.refuted():
			// The far end is the remembered server, and discovery refuted it.
			if e := s.verify.refutation(); e != nil {
				return s.handOver(ctx, e)
			}
		case <-time.After(100 * time.Millisecond):
		}
	}
}

// awaitAnswer waits until tmuxtogo answers through a, a ends, or ctx ends.
// The first answer of all opens the browser (or the sign-in); a later one is a
// reconnect. An attempt still alive and silent when the rebuild's deadline
// expires is asked about (onNoAnswer: a changed setup may be worth a retry)
// and retired either way, so the next run starts afresh.
func (s *supervisor) awaitAnswer(ctx context.Context, a *attemptRec) error {
	// Every 150 ms; an adopted tmuxtogo (no remote command) is asked at once:
	// it is up already, and waiting first cost every adopt 150 ms
	// (20261222-230957: the tunnel's first channel at +3.906 s, ready at
	// +4.409 s). One this launcher starts gets the first 150 ms to start, or
	// to fail (a port collision) before it is asked.
	wait := 150 * time.Millisecond
	if s.remoteCmd == nil {
		wait = 0
	}
	for {
		select {
		case <-ctx.Done():
			if ladder.DeadlineExpired(ctx) && a.alive() && s.current() == a {
				s.noAnswer(a)
			}
			return context.Cause(ctx)
		case <-a.done:
			return s.postMortem(a)
		case <-s.verify.refuted():
			// No answer from the remembered server yet, and discovery says it
			// is not the one running: full discovery, not this rebuild's
			// deadline. (A confirmation only stops this case firing.)
			if e := s.verify.refutation(); e != nil {
				return s.handOver(ctx, e)
			}
		case <-time.After(wait):
		}
		wait = 150 * time.Millisecond
		if err := answerErr(ctx, a.client, s.url); err == nil {
			if ctx.Err() != nil || s.current() != a {
				return context.Cause(ctx)
			}
			s.ready(a)
			return nil
		}
	}
}

// handOver ends the supervisor with e, for Run to start full discovery. The
// rebuild does not answer the ladder: a failure would back off (and show it)
// before the supervisor stops; it returns when the stop cancels its run.
func (s *supervisor) handOver(ctx context.Context, e *rediscoverError) error {
	s.handover.Store(true)
	s.fail(e)
	<-ctx.Done()
	return context.Cause(ctx)
}

// noAnswer handles an attempt whose ssh stayed up but whose tmuxtogo never
// answered within the rebuild's deadline.
func (s *supervisor) noAnswer(a *attemptRec) {
	if s.onNoAnswer == nil || !s.onNoAnswer() {
		if !s.opened.Load() {
			fmt.Fprintf(s.out, "warning: %s did not answer within %s\n", s.url, ladder.Builtin()[2].RebuildDeadline)
		}
	}
	s.retire(a)
}

// ready marks a as up and says so: the first time ever with the browser or
// the sign-in, afterwards as a reconnect.
func (s *supervisor) ready(a *attemptRec) {
	if !a.up.CompareAndSwap(false, true) {
		return // said already (rung 3's answer and a proof by the sockets may race)
	}
	if s.opened.CompareAndSwap(false, true) {
		fmt.Fprintf(s.out, "ready: %s\n", s.url)
		s.emit(StateReady, s.url)
		switch {
		case s.signIn != nil:
			if err := s.signIn(); err != nil {
				fmt.Fprintf(s.out, "(%v)\n", err)
			}
		case !s.noBrowser && s.open != nil:
			if err := s.open(s.url + s.openFragment); err != nil {
				fmt.Fprintf(s.out, "(could not open a browser: %v)\n", err)
			}
		}
		return
	}
	fmt.Fprintf(s.out, "\rreconnected: %s        \n", s.url)
	s.emit(StateReady, s.url)
	if m := s.services; m != nil {
		go m.Recheck(s.out)
	}
}

// fail hands a fatal error to run (the first one wins).
func (s *supervisor) fail(err error) {
	s.mu.Lock()
	if s.fatalErr == nil {
		s.fatalErr = err
	}
	s.mu.Unlock()
	select {
	case s.fatal <- err:
	default:
	}
}

func (s *supervisor) isFatal(err error) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.fatalErr != nil && err == s.fatalErr
}

// shortErr drops the "dial tcp 127.0.0.1:1234: " prefix of a dial error.
func shortErr(err error) string {
	var op *net.OpError
	if errors.As(err, &op) && op.Err != nil {
		return op.Err.Error()
	}
	return err.Error()
}

// The ladder's view of the three rungs.

type listenerRung struct{ s *supervisor }
type sshRung struct{ s *supervisor }

// remoteRung's provedBy is the rung whose success proves it (an adopted
// tmuxtogo's rung 3 overlaps the app's page rebuilds; ladder.Spec.ProvedBy);
// zero none.
type remoteRung struct {
	s        *supervisor
	provedBy int
}

func (r listenerRung) Spec() ladder.Spec { return ladder.Builtin()[0] }
func (r sshRung) Spec() ladder.Spec      { return ladder.Builtin()[1] }
func (r remoteRung) Spec() ladder.Spec {
	sp := ladder.Builtin()[2]
	sp.ProvedBy = r.provedBy
	return sp
}

func (r listenerRung) Check(ctx context.Context, _ ladder.RunID) error { return r.s.checkListener(ctx) }
func (r sshRung) Check(ctx context.Context, _ ladder.RunID) error      { return r.s.checkSSH(ctx) }
func (r remoteRung) Check(ctx context.Context, _ ladder.RunID) error   { return r.s.checkRemote(ctx) }

func (r listenerRung) Rebuild(ctx context.Context, _ ladder.RunID) error {
	return r.s.relisten(ctx, newGrant("rung 1 rebuild"))
}
func (r sshRung) Rebuild(ctx context.Context, run ladder.RunID) error {
	return r.s.rebuildSSH(ctx, newGrant("rung 2 rebuild"), run)
}
func (r remoteRung) Rebuild(ctx context.Context, run ladder.RunID) error {
	return r.s.rebuildRemote(ctx, newGrant("rung 3 rebuild"), run)
}

// tailWriter keeps the last few KB of a stream for post-mortem matching.
type tailWriter struct {
	mu  sync.Mutex
	buf []byte
}

func (t *tailWriter) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.buf = append(t.buf, p...)
	if len(t.buf) > 8192 {
		t.buf = t.buf[len(t.buf)-8192:]
	}
	return len(p), nil
}

func (t *tailWriter) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return string(t.buf)
}
