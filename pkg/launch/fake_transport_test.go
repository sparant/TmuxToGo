package launch

// The library driven end to end through a fake Transport: no ssh, no
// processes, no network beyond loopback. The fake target answers the probe
// from a script, takes pushes into memory, and its attempts reach an
// in-test HTTP server standing in for tmuxtogo.

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"tmuxtogo/pkg/launchauth"
)

// probeNothingRunning: a Linux box with tmux and no tmuxtogo.
const probeNothingRunning = `TTGL_OS=Linux
TTGL_ARCH=x86_64
TTGL_HOME=/home/dev
TTGL_USER=dev
TTGL_TMUX=/usr/bin/tmux
TTGL_TMUXVER=tmux 3.4
TTGL_DISTRO=debian
`

// probeOneRunning adds a tmuxtogo the user started, without a password.
const probeOneRunning = probeNothingRunning + `TTGL_PID=4242
TTGL_CMDLINE=4242 /usr/local/bin/tmuxtogo -w -a 127.0.0.1 -p 8099 --no-auth tmux
TTGL_ENVIRON=4242 TMUXTOGO_SESSION=main
`

// fakeTarget is a Transport to a scripted machine.
type fakeTarget struct {
	probe string
	// tmuxtogo is what every attempt's Dial reaches; down makes it answer 502.
	tmuxtogo *httptest.Server
	down     atomic.Bool
	hosts    chan string // Host of each request that is not a health check
	// onStart, if set, may end an attempt as it starts (writing its stderr
	// first); n counts attempts from 1.
	onStart func(n int, spec AttemptSpec, a *fakeAttempt)
	// gone makes the installed-binary check answer "missing" (the target was reset) until
	// the next binary push.
	gone atomic.Bool
	// refuseForward: a forward-only attempt's far end refuses every
	// connection (the adopted tmuxtogo is gone; its port is closed).
	refuseForward atomic.Bool
	// healthHold, if set (before the first request), holds the launcher's
	// health checks until it is closed.
	healthHold chan struct{}
	// probeHold, if set, holds each probe until it is closed; probes counts them.
	probeHold chan struct{}
	probes    int
	// probeFails fails that many probes first.
	probeFails int

	mu        sync.Mutex
	runs      []string
	pushed    map[string][]byte
	specs     []AttemptSpec
	keys      []string
	stdin     *bufio.Reader
	shutdowns int
}

func newFakeTarget(t *testing.T, probe string) *fakeTarget {
	f := &fakeTarget{probe: probe, pushed: map[string][]byte{}, hosts: make(chan string, 16)}
	f.tmuxtogo = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get(probeHeader) == "" {
			select {
			case f.hosts <- r.Host:
			default:
			}
		}
		if h := f.healthHold; h != nil && r.Header.Get(probeHeader) == "health" {
			select {
			case <-h:
			case <-r.Context().Done():
				return
			}
		}
		if f.down.Load() {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		w.WriteHeader(http.StatusUnauthorized) // up, and asking for a sign-in
	}))
	t.Cleanup(f.tmuxtogo.Close)
	return f
}

func (f *fakeTarget) Run(ctx context.Context, remote string) (string, string, error) {
	if remote == probeScript {
		f.mu.Lock()
		hold := f.probeHold
		f.mu.Unlock()
		if hold != nil {
			select {
			case <-hold:
			case <-ctx.Done():
				return "", "", ctx.Err()
			}
		}
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.runs = append(f.runs, remote)
	if remote == probeScript {
		f.probes++
		if f.probeFails > 0 {
			f.probeFails--
			return "", "connection reset", errors.New("exit status 255")
		}
		return f.probe, "", nil
	}
	if strings.HasPrefix(remote, "if [ -x ") {
		if f.gone.Load() {
			return "missing\n", "", nil
		}
		return "present\n", "", nil
	}
	return "", "", nil
}

// RunWithStdin takes a push: "… cat > <tmp>; chmod …; mv -f <tmp> <dest>".
func (f *fakeTarget) RunWithStdin(ctx context.Context, remote string, stdin io.Reader) (string, error) {
	b, err := io.ReadAll(stdin)
	if err != nil {
		return "", err
	}
	i := strings.LastIndex(remote, " ")
	dest := strings.Trim(remote[i+1:], "'")
	f.mu.Lock()
	f.pushed[dest] = b
	f.mu.Unlock()
	if strings.Contains(dest, "/tmuxtogo-") {
		f.gone.Store(false)
	}
	return "", nil
}

func (f *fakeTarget) Start(ctx context.Context, spec AttemptSpec) (Attempt, error) {
	f.mu.Lock()
	if spec.Stdin != nil {
		// The same pipe every attempt: one reader, one line per attempt.
		if f.stdin == nil {
			f.stdin = bufio.NewReader(spec.Stdin)
		}
		line, _ := f.stdin.ReadString('\n')
		f.keys = append(f.keys, strings.TrimSuffix(line, "\n"))
	}
	f.specs = append(f.specs, spec)
	n := len(f.specs)
	f.mu.Unlock()
	a := &fakeAttempt{addr: f.tmuxtogo.Listener.Addr().String(), done: make(chan struct{}), refuse: spec.Remote == "" && f.refuseForward.Load()}
	go func() {
		select {
		case <-ctx.Done():
			a.end(ctx.Err())
		case <-a.done:
		}
	}()
	if f.onStart != nil {
		f.onStart(n, spec, a)
	}
	return a, nil
}

func (f *fakeTarget) Local() bool                        { return false }
func (f *fakeTarget) Where() string                      { return "the target" }
func (f *fakeTarget) Target() string                     { return "fakebox" }
func (*fakeTarget) Connect(context.Context, Grant) error { return nil }
func (f *fakeTarget) Shutdown(ctx context.Context)       { f.mu.Lock(); f.shutdowns++; f.mu.Unlock() }

func (f *fakeTarget) attempts() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.specs)
}

func (f *fakeTarget) spec(n int) AttemptSpec {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.specs[n]
}

// fakeAttempt is a connection that lasts until it is killed or ended.
type fakeAttempt struct {
	addr string
	done chan struct{}
	once sync.Once
	err  error
	// refuse: the forward's far end refuses (an adopted server that is gone).
	refuse bool
}

func (a *fakeAttempt) Dial(ctx context.Context) (net.Conn, error) {
	if a.refuse {
		return nil, errors.New("ssh: rejected: connect failed (connection refused)")
	}
	var d net.Dialer
	return d.DialContext(ctx, "tcp", a.addr)
}

func (a *fakeAttempt) end(err error) {
	a.once.Do(func() { a.err = err; close(a.done) })
}

func (a *fakeAttempt) Wait() error { <-a.done; return a.err }
func (a *fakeAttempt) Kill()       { a.end(errors.New("killed")) }

// fakeUI records what the launcher said and asked for.
type fakeUI struct {
	out      syncBuf
	mu       sync.Mutex
	signIns  []SignInRequest
	opened   []string
	chooseTo int
}

func (u *fakeUI) Out() io.Writer { return &u.out }
func (u *fakeUI) Err() io.Writer { return &u.out }
func (u *fakeUI) Choose(title string, labels []string, hint string) (int, error) {
	return u.chooseTo, nil
}
func (u *fakeUI) Confirm(question, hint string) (bool, error) { return false, errors.New(hint) }
func (u *fakeUI) SignIn(req SignInRequest) error {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.signIns = append(u.signIns, req)
	return nil
}
func (u *fakeUI) Open(url string) error {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.opened = append(u.opened, url)
	return nil
}

func (u *fakeUI) shown() int {
	u.mu.Lock()
	defer u.mu.Unlock()
	return len(u.signIns) + len(u.opened)
}

// states records Deps.State.
type states struct {
	mu   sync.Mutex
	seen []string
}

func (s *states) add(kind, detail string) {
	s.mu.Lock()
	s.seen = append(s.seen, kind)
	s.mu.Unlock()
}

func (s *states) count(kind string) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := 0
	for _, k := range s.seen {
		if k == kind {
			n++
		}
	}
	return n
}

// inOrder reports whether kinds appear in this order (not necessarily adjacent).
func (s *states) inOrder(kinds ...string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := 0
	for _, k := range s.seen {
		if i < len(kinds) && k == kinds[i] {
			i++
		}
	}
	return i == len(kinds)
}

// fakeRun is one Run against f, cancelled and waited for at cleanup.
type fakeRun struct {
	ui     *fakeUI
	states *states
	env    Env
	done   chan error
	cancel context.CancelFunc
}

func startFakeRun(t *testing.T, f *fakeTarget, env Env, args ...string) *fakeRun {
	t.Helper()
	return startFakeRunWith(t, f, env, nil, args...)
}

// startFakeRunWith is startFakeRun with more Deps (set by with, when not nil).
func startFakeRunWith(t *testing.T, f *fakeTarget, env Env, with func(*Deps), args ...string) *fakeRun {
	t.Helper()
	o, err := ParseArgs(append([]string{"--traffic-every", "0", "--no-update-check"}, append(args, "fakebox")...), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if env.ConfigDir == "" {
		dir := t.TempDir()
		env.ConfigDir, env.CacheDir = filepath.Join(dir, "config"), filepath.Join(dir, "cache")
	}
	r := &fakeRun{ui: &fakeUI{}, states: &states{}, env: env, done: make(chan error, 1)}
	ctx, cancel := context.WithCancel(context.Background())
	r.cancel = cancel
	d := Deps{Transport: f, UI: r.ui, Env: env, State: r.states.add}
	if with != nil {
		with(&d)
	}
	go func() { r.done <- Run(ctx, o, d) }()
	t.Cleanup(func() {
		cancel()
		select {
		case <-r.done:
		case <-time.After(10 * time.Second):
			t.Error("Run did not return after its context ended")
		}
	})
	return r
}

// stop ends the run and returns Run's error.
func (r *fakeRun) stop(t *testing.T) error {
	t.Helper()
	r.cancel()
	select {
	case err := <-r.done:
		r.done <- err // for the cleanup
		return err
	case <-time.After(10 * time.Second):
		t.Fatal("Run did not return after its context ended")
		return nil
	}
}

func (r *fakeRun) waitFor(t *testing.T, what string, ok func() bool) {
	t.Helper()
	waitUntil(t, &r.ui.out, what, 10*time.Second, ok)
}

// savedConfig is the target's config as Run left it on disk.
func savedConfig(t *testing.T, env Env) targetConfig {
	t.Helper()
	var c targetConfig
	b, err := os.ReadFile(configPath(env.ConfigDir, "fakebox"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(b, &c); err != nil {
		t.Fatal(err)
	}
	return c
}

// A launch through Run, end to end: probe, deploy from a local build
// directory, create the session, start tmuxtogo with the key on stdin, then
// carry a browser's request through the front and the attempt's Dial.
func TestRunLaunchesThroughAFakeTransport(t *testing.T) {
	f := newFakeTarget(t, probeNothingRunning)
	src := t.TempDir()
	binary := []byte("a tmuxtogo for linux-amd64")
	if err := os.WriteFile(filepath.Join(src, "tmuxtogo-linux-amd64"), binary, 0o755); err != nil {
		t.Fatal(err)
	}
	r := startFakeRun(t, f, Env{}, "--tmuxtogo-source", src)
	r.waitFor(t, "the sign-in", func() bool { return r.ui.shown() == 1 })

	// The browser's request reaches tmuxtogo through the front, Host intact.
	r.ui.mu.Lock()
	req := r.ui.signIns[0]
	r.ui.mu.Unlock()
	resp, err := http.Get(req.URL)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Errorf("through the front: %d, want tmuxtogo's 401", resp.StatusCode)
	}
	select {
	case host := <-f.hosts:
		if !strings.HasPrefix(req.URL, "http://"+host+"/") {
			t.Errorf("tmuxtogo saw Host %q for %s", host, req.URL)
		}
	case <-time.After(5 * time.Second):
		t.Error("the browser's request never reached tmuxtogo")
	}
	if err := r.stop(t); err != nil {
		t.Fatalf("Run: %v", err)
	}

	sum := sha256.Sum256(binary)
	installed := "/home/dev/.cache/tmuxtogo/tmuxtogo-" + hex.EncodeToString(sum[:])[:12]
	if got := f.pushed[installed]; string(got) != string(binary) {
		t.Errorf("binary not pushed to %s (pushed: %v)", installed, keys(f.pushed))
	}
	if len(f.pushed) != 2 {
		t.Errorf("want the binary and the attach script pushed, got %v", keys(f.pushed))
	}
	if !anyContains(f.runs, "new-session -d -s 'main'") {
		t.Errorf("the session was not created: %q", f.runs)
	}
	if f.attempts() != 1 {
		t.Fatalf("attempts: %d", f.attempts())
	}
	spec, cfg := f.spec(0), savedConfig(t, r.env)
	sock := fmt.Sprintf("/home/dev/.cache/tmuxtogo/run/tmuxtogo-%d.sock", cfg.RemotePort)
	if spec.ForwardTo != sock || !strings.Contains(spec.Remote, "'--unix-socket' '"+sock+"'") ||
		!strings.Contains(spec.Remote, "'"+installed+"'") {
		t.Errorf("attempt: forward %s, command %s", spec.ForwardTo, spec.Remote)
	}
	if f.keys[0] != cfg.AuthKey || strings.Contains(spec.Remote, cfg.AuthKey) {
		t.Errorf("the key must arrive on stdin (got %q) and never in the command", f.keys[0])
	}
	key, _ := launchauth.ParseKey(cfg.AuthKey)
	if tok, err := req.Mint(time.Minute); err != nil || launchauth.NewRedeemer(key).Redeem(tok, time.Now()) != nil {
		t.Errorf("the sign-in's token does not redeem: %v", err)
	}
	if !r.states.inOrder(StateProbing, StateDeploying, StateStarting, StateReady, StateStopped) {
		t.Errorf("states: %v", r.states.seen)
	}
	for _, want := range []string{`creating session "main"`, "deployed: " + installed, "ready: " + req.URL} {
		if !strings.Contains(r.ui.out.String(), want) {
			t.Errorf("console lacks %q:\n%s", want, r.ui.out.String())
		}
	}
	if f.shutdowns == 0 {
		t.Error("Run must shut the transport down on the way out")
	}
}

// Adopt: a tmuxtogo the user started is connected to as it is — nothing is
// pushed or started, the forward aims at its port, and that port is not saved
// as the launcher's own.
func TestRunAdoptsARunningTmuxToGo(t *testing.T) {
	f := newFakeTarget(t, probeOneRunning)
	r := startFakeRun(t, f, Env{})
	r.waitFor(t, "the browser", func() bool { return r.ui.shown() == 1 })
	if err := r.stop(t); err != nil {
		t.Fatalf("Run: %v", err)
	}
	if len(r.ui.opened) != 1 || len(r.ui.signIns) != 0 {
		t.Errorf("an instance without a password is opened, not signed in to: %v %v", r.ui.opened, r.ui.signIns)
	}
	spec := f.spec(0)
	if spec.Remote != "" || spec.ForwardTo != "127.0.0.1:8099" || spec.Stdin != nil {
		t.Errorf("adopt must only forward, to 127.0.0.1:8099: %+v", spec)
	}
	if len(f.pushed) != 0 || anyContains(f.runs, "new-session") {
		t.Errorf("adopt must deploy nothing and create nothing: pushed %v, ran %q", keys(f.pushed), f.runs)
	}
	if cfg := savedConfig(t, r.env); cfg.RemotePort == 8099 {
		t.Error("the adopted instance's port must not become the launcher's own")
	}
	if !strings.Contains(r.ui.out.String(), "run: nothing started") {
		t.Errorf("console:\n%s", r.ui.out.String())
	}
}

// Adopt mode has no launch key, so /_launcher/ needs a per-launch token: the
// front-end's (Deps.AdoptToken: the app mints one per Start and hands it to its
// own web view, user decision 2026-12-04) or, without one (the desktop), one
// minted by adoptLaunchToken and added to the opened address as a fragment
// (item 287). Requests with no token or a wrong one are refused either way,
// and the token never reaches the console.
func TestRunAdoptedLauncherRequiresAPerLaunchToken(t *testing.T) {
	const given = "adopt-token-from-the-app"
	get := func(t *testing.T, opened, q string) int {
		t.Helper()
		u, err := url.Parse(opened)
		if err != nil {
			t.Fatal(err)
		}
		resp, err := (&http.Client{Timeout: 5 * time.Second}).Get("http://" + u.Host + launcherPrefix + q)
		if err != nil {
			t.Fatalf("GET %s: %v", q, err)
		}
		resp.Body.Close()
		return resp.StatusCode
	}
	for _, tc := range []struct {
		name  string
		given string
	}{{"the app's token", given}, {"no token given (the desktop): one is minted", ""}} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFakeTarget(t, probeOneRunning)
			r := startFakeRunWith(t, f, Env{}, func(d *Deps) { d.AdoptToken = tc.given })
			r.waitFor(t, "the browser", func() bool { return r.ui.shown() == 1 })
			r.ui.mu.Lock()
			opened := r.ui.opened[0]
			r.ui.mu.Unlock()
			u, _ := url.Parse(opened)
			token := tc.given
			if tc.given == "" {
				key := LaunchTokenFragmentKey + "="
				if !strings.HasPrefix(u.Fragment, key) || len(u.Fragment) < len(key)+43 {
					t.Fatalf("the opened address must carry a minted token in its fragment: %q", opened)
				}
				token = strings.TrimPrefix(u.Fragment, key)
				if r.ui.shown() == 1 && strings.Contains(r.ui.out.String(), token) {
					t.Errorf("the token reached the console:\n%s", r.ui.out.String())
				}
			} else if u.Fragment != "" {
				t.Errorf("a token the front-end gave needs no fragment: %q", opened)
			}
			for q, want := range map[string]int{"?t=" + token: 200, "": 403, "?t=wrong": 403, "?t=" + token + "x": 403, "?t=": 403} {
				if got := get(t, opened, q); got != want {
					t.Errorf("GET %s%s: %d, want %d", launcherPrefix, q, got, want)
				}
			}
		})
	}
}

// One place decides the adopt token: the front-end's, else 32 fresh bytes.
func TestAdoptLaunchToken(t *testing.T) {
	if tok, frag := adoptLaunchToken("given"); tok != "given" || frag != "" {
		t.Errorf("given: %q %q", tok, frag)
	}
	a, fa := adoptLaunchToken("")
	b, _ := adoptLaunchToken("")
	if len(a) != 43 || a == b || fa != "#"+LaunchTokenFragmentKey+"="+a {
		t.Errorf("minted: %q %q %q", a, b, fa)
	}
	if raw, err := base64.RawURLEncoding.DecodeString(a); err != nil || len(raw) != 32 {
		t.Errorf("not 32 base64url bytes: %v", err)
	}
}

// tmuxtogo failing to bind its port moves it to another one at once: the next
// attempt's socket, command and the saved config all follow.
func TestRunMovesOffATakenRemotePort(t *testing.T) {
	f := newFakeTarget(t, probeNothingRunning)
	f.onStart = func(n int, spec AttemptSpec, a *fakeAttempt) {
		if n == 1 {
			fmt.Fprintln(spec.Stderr, "listen unix /home/dev/x.sock: bind: address already in use")
			a.end(errors.New("exit status 1"))
		}
	}
	src := t.TempDir()
	os.WriteFile(filepath.Join(src, "tmuxtogo-linux-amd64"), []byte("bytes"), 0o755)
	r := startFakeRun(t, f, Env{}, "--tmuxtogo-source", src)
	r.waitFor(t, "the sign-in", func() bool { return r.ui.shown() == 1 })
	r.stop(t)

	if f.attempts() != 2 {
		t.Fatalf("attempts: %d\n%s", f.attempts(), r.ui.out.String())
	}
	first, second := f.spec(0), f.spec(1)
	cfg := savedConfig(t, r.env)
	moved := fmt.Sprintf("tmuxtogo-%d.sock", cfg.RemotePort)
	if first.ForwardTo == second.ForwardTo || path.Base(second.ForwardTo) != moved || !strings.Contains(second.Remote, moved) {
		t.Errorf("the retry must use the new port %d: %s then %s", cfg.RemotePort, first.ForwardTo, second.ForwardTo)
	}
	if !strings.Contains(r.ui.out.String(), fmt.Sprintf("was taken; retrying on %d", cfg.RemotePort)) {
		t.Errorf("console:\n%s", r.ui.out.String())
	}
	if r.states.count(StateReconnecting) == 0 {
		t.Errorf("states: %v", r.states.seen)
	}
}

func sha256Bytes(s string) []byte { b := sha256.Sum256([]byte(s)); return b[:] }

// Rung 3's rebuild finds the deployed binary gone (the target was reset while the launcher was
// connected) and installs it again before starting tmuxtogo, instead of retrying a missing path
// forever (user, 2026-12-10: the review server, recreated, left the phone on "Reconnecting… 30 s").
func TestRunInstallsAgainWhenTheBinaryIsGone(t *testing.T) {
	// The start-up probe lists this build in the cache (an earlier run installed it), so only
	// a forced copy puts it back.
	f := newFakeTarget(t, probeNothingRunning+"TTGL_CACHE=tmuxtogo-"+short12(hex.EncodeToString(sha256Bytes("bytes")))+"\n")
	f.onStart = func(n int, spec AttemptSpec, a *fakeAttempt) {
		if n == 1 {
			f.gone.Store(true) // the machine is reset under the first attempt
			fmt.Fprintln(spec.Stderr, "bash: line 1: /home/dev/.cache/tmuxtogo/tmuxtogo-x: No such file or directory")
			a.end(errors.New("exit status 127"))
		}
	}
	src := t.TempDir()
	os.WriteFile(filepath.Join(src, "tmuxtogo-linux-amd64"), []byte("bytes"), 0o755)
	r := startFakeRun(t, f, Env{}, "--tmuxtogo-source", src)
	r.waitFor(t, "the sign-in", func() bool { return r.ui.shown() == 1 })
	r.stop(t)
	out := r.ui.out.String()
	if !strings.Contains(out, "installing it again") {
		t.Fatalf("no reinstall:\n%s", out)
	}
	f.mu.Lock()
	sessions := 0
	for _, c := range f.runs {
		if strings.Contains(c, "new-session -d -s") {
			sessions++
		}
	}
	f.mu.Unlock()
	if sessions < 2 {
		t.Errorf("the base session was not made again (%d session commands)", sessions)
	}
	if f.binaryPushes() != 1 {
		t.Errorf("binary pushes: %d (want exactly the reinstall)", f.binaryPushes())
	}
	if f.attempts() < 2 || f.gone.Load() {
		t.Errorf("attempts %d, still gone %v:\n%s", f.attempts(), f.gone.Load(), out)
	}
}

// A network change while the tunnel has stopped answering reconnects at once,
// without waiting for the health checks.
func TestRunReconnectsWhenTheNetworkChanges(t *testing.T) {
	f := newFakeTarget(t, probeNothingRunning)
	netCh := make(chan struct{})
	env := Env{NetReady: func(context.Context, string, func()) <-chan struct{} { return netCh }}
	dir := t.TempDir()
	env.ConfigDir, env.CacheDir = filepath.Join(dir, "config"), filepath.Join(dir, "cache")
	src := t.TempDir()
	os.WriteFile(filepath.Join(src, "tmuxtogo-linux-amd64"), []byte("bytes"), 0o755)
	r := startFakeRun(t, f, env, "--tmuxtogo-source", src)
	r.waitFor(t, "ready", func() bool { return r.states.count(StateReady) == 1 })

	f.down.Store(true)
	select {
	case netCh <- struct{}{}:
	case <-time.After(5 * time.Second):
		t.Fatal("nothing listens to Env.NetReady")
	}
	r.waitFor(t, "the reconnect", func() bool { return f.attempts() == 2 })
	if !strings.Contains(r.ui.out.String(), "network changed and the tunnel stopped answering; reconnecting now") {
		t.Errorf("console:\n%s", r.ui.out.String())
	}
	f.down.Store(false)
	r.waitFor(t, "ready again", func() bool { return r.states.count(StateReady) == 2 })
	if r.ui.shown() != 1 {
		t.Errorf("a reconnect must not open the browser again: %d", r.ui.shown())
	}
}

// A tunnel that answered and then fails its health checks is bounced and
// started again; the front-end hears it ended and came back.
func TestHealthCheckBouncesAWedgedTunnel(t *testing.T) {
	f := newFakeTarget(t, probeNothingRunning)
	front := freePortForTest(t)
	st := &states{}
	out := &syncBuf{}
	s := &supervisor{
		ssh:          f,
		local:        front,
		url:          fmt.Sprintf("http://127.0.0.1:%d/", front),
		out:          out,
		noBrowser:    true,
		netReady:     make(chan struct{}),
		healthEvery:  20 * time.Millisecond,
		healthFails:  3,
		trafficEvery: -1,
		state:        st.add,
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { _ = s.run(ctx); close(done) }()
	defer func() { cancel(); <-done }()

	waitUntil(t, out, "ready", 10*time.Second, func() bool { return st.count(StateReady) == 1 })
	f.down.Store(true)
	waitUntil(t, out, "the bounce", 10*time.Second, func() bool { return f.attempts() == 2 })
	if !strings.Contains(out.String(), "tunnel stopped answering; reconnecting") || st.count(StateEnded) != 1 {
		t.Errorf("states %v, console:\n%s", st.seen, out.String())
	}
	f.down.Store(false)
	waitUntil(t, out, "reconnected", 10*time.Second, func() bool { return strings.Contains(out.String(), "reconnected: ") })
	if !st.inOrder(StateReady, StateEnded, StateReconnecting, StateReady) {
		t.Errorf("states: %v", st.seen)
	}
}

func keys(m map[string][]byte) []string {
	var out []string
	for k := range m {
		out = append(out, k)
	}
	return out
}

func anyContains(list []string, s string) bool {
	for _, v := range list {
		if strings.Contains(v, s) {
			return true
		}
	}
	return false
}
