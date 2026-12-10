package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"tmuxtogo/pkg/launch"
	"tmuxtogo/pkg/launchauth"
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
// tmuxtogo handler chain — the launcher's and the server's halves agree.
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
func testSignIn(loginURL string) (launch.SignInRequest, launchauth.Key) {
	k, _ := launchauth.ParseKey(pageKeyHex)
	return launch.SignInRequest{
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
