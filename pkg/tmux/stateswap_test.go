package tmux

import (
	"fmt"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func casServer(t *testing.T) (socket string, open func() *Controller) {
	t.Helper()
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("tmux not installed")
	}
	socket = filepath.Join(t.TempDir(), "cas.sock")
	if _, err := runTmuxOn(socket, "new-session", "-d", "-s", "cas"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { runTmuxOn(socket, "kill-server") })
	return socket, func() *Controller {
		c, err := NewController("cas", socket, false, "")
		if err != nil {
			t.Fatal(err)
		}
		return c
	}
}

// The values are compared and copied as they are: nothing in them is expanded, in a
// POSIX locale too, up to the size a plain set-option carries.
func TestLiveCompareAndSetKeepsValuesExact(t *testing.T) {
	t.Setenv("LANG", "C")
	t.Setenv("LC_ALL", "C")
	t.Setenv("LC_CTYPE", "C")
	socket, open := casServer(t)
	c := open()
	const opt = "@ttg_state_desktop-default"
	values := []string{
		`{"n":"#{pane_id} #(date) #[fg=red] %H ## , } #{@x} $HOME ~ \\ '\"","rev":1}`,
		"{\"n\":\"café ◍ \U0001F600\",\"rev\":2}",
		`ends in a semicolon;`,
		`{"n":"` + strings.Repeat("x", 15000) + `","rev":3}`,
		`{"rev":4}`,
	}
	old := ""
	for _, v := range values {
		if won, err := c.CompareAndSetGlobalOption(opt, old+"x", v); err != nil || won {
			t.Fatalf("a wrong old value won (%v, %v) for %.40q", won, err, v)
		}
		if won, err := c.CompareAndSetGlobalOption(opt, old, v); err != nil || !won {
			t.Fatalf("swap to %.40q: %v, %v", v, won, err)
		}
		got, err := c.ExactGlobalOption(opt)
		if err != nil || got != v {
			t.Fatalf("stored %.80q (%v), want %.80q", got, err, v)
		}
		old = v
	}
	all, err := runTmuxOn(socket, "show-options", "-g")
	if err != nil || strings.Contains(all, scratchPrefix) {
		t.Fatalf("scratch options left behind (%v)", err)
	}
}

// Two tmuxtogo processes on one tmux server have nothing in common but the server:
// controllers with no shared lock, each tmux invocation a client of its own. Every
// one adds one to the stored number until it has won `each` times; a swap that was
// not atomic would let two win on the same value and the total fall short.
func TestLiveCompareAndSetIsAtomicAcrossClients(t *testing.T) {
	_, open := casServer(t)
	const writers, each = 6, 25
	const opt = "@ttg_common_state"
	var wg sync.WaitGroup
	var mu sync.Mutex
	lost := 0
	for w := 0; w < writers; w++ {
		c := open()
		wg.Add(1)
		go func() {
			defer wg.Done()
			for n := 0; n < each; {
				cur, err := c.ExactGlobalOption(opt)
				if err != nil {
					t.Error(err)
					return
				}
				var v int
				fmt.Sscan(cur, &v)
				won, err := c.CompareAndSetGlobalOption(opt, cur, fmt.Sprint(v+1))
				if err != nil {
					t.Error(err)
					return
				}
				if won {
					n++
				} else {
					mu.Lock()
					lost++
					mu.Unlock()
				}
			}
		}()
	}
	wg.Wait()
	got, _ := open().ExactGlobalOption(opt)
	if got != fmt.Sprint(writers*each) {
		t.Fatalf("stored %s after %d won swaps (%d lost)", got, writers*each, lost)
	}
	t.Logf("%d swaps lost to another client", lost)
}
