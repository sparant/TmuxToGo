package tmux

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"syscall"
)

// Single edits of this server's applications (item 302).
//
// A save of the whole layer (TmuxSetSequenceGroups) is built on the last layout push its
// writer saw, so a second save made before that push came back, or one from another device,
// replaced the first. A change of one thing is therefore sent as that change
// (TmuxEditApplications) and applied here to whatever the file holds now, under a lock that
// also orders other tmuxtogo processes on this machine.
//
// An edit of an application that has no entry makes one only with "create" (a built-in or
// the running application, which are listed without an entry); otherwise it is dropped, so a
// delete wins over a change made to the same application at the same time.

// AppEdit is one change of one application.
type AppEdit struct {
	// Op is "add", "delete", "name", "match", "group", "order", "move", "suggestions" or "prose".
	Op     string   `json:"op"`
	Key    string   `json:"key"`
	Create bool     `json:"create,omitempty"`
	Name   string   `json:"name,omitempty"`  // add, name ("" removes it); the name of an entry this edit makes
	Match  []string `json:"match,omitempty"` // match: the patterns
	ID     string   `json:"id,omitempty"`    // group, move: the group
	IDs    []string `json:"ids,omitempty"`   // order: groups in their new order among themselves
	By     int      `json:"by,omitempty"`    // move: -1 up, 1 down
	On     *bool    `json:"on,omitempty"`    // group, suggestions
	Prose  string   `json:"prose,omitempty"` // prose: "mono" or "follow"
}

const maxAppEdits = 200

// ParseAppEdits checks a TmuxEditApplications payload: {"edits":[…]}, 64 KB.
func ParseAppEdits(payload []byte) ([]AppEdit, error) {
	if len(payload) > MaxServerSequencesBytes {
		return nil, fmt.Errorf("edits are too big (%d bytes, at most %d KB)", len(payload), MaxServerSequencesBytes/1024)
	}
	var in struct {
		Edits []AppEdit `json:"edits"`
	}
	if err := json.Unmarshal(payload, &in); err != nil {
		return nil, fmt.Errorf("not a JSON object {edits}")
	}
	if len(in.Edits) == 0 || len(in.Edits) > maxAppEdits {
		return nil, fmt.Errorf("between 1 and %d edits, got %d", maxAppEdits, len(in.Edits))
	}
	for i, e := range in.Edits {
		if !keyRE.MatchString(e.Key) {
			return nil, fmt.Errorf("edit %d: key must be 1-%d letters, digits or . _ + @ -", i+1, maxKeyLen)
		}
		ok := true
		switch e.Op {
		case "add", "delete", "name", "match":
		case "group":
			ok = e.ID != "" && e.On != nil
		case "order":
			ok = len(e.IDs) > 0
		case "move":
			ok = e.ID != "" && (e.By == 1 || e.By == -1)
		case "suggestions":
			ok = e.On != nil
		case "prose":
			ok = e.Prose == "mono" || e.Prose == "follow"
		default:
			return nil, fmt.Errorf("edit %d: unknown op %q", i+1, e.Op)
		}
		if !ok {
			return nil, fmt.Errorf("edit %d: %q lacks what it changes", i+1, e.Op)
		}
	}
	return in.Edits, nil
}

// ApplyAppEdits returns apps with the edits applied in order (apps is not changed).
// seqGroups says which group ids "move" counts places among.
func ApplyAppEdits(apps []Application, seqGroups json.RawMessage, edits []AppEdit) []Application {
	out := slices.Clone(apps)
	var groups []struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(seqGroups, &groups)
	known := map[string]bool{}
	for _, g := range groups {
		known[g.ID] = true
	}
	for _, e := range edits {
		i := slices.IndexFunc(out, func(a Application) bool { return a.Key == e.Key })
		if e.Op == "delete" {
			if i >= 0 {
				out = slices.Delete(out, i, i+1)
			}
			continue
		}
		if i < 0 {
			if e.Op != "add" && !e.Create {
				continue
			}
			out = append(out, Application{Key: e.Key, Name: e.Name, Match: []string{}})
			i = len(out) - 1
		}
		a := out[i]
		switch e.Op {
		case "name":
			a.Name = e.Name
		case "match":
			a.Match = append([]string{}, e.Match...)
		case "group":
			ids := slices.DeleteFunc(groupIDs(a.Groups), func(x string) bool { return x == e.ID })
			if *e.On {
				ids = append(ids, e.ID)
			}
			a.Groups = groupsJSON(ids)
		case "order":
			ids := groupIDs(a.Groups)
			var places []int
			var wanted []string
			for p, id := range ids {
				if slices.Contains(e.IDs, id) {
					places = append(places, p)
				}
			}
			for _, id := range e.IDs {
				if slices.Contains(ids, id) && !slices.Contains(wanted, id) {
					wanted = append(wanted, id)
				}
			}
			if len(wanted) == len(places) {
				for n, p := range places {
					ids[p] = wanted[n]
				}
				a.Groups = groupsJSON(ids)
			}
		case "move":
			ids := groupIDs(a.Groups)
			var places []int
			at := -1
			for p, id := range ids {
				if known[id] {
					if id == e.ID {
						at = len(places)
					}
					places = append(places, p)
				}
			}
			if to := at + e.By; at >= 0 && to >= 0 && to < len(places) {
				ids[places[at]], ids[places[to]] = ids[places[to]], ids[places[at]]
				a.Groups = groupsJSON(ids)
			}
		case "suggestions":
			v := *e.On
			a.Suggestions = &v
		case "prose":
			a.Prose = nil
			if e.Prose == "mono" {
				a.Prose = json.RawMessage(`"mono"`)
			}
		}
		out[i] = a
	}
	return out
}

func groupIDs(raw json.RawMessage) []string {
	var ids []string
	_ = json.Unmarshal(raw, &ids)
	return ids
}

func groupsJSON(ids []string) json.RawMessage {
	if ids == nil {
		ids = []string{}
	}
	b, _ := json.Marshal(ids)
	return b
}

// lockFile takes an exclusive advisory lock on path (made if absent), held until the
// returned func runs: it orders read-modify-writes of the settings file between tmuxtogo
// processes. A lock that cannot be taken is no reason to refuse the write.
func lockFile(path string) func() {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return func() {}
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return func() {}
	}
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX); err != nil {
		f.Close()
		return func() {}
	}
	return func() { f.Close() }
}

// lockApps orders writes of the applications between processes. s.mu held.
func (s *RulesStore) lockApps() func() {
	if s.path == "" {
		return func() {}
	}
	unlock := lockFile(s.path + ".apps.lock")
	s.seen = false // another process may have written within one mtime step: read afresh
	s.refresh()
	return unlock
}

// Edit applies single edits to the applications the file holds now. The result is
// validated like a save; refused, nothing changes. It returns the JSON for the option's
// live copy.
func (s *RulesStore) Edit(edits []AppEdit) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	defer s.lockApps()()
	apps := ApplyAppEdits(s.apps, s.seqGroups, edits)
	if err := ValidateApplications(apps); err != nil {
		return "", err
	}
	return s.write(apps, s.seqGroups, false)
}

// EditApplications applies single edits of this server's applications (TmuxEditApplications)
// and refreshes the option's live copy.
func (c *Controller) EditApplications(edits []AppEdit) error {
	blob, err := ServerRules.Edit(edits)
	if err != nil {
		return err
	}
	return c.SetGlobalOption(AppRulesOption, blob)
}
