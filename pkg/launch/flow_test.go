package launch

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Another launcher's tmuxtogo dies with that launcher, and only its key signs
// in to it — never adopt it.
func TestAdoptableSkipsOtherLaunchers(t *testing.T) {
	var a, b instance
	a.Cmdline = strings.Fields("/h/.cache/tmuxtogo/tmuxtogo-abc -w --launcher-auth --unix-socket /h/s.sock --url-path /box/ /h/attach.sh")
	b.Cmdline = strings.Fields("tmuxtogo -w -a 127.0.0.1 -p 8090 --no-auth tmux")
	a.parse("")
	b.parse("")
	got := adoptable([]instance{a, b}, false, nil)
	if len(got) != 1 || got[0].Port != 8090 {
		t.Errorf("adoptable = %+v", got)
	}
}

// The remote command, run by a real sh with the key as stdin's first line —
// what ssh does — hands tmuxtogo the key in its environment, and the key is in
// no command line along the way.
func TestKeyReachesTmuxToGoThroughStdin(t *testing.T) {
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("no sh")
	}
	home := t.TempDir()
	out := filepath.Join(home, "env.out")
	fake := filepath.Join(home, "fake-tmuxtogo")
	// Stands in for tmuxtogo: records what it was given, then waits to be killed.
	os.WriteFile(fake, []byte("#!/bin/sh\necho \"$TMUXTOGO_LAUNCH_KEY|$*\" > "+out+"\nexec sleep 30\n"), 0o755)
	dep := planDeploy(&probe{Home: home}, strings.Repeat("a", 64))
	dep.BinaryPath = fake
	cfg := &targetConfig{RemotePort: 4242, host: "box", AuthKey: testKeyHex}
	cmd := exec.Command("/bin/sh", "-c", remoteCommand(dep, cfg, "main", "", &Options{}))
	stdin, _ := cmd.StdinPipe()
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	stdin.Write([]byte(testKeyHex + "\n"))
	var got []byte
	for i := 0; i < 100; i++ {
		if got, _ = os.ReadFile(out); len(got) > 0 {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	stdin.Close() // the launcher going away
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		cmd.Process.Kill()
		t.Fatal("closing stdin did not stop the remote command")
	}
	key, args, _ := strings.Cut(strings.TrimSpace(string(got)), "|")
	if key != testKeyHex {
		t.Errorf("tmuxtogo got key %q", key)
	}
	if strings.Contains(args, testKeyHex) || !strings.Contains(args, "--launcher-auth") {
		t.Errorf("tmuxtogo args: %s", args)
	}
	if fi, err := os.Stat(filepath.Join(home, ".cache/tmuxtogo/run")); err != nil || fi.Mode().Perm() != 0o700 {
		t.Errorf("socket directory not created private: %v", err)
	}
	if fi, err := os.Stat(dep.logPath(4242)); err != nil || fi.Mode().Perm() != 0o600 {
		t.Errorf("log not private: %v", err)
	}
}

func TestDirectLineSaysThereIsNoTunnel(t *testing.T) {
	l := directLine(4242, "restarts")
	for _, want := range []string{"tunnel: none", "127.0.0.1:4242 on this machine", "every 5s", "restarts"} {
		if !strings.Contains(l, want) {
			t.Errorf("direct line lacks %q: %s", want, l)
		}
	}
}
