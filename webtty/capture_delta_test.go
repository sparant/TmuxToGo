package webtty

import (
	"encoding/base64"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"tmuxtogo/pkg/tmux"
)

func screenEntry(id, session string, index int, name string, rows ...string) tmux.CaptureEntry {
	return tmux.CaptureEntry{
		WindowID: id, SessionName: session, Index: index, Name: name,
		Cols: 40, Rows: len(rows), CapturedAt: time.Unix(1000, 0), Gen: 7,
		ANSI: []byte(strings.Join(rows, "\r\n")),
	}
}

func longRows(n int, tweak map[int]string) []string {
	rows := make([]string, n)
	for i := range rows {
		rows[i] = strings.Repeat("x", 30) + string(rune('a'+i%26))
		if t, ok := tweak[i]; ok {
			rows[i] = t
		}
	}
	return rows
}

// A first request gets the screen in full; naming its hash then gets the
// window back by id alone, with the time and gen that keep it live.
func TestCaptureReplyFullThenSame(t *testing.T) {
	wt := &WebTTY{}
	e := screenEntry("@1", "main", 0, "logs", longRows(10, nil)...)
	r := wt.buildCaptureReply([]tmux.CaptureEntry{e}, nil, false, "ep")
	if len(r.Captures) != 1 || r.Captures[0].Data == "" || r.Captures[0].Delta != nil || len(r.Same) != 0 {
		t.Fatalf("first reply: %+v", r)
	}
	vh := r.Captures[0].Hash
	if vh != viewHash([]tmux.CaptureEntry{e}) {
		t.Errorf("hash %q is not the view hash", vh)
	}
	e.CapturedAt, e.Gen = time.Unix(1003, 0), 9
	r = wt.buildCaptureReply([]tmux.CaptureEntry{e}, map[string]string{"@1": vh}, false, "ep")
	if len(r.Captures) != 0 || len(r.Same) != 1 {
		t.Fatalf("unchanged reply: %+v", r)
	}
	if s := r.Same[0]; s.WindowID != "@1" || s.CapturedAt != 1003 || s.Gen != 9 || s.Hash != vh[:sameHashLen] {
		t.Errorf("same: %+v", s)
	}
	data, _ := json.Marshal(r)
	if len(data) > 120 {
		t.Errorf("an unchanged window costs %d bytes: %s", len(data), data)
	}
}

// Two rows of a screen change: only those rows go, against the screen named.
func TestCaptureReplyDeltaRows(t *testing.T) {
	wt := &WebTTY{}
	e := screenEntry("@1", "main", 0, "clock", longRows(16, nil)...)
	vh := wt.buildCaptureReply([]tmux.CaptureEntry{e}, nil, false, "").Captures[0].Hash
	e2 := screenEntry("@1", "main", 0, "clock", longRows(16, map[int]string{1: "251s ago", 7: "22:28:46"})...)
	r := wt.buildCaptureReply([]tmux.CaptureEntry{e2}, map[string]string{"@1": vh}, false, "")
	if len(r.Captures) != 1 {
		t.Fatalf("reply: %+v", r)
	}
	c := r.Captures[0]
	if c.Data != "" || c.Delta == nil || c.Delta.Base != vh || c.Delta.N != 16 || len(c.Delta.Rows) != 2 {
		t.Fatalf("delta: %+v %+v", c.CaptureWire, c.Delta)
	}
	if got, _ := base64.StdEncoding.DecodeString(c.Delta.Rows["7"]); string(got) != "22:28:46" {
		t.Errorf("row 7 = %q", got)
	}
	if c.Hash != viewHash([]tmux.CaptureEntry{e2}) {
		t.Error("the delta must name the new screen's hash")
	}
}

// A rename changes no row, but it is a change: an empty delta carries it.
func TestCaptureReplyRenameIsAChange(t *testing.T) {
	wt := &WebTTY{}
	e := screenEntry("@1", "main", 0, "old", longRows(10, nil)...)
	vh := wt.buildCaptureReply([]tmux.CaptureEntry{e}, nil, false, "").Captures[0].Hash
	e.Name = "new"
	r := wt.buildCaptureReply([]tmux.CaptureEntry{e}, map[string]string{"@1": vh}, false, "")
	if len(r.Same) != 0 || len(r.Captures) != 1 || r.Captures[0].Name != "new" ||
		r.Captures[0].Delta == nil || len(r.Captures[0].Delta.Rows) != 0 {
		t.Fatalf("rename: %+v", r)
	}
}

// A browser naming a hash this connection did not send (a reply it dropped,
// a screen it got over another socket) gets the screen in full.
func TestCaptureReplyUnknownBaseGoesFull(t *testing.T) {
	wt := &WebTTY{}
	e := screenEntry("@1", "main", 0, "w", longRows(10, nil)...)
	wt.buildCaptureReply([]tmux.CaptureEntry{e}, nil, false, "")
	e2 := screenEntry("@1", "main", 0, "w", longRows(10, map[int]string{2: "changed"})...)
	r := wt.buildCaptureReply([]tmux.CaptureEntry{e2}, map[string]string{"@1": "0123456789abcdef0123456789abcdef"}, false, "")
	if len(r.Captures) != 1 || r.Captures[0].Delta != nil || r.Captures[0].Data == "" {
		t.Fatalf("reply: %+v", r)
	}
}

// Most of a screen changing goes in full: a delta would cost more.
func TestCaptureReplyBigChangeGoesFull(t *testing.T) {
	wt := &WebTTY{}
	e := screenEntry("@1", "main", 0, "w", longRows(10, nil)...)
	vh := wt.buildCaptureReply([]tmux.CaptureEntry{e}, nil, false, "").Captures[0].Hash
	all := map[int]string{}
	for i := 0; i < 10; i++ {
		all[i] = strings.Repeat("y", 31)
	}
	r := wt.buildCaptureReply([]tmux.CaptureEntry{screenEntry("@1", "main", 0, "w", longRows(10, all)...)},
		map[string]string{"@1": vh}, false, "")
	if r.Captures[0].Delta != nil || r.Captures[0].Data == "" {
		t.Fatalf("reply: %+v", r.Captures[0])
	}
}

// A window linked into two sessions: each placement carries the delta, and
// linking it somewhere new changes its hash.
func TestCaptureReplyPlacements(t *testing.T) {
	wt := &WebTTY{}
	a := screenEntry("@1", "main", 0, "w", longRows(10, nil)...)
	b := screenEntry("@1", "other", 3, "w", longRows(10, nil)...)
	vh := wt.buildCaptureReply([]tmux.CaptureEntry{a, b}, nil, false, "").Captures[0].Hash
	if vh == viewHash([]tmux.CaptureEntry{a}) {
		t.Error("the placements are not in the hash")
	}
	a2 := screenEntry("@1", "main", 0, "w", longRows(10, map[int]string{4: "z"})...)
	b2 := screenEntry("@1", "other", 3, "w", longRows(10, map[int]string{4: "z"})...)
	r := wt.buildCaptureReply([]tmux.CaptureEntry{a2, b2}, map[string]string{"@1": vh}, false, "")
	if len(r.Captures) != 2 || r.Captures[0].Delta == nil || r.Captures[1].Delta == nil ||
		r.Captures[0].SessionName != "main" || r.Captures[1].Index != 3 {
		t.Fatalf("placements: %+v", r.Captures)
	}
}

// An all-windows reply forgets the windows it no longer lists.
func TestCaptureReplyFullPrunes(t *testing.T) {
	wt := &WebTTY{}
	wt.buildCaptureReply([]tmux.CaptureEntry{
		screenEntry("@1", "main", 0, "a", "x"), screenEntry("@2", "main", 1, "b", "y"),
	}, nil, true, "")
	wt.buildCaptureReply([]tmux.CaptureEntry{screenEntry("@1", "main", 0, "a", "x")}, nil, true, "")
	if _, ok := wt.captureSent.get("@2"); ok {
		t.Error("a closed window is still remembered")
	}
}
