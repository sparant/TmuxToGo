package tmux

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// Recognition rules come in layers, tried in this order (first match wins), then
// webtmux's built-in recognition (appkey.go):
//
//  1. This server's rules: the person's own, in a file (default
//     ~/.config/webtmux/sequences.json, key "appRules", or $WEBTMUX_SEQUENCES_FILE).
//     The tmux global option @wt_app_rules is only the LIVE COPY of them (a bare
//     JSON array), written whenever the file's rules change and read back only
//     when there is no file.
//  2. The app layer: rules the connected app passes in (Controller.SetAppLayerRules),
//     held in memory for that connection only.
//
// A file looks like:
//
//	{"appRules":[{"match":"^ssh .*prod","key":"ssh-prod","label":"prod"}], ...}
//
// Any other keys in the file (the app's "sequences", for instance) are kept as
// they are when webtmux rewrites it.

// AppRulesOption is the tmux global option holding the live copy of the server rules.
const AppRulesOption = "@wt_app_rules"

// RulesFile is the server rules' file path.
func RulesFile() string {
	if p := os.Getenv("WEBTMUX_SEQUENCES_FILE"); p != "" {
		return p
	}
	h, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	return filepath.Join(h, ".config", "webtmux", "sequences.json")
}

// RulesStore is the server-rules layer: file first, then the option's live copy.
type RulesStore struct {
	mu    sync.Mutex
	path  string
	mtime time.Time
	size  int64
	seen  bool // the file was read (or found absent) at least once
	rules []Rule
	gen   uint64
	live  string // raw option text last adopted (when there is no file)
}

// NewRulesStore reads from path ("" = no file).
func NewRulesStore(path string) *RulesStore { return &RulesStore{path: path} }

// ServerRules is the process-wide store the controllers share.
var ServerRules = NewRulesStore(RulesFile())

// ParseRules reads rules from a file's JSON ({"appRules":[…]}) or a bare array.
func ParseRules(raw []byte) ([]Rule, error) {
	var arr []Rule
	if err := json.Unmarshal(raw, &arr); err != nil {
		var obj struct {
			Rules []Rule `json:"appRules"`
		}
		if err2 := json.Unmarshal(raw, &obj); err2 != nil {
			return nil, fmt.Errorf("not valid rules JSON: %v", err)
		}
		arr = obj.Rules
	}
	return CompileRules(arr)
}

// Current returns the rules in force and their generation (it changes whenever
// they do). It stats the file; a changed file is re-read. A file that does not
// parse leaves the previous rules in force.
func (s *RulesStore) Current() ([]Rule, uint64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.path == "" {
		return s.rules, s.gen
	}
	fi, err := os.Stat(s.path)
	if err != nil {
		if s.seen && !s.mtime.IsZero() { // the file went away
			s.mtime, s.size = time.Time{}, 0
			s.set(nil)
		}
		s.seen = true
		return s.rules, s.gen
	}
	if s.seen && fi.ModTime().Equal(s.mtime) && fi.Size() == s.size {
		return s.rules, s.gen
	}
	s.seen, s.mtime, s.size = true, fi.ModTime(), fi.Size()
	if b, err := os.ReadFile(s.path); err == nil {
		if r, err := ParseRules(b); err == nil {
			s.set(r)
			s.live = ""
		}
	}
	return s.rules, s.gen
}

func (s *RulesStore) set(r []Rule) {
	s.rules = r
	s.gen++
}

// HasFile says whether the rules come from a file (then the option is only a copy).
func (s *RulesStore) HasFile() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.path != "" && !s.mtime.IsZero()
}

// AdoptLive takes the option's text as the rules when there is no file. A bad
// value is ignored.
func (s *RulesStore) AdoptLive(raw string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.path != "" && !s.mtime.IsZero() {
		return
	}
	if raw == s.live {
		return
	}
	s.live = raw
	if raw == "" {
		s.set(nil)
		return
	}
	if r, err := ParseRules([]byte(raw)); err == nil {
		s.set(r)
	}
}

// Set validates and stores new server rules: the file is rewritten atomically
// (other keys kept) and the in-memory rules change at once. It returns the JSON
// for the option's live copy.
func (s *RulesStore) Set(in []Rule) (string, error) {
	rules, err := CompileRules(in)
	if err != nil {
		return "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	clean := make([]Rule, len(rules))
	for i, r := range rules {
		clean[i] = Rule{Match: r.Match, Key: r.Key, Label: r.Label}
	}
	blob, _ := json.Marshal(clean)
	if s.path != "" {
		fileMu.Lock()
		defer fileMu.Unlock()
		doc := map[string]json.RawMessage{}
		if b, err := os.ReadFile(s.path); err == nil {
			_ = json.Unmarshal(b, &doc)
		}
		doc["appRules"] = blob
		out, _ := json.MarshalIndent(doc, "", "  ")
		if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
			return "", err
		}
		tmp := s.path + ".tmp"
		if err := os.WriteFile(tmp, append(out, '\n'), 0o600); err != nil {
			return "", err
		}
		if err := os.Rename(tmp, s.path); err != nil {
			return "", err
		}
		if fi, err := os.Stat(s.path); err == nil {
			s.mtime, s.size, s.seen = fi.ModTime(), fi.Size(), true
		}
	}
	s.live = string(blob)
	s.set(rules)
	return string(blob), nil
}

func rulesJSON(r []Rule) (string, error) {
	clean := make([]Rule, len(r))
	for i, x := range r {
		clean[i] = Rule{Match: x.Match, Key: x.Key, Label: x.Label}
	}
	b, err := json.Marshal(clean)
	return string(b), err
}
