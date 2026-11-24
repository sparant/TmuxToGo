package ladder

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

func loadReplays(t *testing.T) []*script {
	t.Helper()
	files, err := filepath.Glob("testdata/replays/*.replay")
	if err != nil {
		t.Fatal(err)
	}
	sort.Strings(files)
	if len(files) < 9 {
		t.Fatalf("want at least 9 replays in testdata/replays, have %d", len(files))
	}
	var out []*script
	for _, f := range files {
		sc, err := parseScript(f)
		if err != nil {
			t.Fatal(err)
		}
		out = append(out, sc)
	}
	return out
}

func modeName(useRunner bool) string {
	if useRunner {
		return "runner"
	}
	return "pure"
}

// TestReplays plays every replay on the model, against the pure machine and
// the Runner. LADDER_BREAK=<rule> breaks that rule for all of them.
func TestReplays(t *testing.T) {
	rule := Rule(os.Getenv("LADDER_BREAK"))
	for _, sc := range loadReplays(t) {
		for _, useRunner := range []bool{false, true} {
			sc, useRunner := sc, useRunner
			t.Run(sc.name+"/"+modeName(useRunner), func(t *testing.T) {
				viol, logs, err := runReplay(sc, useRunner, rule)
				if err != nil {
					t.Fatal(err)
				}
				if len(viol) > 0 {
					t.Errorf("%s (%s)\n%s\nladder log:\n  %s", sc.name, sc.source, strings.Join(viol, "\n"), strings.Join(logs, "\n  "))
				}
			})
		}
	}
}

// TestReplaysFailUnderTheirBreak proves each replay guards its rule: with
// that rule broken (how the launchers behaved before the ladder) it fails.
func TestReplaysFailUnderTheirBreak(t *testing.T) {
	if os.Getenv("LADDER_BREAK") != "" {
		t.Skip("LADDER_BREAK set")
	}
	guarded := map[Rule]bool{}
	for _, sc := range loadReplays(t) {
		guarded[sc.brk] = true
		for _, useRunner := range []bool{false, true} {
			sc, useRunner := sc, useRunner
			t.Run(sc.name+"/"+modeName(useRunner), func(t *testing.T) {
				viol, logs, err := runReplay(sc, useRunner, sc.brk)
				if err != nil {
					t.Fatal(err)
				}
				if len(viol) == 0 {
					t.Errorf("%s still passes with %s broken\nladder log:\n  %s", sc.name, sc.brk, strings.Join(logs, "\n  "))
				}
			})
		}
	}
	for _, r := range Rules {
		if !guarded[r] {
			t.Errorf("no replay guards rule %s", r)
		}
	}
}
