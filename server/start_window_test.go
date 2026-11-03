package server

import "testing"

// A split's start window reaches attach-web.sh only as a window id or "new".
func TestSanitizeStartWindow(t *testing.T) {
	for in, want := range map[string]string{
		"@5": "@5", "@123": "@123", "new": "new",
		"": "", "@": "", "5": "", "@5;kill-server": "", "main:1": "", "NEW": "",
	} {
		if got := sanitizeStartWindow(in); got != want {
			t.Errorf("sanitizeStartWindow(%q) = %q, want %q", in, got, want)
		}
	}
}

// The session a split is grouped with keeps its name as sent, less what no tmux
// session name holds and control characters.
func TestSanitizeGroupSession(t *testing.T) {
	for in, want := range map[string]string{
		"services": "services", "my proj": "my proj", "a:b.c": "abc", "x\ny\x7f": "xy",
	} {
		if got := sanitizeGroupSession(in); got != want {
			t.Errorf("sanitizeGroupSession(%q) = %q, want %q", in, got, want)
		}
	}
}
