package tmux

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// This server's layer of key sequences, shared by every device that connects. It lives in the
// same file as the app rules (RulesFile), under its own keys:
//
//	{"appRules":[...], "sequences":[...], "groups":[...]}
//
// Sequences and groups are the connected app's own JSON, kept as written (webtmux only checks
// that they are arrays of objects, within size caps). Every other key is preserved on a write.
// The layout push carries the layer as layout.serverSequences, so every connected client
// sees an edit on its next push.

const (
	// MaxServerSequencesBytes caps the layer's JSON.
	MaxServerSequencesBytes = 64 * 1024
	maxServerSequences      = 500
	maxServerGroups         = 200
)

// fileMu orders read-modify-write of the shared file across the rules and sequences stores.
var fileMu sync.Mutex

// SequencesStore holds the server layer.
type SequencesStore struct {
	mu    sync.Mutex
	path  string
	mtime time.Time
	size  int64
	seen  bool
	cur   json.RawMessage // {"sequences":[...],"groups":[...]} or nil
}

// NewSequencesStore reads from path ("" = memory only).
func NewSequencesStore(path string) *SequencesStore { return &SequencesStore{path: path} }

// ServerSequences is the process-wide store.
var ServerSequences = NewSequencesStore(RulesFile())

func layerFrom(doc map[string]json.RawMessage) json.RawMessage {
	s, g := doc["sequences"], doc["groups"]
	if len(s) == 0 && len(g) == 0 {
		return nil
	}
	if len(s) == 0 {
		s = json.RawMessage("[]")
	}
	if len(g) == 0 {
		g = json.RawMessage("[]")
	}
	out, _ := json.Marshal(map[string]json.RawMessage{"sequences": s, "groups": g})
	return out
}

// Current returns the layer (nil when none). A changed file is re-read; one that does not
// parse leaves the previous layer in force.
func (s *SequencesStore) Current() json.RawMessage {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.path == "" {
		return s.cur
	}
	fi, err := os.Stat(s.path)
	if err != nil {
		if s.seen && !s.mtime.IsZero() {
			s.mtime, s.size, s.cur = time.Time{}, 0, nil
		}
		s.seen = true
		return s.cur
	}
	if s.seen && fi.ModTime().Equal(s.mtime) && fi.Size() == s.size {
		return s.cur
	}
	s.seen, s.mtime, s.size = true, fi.ModTime(), fi.Size()
	if b, err := os.ReadFile(s.path); err == nil {
		doc := map[string]json.RawMessage{}
		if json.Unmarshal(b, &doc) == nil {
			s.cur = layerFrom(doc)
		}
	}
	return s.cur
}

func objectArray(raw json.RawMessage, max int, what string) (json.RawMessage, error) {
	if len(raw) == 0 || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return json.RawMessage("[]"), nil
	}
	var items []map[string]json.RawMessage
	if err := json.Unmarshal(raw, &items); err != nil {
		return nil, fmt.Errorf("%s must be an array of objects", what)
	}
	if len(items) > max {
		return nil, fmt.Errorf("too many %s (%d, at most %d)", what, len(items), max)
	}
	return raw, nil
}

// ParseServerSequences checks a command payload ({"sequences":[...],"groups":[...]}) and
// returns the two arrays, normalised.
func ParseServerSequences(payload []byte) (seqs, groups json.RawMessage, err error) {
	if len(payload) > MaxServerSequencesBytes {
		return nil, nil, fmt.Errorf("sequences are too big (%d bytes, at most %d KB)", len(payload), MaxServerSequencesBytes/1024)
	}
	var in struct {
		Sequences json.RawMessage `json:"sequences"`
		Groups    json.RawMessage `json:"groups"`
	}
	if err := json.Unmarshal(payload, &in); err != nil {
		return nil, nil, fmt.Errorf("not a JSON object {sequences, groups}")
	}
	if seqs, err = objectArray(in.Sequences, maxServerSequences, "sequences"); err != nil {
		return nil, nil, err
	}
	if groups, err = objectArray(in.Groups, maxServerGroups, "groups"); err != nil {
		return nil, nil, err
	}
	return seqs, groups, nil
}

// Set replaces the layer, writing the file atomically with its other keys kept.
func (s *SequencesStore) Set(seqs, groups json.RawMessage) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.path != "" {
		fileMu.Lock()
		defer fileMu.Unlock()
		doc := map[string]json.RawMessage{}
		if b, err := os.ReadFile(s.path); err == nil {
			_ = json.Unmarshal(b, &doc)
		}
		doc["sequences"], doc["groups"] = seqs, groups
		out, _ := json.MarshalIndent(doc, "", "  ")
		if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
			return err
		}
		tmp := s.path + ".tmp"
		if err := os.WriteFile(tmp, append(out, '\n'), 0o600); err != nil {
			return err
		}
		if err := os.Rename(tmp, s.path); err != nil {
			return err
		}
		if fi, err := os.Stat(s.path); err == nil {
			s.mtime, s.size, s.seen = fi.ModTime(), fi.Size(), true
		}
	}
	s.cur = layerFrom(map[string]json.RawMessage{"sequences": seqs, "groups": groups})
	return nil
}
