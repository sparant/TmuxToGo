package main

// The command-line launcher's UI: its console, the terminal for questions, and
// the system's browser (Google Chrome or an installed Chrome app preferred).

import (
	"context"
	"fmt"
	"io"
	"os"
	"time"

	"tmuxtogo/pkg/launch"
)

type consoleUI struct {
	// defaultBrowser skips the Chrome preference and opens the system default.
	defaultBrowser bool
}

// Out and Err are looked up on each use, not kept: stampOutput replaces the
// process's stdout and stderr after start-up.
func (consoleUI) Out() io.Writer { return os.Stdout }
func (consoleUI) Err() io.Writer { return os.Stderr }

func (consoleUI) Choose(title string, labels []string, noTTYHint string) (int, error) {
	return newChooser().Choose(title, labels, noTTYHint)
}

func (consoleUI) Confirm(question, noTTYHint string) (bool, error) {
	return newChooser().Confirm(question, noTTYHint)
}

// SignIn opens the installed Chrome app while the last login's cookie still
// holds, and otherwise a fresh login in the browser (see login.go).
func (u consoleUI) SignIn(req launch.SignInRequest) error {
	out := u.Out()
	if !req.Explicit && !req.NoBrowser && !u.defaultBrowser && openSignedInApp(req, out) {
		u.appHint(req.URL)
		return nil
	}
	if err := signIn(req, u.defaultBrowser, out); err != nil {
		return err
	}
	if !req.Explicit && !req.NoBrowser && !u.defaultBrowser {
		u.appHint(req.URL)
	}
	return nil
}

// Open opens url in the browser.
func (u consoleUI) Open(url string) error {
	if err := openBrowser(url, u.defaultBrowser); err != nil {
		return err
	}
	if !u.defaultBrowser {
		u.appHint(url)
	}
	return nil
}

// appHint follows a page opened in a tab where an installed Chrome app could
// have opened it (see chromeapp.go).
func (u consoleUI) appHint(url string) {
	if hint := chromeAppHint(url); hint != "" {
		fmt.Fprintln(u.Out(), hint)
	}
}

// openSignedInApp opens the installed Chrome app for req's page instead of a
// login, while the last login's cookie still holds (see chromeapp.go).
func openSignedInApp(req launch.SignInRequest, out io.Writer) bool {
	if !signedInFor(req.SignedIn, time.Now()) || !openChromeApp(req.URL) {
		return false
	}
	fmt.Fprintf(out, "opened the installed Chrome app (if it says it is not signed in: tmuxtogo-launch --login)\n")
	return true
}

// OfferTmuxInstall asks, on a terminal only, whether to install the tmux the
// target lacks (see launch.OfferInstallTmux).
func (u consoleUI) OfferTmuxInstall(ctx context.Context, t launch.Transport) bool {
	return launch.OfferInstallTmux(ctx, t, newChooser(), u.Err(), readPasswordNoEcho)
}
