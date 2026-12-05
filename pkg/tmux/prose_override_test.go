package tmux

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// The prose override in the settings file (item 302): a save that leaves "prose" out keeps
// what the file holds, null or "follow" removes it, a built-in's override is an entry of its
// own, and a save without "groups" leaves seqGroups as it was, unwritten included.
func TestProseOverrideRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	save := func(s *RulesStore, payload string) {
		t.Helper()
		apps, groups, err := ParseSequenceGroups([]byte(payload))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := s.SetApplications(apps, groups); err != nil {
			t.Fatal(err)
		}
	}
	prose := func(key string) string {
		t.Helper()
		apps, _ := NewRulesStore(path).Applications()
		for _, a := range apps {
			if a.Key == key {
				var v any
				if len(a.Prose) == 0 {
					return "absent"
				}
				if err := json.Unmarshal(a.Prose, &v); err != nil {
					t.Fatal(err)
				}
				b, _ := json.Marshal(v)
				return string(b)
			}
		}
		return "no entry"
	}
	keys := func() map[string]json.RawMessage {
		t.Helper()
		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		doc := map[string]json.RawMessage{}
		if err := json.Unmarshal(b, &doc); err != nil {
			t.Fatal(err)
		}
		return doc
	}

	s := NewRulesStore(path)
	save(s, `{"applications":[{"key":"claude","match":[],"prose":"mono"},{"key":"vim","match":["^vim"],"prose":false}]}`)
	if prose("claude") != `"mono"` || prose("vim") != "false" {
		t.Fatalf("stored: %s %s", prose("claude"), prose("vim"))
	}
	if _, ok := keys()["seqGroups"]; ok {
		t.Errorf("a save without groups wrote seqGroups")
	}
	// A client that does not know the field (the phone's editor) keeps both.
	save(s, `{"groups":[{"id":"g"}],"applications":[{"key":"claude","match":[]},{"key":"vim","match":["^vim"]}]}`)
	if prose("claude") != `"mono"` || prose("vim") != "false" {
		t.Fatalf("kept: %s %s", prose("claude"), prose("vim"))
	}
	save(s, `{"applications":[{"key":"claude","match":[],"prose":null},{"key":"vim","match":["^vim"],"prose":"follow"}]}`)
	if prose("claude") != "absent" || prose("vim") != "absent" {
		t.Fatalf("removed: %s %s", prose("claude"), prose("vim"))
	}
	if !jsonEq(t, keys()["seqGroups"], json.RawMessage(`[{"id":"g"}]`)) {
		t.Errorf("groups lost: %s", keys()["seqGroups"])
	}
	// The old rule-only write keeps an override on an application the rules no longer name.
	save(s, `{"applications":[{"key":"claude","match":[],"prose":"mono"}]}`)
	if _, err := s.Set([]Rule{{Match: "^htop", Key: "top"}}); err != nil {
		t.Fatal(err)
	}
	if prose("claude") != `"mono"` {
		t.Errorf("setAppRules lost the override: %s", prose("claude"))
	}
}
