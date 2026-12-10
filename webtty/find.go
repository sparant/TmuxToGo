package webtty

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log"

	"tmuxtogo/pkg/tmux"
)

// findOutcome is one TmuxFindData frame: a scrollbackOutcome that also names
// the pane the text was read from.
type findOutcome struct {
	WindowID string `json:"windowId"`
	Token    int    `json:"token"`
	PaneID   string `json:"paneId"`
	Data     string `json:"data"`
	Error    string `json:"error"`
}

// handleFindRequest reads one window's whole pane buffer for the find bar.
//
// handleScrollbackRequest's twin, and it shares that handler's limiter: both
// are the same unbounded `capture-pane -S -`, and the point of the limit is
// that a connection never has two of those in flight, whichever button asked.
// A refusal says so and the find bar offers to try again.
func (wt *WebTTY) handleFindRequest(payload []byte) error {
	var req struct {
		WindowID string `json:"windowId"`
		Token    int    `json:"token"`
	}
	if err := json.Unmarshal(payload, &req); err != nil {
		return wt.sendFind(findOutcome{Error: "invalid find request"})
	}
	if wt.captureProvider == nil {
		return wt.sendFind(findOutcome{
			WindowID: req.WindowID, Token: req.Token,
			Error: "searching the buffer is unavailable (not a tmux session)",
		})
	}
	if !wt.scrollbacks.begin() {
		return wt.sendFind(findOutcome{
			WindowID: req.WindowID, Token: req.Token,
			Error: "already reading a buffer — try again in a moment",
		})
	}
	ctx := wt.connCtx()
	go func() {
		defer wt.scrollbacks.end()
		paneID, text, err := wt.captureProvider.CaptureFindBuffer(req.WindowID)
		if ctx != nil && ctx.Err() != nil {
			return
		}
		out := findOutcome{WindowID: req.WindowID, Token: req.Token, PaneID: paneID}
		if err != nil {
			log.Printf("find capture of %s failed: %v", req.WindowID, err)
			out.Error = "could not read the pane's buffer"
		} else {
			out.Data = base64.StdEncoding.EncodeToString([]byte(text))
		}
		if err := wt.sendFind(out); err != nil {
			log.Printf("failed to send find data: %v", err)
		}
	}()
	return nil
}

// sendFind writes one TmuxFindData frame.
func (wt *WebTTY) sendFind(out findOutcome) error {
	data, err := json.Marshal(out)
	if err != nil {
		return fmt.Errorf("failed to marshal find data: %w", err)
	}
	return wt.masterWrite(append([]byte{TmuxFindData}, data...))
}

// handleFindReveal scrolls copy mode to one find match (Controller.RevealLine).
//
// Like a wheel notch, a failure is logged, never returned — a returned error
// ends the connection (see afterCmd), and a reveal that missed changes nothing
// the next one cannot fix. It always answers with the pane's real copy-mode
// state, as TmuxCopyMode does, because a reveal from normal mode ENTERS copy
// mode and the browser gates its keystroke handling on knowing that.
func (wt *WebTTY) handleFindReveal(payload []byte) error {
	var req struct {
		PaneID string          `json:"paneId"`
		Line   int             `json:"line"`
		Col    int             `json:"col"`
		Search tmux.FindSearch `json:"search"`
	}
	if err := json.Unmarshal(payload, &req); err != nil {
		log.Printf("dropping find reveal: %v", err)
		return nil
	}
	err := wt.tmuxCtrl.RevealLine(req.PaneID, req.Line, req.Col, req.Search)
	if err != nil {
		log.Printf("find reveal of line %d in %s failed (ignored, pane kept): %v", req.Line, req.PaneID, err)
	}
	wt.tmuxCtrl.RefreshLayout()
	if l := wt.tmuxCtrl.GetLayout(); l != nil {
		return wt.SendTmuxModeUpdate(l.ActivePaneInMode)
	}
	return wt.SendTmuxModeUpdate(err == nil)
}
