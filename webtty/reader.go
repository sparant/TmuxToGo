package webtty

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log"
	"time"

	"tmuxtogo/pkg/tmux"
)

// readerOutcome is one TmuxReaderData frame. Text says whether it answers a
// snapshot (Data is the buffer, Anchor names the end of its history) or a poll
// (News is what has arrived since Anchor, the anchor the poll carried). Mark
// answers a mark set on the live pane: Lines is the cursor's line, last, and
// the lines above it.
type readerOutcome struct {
	Token  int              `json:"token"`
	Text   bool             `json:"text"`
	Mark   bool             `json:"mark,omitempty"`
	Lines  []string         `json:"lines,omitempty"`
	Info   tmux.ReaderInfo  `json:"info"`
	Data   string           `json:"data,omitempty"`
	Anchor string           `json:"anchor,omitempty"`
	Screen string           `json:"screen,omitempty"`
	News   *tmux.ReaderNews `json:"news,omitempty"`
	Error  string           `json:"error,omitempty"`
	// Buffer names the tmux paste buffer the read was stored in (a snapshot asked
	// to store) or came from (a restore). Empty when it was not kept.
	Buffer string `json:"buffer,omitempty"`
}

// captureStorer is what the capture store offers for captures kept in tmux
// (pkg/tmux/capnames.go). Optional, like the other extensions of CaptureProvider.
type captureStorer interface {
	ReaderSnapshotStored(windowID, paneID, name string) (tmux.ReaderShot, error)
	ReaderRestore(name string) (tmux.ReaderShot, error)
}

// capturePruner applies the captures' ring (pkg/tmux/capring.go). Optional.
type capturePruner interface {
	PruneCaptures(made string) ([]string, error)
}

// handleReaderRequest serves the scrollback reader (pkg/tmux/reader.go).
//
// A snapshot is the same unbounded `capture-pane -S -` as a save or a find, so
// it takes the same one-at-a-time slot and is refused, with a reason, while
// another is in flight. It is taken only once tmux has caught up with this
// connection's last resize (awaitClientSize). A status poll is one tmux command list — a
// display-message and a capture of the last rows of history; it runs on its
// own goroutine too, so a slow tmux never stalls this connection's reads.
func (wt *WebTTY) handleReaderRequest(payload []byte) error {
	var req struct {
		WindowID string `json:"windowId"`
		PaneID   string `json:"paneId"`
		Token    int    `json:"token"`
		Text     bool   `json:"text"`
		Anchor   string `json:"anchor"`
		Mark     bool   `json:"mark"`
		// Store: keep this snapshot as the tmux paste buffer of that capture name
		// (a write, so refused without -w: the read is then answered unstored).
		Store string `json:"store"`
		// Restore: read the stored capture of that name back instead of a pane.
		Restore string `json:"restore"`
	}
	if err := json.Unmarshal(payload, &req); err != nil {
		return wt.sendReader(readerOutcome{Error: "invalid reader request"})
	}
	out := readerOutcome{Token: req.Token, Text: req.Text && !req.Mark, Mark: req.Mark}
	if wt.captureProvider == nil {
		out.Error = "the capture is unavailable (not a tmux session)"
		return wt.sendReader(out)
	}
	storer, _ := wt.captureProvider.(captureStorer)
	if req.Restore != "" && out.Text && storer != nil {
		// Reading a stored buffer back is a show-buffer, not a whole-pane capture,
		// so it does not take the one-at-a-time slot (a page restoring several
		// captures asks for each in turn).
		ctx := wt.connCtx()
		go func() {
			shot, err := storer.ReaderRestore(req.Restore)
			if ctx != nil && ctx.Err() != nil {
				return
			}
			if err != nil {
				log.Printf("capture restore (%q) failed: %v", req.Restore, err)
				out.Error = "could not read the capture — it may have been forgotten"
			} else {
				out.Info = shot.Info
				out.Buffer = req.Restore
				out.Data = base64.StdEncoding.EncodeToString([]byte(shot.Text))
			}
			if err := wt.sendReader(out); err != nil {
				log.Printf("failed to send reader data: %v", err)
			}
		}()
		return nil
	}
	if out.Text && !wt.scrollbacks.begin() {
		out.Error = "already reading a buffer — try again in a moment"
		return wt.sendReader(out)
	}
	ctx := wt.connCtx()
	go func() {
		var err error
		stored := false
		if req.Mark {
			out.Info, out.Lines, err = wt.captureProvider.ReaderMark(req.WindowID, req.PaneID)
		} else if out.Text {
			defer wt.scrollbacks.end()
			wt.awaitClientSize(ctx)
			var shot tmux.ReaderShot
			store := req.Store != "" && wt.permitWrite && storer != nil
			if store {
				shot, err = storer.ReaderSnapshotStored(req.WindowID, req.PaneID, req.Store)
			} else {
				shot, err = wt.captureProvider.ReaderSnapshot(req.WindowID, req.PaneID)
			}
			if err == nil {
				if store {
					out.Buffer = req.Store
					stored = true
				}
				out.Info, out.Anchor, out.Screen = shot.Info, shot.Anchor, shot.Screen
				out.Data = base64.StdEncoding.EncodeToString([]byte(shot.Text))
			}
		} else {
			var news tmux.ReaderNews
			out.Info, news, err = wt.captureProvider.ReaderStatus(req.WindowID, req.PaneID, req.Anchor)
			out.News = &news
			// Which snapshot this answers: a reply can land after the reader has
			// read again, and the news in it is about the copy it no longer holds.
			out.Anchor = req.Anchor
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
		// A capture just kept in tmux: tell every browser's list now, not on the
		// next poll.
		if stored && wt.tmuxCtrl != nil {
			// The captures' ring (item 231): the server alone prunes, as a capture is kept.
			if p, ok := wt.tmuxCtrl.(capturePruner); ok {
				if gone, err := p.PruneCaptures(req.Store); err != nil {
					log.Printf("capture ring prune failed: %v", err)
				} else if len(gone) > 0 {
					log.Printf("capture ring: dropped %d capture(s) over the limit", len(gone))
				}
			}
			_ = wt.tmuxCtrl.RefreshLayout()
			_ = wt.SendTmuxLayout()
		}
	}()
	return nil
}

// readerResizeWait bounds awaitClientSize. Not a guess at how long a resize
// takes: the wait ends the moment tmux reports the size. It is only the point
// at which a client that will never report it (detached, or a tmux that
// refused the size) stops holding the read up.
const readerResizeWait = 2 * time.Second

// awaitClientSize waits until tmux holds this connection's client at the size
// the pty was last given. Opening a reader splits the view, and the browser
// sends the live region's new size before it asks for the snapshot, on this
// same connection — so the resize has reached the pty by now. tmux, though,
// learns of it only when its client process gets SIGWINCH and passes it on;
// a snapshot taken before that reads the pane at its old size. Once tmux has
// the client's size it has resized the window and pane with it, in the same
// step.
func (wt *WebTTY) awaitClientSize(ctx context.Context) {
	sizer, ok := wt.tmuxCtrl.(interface{ ClientSize() (int, int, error) })
	if !ok {
		return
	}
	wt.ptySizeMu.Lock()
	cols, rows := wt.ptyCols, wt.ptyRows
	wt.ptySizeMu.Unlock()
	if cols == 0 || rows == 0 {
		return
	}
	deadline := time.Now().Add(readerResizeWait)
	for {
		w, h, err := sizer.ClientSize()
		if err != nil || (w == cols && h == rows) {
			return
		}
		if time.Now().After(deadline) {
			log.Printf("scrollback reader: tmux still has the client at %dx%d, not %dx%d; reading anyway", w, h, cols, rows)
			return
		}
		select {
		case <-time.After(20 * time.Millisecond):
		case <-ctxDone(ctx):
			return
		}
	}
}

// ctxDone is ctx.Done(), or a channel that never closes for a nil ctx (a
// handler driven directly by a test).
func ctxDone(ctx context.Context) <-chan struct{} {
	if ctx == nil {
		return nil
	}
	return ctx.Done()
}

func (wt *WebTTY) sendReader(out readerOutcome) error {
	data, err := json.Marshal(out)
	if err != nil {
		return fmt.Errorf("failed to marshal reader data: %w", err)
	}
	return wt.masterWrite(append([]byte{TmuxReaderData}, data...))
}
