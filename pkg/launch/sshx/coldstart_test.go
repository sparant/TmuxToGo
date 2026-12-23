package sshx

// A cold start measured end to end over an emulated phone link: the real SSH
// transport, through a proxy that delays each direction and caps its rate, to
// the test SSH server running the real probe in a shell, with a tmuxtogo
// already running (this test binary, serving HTTP under the name tmuxtogo) and
// the app's page rungs as HTTP requests through the launcher's front. It
// measures; it asserts nothing about time, and runs only when asked:
//
//	TMUXTOGO_COLDSTART=1 go test ./pkg/launch/sshx -run TestColdStartTimings -v
//
// TMUXTOGO_COLDSTART_RTT (default 120ms) and TMUXTOGO_COLDSTART_RATE (bytes per
// second each way, default 51200) set the link; TMUXTOGO_COLDSTART_GITHUB
// (default 1200ms) is how long the release's checksums take to fetch, as on
// the phone's first connect after an install.

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"tmuxtogo/pkg/launch"
	"tmuxtogo/pkg/launch/ladder"
	"tmuxtogo/pkg/launch/sshx/sshtest"
)

const fakeTmuxToGoEnv = "TTG_COLDSTART_FAKE_TMUXTOGO"

func init() {
	// Re-executed as the running tmuxtogo: answer HTTP on its port until killed.
	if port := os.Getenv(fakeTmuxToGoEnv); port != "" {
		_ = http.ListenAndServe("127.0.0.1:"+port, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/html")
			if r.Header.Get("X-TmuxToGo-Probe") != "" {
				return
			}
			_, _ = w.Write([]byte(strings.Repeat("<!-- page -->\n", 2000))) // ~28 KB, a page's document
		}))
		os.Exit(0)
	}
}

func envDur(key string, def time.Duration) time.Duration {
	if v := os.Getenv(key); v != "" {
		if d, err := time.ParseDuration(v); err == nil {
			return d
		}
	}
	return def
}

// slowLink forwards to addr with oneWay delay and a rate cap in each direction.
func slowLink(t *testing.T, addr string, oneWay time.Duration, rate int) string {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	pipe := func(dst, src net.Conn) {
		type chunk struct {
			due time.Time
			b   []byte
		}
		q := make(chan chunk, 1024)
		go func() {
			defer close(q)
			for {
				buf := make([]byte, 16<<10)
				n, err := src.Read(buf)
				if n > 0 {
					q <- chunk{time.Now().Add(oneWay), buf[:n]}
				}
				if err != nil {
					return
				}
			}
		}()
		var free time.Time // when the link has sent what it was given
		for c := range q {
			time.Sleep(time.Until(c.due))
			if free.Before(time.Now()) {
				free = time.Now()
			}
			free = free.Add(time.Duration(len(c.b)) * time.Second / time.Duration(rate))
			time.Sleep(time.Until(free))
			if _, err := dst.Write(c.b); err != nil {
				break
			}
		}
		if tc, ok := dst.(*net.TCPConn); ok {
			_ = tc.CloseWrite()
		}
	}
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			s, err := net.Dial("tcp", addr)
			if err != nil {
				c.Close()
				continue
			}
			go pipe(s, c)
			go pipe(c, s)
		}
	}()
	return ln.Addr().String()
}

type benchUI struct{ out io.Writer }

func (u benchUI) Out() io.Writer                             { return u.out }
func (u benchUI) Err() io.Writer                             { return u.out }
func (benchUI) Choose(string, []string, string) (int, error) { return 0, nil }
func (benchUI) Confirm(string, string) (bool, error)         { return false, nil }
func (benchUI) SignIn(launch.SignInRequest) error            { return nil }
func (benchUI) Open(string) error                            { return nil }

// httpRung is a page rung: its rebuild is one GET through the launcher's front.
type httpRung struct {
	name string
	url  func() string
}

func (h httpRung) Spec() ladder.Spec {
	return ladder.Spec{Name: h.name, CheckDeadline: 3 * time.Second, RebuildDeadline: 20 * time.Second, Cover: "Loading…"}
}
func (h httpRung) Check(ctx context.Context, _ ladder.RunID) error { return h.get(ctx) }
func (h httpRung) Rebuild(ctx context.Context, _ ladder.RunID) error {
	return h.get(ctx)
}
func (h httpRung) get(ctx context.Context) error {
	if h.url == nil {
		return nil
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, h.url(), nil)
	if err != nil {
		return err
	}
	resp, err := (&http.Client{Transport: &http.Transport{DisableKeepAlives: true}}).Do(req)
	if err != nil {
		return err
	}
	_, _ = io.Copy(io.Discard, resp.Body)
	resp.Body.Close()
	return nil
}

func TestColdStartTimings(t *testing.T) {
	if os.Getenv("TMUXTOGO_COLDSTART") == "" {
		t.Skip("a measurement: TMUXTOGO_COLDSTART=1 runs it")
	}
	rtt := envDur("TMUXTOGO_COLDSTART_RTT", 120*time.Millisecond)
	rate := 51200
	if v, err := strconv.Atoi(os.Getenv("TMUXTOGO_COLDSTART_RATE")); err == nil && v > 0 {
		rate = v
	}
	github := envDur("TMUXTOGO_COLDSTART_GITHUB", 1200*time.Millisecond)
	// A release build's repo (stamped at link time), so the source is the release.
	owner, name := launch.RepoOwner, launch.RepoName
	launch.RepoOwner, launch.RepoName = "bench", "tmuxtogo"
	t.Cleanup(func() { launch.RepoOwner, launch.RepoName = owner, name })

	home := t.TempDir()
	bin := filepath.Join(home, "bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	tmux := "#!/bin/sh\ncase \"$1\" in\n-V) echo 'tmux 3.4';;\nlist-sessions) echo '3 0 1766000000 main';;\nesac\n"
	if err := os.WriteFile(filepath.Join(bin, "tmux"), []byte(tmux), 0o755); err != nil {
		t.Fatal(err)
	}
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(self, filepath.Join(bin, "tmuxtogo")); err != nil {
		t.Fatal(err)
	}
	l, _ := net.Listen("tcp", "127.0.0.1:0")
	port := l.Addr().(*net.TCPAddr).Port
	l.Close()
	srvCmd := exec.Command(filepath.Join(bin, "tmuxtogo"), "-w", "-a", "127.0.0.1", "-p", strconv.Itoa(port), "--no-auth", "tmux")
	srvCmd.Env = append(os.Environ(), fakeTmuxToGoEnv+"="+strconv.Itoa(port), "TMUXTOGO_SESSION=main")
	if err := srvCmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = srvCmd.Process.Kill(); _ = srvCmd.Wait() })
	for i := 0; ; i++ {
		if c, err := net.Dial("tcp", fmt.Sprintf("127.0.0.1:%d", port)); err == nil {
			c.Close()
			break
		}
		if i > 200 {
			t.Fatal("the fake tmuxtogo never listened")
		}
		time.Sleep(10 * time.Millisecond)
	}

	key := sshtest.NewKey(t)
	srv := sshtest.Start(t, key.PublicKey())
	srv.Env = []string{"PATH=" + bin + ":/usr/local/bin:/usr/bin:/bin", "HOME=" + home}
	link := slowLink(t, srv.Addr, rtt/2, rate)
	host, p, _ := net.SplitHostPort(link)
	lport, _ := strconv.Atoi(p)

	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(github)
		if strings.HasSuffix(r.URL.Path, "/SHA256SUMS") {
			fmt.Fprintf(w, "%s  tmuxtogo-linux-amd64\n%s  tmuxtogo-linux-arm64\n", strings.Repeat("a", 64), strings.Repeat("b", 64))
			return
		}
		http.NotFound(w, r)
	}))
	t.Cleanup(gh.Close)

	configDir := filepath.Join(home, "config")
	once := func(n int) (ready, running time.Duration, log string) {
		var stampTrace func(string)
		tr, err := New(Config{Host: host, Port: lport, User: "dev", Signer: key, HostKey: srv.HostKey.PublicKey(), Name: "bench",
			Trace: func(cat, line string) {
				if cat == "ssh" || cat == "dial" {
					stampTrace(cat + ": " + line + "\n")
				}
			}})
		if err != nil {
			t.Fatal(err)
		}
		o, err := launch.ParseArgs([]string{"--traffic-every", "0", "--no-update-check", "--tmuxtogo-version", "v1.0.19", "dev@bench"}, io.Discard)
		if err != nil {
			t.Fatal(err)
		}
		var mu sync.Mutex
		var url string
		var out strings.Builder
		began := time.Now()
		stamp := func(s string) {
			mu.Lock()
			fmt.Fprintf(&out, "+%5dms %s", time.Since(began).Milliseconds(), s)
			mu.Unlock()
		}
		stampTrace = stamp
		w := writerFunc(func(b []byte) (int, error) { stamp(string(b)); return len(b), nil })
		pageURL := func() string { mu.Lock(); defer mu.Unlock(); return url }
		readyCh, runningCh := make(chan time.Duration, 1), make(chan time.Duration, 1)
		host := &launch.LadderHost{
			Rungs:  []ladder.Rung{httpRung{"page", pageURL}, httpRung{"sockets", pageURL}, httpRung{name: "view"}},
			Events: make(chan ladder.Event),
			State: func(st ladder.State) {
				if st.Phase == ladder.PhaseRunning {
					select {
					case runningCh <- time.Since(began):
					default:
					}
				}
			},
		}
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan error, 1)
		d := launch.Deps{
			Transport: tr, ConfigKey: "bench", Host: "bench", UI: benchUI{out: w},
			Env:        launch.Env{ConfigDir: configDir, CacheDir: filepath.Join(home, fmt.Sprintf("cache-%d", n)), ReleaseURL: gh.URL},
			AdoptToken: "bench-token",
			Ladder:     host,
			State: func(kind, detail string) {
				switch kind {
				case launch.StateStarting:
					mu.Lock()
					url = detail
					mu.Unlock()
				case launch.StateReady:
					select {
					case readyCh <- time.Since(began):
					default:
					}
				}
			},
		}
		go func() { done <- launch.Run(ctx, o, d) }()
		select {
		case running = <-runningCh:
		case err := <-done:
			t.Fatalf("Run ended: %v\n%s", err, out.String())
		case <-time.After(60 * time.Second):
			t.Fatalf("not running after 60 s:\n%s", out.String())
		}
		select {
		case ready = <-readyCh:
		default:
		}
		cancel()
		<-done
		tr.Shutdown(context.Background())
		mu.Lock()
		defer mu.Unlock()
		return ready, running, out.String()
	}
	median := func(d []time.Duration) time.Duration {
		sort.Slice(d, func(a, b int) bool { return d[a] < d[b] })
		return d[len(d)/2]
	}
	const runs = 5
	var first, firstReady, next, nextReady []time.Duration
	var firstLog, nextLog string
	for i := 0; i < runs; i++ {
		_ = os.RemoveAll(configDir) // nothing remembered: the first start on this target
		r, run, lg := once(2 * i)
		first, firstReady, firstLog = append(first, run), append(firstReady, r), lg
		r, run, lg = once(2*i + 1) // the same target again
		next, nextReady, nextLog = append(next, run), append(nextReady, r), lg
	}
	t.Logf("link: RTT %v, %d B/s each way; checksums fetched in %v (an empty cache each start)", rtt, rate, github)
	t.Logf("first start on the target:  ready %v, every rung verified %v (median of %d: %v)", median(firstReady), median(first), runs, first)
	t.Logf("a later start:              ready %v, every rung verified %v (median of %d: %v)", median(nextReady), median(next), runs, next)
	t.Logf("first start's console:\n%s", firstLog)
	t.Logf("later start's console:\n%s", nextLog)
}

type writerFunc func([]byte) (int, error)

func (f writerFunc) Write(b []byte) (int, error) { return f(b) }
