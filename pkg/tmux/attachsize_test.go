package tmux

import (
	"reflect"
	"testing"
)

// Where a connection's client will look, in the order attach-web.sh decides it.
func TestAttachTargets(t *testing.T) {
	for _, c := range []struct {
		session, base, start, group, land string
		want                              []string
	}{
		{"services", "services", "", "", "", []string{"=services:"}},
		{"web-a", "services", "", "", "", []string{"=web-a:", "=services:"}},
		{"web-a", "services", "@7", "editors", "", []string{"@7", "=web-a:", "=editors:", "=services:"}},
		{"web-a", "services", "new", "services", "", []string{"=web-a:", "=services:"}},
		// The primary landing on another session: that session's window first.
		{"services", "services", "", "", "editors", []string{"=editors:", "=services:"}},
	} {
		if got := AttachTargets(c.session, c.base, c.start, c.group, c.land); !reflect.DeepEqual(got, c.want) {
			t.Errorf("AttachTargets(%q, %q, %q, %q, %q) = %q, want %q", c.session, c.base, c.start, c.group, c.land, got, c.want)
		}
	}
}

// A target that is not there prints an empty format: the next one answers. No
// usable answer at all keeps the pty's default.
func TestAttachSizeTakesTheFirstUsableAnswer(t *testing.T) {
	answers := map[string]string{"=web-a:": " \n", "=services:": "120 40\n"}
	var asked []string
	run := func(args ...string) (string, error) {
		asked = append(asked, args[3])
		return answers[args[3]], nil
	}
	c, r, ok := attachSize(run, []string{"=web-a:", "=services:", "=never:"})
	if !ok || c != 120 || r != 40 {
		t.Errorf("got %dx%d ok=%v, want 120x40", c, r, ok)
	}
	if !reflect.DeepEqual(asked, []string{"=web-a:", "=services:"}) {
		t.Errorf("asked %q, want it to stop at the first answer", asked)
	}
	if _, _, ok := attachSize(func(...string) (string, error) { return "0 0\n", nil }, []string{"=x:"}); ok {
		t.Error("a 0x0 window must not be taken as a size")
	}
}
