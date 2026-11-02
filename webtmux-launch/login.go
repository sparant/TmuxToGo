package main

// Browser sign-in: the launcher's half of pkg/launchauth.
//
// The one-time token must reach the browser without passing through anything
// another user can read. A URL would not do — `open <url>` puts it in `ps` on
// this machine, and the browser keeps it in history. So the token goes into a
// small HTML page, 0600 in a 0700 directory, that POSTs it to webtmux's /login
// as soon as it loads; the browser is opened on the FILE, and only its path is
// ever on a command line. A page left behind is harmless once its token has
// been used or has expired; they are swept anyway.

import (
	"fmt"
	"html/template"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"webtmux/pkg/launchauth"
)

// noBrowserLoginTTL is for a login page printed for the user to open by hand
// (--no-browser), which may take longer than a browser the launcher started.
const noBrowserLoginTTL = 10 * time.Minute

func loginDir() string { return filepath.Join(configDir(), "login") }

var loginPage = template.Must(template.New("login").Parse(`<!doctype html>
<meta charset="utf-8"><title>webtmux sign-in</title>
<form method="post" action="{{.Action}}"><input type="hidden" name="token" value="{{.Token}}">
<noscript><button>Sign in to webtmux</button></noscript></form>
<script>document.forms[0].submit()</script>
`))

// writeLoginPage mints a token for cfg's webtmux and writes the page that
// redeems it, returning the page's path.
func writeLoginPage(cfg *targetConfig, ttl time.Duration, now time.Time) (string, error) {
	tok, err := cfg.key().MintLogin(now, ttl)
	if err != nil {
		return "", err
	}
	dir := loginDir()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	// MkdirAll leaves an existing directory's mode alone.
	if err := os.Chmod(dir, 0o700); err != nil {
		return "", err
	}
	sweepLoginPages(dir, now)
	f, err := os.CreateTemp(dir, "login-*.html") // created 0600
	if err != nil {
		return "", err
	}
	defer f.Close()
	action := fmt.Sprintf("http://127.0.0.1:%d%s%s", cfg.LocalPort, cfg.urlPath(), "login")
	if err := loginPage.Execute(f, struct{ Action, Token string }{action, tok}); err != nil {
		os.Remove(f.Name())
		return "", err
	}
	return f.Name(), nil
}

// sweepLoginPages removes pages whose tokens can no longer be redeemed.
func sweepLoginPages(dir string, now time.Time) {
	ents, _ := os.ReadDir(dir)
	for _, e := range ents {
		if !strings.HasPrefix(e.Name(), "login-") {
			continue
		}
		if fi, err := e.Info(); err == nil && now.Sub(fi.ModTime()) > launchauth.MaxLoginTTL {
			os.Remove(filepath.Join(dir, e.Name()))
		}
	}
}

// signIn opens a fresh login in the browser, or with noBrowser prints where it
// is. The page is removed once its token has expired, if this process is
// still running then; otherwise the next sweep takes it.
func signIn(cfg *targetConfig, noBrowser, defaultBrowser bool, out io.Writer) error {
	ttl := launchauth.LoginTTL
	if noBrowser {
		ttl = noBrowserLoginTTL
	}
	page, err := writeLoginPage(cfg, ttl, time.Now())
	if err != nil {
		return fmt.Errorf("writing the login page: %v", err)
	}
	time.AfterFunc(ttl, func() { os.Remove(page) })
	if noBrowser {
		fmt.Fprintf(out, "login: open file://%s in a browser on this machine (one use, within %v)\n", page, ttl)
		return nil
	}
	if insideWSL() {
		// The browser is Windows', which cannot open a Linux path; WSL's
		// \\wsl.localhost\<distro>\… form of it, it can.
		if out, err := exec.Command("wslpath", "-w", page).Output(); err == nil {
			page = strings.TrimSpace(string(out))
		}
	}
	if err := openBrowser(page, defaultBrowser); err != nil {
		return fmt.Errorf("could not open a browser: %v (open file://%s within %v)", err, page, ttl)
	}
	cfg.SignedIn = time.Now().Unix()
	_ = cfg.save()
	return nil
}

// openSignedInApp opens cfg's installed Chrome app instead of a login, while
// the last login's cookie still holds (see chromeapp.go).
func openSignedInApp(cfg *targetConfig, out io.Writer) bool {
	if !signedInFor(cfg.SignedIn, time.Now()) || !openChromeApp(cfg.url()) {
		return false
	}
	fmt.Fprintf(out, "opened the installed Chrome app (if it says it is not signed in: webtmux-launch --login)\n")
	return true
}

// loginCommand is --login: sign a browser in to the webtmux a running launcher
// started for target, using the key saved for it. No SSH and no probe — the
// key, the local port and the saved URL path are all it needs.
func loginCommand(o *options) error {
	// The same config run() chose for this target (see its runner selection).
	key, what := o.target, fmt.Sprintf("%q", o.target)
	distro, isWSL := parseWSLTarget(runtime.GOOS, o.target)
	switch {
	case !o.forceSSH && (isWSL || runtime.GOOS == "windows" && isLocalTarget(o.target)):
		key, what = "@"+wslLabel(distro), "WSL"
	case !o.forceSSH && isLocalTarget(o.target):
		key, what = localConfigKey, "this machine"
	}
	cfg := loadTargetConfig(key)
	if _, err := launchauth.ParseKey(cfg.AuthKey); err != nil || cfg.LocalPort == 0 || cfg.URLPath == "" {
		return fmt.Errorf("no saved sign-in key for %s in %s — start it with webtmux-launch first", what, cfg.path)
	}
	fmt.Printf("url: http://127.0.0.1:%d%s\n", cfg.LocalPort, cfg.urlPath())
	return signIn(cfg, o.noBrowser, o.defBrowser, os.Stdout)
}

// localName labels this machine's URL: its short host name.
func localName() string {
	h, err := os.Hostname()
	if err != nil || h == "" {
		return "localhost"
	}
	h, _, _ = strings.Cut(h, ".")
	return h
}
