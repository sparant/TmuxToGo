package launch

// The bundled source — tmuxtogo builds shipped inside a front-end (the iPhone
// app's developer builds), so a target with no tmuxtogo gets the build the
// front-end was made with rather than the last release.
//
// The release (v0.5.0 when this was written) predates most of what the app needs
// from the page (the host bridge's later features); a developer build of the app
// installing it on a fresh server tested nothing current. The app's build
// cross-compiles tmuxtogo from the same commit its launcher was exported from and
// ships the results, gzipped, beside a manifest:
//
//	<dir>/manifest.json
//	<dir>/tmuxtogo-linux-amd64.gz …
//
// manifest.json: {"commit", "version", "built", "files": {"linux-amd64":
// {"file", "sha256", "size", "gzsize"}}}; sha256 and size are of the binary
// itself, so the content-addressed install path and every check downstream are
// the same as for any other source. A target whose platform has no bundled
// build falls back to the release (resolveSource), as does a bundle that cannot
// be read: the front-end's bundle is a convenience, never a reason not to
// connect.

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"
)

// bundleManifestName is the manifest's file name in a bundle directory.
const bundleManifestName = "manifest.json"

type bundleManifest struct {
	Commit  string                `json:"commit"`
	Version string                `json:"version"`
	Built   string                `json:"built"` // RFC 3339
	Files   map[string]bundleFile `json:"files"` // by platform, e.g. "linux-amd64"
}

type bundleFile struct {
	File   string `json:"file"`
	SHA256 string `json:"sha256"` // of the binary, not of the .gz
	Size   int64  `json:"size"`
	GzSize int64  `json:"gzsize"`
}

type bundleSource struct {
	dir string
	m   bundleManifest
}

// loadBundle reads a bundle directory's manifest.
func loadBundle(dir string) (*bundleSource, error) {
	b, err := os.ReadFile(filepath.Join(dir, bundleManifestName))
	if err != nil {
		return nil, err
	}
	var m bundleManifest
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, fmt.Errorf("%s: %v", bundleManifestName, err)
	}
	if m.Commit == "" || len(m.Files) == 0 {
		return nil, fmt.Errorf("%s names no commit or no builds", bundleManifestName)
	}
	return &bundleSource{dir: dir, m: m}, nil
}

// has reports a bundled build for platform whose file is there.
func (b *bundleSource) has(platform string) bool {
	f, ok := b.m.Files[platform]
	if !ok || f.File == "" || len(f.SHA256) != 64 {
		return false
	}
	_, err := os.Stat(filepath.Join(b.dir, f.File))
	return err == nil
}

func (b *bundleSource) Kind() string { return "bundled" }

func (b *bundleSource) Location(platform string) string {
	return filepath.Join(b.dir, b.m.Files[platform].File)
}

func (b *bundleSource) Digest(_ context.Context, platform string) (string, error) {
	if !b.has(platform) {
		return "", fmt.Errorf("no bundled tmuxtogo for %s", platform)
	}
	return b.m.Files[platform].SHA256, nil
}

// Open decompresses the bundled build. The deploy hashes what it reads and
// refuses anything that does not match the manifest, before sending a byte.
func (b *bundleSource) Open(_ context.Context, platform string) (io.ReadCloser, error) {
	f, err := os.Open(b.Location(platform))
	if err != nil {
		return nil, err
	}
	z, err := gzip.NewReader(f)
	if err != nil {
		f.Close()
		return nil, fmt.Errorf("%s: %v", b.Location(platform), err)
	}
	return gzipFile{z, f}, nil
}

type gzipFile struct {
	*gzip.Reader
	f *os.File
}

func (g gzipFile) Close() error {
	g.Reader.Close()
	return g.f.Close()
}

func (b *bundleSource) BuiltAt(string) (time.Time, bool) {
	t, err := time.Parse(time.RFC3339, b.m.Built)
	return t, err == nil
}

// describe is the one line the launcher log gets about the bundled build it is
// about to install: "the build bundled with this app: v0.5.0-212-gabc1234
// (abc1234), linux-amd64, 9.8 MB".
func (b *bundleSource) describe(platform string) string {
	f := b.m.Files[platform]
	name := b.m.Version
	if name == "" {
		name = b.m.Commit
	} else if b.m.Commit != "" {
		name += " (" + short12(b.m.Commit) + ")"
	}
	return fmt.Sprintf("the build bundled with this app: %s, %s, %.1f MB", name, platform, float64(f.Size)/1e6)
}

// sameCommit reports whether a running tmuxtogo is this bundle's build.
func (b *bundleSource) sameCommit(running buildID) bool {
	c, r := b.m.Commit, running.Commit
	if c == "" || r == "" {
		return false
	}
	n := min(len(c), len(r))
	return n >= 7 && c[:n] == r[:n]
}
