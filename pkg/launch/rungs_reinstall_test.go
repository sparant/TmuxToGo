package launch

import "testing"

// An attempt whose remote shell could not find the deployed binary (the target was reset) is
// recognised, so the launcher installs it again instead of retrying forever (user, 2026-12-10).
func TestBinaryGone(t *testing.T) {
	const p = "/home/r/.cache/tmuxtogo/tmuxtogo-35d6b1e10c35"
	for _, c := range []struct {
		tail string
		want bool
	}{
		{"bash: line 1: " + p + ": No such file or directory\n", true},
		{"sh: 1: " + p + ": not found\n", true},
		{"bash: line 1: /other/path: No such file or directory\n", false},
		{"remote port 8090 was taken\n", false},
		{"", false},
	} {
		if got := binaryGone(c.tail, p); got != c.want {
			t.Errorf("%q: got %v", c.tail, got)
		}
	}
	if binaryGone("bash: : No such file or directory", "") {
		t.Error("no binary path (adopt mode) must never match")
	}
}
