package tmux

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// appKeyBefore is AppKey as it was before the trace (item 195), kept here so the rewrite
// is checked against the code it replaced, not against itself.
func appKeyBefore(argv []string, rules []Rule) AppInfo {
	cur := stripEnv(argv)
	for depth := 0; ; depth++ {
		if len(cur) == 0 {
			return AppInfo{Key: "shell", Label: "shell"}
		}
		joined := strings.Join(cur, " ")
		for _, r := range rules {
			if r.re != nil && r.re.MatchString(joined) {
				label := r.Label
				if label == "" {
					label = r.Key
				}
				return AppInfo{Key: r.Key, Label: label}
			}
		}
		if depth >= maxUnwrap {
			return plainApp(progName(cur[0]))
		}
		res, next := unwrapStep(cur)
		if res != nil {
			return *res
		}
		if len(stripEnv(next)) == 0 {
			return plainApp(progName(cur[0])) // a wrapper with nothing wrapped
		}
		cur = stripEnv(next)
	}
}

// AppKey equals the trace's result over the whole table, with and without rules, and
// both equal what recognition gave before the trace.
func TestAppKeyIsTraceResult(t *testing.T) {
	rules, err := CompileRules([]Rule{
		{Match: `^ssh .*prod`, Key: "ssh-prod", Label: "PROD"},
		{Match: `^vim\b`, Key: "editor"},
		{Match: `server\.js`, Key: "srv"},
	})
	if err != nil {
		t.Fatal(err)
	}
	extra := []string{"", "nohup nice env time exec vim", "nohup nice env vim", "ssh -p 22 me@prod.example",
		"docker run img vim x", "env", "nice", "sudo", "A=1", "nice -n 5 sleep 600"}
	for _, rs := range [][]Rule{nil, rules} {
		cmds := extra
		for _, c := range appKeyCases {
			cmds = append(cmds, c.cmd)
		}
		for _, cmd := range cmds {
			a := argv(cmd)
			got, tr, before := AppKey(a, rs), Trace(a, rs).Result.Info(), appKeyBefore(a, rs)
			if got != tr || got != before {
				t.Errorf("%q (rules %d): AppKey %+v, trace %+v, before %+v", cmd, len(rs), got, tr, before)
			}
		}
	}
}

func ref(layer, key string, i int) *RuleRef { return &RuleRef{Layer: layer, Key: key, Index: i} }

func TestTraceLevelsAndSpans(t *testing.T) {
	tr := Trace(argv("nice -n 5 sleep 600"), nil)
	if len(tr.Levels) != 2 || tr.Levels[0].Line != "nice -n 5 sleep 600" || tr.Levels[1].Line != "sleep 600" ||
		tr.Levels[1].Peeled != "nice" || tr.Levels[0].Peeled != "" {
		t.Fatalf("levels: %+v", tr.Levels)
	}
	if tr.Result.Key != "sleep" || tr.Result.Via != "default" || tr.Result.Level != 1 || tr.Result.Ref != nil {
		t.Errorf("result: %+v", tr.Result)
	}
	// A draft that matches at level 1, with its span in runes.
	tr = Trace(argv("nice -n 5 sleep 600"), []Rule{{Match: "^sleep 6", Key: "sleepy", Label: "Sleepy", Draft: true, Ref: ref("mine", "sleepy", 0)}})
	if tr.Result.Key != "sleepy" || tr.Result.Label != "Sleepy" || tr.Result.Via != "rule" || tr.Result.Level != 1 ||
		tr.Result.Ref == nil || *tr.Result.Ref != *ref("mine", "sleepy", 0) {
		t.Fatalf("draft result: %+v", tr.Result)
	}
	if l0 := tr.Levels[0].Tried; len(l0) != 1 || l0[0].Span != nil || l0[0].Wins || !l0[0].Draft {
		t.Errorf("level 0 tried: %+v", l0)
	}
	if l1 := tr.Levels[1].Tried; len(l1) != 1 || !l1[0].Wins || len(l1[0].Span) != 2 || l1[0].Span[0] != 0 || l1[0].Span[1] != 7 {
		t.Errorf("level 1 tried: %+v", l1)
	}
	// Spans count runes, not bytes.
	tr = Trace([]string{"vim", "héllo"}, []Rule{{Match: "llo", Key: "x", Draft: true}})
	if s := tr.Levels[0].Tried[0].Span; s[0] != 6 || s[1] != 9 {
		t.Errorf("rune span: %v", s)
	}
	// A saved rule wins first; the draft's own match is still shown, not winning.
	saved, _ := CompileRules([]Rule{{Match: `^vim`, Key: "editor"}})
	saved[0].Ref = ref("server", "editor", 0)
	tr = Trace(argv("vim notes"), append(saved, Rule{Match: "notes", Key: "notes", Draft: true, Ref: ref("mine", "notes", 0)}))
	l := tr.Levels[0].Tried
	if tr.Result.Key != "editor" || len(l) != 2 || !l[0].Wins || l[0].App != "editor" || l[1].Wins || l[1].Span == nil {
		t.Errorf("saved wins first: %+v %+v", tr.Result, l)
	}
	// Peeled wrappers name each step; sudo then a shell's -c.
	tr = Trace(argv("sudo -u x sh -c 'cd /a && vim b'"), nil)
	if len(tr.Levels) != 3 || tr.Levels[1].Peeled != "sudo" || tr.Levels[2].Peeled != "sh" || tr.Levels[2].Line != "vim b" {
		t.Errorf("peeled: %+v", tr.Levels)
	}
	// Built-in recognition is "builtin"; an empty argv is the shell with no level.
	if tr := Trace(argv("ssh host"), nil); tr.Result.Via != "builtin" || tr.Result.Label != "ssh host" {
		t.Errorf("builtin: %+v", tr.Result)
	}
	if tr := Trace(nil, nil); tr.Result.Key != "shell" || len(tr.Levels) != 0 {
		t.Errorf("empty: %+v", tr)
	}
}

// A bad draft is an error in place; the result is what the saved rules give.
func TestTraceDraftErrorsInPlace(t *testing.T) {
	saved, _ := CompileRules([]Rule{{Match: `^sleep`, Key: "nap"}})
	r := ref("mine", "x", 2)
	tr := Trace(argv("nice -n 5 sleep 600"), append(saved, Rule{Match: "(", Key: "x", Draft: true, Ref: r},
		Rule{Match: "", Key: "y", Draft: true}, Rule{Match: "a", Key: "bad key", Draft: true}))
	if tr.Result.Key != "nap" || len(tr.Errors) != 3 || tr.Errors[0].Ref != r ||
		!strings.Contains(tr.Errors[0].Message, "missing closing )") {
		t.Errorf("errors: %+v %+v", tr.Result, tr.Errors)
	}
	if saved[0].Draft || saved[0].re == nil {
		t.Error("saved rules touched")
	}
}

// Each level's line is cut to 4 KB at a rune boundary, and spans stay inside it.
func TestTraceCutsLongLines(t *testing.T) {
	long := strings.Repeat("é", 3000) // 6000 bytes
	tr := Trace([]string{"vim", long}, []Rule{{Match: "é+$", Key: "x", Draft: true}})
	l := tr.Levels[0]
	if !tr.Truncated || len(l.Line) > maxTraceLine || !strings.HasPrefix(l.Line, "vim é") || !json.Valid([]byte(`"`+l.Line+`"`)) {
		t.Fatalf("cut: truncated=%v len=%d", tr.Truncated, len(l.Line))
	}
	n := len([]rune(l.Line))
	if s := l.Tried[0].Span; s[0] != 4 || s[1] != n {
		t.Errorf("span %v, cut line runes %d", s, n)
	}
}

// Argv reads fresh every time and leaves the recognition cache alone; Gen rises only
// when the command line changes.
func TestAppProbeArgvFreshAndGen(t *testing.T) {
	root := t.TempDir()
	writeProc(t, root, 100, 100, 300, "zsh", "-zsh")
	writeProc(t, root, 300, 300, 300, "vim", "vim", "a")
	ap := &AppProbe{probe: fgProbe{procRoot: root}, now: time.Now, recheck: time.Hour}
	pane := Pane{ID: "%1", PID: 100, TTY: "/dev/pts/3", Command: "vim"}
	first := ap.Recognise(pane, nil, 1)
	if first.Gen != 1 {
		t.Fatalf("gen %d", first.Gen)
	}
	probes, info := ap.probes, ap.info
	a, src := ap.Argv(pane)
	if src != "proc" || strings.Join(a, " ") != "vim a" {
		t.Errorf("argv %q %s", a, src)
	}
	// The argv changes under the same foreground group: Argv sees it at once, the cache does not.
	writeProc(t, root, 300, 300, 300, "vim", "vim", "b")
	if a, _ := ap.Argv(pane); strings.Join(a, " ") != "vim b" {
		t.Errorf("not fresh: %q", a)
	}
	if ap.probes != probes || ap.info != info {
		t.Error("Argv touched the cache")
	}
	// Same line again (a rules change re-probes): same gen. A new line: gen rises.
	if g := ap.Recognise(pane, nil, 2).Gen; g != 2 {
		t.Errorf("new line: gen %d", g) // "vim b" differs from "vim a"
	}
	if g := ap.Recognise(pane, nil, 3).Gen; g != 2 {
		t.Errorf("same line: gen %d", g)
	}
	// ps, then the name.
	ps := &AppProbe{probe: fgProbe{ps: func(string) (string, error) { return " 9 9 9 htop -d 5\n", nil }}}
	if a, src := ps.Argv(Pane{TTY: "/dev/ttys1", Command: "htop"}); src != "ps" || a[0] != "htop" {
		t.Errorf("ps: %q %s", a, src)
	}
	none := &AppProbe{probe: fgProbe{procRoot: t.TempDir()}}
	if a, src := none.Argv(Pane{PID: 5, Command: "less"}); src != "name" || len(a) != 1 || a[0] != "less" {
		t.Errorf("name: %q %s", a, src)
	}
}
