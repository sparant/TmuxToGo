package webtty

// Capture replies that carry only what changed (request "v":2).
//
// A preview polls its windows every 1.5s. Most of them have not changed, and
// the ones that have usually changed in a row or two — a clock, a spinner, a
// counter. The plain reply (CaptureWire per placement) sends every unchanged
// window's whole entry again, about 200 bytes of name, index, size and hash,
// and every changed window's whole screen. This reply sends:
//
//   - same: a window whose screen AND labels are what the browser holds, by
//     id alone, with the time and gen that keep its preview live;
//   - a delta: a window whose labels or a few rows changed, as its entry with
//     only the rows that differ from the screen this connection last sent it;
//   - in full, anything else.
//
// "What the browser holds" is the view hash it names per window in `have`. It
// covers the screen and every placement's labels (viewHash), so a rename, a
// move or a link is a change even when the screen is not.
//
// A delta needs the rows the browser holds, which the hash cannot give back,
// so each connection remembers the rows it last sent per window (sentScreens).
// It is only used when the browser names that very hash: a reply the browser
// dropped, or a screen it got over another socket, means the hashes differ
// and the window goes in full. So the memory can be stale, but never wrong.

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"sort"
	"strconv"
	"sync"

	"tmuxtogo/pkg/tmux"
)

// captureV2 is the request version that gets this reply.
const captureV2 = 2

// sameHashLen is how much of the view hash a `same` repeats: enough for the
// browser to check it still holds the screen the server compared against.
const sameHashLen = 12

// sentScreensMax bounds a connection's memory; past it, it starts over.
const sentScreensMax = 1024

// sentScreens is what this connection last sent of each window.
type sentScreens struct {
	mu   sync.Mutex
	byID map[string]sentScreen
}

type sentScreen struct {
	hash string
	rows [][]byte
}

func (s *sentScreens) get(id string) (sentScreen, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	v, ok := s.byID[id]
	return v, ok
}

func (s *sentScreens) put(id string, v sentScreen) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.byID == nil || len(s.byID) >= sentScreensMax {
		s.byID = map[string]sentScreen{}
	}
	s.byID[id] = v
}

// keepOnly forgets windows not in live, after a reply that listed them all.
func (s *sentScreens) keepOnly(live map[string]bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for id := range s.byID {
		if !live[id] {
			delete(s.byID, id)
		}
	}
}

// captureReply is the "v":2 reply.
type captureReply struct {
	Captures []captureWireV2 `json:"captures"`
	Same     []sameWire      `json:"same,omitempty"`
	Full     bool            `json:"full"`
	Epoch    string          `json:"epoch,omitempty"`
}

// captureWireV2 is a placement sent in full (Data set) or as a delta (Delta
// set, Data empty). Hash is the window's view hash either way.
type captureWireV2 struct {
	tmux.CaptureWire
	Delta *rowDelta `json:"delta,omitempty"`
}

// rowDelta turns the screen whose view hash is Base into this one: N rows,
// of which Rows (row index -> base64 of the row) differ.
type rowDelta struct {
	Base string            `json:"base"`
	N    int               `json:"n"`
	Rows map[string]string `json:"rows"`
}

// sameWire is a window unchanged since the hash the browser named.
type sameWire struct {
	WindowID   string `json:"w"`
	CapturedAt int64  `json:"t"`
	Gen        uint64 `json:"g"`
	Hash       string `json:"h"` // the view hash's first sameHashLen characters
}

// viewHash fingerprints what a browser shows for one window: its screen and
// size (ScreenHash), and each placement's session, index and name.
func viewHash(placements []tmux.CaptureEntry) string {
	ps := append([]tmux.CaptureEntry(nil), placements...)
	sort.Slice(ps, func(i, j int) bool { return ps[i].SessionName < ps[j].SessionName })
	h := sha256.New()
	h.Write([]byte(ps[0].ScreenHash()))
	for _, p := range ps {
		h.Write([]byte("\x00" + p.SessionName + "\x00" + strconv.Itoa(p.Index) + "\x00" + p.Name))
	}
	return hex.EncodeToString(h.Sum(nil)[:16])
}

// splitRows splits a capture's ANSI into its rows (they are joined by \r\n).
func splitRows(ansi []byte) [][]byte {
	if len(ansi) == 0 {
		return nil
	}
	return bytes.Split(ansi, []byte("\r\n"))
}

// diffRows is the rows of now that differ from was, by index, base64'd, and
// what they cost on the wire.
func diffRows(was, now [][]byte) (map[string]string, int) {
	rows := map[string]string{}
	size := 0
	for i, r := range now {
		if i < len(was) && bytes.Equal(was[i], r) {
			continue
		}
		enc := base64.StdEncoding.EncodeToString(r)
		rows[strconv.Itoa(i)] = enc
		size += len(enc) + 8
	}
	return rows, size
}

// buildCaptureReply sorts each requested window into same, delta or full,
// and records on this connection what it sent.
func (wt *WebTTY) buildCaptureReply(entries []tmux.CaptureEntry, have map[string]string, full bool, epoch string) captureReply {
	reply := captureReply{Captures: []captureWireV2{}, Full: full, Epoch: epoch}
	var order []string
	byWin := map[string][]tmux.CaptureEntry{}
	for _, e := range entries {
		if _, ok := byWin[e.WindowID]; !ok {
			order = append(order, e.WindowID)
		}
		byWin[e.WindowID] = append(byWin[e.WindowID], e)
	}
	for _, id := range order {
		ps := byWin[id]
		vh := viewHash(ps)
		rows := splitRows(ps[0].ANSI)
		held := have[id]
		if held != "" && held == vh {
			reply.Same = append(reply.Same, sameWire{
				WindowID: id, CapturedAt: ps[0].CapturedAt.Unix(), Gen: ps[0].Gen, Hash: vh[:sameHashLen],
			})
			if prev, ok := wt.captureSent.get(id); !ok || prev.hash != vh {
				wt.captureSent.put(id, sentScreen{vh, rows})
			}
			continue
		}
		var delta *rowDelta
		if prev, ok := wt.captureSent.get(id); ok && held != "" && held == prev.hash {
			changed, size := diffRows(prev.rows, rows)
			// Worth it only well under the whole screen.
			if size < base64.StdEncoding.EncodedLen(len(ps[0].ANSI))/2 {
				delta = &rowDelta{Base: held, N: len(rows), Rows: changed}
			}
		}
		for _, p := range ps {
			w := p.Wire()
			w.Hash = vh
			if delta != nil {
				w.Data = ""
			}
			reply.Captures = append(reply.Captures, captureWireV2{CaptureWire: w, Delta: delta})
		}
		wt.captureSent.put(id, sentScreen{vh, rows})
	}
	if full {
		live := make(map[string]bool, len(order))
		for _, id := range order {
			live[id] = true
		}
		wt.captureSent.keepOnly(live)
	}
	return reply
}
