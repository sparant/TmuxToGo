package tmux

import (
	"testing"
	"time"
)

// The connect phase line says whether the attach landed where it was asked.
func TestLandNote(t *testing.T) {
	l := &Layout{SessionName: "web-v-1", SessionBase: "editors", ActiveWinID: "@7"}
	for _, c := range []struct {
		session, window, want string
		l                     *Layout
	}{
		{"", "", "", l},
		{"editors", "", "land direct", l},
		{"editors", "@7", "land direct", l},
		{"", "@7", "land direct", l},
		{"editors", "@8", "land missed (asked editors:@8, at editors:@7)", l},
		{"services", "", "land missed (asked services:, at editors:@7)", l},
		{"services", "", "land missed (asked services:, no layout)", nil},
		{"main", "", "land direct", &Layout{SessionName: "main", ActiveWinID: "@1"}},
	} {
		if got := LandNote(c.session, c.window, c.l); got != c.want {
			t.Errorf("LandNote(%q, %q) = %q, want %q", c.session, c.window, got, c.want)
		}
	}
}

// One line per landing command: the window, its size before and after, its history.
func TestLandingLine(t *testing.T) {
	b := windowFacts{name: "services:8", size: "80x24", history: "198000"}
	a := windowFacts{name: "services:8", size: "41x38", history: "198549"}
	if got, want := landingLine("select-window", b, a, 812*time.Millisecond), "landing: select-window services:8 took 812 ms (80x24 -> 41x38, history 198549)"; got != want {
		t.Errorf("got %q\nwant %q", got, want)
	}
	// Before the switch the client showed another window: no "before" size for this one.
	other := windowFacts{name: "main:0", size: "80x24"}
	if got, want := landingLine("switch-client", other, a, 3*time.Millisecond), "landing: switch-client services:8 took 3 ms (? -> 41x38, history 198549)"; got != want {
		t.Errorf("got %q\nwant %q", got, want)
	}
}
