// Package sshx is tmuxtogo's launch.Transport over golang.org/x/crypto/ssh,
// for a front-end with no ssh binary (the tmuxtogo iPhone app, which binds it
// with gomobile; see SECURITY.md at the repository root).
//
// One SSH client is shared by everything the launcher does on the target — the
// phone's equivalent of the command-line launcher's ControlMaster:
//
//   - Run and RunWithStdin are one session each on it. They never dial: with
//     no connection up they fail (launch.ErrNoConnection) and tell the
//     attempt's Lost. Only Connect, Start and Prewarm dial, each under a
//     launch.Grant (the connection ladder's);
//   - an Attempt (Start) is the supervised remote command on a session of it,
//     and its Dial opens a direct-tcpip (or, for a Unix-socket path,
//     direct-streamlocal) channel on the same client. Killing an attempt
//     closes the client: the supervisor kills an attempt when the connection
//     stopped answering, and a fresh dial is what fixes that.
//
// Start never fails for want of a connection: like ssh(1) in the
// command-line launcher, an attempt that cannot connect ends, and Wait says
// why, so the supervisor's reconnect loop handles it.
//
// Keepalives: keepalive@openssh.com every 15 s; a client that has three
// unanswered in a row is closed (ssh's ServerAliveInterval=15,
// ServerAliveCountMax=3). On a path the front-end says is expensive (cellular,
// a personal hotspot: SetExpensivePath) every 45 s instead: each keepalive
// wakes the radio, and an idle phone on cellular spent its battery on them.
//
// Host keys: a pinned key must match exactly (Config.HostKey); with none
// pinned, Config.ConfirmHostKey decides (trust on first use), and a key it
// accepts is pinned for the life of the Transport.
package sshx

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"golang.org/x/crypto/ssh"

	"tmuxtogo/pkg/launch"
)

// Defaults for the zero values in Config.
const (
	DefaultKeepaliveEvery = 15 * time.Second
	// DefaultExpensiveKeepaliveEvery is the keepalive period on an expensive
	// path (SetExpensivePath). A dead link is still found by the keepalives
	// within 3 × 45 s, and sooner by whatever the person does: the ladder checks
	// the connection on every foreground, and the page probes its link when it
	// is used after a quiet spell.
	DefaultExpensiveKeepaliveEvery = 45 * time.Second
	DefaultKeepaliveMisses         = 3
	DefaultDialTimeout             = 10 * time.Second
	// handshakeTimeout bounds the SSH handshake (not counting the time a
	// person spends confirming a host key).
	handshakeTimeout = 20 * time.Second
)

// Config is how to reach one target.
type Config struct {
	Host string
	Port int // 0 means 22
	User string
	// Signer is the client key (an ed25519 key on the phone).
	Signer ssh.Signer
	// HostKey is the pinned host key; nil means none is pinned yet.
	HostKey ssh.PublicKey
	// ConfirmHostKey is asked about a host key when none is pinned. true
	// trusts it (and pins it for this Transport). It may block, e.g. on a
	// person; ctx ends when the dial is abandoned. nil rejects unknown keys.
	ConfirmHostKey func(ctx context.Context, key ssh.PublicKey) bool
	// Name is what Target() returns; "" derives it from User, Host and Port.
	Name string

	// Zero values mean the defaults above; tests shorten them.
	KeepaliveEvery  time.Duration
	KeepaliveMisses int
	// ExpensiveKeepaliveEvery is the period while SetExpensivePath(true).
	ExpensiveKeepaliveEvery time.Duration
	DialTimeout             time.Duration

	// Trace, when set, is told what the transport does (connection diagnostics log):
	// category and a short message. It must return quickly and never block; it is
	// called from any goroutine. Never given keys, tokens or terminal content.
	Trace func(cat, msg string)
}

// ErrHostKeyRejected is the error of a dial whose unknown host key was not
// trusted (ConfirmHostKey said no, or there was nobody to ask).
var ErrHostKeyRejected = errors.New("the server's host key was not trusted")

// HostKeyMismatchError is the error of a dial whose host key differs from the
// pinned one.
type HostKeyMismatchError struct {
	Host      string
	Want, Got string // SHA256 fingerprints
}

func (e *HostKeyMismatchError) Error() string {
	return fmt.Sprintf("the host key of %s has changed: pinned %s, the server presented %s "+
		"(if the server was reinstalled, forget its key and connect again; otherwise someone may be intercepting the connection)",
		e.Host, e.Want, e.Got)
}

// Transport implements launch.Transport.
type Transport struct {
	cfg Config

	dialMu sync.Mutex // serialises dials, so concurrent callers share one

	mu       sync.Mutex
	lost     func(detail string) // the latest AttemptSpec.Lost
	pinned   ssh.PublicKey
	cur      *conn
	stdin    *stdinMux
	stdinSrc io.Reader
	// spare is a connection dialled ahead (Prewarm), taken by the next dial;
	// prewarm is closed when the dial under way ends (nil when none).
	spare   *conn
	prewarm chan struct{}
	// epoch counts Abandon calls: a spare dialled under an older epoch was dialled on a
	// network path that is gone, and is closed instead of kept.
	epoch uint64
	// attempts numbers Start calls, for the trace.
	attempts atomic.Int64
	// expensive: the path is expensive (SetExpensivePath); kaChange is closed
	// (and replaced) when it changes, so every keepalive loop re-arms at once.
	expensive atomic.Bool
	kaChange  chan struct{}
}

var (
	_ launch.Transport = (*Transport)(nil)
	_ launch.PathAware = (*Transport)(nil)
)

// spareKeep is how long a spare connection (Prewarm) waits to be taken
// before it is closed.
const spareKeep = 30 * time.Second

// New returns a Transport for cfg. It does not connect.
func New(cfg Config) (*Transport, error) {
	switch {
	case cfg.Host == "":
		return nil, errors.New("sshx: no host")
	case cfg.User == "":
		return nil, errors.New("sshx: no user")
	case cfg.Signer == nil:
		return nil, errors.New("sshx: no key")
	}
	if cfg.Port == 0 {
		cfg.Port = 22
	}
	if cfg.KeepaliveEvery <= 0 {
		cfg.KeepaliveEvery = DefaultKeepaliveEvery
	}
	if cfg.ExpensiveKeepaliveEvery <= 0 {
		cfg.ExpensiveKeepaliveEvery = DefaultExpensiveKeepaliveEvery
	}
	if cfg.KeepaliveMisses <= 0 {
		cfg.KeepaliveMisses = DefaultKeepaliveMisses
	}
	if cfg.DialTimeout <= 0 {
		cfg.DialTimeout = DefaultDialTimeout
	}
	return &Transport{cfg: cfg, pinned: cfg.HostKey, kaChange: make(chan struct{})}, nil
}

// SetExpensivePath says whether the network path is expensive (the front-end's
// reading: on iOS NWPath.isExpensive, cellular or a personal hotspot) or
// constrained (Low Data Mode). On one, keepalives go every
// Config.ExpensiveKeepaliveEvery instead of KeepaliveEvery. It applies to the
// connection up now (its next keepalive is re-timed at once) and to every one
// dialled after. Safe from any goroutine; repeating a value changes nothing.
func (t *Transport) SetExpensivePath(expensive bool) {
	if t.expensive.Swap(expensive) == expensive {
		return
	}
	t.mu.Lock()
	ch := t.kaChange
	t.kaChange = make(chan struct{})
	t.mu.Unlock()
	close(ch)
	t.trace("keepalive", "network path %s: keepalives every %s", map[bool]string{true: "expensive", false: "not expensive"}[expensive], t.keepaliveEvery())
}

// keepaliveEvery is the keepalive period for the path as last told.
func (t *Transport) keepaliveEvery() time.Duration {
	if t.expensive.Load() {
		return t.cfg.ExpensiveKeepaliveEvery
	}
	return t.cfg.KeepaliveEvery
}

// keepaliveChange is closed when the period changes next.
func (t *Transport) keepaliveChange() <-chan struct{} {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.kaChange
}

// trace tells Config.Trace, if any.
func (t *Transport) trace(cat, format string, args ...any) {
	if t.cfg.Trace != nil {
		t.cfg.Trace(cat, fmt.Sprintf(format, args...))
	}
}

// RunQuiet runs remote on a session of the connection that is up now, with stdin,
// for something that must never disturb the connection (the diagnostics upload):
// it never dials, and when ctx ends it gives up on its own session only, never
// closing the shared client (Run does, to free a hung session). The goroutine of a
// session open that hangs on a dead connection ends with that connection.
func (t *Transport) RunQuiet(ctx context.Context, remote string, stdin io.Reader) error {
	t.mu.Lock()
	c := t.cur
	t.mu.Unlock()
	if c == nil || c.dead() {
		return errors.New("no connection is up")
	}
	type res struct {
		s   *ssh.Session
		err error
	}
	ch := make(chan res, 1)
	go func() {
		s, err := c.c.NewSession()
		ch <- res{s, err}
	}()
	var s *ssh.Session
	select {
	case r := <-ch:
		if r.err != nil {
			return r.err
		}
		s = r.s
	case <-ctx.Done():
		go func() {
			if r := <-ch; r.s != nil {
				_ = r.s.Close()
			}
		}()
		return ctx.Err()
	}
	defer s.Close()
	var errb bytes.Buffer
	s.Stdin, s.Stdout, s.Stderr = stdin, io.Discard, &errb
	if err := s.Start(remote); err != nil {
		return err
	}
	done := make(chan error, 1)
	go func() { done <- s.Wait() }()
	select {
	case err := <-done:
		if err != nil {
			return fmt.Errorf("%v: %s", err, strings.TrimSpace(errb.String()))
		}
		return nil
	case <-ctx.Done():
		_ = s.Close()
		return ctx.Err()
	}
}

// HostKey is the pinned host key: Config.HostKey, or the one ConfirmHostKey
// accepted; nil before either.
func (t *Transport) HostKey() ssh.PublicKey {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.pinned
}

func (t *Transport) addr() string {
	return net.JoinHostPort(t.cfg.Host, strconv.Itoa(t.cfg.Port))
}

// Target is the target's name: Config.Name, or user@host (ssh://user@host:port
// for another port), which the launcher reads the URL's host name from.
func (t *Transport) Target() string {
	if t.cfg.Name != "" {
		return t.cfg.Name
	}
	if t.cfg.Port == 22 {
		return t.cfg.User + "@" + t.cfg.Host
	}
	return "ssh://" + t.cfg.User + "@" + t.addr()
}

// Where names the machine tmuxtogo runs on, for messages.
func (t *Transport) Where() string { return "the target" }

// Local is false: tmuxtogo never runs on the phone.
func (t *Transport) Local() bool { return false }

// Abandon is for a network path change: the shared client and any spare were dialled on the
// old path, where a dead TCP connection can sit unnoticed for the keepalives' ~45 s (no RST
// arrives on the new interface). Both are closed now, and a spare still being dialled is
// discarded when it lands. The next dial is fresh.
func (t *Transport) Abandon() {
	t.mu.Lock()
	t.epoch++
	c, sp := t.cur, t.spare
	t.cur, t.spare = nil, nil
	t.mu.Unlock()
	spare := "none"
	if sp != nil {
		spare = fmt.Sprintf("closed (age %s)", sp.age())
	}
	cur := "none"
	if c != nil {
		cur = fmt.Sprintf("closed (age %s)", c.age())
	}
	t.trace("spare", "Abandon: connection %s, spare %s", cur, spare)
	if sp != nil {
		sp.close()
	}
	if c != nil {
		c.close()
	}
}

// Shutdown closes the shared client. The Transport stays usable: the next
// Connect or Start dials again.
func (t *Transport) Shutdown(ctx context.Context) {
	t.mu.Lock()
	c := t.cur
	t.cur = nil
	sp := t.spare
	t.spare = nil
	t.mu.Unlock()
	if sp != nil {
		sp.close()
	}
	if c != nil {
		c.close()
		select {
		case <-c.done:
		case <-ctx.Done():
		}
	}
}

// ---------------------------------------------------------------------------
// the shared client
// ---------------------------------------------------------------------------

type conn struct {
	c         *ssh.Client
	done      chan struct{} // closed once the connection has ended
	closing   atomic.Bool   // set as soon as close is called: never reused after
	closeOnce sync.Once
	born      time.Time // wall clock (no monotonic reading): a suspended phone does not advance the monotonic clock
}

// stale reports a connection older than spareKeep by the wall clock. A spare's own timer
// does not run while the app is suspended, so a spare dialled before the phone slept
// (and possibly on another network) would otherwise count as fresh on waking.
func (c *conn) stale() bool { return time.Since(c.born) > spareKeep }

// age is the wall-clock age, rounded to 100 ms, for the trace.
func (c *conn) age() time.Duration { return time.Since(c.born).Round(100 * time.Millisecond) }

func (c *conn) close() {
	c.closing.Store(true)
	c.closeOnce.Do(func() { _ = c.c.Close() })
}

func (c *conn) dead() bool {
	if c.closing.Load() {
		return true
	}
	select {
	case <-c.done:
		return true
	default:
		return false
	}
}

// Connect dials the shared client when there is none or it has died
// (launch.Transport).
func (t *Transport) Connect(ctx context.Context, g launch.Grant) error {
	_, err := t.connect(ctx, g)
	return err
}

// current is the shared client that is up now, nil when none is.
func (t *Transport) current() *conn {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.cur == nil || t.cur.dead() {
		return nil
	}
	return t.cur
}

// noConnection is a command finding no connection up: the ladder is told, and
// the command fails.
func (t *Transport) noConnection(why string) error {
	t.mu.Lock()
	lost := t.lost
	t.mu.Unlock()
	t.trace("exec", "no connection: %s", why)
	if lost != nil {
		lost("ssh: " + why)
	}
	return fmt.Errorf("%w (%s)", launch.ErrNoConnection, why)
}

// connect returns the shared client, dialling it when there is none or it has
// died.
func (t *Transport) connect(ctx context.Context, g launch.Grant) (*conn, error) {
	if !g.Valid() {
		return nil, launch.ErrNoGrant
	}
	t.dialMu.Lock()
	defer t.dialMu.Unlock()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	t.mu.Lock()
	c := t.cur
	t.mu.Unlock()
	if c != nil && !c.dead() {
		return c, nil
	}
	// A connection dialled ahead (Prewarm): wait for one under way, and take
	// it rather than dialling a second.
	t.mu.Lock()
	w := t.prewarm
	t.mu.Unlock()
	if w != nil {
		select {
		case <-w:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	t.mu.Lock()
	sp := t.spare
	t.spare = nil
	t.mu.Unlock()
	if sp != nil && (sp.dead() || sp.stale()) {
		t.trace("spare", "spare discarded: %s (age %s)", map[bool]string{true: "dead", false: "stale"}[sp.dead()], sp.age())
		if sp.stale() {
			sp.close()
		}
		sp = nil
	}
	c = sp
	if c == nil {
		var err error
		t.trace("ssh", "no spare: dialling (%s)", g.Why())
		if c, err = t.dial(ctx, g); err != nil {
			return nil, err
		}
	} else {
		t.trace("spare", "spare used (age %s)", sp.age())
	}
	t.mu.Lock()
	old := t.cur
	t.cur = c
	t.mu.Unlock()
	if old != nil {
		old.close()
	}
	return c, nil
}

// Prewarm dials a spare connection in the background (launch.Prewarmer): the
// supervisor asks for one when the app comes back to the foreground and the
// check of the current connection is slow to answer, while that check runs on, so a check that fails costs no dial of its
// own — the next attempt takes the spare (client waits for one under way). Only
// with the host key pinned (no question can come up), one at a time, and a
// spare not taken within spareKeep is closed.
func (t *Transport) Prewarm(ctx context.Context) {
	g := launch.GrantFrom(ctx)
	if !g.Valid() {
		t.trace("spare", "prewarm skipped: no grant")
		return
	}
	t.mu.Lock()
	if t.pinned == nil || t.prewarm != nil || (t.spare != nil && !t.spare.dead() && !t.spare.stale()) {
		why := "a spare is kept already"
		switch {
		case t.pinned == nil:
			why = "host key not pinned"
		case t.prewarm != nil:
			why = "one is being dialled"
		}
		t.mu.Unlock()
		t.trace("spare", "prewarm skipped: %s", why)
		return
	}
	done := make(chan struct{})
	t.prewarm = done
	epoch := t.epoch
	t.mu.Unlock()
	t.trace("spare", "prewarm: dialling a spare")
	go func() {
		dctx, cancel := context.WithTimeout(ctx, t.cfg.DialTimeout+handshakeTimeout)
		c, err := t.dial(dctx, g)
		cancel()
		t.mu.Lock()
		t.prewarm = nil
		var old *conn
		if err == nil {
			if t.epoch != epoch {
				// The path changed while it dialled: this one is on the old path.
				old = c
			} else {
				old, t.spare = t.spare, c
			}
		}
		t.mu.Unlock()
		close(done)
		if old != nil {
			old.close()
		}
		switch {
		case err != nil:
			t.trace("spare", "prewarm failed: %v", err)
		case old == c:
			t.trace("spare", "prewarmed spare discarded: dialled on the old network path")
		case old != nil:
			t.trace("spare", "prewarmed spare replaced an older one")
		default:
			t.trace("spare", "prewarmed spare ready")
		}
		if err != nil || old == c {
			return
		}
		keep := time.NewTimer(spareKeep)
		defer keep.Stop()
		select {
		case <-keep.C:
		case <-c.done:
		case <-ctx.Done():
		}
		t.mu.Lock()
		unused := t.spare == c
		if unused {
			t.spare = nil
		}
		t.mu.Unlock()
		if unused {
			t.trace("spare", "spare closed unused (age %s)", c.age())
			c.close()
		}
	}()
}

// hostKeyAlgorithms makes the server present the pinned key's type (servers
// have several host keys, and a different type is not a different server), or,
// with none pinned, prefers ed25519.
func hostKeyAlgorithms(pinned ssh.PublicKey) []string {
	if pinned == nil {
		return []string{
			ssh.KeyAlgoED25519,
			ssh.KeyAlgoECDSA256, ssh.KeyAlgoECDSA384, ssh.KeyAlgoECDSA521,
			ssh.KeyAlgoRSASHA512, ssh.KeyAlgoRSASHA256,
		}
	}
	if pinned.Type() == ssh.KeyAlgoRSA {
		return []string{ssh.KeyAlgoRSASHA512, ssh.KeyAlgoRSASHA256, ssh.KeyAlgoRSA}
	}
	return []string{pinned.Type()}
}

func (t *Transport) dial(ctx context.Context, g launch.Grant) (*conn, error) {
	if !g.Valid() {
		return nil, launch.ErrNoGrant
	}
	addr := t.addr()
	began := time.Now()
	// The dialer's Control hook runs once per socket it connects, with the address
	// DNS gave: the time to the first one is the lookup, the rest is connecting.
	var tries atomic.Int32
	var firstTry atomic.Int64 // ns since began
	d := net.Dialer{Timeout: t.cfg.DialTimeout, ControlContext: func(_ context.Context, network, address string, _ syscall.RawConn) error {
		off := time.Since(began)
		if tries.Add(1) == 1 {
			firstTry.Store(int64(off))
			t.trace("dial", "DNS for %s answered in %dms; trying %s %s", t.cfg.Host, off.Milliseconds(), network, address)
		} else {
			t.trace("dial", "trying %s %s at +%dms", network, address, off.Milliseconds())
		}
		return nil
	}}
	t.trace("dial", "dialling %s", addr)
	nc, err := d.DialContext(ctx, "tcp", addr)
	if err != nil {
		if tries.Load() == 0 {
			t.trace("dial", "failed after %dms before any address was tried (DNS or no route): %v", time.Since(began).Milliseconds(), err)
		} else {
			t.trace("dial", "TCP connect failed after %dms (%d address(es) tried): %v", time.Since(began).Milliseconds(), tries.Load(), err)
		}
		return nil, err
	}
	tcpUp := time.Since(began)
	t.trace("dial", "TCP connected in %dms (DNS %dms, connect %dms); %s", tcpUp.Milliseconds(),
		time.Duration(firstTry.Load()).Milliseconds(), (tcpUp - time.Duration(firstTry.Load())).Milliseconds(), describeConn(nc))
	stop := context.AfterFunc(ctx, func() { _ = nc.Close() })
	defer stop()
	deadline := func() { _ = nc.SetDeadline(time.Now().Add(handshakeTimeout)) }
	deadline()

	t.mu.Lock()
	pinned := t.pinned
	t.mu.Unlock()
	var keyAt atomic.Int64 // ns since began, once the server's host key was checked
	cfg := &ssh.ClientConfig{
		User:              t.cfg.User,
		Auth:              []ssh.AuthMethod{ssh.PublicKeys(t.cfg.Signer)},
		HostKeyAlgorithms: hostKeyAlgorithms(pinned),
		HostKeyCallback: func(_ string, _ net.Addr, key ssh.PublicKey) error {
			keyAt.Store(int64(time.Since(began)))
			t.mu.Lock()
			pinned := t.pinned
			t.mu.Unlock()
			if pinned != nil {
				if bytes.Equal(pinned.Marshal(), key.Marshal()) {
					return nil
				}
				return &HostKeyMismatchError{Host: addr, Want: ssh.FingerprintSHA256(pinned), Got: ssh.FingerprintSHA256(key)}
			}
			if t.cfg.ConfirmHostKey == nil {
				return ErrHostKeyRejected
			}
			// A person may take a while: no handshake deadline while asking.
			_ = nc.SetDeadline(time.Time{})
			ok := t.cfg.ConfirmHostKey(ctx, key)
			deadline()
			if !ok || ctx.Err() != nil {
				return ErrHostKeyRejected
			}
			t.mu.Lock()
			t.pinned = key
			t.mu.Unlock()
			return nil
		},
	}
	cc, chans, reqs, err := ssh.NewClientConn(nc, addr, cfg)
	if err != nil {
		_ = nc.Close()
		if ctx.Err() != nil {
			t.trace("ssh", "handshake abandoned after %dms (dial cancelled)", (time.Since(began) - tcpUp).Milliseconds())
			return nil, ctx.Err()
		}
		if k := keyAt.Load(); k > 0 {
			t.trace("ssh", "host key checked at +%dms; authentication failed after %dms: %v", (time.Duration(k) - tcpUp).Milliseconds(), (time.Since(began) - time.Duration(k)).Milliseconds(), err)
		} else {
			t.trace("ssh", "handshake failed after %dms, before the host key: %v", (time.Since(began) - tcpUp).Milliseconds(), err)
		}
		return nil, err
	}
	if k := keyAt.Load(); k > 0 {
		t.trace("ssh", "handshake %dms (key exchange %dms, authentication %dms): authenticated; total dial %dms",
			(time.Since(began) - tcpUp).Milliseconds(), (time.Duration(k) - tcpUp).Milliseconds(), (time.Since(began) - time.Duration(k)).Milliseconds(), time.Since(began).Milliseconds())
	}
	_ = nc.SetDeadline(time.Time{})
	c := &conn{c: ssh.NewClient(cc, chans, reqs), done: make(chan struct{}), born: time.Now().Round(0)}
	go func() {
		_ = c.c.Wait()
		close(c.done)
	}()
	go t.keepalive(c)
	return c, nil
}

// describeConn is the local address of a TCP connection with the interface that
// carries it and the address family.
func describeConn(nc net.Conn) string {
	la, ok := nc.LocalAddr().(*net.TCPAddr)
	ra, _ := nc.RemoteAddr().(*net.TCPAddr)
	if !ok || ra == nil {
		return "local " + nc.LocalAddr().String()
	}
	fam := "IPv6"
	if la.IP.To4() != nil {
		fam = "IPv4"
	}
	return fmt.Sprintf("%s, local %s on %s -> %s", fam, la.IP, ifaceOf(la.IP), ra.String())
}

// ifaceOf names the interface that has ip ("en0", "pdp_ip0"), "?" when none does.
func ifaceOf(ip net.IP) string {
	ifs, err := net.Interfaces()
	if err != nil {
		return "?"
	}
	for _, i := range ifs {
		addrs, _ := i.Addrs()
		for _, a := range addrs {
			if n, ok := a.(*net.IPNet); ok && n.IP.Equal(ip) {
				return i.Name
			}
		}
	}
	return "?"
}

// keepalive sends keepalive@openssh.com every keepaliveEvery and closes the
// client once KeepaliveMisses in a row have gone unanswered. Any reply counts
// (servers answer an unknown request with a failure, which is still an answer).
// A change of path (SetExpensivePath) re-times the wait under way: the next
// keepalive is due one new period after the last one went.
func (t *Transport) keepalive(c *conn) {
	tick := time.NewTimer(t.keepaliveEvery())
	defer tick.Stop()
	sent := time.Now()
	var pending chan struct{}
	misses := 0
	for {
		changed := t.keepaliveChange()
		select {
		case <-c.done:
			return
		case <-changed:
			tick.Reset(max(time.Until(sent.Add(t.keepaliveEvery())), 0))
			continue
		case <-tick.C:
		}
		sent = time.Now()
		tick.Reset(t.keepaliveEvery())
		if pending != nil {
			select {
			case <-pending:
				pending, misses = nil, 0
			default:
				misses++
				t.trace("keepalive", "no answer to keepalive (%d of %d misses)", misses, t.cfg.KeepaliveMisses)
			}
		}
		if misses >= t.cfg.KeepaliveMisses {
			t.trace("keepalive", "%d keepalives unanswered: closing the connection (age %s)", misses, c.age())
			c.close()
			return
		}
		if pending == nil {
			p := make(chan struct{})
			pending = p
			go func() {
				if _, _, err := c.c.SendRequest("keepalive@openssh.com", true, nil); err == nil {
					close(p)
				}
			}()
		}
	}
}

// openSession opens a session on c. A session open that hangs (a dead
// connection the keepalives have not noticed yet) is abandoned when ctx ends,
// by closing the client.
func openSession(ctx context.Context, c *conn) (*ssh.Session, error) {
	type res struct {
		s   *ssh.Session
		err error
	}
	ch := make(chan res, 1)
	go func() {
		s, err := c.c.NewSession()
		ch <- res{s, err}
	}()
	select {
	case r := <-ch:
		return r.s, r.err
	case <-ctx.Done():
		c.close()
		if r := <-ch; r.s != nil {
			_ = r.s.Close()
		}
		return nil, ctx.Err()
	}
}

// diedUnder says a session open failed because the connection had died; it is
// closed then, so nothing reuses it.
func diedUnder(c *conn, err error) bool {
	if !c.dead() && !errors.Is(err, io.EOF) {
		return false
	}
	c.close()
	<-c.done
	return true
}

// session opens a command's session on the connection that is up. It never
// dials: with none up, or one that turns out to have died, the command fails
// and the ladder is told.
func (t *Transport) session(ctx context.Context) (*conn, *ssh.Session, error) {
	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}
	c := t.current()
	if c == nil {
		return nil, nil, t.noConnection("none is up")
	}
	s, err := openSession(ctx, c)
	if err == nil {
		return c, s, nil
	}
	if ctx.Err() == nil && diedUnder(c, err) {
		return nil, nil, t.noConnection("it died: " + err.Error())
	}
	return nil, nil, err
}

// attemptSession is an attempt's session: it connects under the attempt's
// grant, once more if a kept connection turns out to have died.
func (t *Transport) attemptSession(ctx context.Context, g launch.Grant) (*conn, *ssh.Session, error) {
	for try := 0; ; try++ {
		c, err := t.connect(ctx, g)
		if err != nil {
			return nil, nil, err
		}
		s, err := openSession(ctx, c)
		if err == nil {
			return c, s, nil
		}
		if ctx.Err() != nil || try > 0 || !diedUnder(c, err) {
			return nil, nil, err
		}
	}
}

// runSession runs remote on s until it exits or ctx ends.
func runSession(ctx context.Context, c *conn, s *ssh.Session, remote string) error {
	defer s.Close()
	if err := s.Start(remote); err != nil {
		return err
	}
	done := make(chan error, 1)
	go func() { done <- s.Wait() }()
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
	}
	_ = s.Signal(ssh.SIGTERM)
	_ = s.Close()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		// The far end is not answering: only closing the client frees Wait.
		c.close()
		<-done
	}
	return ctx.Err()
}

// Run runs a shell command on the target and returns its output.
func (t *Transport) Run(ctx context.Context, remote string) (string, string, error) {
	began := time.Now()
	c, s, err := t.session(ctx)
	if err != nil {
		t.trace("exec", "%s: no session after %dms: %v", firstWord(remote), time.Since(began).Milliseconds(), err)
		return "", "", err
	}
	var out, errb bytes.Buffer
	s.Stdout, s.Stderr = &out, &errb
	err = runSession(ctx, c, s, remote)
	t.traceExec(remote, began, err)
	return out.String(), errb.String(), err
}

// RunWithStdin runs a shell command with stdin attached, returning its stderr.
func (t *Transport) RunWithStdin(ctx context.Context, remote string, stdin io.Reader) (string, error) {
	began := time.Now()
	c, s, err := t.session(ctx)
	if err != nil {
		t.trace("exec", "%s: no session after %dms: %v", firstWord(remote), time.Since(began).Milliseconds(), err)
		return "", err
	}
	var errb bytes.Buffer
	s.Stdin, s.Stdout, s.Stderr = stdin, io.Discard, &errb
	err = runSession(ctx, c, s, remote)
	t.traceExec(remote, began, err)
	if err != nil {
		return errb.String(), fmt.Errorf("%v: %s", err, strings.TrimSpace(errb.String()))
	}
	return errb.String(), nil
}

// traceExec notes a finished command: only its first word (a command line may carry
// paths and ports of the host's own, never anything typed by the person) and how long.
func (t *Transport) traceExec(remote string, began time.Time, err error) {
	if err != nil {
		t.trace("exec", "%s: failed after %dms: %v", firstWord(remote), time.Since(began).Milliseconds(), err)
		return
	}
	if d := time.Since(began); d > 300*time.Millisecond {
		t.trace("exec", "%s: ok, slow: %dms", firstWord(remote), d.Milliseconds())
	}
}

func firstWord(s string) string {
	if f := strings.Fields(s); len(f) > 0 {
		w := f[0]
		if len(w) > 40 {
			w = w[:40]
		}
		return w
	}
	return "(empty)"
}

// ---------------------------------------------------------------------------
// attempts
// ---------------------------------------------------------------------------

// errKilled is Wait's answer for an attempt that was killed.
var errKilled = errors.New("connection closed by the launcher")

// errConnLost is Wait's answer when the connection ended under the attempt.
var errConnLost = errors.New("the SSH connection ended")

type attempt struct {
	forwardTo string
	t         *Transport
	n         int64
	began     time.Time

	ctx    context.Context // ends with Kill or Start's ctx
	cancel context.CancelFunc

	ready chan struct{} // closed once connected (c set) or failed
	c     *conn         // valid after ready, nil if connecting failed

	ended   chan struct{}
	endOnce sync.Once
	err     error
	detach  func() // stops feeding stdin; nil for none

	killOnce sync.Once
	killed   atomic.Bool

	firstDial atomic.Bool
}

// Start begins one attempt: connect (in the background), start spec.Remote on
// a session with spec.Stdin fed to it, and let Dial reach spec.ForwardTo.
func (t *Transport) Start(ctx context.Context, spec launch.AttemptSpec) (launch.Attempt, error) {
	if !spec.Grant.Valid() {
		return nil, launch.ErrNoGrant
	}
	if spec.Lost != nil {
		t.mu.Lock()
		t.lost = spec.Lost
		t.mu.Unlock()
	}
	a := &attempt{forwardTo: spec.ForwardTo, ready: make(chan struct{}), ended: make(chan struct{}), t: t,
		n: t.attempts.Add(1), began: time.Now()}
	a.ctx, a.cancel = context.WithCancel(ctx)
	kind := "start tmuxtogo on the host and forward"
	if spec.Remote == "" {
		kind = "forward to a tmuxtogo already running"
	}
	t.trace("attempt", "#%d started: %s -> %s", a.n, kind, t.addr())
	go a.run(t, spec)
	return a, nil
}

func (a *attempt) run(t *Transport, spec launch.AttemptSpec) {
	// Whatever ends first — Kill, the caller's ctx — ends the attempt and the
	// connection under it.
	go func() {
		select {
		case <-a.ctx.Done():
			a.Kill()
		case <-a.ended:
			a.cancel()
		}
	}()
	if spec.Remote == "" {
		c, err := t.connect(a.ctx, spec.Grant)
		if err != nil {
			close(a.ready)
			a.finish(a.why(err))
			return
		}
		a.c = c
		a.t.trace("attempt", "#%d connected after %dms (connection age %s)", a.n, time.Since(a.began).Milliseconds(), c.age())
		close(a.ready)
		select {
		case <-c.done:
			a.finish(a.why(errConnLost))
		case <-a.ctx.Done():
			c.close() // before Wait returns, so the next attempt never reuses it
			a.finish(a.why(nil))
		}
		return
	}
	c, s, err := t.attemptSession(a.ctx, spec.Grant)
	if err != nil {
		close(a.ready)
		a.finish(a.why(err))
		return
	}
	s.Stdout, s.Stderr = spec.Stdout, spec.Stderr
	if spec.Stdin != nil {
		w, err := s.StdinPipe()
		if err != nil {
			_ = s.Close()
			close(a.ready)
			a.finish(err)
			return
		}
		a.detach = t.stdinFor(spec.Stdin).attach(w)
	}
	if err := s.Start(spec.Remote); err != nil {
		_ = s.Close()
		close(a.ready)
		a.finish(a.why(err))
		return
	}
	a.c = c
	a.t.trace("attempt", "#%d remote command running after %dms", a.n, time.Since(a.began).Milliseconds())
	close(a.ready)
	waited := make(chan error, 1)
	go func() { waited <- s.Wait() }()
	select {
	case err = <-waited:
		var missing *ssh.ExitMissingError
		if errors.As(err, &missing) {
			// The channel closed with no exit status: almost always the
			// connection going, which says it better.
			select {
			case <-c.done:
				err = errConnLost
			case <-time.After(500 * time.Millisecond):
			}
		}
		a.finish(a.why(err))
	case <-c.done:
		a.finish(a.why(errConnLost))
	case <-a.ctx.Done():
		c.close() // before Wait returns, so the next attempt never reuses it
		a.finish(a.why(nil))
	}
	_ = s.Close()
}

// why prefers "killed" over whatever error the kill caused.
func (a *attempt) why(err error) error {
	if a.killed.Load() || a.ctx.Err() != nil {
		return errKilled
	}
	return err
}

// finish records the end once; stdin stops being fed to this attempt before
// Wait returns, so the next attempt gets every line written after.
func (a *attempt) finish(err error) {
	a.endOnce.Do(func() {
		took := time.Since(a.began).Round(time.Millisecond)
		if err != nil && !errors.Is(err, errKilled) {
			a.t.trace("attempt", "#%d ended with error after %s: %v", a.n, took, err)
		} else if err != nil {
			a.t.trace("attempt", "#%d ended after %s: killed", a.n, took)
		} else {
			a.t.trace("attempt", "#%d ended after %s", a.n, took)
		}
		if a.detach != nil {
			a.detach()
		}
		a.err = err
		close(a.ended)
	})
}

// Dial opens a channel to the attempt's ForwardTo: a Unix socket when it is a
// path, TCP otherwise. It waits for the connection while the attempt is still
// connecting. The returned conn supports CloseWrite (half-close).
func (a *attempt) Dial(ctx context.Context) (net.Conn, error) {
	select {
	case <-a.ready:
	case <-a.ended:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	select {
	case <-a.ended:
		return nil, errors.New("this connection attempt has ended")
	default:
	}
	if a.c == nil {
		return nil, errors.New("not connected")
	}
	network := "tcp"
	if strings.HasPrefix(a.forwardTo, "/") {
		network = "unix"
	}
	began := time.Now()
	nc, err := a.c.c.DialContext(ctx, network, a.forwardTo)
	// Only the first channel of an attempt, failures and slow ones are worth a line: the
	// page opens many.
	took := time.Since(began)
	switch {
	case err != nil:
		a.t.trace("tunnel", "#%d channel to the host's tmuxtogo failed after %dms: %v", a.n, took.Milliseconds(), err)
	case took > 500*time.Millisecond:
		a.t.trace("tunnel", "#%d channel to the host's tmuxtogo opened slowly: %dms", a.n, took.Milliseconds())
	case a.firstDial.CompareAndSwap(false, true):
		a.t.trace("tunnel", "#%d first channel to the host's tmuxtogo opened in %dms", a.n, took.Milliseconds())
	}
	return nc, err
}

// DialRemote opens a direct-tcpip channel to hostport on the remote over this
// attempt's SSH connection (launch.PortDialer: a service's forward, item 106).
// Only loopback targets are dialled: a forward reaches what the remote itself
// serves, never another machine.
func (a *attempt) DialRemote(ctx context.Context, hostport string) (net.Conn, error) {
	host, _, err := net.SplitHostPort(hostport)
	if err != nil {
		return nil, err
	}
	if ip := net.ParseIP(host); ip == nil || !ip.IsLoopback() {
		return nil, fmt.Errorf("a service channel goes to the remote's loopback only, not %q", host)
	}
	select {
	case <-a.ready:
	case <-a.ended:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	select {
	case <-a.ended:
		return nil, errors.New("this connection attempt has ended")
	default:
	}
	if a.c == nil {
		return nil, errors.New("not connected")
	}
	nc, err := a.c.c.DialContext(ctx, "tcp", hostport)
	if err != nil {
		a.t.trace("tunnel", "#%d channel to the service at %s failed: %v", a.n, hostport, err)
	}
	return nc, err
}

// Wait blocks until the attempt has ended, and says why.
func (a *attempt) Wait() error {
	<-a.ended
	return a.err
}

// Kill ends the attempt and closes its connection. Safe from any goroutine,
// any number of times.
func (a *attempt) Kill() {
	a.killOnce.Do(func() {
		a.killed.Store(true)
		a.t.trace("attempt", "#%d killed after %s", a.n, time.Since(a.began).Round(time.Millisecond))
		select {
		case <-a.ended:
			// Over already: its connection may be carrying the next attempt.
			a.cancel()
			return
		default:
		}
		// Connected: close the connection now. Still connecting: the dial ends
		// with the context, and run closes a connection made regardless.
		select {
		case <-a.ready:
			if a.c != nil {
				a.c.close()
			}
		default:
		}
		a.cancel()
	})
}

// ---------------------------------------------------------------------------
// stdin
// ---------------------------------------------------------------------------

// stdinFor returns the feeder for r. The supervisor hands every attempt the
// same reader for as long as it runs; one goroutine reads it, and whatever it
// reads goes to the attempt attached at the time, or waits for the next one.
func (t *Transport) stdinFor(r io.Reader) *stdinMux {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.stdin != nil && sameReader(t.stdinSrc, r) {
		return t.stdin
	}
	t.stdin, t.stdinSrc = newStdinMux(r), r
	return t.stdin
}

func sameReader(a, b io.Reader) (same bool) {
	defer func() {
		if recover() != nil { // incomparable dynamic types
			same = false
		}
	}()
	return a == b
}

// stdinMux reads one reader for its whole life and feeds what it reads to the
// attempt currently attached. A remote command's stdin therefore sees EOF only
// when the reader ends (or its connection dies), and nothing written for the
// next attempt is swallowed by a dead one.
type stdinMux struct {
	mu   sync.Mutex
	cond *sync.Cond
	buf  []byte
	eof  bool
	gen  int // the attached feeder's id; any other id stops
}

func newStdinMux(r io.Reader) *stdinMux {
	m := &stdinMux{}
	m.cond = sync.NewCond(&m.mu)
	go m.pump(r)
	return m
}

func (m *stdinMux) pump(r io.Reader) {
	b := make([]byte, 4096)
	for {
		n, err := r.Read(b)
		m.mu.Lock()
		m.buf = append(m.buf, b[:n]...)
		if err != nil {
			m.eof = true
		}
		m.cond.Broadcast()
		m.mu.Unlock()
		if err != nil {
			return
		}
	}
}

// attach feeds w until detached; at the reader's EOF it closes w, which the
// remote command sees as the end of its stdin.
func (m *stdinMux) attach(w io.WriteCloser) (detach func()) {
	m.mu.Lock()
	m.gen++
	id := m.gen
	m.mu.Unlock()
	go func() {
		for {
			m.mu.Lock()
			for len(m.buf) == 0 && !m.eof && m.gen == id {
				m.cond.Wait()
			}
			if m.gen != id {
				m.mu.Unlock()
				return
			}
			data, eof := m.buf, m.eof
			m.buf = nil
			m.mu.Unlock()
			if len(data) > 0 {
				if _, err := w.Write(data); err != nil {
					// Not delivered: keep it for the next attempt.
					m.mu.Lock()
					m.buf = append(data, m.buf...)
					m.mu.Unlock()
					return
				}
			}
			if eof {
				_ = w.Close()
				return
			}
		}
	}()
	return func() {
		m.mu.Lock()
		if m.gen == id {
			m.gen++
		}
		m.cond.Broadcast()
		m.mu.Unlock()
	}
}
