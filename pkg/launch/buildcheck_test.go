package launch

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// The build note of an adopted tmuxtogo needs the release's checksums, which
// come from GitHub when they are not cached yet: on a phone's first connect
// after an install that was 1.2 s between the "login:" line and "run:",
// unlogged (20261222-230957-iphone-reconnect-auto.log). The fetch now runs
// alongside the connection: the tunnel is up and the instance opened while
// it is still held, and a timing line says what it cost once it ends.
func TestAdoptDoesNotWaitForTheBuildCheck(t *testing.T) {
	withGlobals(t, "v0.3.0", "v0.3.0", "")
	held := make(chan struct{})
	entered := make(chan struct{}, 1)
	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/SHA256SUMS") {
			select {
			case entered <- struct{}{}:
			default:
			}
			select {
			case <-held:
			case <-r.Context().Done():
				return
			}
			w.Write([]byte(strings.Repeat("a", 64) + "  tmuxtogo-linux-amd64\n"))
			return
		}
		http.NotFound(w, r)
	}))
	t.Cleanup(gh.Close)
	t.Cleanup(func() {
		select {
		case <-held:
		default:
			close(held)
		}
	})

	f := newFakeTarget(t, probeOneRunning)
	r := startFakeRun(t, f, Env{ReleaseURL: gh.URL})
	select {
	case <-entered:
	case <-waitTimeout():
		t.Fatal("the build check never asked for the checksums")
	}
	// Held: the connection goes on without it.
	r.waitFor(t, "the instance opened while the checksums are held", func() bool { return r.ui.shown() == 1 })
	out := r.ui.out.String()
	if !strings.Contains(out, "run: nothing started") {
		t.Fatalf("console:\n%s", out)
	}
	if strings.Contains(out, "build check:") {
		t.Fatalf("the build check cannot have ended while its fetch is held:\n%s", out)
	}
	close(held)
	r.waitFor(t, "the build check's timing line", func() bool {
		return strings.Contains(r.ui.out.String(), "ms alongside the connection (checksums ")
	})
	if err := r.stop(t); err != nil {
		t.Fatalf("Run: %v", err)
	}
}
