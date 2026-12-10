package server

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"tmuxtogo/pkg/launchauth"
)

func launcherServer(t *testing.T) (*Server, http.Handler, launchauth.Key) {
	t.Helper()
	k, err := launchauth.NewKey()
	if err != nil {
		t.Fatal(err)
	}
	s := &Server{options: &Options{LauncherAuth: true, LaunchKey: &k, Address: "127.0.0.1"}}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	return s, s.setupHandlers(ctx, cancel, "/box/", newCounter(0)), k
}

func do(h http.Handler, r *http.Request) *httptest.ResponseRecorder {
	if r.Host == "example.com" || r.Host == "" {
		r.Host = "127.0.0.1:4000"
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func loginForm(tok string) *http.Request {
	r := httptest.NewRequest(http.MethodPost, "/box/login", strings.NewReader(url.Values{"token": {tok}}.Encode()))
	r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	r.Header.Set("Origin", "null") // the launcher's file:// page
	return r
}

func TestLauncherAuthRefusesWithoutSession(t *testing.T) {
	_, h, _ := launcherServer(t)
	for _, p := range []string{"/box/", "/box/favicon.ico", "/box/config.js", "/box/transfer/download?path=/etc/passwd", "/box/ws"} {
		if w := do(h, httptest.NewRequest(http.MethodGet, p, nil)); w.Code != http.StatusUnauthorized {
			t.Errorf("GET %s without a session: %d, want 401", p, w.Code)
		}
	}
}

func TestLauncherLoginGrantsSessionOnce(t *testing.T) {
	_, h, k := launcherServer(t)
	tok, _ := k.MintLogin(time.Now(), launchauth.LoginTTL)

	w := do(h, loginForm(tok))
	if w.Code != http.StatusOK {
		t.Fatalf("login: %d %s", w.Code, w.Body)
	}
	var cookie *http.Cookie
	for _, c := range w.Result().Cookies() {
		if c.Name == k.CookieName() {
			cookie = c
		}
	}
	if cookie == nil {
		t.Fatal("no session cookie set")
	}
	if !cookie.HttpOnly || cookie.SameSite != http.SameSiteStrictMode || cookie.Path != "/" {
		t.Errorf("cookie attributes: %+v", cookie)
	}
	if !strings.Contains(w.Body.String(), "/box/") {
		t.Errorf("login page should continue to the terminal: %s", w.Body)
	}

	r := httptest.NewRequest(http.MethodGet, "/box/favicon.ico", nil)
	r.AddCookie(cookie)
	if w := do(h, r); w.Code != http.StatusOK {
		t.Errorf("asset with session: %d", w.Code)
	}

	if w := do(h, loginForm(tok)); w.Code != http.StatusUnauthorized {
		t.Errorf("replayed token: %d, want 401", w.Code)
	}
	if w := do(h, httptest.NewRequest(http.MethodGet, "/box/login?token="+url.QueryEscape(tok), nil)); w.Code != http.StatusMethodNotAllowed {
		t.Errorf("GET login: %d, want 405", w.Code)
	}
}

func TestLauncherLoginRejectsForgeries(t *testing.T) {
	_, h, k := launcherServer(t)
	other, _ := launchauth.NewKey()
	foreign, _ := other.MintLogin(time.Now(), launchauth.LoginTTL)
	sess, _ := k.MintSession(time.Now())
	for name, tok := range map[string]string{"empty": "", "garbage": "x.y.z", "other key": foreign, "session as login": sess} {
		if w := do(h, loginForm(tok)); w.Code != http.StatusUnauthorized {
			t.Errorf("%s: %d, want 401", name, w.Code)
		}
	}
	// A bad cookie is no session either.
	r := httptest.NewRequest(http.MethodGet, "/box/favicon.ico", nil)
	bad, _ := other.MintSession(time.Now())
	r.AddCookie(&http.Cookie{Name: k.CookieName(), Value: bad})
	if w := do(h, r); w.Code != http.StatusUnauthorized {
		t.Errorf("foreign cookie: %d", w.Code)
	}
}

func TestHostCheckBlocksRebinding(t *testing.T) {
	_, h, _ := launcherServer(t)
	r := httptest.NewRequest(http.MethodGet, "/box/", nil)
	r.Host = "evil.example:4000"
	if w := do(h, r); w.Code != http.StatusMisdirectedRequest {
		t.Errorf("foreign Host: %d, want 421", w.Code)
	}
	for _, host := range []string{"127.0.0.1:4000", "localhost:4000", "[::1]:4000"} {
		r := httptest.NewRequest(http.MethodGet, "/box/", nil)
		r.Host = host
		if w := do(h, r); w.Code != http.StatusUnauthorized {
			t.Errorf("Host %s: %d, want the 401 of an unauthenticated page", host, w.Code)
		}
	}
}

func TestHostCheckOffOnPublicBind(t *testing.T) {
	s := &Server{options: &Options{Address: "0.0.0.0"}}
	if s.allowedHosts() != nil {
		t.Error("a public bind cannot know its names; nothing should be enforced")
	}
	s.options.AllowedHosts = "box.tail1234.ts.net, Box"
	if got := s.allowedHosts(); len(got) != 2 || got[1] != "box" {
		t.Errorf("--allowed-hosts: %v", got)
	}
}

func TestSameOrigin(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/ws", nil)
	r.Host = "127.0.0.1:4000"
	for origin, want := range map[string]bool{
		"":                      true, // non-browser client
		"http://127.0.0.1:4000": true,
		"http://127.0.0.1:4001": false,
		"https://evil.example":  false,
		"null":                  false,
	} {
		r.Header.Set("Origin", origin)
		if got := sameOrigin(r); got != want {
			t.Errorf("Origin %q: %v, want %v", origin, got, want)
		}
	}
}

func TestClientIPIgnoresForwardedFor(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r.RemoteAddr = "[::1]:5555"
	r.Header.Set("X-Forwarded-For", "203.0.113.9")
	if got := clientIP(r); got != "::1" {
		t.Errorf("clientIP = %q", got)
	}
}

func TestRedactPath(t *testing.T) {
	if got := redactPath("/s3cret/js/app.js", "/s3cret/"); strings.Contains(got, "s3cret") {
		t.Errorf("secret path logged: %s", got)
	}
	if got := redactPath("/box/js/app.js", "/"); got != "/box/js/app.js" {
		t.Errorf("root prefix should log as-is: %s", got)
	}
}

func TestUnixSocketListen(t *testing.T) {
	dir, err := os.MkdirTemp("", "wt")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	sock := filepath.Join(dir, "w.sock")
	s := &Server{options: &Options{UnixSocket: sock}}
	l, err := s.listen()
	if err != nil {
		t.Fatal(err)
	}
	fi, _ := os.Stat(sock)
	if fi.Mode().Perm() != 0o600 {
		t.Errorf("socket mode %v, want 0600", fi.Mode().Perm())
	}
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			c.Close()
		}
	}()
	if _, err := s.listen(); err == nil || !strings.Contains(err.Error(), "address already in use") {
		t.Errorf("second listen on a live socket: %v", err)
	}
	l.Close()
	// A stale file (nothing listening) is replaced. Closing a Go unix listener
	// unlinks it, so recreate one the way a SIGKILLed tmuxtogo leaves it.
	ul, _ := net.ListenUnix("unix", &net.UnixAddr{Name: sock, Net: "unix"})
	ul.SetUnlinkOnClose(false)
	ul.Close()
	l2, err := s.listen()
	if err != nil {
		t.Fatalf("stale socket not replaced: %v", err)
	}
	l2.Close()

	if err := os.WriteFile(sock, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := s.listen(); err == nil {
		t.Error("a regular file at the socket path must not be removed")
	}
}
