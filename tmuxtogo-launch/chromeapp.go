package main

// Installed Chrome apps. A tmuxtogo page installed as a Chrome app ("Install
// page as app…") is opened as that app — or, with its window already open,
// brought forward (the manifest's launch_handler is focus-existing) — instead
// of in a new browser tab.
//
// The app cannot redeem a login: its window only opens http(s) pages in its
// scope, and the login goes through a file:// page so the token is on no
// command line (see login.go). Cookies belong to the Chrome profile, though,
// so the session cookie a login in a tab bought serves the app too. The
// launcher therefore opens the app without a login only while its last login
// for this target's key is still within the cookie's lifetime; otherwise it
// signs in in a tab as before, and the next launch opens the app.
//
// Only macOS is covered: Chrome gives every app a shim bundle under
// ~/Applications/Chrome Apps.localized whose Info.plist names the URL it
// opens. On Linux and Windows that URL lives only in Chrome's own database.

import (
	neturl "net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"tmuxtogo/pkg/launchauth"
)

// appCookieMargin keeps the app off a cookie that would expire mid-session.
const appCookieMargin = 24 * time.Hour

// signedInFor reports whether the session cookie from the last login opened at
// signedIn (unix seconds, 0 for never) is still good at now.
func signedInFor(signedIn int64, now time.Time) bool {
	return signedIn != 0 && now.Sub(time.Unix(signedIn, 0)) < launchauth.SessionTTL-appCookieMargin
}

// openChromeApp opens the Chrome app installed for url, reporting whether
// there was one and it started.
func openChromeApp(url string) bool {
	if runtime.GOOS != "darwin" {
		return false
	}
	shim := chromeAppShim(url)
	return shim != "" && exec.Command("open", shim).Run() == nil
}

// chromeAppShim is the shim of the Chrome app installed for url, or "".
//
// A fragment (an adopted launcher's token, "#wlt=…") is not part of the match:
// the installed app opens its own saved address, so it cannot carry one.
func chromeAppShim(url string) string {
	url, _, _ = strings.Cut(url, "#")
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	return findChromeApp(url, filepath.Join(home, "Applications", "Chrome Apps.localized"), shimURL)
}

// chromeAppHint is the tip printed after url opened in a tab where Chrome
// could have opened it as an app: on macOS, with Chrome installed but no app
// for url. Chrome has no way for another program to install one — only the
// page's own menu — so the tip says where that is.
func chromeAppHint(url string) string {
	if runtime.GOOS != "darwin" || !chromeInstalled() || chromeAppShim(url) != "" {
		return ""
	}
	return appHintText
}

const appHintText = "tip: install this page as a Chrome app and the launcher opens it as its own window,\n" +
	"     or brings that window forward, instead of a new tab: in the tab, Chrome's ⋮ menu →\n" +
	"     Cast, save, and share → Install page as app…"

func chromeInstalled() bool {
	home, _ := os.UserHomeDir()
	for _, dir := range []string{"/Applications", filepath.Join(home, "Applications")} {
		if fileExists(filepath.Join(dir, "Google Chrome.app")) {
			return true
		}
	}
	return false
}

// findChromeApp returns the shim in dir whose app opens url, or "". shimURL is
// injected so tests need no plutil.
func findChromeApp(url, dir string, shimURL func(shim string) string) string {
	shims, _ := filepath.Glob(filepath.Join(dir, "*.app"))
	for _, shim := range shims {
		if sameAppPage(shimURL(shim), url) {
			return shim
		}
	}
	return ""
}

// shimURL is the URL a Chrome app shim opens: its app's start_url.
func shimURL(shim string) string {
	out, err := exec.Command("plutil", "-extract", "CrAppModeShortcutURL", "raw", "-o", "-",
		filepath.Join(shim, "Contents", "Info.plist")).Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

// sameAppPage reports whether an app starting at appURL opens url's page. The
// path must match, not merely contain url's: an app installed from another
// session's page would open that session, and the port is part of the origin,
// so an app from before a port change is a different app.
func sameAppPage(appURL, url string) bool {
	a, err := neturl.Parse(appURL)
	if err != nil || a.Host == "" {
		return false
	}
	b, err := neturl.Parse(url)
	if err != nil {
		return false
	}
	return a.Scheme == b.Scheme && a.Host == b.Host &&
		strings.TrimSuffix(a.Path, "/") == strings.TrimSuffix(b.Path, "/")
}
