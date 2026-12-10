package webtty

import (
	"encoding/json"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"tmuxtogo/pkg/tmux"
	"tmuxtogo/pkg/tmuxtext"
)

// A state past the 16 KiB a tmux command holds is stored, from both page protocols,
// up to the server's cap (item 310), in a real tmux in a POSIX locale.
func TestLiveLargeStateWritesAreStored(t *testing.T) {
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("tmux not installed")
	}
	t.Setenv("LANG", "C")
	t.Setenv("LC_ALL", "C")
	t.Setenv("LC_CTYPE", "C")
	socket := filepath.Join(t.TempDir(), "state.sock")
	run := func(args ...string) string {
		out, err := exec.Command("tmux", append([]string{"-u", "-S", socket}, args...)...).Output()
		if err != nil {
			t.Fatalf("tmux %v: %v", args[0], err)
		}
		return string(out)
	}
	run("new-session", "-d", "-s", "st")
	t.Cleanup(func() { exec.Command("tmux", "-S", socket, "kill-server").Run() })
	ctrl, err := tmux.NewController("st", socket, false, "")
	if err != nil {
		t.Fatal(err)
	}
	m := &recordMaster{}
	wt, err := New(m, nil)
	if err != nil {
		t.Fatal(err)
	}
	wt.SetTmuxController(ctrl)

	const unit = "café ◍ <&> #{pane_id} $HOME ; "
	text := func(n int) string { return strings.Repeat(unit, n/len(unit)) }
	stored := func(opt string) string {
		return tmuxtext.JSON(strings.TrimSuffix(run("show-options", "-gqv", opt), "\n"))
	}
	for _, k := range []struct {
		typ   byte
		opt   string
		limit int
	}{{TmuxSetState, tmux.StateOptionDefault, 64 * 1024}, {TmuxSetCommonState, tmux.CommonStateOption, 16 * 1024}} {
		// As large as the cap lets through.
		body := text(k.limit - 700)
		put(t, wt, k.typ, `{"casBase":0,"casId":"a","n":"`+body+`"}`)
		want := `{"n":"` + body + `","rev":1}`
		if got := stored(k.opt); got != want {
			t.Fatalf("%s: a based write of %d bytes stored %d", k.opt, len(want), len(got))
		}
		// Rebuilt on it: both values of the swap are large.
		body = "x" + body
		put(t, wt, k.typ, `{"casBase":1,"casId":"b","n":"`+body+`"}`)
		if got := stored(k.opt); got != `{"n":"`+body+`","rev":2}` {
			t.Fatalf("%s: the second based write was not stored (%d bytes)", k.opt, len(got))
		}
		// An old page: stored as sent when its rev is past, dropped when not.
		old := `{"n":"y` + body + `","rev":3}`
		put(t, wt, k.typ, old)
		put(t, wt, k.typ, `{"n":"z`+body+`","rev":3}`)
		if got := stored(k.opt); got != old {
			t.Fatalf("%s: old-page writes left %d bytes, want %d", k.opt, len(got), len(old))
		}
		// Over the cap: refused, the stored one stays.
		put(t, wt, k.typ, `{"casBase":3,"casId":"c","n":"`+strings.Repeat("x", k.limit)+`"}`)
		if got := stored(k.opt); got != old {
			t.Fatalf("%s: an oversized write changed the value", k.opt)
		}
	}
	var ok, refused int
	for _, r := range answers(t, m) {
		if r.OK {
			ok++
		} else if r.Error == "too big" {
			refused++
		} else {
			b, _ := json.Marshal(r.Error)
			t.Fatalf("answer %s %s", r.ID, b)
		}
	}
	if ok != 4 || refused != 2 {
		t.Fatalf("answers: %d accepted, %d too big", ok, refused)
	}
}
