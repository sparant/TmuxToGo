package webtty

import (
	"encoding/json"
	"errors"
	"log"
	"sync"
	"time"

	"tmuxtogo/pkg/tmux"
)

// Panning a window bigger than this connection's tmux client, and making the
// window this client's size. See pkg/tmux/view.go for what tmux does and why
// every command names this connection's own client.

// ViewController is what a TmuxController offers for the view. Optional (a
// controller without it simply never sends a view and ignores pans), so the
// test fakes of TmuxController need not grow it.
type ViewController interface {
	ClientView() (tmux.ClientView, bool)
	RefreshView() error
	PanClient(dx, dy int) error
	FollowCursor() error
}

// viewSent is the view this client was last told (JSON), so the poll sends a
// TmuxViewInfo only when it changed.
type viewSent struct {
	mu   sync.Mutex
	json string
}

func (wt *WebTTY) viewCtrl() ViewController {
	if wt.tmuxCtrl == nil {
		return nil
	}
	vc, _ := wt.tmuxCtrl.(ViewController)
	return vc
}

// SendTmuxViewChanges sends this connection's view when it differs from the one
// last sent (always, with force). Nothing while the client is not found.
func (wt *WebTTY) SendTmuxViewChanges(force bool) error {
	vc := wt.viewCtrl()
	if vc == nil {
		return nil
	}
	v, ok := vc.ClientView()
	if !ok {
		return nil
	}
	v.Panned = wt.heldByPan(v)
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	wt.viewSent.mu.Lock()
	defer wt.viewSent.mu.Unlock()
	if !force && wt.viewSent.json == string(data) {
		return nil
	}
	if err := wt.masterWrite(append([]byte{TmuxViewInfo}, data...)); err != nil {
		return err
	}
	wt.viewSent.json = string(data)
	return nil
}

// heldByPan says whether view v is held by this connection's pan rather than
// following the cursor, for the page's "Live ↓" (resources/js/back-to-live.js).
// tmux has no format for it: a pan sets panned, and tmux itself drops the pan
// when the client shows another window (it keeps one pan, for one window), so
// the pan's window is remembered from the first view after it and a different
// window clears it. Only meaningful while the window is bigger than the client.
func (wt *WebTTY) heldByPan(v tmux.ClientView) bool {
	if !wt.panned.Load() {
		return false
	}
	win, _ := wt.panWin.Load().(string)
	if win == "" {
		wt.panWin.Store(v.WindowID)
	} else if win != v.WindowID {
		wt.panned.CompareAndSwap(true, false)
		return false
	}
	return v.Larger()
}

// panRequest is TmuxPan's payload. Plain ints: a fraction, a string or an
// out-of-range number fails to unmarshal and the frame is dropped, so only an
// integer ever reaches the argv.
type panRequest struct {
	DX     int  `json:"dx"`
	DY     int  `json:"dy"`
	Follow bool `json:"follow"`
}

// parsePan reads a TmuxPan payload. An empty payload is a bare view request.
func parsePan(payload []byte) (panRequest, bool) {
	var p panRequest
	if len(payload) == 0 {
		return p, true
	}
	if err := json.Unmarshal(payload, &p); err != nil {
		return panRequest{}, false
	}
	return p, true
}

// handlePan pans, or ends a pan, on this connection's own client and answers
// with the view. Like every tmux command here a failure is logged (a refusal
// also told to the browser), never returned: see afterCmd.
func (wt *WebTTY) handlePan(payload []byte) error {
	vc := wt.viewCtrl()
	if vc == nil {
		return nil
	}
	p, ok := parsePan(payload)
	if !ok {
		log.Printf("tmux pan: malformed payload dropped")
		return nil
	}
	var err error
	switch {
	case p.Follow:
		wt.panned.Store(false)
		err = vc.FollowCursor()
	case p.DX != 0 || p.DY != 0:
		if !wt.panned.Load() {
			wt.panWin.Store("") // a new pan: its window is the next view's
		}
		wt.panned.Store(true)
		err = vc.PanClient(p.DX, p.DY)
	default:
		err = vc.RefreshView()
	}
	if err != nil {
		log.Printf("tmux pan failed (ignored, pane kept): %v", err)
		if errors.Is(err, tmux.ErrRefused) {
			wt.sendTmuxError(err)
		}
	}
	return wt.SendTmuxViewChanges(true)
}

// handleFitWindow makes the window this connection's size. Under `window-size
// latest` a client becomes the latest by attaching, typing or reporting a
// resize — so a SIGWINCH at the pty's unchanged size (claimSize) is enough, and
// unlike `resize-window` it leaves the window's window-size option alone. It
// lasts until another client types or resizes. The pan ends too: the window now
// fits, and when it grows again the view should start at the cursor.
func (wt *WebTTY) handleFitWindow() error {
	vc := wt.viewCtrl()
	if vc != nil && wt.panned.Swap(false) {
		if err := vc.FollowCursor(); err != nil {
			log.Printf("tmux follow-cursor failed (ignored): %v", err)
		}
	}
	if err := wt.claimSize(nil); err != nil {
		log.Printf("fit window failed (ignored): %v", err)
	}
	if vc == nil {
		return nil
	}
	// tmux takes the SIGWINCH in on its own time; answer once it has.
	ctx := wt.connCtx()
	go func() {
		for _, d := range []time.Duration{150 * time.Millisecond, 400 * time.Millisecond} {
			select {
			case <-time.After(d):
			case <-ctxDone(ctx):
				return
			}
			if err := vc.RefreshView(); err != nil {
				continue
			}
			if err := wt.SendTmuxViewChanges(false); err != nil {
				return
			}
		}
	}()
	return nil
}

// unpanOnInput is the follow-cursor rule: the first keystroke after a pan puts
// the view back on the cursor (`refresh-client -c`). Off the input path's
// goroutine — a fork must not delay the key. (The key also makes this client
// tmux's latest, so the window usually shrinks to it a moment later anyway.)
func (wt *WebTTY) unpanOnInput() {
	if !wt.panned.Load() || !wt.panned.CompareAndSwap(true, false) {
		return
	}
	vc := wt.viewCtrl()
	if vc == nil {
		return
	}
	go func() {
		if err := vc.FollowCursor(); err != nil {
			log.Printf("tmux follow-cursor after input failed (ignored): %v", err)
			return
		}
		_ = wt.SendTmuxViewChanges(false)
	}()
}
