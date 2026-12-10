package launch

// The seam between the launcher's logic and whoever is watching it.
//
// Everything the launcher tells or asks a person goes through a UI: progress
// lines to Out and warnings to Err, the rare question (which of several
// running tmuxtogo instances, whether to trust a republished release), and
// handing the browser its page. The command-line launcher's UI is its console
// (tmuxtogo-launch/consoleui.go); another front-end brings its own.

import (
	"bufio"
	"fmt"
	"io"
	"strconv"
	"strings"
	"time"
)

// UI is how the launcher talks to a person.
type UI interface {
	// Out receives the launcher's progress lines; Err its warnings.
	Out() io.Writer
	Err() io.Writer
	// Chooser asks the questions the launcher cannot answer itself.
	Chooser
	// SignIn signs a browser in to tmuxtogo with a one-time login (see
	// SignInRequest), or says where the login is.
	SignIn(req SignInRequest) error
	// Open shows url, a page that needs no sign-in (an adopted tmuxtogo).
	Open(url string) error
}

// Chooser asks a person to decide, when the launcher genuinely cannot know.
// noTTYHint is what to say when nobody can be asked, and is returned as the
// error: the front-end's own advice (Deps.Advise) on deciding it otherwise —
// for the command line, the flag that decides it. It may be empty.
type Chooser interface {
	// Choose presents labels and returns the index picked.
	Choose(title string, labels []string, noTTYHint string) (int, error)
	// Confirm asks a yes/no question; anything but yes is no.
	Confirm(question, noTTYHint string) (bool, error)
}

// SignInRequest is one sign-in: everything a front-end needs to get a browser
// a session on the launcher's tmuxtogo, without the key itself.
type SignInRequest struct {
	// URL is the page the browser ends up on.
	URL string
	// LoginURL is where a login token is redeemed: POST it as the form field
	// "token".
	LoginURL string
	// Mint makes a one-time login token, good for ttl.
	Mint func(ttl time.Duration) (string, error)
	// SignedIn is when a browser was last signed in with this key (unix
	// seconds, 0 for never); its session cookie may still be good.
	SignedIn int64
	// MarkSignedIn records that a browser was just handed a login.
	MarkSignedIn func()
	// NoBrowser: do not open anything; say where the login is instead.
	NoBrowser bool
	// Explicit is set when the user asked for a sign-in (--login): always
	// sign in, never reuse an earlier session.
	Explicit bool
}

// chooser is a Chooser on a text stream: a numbered menu and a y/N prompt.
type chooser struct {
	in  io.Reader
	out io.Writer
	// interactive is false when stdin is not a terminal. Kept as a field so
	// tests can exercise both paths without a pty.
	interactive bool
	// answered, when set, is told each time the user finished a line with
	// Enter (the console's timestamps need to know).
	answered func()
}

// NewTextChooser is a Chooser that reads answers from in and writes its menus
// and prompts to out. With interactive false it never asks: every question
// fails with its noTTYHint. answered, if not nil, is called after each line
// the user typed.
func NewTextChooser(in io.Reader, out io.Writer, interactive bool, answered func()) Chooser {
	return &chooser{in: in, out: out, interactive: interactive, answered: answered}
}

func (c *chooser) answeredPrompt() {
	if c.answered != nil {
		c.answered()
	}
}

// Choose presents a numbered menu and returns the selected index.
//
// noTTYHint is what to tell someone who cannot be asked — it must name the flag
// that decides this, because "run it interactively" is useless advice inside a
// script.
func (c *chooser) Choose(title string, labels []string, noTTYHint string) (int, error) {
	switch len(labels) {
	case 0:
		return -1, fmt.Errorf("nothing to choose from")
	case 1:
		return 0, nil
	}
	if !c.interactive {
		var b strings.Builder
		fmt.Fprintf(&b, "%s, and there is no terminal to ask:\n", title)
		for i, l := range labels {
			fmt.Fprintf(&b, "  %d. %s\n", i+1, l)
		}
		b.WriteString("(" + noTTYHint + ")")
		return -1, fmt.Errorf("%s", b.String())
	}

	fmt.Fprintf(c.out, "%s:\n", title)
	for i, l := range labels {
		fmt.Fprintf(c.out, "  %d. %s\n", i+1, l)
	}
	r := bufio.NewReader(c.in)
	// Three tries, then give up rather than looping forever against a stream
	// that keeps returning something unparseable.
	for attempt := 0; attempt < 3; attempt++ {
		fmt.Fprintf(c.out, "choose 1-%d: ", len(labels))
		line, err := r.ReadString('\n')
		c.answeredPrompt()
		if err != nil && strings.TrimSpace(line) == "" {
			return -1, fmt.Errorf("no choice made (%v)\n(%s)", err, noTTYHint)
		}
		n, convErr := strconv.Atoi(strings.TrimSpace(line))
		if convErr == nil && n >= 1 && n <= len(labels) {
			return n - 1, nil
		}
		fmt.Fprintf(c.out, "  not a choice between 1 and %d\n", len(labels))
	}
	return -1, fmt.Errorf("no valid choice after 3 attempts\n(%s)", noTTYHint)
}

// Confirm asks a yes/no question; anything but y/yes is no. With no terminal it
// cannot ask, so it answers no and returns noTTYHint as the error — which must
// say how to do it non-interactively.
func (c *chooser) Confirm(question, noTTYHint string) (bool, error) {
	if !c.interactive {
		return false, fmt.Errorf("%s", noTTYHint)
	}
	fmt.Fprintf(c.out, "%s [y/N] ", question)
	line, _ := bufio.NewReader(c.in).ReadString('\n')
	c.answeredPrompt()
	switch strings.ToLower(strings.TrimSpace(line)) {
	case "y", "yes":
		return true, nil
	}
	return false, nil
}
