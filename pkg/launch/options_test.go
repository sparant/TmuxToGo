package launch

import (
	"io"
	"strings"
	"testing"
)

func TestParseArgsWithoutTarget(t *testing.T) {
	o, err := ParseArgs([]string{"--no-browser"}, io.Discard)
	if err != nil || o.target != "" || len(o.tmuxArgs) != 0 {
		t.Fatalf("no target should mean this machine: %+v %v", o, err)
	}
	o, err = ParseArgs([]string{"--", "htop"}, io.Discard)
	if err != nil || o.target != "" || strings.Join(o.tmuxArgs, " ") != "htop" {
		t.Fatalf("`-- cmd` with no target: %+v %v", o, err)
	}
	o, err = ParseArgs([]string{"box", "--", "htop"}, io.Discard)
	if err != nil || o.target != "box" || strings.Join(o.tmuxArgs, " ") != "htop" {
		t.Fatalf("target then args: %+v %v", o, err)
	}
	if _, err := ParseArgs([]string{"--ssh"}, io.Discard); err == nil {
		t.Fatal("--ssh with no target must be refused")
	}
}
