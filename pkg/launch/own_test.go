package launch

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const ownKey = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff"

// ownEnv is a run's Env whose target config already holds ownKey: this
// front-end has connected to fakebox before.
func ownEnv(t *testing.T) Env {
	t.Helper()
	dir := t.TempDir()
	env := Env{ConfigDir: filepath.Join(dir, "config"), CacheDir: filepath.Join(dir, "cache")}
	c := loadTargetConfig(env.ConfigDir, "fakebox")
	c.AuthKey = ownKey
	if err := c.save(); err != nil {
		t.Fatal(err)
	}
	return env
}

// ownProbe: a box where a tmuxtogo started by a launcher is running, from the
// cache, built at built, with key hash keysha.
func ownProbe(exeSHA, built, keysha string) string {
	bin := "tmuxtogo-" + exeSHA[:12]
	return probeNothingRunning + "TTGL_CACHE=" + bin + "\nTTGL_PID=5151\n" +
		"TTGL_CMDLINE=5151 /home/dev/.cache/tmuxtogo/" + bin + " -w --launcher-auth --unix-socket /home/dev/.cache/tmuxtogo/run/tmuxtogo-41234.sock --url-path /tmux/main@fakebox/ --reconnect /home/dev/.cache/tmuxtogo/attach-x.sh\n" +
		"TTGL_ENVIRON=5151 TMUXTOGO_SESSION=main\n" +
		"TTGL_EXESHA=5151 " + exeSHA + "\n" +
		"TTGL_ETIME=5151 3000\n" +
		"TTGL_EXEVER=5151 tmuxtogo version v0.5.0-100-g1111111 commit 1111111 built " + built + "\n" +
		"TTGL_KEYSHA=5151 " + keysha + "\n"
}

const oldSHA = "1111111111111111111111111111111111111111111111111111111111111111"

func (f *fakeTarget) ranMatching(sub string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, r := range f.runs {
		if strings.Contains(r, sub) {
			return true
		}
	}
	return false
}

func (f *fakeTarget) binaryPushes() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for dest := range f.pushed {
		if strings.Contains(dest, "/tmuxtogo-") {
			n++
		}
	}
	return n
}

// Case 3: the tmuxtogo this app installed earlier runs an OLDER build than the
// bundled one: it is stopped and the bundled build installed and started.
func TestOwnOlderInstanceIsUpdated(t *testing.T) {
	dir := writeBundle(t, map[string][]byte{"linux-amd64": []byte("new bundled build")}) // built 2026-11-17T20:00
	f := newFakeTarget(t, ownProbe(oldSHA, "2026-10-01_10:00:00", keySHA(ownKey)))
	r := startFakeRun(t, f, ownEnv(t), "--tmuxtogo-bundle", dir)
	r.waitFor(t, "the sign-in", func() bool { return r.ui.shown() == 1 })
	out := r.ui.out.String()
	if !strings.Contains(out, "updating the tmuxtogo this app installed: build 1111111 → v0.5.0-212-gabc1234 (the build bundled with this app)") {
		t.Errorf("no update line:\n%s", out)
	}
	if !f.ranMatching("kill -TERM 5151") || !strings.Contains(out, "stopping the tmuxtogo this app started earlier (pid 5151)") {
		t.Errorf("the old process was not stopped:\n%s", out)
	}
	if f.binaryPushes() != 1 {
		t.Errorf("want the bundled build pushed, got %v", keys(f.pushed))
	}
}

// Case 3, same build: nothing transferred, the same binary started again.
func TestOwnSameBuildIsReused(t *testing.T) {
	bin := []byte("the same build")
	dir := writeBundle(t, map[string][]byte{"linux-amd64": bin})
	b, _ := loadBundle(dir)
	sha := b.m.Files["linux-amd64"].SHA256
	f := newFakeTarget(t, ownProbe(sha, "2026-11-17_20:00:00", keySHA(ownKey)))
	r := startFakeRun(t, f, ownEnv(t), "--tmuxtogo-bundle", dir)
	r.waitFor(t, "the sign-in", func() bool { return r.ui.shown() == 1 })
	if f.binaryPushes() != 0 {
		t.Errorf("pushed %v for the same build", keys(f.pushed))
	}
	if !strings.Contains(r.ui.out.String(), "the same build, started again with this connection") || !f.ranMatching("kill -TERM 5151") {
		t.Errorf("log:\n%s", r.ui.out.String())
	}
	if spec := f.spec(0); !strings.Contains(spec.Remote, "tmuxtogo-"+sha[:12]) {
		t.Errorf("not started from the installed binary: %s", spec.Remote)
	}
}

// Case 4: never downgraded — a newer build this app installed earlier is kept.
func TestOwnNewerInstanceIsNotDowngraded(t *testing.T) {
	dir := writeBundle(t, map[string][]byte{"linux-amd64": []byte("older bundled build")}) // built 2026-11-17T20:00
	f := newFakeTarget(t, ownProbe(oldSHA, "2026-11-18_09:00:00", keySHA(ownKey)))
	r := startFakeRun(t, f, ownEnv(t), "--tmuxtogo-bundle", dir)
	r.waitFor(t, "the sign-in", func() bool { return r.ui.shown() == 1 })
	if f.binaryPushes() != 0 {
		t.Errorf("pushed %v over a newer build", keys(f.pushed))
	}
	if !strings.Contains(r.ui.out.String(), "not downgraded") {
		t.Errorf("log:\n%s", r.ui.out.String())
	}
	if spec := f.spec(0); !strings.Contains(spec.Remote, "tmuxtogo-"+oldSHA[:12]) {
		t.Errorf("the newer binary was not started again: %s", spec.Remote)
	}
}

// Not comparable (no build time): left as it is.
func TestOwnInstanceWithoutABuildTimeIsKept(t *testing.T) {
	dir := writeBundle(t, map[string][]byte{"linux-amd64": []byte("bundled")})
	probe := strings.Replace(ownProbe(oldSHA, "x", keySHA(ownKey)), " built x", "", 1)
	f := newFakeTarget(t, probe)
	r := startFakeRun(t, f, ownEnv(t), "--tmuxtogo-bundle", dir)
	r.waitFor(t, "the sign-in", func() bool { return r.ui.shown() == 1 })
	if f.binaryPushes() != 0 || !strings.Contains(r.ui.out.String(), "cannot be compared") {
		t.Errorf("pushed %v; log:\n%s", keys(f.pushed), r.ui.out.String())
	}
}

// Another launcher's tmuxtogo (a different key) is neither stopped nor replaced
// nor adopted: this launcher starts its own beside it.
func TestAnotherLaunchersInstanceIsLeftAlone(t *testing.T) {
	dir := writeBundle(t, map[string][]byte{"linux-amd64": []byte("bundled")})
	f := newFakeTarget(t, ownProbe(oldSHA, "2026-10-01_10:00:00", keySHA("someone else's key")))
	r := startFakeRun(t, f, ownEnv(t), "--tmuxtogo-bundle", dir)
	r.waitFor(t, "the sign-in", func() bool { return r.ui.shown() == 1 })
	out := r.ui.out.String()
	if f.ranMatching("kill -TERM 5151") || strings.Contains(out, "this app installed") {
		t.Fatalf("another launcher's tmuxtogo was treated as ours:\n%s", out)
	}
	if f.binaryPushes() != 1 {
		t.Errorf("want our own bundled build started beside it, got %v", keys(f.pushed))
	}
}

// Case 1: a tmuxtogo the user started is adopted: nothing transferred, nothing
// stopped.
func TestUsersInstanceIsAdoptedWithNoTransfer(t *testing.T) {
	dir := writeBundle(t, map[string][]byte{"linux-amd64": []byte("bundled")})
	f := newFakeTarget(t, probeOneRunning)
	r := startFakeRun(t, f, ownEnv(t), "--tmuxtogo-bundle", dir)
	r.waitFor(t, "ready", func() bool { return r.states.count(StateReady) > 0 })
	if f.pushedCount() != 0 || f.ranMatching("kill -TERM") {
		t.Fatalf("pushed %v / stopped something on a target running the user's tmuxtogo", keys(f.pushed))
	}
	if !strings.Contains(r.ui.out.String(), "adopting tmuxtogo pid 4242") {
		t.Errorf("not adopted:\n%s", r.ui.out.String())
	}
}

// Only our key qualifies: a copy without one (found on PATH, started by hand)
// or another key is not ours; neither is a process without --launcher-auth.
func TestOwnInstancesNeedOurKeyAndLauncherAuth(t *testing.T) {
	insts := []instance{
		{PID: 1, LauncherAuth: true, KeySHA: keySHA(ownKey)},
		{PID: 2, LauncherAuth: true, KeySHA: keySHA("other")},
		{PID: 3, LauncherAuth: true},
		{PID: 4, KeySHA: keySHA(ownKey)},
	}
	got := ownInstances(insts, ownKey)
	if len(got) != 1 || got[0].PID != 1 {
		t.Fatalf("got %+v", got)
	}
	if ownInstances(insts, "") != nil {
		t.Fatal("no key, no own instances")
	}
}

func TestDecideOwn(t *testing.T) {
	at := func(s string) time.Time { v, _ := time.Parse(time.RFC3339, s); return v }
	run := instance{ExeSHA: "aa", Build: buildID{Built: at("2026-11-01T00:00:00Z")}}
	if d, _ := decideOwn(run, "aa", at("2026-12-01T00:00:00Z")); d != ownReuse {
		t.Errorf("same digest: %v", d)
	}
	if d, _ := decideOwn(run, "bb", at("2026-12-01T00:00:00Z")); d != ownUpdate {
		t.Errorf("older running: %v", d)
	}
	if d, _ := decideOwn(run, "bb", at("2026-10-01T00:00:00Z")); d != ownKeep {
		t.Errorf("newer running: %v", d)
	}
	if d, _ := decideOwn(run, "bb", time.Time{}); d != ownKeep {
		t.Errorf("no wanted time (the release): %v", d)
	}
}

// The stop script only kills a process that still carries our key.
func TestStopOwnChecksTheKeyAgain(t *testing.T) {
	cmd := stopOwnCommand([]instance{{PID: 5151}}, ownKey)
	for _, want := range []string{"/proc/5151/environ", "TMUXTOGO_LAUNCH_KEY", keySHA(ownKey), "kill -TERM 5151", "kill -KILL 5151"} {
		if !strings.Contains(cmd, want) {
			t.Errorf("stop script lacks %q:\n%s", want, cmd)
		}
	}
	if strings.Contains(cmd, ownKey) {
		t.Error("the key itself must not be in the command line")
	}
}

// The probe really reports the key's hash, read from a running process's
// environment, and never the key (Linux: /proc).
func TestProbeReportsTheKeyHashOfARunningTmuxToGo(t *testing.T) {
	if _, err := os.Stat("/proc/self/environ"); err != nil {
		t.Skip("no /proc")
	}
	sleep, err := exec.LookPath("sleep")
	if err != nil {
		t.Skip("no sleep")
	}
	dir := t.TempDir()
	fake := filepath.Join(dir, "tmuxtogo-keyprobe")
	b, _ := os.ReadFile(sleep)
	if err := os.WriteFile(fake, b, 0o755); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(fake, "30")
	cmd.Env = append(os.Environ(), "TMUXTOGO_LAUNCH_KEY="+ownKey)
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { cmd.Process.Kill(); cmd.Wait() }()
	time.Sleep(200 * time.Millisecond)
	out, err := exec.Command("/bin/sh", "-c", probeScript).Output()
	if err != nil {
		t.Fatalf("probe: %v", err)
	}
	if strings.Contains(string(out), ownKey) {
		t.Fatal("the probe printed the key itself")
	}
	p := parseProbe(string(out))
	for _, in := range p.Instances {
		if in.PID == cmd.Process.Pid {
			if in.KeySHA != keySHA(ownKey) {
				t.Fatalf("KeySHA %q, want %q", in.KeySHA, keySHA(ownKey))
			}
			return
		}
	}
	t.Fatalf("the probe did not list pid %d:\n%s", cmd.Process.Pid, out)
}

// On Linux the probe finds a running tmuxtogo and its age from /proc alone,
// starting no pgrep or ps per connect (those cost a busy host 1 s, 2026-12-20):
// with a pgrep and a ps that find nothing on the PATH, it still lists the
// process, with the seconds since it started.
func TestProbeReadsProcessesAndTheirAgeFromProc(t *testing.T) {
	if _, err := os.Stat("/proc/self/stat"); err != nil {
		t.Skip("no /proc")
	}
	sleep, err := exec.LookPath("sleep")
	if err != nil {
		t.Skip("no sleep")
	}
	dir := t.TempDir()
	fake := filepath.Join(dir, "tmuxtogo-ageprobe")
	b, _ := os.ReadFile(sleep)
	if err := os.WriteFile(fake, b, 0o755); err != nil {
		t.Fatal(err)
	}
	bin := filepath.Join(dir, "bin")
	os.Mkdir(bin, 0o755)
	for _, tool := range []string{"pgrep", "ps"} {
		os.WriteFile(filepath.Join(bin, tool), []byte("#!/bin/sh\necho called >> "+filepath.Join(dir, "called")+"\nexit 1\n"), 0o755)
	}
	cmd := exec.Command(fake, "30")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { cmd.Process.Kill(); cmd.Wait() }()
	time.Sleep(2200 * time.Millisecond)
	probe := exec.Command("/bin/sh", "-c", probeScript)
	probe.Env = append(os.Environ(), "PATH="+bin+":"+os.Getenv("PATH"))
	out, err := probe.Output()
	if err != nil {
		t.Fatalf("probe: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "called")); err == nil {
		t.Error("the probe ran pgrep or ps although /proc was there")
	}
	for _, in := range parseProbe(string(out)).Instances {
		if in.PID == cmd.Process.Pid {
			if in.UptimeSec < 1 || in.UptimeSec > 20 {
				t.Fatalf("age %d s, want about 2", in.UptimeSec)
			}
			return
		}
	}
	t.Fatalf("the probe did not list pid %d:\n%s", cmd.Process.Pid, out)
}
