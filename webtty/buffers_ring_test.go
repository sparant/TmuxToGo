package webtty

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"testing"

	"tmuxtogo/pkg/tmux"
)

// ringCtrl records the ring ops the buffer action handler dispatches.
type ringCtrl struct {
	failCtrl
	ops []string
}

func (c *ringCtrl) ListBuffers() ([]tmux.BufferRef, error)   { return nil, nil }
func (c *ringCtrl) ReadBuffer(string) (string, error)        { return "", nil }
func (c *ringCtrl) SetBuffer(string) (tmux.BufferRef, error) { return tmux.BufferRef{}, nil }
func (c *ringCtrl) DeleteBuffer(string) error                { return nil }
func (c *ringCtrl) SetSlot(slot int, text string, next int) (tmux.BufferRef, error) {
	c.ops = append(c.ops, fmt.Sprintf("setSlot %d %q %d", slot, text, next))
	return tmux.BufferRef{Name: tmux.SlotBufferName(slot), Created: 7, Size: len(text)}, nil
}
func (c *ringCtrl) ClearSlot(slot int) error {
	c.ops = append(c.ops, fmt.Sprintf("clearSlot %d", slot))
	return nil
}
func (c *ringCtrl) ClearRing() error { c.ops = append(c.ops, "clearRing"); return nil }
func (c *ringCtrl) SetNext(slot int) error {
	c.ops = append(c.ops, fmt.Sprintf("setNext %d", slot))
	return nil
}
func (c *ringCtrl) SetSize(n int) error {
	c.ops = append(c.ops, fmt.Sprintf("setSize %d", n))
	return nil
}
func (c *ringCtrl) PinSlot(slot int, id string) (tmux.BufferRef, error) {
	c.ops = append(c.ops, fmt.Sprintf("pin %d %s", slot, id))
	return tmux.BufferRef{Name: tmux.PinPrefix + id, Created: 9, Size: 1}, nil
}
func (c *ringCtrl) Unpin(id string) error { c.ops = append(c.ops, "unpin "+id); return nil }
func (c *ringCtrl) ClearPinned() error    { c.ops = append(c.ops, "clearPinned"); return nil }
func (c *ringCtrl) OrderPins(ids []string) error {
	c.ops = append(c.ops, fmt.Sprintf("orderPins %v", ids))
	return nil
}

func ringAction(t *testing.T, body string) (*ringCtrl, map[string]any) {
	t.Helper()
	m := &recordMaster{}
	wt, err := New(m, nil)
	if err != nil {
		t.Fatal(err)
	}
	c := &ringCtrl{}
	wt.SetTmuxController(c)
	if err := wt.handleTmuxMessage(TmuxBufferAction, []byte(body)); err != nil {
		t.Fatal(err)
	}
	for _, f := range m.sent() {
		// The reply frame: a type byte then JSON (it may be framed; find the '{').
		for i, b := range f {
			if b == '{' {
				var out map[string]any
				if json.Unmarshal(f[i:], &out) == nil {
					if _, ok := out["token"]; ok {
						return c, out
					}
				}
				break
			}
		}
	}
	t.Fatalf("no TmuxBuffers reply in %d frames", len(m.sent()))
	return nil, nil
}

func TestRingActionsReachTheController(t *testing.T) {
	data := base64.StdEncoding.EncodeToString([]byte("hi"))
	cases := []struct{ body, op string }{
		{`{"token":1,"op":"setSlot","slot":3,"data":"` + data + `","next":4}`, `setSlot 3 "hi" 4`},
		{`{"token":2,"op":"clearSlot","slot":2}`, "clearSlot 2"},
		{`{"token":3,"op":"clearRing"}`, "clearRing"},
		{`{"token":4,"op":"setNext","slot":6}`, "setNext 6"},
		{`{"token":5,"op":"setSize","size":20}`, "setSize 20"},
		{`{"token":6,"op":"pin","slot":1,"id":"abc"}`, "pin 1 abc"},
		{`{"token":7,"op":"unpin","id":"abc"}`, "unpin abc"},
		{`{"token":8,"op":"clearPinned"}`, "clearPinned"},
		{`{"token":9,"op":"orderPins","ids":["b","a"]}`, "orderPins [b a]"},
	}
	for _, tc := range cases {
		c, reply := ringAction(t, tc.body)
		if len(c.ops) != 1 || c.ops[0] != tc.op {
			t.Errorf("%s: ops = %v, want %q", tc.body, c.ops, tc.op)
		}
		if e, _ := reply["error"].(string); e != "" {
			t.Errorf("%s: error %q", tc.body, e)
		}
	}
}

func TestRingActionReplyNamesTheBufferItTouched(t *testing.T) {
	_, reply := ringAction(t, `{"token":6,"op":"pin","slot":1,"id":"abc"}`)
	ref, _ := reply["ref"].(map[string]any)
	if ref["name"] != "ttg-pin-abc" {
		t.Fatalf("ref = %v", reply["ref"])
	}
}

func TestUnknownBufferActionStillFails(t *testing.T) {
	_, reply := ringAction(t, `{"token":1,"op":"explode"}`)
	if reply["error"] != "unknown buffer action" {
		t.Fatalf("reply = %v", reply)
	}
}

// A controller without the ring (a test fake, an old build) fails the op plainly.
type noRingCtrl struct {
	failCtrl
}

func (c *noRingCtrl) ListBuffers() ([]tmux.BufferRef, error)   { return nil, nil }
func (c *noRingCtrl) ReadBuffer(string) (string, error)        { return "", nil }
func (c *noRingCtrl) SetBuffer(string) (tmux.BufferRef, error) { return tmux.BufferRef{}, nil }
func (c *noRingCtrl) DeleteBuffer(string) error                { return nil }

func TestRingActionWithoutARingController(t *testing.T) {
	m := &recordMaster{}
	wt, _ := New(m, nil)
	wt.SetTmuxController(&noRingCtrl{})
	if err := wt.handleTmuxMessage(TmuxBufferAction, []byte(`{"token":1,"op":"clearRing"}`)); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, f := range m.sent() {
		if string(f) != "" && json.Valid(f[1:]) {
			var out map[string]any
			_ = json.Unmarshal(f[1:], &out)
			if out["error"] == "clipboard ring unavailable" {
				found = true
			}
		}
	}
	if !found {
		t.Fatal("expected a plain 'clipboard ring unavailable' error")
	}
}
