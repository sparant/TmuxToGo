package tmux

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// tmux 3.4 prints a '\' before '$name' in everything it prints (item 313): window
// names, pane titles, paths, start commands, hook commands, session names. Every
// field the server reads must come back as it was stored, on the tmux that is
// installed (3.2a, 3.4 and 3.5a are tried by hand; see the item).

const dollarText = `$HOME ${X} $_y $1 $ "x" %s é`

func TestLivePrintedDollarsReadBackAsStored(t *testing.T) {
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("tmux not installed")
	}
	socket := filepath.Join(t.TempDir(), "dollar.sock")
	run := func(args ...string) string {
		t.Helper()
		out, err := runTmuxOn(socket, args...)
		if err != nil {
			t.Fatalf("%v: %v", args, err)
		}
		return strings.TrimSuffix(out, "\n")
	}
	dir := filepath.Join(t.TempDir(), "d$HOME ${X}")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	run("new-session", "-d", "-s", "dl", "-n", dollarText, "-c", dir, "sleep 300")
	t.Cleanup(func() { runTmuxOn(socket, "kill-server") })
	win := run("display-message", "-p", "#{window_id}")
	// (Named at creation: tmux 3.4 itself stores rename-window / new-session -s names
	// with a backslash added before $name, which is not a printing matter.)
	run("select-pane", "-t", win, "-T", dollarText)
	// A hook command with '$' in it, kept single-quoted so tmux does not expand it.
	// tmux prints a hook command double-quoted, with its own \$ (every version).
	run("set-hook", "-g", "after-rename-window", "run-shell 'echo $HOME ${X} $_y'")

	c, err := NewController("dl", socket, false, "")
	if err != nil {
		t.Fatal(err)
	}
	if err := c.RefreshLayout(); err != nil {
		t.Fatal(err)
	}
	l := c.GetLayout()
	if len(l.Windows) != 1 {
		t.Fatalf("windows: %+v", l.Windows)
	}
	if got := l.Windows[0].Name; got != dollarText {
		t.Errorf("window name %q, want %q", got, dollarText)
	}
	if got := l.Windows[0].Panes[0].Title; got != dollarText {
		t.Errorf("pane title %q, want %q", got, dollarText)
	}
	if got := run("display-message", "-p", "-t", win, "#{pane_current_path}"); got != dir {
		t.Errorf("pane path %q, want %q", got, dir)
	}
	if got := run("display-message", "-p", "-t", win, "#{pane_start_command}"); got != `"sleep 300"` { // tmux quotes it
		t.Errorf("start command %q", got)
	}
	cmds, err := readRenameHook(func(a ...string) (string, error) { return runTmuxOn(socket, a...) })
	if err != nil || len(cmds) != 1 || cmds[0] != `run-shell "echo \$HOME \${X} \$_y"` {
		t.Errorf("hook commands %q (%v)", cmds, err)
	}
	// A session whose name has '$name': it must read back as the name tmux holds, and
	// that name must work as a target again.
	run("new-session", "-d", "-s", "s$HOME", "sleep 300")
	var name string
	for _, n := range strings.Split(run("list-sessions", "-F", "#{session_name}"), "\n") {
		if strings.HasPrefix(n, "s") && n != "dl" {
			name = n
		}
	}
	if strings.Contains(name, `\\`) {
		t.Errorf("session name %q has a doubled backslash", name)
	}
	if got := run("display-message", "-p", "-t", exactPaneOf(name), "#{session_name}"); got != name {
		t.Errorf("session name does not round trip: %q vs %q", got, name)
	}
}

// The probe's answer decides; a server that prints as stored is left alone.
func TestEscapedDollarProbeIsPerSocketAndCachedOnlyOnAnAnswer(t *testing.T) {
	n := 0
	ans := ""
	var perr error
	probe := func() (string, error) { n++; return ans, perr }
	if printsEscapedDollar("k1", probe) || n != 1 {
		t.Fatal("no answer must read as no")
	}
	ans = "\\$a\n"
	if !printsEscapedDollar("k1", probe) || n != 2 {
		t.Fatal("answer not used after an empty one")
	}
	ans = "$a\n"
	if !printsEscapedDollar("k1", probe) || n != 2 {
		t.Fatal("answer not cached")
	}
	if printsEscapedDollar("k2", probe) {
		t.Fatal("another socket must ask again")
	}
}
