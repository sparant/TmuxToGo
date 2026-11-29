package tmux

import (
	"encoding/json"
	"strings"
	"testing"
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
