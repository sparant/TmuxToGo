package launch

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// writeBundle makes a bundle directory with a build for each platform given.
func writeBundle(t *testing.T, builds map[string][]byte) string {
	t.Helper()
	dir := t.TempDir()
	m := bundleManifest{Commit: "abc1234def5678", Version: "v0.5.0-212-gabc1234", Built: "2026-11-17T20:00:00Z", Files: map[string]bundleFile{}}
	for plat, bin := range builds {
		var gz bytes.Buffer
		w, _ := gzip.NewWriterLevel(&gz, gzip.BestCompression)
		w.Write(bin)
		w.Close()
		name := "tmuxtogo-" + plat + ".gz"
		if err := os.WriteFile(filepath.Join(dir, name), gz.Bytes(), 0o644); err != nil {
			t.Fatal(err)
		}
		sum := sha256.Sum256(bin)
		m.Files[plat] = bundleFile{File: name, SHA256: hex.EncodeToString(sum[:]), Size: int64(len(bin)), GzSize: int64(gz.Len())}
	}
	b, _ := json.Marshal(m)
	if err := os.WriteFile(filepath.Join(dir, bundleManifestName), b, 0o644); err != nil {
		t.Fatal(err)
	}
	return dir
}

// A target with no tmuxtogo gets the build bundled with the front-end, not the
// release: unpacked, under its content-addressed name, and the log says which.
func TestBundledBuildIsInstalledOnATargetWithoutTmuxToGo(t *testing.T) {
	bin := bytes.Repeat([]byte("tmuxtogo for linux-amd64 "), 1000)
	dir := writeBundle(t, map[string][]byte{"linux-amd64": bin, "darwin-arm64": []byte("mac")})
	f := newFakeTarget(t, probeNothingRunning)
	r := startFakeRun(t, f, Env{}, "--tmuxtogo-bundle", dir)
	r.waitFor(t, "the sign-in", func() bool { return r.ui.shown() == 1 })
	sum := sha256.Sum256(bin)
	want := path.Join("/home/dev/.cache/tmuxtogo", "tmuxtogo-"+hex.EncodeToString(sum[:])[:12])
	f.mu.Lock()
	got, ok := f.pushed[want]
	f.mu.Unlock()
	if !ok || !bytes.Equal(got, bin) {
		t.Fatalf("pushed %v; want the unpacked build at %s", keys(f.pushed), want)
	}
	out := r.ui.out.String()
	if !strings.Contains(out, "installing the build bundled with this app: v0.5.0-212-gabc1234 (abc1234def56), linux-amd64, 0.0 MB") {
		t.Errorf("the log must say which build and why:\n%s", out)
	}
	if !strings.Contains(out, "source: bundled ") {
		t.Errorf("no source line for the bundled build:\n%s", out)
	}
}

// No bundled build for the target's platform, or a bundle that cannot be read:
// the release, and the log says why.
func TestBundleFallsBackToTheRelease(t *testing.T) {
	dir := writeBundle(t, map[string][]byte{"linux-amd64": []byte("x")})
	owner, name := RepoOwner, RepoName
	RepoOwner, RepoName = "sparant", "tmuxtogo"
	t.Cleanup(func() { RepoOwner, RepoName = owner, name })
	o := &Options{tmuxToGoBundle: dir, tmuxToGoVersion: "v0.5.0", platformHint: "linux-arm"}
	src, why, err := resolveSource(o, func(string) string { return "" }, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := src.(*releaseSource); !ok || !strings.Contains(why, "no bundled build for linux-arm in this app") {
		t.Fatalf("got %T (%s); want the release for a platform the bundle lacks", src, why)
	}
	o.platformHint = "linux-amd64"
	if src, _, _ := resolveSource(o, func(string) string { return "" }, t.TempDir()); src.Kind() != "bundled" {
		t.Fatalf("got %s for a platform the bundle has", src.Kind())
	}
	o.tmuxToGoBundle = t.TempDir() // no manifest
	src, why, err = resolveSource(o, func(string) string { return "" }, t.TempDir())
	if _, ok := src.(*releaseSource); err != nil || !ok || !strings.Contains(why, "cannot be read") {
		t.Fatalf("got %T %q %v for an unreadable bundle", src, why, err)
	}
	// An explicit source still wins over the bundle.
	o.tmuxToGoBundle, o.tmuxToGoSource = dir, t.TempDir()
	if src, _, _ := resolveSource(o, func(string) string { return "" }, t.TempDir()); src.Kind() != "local" {
		t.Fatalf("--tmuxtogo-source must win over the bundle, got %s", src.Kind())
	}
}

// A tmuxtogo the user started is adopted as it is: the bundle is never pushed
// over it.
func TestBundleLeavesAnAdoptedInstanceAlone(t *testing.T) {
	dir := writeBundle(t, map[string][]byte{"linux-amd64": []byte("bundled")})
	f := newFakeTarget(t, probeOneRunning)
	r := startFakeRun(t, f, Env{}, "--tmuxtogo-bundle", dir)
	r.waitFor(t, "adopting", func() bool { return strings.Contains(r.ui.out.String(), "adopting tmuxtogo pid 4242") })
	r.waitFor(t, "ready", func() bool { return r.states.count(StateReady) > 0 })
	f.mu.Lock()
	n := len(f.pushed)
	f.mu.Unlock()
	if n != 0 {
		t.Fatalf("pushed %v to a target whose tmuxtogo was adopted", keys(f.pushed))
	}
	if !strings.Contains(r.ui.out.String(), "the build bundled with this app") {
		t.Errorf("the running build is compared with the bundled one:\n%s", r.ui.out.String())
	}
}

// A tmuxtogo on the target's PATH is used only when it is the bundled build.
func TestBundleReplacesTheReleaseAsWhatIsWanted(t *testing.T) {
	dir := writeBundle(t, map[string][]byte{"linux-amd64": []byte("bundled")})
	onPath := probeNothingRunning + "TTGL_TMUXTOGO=/usr/local/bin/tmuxtogo\nTTGL_TMUXTOGOVER=tmuxtogo version v0.5.0\n"
	f := newFakeTarget(t, onPath)
	r := startFakeRun(t, f, Env{}, "--tmuxtogo-bundle", dir, "--tmuxtogo-version", "v0.5.0")
	r.waitFor(t, "the sign-in", func() bool { return r.ui.shown() == 1 })
	if strings.Contains(r.ui.out.String(), "using the tmuxtogo already on") {
		t.Fatalf("the release on PATH was used instead of the bundled build:\n%s", r.ui.out.String())
	}
	if f.pushedCount() != 2 {
		t.Fatalf("pushed %v; want the bundled build and the attach script", keys(f.pushed))
	}
}

// A bundled file that does not match its manifest is refused before a byte is sent.
func TestBundleThatDoesNotMatchItsManifestIsRefused(t *testing.T) {
	dir := writeBundle(t, map[string][]byte{"linux-amd64": []byte("bundled")})
	var gz bytes.Buffer
	w := gzip.NewWriter(&gz)
	w.Write([]byte("something else"))
	w.Close()
	os.WriteFile(filepath.Join(dir, "tmuxtogo-linux-amd64.gz"), gz.Bytes(), 0o644)
	f := newFakeTarget(t, probeNothingRunning)
	r := startFakeRun(t, f, Env{}, "--tmuxtogo-bundle", dir)
	select {
	case err := <-r.done:
		r.done <- err
		if err == nil || !strings.Contains(err.Error(), "does not match its manifest") {
			t.Fatalf("err %v", err)
		}
	case <-waitTimeout():
		t.Fatal("no error")
	}
	if f.pushedCount() != 0 {
		t.Fatalf("pushed %v", keys(f.pushed))
	}
}

// The target hashes what arrived and installs only a copy that matches.
func TestPushIsVerifiedOnTheTarget(t *testing.T) {
	blob := []byte("the whole binary")
	sum := sha256.Sum256(blob)
	digest := hex.EncodeToString(sum[:])
	dir := t.TempDir()
	dest := filepath.Join(dir, "cache", "tmuxtogo-"+digest[:12])
	run := func(stdin []byte) error {
		cmd := exec.Command("/bin/sh", "-c", pushCommand(dest, "755", digest))
		cmd.Stdin = bytes.NewReader(stdin)
		out, err := cmd.CombinedOutput()
		if err != nil && !strings.Contains(string(out), "sha256 mismatch after transfer") {
			t.Errorf("unexpected failure: %v %s", err, out)
		}
		return err
	}
	if err := run(blob[:5]); err == nil {
		t.Fatal("a truncated transfer was installed")
	}
	if _, err := os.Stat(dest); err == nil {
		t.Fatal("the truncated copy reached the install path")
	}
	if left, _ := filepath.Glob(filepath.Join(dir, "cache", ".tmp-*")); len(left) != 0 {
		t.Fatalf("temp files left: %v", left)
	}
	if err := run(blob); err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(dest); !bytes.Equal(got, blob) {
		t.Fatalf("installed %q", got)
	}
}

func (f *fakeTarget) pushedCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.pushed)
}

func waitTimeout() <-chan time.Time { return time.After(10 * time.Second) }

// The fallback's log line, end to end: a target the bundle has no build for.
func TestBundleFallbackSaysSoInTheLog(t *testing.T) {
	dir := writeBundle(t, map[string][]byte{"darwin-arm64": []byte("mac")})
	owner, name := RepoOwner, RepoName
	RepoOwner, RepoName = "sparant", "tmuxtogo"
	t.Cleanup(func() { RepoOwner, RepoName = owner, name })
	f := newFakeTarget(t, probeNothingRunning)
	r := startFakeRun(t, f, Env{ReleaseURL: "http://127.0.0.1:1"}, "--tmuxtogo-bundle", dir, "--tmuxtogo-version", "v0.5.0")
	r.waitFor(t, "the fallback line", func() bool {
		return strings.Contains(r.ui.out.String(), "no bundled build for linux-amd64 in this app: downloading tmuxtogo v0.5.0 from GitHub")
	})
}
