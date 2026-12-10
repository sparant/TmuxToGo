package launch

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"tmuxtogo/pkg/launchauth"
)

func TestRemoteCommandShape(t *testing.T) {
	p := &probe{Home: "/home/dev", Platform: "linux-amd64", TmuxPath: "/usr/bin/tmux"}
	dep := planDeploy(p, strings.Repeat("a", 64))
	cfg := &targetConfig{LocalPort: 1234, RemotePort: 9999, host: targetHost("dev@Box"), AuthKey: testKeyHex}
	cfg.setSession("main")
	cmd := remoteCommand(dep, cfg, "main", "/usr/local/bin/tmux", &Options{})

	// TMUXTOGO_SESSION is not optional: detectTmuxSession() parses -s/-t out of
	// argv only when the command IS tmux, and a wrapper script hides them, so
	// without it the sidebar controller targets the literal session "0".
	if !strings.Contains(cmd, "TMUXTOGO_SESSION='main' ") {
		t.Errorf("command must export TMUXTOGO_SESSION: %s", cmd)
	}
	// The command must be the attach script, never tmux directly — split-view
	// depends on the wrapper reading HTTP_TMUXTOGO_SESSION.
	if !strings.Contains(cmd, "'"+dep.AttachPath+"' >") {
		t.Errorf("tmuxtogo's command must be the attach script: %s", cmd)
	}
	// And the whole thing must be tied to the connection: without the stdin
	// watcher the remote tmuxtogo outlives every launcher exit (sshd does not
	// SIGHUP a tty-less remote command), holds the remote port, and the FIRST
	// RECONNECT fails — a failure that looks like success on the first launch.
	// exec 3<&0 is the load-bearing part: a non-interactive shell reassigns a
	// background list's stdin to /dev/null, so a reader that did not save the
	// channel first would EOF instantly and kill tmuxtogo at startup.
	for _, want := range []string{"exec 3<&0", "cat <&3 >/dev/null", "kill -TERM $p", "wait $p"} {
		if !strings.Contains(cmd, want) {
			t.Errorf("remote command is not tied to the connection (%q missing): %s", want, cmd)
		}
	}
	for _, want := range []string{"'" + dep.BinaryPath + "'", "'--launcher-auth'", "'--unix-socket' '/home/dev/.cache/tmuxtogo/run/tmuxtogo-9999.sock'",
		"--url-path' '/tmux/main@box/'", "'--reconnect'", "'-w'"} {
		if !strings.Contains(cmd, want) {
			t.Errorf("command lacks %q: %s", want, cmd)
		}
	}
	// tmux's directory goes on PATH: the attach script calls bare `tmux`, and so
	// does tmuxtogo's own layout controller — and the remote command runs in a
	// non-interactive shell whose PATH never saw the user's rc files.
	if !strings.Contains(cmd, "PATH='/usr/local/bin':$PATH") {
		t.Errorf("tmux's directory is not on PATH: %s", cmd)
	}
	// TMUXTOGO_SOCKET must stay unset — empty means tmux's default socket, which
	// is what a native install wants.
	if strings.Contains(cmd, "TMUXTOGO_SOCKET") {
		t.Errorf("native installs must not set TMUXTOGO_SOCKET: %s", cmd)
	}
}

const testKeyHex = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff"

// The sign-in key must never be in the command string: sshd runs it as
// `sh -c <string>`, so ANYTHING in it — an environment assignment included —
// is in ps for every user on the target. It arrives as stdin's first line.
func TestSignInKeyIsNeverInTheCommand(t *testing.T) {
	dep := planDeploy(&probe{Home: "/home/dev"}, strings.Repeat("b", 64))
	cfg := &targetConfig{LocalPort: 1, RemotePort: 2, host: "box", AuthKey: testKeyHex}
	for _, o := range []*Options{{}, {auth: true}} {
		cmd := remoteCommand(dep, cfg, "main", "/usr/bin/tmux", o)
		if strings.Contains(cmd, testKeyHex) {
			t.Errorf("key in the command string: %s", cmd)
		}
		if !strings.HasPrefix(cmd, "IFS= read -r ttgk || exit 1; ") || !strings.Contains(cmd, `TMUXTOGO_LAUNCH_KEY="$ttgk" `) {
			t.Errorf("key should be read from stdin into tmuxtogo's environment: %s", cmd)
		}
		// The key read must come before stdin is handed to the watcher.
		if strings.Index(cmd, "read -r ttgk") > strings.Index(cmd, "exec 3<&0") {
			t.Errorf("stdin saved before the key was read: %s", cmd)
		}
		for _, bad := range []string{"--no-auth", "GOTTY_CREDENTIAL", "--credential"} {
			if strings.Contains(cmd, bad) {
				t.Errorf("command still carries %s: %s", bad, cmd)
			}
		}
	}
}

// Local mode has no tunnel: the browser connects to tmuxtogo's own TCP port.
// A target that refused the socket forward, or whose socket path would not
// fit in a sockaddr, gets TCP on the target's loopback too.
func TestListenerChoice(t *testing.T) {
	dep := planDeploy(&probe{Home: "/home/dev"}, strings.Repeat("b", 64))
	for _, tc := range []struct {
		name string
		cfg  *targetConfig
		dep  *deployment
		want string
	}{
		{"remote", &targetConfig{RemotePort: 4242}, dep, "/home/dev/.cache/tmuxtogo/run/tmuxtogo-4242.sock"},
		{"local", &targetConfig{RemotePort: 4242, local: true}, dep, "127.0.0.1:4242"},
		{"refused", &targetConfig{RemotePort: 4242, RemoteTCP: true}, dep, "127.0.0.1:4242"},
		{"long home", &targetConfig{RemotePort: 4242}, planDeploy(&probe{Home: "/" + strings.Repeat("h", 90)}, ""), "127.0.0.1:4242"},
	} {
		if got := tc.cfg.forwardTo(tc.dep); got != tc.want {
			t.Errorf("%s: forward to %s, want %s", tc.name, got, tc.want)
		}
		cmd := remoteCommand(tc.dep, tc.cfg, "main", "/usr/bin/tmux", &Options{})
		if strings.HasPrefix(tc.want, "/") != strings.Contains(cmd, "--unix-socket") {
			t.Errorf("%s: listener flags disagree with the forward: %s", tc.name, cmd)
		}
		if strings.HasPrefix(tc.want, "/") && !strings.Contains(cmd, "chmod 700 '/home/dev/.cache/tmuxtogo/run'") {
			t.Errorf("%s: socket directory must be private: %s", tc.name, cmd)
		}
	}
}

// The URL says what it carries: the tmux session, and the machine it is on.
// A sign-in names the page the browser lands on and the login beside it, and
// mints tokens with the target's own key.
func TestSignInRequestNamesTheLoginPage(t *testing.T) {
	cfg := &targetConfig{LocalPort: 4321, host: "box", AuthKey: testKeyHex}
	cfg.setSession("main")
	req := cfg.signInRequest(false, false)
	if req.URL != "http://127.0.0.1:4321/tmux/main@box/" || req.LoginURL != "http://127.0.0.1:4321/tmux/main@box/login" {
		t.Errorf("sign-in URLs: %s, %s", req.URL, req.LoginURL)
	}
	tok, err := req.Mint(time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	if err := launchauth.NewRedeemer(cfg.key()).Redeem(tok, time.Now()); err != nil {
		t.Errorf("the request's token does not redeem: %v", err)
	}
}

func TestURLPathNamesSessionAndHost(t *testing.T) {
	for target, want := range map[string]string{
		"linuxbox":                      "linuxbox",
		"dev@LinuxBox":                  "linuxbox",
		"you@203.0.113.10":              "203.0.113.10",
		"ssh://you@203.0.113.10:38242":  "203.0.113.10",
		"ssh://you@[2001:db8::5]:38242": "2001-db8--5",
	} {
		c := &targetConfig{host: targetHost(target)}
		c.setSession("main")
		if got := c.urlPath(); got != "/tmux/main@"+want+"/" {
			t.Errorf("%s: %s", target, got)
		}
	}
	// WSL mode names the distro; it is local, so tmuxtogo listens on TCP. (The
	// host is the command-line launcher's label for the distro, wslLabel.)
	w := &targetConfig{host: "wsl:Ubuntu-24.04", local: true, RemotePort: 4242}
	w.setSession("main")
	if got := w.urlPath(); got != "/tmux/main@wsl-ubuntu-24.04/" {
		t.Errorf("WSL: %s", got)
	}
	if got := w.forwardTo(planDeploy(&probe{Home: "/home/dev"}, "")); got != "127.0.0.1:4242" {
		t.Errorf("WSL must listen on TCP, got %s", got)
	}
	c := &targetConfig{host: "box"}
	c.setSession("My Work/2")
	if got := c.urlPath(); got != "/tmux/My-Work-2@box/" {
		t.Errorf("session not reduced to a path segment: %s", got)
	}
}

func TestTrailingArgsReachTheAttachScript(t *testing.T) {
	dep := planDeploy(&probe{Home: "/h"}, strings.Repeat("c", 64))
	cfg := &targetConfig{host: "x"}
	cmd := remoteCommand(dep, cfg, "main", "/usr/bin/tmux", &Options{tmuxArgs: []string{"htop", "-d", "5"}})
	if !strings.Contains(cmd, "'htop' '-d' '5' >") {
		t.Errorf("trailing args lost: %s", cmd)
	}
}

func TestContentAddressedPaths(t *testing.T) {
	p := &probe{Home: "/home/dev"}
	digest := strings.Repeat("f", 64)
	dep := planDeploy(p, digest)
	if dep.BinaryPath != "/home/dev/.cache/tmuxtogo/tmuxtogo-"+digest[:12] {
		t.Errorf("binary path = %s", dep.BinaryPath)
	}
	// The attach script is addressed by its OWN content, so editing it
	// redeploys even when the binary has not changed.
	if !strings.HasPrefix(filepath.Base(dep.AttachPath), "attach-") || !strings.HasSuffix(dep.AttachPath, ".sh") {
		t.Errorf("attach path = %s", dep.AttachPath)
	}
	other := planDeploy(p, strings.Repeat("e", 64))
	if other.AttachPath != dep.AttachPath {
		t.Errorf("attach path must not depend on the binary sha")
	}
	// A different build gets a different path, which is what makes ETXTBSY
	// structurally impossible.
	if other.BinaryPath == dep.BinaryPath {
		t.Errorf("different digests collided on %s", dep.BinaryPath)
	}
}

func TestPruneKeepsCurrentAndNewest(t *testing.T) {
	dep := planDeploy(&probe{Home: "/home/dev"}, strings.Repeat("a", 64))
	cmd := dep.pruneCommand()
	if !strings.Contains(cmd, "tail -n +4") {
		t.Errorf("retention is not 3 entries: %s", cmd)
	}
	if !strings.Contains(cmd, filepath.Base(dep.BinaryPath)) || !strings.Contains(cmd, filepath.Base(dep.AttachPath)) {
		t.Errorf("prune does not exempt the entries in use: %s", cmd)
	}
	// xargs -r is GNU-only and the targets include darwin and freebsd.
	if strings.Contains(cmd, "xargs") {
		t.Errorf("prune must stay portable: %s", cmd)
	}
}

func TestSetupCreatesSessionDetached(t *testing.T) {
	dep := planDeploy(&probe{Home: "/h"}, strings.Repeat("a", 64))
	cmd := dep.setupCommand("/usr/bin/tmux", "main")
	// -d is what makes the session belong to the tmux server daemon rather than
	// to any client, tmuxtogo, or the SSH process tree.
	if !strings.Contains(cmd, "new-session -d -s 'main'") {
		t.Errorf("session must be created detached: %s", cmd)
	}
	if !strings.Contains(cmd, "has-session -t '=main'") {
		t.Errorf("existence check should be exact-match (=name): %s", cmd)
	}
}

func TestAttachScriptKeepsSplitViewAndUTF8(t *testing.T) {
	// Mode 1 IS split-view: a grouped session sharing the base's window list.
	if !strings.Contains(attachScript, "HTTP_TMUXTOGO_SESSION") {
		t.Error("attach script no longer reads the injected session header")
	}
	if !strings.Contains(attachScript, `new-session -d -t "$GROUP" -s "$NAME"`) {
		t.Error("grouped-session attach (mode 1) is missing — split-view would silently mirror regions")
	}
	if !strings.Contains(attachScript, `set-option -t "$NAME" destroy-unattached on`) {
		t.Error("grouped regions must be disposable, armed by name")
	}
	if !strings.Contains(attachScript, "new-session -A -s") {
		t.Error("mode 2 must be atomic attach-or-create")
	}
	// tmux flags the client utf8=0 in a POSIX locale and downgrades every wide
	// glyph it sends to the browser; that is a server->client downgrade no
	// client-side font change can fix.
	if !strings.Contains(attachScript, "C.UTF-8") || strings.Count(attachScript, "tmux -u") < 2 {
		t.Error("the UTF-8 guards (locale exports + tmux -u) are not both present")
	}
	// A native install wants tmux's default socket, not the container's.
	if strings.Contains(attachScript, "/host-tmux/") {
		t.Error("container socket default leaked into the native attach script")
	}
	if strings.Contains(attachScript, "TMUXTOGO_GROUPED") {
		t.Error("the legacy all-grouped mode should be gone")
	}
}

func TestBinaryPlatformSniffing(t *testing.T) {
	// Build a minimal ELF header by hand: aarch64, little endian.
	hdr := make([]byte, 64)
	copy(hdr, []byte{0x7f, 'E', 'L', 'F', 2, 1, 1})
	hdr[16], hdr[17] = 2, 0       // e_type EXEC
	hdr[18], hdr[19] = 0xB7, 0x00 // e_machine aarch64
	dir := t.TempDir()
	p := filepath.Join(dir, "tmuxtogo")
	if err := os.WriteFile(p, hdr, 0o755); err != nil {
		t.Fatal(err)
	}
	got, err := binaryPlatform(p)
	if err != nil {
		t.Fatal(err)
	}
	if got != "linux-arm64" {
		t.Fatalf("sniffed %q", got)
	}
	// A wrong-arch --tmuxtogo-binary is refused locally, before any transfer.
	if err := checkBinaryArch(p, "linux-amd64"); err == nil {
		t.Fatal("expected a refusal for an arm64 binary against an amd64 target")
	} else if !strings.Contains(err.Error(), "arm64") || !strings.Contains(err.Error(), "linux-amd64") {
		t.Errorf("error must name both architectures: %v", err)
	}
	if err := checkBinaryArch(p, "linux-arm64"); err != nil {
		t.Errorf("matching arch refused: %v", err)
	}
	// Something that is not a recognised executable never blocks a deliberate
	// deploy.
	sh := filepath.Join(dir, "wrapper.sh")
	os.WriteFile(sh, []byte("#!/bin/sh\necho hi\n"), 0o755)
	if err := checkBinaryArch(sh, "linux-amd64"); err != nil {
		t.Errorf("unknown format should not be refused: %v", err)
	}
}

func TestConfigPathSanitisesTarget(t *testing.T) {
	got := filepath.Base(configPath(t.TempDir(), "dev@box.example.com"))
	if strings.ContainsAny(got, "@/") {
		t.Errorf("unsafe filename: %s", got)
	}
	if !strings.HasSuffix(got, ".json") {
		t.Errorf("bad suffix: %s", got)
	}
}

func TestTargetConfigReusesStoredValues(t *testing.T) {
	c := &targetConfig{path: filepath.Join(t.TempDir(), "t.json")}
	if _, err := c.ensure(0); err != nil {
		t.Fatal(err)
	}
	first := *c
	if len(c.AuthKey) != 64 {
		t.Errorf("auth key length %d", len(c.AuthKey))
	}
	if err := c.save(); err != nil {
		t.Fatal(err)
	}
	st, err := os.Stat(c.path)
	if err != nil {
		t.Fatal(err)
	}
	if st.Mode().Perm() != 0o600 {
		t.Errorf("config mode %v — the key is shell-equivalent", st.Mode().Perm())
	}
	// A second run must reuse the URL and the key, so an already-open browser
	// tab revives through its own --reconnect loop with its cookie still valid.
	c2 := loadTargetConfigFrom(c.path)
	if _, err := c2.ensure(0); err != nil {
		t.Fatal(err)
	}
	if c2.AuthKey != first.AuthKey || c2.RemotePort != first.RemotePort {
		t.Errorf("ports/key not stable across runs: %+v vs %+v", c2, first)
	}
}

func TestIsPortCollision(t *testing.T) {
	if !IsPortCollision("listen tcp 127.0.0.1:8080: bind: address already in use") {
		t.Error("missed the common form")
	}
	if IsPortCollision("Connection closed by remote host") {
		t.Error("false positive")
	}
}

// The target fetching its own binary is the new default for the release source —
// it saves pushing ~12 MB through the SSH connection. The sha check happens on
// the TARGET, so a truncated or substituted download never reaches the install
// path: the same guarantee the push path gets by verifying before sending.
func TestRemoteFetchCommandVerifiesBeforeInstalling(t *testing.T) {
	p := &probe{Home: "/home/dev", Platform: "linux-amd64", Downloader: "curl"}
	digest := strings.Repeat("a", 63) + "b"
	dep := planDeploy(p, digest)
	rs := &releaseSource{owner: "o", repo: "tmuxtogo", version: "v0.1.0"}

	cmd := dep.fetchCommandFor(rs, p)
	for _, want := range []string{
		"curl -fsSL 'https://github.com/o/tmuxtogo/releases/download/v0.1.0/tmuxtogo-linux-amd64'",
		"sha256sum", "shasum -a 256", // GNU and BSD/macOS
		`if [ "$got" != '` + digest + `' ]`,
		"rm -f", "chmod 755", "mv -f",
	} {
		if !strings.Contains(cmd, want) {
			t.Errorf("remote fetch lacks %q:\n%s", want, cmd)
		}
	}
	// The verification must come before the install, or a bad download lands.
	if strings.Index(cmd, "$got") > strings.Index(cmd, "mv -f") {
		t.Errorf("sha check happens after the install:\n%s", cmd)
	}

	p.Downloader = "wget"
	if !strings.Contains(dep.fetchCommandFor(rs, p), "wget -q -O") {
		t.Error("wget fallback missing")
	}
}

// Reusing a tmuxtogo already on the target must still deploy the attach script —
// that script is ours, and split-view depends on it.
func TestSkipBinaryStillNeedsTheAttachScript(t *testing.T) {
	p := &probe{Home: "/home/dev", Platform: "linux-amd64"}
	dep := planDeploy(p, "")
	dep.SkipBinary = true
	dep.BinaryPath = "/usr/local/bin/tmuxtogo"
	if dep.AttachPath == "" || !strings.HasSuffix(dep.AttachPath, ".sh") {
		t.Errorf("attach script path lost when reusing a binary: %q", dep.AttachPath)
	}
	cmd := remoteCommand(dep, &targetConfig{host: "s"}, "main", "/usr/bin/tmux", &Options{})
	if !strings.Contains(cmd, "'/usr/local/bin/tmuxtogo'") {
		t.Errorf("should exec the reused binary: %s", cmd)
	}
	if !strings.Contains(cmd, dep.AttachPath) {
		t.Errorf("should still run our attach script: %s", cmd)
	}
}

// tmuxtogo's own output goes to a per-port log beside the binary, not back over
// the connection; a non-zero exit (other than the SIGTERM the launcher sends on
// its way out) replays the log's tail on stderr, which is what the supervisor's
// port-collision check reads.
func TestRemoteOutputGoesToALogWhoseTailSurfacesOnFailure(t *testing.T) {
	dep := planDeploy(&probe{Home: "/h"}, strings.Repeat("d", 64))
	cfg := &targetConfig{host: "x", RemotePort: 4242}
	cmd := remoteCommand(dep, cfg, "main", "/usr/bin/tmux", &Options{})
	log := "'/h/.cache/tmuxtogo/logs/tmuxtogo-4242.log'"
	// Private before tmuxtogo writes a line: the redirect alone would create it
	// world-readable under the default umask.
	if !strings.Contains(cmd, "chmod 600 "+log+"; ") || strings.Index(cmd, "chmod 600") > strings.Index(cmd, "2>&1 &") {
		t.Errorf("log must be made 0600 before tmuxtogo starts: %s", cmd)
	}
	if !strings.Contains(cmd, "> "+log+" 2>&1 &") && !strings.Contains(cmd, ">"+log+" 2>&1 &") {
		t.Errorf("tmuxtogo output must go to %s: %s", log, cmd)
	}
	if !strings.Contains(cmd, "[ $ec -eq 143 ] || tail -n 20 "+log+" >&2") {
		t.Errorf("a failed start must replay the log on stderr: %s", cmd)
	}
}

// The console names the exact command (and never a credential), and both modes
// say how the tunnel is kept up.
func TestConsoleSaysWhatRunsAndHowItIsKeptUp(t *testing.T) {
	dep := planDeploy(&probe{Home: "/h"}, strings.Repeat("e", 64))
	cfg := &targetConfig{host: "s3", RemotePort: 4242, AuthKey: testKeyHex}
	cfg.setSession("work")
	got := displayCommand(dep, cfg, &Options{})
	if !strings.HasPrefix(got, dep.BinaryPath+" -w --launcher-auth --unix-socket /h/.cache/tmuxtogo/run/tmuxtogo-4242.sock --url-path /tmux/work@s3/") || !strings.HasSuffix(got, dep.AttachPath) {
		t.Errorf("run line: %s", got)
	}
	if strings.Contains(got, testKeyHex) || strings.Contains(got, "--no-auth") {
		t.Errorf("run line must not carry the key, nor --no-auth: %s", got)
	}
	tl := tunnelLine(1111, "127.0.0.1:4242", "reconnects")
	for _, want := range []string{"127.0.0.1:1111 on this machine", "127.0.0.1:4242 on the target", "its own SSH connection", "every 5s"} {
		if !strings.Contains(tl, want) {
			t.Errorf("tunnel line lacks %q: %s", want, tl)
		}
	}
}

// The saved remote port is the launcher's OWN. A value outside its range that
// the user did not ask for is the leftover of adopt mode once saving the
// adopted instance's port (8090, a container's) — replaced, with a note. A port
// the user asked for with --remote-port is kept, whatever it is.
func TestEnsureRepairsAnAdoptedRemotePortButKeepsAChosenOne(t *testing.T) {
	dir := t.TempDir()

	leftover := &targetConfig{path: filepath.Join(dir, "a.json"), RemotePort: 8090}
	note, err := leftover.ensure(0)
	if err != nil {
		t.Fatal(err)
	}
	if !inRandomRange(leftover.RemotePort) {
		t.Errorf("8090 left over from an adopt must be replaced, got %d", leftover.RemotePort)
	}
	if !strings.Contains(note, "8090") || !strings.Contains(note, fmt.Sprint(leftover.RemotePort)) {
		t.Errorf("the replacement must be reported with both ports: %q", note)
	}

	own := &targetConfig{path: filepath.Join(dir, "b.json"), RemotePort: 41234}
	if note, _ := own.ensure(0); own.RemotePort != 41234 || note != "" {
		t.Errorf("a port the launcher picked must be kept silently: %d %q", own.RemotePort, note)
	}

	chosen := &targetConfig{path: filepath.Join(dir, "c.json")}
	chosen.useRemotePort(8090)
	if note, _ := chosen.ensure(0); chosen.RemotePort != 8090 || note != "" {
		t.Errorf("a --remote-port the user chose must be kept: %d %q", chosen.RemotePort, note)
	}
	chosen.save()
	if again := loadTargetConfigFrom(chosen.path); !again.RemotePortChosen {
		t.Error("the choice must survive a save/load, or the next run would 'repair' it away")
	}
}

// macOS's /bin/bash is 3.2, where set -u calls an empty array unbound: a bare
// "${SOCKARGS[@]}" killed every Mac attach when TMUXTOGO_SOCKET was unset.
func TestAttachScriptSurvivesBash32EmptyArrays(t *testing.T) {
	for i, line := range strings.Split(attachScript, "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), "#") {
			continue
		}
		if strings.Contains(strings.ReplaceAll(line, `${SOCKARGS[@]+"${SOCKARGS[@]}"}`, ""), "SOCKARGS[@]") {
			t.Errorf("attach script line %d expands SOCKARGS unguarded: %s", i+1, line)
		}
	}
}

// After a network switch the old ssh session is unreachable rather than closed,
// so sshd keeps it — and the tmuxtogo in it — alive, holding the port. A restart
// from the SAME launcher run kills that leftover first; a tmuxtogo recorded by
// any other run is never touched.
func TestWrapperReapsOnlyItsOwnRunsLeftover(t *testing.T) {
	if _, err := exec.LookPath("ps"); err != nil {
		t.Skip("needs ps")
	}
	dir := t.TempDir()
	logPath := filepath.Join(dir, "logs", "tmuxtogo-4242.log")
	// Stands in for tmuxtogo: long-lived, and --url-path in its args.
	fake := "sh -c 'sleep 30' fake --url-path /x/"

	pid := strings.TrimSuffix(logPath, ".log") + ".pid"
	start := func(run string) (*exec.Cmd, *os.File) {
		t.Helper()
		b, _ := os.ReadFile(pid)
		before := string(b)
		pr, pw, err := os.Pipe()
		if err != nil {
			t.Fatal(err)
		}
		cmd := exec.Command("/bin/sh", "-c", tieToConnection(fake, logPath, run))
		cmd.Stdin = pr
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		pr.Close()
		// Wait until this start has recorded itself over whatever was there.
		for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(20 * time.Millisecond) {
			if b, _ := os.ReadFile(pid); strings.HasPrefix(string(b), run+" ") && string(b) != before {
				break
			}
			if time.Now().After(deadline) {
				t.Fatalf("run %s never recorded its pid", run)
			}
		}
		return cmd, pw
	}
	exited := func(cmd *exec.Cmd) bool {
		ch := make(chan struct{})
		go func() { _ = cmd.Wait(); close(ch) }()
		select {
		case <-ch:
			return true
		case <-time.After(4 * time.Second):
			return false
		}
	}

	first, keep1 := start("r1")
	defer keep1.Close() // never closed earlier: the orphan's stdin stays open, as sshd's does
	second, keep2 := start("r1")
	defer keep2.Close()
	if !exited(first) {
		t.Fatal("a restart from the same run must kill the tmuxtogo it left behind")
	}

	third, keep3 := start("r2")
	if exited(second) {
		t.Fatal("another run's tmuxtogo must never be touched")
	}
	keep2.Close()
	keep3.Close()
	_ = third
}

// A new split starts on the window the browser chose — in the session it was
// picked through, or a new window — and its grouped session is reaped with the
// connection in every case, the fallback included. Run against a real tmux: one
// server holds the sessions, a second gives each attach a terminal.
func TestAttachScriptStartsASplitOnItsWindow(t *testing.T) {
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("needs tmux")
	}
	dir := t.TempDir()
	sock := filepath.Join(dir, "t.sock")
	outer := filepath.Join(dir, "o.sock")
	script := filepath.Join(dir, "attach.sh")
	if err := os.WriteFile(script, []byte(attachScript), 0o755); err != nil {
		t.Fatal(err)
	}
	run := func(s string, args ...string) string {
		out, err := exec.Command("tmux", append([]string{"-S", s}, args...)...).CombinedOutput()
		if err != nil {
			t.Fatalf("tmux %v: %v %s", args, err, out)
		}
		return strings.TrimSpace(string(out))
	}
	t.Cleanup(func() {
		exec.Command("tmux", "-S", sock, "kill-server").Run()
		exec.Command("tmux", "-S", outer, "kill-server").Run()
	})
	run(sock, "new-session", "-d", "-s", "main", "-x", "80", "-y", "24")
	run(sock, "new-window", "-d", "-t", "main:1")
	run(sock, "new-window", "-d", "-t", "main:2")
	run(sock, "new-session", "-d", "-s", "other")
	run(sock, "new-window", "-d", "-t", "other:1")
	run(sock, "select-window", "-t", "main:0")
	w2 := run(sock, "display-message", "-p", "-t", "main:2", "#{window_id}")
	wo := run(sock, "display-message", "-p", "-t", "other:1", "#{window_id}")
	w0 := run(sock, "display-message", "-p", "-t", "main:0", "#{window_id}")
	windows := func() int { return len(strings.Split(run(sock, "list-windows", "-t", "=main"), "\n")) }

	attach := func(name, win, sess string) {
		env := fmt.Sprintf("env TMUXTOGO_SOCKET=%s TMUXTOGO_SESSION=main HTTP_TMUXTOGO_SESSION=%s HTTP_TMUXTOGO_WINDOW=%s HTTP_TMUXTOGO_WINDOW_SESSION=%s bash %s",
			sock, name, win, sess, script)
		if _, err := exec.Command("tmux", "-S", outer, "new-session", "-d", "-x", "100", "-y", "30", env).CombinedOutput(); err != nil {
			t.Fatal(err)
		}
		deadline := time.Now().Add(5 * time.Second)
		for time.Now().Before(deadline) {
			if exec.Command("tmux", "-S", sock, "has-session", "-t", "="+name).Run() == nil &&
				run(sock, "display-message", "-p", "-t", "="+name+":", "#{session_attached}") != "0" {
				return
			}
			time.Sleep(50 * time.Millisecond)
		}
		t.Fatalf("%s never attached", name)
	}
	active := func(name string) string {
		for _, l := range strings.Split(run(sock, "list-windows", "-t", "="+name, "-F", "#{window_active} #{window_id}"), "\n") {
			if strings.HasPrefix(l, "1 ") {
				return strings.TrimPrefix(l, "1 ")
			}
		}
		return ""
	}
	check := func(name, want, group string) {
		t.Helper()
		if got := active(name); want != "" && got != want {
			t.Errorf("%s starts on %s, want %s", name, got, want)
		}
		if g := run(sock, "display-message", "-p", "-t", "="+name+":", "#{session_group}"); g != group {
			t.Errorf("%s grouped with %q, want %q", name, g, group)
		}
		if d := run(sock, "show-options", "-v", "-t", name, "destroy-unattached"); d != "on" {
			t.Errorf("%s: destroy-unattached %q — it would outlive its connection", name, d)
		}
	}

	attach("web-a", w2, "main")
	check("web-a", w2, "main")
	attach("web-b", wo, "other")
	check("web-b", wo, "other")
	before := windows()
	attach("web-c", "new", "main")
	if windows() != before+1 {
		t.Errorf("a new split with nothing to show should get a new window")
	}
	check("web-c", "", "main")
	if a := active("web-c"); a == w0 || a == w2 {
		t.Errorf("web-c starts on an existing window %s", a)
	}
	attach("web-d", "@999", "main")
	check("web-d", w0, "main")
	if a := active("main"); a != w0 {
		t.Errorf("the base session's window moved to %s", a)
	}

	// A name that is still held — an independent view (web-v-<id>) reconnecting before
	// tmux has reaped the session its previous connection left — is joined, not refused.
	attach("web-v-x", w2, "main")
	attach("web-v-x", "", "")
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) && run(sock, "display-message", "-p", "-t", "=web-v-x:", "#{session_attached}") != "2" {
		time.Sleep(50 * time.Millisecond)
	}
	if n := run(sock, "display-message", "-p", "-t", "=web-v-x:", "#{session_attached}"); n != "2" {
		t.Errorf("a second attach to a held name: %s clients, want 2 (the attach failed)", n)
	}
	check("web-v-x", w2, "main")
}
