package tmux

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestServerSequencesRoundTripKeepsOtherKeys(t *testing.T) {
	p := filepath.Join(t.TempDir(), "sequences.json")
	_ = os.WriteFile(p, []byte(`{"appRules":[{"match":"^a","key":"a"}],"other":{"x":1}}`), 0o600)
	s := NewSequencesStore(p)
	if s.Current() != nil {
		t.Fatal("no layer yet")
	}
	seqs, groups, err := ParseServerSequences([]byte(`{"sequences":[{"id":"1","name":"n"}],"groups":[{"id":"g","apps":["vim"]}]}`))
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Set(seqs, groups); err != nil {
		t.Fatal(err)
	}
	// A second store (another process) reads it from the file.
	got := NewSequencesStore(p).Current()
	if !strings.Contains(string(got), `"name":"n"`) || !strings.Contains(string(got), `"vim"`) {
		t.Fatalf("round trip: %s", got)
	}
	var doc map[string]json.RawMessage
	b, _ := os.ReadFile(p)
	_ = json.Unmarshal(b, &doc)
	for _, k := range []string{"appRules", "other", "sequences", "groups"} {
		if _, ok := doc[k]; !ok {
			t.Errorf("key %s lost: %s", k, b)
		}
	}
	// Writing the rules afterwards keeps the layer.
	if _, err := NewRulesStore(p).Set([]Rule{{Match: "^b", Key: "b"}}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(NewSequencesStore(p).Current()), `"name":"n"`) {
		t.Error("rules write dropped the sequences")
	}
	// A changed file is re-read by a live store.
	seqs2, groups2, _ := ParseServerSequences([]byte(`{"sequences":[]}`))
	if err := NewSequencesStore(p).Set(seqs2, groups2); err != nil {
		t.Fatal(err)
	}
	if c := string(s.Current()); c != `{"groups":[],"sequences":[]}` {
		t.Errorf("re-read: %s", c)
	}
}

func TestParseServerSequencesRefusals(t *testing.T) {
	for _, bad := range []string{`nope`, `[]`, `{"sequences":"x"}`, `{"sequences":[1]}`, `{"groups":{}}`,
		`{"sequences":[` + strings.Repeat(`{},`, 500) + `{}]}`, `{"sequences":[{"n":"` + strings.Repeat("a", MaxServerSequencesBytes) + `"}]}`} {
		if _, _, err := ParseServerSequences([]byte(bad)); err == nil {
			t.Errorf("accepted %.40s", bad)
		}
	}
}
