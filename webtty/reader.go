package webtty

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log"

	"webtmux/pkg/tmux"
)

// readerOutcome is one TmuxReaderData frame. Text says whether it answers a
// snapshot (Data is the buffer, Anchor names the end of its history) or a poll
// (News is what has arrived since the anchor the poll carried).
type readerOutcome struct {
	Token  int              `json:"token"`
	Text   bool             `json:"text"`
	Info   tmux.ReaderInfo  `json:"info"`
	Data   string           `json:"data,omitempty"`
	Anchor string           `json:"anchor,omitempty"`
	News   *tmux.ReaderNews `json:"news,omitempty"`
	Error  string           `json:"error,omitempty"`
}

// handleReaderRequest serves the scrollback reader (pkg/tmux/reader.go).
//
// A snapshot is the same unbounded `capture-pane -S -` as a save or a find, so
// it takes the same one-at-a-time slot and is refused, with a reason, while
// another is in flight. A status poll is one tmux command list — a
// display-message and a capture of the last rows of history; it runs on its
// own goroutine too, so a slow tmux never stalls this connection's reads.
func (wt *WebTTY) handleReaderRequest(payload []byte) error {
	var req struct {
		WindowID string `json:"windowId"`
		PaneID   string `json:"paneId"`
		Token    int    `json:"token"`
		Text     bool   `json:"text"`
		Anchor   string `json:"anchor"`
	}
	if err := json.Unmarshal(payload, &req); err != nil {
		return wt.sendReader(readerOutcome{Error: "invalid reader request"})
	}
	out := readerOutcome{Token: req.Token, Text: req.Text}
	if wt.captureProvider == nil {
		out.Error = "the scrollback reader is unavailable (not a tmux session)"
		return wt.sendReader(out)
	}
	if req.Text && !wt.scrollbacks.begin() {
		out.Error = "already reading a buffer — try again in a moment"
		return wt.sendReader(out)
	}
	ctx := wt.connCtx()
	go func() {
		var err error
		if req.Text {
			defer wt.scrollbacks.end()
			var text string
			out.Info, text, out.Anchor, err = wt.captureProvider.ReaderSnapshot(req.WindowID, req.PaneID)
			if err == nil {
				out.Data = base64.StdEncoding.EncodeToString([]byte(text))
			}
		} else {
			var news tmux.ReaderNews
			out.Info, news, err = wt.captureProvider.ReaderStatus(req.WindowID, req.PaneID, req.Anchor)
			out.News = &news
		}
		if ctx != nil && ctx.Err() != nil {
			return
		}
		if err != nil {
			log.Printf("scrollback reader read (pane %q, window %q) failed: %v", req.PaneID, req.WindowID, err)
			out.Error = "could not read the pane — it may have closed"
		}
		if err := wt.sendReader(out); err != nil {
			log.Printf("failed to send reader data: %v", err)
		}
	}()
	return nil
}

func (wt *WebTTY) sendReader(out readerOutcome) error {
	data, err := json.Marshal(out)
	if err != nil {
		return fmt.Errorf("failed to marshal reader data: %w", err)
	}
	return wt.masterWrite(append([]byte{TmuxReaderData}, data...))
}
