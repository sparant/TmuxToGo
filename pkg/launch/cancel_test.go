package launch

// Ending a launch's context abandons its network fetches at once: the
// release's SHA256SUMS, the binary the push fallback downloads, and the
// questions asked of GitHub's API. Each test stands a server in that stalls
// mid-body until the client goes away, cancels, and checks that Run (or the
// fetch) returns promptly, that the server saw the connection close — so no
// goroutine is left reading it — and that nothing partial is left in the
// cache.

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// promptly is how soon after the cancel everything must have ended.
const promptly = time.Second

// stallServer serves a release (or API answer) and stalls one path: it sends
// the start of the body, says so on entered, then waits for the client to go
// away and says so on gone.
type stallServer struct {
	srv     *httptest.Server
	entered chan struct{}
	gone    chan struct{}
}

func newStallServer(t *testing.T, stall string, serve func(w http.ResponseWriter, r *http.Request), head []byte, length int) *stallServer {
	t.Helper()
	s := &stallServer{entered: make(chan struct{}, 1), gone: make(chan struct{}, 1)}
	release := make(chan struct{}) // ends a handler the client never left
	s.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, stall) {
			serve(w, r)
			return
		}
		w.Header().Set("Content-Length", fmt.Sprint(length))
		w.Write(head)
		w.(http.Flusher).Flush()
		s.entered <- struct{}{}
		select {
		case <-r.Context().Done():
			s.gone <- struct{}{}
		case <-release:
		}
	}))
	t.Cleanup(s.srv.Close)
	t.Cleanup(func() { close(release) }) // before Close, which waits for handlers
	return s
}

func (s *stallServer) waitEntered(t *testing.T) {
	t.Helper()
	select {
	case <-s.entered:
	case <-time.After(10 * time.Second):
		t.Fatal("the stalled request never arrived")
	}
}

// cancelRun cancels r and returns Run's error and how long it took to return.
func cancelRun(t *testing.T, r *fakeRun) (error, time.Duration) {
	t.Helper()
	start := time.Now()
	r.cancel()
	select {
	case err := <-r.done:
		r.done <- err // for the cleanup
		return err, time.Since(start)
	case <-time.After(promptly):
		t.Fatalf("Run did not return within %v of the cancel", promptly)
		return nil, 0
	}
}

func (s *stallServer) wantGone(t *testing.T) {
	t.Helper()
	select {
	case <-s.gone:
	case <-time.After(promptly):
		t.Errorf("the server did not see the request end within %v of the cancel: it is still being read", promptly)
	}
}

// cacheFiles lists the regular files under dir, relative to it.
func cacheFiles(t *testing.T, dir string) map[string][]byte {
	t.Helper()
	got := map[string][]byte{}
	filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		b, _ := os.ReadFile(p)
		rel, _ := filepath.Rel(dir, p)
		got[rel] = b
		return nil
	})
	return got
}

// wantCancelled: a cancelled launch returns an error, as a cancelled setup
// step always has, and that error is the context's.
func wantCancelled(t *testing.T, err error) {
	t.Helper()
	if err == nil || !errors.Is(err, context.Canceled) {
		t.Errorf("Run returned %v, want an error wrapping context.Canceled", err)
	}
}

func TestCancelDuringTheChecksumFetch(t *testing.T) {
	withGlobals(t, "v0.3.0", "v9.9.9", "")
	sums := strings.Repeat("a", 64) + "  tmuxtogo-linux-amd64\n"
	s := newStallServer(t, "/SHA256SUMS", func(w http.ResponseWriter, r *http.Request) {
		http.NotFound(w, r)
	}, []byte(sums[:20]), len(sums))

	f := newFakeTarget(t, probeNothingRunning)
	r := startFakeRun(t, f, Env{ReleaseURL: s.srv.URL})
	s.waitEntered(t)
	err, took := cancelRun(t, r)
	t.Logf("Run returned %v after the cancel: %v", took, err)
	wantCancelled(t, err)
	s.wantGone(t)
	if got := cacheFiles(t, r.env.CacheDir); len(got) != 0 {
		t.Errorf("a cancelled checksum fetch left files in the cache: %v", keysOf(got))
	}
	if len(f.pushed) != 0 {
		t.Errorf("nothing may be installed: %v", keys(f.pushed))
	}
}

func TestCancelDuringTheBinaryDownload(t *testing.T) {
	withGlobals(t, "v0.3.0", "v9.9.9", "")
	const size = 12 << 20
	binary := make([]byte, size)
	sum := sha256.Sum256(binary)
	sums := hex.EncodeToString(sum[:]) + "  tmuxtogo-linux-amd64\n"
	s := newStallServer(t, "/tmuxtogo-linux-amd64", func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/SHA256SUMS") {
			w.Write([]byte(sums))
			return
		}
		http.NotFound(w, r)
	}, binary[:1<<20], size)

	// No downloader on the target: this machine downloads the binary and
	// pushes it.
	f := newFakeTarget(t, probeNothingRunning)
	r := startFakeRun(t, f, Env{ReleaseURL: s.srv.URL})
	s.waitEntered(t)
	err, took := cancelRun(t, r)
	t.Logf("Run returned %v after the cancel: %v", took, err)
	wantCancelled(t, err)
	s.wantGone(t)
	got := cacheFiles(t, r.env.CacheDir)
	if string(got[filepath.Join("v9.9.9", "SHA256SUMS")]) != sums || len(got) != 1 {
		t.Errorf("the cache should hold the complete SHA256SUMS and nothing else, has %v", keysOf(got))
	}
	if len(f.pushed) != 0 {
		t.Errorf("nothing may be installed: %v", keys(f.pushed))
	}
}

// The update check's request ends with the launch's context, not only at its
// own deadline (updateWait).
func TestCancelDuringTheUpdateCheck(t *testing.T) {
	withGlobals(t, "v0.3.0", "v0.3.0", "")
	body := `{"tag_name":"v0.4.0","published_at":"2026-11-02T10:00:00Z"}`
	s := newStallServer(t, "/releases/latest", http.NotFound, []byte(body[:10]), len(body))

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	cache := t.TempDir()
	notice := startUpdateCheck(ctx, &Options{}, Env{CacheDir: cache, ReleaseAPI: s.srv.URL})
	s.waitEntered(t)
	start := time.Now()
	cancel()
	s.wantGone(t)
	if got := notice(); got != nil {
		t.Errorf("a cancelled check said %q", got)
	}
	if took := time.Since(start); took > promptly {
		t.Errorf("the notice took %v after the cancel", took)
	}
	if got := cacheFiles(t, cache); len(got) != 0 {
		t.Errorf("a cancelled check cached %v", keysOf(got))
	}
}

// So does the question of when an adopted build's release was published.
func TestCancelDuringTheReleaseDateQuestion(t *testing.T) {
	withGlobals(t, "v0.3.0", "v0.3.0", "")
	body := `{"tag_name":"v0.2.0","published_at":"2026-09-30T10:00:00Z"}`
	s := newStallServer(t, "/releases/tags/v0.2.0", http.NotFound, []byte(body[:10]), len(body))

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	cache := t.TempDir()
	done := make(chan time.Time, 1)
	go func() { done <- releaseDate(ctx, Env{CacheDir: cache, ReleaseAPI: s.srv.URL}, "v0.2.0") }()
	s.waitEntered(t)
	cancel()
	select {
	case got := <-done:
		if !got.IsZero() {
			t.Errorf("a cancelled question answered %v", got)
		}
	case <-time.After(promptly):
		t.Fatalf("releaseDate did not return within %v of the cancel", promptly)
	}
	s.wantGone(t)
	if got := cacheFiles(t, cache); len(got) != 0 {
		t.Errorf("a cancelled question cached %v", keysOf(got))
	}
}

// A download that arrives with the wrong checksum is handed back for the
// caller's diagnosis but never enters the cache, so the next run fetches it
// afresh instead of reusing bad bytes.
func TestAMismatchedDownloadIsNotCached(t *testing.T) {
	good, bad := []byte("the real tmuxtogo"), []byte("something else")
	sum := sha256.Sum256(good)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/SHA256SUMS"):
			fmt.Fprintf(w, "%s  tmuxtogo-linux-amd64\n", hex.EncodeToString(sum[:]))
		case strings.HasSuffix(r.URL.Path, "/tmuxtogo-linux-amd64"):
			w.Write(bad)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	cache := t.TempDir()
	rs := &releaseSource{owner: "o", repo: "tmuxtogo", version: "v1", cacheDir: filepath.Join(cache, "v1"), client: srv.Client(), urlBase: srv.URL}
	ctx := context.Background()
	if _, err := rs.Digest(ctx, "linux-amd64"); err != nil {
		t.Fatal(err)
	}
	rc, err := rs.Open(ctx, "linux-amd64")
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(rc)
	rc.Close()
	if string(b) != string(bad) {
		t.Errorf("Open = %q, want the bytes that arrived", b)
	}
	if got := cacheFiles(t, cache); len(got) != 1 || got[filepath.Join("v1", "SHA256SUMS")] == nil {
		t.Errorf("only SHA256SUMS may be cached, have %v", keysOf(got))
	}
}

func keysOf(m map[string][]byte) []string {
	var out []string
	for k := range m {
		out = append(out, k)
	}
	return out
}
