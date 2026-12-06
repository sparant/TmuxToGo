package launch

import (
	"os/exec"
	"strings"
	"testing"
)

// tmux 3.4 prints a '\' before '$name' (item 313): the probe's session names must
// be the names tmux holds, so a later `attach -t` finds them. A private server
// (TMUX_TMPDIR), never the user's.
func TestProbeSessionNamesWithDollarsAreTheNamesTmuxHolds(t *testing.T) {
	tmux, err := exec.LookPath("tmux")
	if err != nil {
		t.Skip("tmux not installed")
	}
	t.Setenv("TMUX_TMPDIR", t.TempDir())
	t.Setenv("TMUX", "")
	if out, err := exec.Command(tmux, "-u", "new-session", "-d", "-s", "a$HOME ${X}", "sleep 300").CombinedOutput(); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	t.Cleanup(func() { exec.Command(tmux, "kill-server").Run() })
	out, err := exec.Command("/bin/sh", "-c", probeScript).Output()
	if err != nil {
		t.Fatal(err)
	}
	p := parseProbe(string(out))
	if len(p.Sessions) != 1 {
		t.Fatalf("sessions %q:\n%s", p.Sessions, out)
	}
	name := p.Sessions[0]
	if strings.Contains(name, `\\`) {
		t.Errorf("session name %q has a doubled backslash", name)
	}
	if err := exec.Command(tmux, "-u", "has-session", "-t", "="+name).Run(); err != nil {
		t.Errorf("the probe's name %q is not a session: %v", name, err)
	}
}
