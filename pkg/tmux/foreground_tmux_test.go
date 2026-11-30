package tmux

import (
	"fmt"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
)

type fakeArgvTmux struct {
	calls [][]string
	out   string
	err   error
	delay time.Duration
}

func (f *fakeArgvTmux) run(args ...string) (string, error) {
	f.calls = append(f.calls, args)
	time.Sleep(f.delay)
	return f.out, f.err
}

func TestTmuxSourceExactAndPS(t *testing.T) {
	f := &fakeArgvTmux{out: "P\nclaude\n--resume\nhello world\n"}
	ap := &AppProbe{probe: fgProbe{procRoot: t.TempDir(), tmux: f.run}}
	a, src := ap.Argv(Pane{PID: 42, Command: "node"})
	if src != "tmux" || len(a) != 3 || a[2] != "hello world" {
		t.Fatalf("exact: %q %s", a, src)
	}
	if len(f.calls) != 1 || f.calls[0][0] != "run-shell" || !strings.Contains(f.calls[0][1], "-p 42 ") {
		t.Fatalf("call: %q", f.calls)
	}
	f.out = "S\nvim a b\n"
	if a, src := ap.Argv(Pane{PID: 42, Command: "vim"}); src != "tmux" || strings.Join(a, "|") != "vim|a|b" {
		t.Errorf("ps flavour: %q %s", a, src)
	}
}

func TestTmuxSourceFallbacks(t *testing.T) {
	pane := Pane{PID: 42, Command: "less"}
	for name, f := range map[string]*fakeArgvTmux{
		"empty": {out: ""}, "kind only": {out: "P\n"}, "garbage": {out: "X\nfoo\n"},
		"error": {err: fmt.Errorf("boom")},
	} {
		ap := &AppProbe{probe: fgProbe{procRoot: t.TempDir(), tmux: f.run}}
		if a, src := ap.Argv(pane); src != "name" || a[0] != "less" {
			t.Errorf("%s: %q %s", name, a, src)
		}
	}
	// proc and ps win over tmux and keep tmux unasked.
	f := &fakeArgvTmux{out: "P\nx\n"}
	root := t.TempDir()
	writeProc(t, root, 100, 100, 300, "zsh", "-zsh")
	writeProc(t, root, 300, 300, 300, "vim", "vim", "a")
	ap := &AppProbe{probe: fgProbe{procRoot: root, tmux: f.run}}
	if _, src := ap.Argv(Pane{PID: 100, Command: "vim"}); src != "proc" || len(f.calls) != 0 {
		t.Errorf("proc: %s %d", src, len(f.calls))
	}
	ap = &AppProbe{probe: fgProbe{ps: func(string) (string, error) { return " 9 9 9 htop\n", nil }, tmux: f.run}}
	if _, src := ap.Argv(Pane{PID: 5, TTY: "/dev/pts/1", Command: "htop"}); src != "ps" || len(f.calls) != 0 {
		t.Errorf("ps: %s", src)
	}
	// no pid, no runner: never asked.
	ap = &AppProbe{probe: fgProbe{tmux: f.run}}
	if _, src := ap.Argv(Pane{Command: "less"}); src != "name" || len(f.calls) != 0 {
		t.Errorf("pid 0: %s", src)
	}
}

func TestTmuxSourceTimeout(t *testing.T) {
	f := &fakeArgvTmux{out: "P\nx\n", delay: tmuxArgvTimeout + 500*time.Millisecond}
	ap := &AppProbe{probe: fgProbe{tmux: f.run}}
	start := time.Now()
	if _, src := ap.Argv(Pane{PID: 7, Command: "less"}); src != "name" || time.Since(start) > tmuxArgvTimeout+400*time.Millisecond {
		t.Errorf("timeout: %s after %v", src, time.Since(start))
	}
}

// Recognise uses the tmux source for the matching key and caches it like the ps route.
func TestTmuxSourceRecogniseCached(t *testing.T) {
	f := &fakeArgvTmux{out: "P\nnode\n/usr/lib/claude/cli.js\n"}
	now := time.Unix(1000, 0)
	ap := &AppProbe{probe: fgProbe{procRoot: t.TempDir(), tmux: f.run}, now: func() time.Time { return now }, recheck: 5 * time.Second}
	rules := []Rule{{Key: "claude", Match: `claude/cli\.js`}}
	rules[0], _ = CompileDraft(rules[0])
	pane := Pane{ID: "%1", PID: 42, Command: "node"}
	if got := ap.Recognise(pane, rules, 1); got.Key != "claude" {
		t.Fatalf("key %q", got.Key)
	}
	ap.Recognise(pane, rules, 1)
	if len(f.calls) != 1 {
		t.Errorf("not cached: %d calls", len(f.calls))
	}
	now = now.Add(6 * time.Second)
	ap.Recognise(pane, rules, 1)
	if len(f.calls) != 2 {
		t.Errorf("recheck: %d calls", len(f.calls))
	}
}

func TestTmuxScriptInjection(t *testing.T) {
	for _, bad := range []string{"", "0", "012", "1; rm x", "$(id)", "1 2", "-1", "1\n2", "`id`", "1234567890", "٣"} {
		if s, ok := tmuxArgvScript(bad); ok || s != "" {
			t.Errorf("%q accepted", bad)
		}
	}
	f := &fakeArgvTmux{out: "P\nx\n"}
	p := fgProbe{tmux: f.run}
	if _, err := p.tmuxArgv(-5); err == nil || len(f.calls) != 0 {
		t.Error("negative pid reached the runner")
	}
	s, ok := tmuxArgvScript("4321")
	if !ok || !strings.Contains(s, "-p 4321 ") || strings.ContainsAny(s, "#%") || !strings.Contains(s, "head -c 4096") {
		t.Errorf("script: %q", s)
	}
}

// The script is valid sh and, run on a process with no foreground group, prints nothing odd.
func TestTmuxScriptRuns(t *testing.T) {
	s, _ := tmuxArgvScript(fmt.Sprint(os.Getpid()))
	out, err := exec.Command("sh", "-c", s).Output()
	if err != nil {
		t.Fatalf("sh: %v", err)
	}
	if o := string(out); o != "" && !strings.HasPrefix(o, "P\n") && !strings.HasPrefix(o, "S\n") {
		t.Errorf("output %q", o)
	}
	if got := parseTmuxArgv("P\n" + strings.Repeat("a", 5000)); len(got) != 1 {
		t.Errorf("parse long: %d", len(got))
	}
}

func TestControllerWiresTmuxRunner(t *testing.T) {
	var got []string
	c := newControllerWithRunner("s", false, "", func(args ...string) (string, error) { got = args; return "S\nhtop\n", nil })
	a, err := c.probeNow().probe.tmuxArgv(9)
	if err != nil || a[0] != "htop" || got[0] != "run-shell" {
		t.Errorf("%v %q", err, got)
	}
}
