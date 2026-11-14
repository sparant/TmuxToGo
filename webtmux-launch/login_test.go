package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"webtmux/pkg/launchauth"
)

// The login page carries the token in its body, POSTs it to the target's
// /login, and is private: 0600 in a 0700 directory.
func TestLoginPageIsPrivateAndPostsTheToken(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	req, key := testSignIn("http://127.0.0.1:4321/tmux/main@box/login")
	page, err := writeLoginPage(req, launchauth.LoginTTL, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(page)
	body := string(b)
	if !strings.Contains(body, `method="post" action="http://127.0.0.1:4321/tmux/main@box/login"`) {
		t.Errorf("page does not POST to the target's login: %s", body)
	}
	tok := regexp.MustCompile(`name="token" value="([^"]+)"`).FindStringSubmatch(body)
	if tok == nil {
		t.Fatalf("no token in the page: %s", body)
	}
	if err := launchauth.NewRedeemer(key).Redeem(tok[1], time.Now()); err != nil {
		t.Errorf("the page's token does not redeem: %v", err)
	}
	if fi, _ := os.Stat(page); fi.Mode().Perm() != 0o600 {
		t.Errorf("page mode %v", fi.Mode().Perm())
	}
	if fi, _ := os.Stat(filepath.Dir(page)); fi.Mode().Perm() != 0o700 {
		t.Errorf("page directory mode %v", fi.Mode().Perm())
	}
}

// The page's form, submitted as a browser would, gets a session from a real
// webtmux handler chain — the launcher's and the server's halves agree.
func TestLoginPageRedeemsAgainstServer(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	k, _ := launchauth.ParseKey(pageKeyHex)
	r := launchauth.NewRedeemer(k)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if err := r.Redeem(req.PostFormValue("token"), time.Now()); err != nil {
			w.WriteHeader(http.StatusUnauthorized)
		}
	}))
	defer srv.Close()
	u, _ := url.Parse(srv.URL)
	port, _ := strconv.Atoi(u.Port())
	req, _ := testSignIn(fmt.Sprintf("http://127.0.0.1:%d/tmux/login", port))
	page, err := writeLoginPage(req, launchauth.LoginTTL, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(page)
	m := regexp.MustCompile(`action="([^"]+)".*name="token" value="([^"]+)"`).FindStringSubmatch(string(b))
	resp, err := http.PostForm(m[1], url.Values{"token": {m[2]}})
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Errorf("login → %d", resp.StatusCode)
	}
}

// pageKeyHex is the sign-in key the login page tests mint with.
const pageKeyHex = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff"

// testSignIn is a sign-in whose tokens are redeemed at loginURL.
func testSignIn(loginURL string) (SignInRequest, launchauth.Key) {
	k, _ := launchauth.ParseKey(pageKeyHex)
	return SignInRequest{
		LoginURL: loginURL,
		Mint:     func(ttl time.Duration) (string, error) { return k.MintLogin(time.Now(), ttl) },
	}, k
}

// Spent pages are swept; live ones are not.
func TestSweepLoginPages(t *testing.T) {
	dir := t.TempDir()
	old, fresh := filepath.Join(dir, "login-old.html"), filepath.Join(dir, "login-new.html")
	os.WriteFile(old, nil, 0o600)
	os.WriteFile(fresh, nil, 0o600)
	long := time.Now().Add(-launchauth.MaxLoginTTL - time.Minute)
	os.Chtimes(old, long, long)
	sweepLoginPages(dir, time.Now())
	if _, err := os.Stat(old); err == nil {
		t.Error("expired page left behind")
	}
	if _, err := os.Stat(fresh); err != nil {
		t.Error("live page swept")
	}
}

// Another launcher's webtmux dies with that launcher, and only its key signs
// in to it — never adopt it.
func TestAdoptableSkipsOtherLaunchers(t *testing.T) {
	var a, b instance
	a.Cmdline = strings.Fields("/h/.cache/webtmux/webtmux-abc -w --launcher-auth --unix-socket /h/s.sock --url-path /box/ /h/attach.sh")
	b.Cmdline = strings.Fields("webtmux -w -a 127.0.0.1 -p 8090 --no-auth tmux")
	a.parse("")
	b.parse("")
	got := adoptable([]instance{a, b}, false, nil)
	if len(got) != 1 || got[0].Port != 8090 {
		t.Errorf("adoptable = %+v", got)
	}
}

// The remote command, run by a real sh with the key as stdin's first line —
// what ssh does — hands webtmux the key in its environment, and the key is in
// no command line along the way.
func TestKeyReachesWebtmuxThroughStdin(t *testing.T) {
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("no sh")
	}
	home := t.TempDir()
	out := filepath.Join(home, "env.out")
	fake := filepath.Join(home, "fake-webtmux")
	// Stands in for webtmux: records what it was given, then waits to be killed.
	os.WriteFile(fake, []byte("#!/bin/sh\necho \"$WEBTMUX_LAUNCH_KEY|$*\" > "+out+"\nexec sleep 30\n"), 0o755)
	dep := planDeploy(&probe{Home: home}, strings.Repeat("a", 64))
	dep.BinaryPath = fake
	cfg := &targetConfig{RemotePort: 4242, host: "box", AuthKey: testKeyHex}
	cmd := exec.Command("/bin/sh", "-c", remoteCommand(dep, cfg, "main", "", &options{}))
	stdin, _ := cmd.StdinPipe()
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	stdin.Write([]byte(testKeyHex + "\n"))
	var got []byte
	for i := 0; i < 100; i++ {
		if got, _ = os.ReadFile(out); len(got) > 0 {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	stdin.Close() // the launcher going away
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		cmd.Process.Kill()
		t.Fatal("closing stdin did not stop the remote command")
	}
	key, args, _ := strings.Cut(strings.TrimSpace(string(got)), "|")
	if key != testKeyHex {
		t.Errorf("webtmux got key %q", key)
	}
	if strings.Contains(args, testKeyHex) || !strings.Contains(args, "--launcher-auth") {
		t.Errorf("webtmux args: %s", args)
	}
	if fi, err := os.Stat(filepath.Join(home, ".cache/webtmux/run")); err != nil || fi.Mode().Perm() != 0o700 {
		t.Errorf("socket directory not created private: %v", err)
	}
	if fi, err := os.Stat(dep.logPath(4242)); err != nil || fi.Mode().Perm() != 0o600 {
		t.Errorf("log not private: %v", err)
	}
}
