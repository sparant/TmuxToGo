package main

// Browser sign-in: the launcher's half of pkg/launchauth.
//
// The one-time token must reach the browser without passing through anything
// another user can read. A URL would not do — `open <url>` puts it in `ps` on
// this machine, and the browser keeps it in history. So the token goes into a
// small HTML page, 0600 in a 0700 directory, that POSTs it to tmuxtogo's /login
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

	"tmuxtogo/pkg/launch"
	"tmuxtogo/pkg/launchauth"
)

// noBrowserLoginTTL is for a login page printed for the user to open by hand
// (--no-browser), which may take longer than a browser the launcher started.
const noBrowserLoginTTL = 10 * time.Minute

func loginDir() string { return filepath.Join(configDir(), "login") }

// configDir and launcherCacheRoot are the launcher's own directories, under
// $HOME (see launch.Env).
func configDir() string { return filepath.Join(homeDir(), ".config", "tmuxtogo-launch") }

func launcherCacheRoot() string { return filepath.Join(homeDir(), ".cache", "tmuxtogo-launch") }

// consoleEnv is the launch.Env of the command-line launcher.
func consoleEnv() launch.Env {
	return launch.Env{ConfigDir: configDir(), CacheDir: launcherCacheRoot(), Getenv: os.Getenv, NetReady: watchNetwork}
}

var loginPage = template.Must(template.New("login").Parse(`<!doctype html>
<meta charset="utf-8"><title>TmuxToGo sign-in</title>
<form method="post" action="{{.Action}}"><input type="hidden" name="token" value="{{.Token}}">
<noscript><button>Sign in to TmuxToGo</button></noscript></form>
<script>document.forms[0].submit()</script>
`))

// writeLoginPage mints a token for req's tmuxtogo and writes the page that
// redeems it, returning the page's path.
func writeLoginPage(req launch.SignInRequest, ttl time.Duration, now time.Time) (string, error) {
	tok, err := req.Mint(ttl)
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
	if err := loginPage.Execute(f, struct{ Action, Token string }{req.LoginURL, tok}); err != nil {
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

// signIn opens a fresh login in the browser, or with req.NoBrowser prints
// where it is. The page is removed once its token has expired, if this process
// is still running then; otherwise the next sweep takes it.
func signIn(req launch.SignInRequest, defaultBrowser bool, out io.Writer) error {
	ttl := launchauth.LoginTTL
	if req.NoBrowser {
		ttl = noBrowserLoginTTL
	}
	page, err := writeLoginPage(req, ttl, time.Now())
	if err != nil {
		return fmt.Errorf("writing the login page: %v", err)
	}
	time.AfterFunc(ttl, func() { os.Remove(page) })
	if req.NoBrowser {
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
	req.MarkSignedIn()
	return nil
}

// loginCommand is --login: sign a browser in to the tmuxtogo a running launcher
// started for target, using the key saved for it. No SSH and no probe — the
// key, the local port and the saved URL path are all it needs.
func loginCommand(o *launch.Options) error {
	// The same config run() chose for this target (see its runner selection).
	key, what := o.Target(), fmt.Sprintf("%q", o.Target())
	distro, isWSL := parseWSLTarget(runtime.GOOS, o.Target())
	switch {
	case !o.ForceSSH() && (isWSL || runtime.GOOS == "windows" && isLocalTarget(o.Target())):
		key, what = "@"+wslLabel(distro), "WSL"
	case !o.ForceSSH() && isLocalTarget(o.Target()):
		key, what = localConfigKey, "this machine"
	}
	return launch.Login(o, launch.Deps{ConfigKey: key, UI: consoleUI{defaultBrowser: o.DefaultBrowser()}, Env: consoleEnv(), Advise: launch.CommandLineAdvice}, what)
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
