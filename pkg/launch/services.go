package launch

// Services: other web services on the machine we ssh to, shown as tabs
// (plan-remote-services, item 106). Launcher-only: without the launcher's SSH
// connection there is nothing to carry them.
//
// Each configured service gets its own local listener on 127.0.0.1:<random>
// (never 0.0.0.0, never a wildcard) so it is its own origin and runs at "/"
// unchanged. Every connection accepted there is dialled to 127.0.0.1:<port> on
// the remote through the SSH connection (PortDialer: one direct-tcpip channel
// per connection), so nothing new listens on the remote and the forward reaches
// only what the remote itself serves.
//
// The configuration lives in the tmux option @wt_services (JSON), so the
// desktop and the phone share it. This file is additive: the rest of the
// launcher knows only the hook in frontConn (frontIntercept) and the
// PortDialer interface in transport.go's spirit.

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ServicesOption is the tmux option (global) holding the service list.
const ServicesOption = "@wt_services"

// servicesPath is the launcher endpoint the page asks; a 404 there means "no
// launcher" and the page hides the feature.
const (
	servicesPath = "/_launcher/services"
	detectPath   = "/_launcher/services/detect"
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
}

// ServiceInfo is what /_launcher/services returns for one service.
type ServiceInfo struct {
	Name      string `json:"name"`
	Port      int    `json:"port"`
	Path      string `json:"path,omitempty"`
	URL       string `json:"url"`
	Frameable bool   `json:"frameable"`
	Alive     bool   `json:"alive"`
}

var serviceName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$`)

// ParseServices reads the option's value. Empty is no services. An invalid
// entry is an error, so a bad write is noticed rather than half applied.
func ParseServices(v string) ([]Service, error) {
	v = strings.TrimSpace(v)
	if v == "" {
		return nil, nil
	}
	var list []Service
	if err := json.Unmarshal([]byte(v), &list); err != nil {
		return nil, fmt.Errorf("services: %v", err)
	}
	if len(list) > maxServices {
		return nil, fmt.Errorf("services: %d entries (at most %d)", len(list), maxServices)
	}
	seen := map[string]bool{}
	for i := range list {
		s := &list[i]
		if !serviceName.MatchString(s.Name) {
			return nil, fmt.Errorf("services: bad name %q", s.Name)
		}
		if seen[s.Name] {
			return nil, fmt.Errorf("services: duplicate name %q", s.Name)
		}
		seen[s.Name] = true
		if s.Port < 1 || s.Port > 65535 {
			return nil, fmt.Errorf("services: %s: bad port %d", s.Name, s.Port)
		}
		p := strings.TrimSpace(s.Path)
		if p != "" && !strings.HasPrefix(p, "/") {
			p = "/" + p
		}
		for _, r := range p {
			if r <= ' ' || r == 0x7f {
				return nil, fmt.Errorf("services: %s: bad path", s.Name)
			}
		}
		s.Path = p
	}
	return list, nil
}

// ReadServices reads @wt_services from the target's tmux.
func ReadServices(ctx context.Context, tr Transport, tmuxPath string) ([]Service, error) {
	if tmuxPath == "" {
		tmuxPath = "tmux"
	}
	out, _, err := tr.Run(ctx, ShellQuote(tmuxPath)+" show-options -gqv "+ServicesOption)
	if err != nil {
		return nil, err
	}
	return ParseServices(out)
}

// Frameable says whether a response with these headers may be shown in an
// iframe of another origin (webtmux's page): X-Frame-Options DENY or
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
// loopback-reachable listening ports, without the excluded ones (webtmux's own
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
	// exclude lists ports Detect leaves out (webtmux's own).
	exclude []int

	mu     sync.Mutex
	ctx    context.Context
	fwd    map[string]*serviceForward
	frames map[string]frameInfo
}

type frameInfo struct {
	at        time.Time
	port      int
	frameable bool
}

type serviceForward struct {
	svc    Service
	l      net.Listener
	cancel context.CancelFunc
	addr   string
}

// frameTTL bounds how long a frameability answer is reused.
const frameTTL = 5 * time.Minute

// NewServiceManager builds a manager; ctx ends all its listeners.
func NewServiceManager(ctx context.Context,
	dial func(context.Context, string) (net.Conn, error),
	read func(context.Context) ([]Service, error),
	run func(context.Context, string) (string, error), exclude ...int) *ServiceManager {
	return &ServiceManager{ctx: ctx, dial: dial, read: read, run: run, exclude: exclude,
		fwd: map[string]*serviceForward{}, frames: map[string]frameInfo{}}
}

// Sync makes the listeners match want: new ones listen on 127.0.0.1:0, changed
// ones (a different port) are replaced, removed ones are closed. A listener
// that died is listened on again.
func (m *ServiceManager) Sync(want []Service) {
	m.mu.Lock()
	defer m.mu.Unlock()
	keep := map[string]bool{}
	for _, s := range want {
		keep[s.Name] = true
		if f := m.fwd[s.Name]; f != nil {
			if f.svc.Port == s.Port && f.alive() {
				f.svc = s // a path change needs no new listener
				continue
			}
			f.close()
			delete(m.fwd, s.Name)
		}
		l, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			continue // reported as not alive: List shows it without a url
		}
		fctx, cancel := context.WithCancel(m.ctx)
		f := &serviceForward{svc: s, l: l, cancel: cancel, addr: l.Addr().String()}
		m.fwd[s.Name] = f
		go m.serve(fctx, f)
	}
	for name, f := range m.fwd {
		if !keep[name] {
			f.close()
			delete(m.fwd, name)
		}
	}
}

func (f *serviceForward) alive() bool {
	c, err := net.DialTimeout("tcp", f.addr, time.Second)
	if err != nil {
		return false
	}
	c.Close()
	return true
}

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
			return // Sync re-listens on the next pass (alive() fails)
		}
		go m.pipe(ctx, c, f.svc.Port)
	}
}

// pipe carries one connection through a direct-tcpip channel to the service.
func (m *ServiceManager) pipe(ctx context.Context, c net.Conn, port int) {
	defer c.Close()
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
	if err != nil {
		return nil, err
	}
	m.Sync(want)
	out := make([]ServiceInfo, 0, len(want))
	for _, s := range want {
		info := ServiceInfo{Name: s.Name, Port: s.Port, Path: s.Path}
		if addr := m.Addr(s.Name); addr != "" {
			info.URL = "http://" + addr + pathOrRoot(s.Path)
			info.Alive, info.Frameable = m.probe(ctx, s, addr)
		}
		out = append(out, info)
	}
	return out, nil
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
	req, err := http.NewRequestWithContext(cctx, http.MethodHead, "http://"+addr+pathOrRoot(s.Path), nil)
	if err != nil {
		return false, false
	}
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		Transport: &http.Transport{DisableKeepAlives: true}}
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

// frontIntercept is the one hook the browser-facing front has: a connection
// whose first request is for /_launcher/ is answered here, not piped to
// webtmux. head is what was read of the connection so far. It reports whether
// it took the connection (the caller then must not pipe it). Only GET requests
// on the first request of a connection are seen; the page asks with a fresh
// request each time and treats 404 as "no launcher", so a keep-alive
// connection that started as webtmux traffic simply gets webtmux's 404 and the
// page retries (see HANDOFF-106).
func frontIntercept(h http.Handler, c net.Conn, head []byte) bool {
	if h == nil || !bytes.HasPrefix(head, []byte("GET "+"/_launcher/")) {
		return false
	}
	_ = c.SetReadDeadline(time.Now().Add(5 * time.Second))
	req, err := http.ReadRequest(bufio.NewReader(io.MultiReader(bytes.NewReader(head), c)))
	if err != nil {
		return false
	}
	_ = c.SetReadDeadline(time.Time{})
	if !strings.HasPrefix(req.URL.Path, "/_launcher/") {
		return false
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	resp := rec.Result()
	resp.Header.Set("Connection", "close")
	resp.Close = true
	_ = resp.Write(c)
	c.Close()
	return true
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
	s.services = m
	s.frontHandler = m.Handler()
	return m.Close
}
