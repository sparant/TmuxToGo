package webtty

import (
	"fmt"
	"testing"
	"time"

	"tmuxtogo/pkg/tmux"
)

// capRingCtrl records the captures' ring ops and prunes.
type capRingCtrl struct {
	ringCtrl
	pruned chan string
}

func (c *capRingCtrl) PinCapture(n string) error   { c.ops = append(c.ops, "capPin "+n); return nil }
func (c *capRingCtrl) UnpinCapture(n string) error { c.ops = append(c.ops, "capUnpin "+n); return nil }
func (c *capRingCtrl) SetCapSize(n int) error {
	c.ops = append(c.ops, fmt.Sprintf("capSize %d", n))
	return nil
}
func (c *capRingCtrl) PruneCaptures(made string) ([]string, error) {
	c.pruned <- made
	return nil, nil
}

func TestCaptureRingActionsReachTheController(t *testing.T) {
	cases := []struct{ body, op string }{
		{`{"token":1,"op":"capPin","name":"tmuxtogo-cap-w1-1000000000000-a"}`, "capPin tmuxtogo-cap-w1-1000000000000-a"},
		{`{"token":2,"op":"capUnpin","name":"tmuxtogo-cap-w1-1000000000000-a"}`, "capUnpin tmuxtogo-cap-w1-1000000000000-a"},
		{`{"token":3,"op":"capSize","size":7}`, "capSize 7"},
	}
	for _, tc := range cases {
		m := &recordMaster{}
		wt, _ := New(m, nil)
		c := &capRingCtrl{}
		wt.SetTmuxController(c)
		if err := wt.handleTmuxMessage(TmuxBufferAction, []byte(tc.body)); err != nil {
			t.Fatal(err)
		}
		if len(c.ops) != 1 || c.ops[0] != tc.op {
			t.Errorf("%s: ops %v, want %q", tc.body, c.ops, tc.op)
		}
	}
	// Without the ring (an old controller) the op fails plainly.
	_, reply := ringAction(t, `{"token":4,"op":"capPin","name":"x"}`)
	if reply["error"] != "capture ring unavailable" {
		t.Fatalf("reply %v", reply)
	}
}

// storeCapture is a capture provider whose stored read always succeeds.
type storeCapture struct{ countingCapture }

func (s *storeCapture) ReaderSnapshotStored(w, p, name string) (tmux.ReaderShot, error) {
	return tmux.ReaderShot{Text: "x\n"}, nil
}
func (s *storeCapture) ReaderRestore(string) (tmux.ReaderShot, error) { return tmux.ReaderShot{}, nil }

// A capture kept in tmux is followed by one prune, on the server, naming it.
func TestStoredCaptureIsPrunedByTheServer(t *testing.T) {
	m := &recordMaster{}
	wt, _ := New(m, nil, WithPermitWrite())
	c := &capRingCtrl{pruned: make(chan string, 1)}
	wt.SetTmuxController(c)
	wt.SetCaptureProvider(&storeCapture{})
	name := "tmuxtogo-cap-w3-1000000000000-a"
	if err := wt.handleReaderRequest([]byte(`{"windowId":"@3","token":1,"text":true,"store":"` + name + `"}`)); err != nil {
		t.Fatal(err)
	}
	select {
	case got := <-c.pruned:
		if got != name {
			t.Fatalf("pruned for %q, want %q", got, name)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("no prune after a stored capture")
	}
}
