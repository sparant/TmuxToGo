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
// tmuxtogo's built-in recognition (appkey.go):
//
//  1. This server's rules: the person's own, in a file (default
//     ~/.config/tmuxtogo/settings.json, key "appRules", or $TMUXTOGO_SETTINGS_FILE;
//     machinesettings.go).
//     The tmux global option @ttg_app_rules is only the LIVE COPY of them (a bare
//     JSON array), written whenever the file's rules change and read back only
//     when there is no file.
//  2. The app layer: rules the connected app passes in (Controller.SetAppLayerRules),
//     held in memory for that connection only.
//
// A file looks like:
//
//	{"appRules":[{"match":"^ssh .*prod","key":"ssh-prod","label":"prod"}], ...}
//
// and since item 232 also holds "applications", from which the rules are derived
// ("appRules" is then their mirror; applications.go). Any other keys in the file (the app's "sequences", for instance) are kept as
// they are when tmuxtogo rewrites it.

// AppRulesOption is the tmux global option holding the live copy of the server rules.
const AppRulesOption = "@ttg_app_rules"

// RulesFile is the server rules' file path.
func RulesFile() string { return SettingsFile() }

// RulesStore is the server-rules layer: file first, then the option's live copy. It
// holds the applications (applications.go) and the rules derived from them, and the
// app's groups ("seqGroups", kept as written).
type RulesStore struct {
	mu        sync.Mutex
	path      string
	mtime     time.Time
	size      int64
	seen      bool // the file was read (or found absent) at least once
	apps      []Application
	rules     []Rule
	seqGroups json.RawMessage // nil when the file has none
	gen       uint64
	live      string // raw option text last adopted (when there is no file)
}

// NewRulesStore reads from path ("" = no file).
func NewRulesStore(path string) *RulesStore { return &RulesStore{path: path} }

// ServerRules is the process-wide store the controllers share.
var ServerRules = NewRulesStore(RulesFile())

// ParseRules reads rules from a file's JSON or a bare array (the option's live copy).
// A file with "applications" gives the rules derived from them, else its "appRules".
func ParseRules(raw []byte) ([]Rule, error) {
	apps, _, err := parseRulesDoc(raw)
	if err != nil {
		return nil, err
	}
	return RulesFromApplications(apps, "server"), nil
}

// parseRulesDoc reads the applications and the app's groups from a file's JSON, or the
// applications migrated from a bare rules array.
func parseRulesDoc(raw []byte) ([]Application, json.RawMessage, error) {
	var arr []Rule
	if err := json.Unmarshal(raw, &arr); err == nil {
		rules, err := CompileRules(arr)
		if err != nil {
			return nil, nil, err
		}
		return ApplicationsFromRules(rules), nil, nil
	}
	var doc struct {
		Rules []Rule        `json:"appRules"`
		Apps  []Application `json:"applications"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, nil, fmt.Errorf("not valid rules JSON: %v", err)
	}
	var keys map[string]json.RawMessage
	_ = json.Unmarshal(raw, &keys)
	var groups json.RawMessage
	if g, ok := keys["seqGroups"]; ok {
		if v, err := objectArray(g, maxSeqGroups, "groups"); err == nil {
			groups = v
		}
	}
	if _, ok := keys["applications"]; ok {
		for i := range doc.Apps {
			if doc.Apps[i].Match == nil {
				doc.Apps[i].Match = []string{}
			}
		}
		if err := ValidateApplications(doc.Apps); err != nil {
			return nil, nil, err
		}
		return doc.Apps, groups, nil
	}
	rules, err := CompileRules(doc.Rules)
	if err != nil {
		return nil, nil, err
	}
	return ApplicationsFromRules(rules), groups, nil
}

// Current returns the rules in force and their generation (it changes whenever
// they do). It stats the file; a changed file is re-read. A file that does not
// parse leaves the previous rules in force.
func (s *RulesStore) Current() ([]Rule, uint64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refresh()
	return s.rules, s.gen
}

func (s *RulesStore) refresh() {
	if s.path == "" {
		return
	}
	fi, readPath, err := statSettings(s.path)
	if err != nil {
		if s.seen && !s.mtime.IsZero() { // the file went away
			s.mtime, s.size = time.Time{}, 0
			s.set(nil, nil)
		}
		s.seen = true
		return
	}
	if s.seen && fi.ModTime().Equal(s.mtime) && fi.Size() == s.size {
		return
	}
	s.seen, s.mtime, s.size = true, fi.ModTime(), fi.Size()
	if b, err := os.ReadFile(readPath); err == nil {
		if apps, groups, err := parseRulesDoc(b); err == nil {
			s.set(apps, groups)
			s.live = ""
		}
	}
}

func (s *RulesStore) set(apps []Application, seqGroups json.RawMessage) {
	s.apps = apps
	s.rules = RulesFromApplications(apps, "server")
	s.seqGroups = seqGroups
	s.gen++
}

// Applications returns the server layer's applications (migrated from the rules when
// the file has none) and the app's groups (nil when never written).
func (s *RulesStore) Applications() ([]Application, json.RawMessage) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refresh()
	return s.apps, s.seqGroups
}

// SequenceGroupsLayer is the layout's sequenceGroups: {"applications":[…],"groups":[…]},
// "groups" only when the file has them (their absence tells the app to migrate); nil
// when there is neither.
func (s *RulesStore) SequenceGroupsLayer() json.RawMessage {
	apps, groups := s.Applications()
	if len(apps) == 0 && groups == nil {
		return nil
	}
	if apps == nil {
		apps = []Application{}
	}
	out := map[string]any{"applications": apps}
	if groups != nil {
		out["groups"] = groups
	}
	b, _ := json.Marshal(out)
	return b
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
		s.set(nil, s.seqGroups)
		return
	}
	var arr []Rule
	if json.Unmarshal([]byte(raw), &arr) != nil {
		return
	}
	if r, err := CompileRules(arr); err == nil {
		s.set(ApplicationsFromRules(r), s.seqGroups)
	}
}

// Set validates and stores new server rules (the old setAppRules): they are written
// through to the applications (mergeRules: groups kept), the file is rewritten
// atomically (other keys kept) and the in-memory rules change at once. It returns the
// JSON for the option's live copy.
func (s *RulesStore) Set(in []Rule) (string, error) {
	rules, err := CompileRules(in)
	if err != nil {
		return "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	defer s.lockApps()()
	return s.write(mergeRules(s.apps, rules), s.seqGroups, false)
}

// SetApplications validates and stores the applications and the app's groups (one
// TmuxSetSequenceGroups): "applications", "seqGroups" and the "appRules" mirror in one
// atomic write, other keys kept. nil seqGroups leaves "seqGroups" as it is; each
// application's prose is merged by keepProse. It returns the JSON for the option's live copy.
func (s *RulesStore) SetApplications(apps []Application, seqGroups json.RawMessage) (string, error) {
	if err := ValidateApplications(apps); err != nil {
		return "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	defer s.lockApps()()
	withGroups := seqGroups != nil
	if !withGroups {
		seqGroups = s.seqGroups
	}
	return s.write(keepProse(s.apps, apps), seqGroups, withGroups)
}

// write stores apps (and seqGroups when withGroups) in the file and in memory. s.mu held.
func (s *RulesStore) write(apps []Application, seqGroups json.RawMessage, withGroups bool) (string, error) {
	if apps == nil {
		apps = []Application{}
	}
	blob, _ := rulesJSON(RulesFromApplications(apps, "server"))
	if s.path != "" {
		appsJSON, _ := json.Marshal(apps)
		keys := map[string]json.RawMessage{"appRules": json.RawMessage(blob), "applications": appsJSON}
		if withGroups {
			keys["seqGroups"] = seqGroups
		}
		fi, err := writeFileKeys(s.path, keys)
		if err != nil {
			return "", err
		}
		s.mtime, s.size, s.seen = fi.ModTime(), fi.Size(), true
	}
	s.live = blob
	s.set(apps, seqGroups)
	return blob, nil
}

// writeFileKeys replaces keys in the JSON file at path (atomically, every other key
// kept) and returns the new file's info.
func writeFileKeys(path string, keys map[string]json.RawMessage) (os.FileInfo, error) {
	fileMu.Lock()
	defer fileMu.Unlock()
	defer lockFile(path + ".lock")()
	doc := map[string]json.RawMessage{}
	if _, readPath, err := statSettings(path); err == nil {
		if b, err := os.ReadFile(readPath); err == nil {
			_ = json.Unmarshal(b, &doc)
		}
	}
	for k, v := range keys {
		doc[k] = v
	}
	out, _ := json.MarshalIndent(doc, "", "  ")
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, append(out, '\n'), 0o600); err != nil {
		return nil, err
	}
	if err := os.Rename(tmp, path); err != nil {
		return nil, err
	}
	return os.Stat(path)
}

func rulesJSON(r []Rule) (string, error) {
	clean := make([]Rule, len(r))
	for i, x := range r {
		clean[i] = Rule{Match: x.Match, Key: x.Key, Label: x.Label}
	}
	b, err := json.Marshal(clean)
	return string(b), err
}
