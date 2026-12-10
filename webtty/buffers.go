package webtty

// The shared clipboard list: tmux paste buffers, read and written for the
// browser's copy-buffer panel. The list itself rides every layout push
// (Layout.Buffers); these two messages move CONTENT, only when asked.
//
//	TmuxBufferRequest {"token":N,"names":["buffer3",…]}       (view)
//	TmuxBufferAction  {"token":N,"op":"set","data":"<b64>","replace":"buffer2"}
//	                  {"token":N,"op":"delete","name":"buffer3"} (write)
//
// "set" stores the text as a new automatic buffer (or finds a recent one that
// already holds it — a tmux yank's own). "replace" names the buffer the panel is
// reusing the slot of; it is deleted once the new one exists, so a copy after a
// paste does not grow the list.
//
// The clipboard RING and PINNED list (pkg/tmux/ring.go) add ops to the same action
// message: setSlot (slot, data, next), clearSlot (slot), clearRing, setNext (slot),
// setSize (size), pin (slot, id: MOVES the slot's entry to the pinned entry id),
// unpin (id: remove one pinned entry), clearPinned and orderPins (ids). Their state
// rides the layout push as Layout.Ring.
//
// The captures' ring (pkg/tmux/capring.go, item 231) adds capPin (name), capUnpin
// (name) and capSize (size); its state rides Layout.Ring too (capSize, capPins).
//	→ TmuxBuffers     {"token":N,"buffers":[{"name","created","size","data"}],
//	                   "ref":{"name","created","size"},"error":"…"}
//
// Reading is a VIEW right, like reading scrollback. Writing or deleting changes
// what every other browser — and tmux's own paste — sees, so it needs -w.

import (
	"encoding/base64"
	"encoding/json"
	"log"

	"tmuxtogo/pkg/tmux"
)

// BufferController is what a TmuxController offers for the shared clips.
// Optional, like ViewController, so the TmuxController test fakes need not grow it.
type BufferController interface {
	ListBuffers() ([]tmux.BufferRef, error)
	ReadBuffer(name string) (string, error)
	SetBuffer(text string) (tmux.BufferRef, error)
	DeleteBuffer(name string) error
}

// RingController is the clipboard ring's half, optional like BufferController.
type RingController interface {
	SetSlot(slot int, text string, next int) (tmux.BufferRef, error)
	ClearSlot(slot int) error
	ClearRing() error
	SetNext(slot int) error
	SetSize(n int) error
	PinSlot(slot int, id string) (tmux.BufferRef, error)
	Unpin(id string) error
	ClearPinned() error
	OrderPins(ids []string) error
}

// CapRingController is the captures' ring's half, optional like RingController.
type CapRingController interface {
	PinCapture(name string) error
	UnpinCapture(name string) error
	SetCapSize(n int) error
}

func (wt *WebTTY) bufferCtrl() BufferController {
	if wt.tmuxCtrl == nil {
		return nil
	}
	bc, _ := wt.tmuxCtrl.(BufferController)
	return bc
}

// At most this many buffers per request, and this many bytes of text per reply,
// so one request cannot pin the connection on a huge transfer.
const (
	maxBuffersPerRequest = 120
	maxBufferReplyBytes  = 4 * 1024 * 1024
)

type bufferRequest struct {
	Token int64    `json:"token"`
	Names []string `json:"names"`
}

type bufferAction struct {
	Token   int64    `json:"token"`
	Op      string   `json:"op"`
	Name    string   `json:"name"`    // delete: the buffer
	Data    string   `json:"data"`    // set: base64 text
	Replace string   `json:"replace"` // set: the buffer whose slot this reuses
	Slot    int      `json:"slot"`    // ring ops: the 1-based slot
	Next    int      `json:"next"`    // setSlot: the write slot after the copy (0: leave it)
	Size    int      `json:"size"`    // setSize
	ID      string   `json:"id"`      // pin, unpin: the pinned entry
	IDs     []string `json:"ids"`     // orderPins
}

type bufferItem struct {
	Name    string `json:"name"`
	Created int64  `json:"created"`
	Size    int    `json:"size"`
	Data    string `json:"data,omitempty"`    // base64
	Skipped string `json:"skipped,omitempty"` // why the text was not sent
}

type bufferReply struct {
	Token   int64           `json:"token"`
	Buffers []bufferItem    `json:"buffers,omitempty"`
	Ref     *tmux.BufferRef `json:"ref,omitempty"`
	Error   string          `json:"error,omitempty"`
}

func (wt *WebTTY) sendBuffers(r bufferReply) error {
	data, err := json.Marshal(r)
	if err != nil {
		return err
	}
	return wt.masterWrite(append([]byte{TmuxBuffers}, data...))
}

// handleBufferRequest reads buffers in the background: several show-buffer
// forks should not hold up keystrokes on this connection.
func (wt *WebTTY) handleBufferRequest(payload []byte) error {
	bc := wt.bufferCtrl()
	var req bufferRequest
	if err := json.Unmarshal(payload, &req); err != nil {
		return wt.sendBuffers(bufferReply{Error: "invalid buffer request"})
	}
	if bc == nil {
		return wt.sendBuffers(bufferReply{Token: req.Token, Error: "buffers unavailable"})
	}
	go func() {
		refs, err := bc.ListBuffers()
		if err != nil {
			_ = wt.sendBuffers(bufferReply{Token: req.Token, Error: err.Error()})
			return
		}
		byName := make(map[string]tmux.BufferRef, len(refs))
		for _, r := range refs {
			byName[r.Name] = r
		}
		reply := bufferReply{Token: req.Token, Buffers: []bufferItem{}}
		total := 0
		for i, name := range req.Names {
			if i >= maxBuffersPerRequest {
				break
			}
			ref, ok := byName[name]
			if !ok {
				continue // gone since the browser saw the list; the next push says so
			}
			item := bufferItem{Name: ref.Name, Created: ref.Created, Size: ref.Size}
			switch {
			case ref.Size > tmux.MaxReadBuffer:
				item.Skipped = "too large"
			case total+ref.Size > maxBufferReplyBytes:
				item.Skipped = "later" // ask again; this reply is full
			default:
				text, err := bc.ReadBuffer(name)
				if err != nil {
					continue
				}
				total += len(text)
				item.Size = len(text)
				item.Data = base64.StdEncoding.EncodeToString([]byte(text))
			}
			reply.Buffers = append(reply.Buffers, item)
		}
		if err := wt.sendBuffers(reply); err != nil {
			log.Printf("buffer reply failed: %v", err)
		}
	}()
	return nil
}

// handleBufferAction writes or deletes one buffer, answers with the buffer it
// touched, and pushes the layout so every connection's list catches up now
// rather than on the next poll.
func (wt *WebTTY) handleBufferAction(payload []byte) error {
	bc := wt.bufferCtrl()
	var act bufferAction
	if err := json.Unmarshal(payload, &act); err != nil {
		return wt.sendBuffers(bufferReply{Error: "invalid buffer action"})
	}
	if bc == nil {
		return wt.sendBuffers(bufferReply{Token: act.Token, Error: "buffers unavailable"})
	}
	reply := bufferReply{Token: act.Token}
	switch act.Op {
	case "set":
		raw, err := base64.StdEncoding.DecodeString(act.Data)
		if err != nil {
			reply.Error = "invalid buffer data"
			break
		}
		ref, err := bc.SetBuffer(string(raw))
		if err != nil {
			reply.Error = err.Error()
			break
		}
		reply.Ref = &ref
		if act.Replace != "" && act.Replace != ref.Name {
			if err := bc.DeleteBuffer(act.Replace); err != nil {
				log.Printf("tmux buffer replace: delete %s failed: %v", act.Replace, err)
			}
		}
	case "delete":
		if err := bc.DeleteBuffer(act.Name); err != nil {
			reply.Error = err.Error()
		}
	case "capPin", "capUnpin", "capSize":
		cc, _ := bc.(CapRingController)
		var err error
		switch {
		case cc == nil:
			reply.Error = "capture ring unavailable"
		case act.Op == "capPin":
			err = cc.PinCapture(act.Name)
		case act.Op == "capUnpin":
			err = cc.UnpinCapture(act.Name)
		default:
			err = cc.SetCapSize(act.Size)
		}
		if err != nil {
			reply.Error = err.Error()
		}
	default:
		if !wt.handleRingAction(bc, &act, &reply) {
			reply.Error = "unknown buffer action"
		}
	}
	if reply.Error != "" {
		log.Printf("tmux buffer %s failed: %s", act.Op, reply.Error)
	}
	if err := wt.sendBuffers(reply); err != nil {
		return err
	}
	if wt.tmuxCtrl != nil {
		_ = wt.tmuxCtrl.RefreshLayout()
		// Buffers and the ring's options are shared: the other connections here need
		// not wait for tmux's once-a-second checks (item 304; events.go).
		tmux.NudgeWatchers()
	}
	return wt.SendTmuxLayout()
}

// handleRingAction runs the ring and Pinned ops. False when the op is not one of
// them. The controller may not offer them (a test fake): then the op fails plainly.
func (wt *WebTTY) handleRingAction(bc BufferController, act *bufferAction, reply *bufferReply) bool {
	rc, _ := bc.(RingController)
	known := true
	fail := func(err error) {
		if err != nil {
			reply.Error = err.Error()
		}
	}
	switch act.Op {
	case "setSlot", "clearSlot", "clearRing", "setNext", "setSize", "pin", "unpin", "clearPinned", "orderPins":
		if rc == nil {
			reply.Error = "clipboard ring unavailable"
			return true
		}
	default:
		return false
	}
	switch act.Op {
	case "setSlot":
		raw, err := base64.StdEncoding.DecodeString(act.Data)
		if err != nil {
			reply.Error = "invalid buffer data"
			break
		}
		ref, err := rc.SetSlot(act.Slot, string(raw), act.Next)
		if err == nil || ref.Name != "" {
			reply.Ref = &ref
		}
		fail(err)
	case "clearSlot":
		fail(rc.ClearSlot(act.Slot))
	case "clearRing":
		fail(rc.ClearRing())
	case "setNext":
		fail(rc.SetNext(act.Slot))
	case "setSize":
		fail(rc.SetSize(act.Size))
	case "pin":
		ref, err := rc.PinSlot(act.Slot, act.ID)
		if err == nil || ref.Name != "" {
			reply.Ref = &ref
		}
		fail(err)
	case "unpin":
		fail(rc.Unpin(act.ID))
	case "clearPinned":
		fail(rc.ClearPinned())
	case "orderPins":
		fail(rc.OrderPins(act.IDs))
	}
	return known
}
