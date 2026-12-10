package tmux

import (
	"bytes"
	"encoding/json"
	"log"
	"os"
	"strings"
	"testing"
	"time"
)

// Item 279: recognition when the process table cannot see the pane (tmuxtogo in a
// container, programs in other containers).

// noTable is a probe with no /proc and no ps: what tmuxtogo has in its container.
func noTable() *AppProbe {
	return &AppProbe{probe: fgProbe{procRoot: ""}, now: time.Now, recheck: time.Hour}
}

func TestGlobMatch(t *testing.T) {
	for _, c := range []struct {
		glob, s string
		want    bool
	}{
		{"✳ *", "✳ Claude Code", true},
		{"✳ *", "✳ Fix the /proc probe", true},
		{"✳ *", "x✳ Claude Code", false},
		{"✳ *", "✳", false},
		{"*Claude Code*", "Claude Code", true},
		{"*Claude Code*", "> Claude Code", true},
		{"* - VIM", "x.go (~/src) - VIM", true},
		{"* - VIM", "x.go (~/src) - VIM - more", false},
		{"VIM", "VIM", true},
		{"VIM", "VIM2", false},
		{"a*b*c", "a-b-b-c", true},
		{"a*b*c", "a-c-b", false},
	} {
		if got := globMatch(c.glob, c.s); got != c.want {
			t.Errorf("globMatch(%q, %q) = %v, want %v", c.glob, c.s, got, c.want)
		}
	}
}

func TestTitleKey(t *testing.T) {
	for _, c := range []struct{ title, key string }{
		{"✳ Claude Code", "claude"},
		{"✳ Fix app detection in containers", "claude"}, // Claude's topic title
		{"◐ Fix app detection", "claude"},               // busy, outside tmux
		{"◑ Fix app detection", "claude"},
		{"⠐ Claude Code", "claude"}, // older versions' spinner
		{"> Claude Code", "claude"}, // ASCII marks: only with the name
		{"main.go (~/src/x) - VIM", "vim"},
		{"main.go (~/src/x) - VIM1", "vim"},
		{"main.go (~/src/x) - Nvim", "nvim"},
		{"main.go (~/src/x) - NVIM", "nvim"},
		{"Gemini - tmuxtogo", "gemini"},
		{"host.local", ""},      // tmux's default title: the host name
		{"user@box: ~/src", ""}, // a shell prompt's title
		{"> do something", ""},  // an ASCII mark alone says nothing
		{"* starred", ""},       // likewise
		{"", ""},
	} {
		if got := titleKey(c.title); got != c.key {
			t.Errorf("titleKey(%q) = %q, want %q", c.title, got, c.key)
		}
	}
}

// Each glob goes into a tmux format inside a single-quoted subscription; tmux's
// fnmatch and globMatch must agree, so only literal text and '*'.
func TestTitleRulesFitTmuxFormats(t *testing.T) {
	for _, r := range titleRules {
		if strings.ContainsAny(r.Glob, ",}#'?[]\\{") {
			t.Errorf("title glob %q holds a character tmux formats or fnmatch treat specially", r.Glob)
		}
		if !keyRE.MatchString(r.Key) {
			t.Errorf("title key %q is not a key", r.Key)
		}
	}
	f := titleKeyFormat()
	if strings.Count(f, "#{") != strings.Count(f, "}") {
		t.Errorf("unbalanced format: %s", f)
	}
	if !strings.HasPrefix(f, "#{?#{m:"+titleRules[0].Glob+",#{pane_title}},"+titleRules[0].Key+",") {
		t.Errorf("format does not start with the first rule: %s", f)
	}
	subs := strings.Join(newControllerWithRunner("services", false, "", oneSessionServer().run).subscriptions(), "\n")
	if !strings.Contains(subs, f) {
		t.Errorf("the ttg-panes subscription does not carry the title key format:\n%s", subs)
	}
}

func TestIsWrapperName(t *testing.T) {
	for _, c := range []string{"docker", "ssh", "sudo", "node", "python3.12", "npx", "podman", "kubectl"} {
		if !isWrapperName(c) {
			t.Errorf("%s is a wrapper", c)
		}
	}
	for _, c := range []string{"vim", "htop", "claude", "bash", "zsh", "less", "2.1.3"} {
		if isWrapperName(c) {
			t.Errorf("%s is not a wrapper", c)
		}
	}
}

func TestArgvIsPanes(t *testing.T) {
	for _, c := range []struct {
		argv    []string
		command string
		want    bool
	}{
		{[]string{"vim", "x"}, "vim", true},
		{[]string{"/usr/bin/docker", "exec", "-it", "c", "claude"}, "docker", true},
		{[]string{"-zsh"}, "zsh", true},
		{[]string{"claude daemon"}, "claude", true},                         // a title with a space: tmux cuts at it
		{[]string{"tmux", "-u", "attach"}, "docker", false},                 // the container's own pts/N
		{[]string{"tmuxtogo"}, "vim", false},                                 // a pid that is another process here
		{[]string{"averyveryverylongprogramname"}, "averyveryverylo", true}, // comm cut at 15
		{[]string{"x"}, "", true},                                           // tmux gave no name: nothing to check
		{nil, "vim", false},
	} {
		if got := argvIsPanes(c.argv, c.command); got != c.want {
			t.Errorf("argvIsPanes(%q, %q) = %v, want %v", c.argv, c.command, got, c.want)
		}
	}
}

// The user's setup: no /proc of the host, the pane runs `docker exec -it … claude`,
// tmux names the command docker and Claude's title crosses the container.
func TestRecogniseNoProcDockerClaudeByTitle(t *testing.T) {
	ap := noTable()
	pane := Pane{ID: "%1", PID: 4321, TTY: "/dev/pts/3", Command: "docker", Title: "✳ Claude Code"}
	got := ap.Recognise(pane, nil, 1)
	if got.Key != "claude" || got.Label != "claude" || got.Source != "pane_title" {
		t.Fatalf("docker + Claude title: %+v", got)
	}
	g1 := got.Gen
	// The topic replaces "Claude Code" and the mark turns: still claude, same gen.
	pane.Title = "◐ Fix app detection"
	if got := ap.Recognise(pane, nil, 1); got.Key != "claude" || got.Gen != g1 {
		t.Errorf("busy title: %+v (gen was %d)", got, g1)
	}
	// Claude exits inside the container's shell: the title is reset; docker is left.
	pane.Title = "root@c0ffee: /work"
	got = ap.Recognise(pane, nil, 1)
	if got.Key != "docker" || got.Source != "name" || got.Gen == g1 {
		t.Errorf("after Claude: %+v", got)
	}
}

func TestRecogniseNoProcByCommandName(t *testing.T) {
	ap := noTable()
	for _, c := range []struct{ cmd, title, key, source string }{
		{"vim", "", "vim", "name"},
		{"htop", "host.local", "htop", "name"},
		{"claude", "✳ Claude Code", "claude", "name"}, // native Claude on the host
		{"2.1.3", "", "claude", "name"},               // Claude's versioned binary
		// A stale Claude title in a shell: the command name wins (not a wrapper).
		{"bash", "✳ Claude Code", "shell", "name"},
		// A wrapper with no known title stays what it is.
		{"docker", "host.local", "docker", "name"},
		{"ssh", "", "ssh", "name"},
		{"node", "✳ Claude Code", "claude", "pane_title"}, // an interpreter is a wrapper
		{"sudo", "file.txt (/etc) - VIM", "vim", "pane_title"},
		{"ssh", "main.go (~/x) - Nvim", "nvim", "pane_title"},
		// Nothing at all.
		{"", "✳ Claude Code", "shell", "name"},
	} {
		got := ap.Recognise(Pane{ID: "%1", PID: 7, Command: c.cmd, Title: c.title}, nil, 1)
		if got.Key != c.key || got.Source != c.source {
			t.Errorf("command %q title %q: got %+v, want %s via %s", c.cmd, c.title, got, c.key, c.source)
		}
	}
}

// A person's rule on the command name is still theirs; the title only fills in when no
// rule names the wrapper.
func TestRecogniseNoProcRuleOnNameWins(t *testing.T) {
	rules, err := CompileRules([]Rule{{Match: "^docker$", Key: "box", Label: "Box"}})
	if err != nil {
		t.Fatal(err)
	}
	got := noTable().Recognise(Pane{ID: "%1", Command: "docker", Title: "✳ Claude Code"}, rules, 1)
	if got.Key != "box" || got.Source != "name" {
		t.Errorf("rule on the name: %+v", got)
	}
}

// /proc that is not the host's (tmuxtogo in a container): the pane pid is some other
// process there. Its argv is refused because tmux names another program.
func TestRecogniseProcOfAnotherNamespaceRefused(t *testing.T) {
	root := t.TempDir()
	writeProc(t, root, 100, 100, 100, "tmuxtogo", "/usr/local/bin/tmuxtogo", "-w", "--token", secretMarker)
	ap := &AppProbe{probe: fgProbe{procRoot: root}, now: time.Now, recheck: time.Hour}
	pane := Pane{ID: "%1", PID: 100, TTY: "/dev/pts/3", Command: "docker", Title: "✳ Claude Code"}
	got := ap.Recognise(pane, nil, 1)
	if got.Key != "claude" || got.Source != "pane_title" {
		t.Errorf("foreign /proc: %+v", got)
	}
	if a, src := ap.Argv(pane); src != "name" || strings.Join(a, " ") != "docker" {
		t.Errorf("Argv read a foreign process: %q %s", a, src)
	}
	// ps on the container's pts/3: a tmux client, not the pane's program.
	ps := &AppProbe{probe: fgProbe{ps: func(string) (string, error) { return " 9 9 9 tmux -u -S /host-tmux/default attach\n", nil }},
		now: time.Now, recheck: time.Hour}
	if got := ps.Recognise(pane, nil, 1); got.Key != "claude" || got.Source != "pane_title" {
		t.Errorf("foreign ps: %+v", got)
	}
	// Where /proc is the host's, nothing changes: the argv names the program.
	root2 := t.TempDir()
	writeProc(t, root2, 100, 100, 300, "zsh", "-zsh")
	writeProc(t, root2, 300, 300, 300, "docker", "docker", "exec", "-it", "box", "claude", "--resume")
	host := &AppProbe{probe: fgProbe{procRoot: root2}, now: time.Now, recheck: time.Hour}
	if got := host.Recognise(Pane{ID: "%1", PID: 100, Command: "docker", Title: "host"}, nil, 1); got.Key != "claude" || got.Source != "proc" {
		t.Errorf("host /proc: %+v", got)
	}
}

// The layout carries the key, label and source, never the title or the argv; the
// controller re-recognises when the title's key changes (not on every title change).
func TestLayoutAppFromTitle(t *testing.T) {
	f := oneSessionServer()
	f.panes[0]["pane_pid"] = "100"
	f.panes[0]["pane_tty"] = "/dev/pts/3"
	f.panes[0]["pane_current_command"] = "docker"
	f.panes[0]["pane_title"] = "✳ " + secretMarker
	c := newControllerWithRunner("services", false, "", f.run)
	c.appProbe = noTable()
	var logs bytes.Buffer
	log.SetOutput(&logs)
	defer log.SetOutput(os.Stderr)
	if err := c.RefreshLayout(); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(logs.String(), "app: claude via pane_title (pane %0)") || strings.Contains(logs.String(), secretMarker) {
		t.Errorf("diagnostic log: %q", logs.String())
	}
	l := c.GetLayout()
	if l.ActivePaneApp == nil || l.ActivePaneApp.Key != "claude" || l.ActivePaneApp.Source != "pane_title" {
		t.Fatalf("app: %+v", l.ActivePaneApp)
	}
	blob, _ := json.Marshal(l)
	if strings.Contains(string(blob), secretMarker) {
		t.Errorf("layout JSON holds the title: %s", blob)
	}
	if !strings.Contains(string(blob), `"activePaneApp":{"key":"claude","label":"claude","gen":1,"source":"pane_title"}`) {
		t.Errorf("activePaneApp in %s", blob)
	}
	n := c.recognised.Load()
	f.panes[0]["pane_title"] = "◑ " + secretMarker // a spinner frame: same key
	_ = c.RefreshLayout()
	if c.recognised.Load() != n {
		t.Errorf("a title change with the same key re-recognised")
	}
	f.panes[0]["pane_title"] = "host.local" // Claude gone, docker left
	_ = c.RefreshLayout()
	if a := c.GetLayout().ActivePaneApp; a == nil || a.Key != "docker" || a.Source != "name" {
		t.Errorf("after the title went: %+v", a)
	}
}

// The trace agrees with recognition and says where the answer came from.
func TestTraceSourceFromTitle(t *testing.T) {
	p := Pane{ID: "%1", Command: "docker", Title: "✳ Claude Code"}
	tr := detectApp(nil, "", p, nil)
	if tr.Source != "pane_title" || tr.Result.Key != "claude" || tr.Result.Via != "title" {
		t.Errorf("trace: %+v", tr)
	}
	if len(tr.Levels) != 1 || tr.Levels[0].Line != "docker" {
		t.Errorf("levels: %+v", tr.Levels)
	}
	if b, _ := json.Marshal(tr); strings.Contains(string(b), "Claude Code") {
		t.Errorf("the trace carries the title: %s", b)
	}
	if info := noTable().Recognise(p, nil, 1); info.Key != tr.Result.Key || info.Source != tr.Source {
		t.Errorf("recognition %+v differs from the trace %+v", info, tr.Result)
	}
}
