package tmux

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// The per-machine settings file (item 288): one JSON file on the machine tmuxtogo runs on,
// kept outside any container so a rebuild does not lose it. Default
// ~/.config/tmuxtogo/settings.json; $TMUXTOGO_SETTINGS_FILE overrides it, and
// $TMUXTOGO_SEQUENCES_FILE still works as an alias. Keys:
//
//	applications, seqGroups, appRules (mirror)  apprules.go, applications.go
//	sequences, groups                           seqstore.go
//	services                                    this file (the remote ports the launcher forwards)
//
// plus, per application, "prose": the application's prose override ("mono": Always monospace;
// absent: it follows the Smart text switch; items 288, 302, applications.go). Any other key is
// kept as written whenever tmuxtogo rewrites the file.
//
// When settings.json is absent and a sequences.json sits beside it, that file is read in its
// place and settings.json is written (with its keys, unknown ones included) at the next write;
// sequences.json is left where it is.
//
// The tmux options @ttg_app_rules and @ttg_services are the LIVE COPIES of what the file holds.
// Launchers read @ttg_services over SSH, so they need no access to the file.

// SettingsFile is the settings file path ("" when there is no home and no override).
func SettingsFile() string {
	if p := os.Getenv("TMUXTOGO_SETTINGS_FILE"); p != "" {
		return p
	}
	if p := os.Getenv("TMUXTOGO_SEQUENCES_FILE"); p != "" {
		return p
	}
	h, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	return filepath.Join(h, ".config", "tmuxtogo", "settings.json")
}

// legacyPath is the old file read in place of an absent settings.json ("" when none applies).
func legacyPath(path string) string {
	if filepath.Base(path) != "settings.json" {
		return ""
	}
	return filepath.Join(filepath.Dir(path), "sequences.json")
}

// statSettings stats the settings file, falling back to the legacy sequences.json when the
// settings file does not exist. It returns the info and the path to read.
func statSettings(path string) (os.FileInfo, string, error) {
	fi, err := os.Stat(path)
	if err == nil {
		return fi, path, nil
	}
	if os.IsNotExist(err) {
		if lp := legacyPath(path); lp != "" {
			if lfi, lerr := os.Stat(lp); lerr == nil {
				return lfi, lp, nil
			}
		}
	}
	return nil, "", err
}

// ServicesStore holds the services list: file first, then the option's live copy.
type ServicesStore struct {
	mu    sync.Mutex
	path  string
	mtime time.Time
	size  int64
	seen  bool
	has   bool            // the file (or an earlier Set/Adopt) holds a services list
	list  json.RawMessage // a JSON array when has
	gen   uint64
}

// NewServicesStore reads from path ("" = memory only).
func NewServicesStore(path string) *ServicesStore { return &ServicesStore{path: path} }

// ServerServices is the process-wide store.
var ServerServices = NewServicesStore(SettingsFile())

func (s *ServicesStore) set(list json.RawMessage, has bool) {
	s.list, s.has = list, has
	s.gen++
}

func (s *ServicesStore) refresh() {
	if s.path == "" {
		return
	}
	fi, readPath, err := statSettings(s.path)
	if err != nil {
		if s.seen && !s.mtime.IsZero() {
			s.mtime, s.size = time.Time{}, 0
		}
		s.seen = true
		return
	}
	if s.seen && fi.ModTime().Equal(s.mtime) && fi.Size() == s.size {
		return
	}
	s.seen, s.mtime, s.size = true, fi.ModTime(), fi.Size()
	b, err := os.ReadFile(readPath)
	if err != nil {
		return
	}
	doc := map[string]json.RawMessage{}
	if json.Unmarshal(b, &doc) != nil {
		return // a file that does not parse leaves the previous list in force
	}
	v, ok := doc["services"]
	if !ok || bytes.Equal(bytes.TrimSpace(v), []byte("null")) {
		if s.has {
			s.set(nil, false)
		}
		return
	}
	var arr []json.RawMessage
	if json.Unmarshal(v, &arr) != nil {
		return
	}
	if !s.has || !bytes.Equal(s.list, v) {
		s.set(v, true)
	}
}

// Current returns the list (a JSON array text), whether the file (or an earlier write)
// holds one, and a generation that changes when the list does.
func (s *ServicesStore) Current() (string, bool, uint64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refresh()
	return string(s.list), s.has, s.gen
}

// Set stores an already validated list (a JSON array text) in the file (other keys kept).
func (s *ServicesStore) Set(list string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.write(json.RawMessage(list))
}

// Adopt stores the option's text as the list when the file holds none (a first start with
// services already live in tmux), so they are not lost. It reports whether it adopted.
func (s *ServicesStore) Adopt(raw string) bool {
	var arr []json.RawMessage
	if raw == "" || json.Unmarshal([]byte(raw), &arr) != nil {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refresh()
	if s.has {
		return false
	}
	return s.write(json.RawMessage(raw)) == nil
}

func (s *ServicesStore) write(list json.RawMessage) error {
	if s.path != "" {
		fi, err := writeFileKeys(s.path, map[string]json.RawMessage{"services": list})
		if err != nil {
			return err
		}
		s.mtime, s.size, s.seen = fi.ModTime(), fi.Size(), true
	}
	s.set(list, true)
	return nil
}

// compactList is the list as one line. The option is read by `tmux show-options -gqv` over SSH (the
// launcher), and tmux prints a newline in a value as "_", which no longer parses; a list read back
// from the settings file carries the file's indentation. Text that is not JSON is returned as it is.
func compactList(list string) string {
	var b bytes.Buffer
	if err := json.Compact(&b, []byte(list)); err != nil {
		return list
	}
	return b.String()
}

// SetServices writes the services list to the settings file first, then rewrites the live
// copy @ttg_services from it. list is the validated JSON array text.
func (c *Controller) SetServices(list string) error {
	if err := ServerServices.Set(list); err != nil {
		return err
	}
	return c.SetGlobalOption(ServicesOption, compactList(list))
}

// mirrorServices keeps @ttg_services equal to the file's list: it writes the option whenever
// the list changed (so the first call after a start restores it), and when the file has no
// list it adopts what the option holds. Called from the layout's rules pass.
func (c *Controller) mirrorServices() {
	list, has, gen := ServerServices.Current()
	if has {
		if c.svcGen != gen || !c.svcSeen {
			c.svcSeen, c.svcGen = true, gen
			_ = c.SetGlobalOption(ServicesOption, compactList(list))
		}
		return
	}
	if time.Since(c.svcRead) < 5*time.Second {
		return
	}
	c.svcRead = time.Now()
	if raw, err := c.GlobalOption(ServicesOption); err == nil {
		ServerServices.Adopt(raw)
	}
}
