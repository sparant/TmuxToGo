package launch

// Services: other web services on the machine we ssh to, shown as tabs
// (plan-remote-services, item 106). Launcher-only: without the launcher's SSH
// connection there is nothing to carry them.
//
// Each configured service gets its own local listener on 127.0.0.1 (never
// 0.0.0.0, never a wildcard) so it is its own origin and runs at "/"
// unchanged. Its traffic is dialled to 127.0.0.1:<port> on the remote through
// the SSH connection (PortDialer: one direct-tcpip channel per connection), so
// nothing new listens on the remote and the forward reaches only what the
// remote itself serves.
//
// Private or public (item 106 security, user 2026-12-03). 127.0.0.1 is not
// private to the app on a phone: every other app there (the Duo runs two side
// by side), and any website in a browser, can send requests to it. So:
//
//   - private (the default; `public` absent in @ttg_services): the listener is
//     an authenticated HTTP front end, not a byte forward. A request needs the
//     service's cookie (HttpOnly, SameSite=Strict), set only by the service's
//     open address `/__tmuxtogo/service-auth?ticket=...` that /_launcher/services
//     hands to the signed-in page (itself behind the launch token). The ticket
//     and the cookie are HMACs under a secret made at launcher start, so they
//     die with the launcher. Everything else is refused (403) before a channel
//     opens. Authorised requests, WebSocket upgrades included, are proxied to
//     the remote port through an in-process dial: there is no other listener.
//   - public (the person's choice to open that service to the whole device):
//     a plain byte forward on a stable port (the remote's port when it is free
//     here, else the next free one up to publicPortSpan above it).
//
// The listeners belong to the connection ladder (item 284). They are part of
// rung 1's declared connectivity, with the browser's port (rungs.go
// checkListener): every ladder run connects to each one, and when one refuses
// (iOS reclaims a suspended app's listening sockets: a connection is refused
// while Accept never returns) or its accept loop ended, the rung's rebuild
// (Relisten) listens again at its own address, so the address, its ticket and
// its cookie (HMACs of the address under the same secret) stay what the page
// and the app's service view already hold. Only when the address is taken does
// the service move, and List then gives the new address. Sync only applies the
// configuration (a service added, removed, moved to another port, made public
// or private): it never checks or repairs a listener, and nothing else here
// does either. Listening takes a Grant (grant.go; connectivity_lint_test.go). The check's connection
// sends nothing: the private front end closes it, and a public forward opens
// no channel for it (pipe waits for the first byte, see publicFirstByteWait).
//
// The configuration lives in the tmux option @ttg_services (JSON), so the
// desktop and the phone share it. This file is additive: the rest of the
// launcher knows only frontHandler (answered by the HTTP front, front_http.go) and the
// PortDialer interface in transport.go's spirit.

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"tmuxtogo/pkg/launch/ladder"
	"tmuxtogo/pkg/launchauth"

	"tmuxtogo/pkg/tmuxtext"
)

// ServicesOption is the tmux option (global) holding the service list.
const ServicesOption = "@ttg_services"

// servicesPath is the launcher endpoint the page asks; a 404 there means "no
// launcher" and the page hides the feature.
const (
	servicesPath = "/_launcher/services"
	detectPath   = "/_launcher/services/detect"
	// locationPath answers ?name=<service>: {"name","path"}, the path and
	// query its frame last navigated to ("" before any); 404 for an unknown
	// service. Token-checked like every /_launcher/ path.
	locationPath = "/_launcher/services/location"
	maxServices  = 64
)

// PortDialer is an optional Attempt capability: open a connection from the
// remote machine to hostport (a direct-tcpip channel). The launcher only ever
// asks for 127.0.0.1:<port>.
type PortDialer interface {
	DialRemote(ctx context.Context, hostport string) (net.Conn, error)
}

// Service is one configured service.
type Service struct {
	Name string `json:"name"`
	Port int    `json:"port"`
	Path string `json:"path,omitempty"`
	// Public opens the service to every app on the device on a plain
	// 127.0.0.1 forward; absent (false) is private: token-checked.
	Public bool `json:"public,omitempty"`
	// FixLinks is the person's answer to "Fix links for this service?" (item
	// 298, fixlinks.go): true adds the script to a private service's screens;
	// false is "Not now"; absent, not asked yet. Off unless true.
	FixLinks *bool `json:"fixLinks,omitempty"`
}

// ServiceInfo is what /_launcher/services returns for one service.
type ServiceInfo struct {
	Name      string `json:"name"`
	Port      int    `json:"port"`
	Path      string `json:"path,omitempty"`
	URL       string `json:"url"`
	Frameable bool   `json:"frameable"`
	Alive     bool   `json:"alive"`
	Public    bool   `json:"public,omitempty"`
	// Open is the address that shows the service: for a private one the
	// one-step sign-in that sets its cookie and goes on to URL; for a public
	// one URL itself. Never stored by the page (it carries the ticket).
	Open string `json:"open,omitempty"`
	// PublicPort is a public service's port on this device, for other apps.
	PublicPort int `json:"publicPort,omitempty"`
	// LocalPort is the port the service listens on here, RemotePort the one
	// it uses on the remote machine (Port); Mismatch is LocalPort != RemotePort.
	LocalPort  int  `json:"localPort,omitempty"`
	RemotePort int  `json:"remotePort"`
	Mismatch   bool `json:"mismatch,omitempty"`
	// FixLinks is the stored answer (Service.FixLinks); CanFixLinks says this
	// launcher can add the script to this service (a private one).
	FixLinks    *bool `json:"fixLinks,omitempty"`
	CanFixLinks bool  `json:"canFixLinks,omitempty"`
}

var serviceName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$`)

// errContext quotes up to 24 bytes either side of where the JSON parse stopped (the start of v when the
// error has no offset), cut at character boundaries.
func errContext(v string, err error) string {
	at := 0
	var se *json.SyntaxError
	if errors.As(err, &se) {
		at = int(se.Offset) - 1
	}
	at = min(max(at, 0), len(v))
	lo, hi := max(at-24, 0), min(at+24, len(v))
	for lo > 0 && !utf8.RuneStart(v[lo]) {
		lo--
	}
	for hi < len(v) && !utf8.RuneStart(v[hi]) {
		hi++
	}
	return fmt.Sprintf("%d: %q", at, v[lo:hi])
}

// RefusedServices says which entries of @ttg_services were left out, and why. It comes with the
// valid ones: one badly configured service must not take the others, or the page's Services
// section, down with it (user, 2026-12-10: a service named "README (grip)" hid them all).
type RefusedServices struct{ Reasons []string }

func (e *RefusedServices) Error() string {
	return "services: left out " + strings.Join(e.Reasons, "; ")
}

// ParseServices reads the option's value. Empty is no services. Each entry that breaks a rule
// (name, duplicate, port, path) is left out and named in a *RefusedServices error returned with
// the valid entries; a value that is not a JSON list (or is too long) gives no services and a
// *RefusedServices error. Writes are checked whole on the server (webtty), so this only decides
// what a launcher forwards.
func ParseServices(v string) ([]Service, error) {
	v = strings.TrimSpace(v)
	if v == "" {
		return nil, nil
	}
	var list []Service
	if err := json.Unmarshal([]byte(v), &list); err != nil {
		// What the parse stopped at, quoted, so a log (and the page's state.servicesPoll) says what was
		// there instead of only that it stopped.
		return nil, &RefusedServices{[]string{fmt.Sprintf("the whole list: %v (%d bytes, at %s)", err, len(v), errContext(v, err))}}
	}
	if len(list) > maxServices {
		return nil, &RefusedServices{[]string{fmt.Sprintf("the whole list: %d entries (at most %d)", len(list), maxServices)}}
	}
	var refused []string
	seen := map[string]bool{}
	ok := list[:0]
	for _, s := range list {
		if why := checkService(&s, seen); why != "" {
			refused = append(refused, why)
			continue
		}
		seen[s.Name] = true
		ok = append(ok, s)
	}
	if len(ok) == 0 {
		ok = nil
	}
	if refused != nil {
		return ok, &RefusedServices{refused}
	}
	return ok, nil
}

// checkService normalises s.Path and says why s is refused ("" when it is fine).
func checkService(s *Service, seen map[string]bool) string {
	if !serviceName.MatchString(s.Name) {
		return fmt.Sprintf("%q: bad name (letters, digits, '.', '_' and '-', at most 32)", s.Name)
	}
	if seen[s.Name] {
		return fmt.Sprintf("%q: duplicate name", s.Name)
	}
	if s.Port < 1 || s.Port > 65535 {
		return fmt.Sprintf("%s: bad port %d", s.Name, s.Port)
	}
	p := strings.TrimSpace(s.Path)
	if p != "" && !strings.HasPrefix(p, "/") {
		p = "/" + p
	}
	for _, r := range p {
		if r <= ' ' || r == 0x7f {
			return fmt.Sprintf("%s: bad path", s.Name)
		}
	}
	s.Path = p
	return ""
}

// ReadServices reads @ttg_services from the target's tmux.
func ReadServices(ctx context.Context, tr Transport, tmuxPath string) ([]Service, error) {
	if tmuxPath == "" {
		tmuxPath = "tmux"
	}
	out, _, err := tr.Run(ctx, ShellQuote(tmuxPath)+" -u show-options -gqv "+ServicesOption)
	if err != nil {
		return nil, err
	}
	return ParseServices(tmuxtext.JSON(strings.TrimSpace(out)))
}

// Frameable says whether a response with these headers may be shown in an
// iframe of another origin (tmuxtogo's page): X-Frame-Options DENY or
// SAMEORIGIN forbid it, and so does a CSP frame-ancestors that is not open
// ('none', 'self' alone, or a list of origins we are not). "*" or a bare scheme
// source allows it.
func Frameable(h http.Header) bool {
	if xfo := strings.ToUpper(strings.TrimSpace(h.Get("X-Frame-Options"))); xfo != "" {
		return false // DENY, SAMEORIGIN and ALLOW-FROM (obsolete) all refuse
	}
	for _, csp := range h.Values("Content-Security-Policy") {
		for _, d := range strings.Split(csp, ";") {
			f := strings.Fields(d)
			if len(f) == 0 || strings.ToLower(f[0]) != "frame-ancestors" {
				continue
			}
			open := false
			for _, src := range f[1:] {
				if src == "*" || src == "http:" || src == "https:" {
					open = true
				}
			}
			if !open {
				return false
			}
		}
	}
	return true
}

// DetectedPort is one listening port found on the remote.
type DetectedPort struct {
	Port    int    `json:"port"`
	Process string `json:"process,omitempty"`
}

// detectCommand lists listening TCP sockets: ss, else netstat.
const detectCommand = `(ss -ltnH 2>/dev/null || ss -ltn 2>/dev/null || netstat -ltn 2>/dev/null)`

// ParseListening reads `ss -ltn` or `netstat -ltn` output and returns the
// loopback-reachable listening ports, without the excluded ones (tmuxtogo's own
// port, sshd's 22), sorted and unique. Sockets bound to a specific non-loopback
// address are not ours to reach through 127.0.0.1 and are left out.
func ParseListening(out string, exclude ...int) []DetectedPort {
	skip := map[int]bool{22: true}
	for _, p := range exclude {
		skip[p] = true
	}
	got := map[int]bool{}
	for _, line := range strings.Split(out, "\n") {
		f := strings.Fields(line)
		var local string
		switch {
		case len(f) >= 4 && f[0] == "LISTEN": // ss
			local = f[3]
		case len(f) >= 4 && strings.HasPrefix(f[0], "tcp"): // netstat
			local = f[3]
		default:
			continue
		}
		i := strings.LastIndex(local, ":")
		if i < 0 {
			continue
		}
		host, ps := strings.Trim(local[:i], "[]"), local[i+1:]
		port, err := strconv.Atoi(ps)
		if err != nil || port < 1 || port > 65535 || skip[port] {
			continue
		}
		switch host {
		case "127.0.0.1", "::1", "0.0.0.0", "*", "::", "":
		default:
			if !strings.HasPrefix(host, "127.") {
				continue
			}
		}
		got[port] = true
	}
	ports := make([]DetectedPort, 0, len(got))
	for p := range got {
		ports = append(ports, DetectedPort{Port: p})
	}
	sort.Slice(ports, func(i, j int) bool { return ports[i].Port < ports[j].Port })
	return ports
}

// ServiceManager owns the local listeners of the configured services.
type ServiceManager struct {
	// dial opens a connection to hostport on the remote (PortDialer of the
	// current attempt); it fails while there is no connection.
	dial func(ctx context.Context, hostport string) (net.Conn, error)
	// read returns the configured services; run runs a command on the target.
	read func(ctx context.Context) ([]Service, error)
	run  func(ctx context.Context, cmd string) (string, error)
	// exclude lists ports Detect leaves out (tmuxtogo's own).
	exclude []int
	// secret signs private services' tickets and cookies; made at start, so
	// they last as long as this launcher.
	secret [32]byte
	// stripCookies names cookies never passed to a private service besides
	// those stripServiceCookies always drops (tmuxtogo's session cookie in
	// launch mode; any tmuxtogo session cookie is dropped by its shape anyway).
	stripCookies []string
	// proxy carries private services' requests (in-process dials).
	proxy *http.Transport
	// listen binds a listener (Grant.listen; tests wrap it to take a listener
	// away as iOS does).
	listen func(g Grant, network, addr string) (net.Listener, error)
	// onEnded hears of a listener whose accept loop ended by itself (the
	// supervisor raises it to the ladder as Dropped(listener)); nil: nobody.
	onEnded func(name string)
	// onRefused hears, once per distinct text, which configured services were left out
	// (RefusedServices); nil: nobody. lastRefused is the last text told.
	onRefused   func(msg string)
	lastRefused string

	mu     sync.Mutex
	ctx    context.Context
	fwd    map[string]*serviceForward
	frames map[string]frameInfo
	// loc is each private service's current frame address (path and query
	// only), by name; see recordLocation.
	loc map[string]string
	// loads counts the answers each private service's front gave a frame
	// navigation, of any kind: a frame that loads while the count stays went
	// somewhere the launcher never saw. workers names services that registered
	// a service worker (it may load screens by itself: never counted on).
	loads   map[string]int
	workers map[string]bool
	// pageOrigins are tmuxtogo's page's own origins, which the fix-links script
	// reports to.
	pageOrigins []string
}

type frameInfo struct {
	at        time.Time
	port      int
	frameable bool
}

type serviceForward struct {
	svc    Service // guarded by ServiceManager.mu (a path change rewrites it)
	port   int     // the remote port; a new port is a new forward
	public bool    // a plain forward; a flip is a new listener
	l      net.Listener
	cancel context.CancelFunc
	addr   string
	dead   atomic.Bool // the listener stopped accepting
}

// frameTTL bounds how long a frameability answer is reused.
const frameTTL = 5 * time.Minute

// NewServiceManager builds a manager; ctx ends all its listeners.
func NewServiceManager(ctx context.Context,
	dial func(context.Context, string) (net.Conn, error),
	read func(context.Context) ([]Service, error),
	run func(context.Context, string) (string, error), exclude ...int) *ServiceManager {
	m := &ServiceManager{ctx: ctx, dial: dial, read: read, run: run, exclude: exclude,
		fwd: map[string]*serviceForward{}, frames: map[string]frameInfo{}, loc: map[string]string{}, listen: Grant.listen,
		loads: map[string]int{}, workers: map[string]bool{}}
	if _, err := rand.Read(m.secret[:]); err != nil {
		panic("services: no randomness: " + err.Error())
	}
	m.proxy = &http.Transport{
		DialContext: func(ctx context.Context, _, addr string) (net.Conn, error) {
			dctx, cancel := context.WithTimeout(ctx, 10*time.Second)
			defer cancel()
			return m.dial(dctx, addr)
		},
		MaxIdleConnsPerHost: 4,
		IdleConnTimeout:     30 * time.Second,
	}
	return m
}

// publicPortSpan: a public service takes its remote port here when free,
// else the first free port up to this many above it, else any free port.
const publicPortSpan = 20

// listenPublic binds a public service's stable port on 127.0.0.1.
func (m *ServiceManager) listenPublic(g Grant, port int) (net.Listener, error) {
	for p := port; p <= port+publicPortSpan && p <= 65535; p++ {
		if l, err := m.listen(g, "tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(p))); err == nil {
			return l, nil
		}
	}
	return m.listen(g, "tcp", "127.0.0.1:0")
}

// Sync applies the configuration: a new service gets a listener on
// 127.0.0.1:0 (a public one on its stable port), a changed one (another port,
// a public/private flip) a new listener, a removed one is closed. A kept
// service keeps its listener as it is, alive or not: whether it still takes
// connections is rung 1's to check and rebuild (Relisten), never a sync's.
func (m *ServiceManager) Sync(want []Service) {
	m.mu.Lock()
	defer m.mu.Unlock()
	keep := map[string]bool{}
	for _, s := range want {
		keep[s.Name] = true
		if f := m.fwd[s.Name]; f != nil {
			if f.svc.Port == s.Port && f.public == s.Public {
				f.svc = s // a path change needs no new listener
				continue
			}
			f.close() // a new port or a public/private flip
			delete(m.fwd, s.Name)
			m.forget(s.Name)
		}
		// A listener that cannot be made is reported as not alive: List shows
		// the service without a url.
		_ = m.listenService(newGrant("services configuration: a service added, moved or flipped"), s, "")
	}
	for name, f := range m.fwd {
		if !keep[name] {
			f.close()
			delete(m.fwd, name)
			m.forget(name)
		}
	}
}

// forget drops what was recorded of name's screens; called with m.mu held.
func (m *ServiceManager) forget(name string) {
	delete(m.loc, name)
	delete(m.loads, name)
	delete(m.workers, name)
}

// listenService makes s's listener and starts serving it: at addr when given
// (the rung's rebuild keeps a service's address), else at a new one (a public
// service's stable port, a private one's 127.0.0.1:0). The one place a
// service listener is made; called with m.mu held.
func (m *ServiceManager) listenService(g Grant, s Service, addr string) error {
	var l net.Listener
	var err error
	if addr != "" {
		l, err = m.listen(g, "tcp", addr)
	}
	if l == nil {
		if s.Public {
			l, err = m.listenPublic(g, s.Port)
		} else {
			// The remote port number when free, so the service's own links
			// naming it open here; else any free port.
			l, err = m.listen(g, "tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(s.Port)))
			if err != nil {
				l, err = m.listen(g, "tcp", "127.0.0.1:0")
			}
		}
	}
	if err != nil {
		return err
	}
	fctx, cancel := context.WithCancel(m.ctx)
	f := &serviceForward{svc: s, port: s.Port, public: s.Public, l: l, cancel: cancel, addr: l.Addr().String()}
	m.fwd[s.Name] = f
	if s.Public {
		go m.serve(fctx, f)
	} else {
		go m.servePrivate(fctx, f)
	}
	return nil
}

// ServiceListener is one service listener as rung 1 sees it.
type ServiceListener struct {
	Name  string
	Addr  string
	Ended bool // its accept loop ended
}

// Listeners lists the services' listeners, by name: the part of rung 1's
// declaration that the services configuration adds.
func (m *ServiceManager) Listeners() []ServiceListener {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]ServiceListener, 0, len(m.fwd))
	for name, f := range m.fwd {
		out = append(out, ServiceListener{Name: name, Addr: f.addr, Ended: !f.alive()})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

// Relisten is rung 1's rebuild for the services: each listener that refuses a
// connection or whose accept loop ended is closed and listened on again at its
// own address, or at a new one when that address is taken. It returns one note
// per listener it made, and an error naming those it could not make.
func (m *ServiceManager) Relisten(ctx context.Context, g Grant) (notes []string, err error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	names := make([]string, 0, len(m.fwd))
	for name := range m.fwd {
		names = append(names, name)
	}
	sort.Strings(names)
	var failed []string
	for _, name := range names {
		f := m.fwd[name]
		if f.alive() && dialErr(ctx, f.addr) == nil {
			continue
		}
		if ctx.Err() != nil {
			return notes, context.Cause(ctx)
		}
		f.close()
		delete(m.fwd, name)
		if err := m.listenService(g, f.svc, f.addr); err != nil {
			failed = append(failed, fmt.Sprintf("%s: %v", name, err))
			continue
		}
		if now := m.fwd[name].addr; now == f.addr {
			notes = append(notes, fmt.Sprintf("service %s: listening on %s again", name, now))
		} else {
			notes = append(notes, fmt.Sprintf("service %s: %s was taken; it moved to %s", name, f.addr, now))
		}
	}
	if len(failed) > 0 {
		return notes, fmt.Errorf("cannot listen for service %s", strings.Join(failed, ", "))
	}
	return notes, nil
}

// dialErr connects to a local listener and closes at once, before sending
// anything: rung 1's check of one listener.
func dialErr(ctx context.Context, addr string) error {
	var d net.Dialer
	c, err := d.DialContext(ctx, "tcp", addr)
	if err != nil {
		return err
	}
	c.Close()
	return nil
}

// alive says whether the listener's accept loop still runs (rung 1's check
// also connects to it: a listener taken away refuses while its loop runs on).
func (f *serviceForward) alive() bool { return !f.dead.Load() }

func (f *serviceForward) close() { f.cancel(); f.l.Close() }

// Close ends every listener.
func (m *ServiceManager) Close() { m.Sync(nil) }

// Addr returns the local address of a service's listener ("" if none).
func (m *ServiceManager) Addr(name string) string {
	m.mu.Lock()
	defer m.mu.Unlock()
	if f := m.fwd[name]; f != nil {
		return f.addr
	}
	return ""
}

func (m *ServiceManager) serve(ctx context.Context, f *serviceForward) {
	context.AfterFunc(ctx, func() { f.l.Close() })
	defer f.dead.Store(true)
	for {
		c, err := f.l.Accept()
		if err != nil {
			if ctx.Err() != nil || !listenerGone(err) {
				if ctx.Err() != nil {
					return
				}
				time.Sleep(50 * time.Millisecond)
				continue
			}
			m.ended(f) // rung 1 finds it ended and listens again
			return
		}
		go m.pipe(ctx, c, f.port)
	}
}

// publicFirstByteWait is how long a public forward's connection may stay
// silent before its channel opens anyway: a client of a protocol where the
// server speaks first (SSH, SMTP, MySQL) waits for the service's greeting.
const publicFirstByteWait = 250 * time.Millisecond

// pipe carries one connection through a direct-tcpip channel to the service.
// The channel opens on the connection's first bytes, or once it stayed silent
// for publicFirstByteWait: one that closes before sending anything (rung 1's
// listener check, item 284) opens none.
func (m *ServiceManager) pipe(ctx context.Context, conn net.Conn, port int) {
	defer conn.Close()
	first := make([]byte, 4096)
	_ = conn.SetReadDeadline(time.Now().Add(publicFirstByteWait))
	n, err := conn.Read(first)
	_ = conn.SetReadDeadline(time.Time{})
	var ne net.Error
	if n == 0 && !(errors.As(err, &ne) && ne.Timeout()) {
		return // closed before a byte: rung 1's check
	}
	c := &prefixedConn{Conn: conn, pre: first[:n]}
	dctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	up, err := m.dial(dctx, net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
	cancel()
	if err != nil {
		return // the browser sees a reset; List reports the service as not alive
	}
	defer up.Close()
	var wg sync.WaitGroup
	wg.Add(2)
	half := func(dst, src net.Conn) {
		defer wg.Done()
		if _, err := io.Copy(dst, src); err != nil {
			c.Close()
			up.Close()
			return
		}
		if hc, ok := dst.(interface{ CloseWrite() error }); ok {
			_ = hc.CloseWrite()
		} else {
			dst.Close()
		}
	}
	go half(up, c)
	go half(c, up)
	wg.Wait()
}

// List re-reads the option, syncs the listeners and answers for each service:
// its local URL, whether it can be framed and whether it answers now.
func (m *ServiceManager) List(ctx context.Context) ([]ServiceInfo, error) {
	want, err := m.read(ctx)
	var refused *RefusedServices
	if errors.As(err, &refused) {
		m.refusedOnce(refused.Error()) // the valid ones still run
	} else if err != nil {
		return nil, err
	}
	m.Sync(want)
	out := make([]ServiceInfo, 0, len(want))
	for _, s := range want {
		info := ServiceInfo{Name: s.Name, Port: s.Port, Path: s.Path, Public: s.Public, RemotePort: s.Port,
			FixLinks: s.FixLinks, CanFixLinks: !s.Public}
		if addr := m.Addr(s.Name); addr != "" {
			if _, p, err := net.SplitHostPort(addr); err == nil {
				info.LocalPort, _ = strconv.Atoi(p)
				info.Mismatch = info.LocalPort != s.Port
			}
			info.URL = "http://" + addr + pathOrRoot(s.Path)
			info.Open = info.URL
			if s.Public {
				if _, p, err := net.SplitHostPort(addr); err == nil {
					info.PublicPort, _ = strconv.Atoi(p)
				}
			} else {
				info.Open = "http://" + addr + serviceAuthPath + "?" + url.Values{
					"ticket": {m.mac("ticket", addr)}, "to": {pathOrRoot(s.Path)}}.Encode()
			}
			info.Alive, info.Frameable = m.probe(ctx, s, addr)
		}
		out = append(out, info)
	}
	return out, nil
}

// Recheck is the SSH rung's hook (item 106 task 5.1): after the connection
// came back, the option is read again (Sync applies a changed configuration)
// and every service that does not answer through the new
// connection gets one line on out. The forwards need nothing else: their
// channels open on the current attempt.
func (m *ServiceManager) Recheck(out io.Writer) {
	ctx, cancel := context.WithTimeout(m.ctx, 10*time.Second)
	defer cancel()
	list, err := m.List(ctx)
	if err != nil || out == nil {
		return
	}
	for _, s := range list {
		if !s.Alive {
			fmt.Fprintf(out, "\rservice: %s (port %d) not answering after the reconnect\n", s.Name, s.Port)
		}
	}
}

func pathOrRoot(p string) string {
	if p == "" {
		return "/"
	}
	return p
}

// probe does a HEAD request through the forward: alive when any HTTP answer
// comes back, frameable by its headers. Frameability is remembered per service
// and port for frameTTL; liveness is asked every time.
func (m *ServiceManager) probe(ctx context.Context, s Service, addr string) (alive, frameable bool) {
	cctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	// Straight to the remote port through the in-process dial (a private
	// listener would refuse a request without its cookie), with the Host the
	// browser sends.
	req, err := http.NewRequestWithContext(cctx, http.MethodHead,
		"http://"+net.JoinHostPort("127.0.0.1", strconv.Itoa(s.Port))+pathOrRoot(s.Path), nil)
	if err != nil {
		return false, false
	}
	req.Host = addr
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		Transport: &http.Transport{DisableKeepAlives: true, DialContext: m.proxy.DialContext}}
	resp, err := client.Do(req)
	if err != nil {
		return false, false
	}
	resp.Body.Close()
	m.mu.Lock()
	defer m.mu.Unlock()
	if fi, ok := m.frames[s.Name]; ok && fi.port == s.Port && time.Since(fi.at) < frameTTL {
		return true, fi.frameable
	}
	fr := Frameable(resp.Header)
	m.frames[s.Name] = frameInfo{at: time.Now(), port: s.Port, frameable: fr}
	return true, fr
}

// Detect lists the remote's listening ports.
func (m *ServiceManager) Detect(ctx context.Context) ([]DetectedPort, error) {
	out, err := m.run(ctx, detectCommand)
	if err != nil && strings.TrimSpace(out) == "" {
		return nil, err
	}
	return ParseListening(out, m.exclude...), nil
}

// Handler answers the launcher endpoints; the page only ever GETs them.
func (m *ServiceManager) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc(servicesPath, func(w http.ResponseWriter, r *http.Request) {
		list, err := m.List(r.Context())
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		}
		writeJSON(w, list)
	})
	mux.HandleFunc(locationPath, func(w http.ResponseWriter, r *http.Request) {
		name := r.URL.Query().Get("name")
		m.mu.Lock()
		_, known := m.fwd[name]
		p := m.loc[name]
		n := m.loads[name]
		if m.workers[name] {
			n = 0
		}
		m.mu.Unlock()
		if !known {
			http.Error(w, "no such service", http.StatusNotFound)
			return
		}
		writeJSON(w, map[string]any{"name": name, "path": p, "loads": n})
	})
	mux.HandleFunc(detectPath, func(w http.ResponseWriter, r *http.Request) {
		ports, err := m.Detect(r.Context())
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		}
		writeJSON(w, ports)
	})
	return mux
}

func writeJSON(w http.ResponseWriter, v any) {
	if v == nil || (isNilSlice(v)) {
		v = []struct{}{}
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(v)
}

func isNilSlice(v any) bool {
	switch s := v.(type) {
	case []ServiceInfo:
		return s == nil
	case []DetectedPort:
		return s == nil
	}
	return false
}

var errNoPortDialer = errors.New("the connection cannot open service channels")

// dialRemote opens a channel to hostport on the remote through the current
// attempt, if it can (PortDialer).
func (s *supervisor) dialRemote(ctx context.Context, hostport string) (net.Conn, error) {
	a := s.cur.Load()
	if a == nil {
		return nil, errors.New("not connected")
	}
	if pd, ok := a.Attempt.(PortDialer); ok {
		return pd.DialRemote(ctx, hostport)
	}
	return nil, errNoPortDialer
}

// startServices gives the front its /_launcher/ endpoints and returns the
// function that closes the service listeners. Called by run for SSH targets.
func (s *supervisor) startServices(ctx context.Context) (stop func()) {
	m := NewServiceManager(ctx, s.dialRemote,
		func(c context.Context) ([]Service, error) { return ReadServices(c, s.ssh, s.tmuxPath) },
		func(c context.Context, cmd string) (string, error) {
			out, _, err := s.ssh.Run(c, cmd)
			return out, err
		}, s.remote)
	if s.cookieName != "" {
		m.stripCookies = []string{s.cookieName}
	}
	m.onEnded = func(name string) {
		if s.runner != nil {
			s.runner.Event(ladder.Event{Kind: ladder.EventDropped, Rung: 1, Detail: "service " + name + ": accept loop ended"})
		}
	}
	m.onRefused = func(msg string) { fmt.Fprintf(s.out, "\r%s\n", msg) }
	m.pageOrigins = []string{fmt.Sprintf("http://127.0.0.1:%d", s.local), fmt.Sprintf("http://localhost:%d", s.local)}
	s.services = m
	s.frontHandler = m.Handler()
	return m.Close
}

// refusedOnce tells onRefused about msg unless it was the last thing told.
func (m *ServiceManager) refusedOnce(msg string) {
	m.mu.Lock()
	same := msg == m.lastRefused
	m.lastRefused = msg
	m.mu.Unlock()
	if !same && m.onRefused != nil {
		m.onRefused(msg)
	}
}

// serviceAuthPath is a private service's sign-in: ?ticket=<mac>&to=<path>.
// Reserved on every private service's origin (the service's own path of that
// name is not reachable through the launcher).
const serviceAuthPath = "/__tmuxtogo/service-auth"

// serviceCookiePrefix starts every private service's cookie name; the port
// follows, because cookies on 127.0.0.1 are shared across ports.
const serviceCookiePrefix = "tmuxtogo_svc_"

// mac is purpose's HMAC for a listener address under the launcher's secret.
func (m *ServiceManager) mac(purpose, addr string) string {
	h := hmac.New(sha256.New, m.secret[:])
	io.WriteString(h, "tmuxtogo-service-v1\x00"+purpose+"\x00"+addr)
	return base64.RawURLEncoding.EncodeToString(h.Sum(nil))
}

func cookieNameFor(addr string) string {
	_, p, _ := net.SplitHostPort(addr)
	return serviceCookiePrefix + p
}

// servePrivate serves a private service's listener: the authenticated front
// end, until ctx ends or the listener dies.
func (m *ServiceManager) servePrivate(ctx context.Context, f *serviceForward) {
	srv := &http.Server{Handler: m.privateHandler(f), ReadHeaderTimeout: 30 * time.Second,
		ErrorLog: log.New(io.Discard, "", 0), BaseContext: func(net.Listener) context.Context { return ctx }}
	context.AfterFunc(ctx, func() { srv.Close() })
	defer f.dead.Store(true)
	_ = srv.Serve(f.l)
	if ctx.Err() == nil {
		m.ended(f) // rung 1 finds it ended and listens again
	}
}

// ended marks f's accept loop ended by itself and tells the ladder's side
// (onEnded): an event, never a repair.
func (m *ServiceManager) ended(f *serviceForward) {
	f.dead.Store(true)
	if m.onEnded != nil {
		m.onEnded(f.svc.Name)
	}
}

// privateHandler checks a private service's cookie and proxies what passes.
func (m *ServiceManager) privateHandler(f *serviceForward) http.Handler {
	target := net.JoinHostPort("127.0.0.1", strconv.Itoa(f.port))
	cookie := cookieNameFor(f.addr)
	want := m.mac("cookie", f.addr)
	strip := append([]string{}, m.stripCookies...)
	rp := &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.Out.URL.Scheme, pr.Out.URL.Host = "http", target
			pr.Out.Host = pr.In.Host // as a byte forward would: the service sees its own origin
			stripServiceCookies(pr.Out.Header, strip)
			if m.injectOn(f) && isScreenRequest(pr.In) {
				askPlain(pr.Out.Header)
			}
		},
		ModifyResponse: func(resp *http.Response) error {
			if resp.Request != nil && isFrameNavigation(resp.Request, resp) {
				m.recordLocation(f.svc.Name, resp.Request.URL.RequestURI())
			}
			if loc := resp.Header.Get("Location"); loc != "" {
				if nl, ok := m.mapLocation(loc); ok {
					resp.Header.Set("Location", nl)
				}
			}
			if resp.Request != nil && resp.Request.Header.Get("Sec-Fetch-Dest") == "iframe" {
				m.countLoad(f.svc.Name)
				// Back and forward inside the frame ask again, so the launcher
				// sees them.
				if isFrameNavigation(resp.Request, resp) {
					resp.Header.Set("Cache-Control", "no-store")
				}
			}
			if m.injectOn(f) {
				return addFixScript(resp)
			}
			return nil
		},
		Transport:     m.proxy,
		FlushInterval: -1, // event streams pass as they come
		ErrorLog:      log.New(io.Discard, "", 0),
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, _ error) {
			if r.Header.Get("Sec-Fetch-Dest") == "iframe" {
				m.countLoad(f.svc.Name)
			}
			http.Error(w, "The service is not answering through the connection.", http.StatusBadGateway)
		},
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == serviceAuthPath {
			m.signIn(w, r, f.addr, cookie, want)
			return
		}
		c, err := r.Cookie(cookie)
		if err != nil || !tokenEqual(c.Value, want) {
			w.Header().Set("Cache-Control", "no-store")
			http.Error(w, "This service is private: open it from the Services list.", http.StatusForbidden)
			return
		}
		if r.URL.Path == fixLinksPath {
			m.serveFixScript(w, f)
			return
		}
		if r.Header.Get("Service-Worker") == "script" {
			m.mu.Lock()
			m.workers[f.svc.Name] = true
			m.mu.Unlock()
		}
		rp.ServeHTTP(w, r)
	})
}

// mapLocation rewrites a redirect target naming localhost or 127.0.0.1 on a
// configured service's remote port to the address that service is opened at
// here: its listener's host (127.0.0.1, where a private service's sign-in cookie
// belongs; under localhost the cookie is not sent) and local port. Only the
// authority changes; ok is false when nothing applies.
func (m *ServiceManager) mapLocation(loc string) (string, bool) {
	u, err := url.Parse(loc)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return "", false
	}
	if h := strings.ToLower(u.Hostname()); h != "localhost" && h != "127.0.0.1" {
		return "", false
	}
	rp, err := strconv.Atoi(u.Port())
	if err != nil {
		return "", false
	}
	m.mu.Lock()
	local := ""
	names := make([]string, 0, len(m.fwd))
	for n := range m.fwd {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		if f := m.fwd[n]; f.port == rp {
			local = f.addr
			break
		}
	}
	m.mu.Unlock()
	if local == "" || local == u.Host {
		return "", false
	}
	u.Host = local
	return u.String(), true
}

func (m *ServiceManager) countLoad(name string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.fwd[name] != nil {
		m.loads[name]++
	}
}

// isFrameNavigation reports whether req (as sent to the service) was a
// document navigation of a frame or tab that got an HTML page: GET, a
// navigate-mode fetch whose destination is iframe or document, status 2xx.
// Subresources, scripts, XHR and non-HTML answers are not.
func isFrameNavigation(req *http.Request, resp *http.Response) bool {
	if req.Method != http.MethodGet || resp.StatusCode < 200 || resp.StatusCode > 299 {
		return false
	}
	if d := req.Header.Get("Sec-Fetch-Dest"); d != "iframe" && d != "document" {
		return false
	}
	if mode := req.Header.Get("Sec-Fetch-Mode"); mode != "" && mode != "navigate" {
		return false
	}
	mt, _, err := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	return err == nil && mt == "text/html"
}

// recordLocation keeps name's frame address: the request path and query
// only, never a cookie, a header or the launcher's ticket. The sign-in path
// never reaches here (it is answered before the proxy).
func (m *ServiceManager) recordLocation(name, uri string) {
	if !strings.HasPrefix(uri, "/") || strings.HasPrefix(uri, "//") || len(uri) > 4096 {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.fwd[name] != nil {
		m.loc[name] = uri
	}
}

// signIn checks a ticket, sets the service's cookie and goes on to `to` (a
// path on this origin only).
func (m *ServiceManager) signIn(w http.ResponseWriter, r *http.Request, addr, cookie, value string) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	if !tokenEqual(r.URL.Query().Get("ticket"), m.mac("ticket", addr)) {
		http.Error(w, "This service is private: open it from the Services list.", http.StatusForbidden)
		return
	}
	to := r.URL.Query().Get("to")
	if !strings.HasPrefix(to, "/") || strings.HasPrefix(to, "//") || strings.HasPrefix(to, "/\\") || to == serviceAuthPath {
		to = "/"
	}
	http.SetCookie(w, &http.Cookie{Name: cookie, Value: value, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode})
	http.Redirect(w, r, to, http.StatusSeeOther)
}

// stripServiceCookies drops the launcher's cookies (every private service's),
// every tmuxtogo session cookie (launchauth.IsCookieName: any key's, so an
// adopted tmuxtogo's too, whose key the launcher does not know) and the names
// given from a request's Cookie headers; the service never sees them.
func stripServiceCookies(h http.Header, names []string) {
	vals := h.Values("Cookie")
	if len(vals) == 0 {
		return
	}
	var keep []string
	for _, v := range vals {
		for _, part := range strings.Split(v, ";") {
			kv := strings.TrimSpace(part)
			if kv == "" {
				continue
			}
			name := kv
			if i := strings.IndexByte(kv, '='); i >= 0 {
				name = kv[:i]
			}
			drop := strings.HasPrefix(name, serviceCookiePrefix) || launchauth.IsCookieName(name)
			for _, n := range names {
				drop = drop || name == n
			}
			if !drop {
				keep = append(keep, kv)
			}
		}
	}
	h.Del("Cookie")
	if len(keep) > 0 {
		h.Set("Cookie", strings.Join(keep, "; "))
	}
}
