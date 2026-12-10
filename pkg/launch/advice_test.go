package launch

// The advice that follows some messages is the front-end's (Deps.Advise):
// every place that gives it asks for its own Advice, the command line's
// wording is exactly what the launcher always printed, and a front-end that
// has no such options gets the facts without any of the command line's
// advice — no tmuxtogo-launch, no flag.

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"tmuxtogo/pkg/launchauth"
)

// adviceUI is a fakeUI that ends the run once a browser is signed in, and
// answers Confirm as told (by default: nobody to ask, the hint as the error).
type adviceUI struct {
	fakeUI
	cancel  context.CancelFunc
	confirm func(question, hint string) (bool, error)
}

func (u *adviceUI) SignIn(req SignInRequest) error {
	u.fakeUI.SignIn(req)
	u.cancel()
	return nil
}

func (u *adviceUI) Confirm(question, hint string) (bool, error) {
	if u.confirm != nil {
		return u.confirm(question, hint)
	}
	return false, errors.New(hint)
}

// runAdvised runs Run against f with adv until it returns (ui ends it at the
// sign-in) and returns everything it said, its error included.
func runAdvised(t *testing.T, f *fakeTarget, adv func(Advice, string) string, ui *adviceUI, env Env, args ...string) string {
	t.Helper()
	o, err := ParseArgs(append([]string{"--traffic-every", "0", "--no-update-check"}, append(args, "fakebox")...), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if ui == nil {
		ui = &adviceUI{}
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ui.cancel = cancel
	done := make(chan error, 1)
	go func() { done <- Run(ctx, o, Deps{Transport: f, UI: ui, Env: env, Advise: adv}) }()
	select {
	case err := <-done:
		if err != nil {
			return ui.out.String() + "error: " + err.Error()
		}
		return ui.out.String()
	case <-time.After(15 * time.Second):
		cancel()
		t.Fatalf("Run did not return:\n%s", ui.out.String())
		return ""
	}
}

func adviceEnv(t *testing.T) Env {
	dir := t.TempDir()
	return Env{ConfigDir: filepath.Join(dir, "config"), CacheDir: filepath.Join(dir, "cache")}
}

// recordChooser keeps the noTTYHint it was handed.
type recordChooser struct{ hint string }

func (c *recordChooser) Choose(title string, labels []string, hint string) (int, error) {
	c.hint = hint
	return 0, nil
}
func (c *recordChooser) Confirm(q, hint string) (bool, error) { c.hint = hint; return false, nil }

// adviceCase produces the text one Advice is given in. vars fills the
// placeholders ($DIR, $URL, …) of the wanted texts.
type adviceCase struct {
	advice Advice
	run    func(t *testing.T, adv func(Advice, string) string) (text string, vars map[string]string)
	// cli is the command line's text, byte for byte what the launcher
	// printed before Advice existed; none is the text with no advice.
	cli, none string
}

func adviceCases() []adviceCase {
	signInLine := fmt.Sprintf("sign-in: a one-time login (valid %v) opens with the browser; the session then lasts %d days.\n",
		launchauth.LoginTTL, int(launchauth.SessionTTL.Hours()/24))
	twoInstances := []instance{{PID: 1, Port: 8080}, {PID: 2, Port: 8090}}
	threeSessions := &probe{Sessions: []string{"a", "b", "c"}, SessionActivity: map[string]int64{"a": 3}}
	binaryDir := func(t *testing.T) string {
		dir := t.TempDir()
		os.WriteFile(filepath.Join(dir, "tmuxtogo-linux-amd64"), []byte("a tmuxtogo"), 0o755)
		return dir
	}
	release := func(t *testing.T, status int) string {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(status) }))
		t.Cleanup(srv.Close)
		return srv.URL
	}
	get := func(t *testing.T, adv func(Advice, string) string, base string) (string, map[string]string) {
		rs := &releaseSource{owner: "o", repo: "tmuxtogo", version: "v1", cacheDir: t.TempDir(), client: http.DefaultClient, urlBase: base, advise: adv}
		_, err := rs.get(context.Background(), "SHA256SUMS")
		if err == nil {
			t.Fatal("the fetch should fail")
		}
		return err.Error(), map[string]string{"$URL": rs.url("SHA256SUMS")}
	}
	// republished: the release cached sums for one binary, and serves another
	// now, with sums to match.
	republished := func(t *testing.T, adv func(Advice, string) string, ui *adviceUI) (string, map[string]string) {
		withGlobals(t, "v0.3.0", "v9.9.9", "")
		oldSum, newBin := sha256.Sum256([]byte("old")), []byte("new")
		newSum := sha256.Sum256(newBin)
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch {
			case strings.HasSuffix(r.URL.Path, "/SHA256SUMS"):
				fmt.Fprintf(w, "%s  tmuxtogo-linux-amd64\n", hex.EncodeToString(newSum[:]))
			case strings.HasSuffix(r.URL.Path, "/tmuxtogo-linux-amd64"):
				w.Write(newBin)
			default:
				http.NotFound(w, r)
			}
		}))
		t.Cleanup(srv.Close)
		env := adviceEnv(t)
		env.ReleaseURL = srv.URL
		dir := filepath.Join(env.CacheDir, "v9.9.9")
		os.MkdirAll(dir, 0o755)
		os.WriteFile(filepath.Join(dir, "SHA256SUMS"), []byte(hex.EncodeToString(oldSum[:])+"  tmuxtogo-linux-amd64\n"), 0o644)
		return runAdvised(t, newFakeTarget(t, probeNothingRunning), adv, ui, env), map[string]string{"$DIR": dir}
	}

	return []adviceCase{
		{
			advice: AdviceSignInAgain,
			run: func(t *testing.T, adv func(Advice, string) string) (string, map[string]string) {
				return runAdvised(t, newFakeTarget(t, probeNothingRunning), adv, nil, adviceEnv(t), "--tmuxtogo-source", binaryDir(t)), nil
			},
			cli:  signInLine + "         Another browser, or later: tmuxtogo-launch --login 'fakebox'\n",
			none: signInLine,
		},
		{
			advice: AdviceStartFirst,
			run: func(t *testing.T, adv func(Advice, string) string) (string, map[string]string) {
				env := adviceEnv(t)
				o, _ := ParseArgs([]string{"fakebox"}, io.Discard)
				err := Login(o, Deps{UI: &adviceUI{}, Env: env, ConfigKey: "fakebox", Advise: adv}, "fakebox")
				if err == nil {
					t.Fatal("Login with no saved key should fail")
				}
				return err.Error(), map[string]string{"$CFG": configPath(env.ConfigDir, "fakebox")}
			},
			cli:  "no saved sign-in key for fakebox in $CFG — start it with tmuxtogo-launch first",
			none: "no saved sign-in key for fakebox in $CFG",
		},
		{
			advice: AdviceOtherSession,
			run: func(t *testing.T, adv func(Advice, string) string) (string, map[string]string) {
				_, _, why := pickSession("", threeSessions, adv)
				return why, nil
			},
			cli:  "the most recently used of 3 sessions, as `tmux attach` would pick; --session <name> for another",
			none: "the most recently used of 3 sessions, as `tmux attach` would pick",
		},
		{
			advice: AdviceChooseInstance,
			run: func(t *testing.T, adv func(Advice, string) string) (string, map[string]string) {
				c := &recordChooser{}
				if _, err := pickInstance(twoInstances, 0, c, adv); err != nil {
					t.Fatal(err)
				}
				return c.hint, nil
			},
			cli:  "pick one non-interactively with --remote-port <port>, or --fresh to start another",
			none: "",
		},
		{
			advice: AdviceUnreadablePort,
			run: func(t *testing.T, adv func(Advice, string) string) (string, map[string]string) {
				noPort := probeNothingRunning + "TTGL_PID=4242\nTTGL_CMDLINE=4242 /usr/local/bin/tmuxtogo -w --no-auth tmux\n"
				return runAdvised(t, newFakeTarget(t, noPort), adv, nil, adviceEnv(t)), nil
			},
			cli:  "error: could not read the running tmuxtogo's port from /proc/4242/cmdline\n(use --fresh to start our own)",
			none: "error: could not read the running tmuxtogo's port from /proc/4242/cmdline",
		},
		{
			advice: AdviceUnreadablePassword,
			run: func(t *testing.T, adv func(Advice, string) string) (string, map[string]string) {
				i := &instance{PID: 4242, Port: 8099, Address: "127.0.0.1"}
				return strings.Join(i.report(false, adv), "\n") + "\n", nil
			},
			cli:  "         it was printed by the terminal that started that tmuxtogo (or use --fresh)\n",
			none: "         it was printed by the terminal that started that tmuxtogo\n",
		},
		{
			advice: AdviceOtherBuildRunning,
			run: func(t *testing.T, adv func(Advice, string) string) (string, map[string]string) {
				return strings.Join(versionMismatchNote("tmuxtogo v0.3.0", "v0.2.0", &instance{}, "box", adv), "\n") + "\n", nil
			},
			cli:  "note: this launcher wanted tmuxtogo v0.3.0, but v0.2.0 is running on box\n      connecting to it as is\n      (--fresh starts the launcher's own build alongside it instead)\n",
			none: "note: this launcher wanted tmuxtogo v0.3.0, but v0.2.0 is running on box\n      connecting to it as is\n",
		},
		{
			advice: AdviceNoTmux,
			run: func(t *testing.T, adv func(Advice, string) string) (string, map[string]string) {
				noTmux := strings.Replace(strings.Replace(probeNothingRunning, "TTGL_TMUX=/usr/bin/tmux\n", "", 1), "TTGL_TMUXVER=tmux 3.4\n", "", 1)
				return runAdvised(t, newFakeTarget(t, noTmux), adv, nil, adviceEnv(t)), nil
			},
			cli: "error: no tmux found on the target\n(searched $PATH for a non-interactive shell, the usual prefixes, and a login shell)\n" +
				"if it is installed somewhere unusual: --tmux-path /path/to/tmux\nif it really is missing: sudo apt install tmux",
			none: "error: no tmux found on the target\n(searched $PATH for a non-interactive shell, the usual prefixes, and a login shell)\n" +
				"if it really is missing: sudo apt install tmux",
		},
		{
			advice: AdviceNoSuchRelease,
			run: func(t *testing.T, adv func(Advice, string) string) (string, map[string]string) {
				return get(t, adv, release(t, http.StatusNotFound))
			},
			cli:  "404 at $URL\n(no such release asset — check --tmuxtogo-version)",
			none: "404 at $URL\n(no such release asset)",
		},
		{
			advice: AdviceOffline,
			run: func(t *testing.T, adv func(Advice, string) string) (string, map[string]string) {
				srv := httptest.NewServer(http.NotFoundHandler())
				srv.Close() // nothing listens there now
				text, vars := get(t, adv, srv.URL)
				// The cause is the dialer's; keep the wording around it.
				if i := strings.Index(text, ": "); i > 0 {
					if j := strings.LastIndex(text, "\n"); j > i {
						text = text[:i] + ": <cause>" + text[j:]
					} else {
						text = text[:i] + ": <cause>"
					}
				}
				return text, vars
			},
			cli:  "cannot reach $URL: <cause>\n(no network? a warm ~/.cache/tmuxtogo-launch works offline)",
			none: "cannot reach $URL: <cause>",
		},
		{
			advice: AdviceOldTmuxToGo,
			run: func(t *testing.T, adv func(Advice, string) string) (string, map[string]string) {
				f := newFakeTarget(t, probeNothingRunning)
				f.onStart = func(n int, spec AttemptSpec, a *fakeAttempt) {
					fmt.Fprintln(spec.Stderr, "flag provided but not defined: -launcher-auth")
					a.end(errors.New("exit status 2"))
				}
				return runAdvised(t, f, adv, nil, adviceEnv(t), "--tmuxtogo-source", binaryDir(t)), nil
			},
			cli: "error: the tmuxtogo on the target predates launcher sign-in (it has no --launcher-auth);\n" +
				"this launcher needs a tmuxtogo from its own release — use --tmuxtogo-version, --tmuxtogo-source or --force-copy",
			none: "error: the tmuxtogo on the target predates launcher sign-in (it has no --launcher-auth);\n" +
				"this launcher needs a tmuxtogo from its own release",
		},
		{
			advice: AdviceRepublishedNoTerminal,
			run: func(t *testing.T, adv func(Advice, string) string) (string, map[string]string) {
				return republished(t, adv, &adviceUI{})
			},
			cli:  "error: not trusted (no terminal to ask). To accept the release as it is now:\n  rm -rf $DIR\nand re-run.",
			none: "error: not trusted (no terminal to ask).",
		},
		{
			advice: AdviceRepublishedRefused,
			run: func(t *testing.T, adv func(Advice, string) string) (string, map[string]string) {
				return republished(t, adv, &adviceUI{confirm: func(string, string) (bool, error) { return false, nil }})
			},
			cli:  "error: not trusted; nothing was installed. To accept it later: rm -rf $DIR and re-run",
			none: "error: not trusted; nothing was installed.",
		},
	}
}

func fill(s string, vars map[string]string) string {
	for k, v := range vars {
		s = strings.ReplaceAll(s, k, v)
	}
	return s
}

// launcherFlags matches any of ParseArgs's flags written as --flag.
func launcherFlags(t *testing.T) *regexp.Regexp {
	t.Helper()
	var usage bytes.Buffer
	ParseArgs([]string{"-h"}, &usage)
	var names []string
	for _, m := range regexp.MustCompile(`(?m)^  -([a-z][a-z-]*)`).FindAllStringSubmatch(usage.String(), -1) {
		names = append(names, regexp.QuoteMeta(m[1]))
	}
	if len(names) < 15 {
		t.Fatalf("found only %d flags in the usage:\n%s", len(names), usage.String())
	}
	return regexp.MustCompile(`(^|[^a-z-])--(` + strings.Join(names, "|") + `)([^a-z-]|$)`)
}

// Every Advice has a case, and the command line's is exactly the old text.
func TestCommandLineAdviceIsTheOldText(t *testing.T) {
	cases := adviceCases()
	if len(cases) != len(allAdvice) {
		t.Fatalf("%d cases for %d kinds of advice", len(cases), len(allAdvice))
	}
	for _, c := range cases {
		t.Run(string(c.advice), func(t *testing.T) {
			for name, adv := range map[string]func(Advice, string) string{"nil": nil, "CommandLineAdvice": CommandLineAdvice} {
				text, vars := c.run(t, adv)
				if want := fill(c.cli, vars); !strings.Contains(text, want) {
					t.Errorf("with %s Advise, want\n%q\nin\n%q", name, want, text)
				}
			}
		})
	}
}

// Each place asks for its own Advice, with its arg.
func TestEachPlaceAsksForItsAdvice(t *testing.T) {
	for _, c := range adviceCases() {
		t.Run(string(c.advice), func(t *testing.T) {
			var asked []Advice
			text, _ := c.run(t, func(a Advice, arg string) string {
				asked = append(asked, a)
				return "«" + string(a) + "»"
			})
			if !strings.Contains(text, "«"+string(c.advice)+"»") {
				t.Errorf("the advice is not the front-end's: %q (asked %v)", text, asked)
			}
			if strings.Contains(text, "tmuxtogo-launch") {
				t.Errorf("names tmuxtogo-launch: %q", text)
			}
		})
	}
}

// A front-end with none of the command line's options (an app): the facts
// stay, the advice goes, and nothing names tmuxtogo-launch or a flag.
func TestAFrontEndWithoutFlagsGetsNoCommandLineAdvice(t *testing.T) {
	flags := launcherFlags(t)
	for _, c := range adviceCases() {
		t.Run(string(c.advice), func(t *testing.T) {
			text, vars := c.run(t, func(Advice, string) string { return "" })
			if strings.Contains(text, "tmuxtogo-launch") {
				t.Errorf("names tmuxtogo-launch:\n%s", text)
			}
			if m := flags.FindString(text); m != "" {
				t.Errorf("names the flag %q:\n%s", strings.TrimSpace(m), text)
			}
			if want := fill(c.none, vars); !strings.Contains(text, want) || (c.none == "" && text != "") {
				t.Errorf("want\n%q\nin\n%q", want, text)
			}
			if c.cli != "" && strings.Contains(text, fill(c.cli, vars)) {
				t.Errorf("the command line's advice is still there:\n%s", text)
			}
		})
	}
}

// allAdvice is every Advice constant, to keep the cases complete.
var allAdvice = []Advice{
	AdviceSignInAgain, AdviceStartFirst, AdviceOtherSession, AdviceChooseInstance,
	AdviceUnreadablePort, AdviceUnreadablePassword, AdviceOtherBuildRunning, AdviceNoTmux,
	AdviceNoSuchRelease, AdviceOldTmuxToGo, AdviceOffline, AdviceRepublishedNoTerminal,
	AdviceRepublishedRefused,
}

// Every Advice has command-line wording.
func TestCommandLineAdviceCoversEveryAdvice(t *testing.T) {
	for _, a := range allAdvice {
		if CommandLineAdvice(a, "x") == "" {
			t.Errorf("no command-line wording for %s", a)
		}
	}
}
