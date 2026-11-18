package webtty

import (
	"encoding/json"
	"log"
)

// MarksController is what a TmuxController offers for the shared marks (optional,
// like BufferController, so the test fakes need not grow it).
type MarksController interface {
	PatchMarks(put []json.RawMessage, remove []string) error
}

// handleMarksAction applies a marks patch (TmuxMarksAction) and pushes the layout
// so this connection — and, on their next poll, every other — sees the result.
// Like every failed tmux write here, a failure is logged, never fatal.
func (wt *WebTTY) handleMarksAction(payload []byte) error {
	var patch struct {
		Put    []json.RawMessage `json:"put"`
		Remove []string          `json:"remove"`
	}
	if err := json.Unmarshal(payload, &patch); err != nil {
		log.Printf("dropping marks patch: not valid JSON")
		return nil
	}
	mc, _ := wt.tmuxCtrl.(MarksController)
	if mc == nil {
		return nil
	}
	if err := mc.PatchMarks(patch.Put, patch.Remove); err != nil {
		log.Printf("marks write failed (ignored): %v", err)
		return nil
	}
	_ = wt.tmuxCtrl.RefreshLayout()
	return wt.SendTmuxLayout()
}
