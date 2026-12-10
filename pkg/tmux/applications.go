package tmux

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
)

// Applications (item 232): the person's named applications, each a key, a name, the
// regular expressions that recognise it and the app's ordered list of groups. They
// live in the sequences file under "applications", beside the app's groups
// ("seqGroups"):
//
//	{"applications":[{"key":"vim","name":"Vim","match":["^n?vim\\b"],"groups":["…"]}],
//	 "seqGroups":[…], "appRules":[…], "sequences":[…], "groups":[…]}
//
// tmuxtogo reads an application's key, name and match; "groups" and all of "seqGroups"
// are the app's own JSON, kept as written. Recognition rules are derived from the
// applications (one rule per pattern, the application's name as the label, in
// application order), and "appRules" is rewritten from them on every write: a mirror,
// so an older tmuxtogo and the tmux option @ttg_app_rules (its live copy) keep working.
// A file with "appRules" and no "applications" is migrated in memory
// (ApplicationsFromRules) and written in the new shape at the next write. The old
// "sequences" and "groups" keys are never touched here (an older app build still uses
// them).

const (
	maxApplications = 200
	maxPatterns     = 500 // patterns over all applications
	maxSeqGroups    = 200
)

// Application is one application of the server layer.
type Application struct {
	Key    string          `json:"key"`
	Name   string          `json:"name,omitempty"`
	Match  []string        `json:"match"`
	Groups json.RawMessage `json:"groups,omitempty"`
	// Suggestions is the app's "Suggestions in compose" for this application (item 236). The
	// server only keeps it: nil when the record never had it (the app reads that as off, except
	// for claude).
	Suggestions *bool `json:"suggestions,omitempty"`
	// Prose is the application's prose override (items 288, 302): "mono" (or false) is "Always
	// monospace"; absent, the application follows the one Smart text switch. The page reads it;
	// the server keeps it. In a save (TmuxSetSequenceGroups) a field left out keeps what the
	// file holds (a client that does not know it never erases it); null or "follow" removes it.
	Prose json.RawMessage `json:"prose,omitempty"`
}

func (a Application) label() string {
	if a.Name != "" {
		return a.Name
	}
	return a.Key
}

// ValidateApplications checks applications strictly (as saved): caps, unique keys of
// the right shape, names that fit a label, patterns that compile, groups an array.
func ValidateApplications(apps []Application) error {
	if len(apps) > maxApplications {
		return fmt.Errorf("too many applications (%d, at most %d)", len(apps), maxApplications)
	}
	seen := map[string]bool{}
	n := 0
	for i, a := range apps {
		if !keyRE.MatchString(a.Key) {
			return fmt.Errorf("application %d: key must be 1-%d letters, digits or . _ + @ -", i+1, maxKeyLen)
		}
		if seen[a.Key] {
			return fmt.Errorf("application %d: key %q is used twice", i+1, a.Key)
		}
		seen[a.Key] = true
		if len([]rune(a.Name)) > maxLabelLen || strings.ContainsAny(a.Name, "\x00\r\n\t") {
			return fmt.Errorf("application %q: name must be at most %d characters on one line", a.Key, maxLabelLen)
		}
		n += len(a.Match)
		if n > maxPatterns {
			return fmt.Errorf("too many patterns (at most %d in all)", maxPatterns)
		}
		for j, m := range a.Match {
			if _, err := CompileRules([]Rule{{Match: m, Key: a.Key}}); err != nil {
				return fmt.Errorf("application %q, pattern %d: %s", a.Key, j+1, strings.TrimPrefix(err.Error(), "rule 1: "))
			}
		}
		if g := bytes.TrimSpace(a.Groups); len(g) > 0 && !bytes.Equal(g, []byte("null")) {
			var arr []json.RawMessage
			if json.Unmarshal(g, &arr) != nil {
				return fmt.Errorf("application %q: groups must be an array", a.Key)
			}
		}
	}
	return nil
}

// RulesFromApplications derives the recognition rules: one per pattern, in application
// order, each naming its pattern (Ref) in layer. Applications are expected valid
// (ValidateApplications); a pattern that does not compile is skipped.
func RulesFromApplications(apps []Application, layer string) []Rule {
	var out []Rule
	for _, a := range apps {
		for j, m := range a.Match {
			r, err := CompileRules([]Rule{{Match: m, Key: a.Key, Label: a.label()}})
			if err != nil {
				continue
			}
			r[0].Ref = &RuleRef{Layer: layer, Key: a.Key, Index: j}
			out = append(out, r[0])
		}
	}
	return out
}

// DraftRules turns applications as the editor holds them now (drafts included) into
// rules for one trace: uncompiled, compiled leniently by Trace.
func DraftRules(apps []Application, layer string) []Rule {
	var out []Rule
	for _, a := range apps {
		for j, m := range a.Match {
			out = append(out, Rule{Match: m, Key: a.Key, Label: a.label(), Draft: true,
				Ref: &RuleRef{Layer: layer, Key: a.Key, Index: j}})
		}
	}
	return out
}

// ApplicationsFromRules migrates rules: the rules of one key become one application
// (its name the first label given, else the key; its patterns in rule order), the
// applications in order of first appearance. Interleaved keys (A, B, A) change which
// rule is tried first: RulesInterleave says whether that happens.
func ApplicationsFromRules(rules []Rule) []Application {
	var out []Application
	at := map[string]int{}
	for _, r := range rules {
		i, ok := at[r.Key]
		if !ok {
			i = len(out)
			at[r.Key] = i
			out = append(out, Application{Key: r.Key, Match: []string{}})
		}
		if out[i].Name == "" && r.Label != "" {
			out[i].Name = r.Label
		}
		out[i].Match = append(out[i].Match, r.Match)
	}
	return out
}

// RulesInterleave says whether migrating rules reorders them (a key comes back after
// another key's rule).
func RulesInterleave(rules []Rule) bool {
	done := map[string]bool{}
	last := ""
	for i, r := range rules {
		if i > 0 && r.Key != last {
			done[last] = true
		}
		if done[r.Key] {
			return true
		}
		last = r.Key
	}
	return false
}

// mergeRules is the old setAppRules writing through to applications: the rules become
// applications (ApplicationsFromRules); an application already there keeps its groups,
// and its name when the rules give none; one the rules no longer name stays with no
// patterns when it holds groups (or never had patterns), so no group is lost.
func mergeRules(old []Application, rules []Rule) []Application {
	fresh := ApplicationsFromRules(rules)
	byKey := map[string]Application{}
	for _, a := range old {
		byKey[a.Key] = a
	}
	named := map[string]bool{}
	for i := range fresh {
		named[fresh[i].Key] = true
		if o, ok := byKey[fresh[i].Key]; ok {
			fresh[i].Groups = o.Groups
			fresh[i].Suggestions = o.Suggestions
			fresh[i].Prose = o.Prose
			if fresh[i].Name == "" {
				fresh[i].Name = o.Name
			}
		}
	}
	for _, o := range old {
		if named[o.Key] {
			continue
		}
		if len(o.Match) == 0 || hasItems(o.Groups) || len(o.Prose) > 0 {
			o.Match = []string{}
			fresh = append(fresh, o)
		}
	}
	return fresh
}

func hasItems(raw json.RawMessage) bool {
	var arr []json.RawMessage
	return json.Unmarshal(raw, &arr) == nil && len(arr) > 0
}

// keepProse applies a save's prose fields over the applications held: left out keeps the held
// value of the same key; null or "follow" removes it; anything else is stored as written.
func keepProse(held, in []Application) []Application {
	old := map[string]json.RawMessage{}
	for _, a := range held {
		old[a.Key] = a.Prose
	}
	out := append([]Application(nil), in...)
	for i := range out {
		switch v := string(bytes.TrimSpace(out[i].Prose)); v {
		case "":
			out[i].Prose = old[out[i].Key]
		case "null", `"follow"`:
			out[i].Prose = nil
		}
	}
	return out
}

// ParseSequenceGroups checks a TmuxSetSequenceGroups payload ({"groups":[…],
// "applications":[…]}, 64 KB) and returns the applications and the groups (normalised; nil
// when the payload has no "groups": the ones held, written or not, stay as they are).
func ParseSequenceGroups(payload []byte) ([]Application, json.RawMessage, error) {
	if len(payload) > MaxServerSequencesBytes {
		return nil, nil, fmt.Errorf("groups and applications are too big (%d bytes, at most %d KB)", len(payload), MaxServerSequencesBytes/1024)
	}
	var in struct {
		Groups       json.RawMessage `json:"groups"`
		Applications []Application   `json:"applications"`
	}
	if err := json.Unmarshal(payload, &in); err != nil {
		return nil, nil, fmt.Errorf("not a JSON object {groups, applications}")
	}
	var groups json.RawMessage
	if len(in.Groups) > 0 {
		v, err := objectArray(in.Groups, maxSeqGroups, "groups")
		if err != nil {
			return nil, nil, err
		}
		groups = v
	}
	for i := range in.Applications {
		if in.Applications[i].Match == nil {
			in.Applications[i].Match = []string{}
		}
	}
	if err := ValidateApplications(in.Applications); err != nil {
		return nil, nil, err
	}
	if in.Applications == nil {
		in.Applications = []Application{}
	}
	return in.Applications, groups, nil
}

// ParseTraceApplications reads applications for one trace (drafts: shapes only; the
// patterns are compiled leniently by Trace).
func ParseTraceApplications(apps []Application) error {
	if len(apps) > maxApplications {
		return fmt.Errorf("too many applications (%d, at most %d)", len(apps), maxApplications)
	}
	n := 0
	for _, a := range apps {
		n += len(a.Match)
	}
	if n > maxPatterns {
		return fmt.Errorf("too many patterns (at most %d in all)", maxPatterns)
	}
	return nil
}
