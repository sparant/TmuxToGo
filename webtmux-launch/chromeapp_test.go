package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"webtmux/pkg/launchauth"
)

func TestFindChromeAppMatchesTheExactPage(t *testing.T) {
	dir := t.TempDir()
	urls := map[string]string{
		"Other session.app": "http://127.0.0.1:8123/tmux/other@mac/",
		"Old port.app":      "http://127.0.0.1:9000/tmux/main@mac/",
		"Unreadable.app":    "",
		"webtmux.app":       "http://127.0.0.1:8123/tmux/main@mac/",
	}
	for name := range urls {
		if err := os.Mkdir(filepath.Join(dir, name), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	read := func(shim string) string { return urls[filepath.Base(shim)] }
	if got := findChromeApp("http://127.0.0.1:8123/tmux/main@mac/", dir, read); filepath.Base(got) != "webtmux.app" {
		t.Fatalf("found %q, want webtmux.app", got)
	}
	if got := findChromeApp("http://127.0.0.1:8123/tmux/main@mac", dir, read); filepath.Base(got) != "webtmux.app" {
		t.Fatalf("a missing trailing slash is the same page; found %q", got)
	}
	for _, u := range []string{
		"http://127.0.0.1:8123/tmux/",           // a prefix of an app's path is not its page
		"http://127.0.0.1:8124/tmux/main@mac/",  // another port is another origin
		"http://localhost:8123/tmux/main@mac/",  // and so is another host name
		"file:///Users/me/.config/login-1.html", // the login page never matches
	} {
		if got := findChromeApp(u, dir, read); got != "" {
			t.Errorf("%s matched %q", u, got)
		}
	}
	if got := findChromeApp("http://127.0.0.1:8123/tmux/main@mac/", filepath.Join(dir, "none"), read); got != "" {
		t.Errorf("no shim directory matched %q", got)
	}
}

func TestSignedInForTracksTheCookieLifetime(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	if signedInFor(0, now) {
		t.Error("never signed in must not count as signed in")
	}
	if !signedInFor(now.Add(-time.Hour).Unix(), now) {
		t.Error("a login an hour ago is still good")
	}
	if signedInFor(now.Add(-launchauth.SessionTTL+time.Hour).Unix(), now) {
		t.Error("a cookie expiring within the margin must not be relied on")
	}
}

func TestNewKeyForgetsTheSignIn(t *testing.T) {
	c := &targetConfig{SignedIn: time.Now().Unix(), LocalPort: freePortForTest(t)}
	if _, err := c.ensure(0); err != nil {
		t.Fatal(err)
	}
	if c.SignedIn != 0 {
		t.Error("a fresh key must reset SignedIn: no cookie is signed with it")
	}
}

func freePortForTest(t *testing.T) int {
	p, err := freeLocalPort()
	if err != nil {
		t.Fatal(err)
	}
	return p
}
